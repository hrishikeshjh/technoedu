import crypto from 'node:crypto';
import { getDb } from '../db.mjs';
import { getRagConfig } from './config.mjs';
import { ollamaChat } from './embeddings.mjs';
import {
  buildQuestionGenerationPrompt,
  buildRefineQuestionPrompt,
  buildValidationPrompt,
  buildVariationsPrompt,
} from './prompts.mjs';
import { retrieveContext } from './retriever.mjs';
import {
  BatchGenerateRequestSchema,
  GeneratedQuestionSchema,
  GenerateQuestionsRequestSchema,
  RefineQuestionRequestSchema,
  ValidateQuestionRequestSchema,
  VariationsRequestSchema,
} from './types.mjs';

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'from', 'as',
  'and', 'or', 'not', 'but', 'if', 'into', 'than', 'that', 'this',
  'which', 'what', 'who', 'whom', 'how', 'when', 'where', 'why', 'following',
]);

const BLOOM_TO_DIFFICULTY = {
  remember: ['easy', 'medium'],
  understand: ['easy', 'medium'],
  apply: ['medium', 'hard'],
  analyze: ['medium', 'hard'],
  evaluate: ['hard', 'medium'],
  create: ['hard'],
};

function tokenizeContent(text) {
  return (String(text || '').toLowerCase().match(/[\p{L}\p{N}_]+/gu) || []).filter(
    (t) => t.length > 2 && !STOPWORDS.has(t)
  );
}

export function parseJsonFromLlm(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('LLM returned empty response');
  }

  const trimmed = rawText.trim();
  const candidates = [trimmed];

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch) {
    candidates.push(fencedMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.questions)) return parsed.questions;
      if (parsed && parsed.question && typeof parsed.question === 'object') return [parsed.question];
      if (parsed && typeof parsed === 'object' && parsed.question) return [parsed];
    } catch {
      // Try next candidate
    }
  }

  throw new Error('Failed to parse valid JSON questions from LLM response');
}

function parseJsonObjectFromLlm(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // next
    }
  }
  return null;
}

export function resolveCourseScopeNames(db, { courseId, subjectIds, topicIds }) {
  if (!db) return { courseName: courseId, subjectName: null, topicName: null };
  let courseName = courseId;
  try {
    const courseRow = db.prepare('SELECT name FROM courses WHERE id = ?').get(courseId);
    if (courseRow?.name) courseName = courseRow.name;
  } catch {
    // ignore
  }

  let subjectName = null;
  if (Array.isArray(subjectIds) && subjectIds.length > 0) {
    try {
      const placeholders = subjectIds.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT name FROM course_subjects WHERE id IN (${placeholders})`)
        .all(...subjectIds);
      subjectName = rows.length > 0 ? rows.map((r) => r.name).join(', ') : subjectIds.join(', ');
    } catch {
      subjectName = subjectIds.join(', ');
    }
  }

  let topicName = null;
  if (Array.isArray(topicIds) && topicIds.length > 0) {
    try {
      const placeholders = topicIds.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT name FROM course_topics WHERE id IN (${placeholders})`)
        .all(...topicIds);
      topicName = rows.length > 0 ? rows.map((r) => r.name).join(', ') : topicIds.join(', ');
    } catch {
      topicName = topicIds.join(', ');
    }
  }

  return { courseName, subjectName, topicName };
}

/**
 * Verifies that every question cites valid source chunk IDs and has lexical grounding in those chunks.
 */
export function verifyCitations(question, contextChunks = []) {
  const chunkMap = new Map(
    (contextChunks || []).map((c) => [c.id, c.originalContent || c.content || ''])
  );
  const citedIds = Array.isArray(question?.sourceChunks) ? question.sourceChunks : [];
  const validIds = citedIds.filter((id) => chunkMap.has(id));
  const invalidIds = citedIds.filter((id) => !chunkMap.has(id));
  const issues = [];

  if (citedIds.length === 0) {
    issues.push('Question has no sourceChunks citations');
  }
  if (invalidIds.length > 0) {
    issues.push(`Unknown sourceChunks cited: ${invalidIds.join(', ')}`);
  }

  const citedText = validIds.map((id) => chunkMap.get(id)).join(' ');
  const answerText = Array.isArray(question?.correctAnswer)
    ? question.correctAnswer.join(' ')
    : String(question?.correctAnswer || '');
  const claimTokens = new Set(tokenizeContent(`${question?.question || ''} ${answerText}`));
  const citedTokens = new Set(tokenizeContent(citedText));

  let overlapCount = 0;
  for (const t of claimTokens) {
    if (citedTokens.has(t)) overlapCount++;
  }
  const overlapScore =
    claimTokens.size > 0 ? Number((overlapCount / claimTokens.size).toFixed(4)) : 0;

  if (validIds.length > 0 && overlapScore < 0.1) {
    issues.push('Low lexical overlap between question/answer and cited chunks');
  }

  const valid =
    validIds.length > 0 &&
    invalidIds.length === 0 &&
    (contextChunks.length === 0 || overlapScore >= 0.1);

  return {
    valid,
    citedCount: citedIds.length,
    validIds,
    invalidIds,
    overlapScore,
    issues,
  };
}

/**
 * Cross-checks facts, numbers, and terminology against retrieved context to detect hallucinations.
 */
export async function detectHallucinations(question, contextChunks = [], options = {}) {
  const contextText = (contextChunks || [])
    .map((c) => c.originalContent || c.content || '')
    .join(' ');
  const issues = [];
  const unsupportedClaims = [];

  if (!contextText.trim()) {
    return {
      passed: false,
      hallucinationRisk: 'high',
      groundingScore: 0,
      unsupportedClaims: ['No context provided to verify question claims'],
      issues: ['No context provided'],
    };
  }

  const answerStr = Array.isArray(question?.correctAnswer)
    ? question.correctAnswer.join(' ')
    : String(question?.correctAnswer || '');
  const checkText = `${question?.question || ''} ${answerStr} ${question?.explanation || ''}`;

  const contextTokens = new Set(tokenizeContent(contextText));
  const checkTokens = tokenizeContent(checkText);
  const uniqueCheckTokens = Array.from(new Set(checkTokens));

  let matched = 0;
  for (const token of uniqueCheckTokens) {
    if (contextTokens.has(token)) matched++;
  }
  const groundingScore =
    uniqueCheckTokens.length > 0
      ? Number((matched / uniqueCheckTokens.length).toFixed(4))
      : 0;

  // Check multi-digit years/numbers (e.g. 1978, 42nd, 2023) in non-numerical questions
  if (question?.type !== 'numerical') {
    const contextNumbers = new Set(contextText.match(/\b\d{2,4}\b/g) || []);
    const answerNumbers = Array.from(
      new Set(`${answerStr} ${question?.explanation || ''}`.match(/\b\d{2,4}\b/g) || [])
    );
    for (const num of answerNumbers) {
      if (!contextNumbers.has(num)) {
        unsupportedClaims.push(`Unverified numeric fact "${num}" not found in retrieved context`);
      }
    }
  }

  if (options.useLlm && (options.chatFn || contextText.length > 0)) {
    const config = getRagConfig();
    const chatFn =
      options.chatFn ||
      ((payload) => ollamaChat(payload, { signal: options.signal }));
    const { system, user } = buildValidationPrompt({
      question,
      context: contextText.slice(0, 6000),
    });
    try {
      const resp = await chatFn({
        model: options.model || config.llmModel,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        format: 'json',
        options: { temperature: 0, num_predict: 256 },
      });
      const parsed = parseJsonObjectFromLlm(resp?.message?.content || '');
      if (parsed) {
        if (parsed.grounded === false && Array.isArray(parsed.unsupportedClaims)) {
          unsupportedClaims.push(...parsed.unsupportedClaims.map(String));
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  if (groundingScore < 0.2) {
    issues.push(`Low context grounding score (${groundingScore})`);
  }
  if (unsupportedClaims.length > 0) {
    issues.push(...unsupportedClaims);
  }

  let hallucinationRisk = 'low';
  if (groundingScore < 0.15 || unsupportedClaims.length >= 2) {
    hallucinationRisk = 'high';
  } else if (groundingScore < 0.25 || unsupportedClaims.length === 1) {
    hallucinationRisk = 'medium';
  }

  return {
    passed: hallucinationRisk !== 'high',
    hallucinationRisk,
    groundingScore,
    unsupportedClaims,
    issues,
  };
}

/**
 * Validates whether question difficulty aligns with Bloom's taxonomy level and structural complexity.
 */
export function calibrateDifficulty(question, targetDifficulty, targetBloomLevel) {
  const qDiff = String(question?.difficulty || 'medium').toLowerCase();
  const qBloom = String(question?.bloomLevel || targetBloomLevel || 'understand').toLowerCase();
  const expectedDiffs = BLOOM_TO_DIFFICULTY[qBloom] || ['easy', 'medium', 'hard'];
  const issues = [];

  const hasMultiStep =
    (Array.isArray(question?.steps) && question.steps.length >= 2) ||
    (Array.isArray(question?.subQuestions) && question.subQuestions.length >= 2) ||
    ['ar', 'match', 'case_study', 'long'].includes(question?.type);

  let estimatedDifficulty = qDiff;
  if (hasMultiStep && qDiff === 'easy') {
    estimatedDifficulty = 'medium';
  } else if (qBloom === 'remember' && !hasMultiStep && qDiff === 'hard') {
    estimatedDifficulty = 'easy';
  } else if (['evaluate', 'create'].includes(qBloom)) {
    estimatedDifficulty = 'hard';
  }

  if (!expectedDiffs.includes(qDiff)) {
    issues.push(
      `Difficulty "${qDiff}" misaligned with Bloom's level "${qBloom}" (expected ${expectedDiffs.join('/')})`
    );
  }

  if (
    targetDifficulty &&
    targetDifficulty !== 'mixed' &&
    qDiff !== targetDifficulty.toLowerCase()
  ) {
    issues.push(`Difficulty "${qDiff}" differs from requested "${targetDifficulty}"`);
  }

  if (targetBloomLevel && qBloom !== targetBloomLevel.toLowerCase()) {
    issues.push(`Bloom level "${qBloom}" differs from requested "${targetBloomLevel}"`);
  }

  const calibrated = issues.length === 0;
  const score = Math.max(0, Number((1 - issues.length * 0.25).toFixed(2)));

  return {
    calibrated,
    estimatedDifficulty,
    estimatedBloomLevel: qBloom,
    score,
    issues,
  };
}

/**
 * Evaluates topic & phrasing diversity across a set of generated questions.
 */
export function checkDiversity(questions = []) {
  if (!Array.isArray(questions) || questions.length <= 1) {
    const chunkSet = new Set(questions?.[0]?.sourceChunks || []);
    return {
      passed: true,
      diversityScore: 1,
      duplicatePairs: [],
      uniqueChunkCount: chunkSet.size,
    };
  }

  const tokenSets = questions.map((q) => new Set(tokenizeContent(q.question || '')));
  const duplicatePairs = [];
  let maxSimSum = 0;
  let pairCount = 0;

  for (let i = 0; i < questions.length; i++) {
    for (let j = i + 1; j < questions.length; j++) {
      const a = tokenSets[i];
      const b = tokenSets[j];
      let intersection = 0;
      for (const tok of a) {
        if (b.has(tok)) intersection++;
      }
      const union = a.size + b.size - intersection;
      const jaccard = union > 0 ? intersection / union : 0;
      maxSimSum += jaccard;
      pairCount++;

      if (jaccard >= 0.72) {
        duplicatePairs.push({ i, j, similarity: Number(jaccard.toFixed(3)) });
      }
    }
  }

  const avgSim = pairCount > 0 ? maxSimSum / pairCount : 0;
  const diversityScore = Number(Math.max(0, 1 - avgSim).toFixed(4));
  const uniqueChunks = new Set(questions.flatMap((q) => q.sourceChunks || []));

  return {
    passed: duplicatePairs.length === 0,
    diversityScore,
    duplicatePairs,
    uniqueChunkCount: uniqueChunks.size,
  };
}

/**
 * Full quality validation report for a single question.
 */
export async function validateQuestion(question, contextChunks = [], options = {}) {
  const schemaRes = GeneratedQuestionSchema.safeParse(question);
  const citations = verifyCitations(question, contextChunks);
  const hallucination = await detectHallucinations(question, contextChunks, options);
  const difficulty = calibrateDifficulty(
    question,
    options.targetDifficulty,
    options.targetBloomLevel
  );

  const issues = [
    ...(schemaRes.success ? [] : ['Schema validation failed']),
    ...citations.issues,
    ...hallucination.issues,
    ...difficulty.issues,
  ];

  const overallScore = Number(
    (
      (schemaRes.success ? 0.25 : 0) +
      (citations.valid ? 0.3 : citations.overlapScore * 0.2) +
      hallucination.groundingScore * 0.25 +
      difficulty.score * 0.2
    ).toFixed(4)
  );

  return {
    valid: schemaRes.success && hallucination.passed && (contextChunks.length === 0 || citations.validIds.length > 0),
    overallScore,
    schemaValid: schemaRes.success,
    citations,
    hallucination,
    difficulty,
    issues,
  };
}

function findBestMatchingChunks(questionText, chunks, limit = 2) {
  const qTokens = new Set(tokenizeContent(questionText));
  if (qTokens.size === 0 || chunks.length === 0) {
    return chunks.slice(0, limit).map((c) => c.id);
  }
  const scored = chunks.map((c) => {
    const cTokens = tokenizeContent(c.originalContent || c.content || '');
    let hits = 0;
    for (const t of cTokens) {
      if (qTokens.has(t)) hits++;
    }
    return { id: c.id, hits };
  });
  scored.sort((a, b) => b.hits - a.hits);
  return scored.slice(0, limit).map((s) => s.id);
}

function normalizeQuestionList(rawQuestions, params, chunks) {
  const validChunkIds = new Set(chunks.map((c) => c.id));
  const normalized = [];

  for (let i = 0; i < rawQuestions.length && normalized.length < params.count; i++) {
    const parsed = GeneratedQuestionSchema.safeParse(rawQuestions[i]);
    if (!parsed.success) continue;

    const q = parsed.data;
    const citedChunks = (q.sourceChunks || []).filter((id) => validChunkIds.has(id));
    const resolvedType = params.questionTypes.includes(q.type) ? q.type : params.questionTypes[0];

    const item = {
      id: q.id || `q_${crypto.randomUUID().slice(0, 8)}`,
      type: resolvedType,
      question: q.question,
      ...(q.options && q.options.length > 0 ? { options: q.options } : {}),
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      ...(q.reasoning ? { reasoning: q.reasoning } : {}),
      ...(q.subQuestions && q.subQuestions.length > 0 ? { subQuestions: q.subQuestions } : {}),
      ...(q.steps && q.steps.length > 0 ? { steps: q.steps } : {}),
      ...(q.diagramRef ? { diagramRef: q.diagramRef } : {}),
      ...(q.matrix ? { matrix: q.matrix } : {}),
      difficulty: q.difficulty || (params.difficulty === 'mixed' ? 'medium' : params.difficulty),
      bloomLevel: q.bloomLevel || params.bloomLevel || 'understand',
      sourceChunks:
        citedChunks.length > 0 ? citedChunks : findBestMatchingChunks(q.question, chunks, 2),
      metadata: {
        courseId: params.courseId,
        subjectId: q.metadata?.subjectId ?? params.subjectIds?.[0] ?? null,
        topicId: q.metadata?.topicId ?? params.topicIds?.[0] ?? null,
      },
    };

    normalized.push(item);
  }

  return normalized;
}

/**
 * Enhanced Phase 3 question generator:
 * - Hybrid + expanded + reranked + compressed retrieval
 * - Few-shot + Chain-of-Thought prompts
 * - Self-consistency (3 variants when enabled, picks best)
 * - Citation verification, hallucination detection, difficulty calibration, diversity check
 */
export async function generateQuestionsAdvanced(rawParams, deps = {}) {
  const startedAt = Date.now();
  const params = GenerateQuestionsRequestSchema.parse(rawParams);
  const db = deps.db || getDb();
  const config = getRagConfig();
  const { courseName, subjectName, topicName } = resolveCourseScopeNames(db, params);

  const retrievalQuery = params.query
    ? [params.query, topicName, subjectName].filter(Boolean).join(' ')
    : [topicName, subjectName, courseName, 'key concepts definitions principles']
        .filter(Boolean)
        .join(' ');

  const retrievalTopK = Math.min(
    Math.max(config.finalTopK, params.count * 2),
    Math.max(3, params.count * 2)
  );
  const maxContextChars = Math.min(8000, Math.max(2400, params.count * 1400));

  const retrieval = await retrieveContext({
    query: retrievalQuery,
    courseId: params.courseId,
    subjectIds: params.subjectIds,
    topicIds: params.topicIds,
    difficulty: params.difficulty === 'mixed' ? undefined : params.difficulty,
    topK: retrievalTopK,
    maxContextChars,
    hybridWeight: params.hybridWeight,
    expandQuery: params.expandQuery,
    rerank: params.rerank,
    compress: params.compress,
    signal: deps.signal,
    vectorStore: deps.vectorStore,
    db,
  });

  if (retrieval.chunks.length === 0) {
    return {
      testId: crypto.randomUUID(),
      questions: [],
      metadata: {
        generatedAt: new Date().toISOString(),
        modelUsed: config.llmModel,
        retrievalStats: retrieval.stats,
        latencyMs: Date.now() - startedAt,
        warning: 'No indexed study material chunks found for the requested course/filters.',
      },
    };
  }

  const { system, user } = buildQuestionGenerationPrompt({
    courseName,
    subjectName,
    topicName,
    context: retrieval.contextText,
    questionTypes: params.questionTypes,
    count: params.count,
    difficulty: params.difficulty,
    bloomLevel: params.bloomLevel || 'understand',
    previousQuestions: params.previousQuestionIds || [],
  });

  const useSelfConsistency = params.selfConsistency ?? config.selfConsistency;
  const variantCount = deps.variants ?? (useSelfConsistency ? 3 : 1);
  const temperatures = variantCount > 1 ? [0.1, 0.25, 0.4].slice(0, variantCount) : [0.1];

  const chatFn =
    deps.chatFn ||
    ((payload) => ollamaChat(payload, { baseUrl: config.ollamaBaseUrl, signal: deps.signal }));

  let tokensInput = 0;
  let tokensOutput = 0;

  const variantResults = await Promise.all(
    temperatures.map(async (temp) => {
      const response = await chatFn({
        model: config.llmModel,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        format: 'json',
        options: { temperature: temp },
      });

      tokensInput += Number(response?.prompt_eval_count || 0);
      tokensOutput += Number(response?.eval_count || 0);

      const rawList = parseJsonFromLlm(response?.message?.content || '');
      const normalized = normalizeQuestionList(rawList, params, retrieval.chunks);

      const validations = await Promise.all(
        normalized.map((q) =>
          validateQuestion(q, retrieval.chunks, {
            targetDifficulty: params.difficulty,
            targetBloomLevel: params.bloomLevel,
          })
        )
      );

      const diversity = checkDiversity(normalized);
      const avgQuality =
        validations.length > 0
          ? validations.reduce((acc, v) => acc + v.overallScore, 0) / validations.length
          : 0;
      const completeness = normalized.length / Math.max(1, params.count);
      const totalScore = Number(
        (avgQuality * 0.55 + diversity.diversityScore * 0.2 + completeness * 0.25).toFixed(4)
      );

      const enriched = normalized.map((q, idx) => ({
        ...q,
        quality: {
          citationScore: validations[idx].citations.overlapScore,
          hallucinationRisk: validations[idx].hallucination.hallucinationRisk,
          difficultyMatch: validations[idx].difficulty.calibrated,
          issues: validations[idx].issues,
        },
      }));

      return { questions: enriched, validations, diversity, totalScore };
    })
  );

  variantResults.sort((a, b) => b.totalScore - a.totalScore);
  const best = variantResults[0];

  return {
    testId: crypto.randomUUID(),
    questions: best.questions,
    metadata: {
      generatedAt: new Date().toISOString(),
      modelUsed: config.llmModel,
      retrievalStats: retrieval.stats,
      selfConsistencyVariants: variantResults.length,
      qualityReport: {
        overallScore: best.totalScore,
        diversity: best.diversity,
        citationValidCount: best.validations.filter((v) => v.citations.valid).length,
        hallucinationFreeCount: best.validations.filter((v) => v.hallucination.passed).length,
        difficultyCalibratedCount: best.validations.filter((v) => v.difficulty.calibrated).length,
      },
      tokensInput,
      tokensOutput,
      latencyMs: Date.now() - startedAt,
    },
  };
}

/**
 * Regenerates a single question incorporating explicit user feedback.
 */
export async function refineQuestion(rawParams, deps = {}) {
  const params = RefineQuestionRequestSchema.parse(rawParams);
  const db = deps.db || getDb();
  const config = getRagConfig();
  const { courseName } = resolveCourseScopeNames(db, params);

  const retrieval = await retrieveContext({
    query: params.query || params.question.question,
    courseId: params.courseId,
    subjectIds: params.subjectIds,
    topicIds: params.topicIds,
    topK: 4,
    expandQuery: false,
    rerank: false,
    compress: false,
    vectorStore: deps.vectorStore,
    db,
  });

  const { system, user } = buildRefineQuestionPrompt({
    question: params.question,
    feedback: params.feedback,
    context: retrieval.contextText || params.question.explanation || '',
    courseName,
  });

  const chatFn =
    deps.chatFn ||
    ((payload) => ollamaChat(payload, { baseUrl: config.ollamaBaseUrl, signal: deps.signal }));

  const response = await chatFn({
    model: config.llmModel,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    format: 'json',
    options: { temperature: 0.15 },
  });

  const parsedList = parseJsonFromLlm(response?.message?.content || '');
  const normalized = normalizeQuestionList(
    parsedList,
    {
      courseId: params.courseId,
      subjectIds: params.subjectIds,
      topicIds: params.topicIds,
      questionTypes: [params.question.type || 'mcq'],
      count: 1,
      difficulty: params.question.difficulty || 'medium',
      bloomLevel: params.question.bloomLevel || 'understand',
    },
    retrieval.chunks
  );

  const refined = normalized[0] || params.question;
  const quality = await validateQuestion(refined, retrieval.chunks);

  return {
    question: refined,
    validation: quality,
    retrievalStats: retrieval.stats,
  };
}

/**
 * Generates alternative variations of an existing question grounded in retrieved context.
 */
export async function generateQuestionVariations(rawParams, deps = {}) {
  const params = VariationsRequestSchema.parse(rawParams);
  const db = deps.db || getDb();
  const config = getRagConfig();
  const { courseName } = resolveCourseScopeNames(db, params);

  const retrieval = await retrieveContext({
    query: params.query || params.question.question,
    courseId: params.courseId,
    subjectIds: params.subjectIds,
    topicIds: params.topicIds,
    topK: 4,
    expandQuery: false,
    rerank: false,
    compress: false,
    vectorStore: deps.vectorStore,
    db,
  });

  const { system, user } = buildVariationsPrompt({
    question: params.question,
    count: params.count,
    context: retrieval.contextText || params.question.explanation || '',
    courseName,
  });

  const chatFn =
    deps.chatFn ||
    ((payload) => ollamaChat(payload, { baseUrl: config.ollamaBaseUrl, signal: deps.signal }));

  const response = await chatFn({
    model: config.llmModel,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    format: 'json',
    options: { temperature: 0.35 },
  });

  const rawList = parseJsonFromLlm(response?.message?.content || '');
  const variations = normalizeQuestionList(
    rawList,
    {
      courseId: params.courseId,
      subjectIds: params.subjectIds,
      topicIds: params.topicIds,
      questionTypes: [params.question.type || 'mcq'],
      count: params.count,
      difficulty: params.question.difficulty || 'medium',
      bloomLevel: params.question.bloomLevel || 'understand',
    },
    retrieval.chunks
  );

  return {
    seedQuestionId: params.question.id || null,
    variations,
    diversity: checkDiversity(variations),
    retrievalStats: retrieval.stats,
  };
}

/**
 * Processes multiple generation requests in parallel with bounded concurrency and progress callbacks.
 */
export async function generateQuestionsBatch(rawParams, deps = {}) {
  const parsed = BatchGenerateRequestSchema.parse(rawParams);
  const config = getRagConfig();
  const concurrency = Math.max(
    1,
    Math.min(config.maxConcurrent, parsed.concurrency ?? config.maxConcurrent)
  );
  const total = parsed.requests.length;
  const results = new Array(total);
  let cursor = 0;
  let completed = 0;

  async function worker() {
    while (cursor < total) {
      if (deps.signal?.aborted) {
        throw new DOMException('Batch generation aborted', 'AbortError');
      }
      const idx = cursor++;
      const reqItem = parsed.requests[idx];
      try {
        const result = await generateQuestionsAdvanced(reqItem, deps);
        results[idx] = { index: idx, success: true, ...result };
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        results[idx] = {
          index: idx,
          success: false,
          error: err?.message || 'Batch item generation failed',
        };
      }
      completed++;
      if (typeof deps.onProgress === 'function') {
        await deps.onProgress({
          index: idx,
          completed,
          total,
          percent: Math.round((completed / total) * 100),
          item: results[idx],
        });
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
  await Promise.all(workers);

  return {
    batchId: crypto.randomUUID(),
    total,
    succeeded: results.filter((r) => r?.success).length,
    failed: results.filter((r) => r && !r.success).length,
    results,
  };
}

/**
 * Validates a standalone question payload against provided or retrieved chunks.
 */
export async function validateQuestionPayload(rawParams, deps = {}) {
  const params = ValidateQuestionRequestSchema.parse(rawParams);
  let chunks = params.contextChunks || [];

  if (chunks.length === 0 && params.courseId) {
    const retrieval = await retrieveContext({
      query: params.question.question,
      courseId: params.courseId,
      topK: 5,
      expandQuery: false,
      rerank: false,
      compress: false,
      vectorStore: deps.vectorStore,
      db: deps.db,
    });
    chunks = retrieval.chunks;
  }

  return validateQuestion(params.question, chunks, {
    targetDifficulty: params.targetDifficulty,
    targetBloomLevel: params.targetBloomLevel,
    useLlm: params.useLlm,
    chatFn: deps.chatFn,
  });
}
