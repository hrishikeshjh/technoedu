import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';

import { initDatabase, getDb } from '../../server/db.mjs';
import { apiMiddleware } from '../../server/apiMiddleware.mjs';
import {
  splitText,
  chunkDocument,
  normalizeVector,
  embedText,
  checkOllamaHealth,
  VectorStore,
  extractTextFromPdf,
  ingestDocuments,
  retrieveContext,
  generateQuestions,
  handleRagRoutes,
} from '../../server/rag/index.mjs';

function createTempContext() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'technoedu-rag-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const vectorPath = path.join(tmpDir, 'vectorstore');
  const db = new DatabaseSync(dbPath);
  initDatabase(db);
  return { tmpDir, dbPath, vectorPath, db };
}

test('1. Chunker splits text cleanly within chunkSize and preserves metadata', () => {
  const sample = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}: Fundamental Rights under the Constitution of India guarantee equality and liberty to citizens.`).join('\n\n');
  const chunks = splitText(sample, { chunkSize: 220, chunkOverlap: 40 });
  assert.ok(chunks.length > 2, 'Expected multiple chunks');
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 220, `Chunk exceeded chunkSize: ${chunk.length}`);
  }

  const docChunks = chunkDocument(
    {
      id: 'polity_doc_1',
      content: sample,
      source: 'study_material',
      courseId: 'ugc-net',
      subjectId: 'ugc-p1',
      topicId: 'polity',
      chapter: 'Fundamental Rights',
      difficulty: 'medium',
      tags: ['constitution', 'rights'],
    },
    { chunkSize: 220, chunkOverlap: 40 }
  );

  assert.equal(docChunks[0].id, 'polity_doc_1_chunk_0');
  assert.equal(docChunks[0].courseId, 'ugc-net');
  assert.deepEqual(docChunks[0].tags, ['constitution', 'rights']);
});

test('2. VectorStore works with FAISS backend (add, search, filter, reload, delete, reset)', async () => {
  const { tmpDir, vectorPath, db } = createTempContext();
  try {
    const store = new VectorStore({ db, vectorStorePath: vectorPath });
    await store.init();
    assert.equal(store.backend, 'faiss');

    const v1 = normalizeVector([1, 0, 0, 0]);
    const v2 = normalizeVector([0.9, 0.435, 0, 0]);
    const v3 = normalizeVector([0, 0, 1, 0]);

    const addRes = await store.addVectors([
      {
        chunk: {
          id: 'c_ugc_1',
          content: 'Article 21 protects life and personal liberty.',
          source: 'study_material',
          courseId: 'ugc-net',
          subjectId: 'ugc-p1',
          topicId: 'rights',
          chapter: 'Ch 1',
          difficulty: 'medium',
          tags: ['polity'],
          url: null,
        },
        embedding: v1,
      },
      {
        chunk: {
          id: 'c_neet_1',
          content: 'Mitochondria is the powerhouse of the eukaryotic cell.',
          source: 'study_material',
          courseId: 'neet-ug',
          subjectId: 'neet-bio',
          topicId: 'cell',
          chapter: 'Ch 2',
          difficulty: 'easy',
          tags: ['biology'],
          url: null,
        },
        embedding: v2,
      },
      {
        chunk: {
          id: 'c_ugc_2',
          content: 'Research methodology involves hypothesis formulation and sampling.',
          source: 'study_material',
          courseId: 'ugc-net',
          subjectId: 'ugc-p1',
          topicId: 'research',
          chapter: 'Ch 3',
          difficulty: 'medium',
          tags: ['research'],
          url: null,
        },
        embedding: v3,
      },
    ]);

    assert.equal(addRes.added, 3);
    assert.equal(addRes.totalVectors, 3);
    assert.ok(fs.existsSync(path.join(vectorPath, 'index.faiss')));

    // Filtered search by courseId must isolate results
    const ugcResults = await store.search(v2, { topK: 5, courseId: 'ugc-net' });
    assert.equal(ugcResults.length, 2);
    assert.ok(ugcResults.every((r) => r.courseId === 'ugc-net'));
    assert.equal(ugcResults[0].id, 'c_ugc_1');

    // Reload from disk
    const reloadedStore = new VectorStore({ db, vectorStorePath: vectorPath });
    await reloadedStore.init();
    assert.equal(reloadedStore.getTotalVectors(), 3);

    // Delete NEET chunk and verify FAISS + SQLite stay synced
    await reloadedStore.deleteByFilter({ courseId: 'neet-ug' });
    assert.equal(reloadedStore.getTotalVectors(), 2);

    const remaining = await reloadedStore.search(v3, { topK: 5 });
    assert.equal(remaining[0].id, 'c_ugc_2');

    await reloadedStore.reset();
    assert.equal(reloadedStore.getTotalVectors(), 0);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('3. VectorStore SQLite Float32Array fallback works identically', async () => {
  const { tmpDir, vectorPath, db } = createTempContext();
  try {
    const store = new VectorStore({
      db,
      vectorStorePath: vectorPath,
      forceSqliteFallback: true,
    });
    await store.init();
    assert.equal(store.backend, 'sqlite');

    const v1 = normalizeVector([1, 0, 0, 0]);
    const v2 = normalizeVector([0, 1, 0, 0]);

    await store.addVectors([
      {
        chunk: {
          id: 'sq_1',
          content: 'Newton second law states F = ma.',
          source: 'study_material',
          courseId: 'jee-main',
          subjectId: 'jee-phy',
          topicId: 'mechanics',
          chapter: 'Laws of Motion',
          difficulty: 'easy',
          tags: ['physics'],
          url: null,
        },
        embedding: v1,
      },
      {
        chunk: {
          id: 'sq_2',
          content: 'Thermodynamics deals with heat and entropy.',
          source: 'study_material',
          courseId: 'jee-main',
          subjectId: 'jee-phy',
          topicId: 'thermo',
          chapter: 'Thermodynamics',
          difficulty: 'medium',
          tags: ['physics'],
          url: null,
        },
        embedding: v2,
      },
    ]);

    const res = await store.search(v1, { topK: 1, courseId: 'jee-main' });
    assert.equal(res.length, 1);
    assert.equal(res[0].id, 'sq_1');
    assert.ok(res[0].score > 0.99);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. PDF extraction via pdf-parse v2 works on local NCERT PDF', async () => {
  const samplePdf = path.resolve(process.cwd(), 'public/materials/ncert/lehs3/lehs301.pdf');
  assert.ok(fs.existsSync(samplePdf), 'Sample NCERT PDF should exist');
  const { text, numPages } = await extractTextFromPdf(samplePdf);
  assert.ok(numPages > 0, 'Expected page count > 0');
  assert.ok(text.trim().length > 100, 'Expected extracted text from PDF');
});

test('5. Ollama health, live embeddings, ingestion, retrieval, question generation & /api/rag/* routes', async () => {
  const health = await checkOllamaHealth();
  assert.equal(health.reachable, true, 'Ollama must be reachable on localhost:11434');
  assert.equal(health.embeddingModelAvailable, true, `Embedding model ${health.embeddingModel} must be installed`);
  assert.equal(health.llmModelAvailable, true, `LLM model ${health.llmModel} must be installed`);

  const emb1 = await embedText('Fundamental Rights in the Indian Constitution');
  const emb2 = await embedText('Fundamental Rights in the Indian Constitution');
  assert.equal(emb1.length, emb2.length);
  assert.ok(emb1.length > 0);
  // Check unit norm
  const norm = Math.sqrt(emb1.reduce((acc, v) => acc + v * v, 0));
  assert.ok(Math.abs(norm - 1) < 1e-4, `Expected unit norm, got ${norm}`);

  const { tmpDir, vectorPath, db } = createTempContext();
  try {
    const store = new VectorStore({ db, vectorStorePath: vectorPath });
    const ingestRes = await ingestDocuments(
      [
        {
          id: 'doc_const_21',
          content:
            'Article 21 of the Constitution of India states that no person shall be deprived of his life or personal liberty except according to procedure established by law. In Maneka Gandhi vs Union of India (1978), the Supreme Court expanded Article 21 to require that such procedure must be fair, just, and reasonable, not arbitrary or oppressive.',
          source: 'study_material',
          courseId: 'ugc-net',
          subjectId: 'ugc-p1',
          topicId: 'polity',
          chapter: 'Fundamental Rights',
          difficulty: 'medium',
          tags: ['article-21', 'constitution'],
        },
      ],
      { vectorStore: store, db }
    );

    assert.equal(ingestRes.documentsProcessed, 1);
    assert.ok(ingestRes.chunksCreated >= 1);

    const logRow = db.prepare('SELECT * FROM rag_ingestion_log WHERE id = ?').get(ingestRes.logId);
    assert.equal(logRow.status, 'completed');

    const retrieved = await retrieveContext({
      query: 'Article 21 personal liberty Maneka Gandhi case',
      courseId: 'ugc-net',
      topK: 3,
      vectorStore: store,
    });
    assert.ok(retrieved.chunks.length >= 1);
    assert.ok(retrieved.chunks[0].content.includes('Article 21'));

    const genRes = await generateQuestions(
      {
        courseId: 'ugc-net',
        query: 'Article 21 and Maneka Gandhi judgment',
        questionTypes: ['mcq'],
        count: 1,
        difficulty: 'medium',
        bloomLevel: 'understand',
      },
      { db, vectorStore: store }
    );
    assert.ok(genRes.testId);
    assert.equal(genRes.questions.length, 1);
    assert.ok(genRes.questions[0].question.length > 10);
    assert.ok(genRes.questions[0].sourceChunks.length >= 1);

    // Test handleRagRoutes directly with mock req/res for course isolation & admin guard
    const invokeRoute = async ({ method, url, body, user }) => {
      let statusCode = 200;
      let payload = null;
      const req = { method, url, headers: {} };
      const res = { statusCode: 200, setHeader() {}, end() {} };
      const urlObj = new URL(url, 'http://localhost');
      await handleRagRoutes({
        req,
        res,
        pathname: urlObj.pathname,
        urlObj,
        db,
        vectorStore: store,
        sendJson: (_res, code, data) => {
          statusCode = code;
          payload = data;
        },
        parseJsonBody: async () => body || {},
        requireAuth: () => user,
      });
      return { statusCode, payload };
    };

    const studentUser = {
      id: 'stu_1',
      role: 'student',
      learningProfile: { active_course_id: 'ugc-net', primary_course_id: 'ugc-net' },
      enrollments: [{ course_id: 'ugc-net' }],
    };
    const adminUser = { ...studentUser, id: 'adm_1', role: 'admin' };

    // Student cannot ingest
    const stuIngest = await invokeRoute({
      method: 'POST',
      url: '/api/rag/ingest',
      body: { documents: [] },
      user: studentUser,
    });
    assert.equal(stuIngest.statusCode, 403);

    // Student cannot search un-enrolled course
    const crossSearch = await invokeRoute({
      method: 'GET',
      url: '/api/rag/search?q=liberty&courseId=neet-ug',
      user: studentUser,
    });
    assert.equal(crossSearch.statusCode, 403);

    // Student CAN search enrolled course
    const validSearch = await invokeRoute({
      method: 'GET',
      url: '/api/rag/search?q=Article%2021',
      user: studentUser,
    });
    assert.equal(validSearch.statusCode, 200);
    assert.ok(validSearch.payload.results.length >= 1);

    // Admin status check
    const statusRes = await invokeRoute({
      method: 'GET',
      url: '/api/rag/status',
      user: adminUser,
    });
    assert.equal(statusRes.statusCode, 200);
    assert.equal(statusRes.payload.vectorStore.backend, 'faiss');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('6. apiMiddleware exposes /api/rag/status with requireAuth protection', async () => {
  // Verify technoedu.db has the new tables initialized
  const realDb = getDb();
  const tables = realDb
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('rag_chunks', 'rag_ingestion_log')")
    .all()
    .map((r) => r.name);
  assert.ok(tables.includes('rag_chunks'));
  assert.ok(tables.includes('rag_ingestion_log'));

  const middlewareObj = apiMiddleware();
  const handlers = [];
  middlewareObj.configureServer({
    middlewares: { use: (fn) => handlers.push(fn) },
  });

  const server = http.createServer((req, res) => {
    handlers[0](req, res, () => {
      res.statusCode = 404;
      res.end('Not found');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const unauthRes = await fetch(`http://127.0.0.1:${port}/api/rag/status`);
    assert.equal(unauthRes.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
