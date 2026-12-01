import { getDb } from '../db.mjs';
import { getRagConfig } from './config.mjs';
import { getVectorStore } from './vectorstore.mjs';

const FTS_STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'from', 'as',
  'and', 'or', 'not', 'but', 'if', 'into', 'than', 'that', 'this',
  'what', 'which', 'who', 'whom', 'how', 'when', 'where', 'why',
]);

function formatChunkRow(row, score = 0, extra = {}) {
  let tags = [];
  try {
    tags = JSON.parse(row.tags || '[]');
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    content: row.content,
    embeddingId: row.embedding_id,
    source: row.source,
    courseId: row.course_id,
    subjectId: row.subject_id,
    topicId: row.topic_id,
    chapter: row.chapter,
    difficulty: row.difficulty,
    tags,
    url: row.url,
    createdAt: row.created_at,
    score,
    ...extra,
  };
}

function buildFilterClauses(filters = {}, tableAlias = 'c') {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const clauses = [];
  const params = [];

  if (filters.courseId) {
    clauses.push(`${prefix}course_id = ?`);
    params.push(filters.courseId);
  }
  if (Array.isArray(filters.subjectIds) && filters.subjectIds.length > 0) {
    clauses.push(`${prefix}subject_id IN (${filters.subjectIds.map(() => '?').join(', ')})`);
    params.push(...filters.subjectIds);
  }
  if (Array.isArray(filters.topicIds) && filters.topicIds.length > 0) {
    clauses.push(`${prefix}topic_id IN (${filters.topicIds.map(() => '?').join(', ')})`);
    params.push(...filters.topicIds);
  }
  if (filters.difficulty && filters.difficulty !== 'mixed') {
    clauses.push(`LOWER(${prefix}difficulty) = LOWER(?)`);
    params.push(filters.difficulty);
  }
  if (filters.source) {
    clauses.push(`${prefix}source = ?`);
    params.push(filters.source);
  }

  return { clauses, params };
}

/**
 * Converts a natural-language query into a safe FTS5 MATCH expression.
 * Quotes every extracted token and joins with OR to maximize recall without syntax errors.
 * @param {string} query
 * @returns {string}
 */
export function sanitizeFtsQuery(query) {
  if (!query || typeof query !== 'string') return '';
  const rawTokens = query.match(/[\p{L}\p{N}_]+/gu) || [];
  const filtered = rawTokens
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !FTS_STOPWORDS.has(t.toLowerCase()));

  const tokens = filtered.length > 0 ? filtered : rawTokens.filter((t) => t.length > 0);
  if (tokens.length === 0) return '';

  const unique = Array.from(new Set(tokens.map((t) => t.toLowerCase()))).slice(0, 16);
  return unique.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
}

/**
 * Performs BM25 keyword search using SQLite FTS5 `rag_chunks_fts`.
 * @param {string} query
 * @param {import('./types.mjs').SearchFilter} [filters]
 * @param {{ db?: import('node:sqlite').DatabaseSync, topK?: number }} [options]
 * @returns {Array<import('./types.mjs').SearchResultItem & { bm25Score: number, rawBm25: number }>}
 */
export function searchBm25(query, filters = {}, options = {}) {
  const ftsQuery = sanitizeFtsQuery(query);
  if (!ftsQuery) return [];

  const db = options.db || getDb();
  const config = getRagConfig();
  const topK = Math.max(1, options.topK ?? filters.topK ?? config.topK);

  const { clauses, params } = buildFilterClauses(filters, 'c');
  const whereParts = ['rag_chunks_fts MATCH ?', ...clauses];

  let rows = [];
  try {
    rows = db
      .prepare(
        `SELECT c.*, bm25(rag_chunks_fts) AS bm25_raw
         FROM rag_chunks_fts
         JOIN rag_chunks c ON c.id = rag_chunks_fts.chunk_id
         WHERE ${whereParts.join(' AND ')}
         ORDER BY bm25_raw ASC
         LIMIT ?`
      )
      .all(ftsQuery, ...params, topK);
  } catch {
    return [];
  }

  if (rows.length === 0) return [];

  // SQLite bm25() returns negative scores where more negative = stronger match
  const rawScores = rows.map((r) => Math.max(1e-9, -Number(r.bm25_raw || 0)));
  const maxRaw = Math.max(...rawScores);

  return rows.map((row, idx) => {
    const raw = rawScores[idx];
    const normalized = maxRaw > 0 ? raw / maxRaw : 0;
    return formatChunkRow(row, normalized, {
      bm25Score: Number(normalized.toFixed(6)),
      rawBm25: Number(row.bm25_raw || 0),
    });
  });
}

/**
 * Combines FAISS/SQLite cosine similarity vector search with SQLite FTS5 BM25 keyword search.
 * Score = hybridWeight * vectorScore + (1 - hybridWeight) * bm25Score.
 * @param {{
 *   query: string,
 *   queryVector?: number[] | null,
 *   filters?: import('./types.mjs').SearchFilter & { hybridWeight?: number },
 *   vectorStore?: import('./vectorstore.mjs').VectorStore,
 *   db?: import('node:sqlite').DatabaseSync,
 *   vectorWeight?: number,
 * }} params
 * @returns {Promise<Array<import('./types.mjs').SearchResultItem & { vectorScore: number, bm25Score: number }>>}
 */
export async function hybridSearch({
  query,
  queryVector = null,
  filters = {},
  vectorStore = getVectorStore(),
  db,
  vectorWeight,
}) {
  const config = getRagConfig();
  const activeDb = db || vectorStore?.db || getDb();
  const topK = Math.max(1, filters.topK ?? config.topK);
  const weight =
    typeof vectorWeight === 'number'
      ? Math.min(1, Math.max(0, vectorWeight))
      : typeof filters.hybridWeight === 'number'
        ? Math.min(1, Math.max(0, filters.hybridWeight))
        : config.hybridWeight;
  const bm25Weight = 1 - weight;
  const minScore = filters.minScore ?? -1;

  const candidateK = Math.max(topK * 3, 25);
  const candidateFilter = {
    ...filters,
    topK: candidateK,
    minScore: -1,
  };

  const [vectorResults, bm25Results] = await Promise.all([
    queryVector && queryVector.length > 0 && weight > 0
      ? vectorStore.search(queryVector, candidateFilter)
      : Promise.resolve([]),
    query && bm25Weight > 0
      ? Promise.resolve(searchBm25(query, candidateFilter, { db: activeDb, topK: candidateK }))
      : Promise.resolve([]),
  ]);

  const merged = new Map();

  for (const item of vectorResults) {
    const vecScore = Math.max(0, Math.min(1, Number(item.score || 0)));
    merged.set(item.id, {
      ...item,
      vectorScore: vecScore,
      bm25Score: 0,
    });
  }

  for (const item of bm25Results) {
    const existing = merged.get(item.id);
    if (existing) {
      existing.bm25Score = item.bm25Score;
    } else {
      merged.set(item.id, {
        ...item,
        vectorScore: 0,
        bm25Score: item.bm25Score,
      });
    }
  }

  const combined = [];
  for (const entry of merged.values()) {
    const score = Number((weight * entry.vectorScore + bm25Weight * entry.bm25Score).toFixed(6));
    if (score >= minScore) {
      combined.push({
        ...entry,
        score,
      });
    }
  }

  combined.sort((a, b) => b.score - a.score);
  return combined.slice(0, topK);
}
