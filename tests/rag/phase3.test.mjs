import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { initDatabase, getDb } from '../../server/db.mjs';
import {
  VectorStore,
  normalizeVector,
  ingestDocuments,
  searchBm25,
  hybridSearch,
  scoreDocumentRelevance,
  rerankResults,
  expandQuery,
  compressChunk,
  compressChunks,
  EmbeddingCache,
  QueryCache,
  OllamaRequestPool,
  getQueryCache,
  retrieveContext,
  buildQuestionGenerationPrompt,
  generateQuestionsAdvanced,
  generateQuestionsBatch,
  refineQuestion,
  generateQuestionVariations,
  validateQuestion,
  verifyCitations,
  detectHallucinations,
  calibrateDifficulty,
  checkDiversity,
  IncrementalQuestionExtractor,
  streamGenerateQuestionsEvents,
  recordRagMetric,
  recordRagFeedback,
  getRagMetricsSummary,
  handleRagRoutes,
} from '../../server/rag/index.mjs';

function createTempContext() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'technoedu-rag-p3-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const vectorPath = path.join(tmpDir, 'vectorstore');
  const logsDir = path.join(tmpDir, 'logs');
  const db = new DatabaseSync(dbPath);
  initDatabase(db);
  return { tmpDir, dbPath, vectorPath, logsDir, db };
}

test('1. Hybrid search combines FAISS vector and SQLite FTS5 BM25 scores', async () => {
  const { tmpDir, vectorPath, db } = createTempContext();
  try {
    const store = new VectorStore({ db, vectorStorePath: vectorPath });
    await store.init();

    // Chunk A has lower vector similarity to queryVec, but exact BM25 keyword match for "Calvin cycle"
    // Chunk B has higher vector similarity, but no exact keyword match
    const queryVec = normalizeVector([1, 0, 0, 0]);
    const vecA = normalizeVector([0.55, 0.835, 0, 0]);
    const vecB = normalizeVector([0.92, 0.39, 0, 0]);
    const vecC = normalizeVector([0, 0, 1, 0]);

    await store.addVectors([
      {
        chunk: {
          id: 'bio_calvin',
          content: 'The Calvin cycle occurs in the chloroplast stroma and fixes CO2 into glucose using ATP and NADPH.',
          source: 'study_material',
          courseId: 'neet-ug',
          subjectId: 'biology',
          topicId: 'photosynthesis',
          chapter: 'Plant Physiology',
          difficulty: 'medium',
          tags: ['photosynthesis'],
          url: null,
        },
        embedding: vecA,
      },
      {
        chunk: {
          id: 'bio_generic',
          content: 'Mitochondrial oxidative phosphorylation produces cellular energy inside eukaryotic membranes.',
          source: 'study_material',
          courseId: 'neet-ug',
          subjectId: 'biology',
          topicId: 'respiration',
          chapter: 'Respiration',
          difficulty: 'medium',
          tags: ['respiration'],
          url: null,
        },
        embedding: vecB,
      },
      {
        chunk: {
          id: 'phy_other',
          content: 'Calvin cycle analogy is never used in Newton laws of motion.',
          source: 'study_material',
          courseId: 'jee-main',
          subjectId: 'physics',
          topicId: 'mechanics',
          chapter: 'Laws',
          difficulty: 'easy',
          tags: [],
          url: null,
        },
        embedding: vecC,
      },
    ]);

    // Verify FTS5 trigger populated rag_chunks_fts and filters isolate courseId
    const bm25Hits = searchBm25('Calvin cycle chloroplast', { courseId: 'neet-ug' }, { db });
    assert.equal(bm25Hits.length, 1);
    assert.equal(bm25Hits[0].id, 'bio_calvin');
    assert.ok(bm25Hits[0].bm25Score > 0);

    // Hybrid search with 0.4 vector + 0.6 keyword boosts bio_calvin above bio_generic
    const results = await hybridSearch({
      query: 'Calvin cycle chloroplast stroma',
      queryVector: queryVec,
      filters: { courseId: 'neet-ug', topK: 5 },
      vectorStore: store,
      db,
      vectorWeight: 0.4,
    });

    assert.equal(results.length, 2);
    assert.equal(results[0].id, 'bio_calvin');
    assert.ok(results[0].bm25Score > 0);
    assert.ok(results[0].vectorScore > 0);
    assert.ok(results[0].score > results[1].score);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('2. Cross-encoder re-ranking improves precision (top-K -> top-K\')', async () => {
  const candidates = [
    { id: 'c1', content: 'General history of botanical gardens in Europe.', score: 0.88 },
    { id: 'c2', content: 'Light-dependent reactions split water and generate ATP and NADPH in thylakoids.', score: 0.65 },
    { id: 'c3', content: 'Photosynthesis converts light energy into chemical energy in plants.', score: 0.72 },
  ];

  // Mock cross-encoder chatFn scoring c2 highest (0.96), c3 second (0.82), c1 lowest (0.12)
  const mockChatFn = async ({ messages }) => {
    const userPrompt = messages.find((m) => m.role === 'user')?.content || '';
    assert.ok(
      messages.some((m) => m.content.includes('Score relevance of document to query (0-1)')),
      'Expected cross-encoder relevance prompt'
    );
    if (userPrompt.includes('[0]')) {
      return {
        message: {
          content: JSON.stringify({
            scores: [
              { index: 0, score: 0.12 },
              { index: 1, score: 0.96 },
              { index: 2, score: 0.82 },
            ],
          }),
        },
      };
    }
    return { message: { content: JSON.stringify({ score: 0.5 }) } };
  };

  const reranked = await rerankResults('How do light-dependent reactions produce ATP?', candidates, {
    rerankTopK: 20,
    finalTopK: 2,
    chatFn: mockChatFn,
  });

  assert.equal(reranked.length, 2);
  assert.equal(reranked[0].id, 'c2');
  assert.equal(reranked[1].id, 'c3');
  assert.ok(reranked[0].rerankScore > reranked[1].rerankScore);

  const singleScore = await scoreDocumentRelevance('ATP synthesis', candidates[1].content, {
    chatFn: async () => ({ message: { content: '{"score": 0.91}' } }),
  });
  assert.equal(singleScore, 0.91);
});

test('3. Query expansion generates related queries and increases recall with deduplication', async () => {
  const expanded = await expandQuery('photosynthesis', {
    chatFn: async () => ({
      message: {
        content: JSON.stringify({
          queries: [
            'photosynthesis process',
            'light dependent reactions',
            'calvin cycle',
            'Photosynthesis', // duplicate of original should be removed
          ],
        }),
      },
    }),
  });

  assert.equal(expanded.expanded, true);
  assert.deepEqual(expanded.queries, [
    'photosynthesis',
    'photosynthesis process',
    'light dependent reactions',
    'calvin cycle',
  ]);
});

test('4. Contextual compression reduces tokens while preserving relevant sentences', async () => {
  const chunk = {
    id: 'comp_1',
    content:
      'Botanical classification began in ancient Greece with Theophrastus. ' +
      'Photosynthesis light-dependent reactions occur on the thylakoid membrane where chlorophyll absorbs photons to produce ATP and NADPH. ' +
      'Many decorative houseplants prefer indirect sunlight indoors during winter months. ' +
      'Water photolysis releases molecular oxygen as a byproduct during photosystem II activity.',
  };

  const result = await compressChunk('Where do light-dependent reactions produce ATP?', chunk, {
    minCharsToCompress: 50,
    chatFn: async () => ({
      message: { content: JSON.stringify({ indices: [1, 3] }) },
    }),
  });

  assert.equal(result.compressed, true);
  assert.ok(result.content.length < chunk.content.length);
  assert.ok(result.compressionRatio < 0.8);
  assert.ok(result.content.includes('thylakoid membrane'));
  assert.ok(result.content.includes('ATP and NADPH'));
  assert.ok(!result.content.includes('Theophrastus'));

  // Also verify heuristic fallback when LLM returns empty
  const batchRes = await compressChunks('thylakoid membrane ATP', [chunk], {
    minCharsToCompress: 50,
    useLlm: false,
  });
  assert.equal(batchRes.chunks[0].compressed, true);
  assert.ok(batchRes.stats.savedChars > 0);
});

test('5. Caching (EmbeddingCache LRU + SQLite persistence, QueryCache TTL, OllamaRequestPool)', async () => {
  const { tmpDir, db } = createTempContext();
  try {
    // A. EmbeddingCache LRU + disk persistence
    const embCache = new EmbeddingCache({ maxSize: 2, db });
    embCache.set('text_1', 'nomic-embed-text', [1, 0, 0], db);
    embCache.set('text_2', 'nomic-embed-text', [0, 1, 0], db);
    assert.deepEqual(embCache.get('text_1', 'nomic-embed-text', db), [1, 0, 0]);

    // Adding text_3 evicts text_2 (since text_1 was just accessed)
    embCache.set('text_3', 'nomic-embed-text', [0, 0, 1], db);
    assert.equal(embCache.lru.size, 2);
    const written = embCache.persist(db);
    assert.equal(written, 3);

    // New cache instance loads from SQLite rag_embedding_cache on miss
    const reloadedCache = new EmbeddingCache({ maxSize: 10, db });
    const hitFromDb = reloadedCache.get('text_2', 'nomic-embed-text', db);
    assert.ok(hitFromDb && Math.abs(hitFromDb[1] - 1) < 1e-5);

    // B. QueryCache TTL & hits/misses
    const qCache = new QueryCache({ ttlSeconds: 60 });
    assert.equal(qCache.get({ query: 'q1', filters: { courseId: 'ugc-net' }, topK: 5 }), null);
    qCache.set({ query: 'q1', filters: { courseId: 'ugc-net' }, topK: 5 }, { chunks: ['a'] });
    assert.deepEqual(qCache.get({ query: 'q1', filters: { courseId: 'ugc-net' }, topK: 5 }), {
      chunks: ['a'],
    });
    assert.equal(qCache.getStats().hits, 1);
    assert.equal(qCache.getStats().misses, 1);

    // C. OllamaRequestPool enforces maxConcurrent = 3
    const pool = new OllamaRequestPool(3);
    let current = 0;
    let maxObserved = 0;
    await Promise.all(
      Array.from({ length: 8 }, () =>
        pool.run(async () => {
          current++;
          maxObserved = Math.max(maxObserved, current);
          await new Promise((r) => setTimeout(r, 15));
          current--;
        })
      )
    );
    assert.ok(maxObserved <= 3, `Expected maxConcurrent <= 3, got ${maxObserved}`);
    assert.equal(maxObserved, 3);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('6. Streaming generation emits incremental SSE events and supports mid-stream cancellation', async () => {
  const { tmpDir, vectorPath, db } = createTempContext();
  try {
    const store = new VectorStore({ db, vectorStorePath: vectorPath });
    await store.addVectors([
      {
        chunk: {
          id: 'stream_c1',
          content: 'Article 21 guarantees the right to life and personal liberty in India.',
          source: 'study_material',
          courseId: 'ugc-net',
          subjectId: 'polity',
          topicId: 'rights',
          chapter: 'Constitution',
          difficulty: 'medium',
          tags: [],
          url: null,
        },
        embedding: normalizeVector([1, 0, 0, 0]),
      },
    ]);

    // Test IncrementalQuestionExtractor directly
    const extractor = new IncrementalQuestionExtractor();
    const q1Json = JSON.stringify({
      id: 'q1',
      type: 'mcq',
      question: 'Which article protects personal liberty?',
      options: ['Art 14', 'Art 19', 'Art 21', 'Art 32'],
      correctAnswer: ['Art 21'],
      explanation: 'Article 21 protects life and personal liberty.',
      sourceChunks: ['stream_c1'],
    });
    const q2Json = JSON.stringify({
      id: 'q2',
      type: 'fill',
      question: 'Article 21 guarantees _____ and personal liberty.',
      correctAnswer: 'life',
      explanation: 'From stream_c1.',
      sourceChunks: ['stream_c1'],
    });

    const p1 = extractor.push('{"questions": [' + q1Json.slice(0, 30));
    assert.equal(p1.length, 0);
    const p2 = extractor.push(q1Json.slice(30) + ',' + q2Json + ']}');
    assert.equal(p2.length, 2);
    assert.equal(p2[0].id, 'q1');
    assert.equal(p2[1].id, 'q2');

    // Mock streamChatFn yielding tokens one by one and aborting after q1
    const controller = new AbortController();
    const streamedPayload = `{"questions": [${q1Json}, ${q2Json}]}`;
    const events = [];

    const origQueryCache = getQueryCache();
    origQueryCache.invalidate();

    // Stub retrieveContext by passing expandQuery:false, rerank:false, compress:false and matching vector
    // Note: streamGenerateQuestionsEvents embeds query via Ollama unless EmbeddingCache has it
    // Pre-seed embedding cache for the exact retrieval query so this unit test stays 100% deterministic
    const { getEmbeddingCache, getRagConfig } = await import('../../server/rag/index.mjs');
    const cfg = getRagConfig();
    const retrievalQuery = 'Article 21';
    getEmbeddingCache().set(retrievalQuery, cfg.embeddingModel, normalizeVector([1, 0, 0, 0]), db);

    for await (const ev of streamGenerateQuestionsEvents(
      {
        courseId: 'ugc-net',
        query: 'Article 21',
        questionTypes: ['mcq', 'fill'],
        count: 2,
        difficulty: 'medium',
        expandQuery: false,
        rerank: false,
        compress: false,
      },
      {
        db,
        vectorStore: store,
        signal: controller.signal,
        streamChatFn: async function* () {
          const splitIdx = streamedPayload.indexOf(q2Json);
          yield { message: { content: streamedPayload.slice(0, splitIdx) } };
          yield { message: { content: streamedPayload.slice(splitIdx) }, eval_count: 100 };
        },
      }
    )) {
      events.push(ev);
      if (ev.event === 'question' && ev.data.index === 0) {
        controller.abort();
      }
    }

    assert.equal(events[0].event, 'start');
    assert.equal(events[1].event, 'retrieval');
    assert.ok(events.some((e) => e.event === 'question'));
    assert.equal(events[events.length - 1].event, 'cancelled');
    assert.equal(events[events.length - 1].data.generatedCount, 1);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('7. Quality controls catch hallucinations, bad citations, duplicates, and calibrate difficulty', async () => {
  const chunks = [
    {
      id: 'chk_1',
      content:
        'In Maneka Gandhi vs Union of India (1978), the Supreme Court ruled that procedure under Article 21 must be fair, just, and reasonable.',
    },
    {
      id: 'chk_2',
      content:
        'Faraday law states induced EMF equals L times dI/dt. If L = 2 H and current changes by 5 A in 0.1 s, EMF = 100 V.',
    },
  ];

  // Valid grounded question
  const goodQuestion = {
    id: 'q_good',
    type: 'mcq',
    question: 'In which year did the Supreme Court deliver the Maneka Gandhi judgment on Article 21?',
    options: ['1950', '1973', '1978', '1985'],
    correctAnswer: ['1978'],
    explanation: 'In 1978, Maneka Gandhi vs Union of India expanded Article 21.',
    difficulty: 'easy',
    bloomLevel: 'remember',
    sourceChunks: ['chk_1'],
  };

  const goodReport = await validateQuestion(goodQuestion, chunks, {
    targetDifficulty: 'easy',
    targetBloomLevel: 'remember',
  });
  assert.equal(goodReport.valid, true);
  assert.equal(goodReport.citations.valid, true);
  assert.equal(goodReport.hallucination.passed, true);
  assert.equal(goodReport.hallucination.hallucinationRisk, 'low');
  assert.equal(goodReport.difficulty.calibrated, true);

  // Hallucinated question with invalid citation + fabricated year 1999 + mismatched difficulty
  const badQuestion = {
    id: 'q_bad',
    type: 'mcq',
    question: 'What alien treaty signed on Mars in 1999 abolished gravity?',
    options: ['Treaty A', 'Treaty B', 'Treaty C', 'Treaty D'],
    correctAnswer: ['Treaty A 1999'],
    explanation: 'Signed in 1999 on Mars according to nonexistent sources.',
    difficulty: 'easy',
    bloomLevel: 'create',
    sourceChunks: ['nonexistent_chunk'],
  };

  const badCitations = verifyCitations(badQuestion, chunks);
  assert.equal(badCitations.valid, false);
  assert.deepEqual(badCitations.invalidIds, ['nonexistent_chunk']);

  const hallucination = await detectHallucinations(badQuestion, chunks);
  assert.equal(hallucination.passed, false);
  assert.equal(hallucination.hallucinationRisk, 'high');
  assert.ok(hallucination.unsupportedClaims.some((c) => c.includes('1999')));

  // Difficulty calibration check
  const diffCheck = calibrateDifficulty(badQuestion, 'hard', 'evaluate');
  assert.equal(diffCheck.calibrated, false);
  assert.ok(diffCheck.issues.length >= 2);

  // Diversity check detects near-duplicate questions
  const div = checkDiversity([
    goodQuestion,
    { ...goodQuestion, id: 'q_dup' },
  ]);
  assert.equal(div.passed, false);
  assert.equal(div.duplicatePairs.length, 1);
});

test('8. Prompt templates, new question types, self-consistency (3 variants), batch, refine, variations & monitoring', async () => {
  const { tmpDir, vectorPath, logsDir, db } = createTempContext();
  try {
    const store = new VectorStore({ db, vectorStorePath: vectorPath });
    await store.addVectors([
      {
        chunk: {
          id: 'adv_c1',
          content:
            'Faraday law of self-inductance states e = L * (dI/dt). For L = 2 H, dI = 5 A, dt = 0.1 s, induced EMF = 100 V. Chloroplast thylakoid membranes host ATP synthase.',
          source: 'study_material',
          courseId: 'jee-main',
          subjectId: 'physics',
          topicId: 'electromagnetism',
          chapter: 'Inductance',
          difficulty: 'medium',
          tags: [],
          url: null,
        },
        embedding: normalizeVector([1, 0, 0, 0]),
      },
    ]);

    // Prompt template includes few-shot + CoT + new types
    const prompt = buildQuestionGenerationPrompt({
      courseName: 'JEE Main',
      context: '[Chunk ID: adv_c1]\n...',
      questionTypes: ['case_study', 'diagram', 'numerical', 'match'],
      count: 4,
      difficulty: 'medium',
      bloomLevel: 'apply',
    });
    assert.ok(prompt.system.includes('chain-of-thought'));
    assert.ok(prompt.user.includes('case_study'));
    assert.ok(prompt.user.includes('diagram'));
    assert.ok(prompt.user.includes('numerical'));
    assert.ok(prompt.user.includes('Few-shot'));

    // Pre-seed embedding cache so no Ollama embedding call is needed for this deterministic unit test
    const { getEmbeddingCache, getRagConfig } = await import('../../server/rag/index.mjs');
    const cfg = getRagConfig();
    const rQuery = 'inductance';
    getEmbeddingCache().set(rQuery, cfg.embeddingModel, normalizeVector([1, 0, 0, 0]), db);
    getQueryCache().invalidate();

    // Self-consistency: 3 variants where variant 2 has valid citations and accurate content
    let callIdx = 0;
    const genRes = await generateQuestionsAdvanced(
      {
        courseId: 'jee-main',
        query: 'inductance',
        questionTypes: ['numerical', 'case_study', 'diagram', 'match'],
        count: 2,
        difficulty: 'medium',
        bloomLevel: 'apply',
        selfConsistency: true,
        expandQuery: false,
        rerank: false,
        compress: false,
      },
      {
        db,
        vectorStore: store,
        variants: 3,
        chatFn: async ({ options }) => {
          callIdx++;
          if (options.temperature === 0.1) {
            // Weak variant with ungrounded chunk
            return {
              message: {
                content: JSON.stringify({
                  questions: [
                    {
                      id: 'weak1',
                      type: 'numerical',
                      question: 'Compute unknown Martian velocity.',
                      correctAnswer: '999 m/s',
                      explanation: 'Invented.',
                      sourceChunks: ['missing'],
                    },
                  ],
                }),
              },
            };
          }
          // Strong variant with valid citation, steps, and diagramRef
          return {
            message: {
              content: JSON.stringify({
                questions: [
                  {
                    id: 'strong_num',
                    type: 'numerical',
                    question: 'For L = 2 H and dI = 5 A in dt = 0.1 s, calculate induced EMF using Faraday law.',
                    steps: ['L = 2 H, dI = 5 A, dt = 0.1 s', 'e = L * dI / dt = 100 V'],
                    correctAnswer: '100 V',
                    explanation: 'Faraday law gives 100 V [adv_c1].',
                    reasoning: 'Apply e = L * dI/dt directly from adv_c1.',
                    difficulty: 'medium',
                    bloomLevel: 'apply',
                    sourceChunks: ['adv_c1'],
                  },
                  {
                    id: 'strong_diag',
                    type: 'diagram',
                    question: 'In the chloroplast schematic diagram, where does ATP synthase sit?',
                    diagramRef: {
                      placeholder: true,
                      description: 'Chloroplast thylakoid membrane schematic',
                      caption: 'Figure 1',
                    },
                    options: ['Thylakoid membrane', 'Outer wall', 'Nucleus', 'Vacuole'],
                    correctAnswer: ['Thylakoid membrane'],
                    explanation: 'Chloroplast thylakoid membranes host ATP synthase.',
                    difficulty: 'medium',
                    bloomLevel: 'apply',
                    sourceChunks: ['adv_c1'],
                  },
                ],
              }),
            },
          };
        },
      }
    );

    assert.equal(callIdx, 3);
    assert.equal(genRes.metadata.selfConsistencyVariants, 3);
    assert.equal(genRes.questions.length, 2);
    assert.equal(genRes.questions[0].type, 'numerical');
    assert.ok(Array.isArray(genRes.questions[0].steps));
    assert.equal(genRes.questions[1].type, 'diagram');
    assert.equal(genRes.questions[1].diagramRef.placeholder, true);

    // Monitoring & metrics aggregation
    recordRagMetric(
      {
        endpoint: '/api/rag/search',
        latencyMs: 42,
        cacheHit: true,
        logsDir,
      },
      db
    );
    recordRagMetric(
      {
        endpoint: '/api/rag/generate-questions',
        latencyMs: 1200,
        tokensInput: 250,
        tokensOutput: 180,
        cacheHit: false,
        logsDir,
      },
      db
    );
    recordRagMetric(
      {
        endpoint: '/api/rag/generate-questions',
        latencyMs: 300,
        error: 'TimeoutError: Ollama timeout',
        errorType: 'TimeoutError',
        logsDir,
      },
      db
    );
    recordRagFeedback(
      {
        questionId: 'strong_num',
        rating: 5,
        thumbs: 'up',
        citationAccurate: true,
        difficultyAccurate: true,
      },
      db
    );

    const summary = getRagMetricsSummary({ db });
    assert.equal(summary.retrieval.p50Ms, 42);
    assert.equal(summary.generation.count, 2);
    assert.equal(summary.generation.p95Ms, 1200);
    assert.equal(summary.errors.total, 1);
    assert.equal(summary.errors.byType.TimeoutError, 1);
    assert.equal(summary.quality.thumbsUp, 1);
    assert.equal(summary.quality.citationAccuracyRate, 1);

    // Verify structured JSONL log file was written
    const logFiles = fs.readdirSync(logsDir);
    assert.ok(logFiles.some((f) => f.endsWith('.jsonl')));
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('9. Integration: full pipeline (ingest -> hybrid search -> rerank -> compress -> generate) + cache speedup + new API routes', async () => {
  // Verify production technoedu.db has Phase 3 tables & FTS5 initialized
  const realDb = getDb();
  const tableNames = realDb
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('rag_chunks_fts', 'rag_embedding_cache', 'rag_metrics', 'rag_feedback')"
    )
    .all()
    .map((r) => r.name);
  assert.ok(tableNames.includes('rag_chunks_fts'));
  assert.ok(tableNames.includes('rag_embedding_cache'));
  assert.ok(tableNames.includes('rag_metrics'));
  assert.ok(tableNames.includes('rag_feedback'));

  const { tmpDir, vectorPath, db } = createTempContext();
  try {
    const store = new VectorStore({ db, vectorStorePath: vectorPath });
    await ingestDocuments(
      [
        {
          id: 'int_bio_1',
          content:
            'Photosynthesis consists of light-dependent reactions in the thylakoid membrane and the Calvin cycle in the stroma. ' +
            'During light-dependent reactions, chlorophyll absorbs photons to split water molecules, releasing oxygen and producing ATP and NADPH. ' +
            'Unrelated gardening tip: clay pots dry faster than plastic pots in summer.',
          source: 'study_material',
          courseId: 'neet-ug',
          subjectId: 'biology',
          topicId: 'photosynthesis',
          chapter: 'Photosynthesis in Higher Plants',
          difficulty: 'medium',
          tags: ['photosynthesis', 'calvin-cycle'],
        },
        {
          id: 'int_bio_2',
          content:
            'In the Calvin cycle, RuBisCO catalyzes carbon fixation by combining CO2 with RuBP to form 3-phosphoglycerate, using ATP and NADPH from the light reactions.',
          source: 'study_material',
          courseId: 'neet-ug',
          subjectId: 'biology',
          topicId: 'photosynthesis',
          chapter: 'Calvin Cycle',
          difficulty: 'medium',
          tags: ['rubisco', 'calvin-cycle'],
        },
      ],
      { vectorStore: store, db }
    );

    getQueryCache().invalidate();

    // 1. Live full retrieval pipeline (hybrid search + expansion + rerank + compression)
    const first = await retrieveContext({
      query: 'How does photosynthesis produce ATP and fix carbon dioxide?',
      courseId: 'neet-ug',
      topK: 2,
      expandQuery: true,
      rerank: true,
      compress: true,
      vectorStore: store,
      db,
    });
    assert.ok(first.chunks.length >= 1);
    assert.equal(first.stats.hybridEnabled, true);
    assert.equal(first.stats.reranked, true);
    assert.equal(first.stats.cacheHit, false);

    // 2. Repeated query hits QueryCache with near-zero latency
    const second = await retrieveContext({
      query: 'How does photosynthesis produce ATP and fix carbon dioxide?',
      courseId: 'neet-ug',
      topK: 2,
      expandQuery: true,
      rerank: true,
      compress: true,
      vectorStore: store,
      db,
    });
    assert.equal(second.stats.cacheHit, true);
    assert.ok(second.stats.latencyMs <= first.stats.latencyMs);

    // 3. Live generation using full pipeline
    const gen = await generateQuestionsAdvanced(
      {
        courseId: 'neet-ug',
        query: 'light-dependent reactions and Calvin cycle',
        questionTypes: ['mcq'],
        count: 1,
        difficulty: 'medium',
        bloomLevel: 'understand',
      },
      { db, vectorStore: store }
    );
    assert.equal(gen.questions.length, 1);
    assert.ok(gen.questions[0].sourceChunks.length >= 1);
    assert.ok(gen.metadata.qualityReport);

    // 4. Test new API endpoints over real HTTP server for SSE + JSON routes
    const studentUser = {
      id: 'stu_p3',
      role: 'student',
      learningProfile: { active_course_id: 'neet-ug', primary_course_id: 'neet-ug' },
      enrollments: [{ course_id: 'neet-ug' }],
    };

    const server = http.createServer(async (req, res) => {
      const urlObj = new URL(req.url, 'http://127.0.0.1');
      const sendJson = (r, code, data) => {
        r.statusCode = code;
        r.setHeader('Content-Type', 'application/json');
        r.end(JSON.stringify(data));
      };
      const parseJsonBody = (r) =>
        new Promise((resolve) => {
          let raw = '';
          r.on('data', (c) => (raw += c));
          r.on('end', () => resolve(raw ? JSON.parse(raw) : {}));
        });
      await handleRagRoutes({
        req,
        res,
        pathname: urlObj.pathname,
        urlObj,
        db,
        vectorStore: store,
        sendJson,
        parseJsonBody,
        requireAuth: () => studentUser,
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      // Validate-question endpoint
      const valRes = await fetch(`${base}/api/rag/validate-question`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId: 'neet-ug',
          question: gen.questions[0],
        }),
      });
      assert.equal(valRes.status, 200);
      const valData = await valRes.json();
      assert.equal(valData.success, true);
      assert.ok(typeof valData.validation.overallScore === 'number');

      // Refine-question endpoint
      const refRes = await fetch(`${base}/api/rag/refine-question`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId: 'neet-ug',
          question: gen.questions[0],
          feedback: 'Make the explanation slightly more concise.',
        }),
      });
      assert.equal(refRes.status, 200);
      const refData = await refRes.json();
      assert.equal(refData.success, true);
      assert.ok(refData.question.question);

      // Variations endpoint
      const varRes = await fetch(`${base}/api/rag/variations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId: 'neet-ug',
          question: gen.questions[0],
          count: 2,
        }),
      });
      assert.equal(varRes.status, 200);
      const varData = await varRes.json();
      assert.equal(varData.success, true);
      assert.ok(varData.variations.length >= 1);

      // Batch generation endpoint (disable extra retrieval LLM passes here since full pipeline was tested above)
      const batchRes = await fetch(`${base}/api/rag/generate-questions/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            {
              courseId: 'neet-ug',
              query: 'Calvin cycle',
              questionTypes: ['mcq'],
              count: 1,
              difficulty: 'medium',
              expandQuery: false,
              rerank: false,
              compress: false,
            },
            {
              courseId: 'neet-ug',
              query: 'thylakoid',
              questionTypes: ['fill'],
              count: 1,
              difficulty: 'easy',
              expandQuery: false,
              rerank: false,
              compress: false,
            },
          ],
          concurrency: 2,
        }),
      });
      assert.equal(batchRes.status, 200);
      const batchData = await batchRes.json();
      assert.equal(batchData.success, true);
      assert.equal(batchData.total, 2);
      assert.equal(batchData.succeeded, 2);

      // SSE Streaming endpoint end-to-end
      const sseRes = await fetch(`${base}/api/rag/generate-questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          courseId: 'neet-ug',
          query: 'RuBisCO carbon fixation',
          questionTypes: ['mcq'],
          count: 1,
          difficulty: 'medium',
          expandQuery: false,
          rerank: false,
          compress: false,
          stream: true,
        }),
      });
      assert.equal(sseRes.status, 200);
      assert.ok(sseRes.headers.get('content-type').includes('text/event-stream'));
      const sseText = await sseRes.text();
      assert.ok(sseText.includes('event: start'));
      assert.ok(sseText.includes('event: retrieval'));
      assert.ok(sseText.includes('event: complete'));

      // Feedback + Metrics endpoint
      const fbRes = await fetch(`${base}/api/rag/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: gen.questions[0].id,
          rating: 5,
          thumbs: 'up',
          citationAccurate: true,
          difficultyAccurate: true,
        }),
      });
      assert.equal(fbRes.status, 200);

      const metricsRes = await fetch(`${base}/api/rag/metrics`);
      assert.equal(metricsRes.status, 200);
      const metricsData = await metricsRes.json();
      assert.equal(metricsData.success, true);
      assert.ok(metricsData.metrics.totalRequests >= 4);
      assert.equal(metricsData.metrics.quality.thumbsUp, 1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
