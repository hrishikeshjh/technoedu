import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db.mjs';
import { getAllCacheStats } from './cache.mjs';
import { getRagConfig } from './config.mjs';

/**
 * Computes percentile (0..100) from an unsorted or sorted numeric array.
 * @param {number[]} values
 * @param {number} p
 * @returns {number}
 */
export function computePercentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return Number(sorted[0].toFixed(2));
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return Number(sorted[idx].toFixed(2));
}

function summarizeLatencies(latencies) {
  if (!latencies || latencies.length === 0) {
    return { count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0 };
  }
  const sum = latencies.reduce((acc, v) => acc + v, 0);
  return {
    count: latencies.length,
    avgMs: Number((sum / latencies.length).toFixed(2)),
    p50Ms: computePercentile(latencies, 50),
    p95Ms: computePercentile(latencies, 95),
    p99Ms: computePercentile(latencies, 99),
  };
}

/**
 * Appends a structured JSON log line to `logs/rag/rag-YYYY-MM-DD.jsonl`.
 * @param {Record<string, unknown>} entry
 * @param {{ logsDir?: string }} [options]
 */
export function writeRagJsonLog(entry, options = {}) {
  try {
    const config = getRagConfig();
    const logsDir = options.logsDir || config.logsDir;
    fs.mkdirSync(logsDir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const filePath = path.join(logsDir, `rag-${day}.jsonl`);
    const record = {
      timestamp: new Date().toISOString(),
      ...entry,
    };
    fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8');
  } catch {
    // Non-fatal: logging failure must never break RAG API responses
  }
}

/**
 * Records a RAG operation metric to SQLite `rag_metrics` and structured JSONL logs.
 * @param {{
 *   endpoint: string,
 *   latencyMs: number,
 *   tokensInput?: number,
 *   tokensOutput?: number,
 *   cacheHit?: boolean,
 *   error?: string | null,
 *   errorType?: string | null,
 *   filters?: Record<string, unknown>,
 *   metadata?: Record<string, unknown>,
 *   logsDir?: string,
 * }} data
 * @param {import('node:sqlite').DatabaseSync} [db]
 */
export function recordRagMetric(data, db) {
  const activeDb = db || safeGetDb();
  const latencyMs = Math.max(0, Math.round(data.latencyMs ?? 0));
  const tokensInput = data.tokensInput ?? 0;
  const tokensOutput = data.tokensOutput ?? 0;
  const cacheHit = Boolean(data.cacheHit);
  const errorStr = data.error ? String(data.error).slice(0, 500) : null;
  const metaObj = {
    ...(data.metadata || {}),
    ...(data.filters ? { filters: data.filters } : {}),
    ...(data.errorType ? { errorType: data.errorType } : {}),
  };
  const metaJson = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : null;

  if (activeDb) {
    try {
      activeDb
        .prepare(
          `INSERT INTO rag_metrics (endpoint, latency_ms, tokens_input, tokens_output, cache_hit, error, metadata)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          data.endpoint,
          latencyMs,
          tokensInput,
          tokensOutput,
          cacheHit ? 1 : 0,
          errorStr,
          metaJson
        );
    } catch {
      // Ignore if test DB lacks table or is closed
    }
  }

  writeRagJsonLog(
    {
      endpoint: data.endpoint,
      latencyMs,
      tokensInput,
      tokensOutput,
      cacheHit,
      error: errorStr,
      ...metaObj,
    },
    { logsDir: data.logsDir }
  );
}

/**
 * Records user or automated quality feedback into `rag_feedback`.
 * @param {{
 *   questionId: string,
 *   testId?: string,
 *   userId?: string,
 *   rating?: number,
 *   thumbs?: 'up' | 'down',
 *   issueType?: string,
 *   citationAccurate?: boolean,
 *   difficultyAccurate?: boolean,
 *   comment?: string,
 * }} feedback
 * @param {import('node:sqlite').DatabaseSync} [db]
 */
export function recordRagFeedback(feedback, db) {
  const activeDb = db || safeGetDb();
  if (!activeDb) return null;

  const thumbs =
    feedback.thumbs ||
    (typeof feedback.rating === 'number' ? (feedback.rating >= 4 ? 'up' : feedback.rating <= 2 ? 'down' : null) : null);

  const citationAccurate =
    feedback.citationAccurate !== undefined
      ? feedback.citationAccurate
        ? 1
        : 0
      : feedback.issueType === 'off_syllabus'
        ? 0
        : null;

  const difficultyAccurate =
    feedback.difficultyAccurate !== undefined ? (feedback.difficultyAccurate ? 1 : 0) : null;

  const res = activeDb
    .prepare(
      `INSERT INTO rag_feedback (
        question_id, test_id, user_id, rating, thumbs, issue_type,
        citation_accurate, difficulty_accurate, comment
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      feedback.questionId,
      feedback.testId ?? null,
      feedback.userId ?? null,
      feedback.rating ?? null,
      thumbs,
      feedback.issueType ?? null,
      citationAccurate,
      difficultyAccurate,
      feedback.comment ?? null
    );

  return Number(res.lastInsertRowid);
}

/**
 * Aggregates retrieval/generation latencies (p50, p95, p99), cache hit rates,
 * error rates by type, and quality/feedback metrics.
 * @param {{ db?: import('node:sqlite').DatabaseSync, sinceHours?: number }} [options]
 */
export function getRagMetricsSummary(options = {}) {
  const activeDb = options.db || safeGetDb();
  const sinceHours = Math.max(1, options.sinceHours ?? 24);
  const cacheStats = getAllCacheStats();

  if (!activeDb) {
    return {
      sinceHours,
      retrieval: summarizeLatencies([]),
      generation: { ...summarizeLatencies([]), totalTokensInput: 0, totalTokensOutput: 0 },
      cache: {
        ...cacheStats,
        dbHits: 0,
        dbTotal: 0,
        dbHitRate: 0,
      },
      errors: { total: 0, rate: 0, byType: {} },
      quality: {
        totalFeedback: 0,
        thumbsUp: 0,
        thumbsDown: 0,
        avgRating: null,
        citationAccuracyRate: null,
        difficultyAccuracyRate: null,
      },
    };
  }

  const rows = activeDb
    .prepare(
      `SELECT endpoint, latency_ms, tokens_input, tokens_output, cache_hit, error, metadata
       FROM rag_metrics
       WHERE created_at >= datetime('now', ?)`
    )
    .all(`-${sinceHours} hours`);

  const retrievalLatencies = [];
  const generationLatencies = [];
  let totalTokensInput = 0;
  let totalTokensOutput = 0;
  let dbHits = 0;
  let totalErrors = 0;
  const errorsByType = {};

  for (const r of rows) {
    const ep = String(r.endpoint || '');
    const lat = Number(r.latency_ms || 0);
    if (ep.includes('search') || ep.includes('retriev')) {
      retrievalLatencies.push(lat);
    }
    if (ep.includes('generate') || ep.includes('refine') || ep.includes('variation')) {
      generationLatencies.push(lat);
    }
    totalTokensInput += Number(r.tokens_input || 0);
    totalTokensOutput += Number(r.tokens_output || 0);
    if (r.cache_hit) dbHits++;

    if (r.error) {
      totalErrors++;
      let errType = 'unknown';
      if (r.metadata) {
        try {
          const parsed = JSON.parse(r.metadata);
          if (parsed?.errorType) errType = parsed.errorType;
        } catch {
          // ignore
        }
      }
      if (errType === 'unknown') {
        errType = r.error.split(':')[0].trim().slice(0, 48) || 'unknown';
      }
      errorsByType[errType] = (errorsByType[errType] || 0) + 1;
    }
  }

  const fbRows = activeDb
    .prepare(
      `SELECT rating, thumbs, citation_accurate, difficulty_accurate
       FROM rag_feedback
       WHERE created_at >= datetime('now', ?)`
    )
    .all(`-${sinceHours} hours`);

  let thumbsUp = 0;
  let thumbsDown = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  let citationTrue = 0;
  let citationTotal = 0;
  let diffTrue = 0;
  let diffTotal = 0;

  for (const fb of fbRows) {
    if (fb.thumbs === 'up') thumbsUp++;
    else if (fb.thumbs === 'down') thumbsDown++;
    if (typeof fb.rating === 'number') {
      ratingSum += fb.rating;
      ratingCount++;
    }
    if (fb.citation_accurate !== null && fb.citation_accurate !== undefined) {
      citationTotal++;
      if (fb.citation_accurate) citationTrue++;
    }
    if (fb.difficulty_accurate !== null && fb.difficulty_accurate !== undefined) {
      diffTotal++;
      if (fb.difficulty_accurate) diffTrue++;
    }
  }

  return {
    sinceHours,
    totalRequests: rows.length,
    retrieval: summarizeLatencies(retrievalLatencies),
    generation: {
      ...summarizeLatencies(generationLatencies),
      totalTokensInput,
      totalTokensOutput,
    },
    cache: {
      ...cacheStats,
      dbHits,
      dbTotal: rows.length,
      dbHitRate: rows.length > 0 ? Number((dbHits / rows.length).toFixed(4)) : 0,
    },
    errors: {
      total: totalErrors,
      rate: rows.length > 0 ? Number((totalErrors / rows.length).toFixed(4)) : 0,
      byType: errorsByType,
    },
    quality: {
      totalFeedback: fbRows.length,
      thumbsUp,
      thumbsDown,
      avgRating: ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : null,
      citationAccuracyRate:
        citationTotal > 0 ? Number((citationTrue / citationTotal).toFixed(4)) : null,
      difficultyAccuracyRate: diffTotal > 0 ? Number((diffTrue / diffTotal).toFixed(4)) : null,
    },
  };
}

function safeGetDb() {
  try {
    return getDb();
  } catch {
    return null;
  }
}
