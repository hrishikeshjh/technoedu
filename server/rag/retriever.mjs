import { getQueryCache } from './cache.mjs';
import { compressChunks } from './compressor.mjs';
import { getRagConfig } from './config.mjs';
import { embedBatch } from './embeddings.mjs';
import { hybridSearch } from './hybrid-search.mjs';
import { expandQuery as expandUserQuery } from './query-expansion.mjs';
import { rerankResults } from './reranker.mjs';
import { getVectorStore } from './vectorstore.mjs';

/**
 * Retrieves top-K relevant chunks for a query using the Phase 3 pipeline:
 * Query Cache -> Query Expansion -> Hybrid Search (Vector + BM25) -> Cross-Encoder Rerank -> Contextual Compression.
 * @param {{
 *   query: string,
 *   courseId?: string,
 *   subjectIds?: string[],
 *   topicIds?: string[],
 *   difficulty?: string,
 *   source?: string,
 *   topK?: number,
 *   minScore?: number,
 *   maxContextChars?: number,
 *   hybridWeight?: number,
 *   useHybrid?: boolean,
 *   expandQuery?: boolean,
 *   rerank?: boolean,
 *   rerankTopK?: number,
 *   rerankMode?: 'batch' | 'individual',
 *   compress?: boolean,
 *   useLlmCompression?: boolean,
 *   useCache?: boolean,
 *   signal?: AbortSignal,
 *   vectorStore?: import('./vectorstore.mjs').VectorStore,
 *   db?: import('node:sqlite').DatabaseSync,
 * }} params
 */
export async function retrieveContext(params) {
  const startedAt = Date.now();
  const {
    query,
    courseId,
    subjectIds,
    topicIds,
    difficulty,
    source,
    topK,
    minScore,
    maxContextChars = 12000,
    hybridWeight,
    useHybrid = true,
    expandQuery,
    rerank,
    rerankTopK,
    rerankMode,
    compress,
    useLlmCompression = true,
    useCache = true,
    signal,
    vectorStore = getVectorStore(),
    db,
  } = params;

  if (!query || !query.trim()) {
    throw new Error('retrieveContext requires a non-empty query');
  }

  const config = getRagConfig();
  const activeDb = db || vectorStore?.db;
  const finalTopK = topK ?? config.finalTopK ?? config.topK;
  const shouldExpand = expandQuery ?? config.queryExpansion;
  const shouldCompress = compress ?? config.compression;
  const shouldRerank = rerank ?? true;
  const effectiveHybridWeight = useHybrid ? (hybridWeight ?? config.hybridWeight) : 1.0;

  const cacheParams = {
    query: query.trim(),
    filters: {
      courseId,
      subjectIds,
      topicIds,
      difficulty,
      source,
      minScore,
      maxContextChars,
      hybridWeight: effectiveHybridWeight,
      shouldExpand,
      shouldRerank,
      shouldCompress,
    },
    topK: finalTopK,
    mode: 'retrieveContext_v3',
  };

  const queryCache = getQueryCache();
  if (useCache) {
    const cached = queryCache.get(cacheParams);
    if (cached) {
      return {
        ...cached,
        stats: {
          ...cached.stats,
          cacheHit: true,
          latencyMs: Date.now() - startedAt,
        },
      };
    }
  }

  // 1. Query Expansion (2-3 related queries)
  let queries = [query.trim()];
  if (shouldExpand) {
    const expanded = await expandUserQuery(query.trim(), { signal });
    if (expanded.queries.length > 0) {
      queries = expanded.queries;
    }
  }

  // 2. Embed queries (cached via EmbeddingCache) & run Hybrid Search per query
  const candidatePoolK = shouldRerank
    ? Math.max(rerankTopK ?? config.rerankTopK, finalTopK)
    : finalTopK;

  const queryVectors = await embedBatch(queries, {
    db: activeDb,
    signal,
  });

  const searchFilters = {
    topK: candidatePoolK,
    courseId,
    subjectIds,
    topicIds,
    difficulty,
    source,
    minScore,
    hybridWeight: effectiveHybridWeight,
  };

  const perQueryResults = await Promise.all(
    queries.map((q, idx) =>
      hybridSearch({
        query: q,
        queryVector: queryVectors[idx],
        filters: searchFilters,
        vectorStore,
        db: activeDb,
        vectorWeight: effectiveHybridWeight,
      })
    )
  );

  // Merge and deduplicate across expanded queries, retaining max score per chunk ID
  const dedupedMap = new Map();
  for (const list of perQueryResults) {
    for (const item of list) {
      const existing = dedupedMap.get(item.id);
      if (!existing || item.score > existing.score) {
        dedupedMap.set(item.id, item);
      }
    }
  }

  let candidates = Array.from(dedupedMap.values()).sort((a, b) => b.score - a.score);

  // 3. Cross-Encoder Re-ranking (top-20 -> top-K')
  let didRerank = false;
  if (shouldRerank && candidates.length > 1) {
    candidates = await rerankResults(query.trim(), candidates, {
      rerankTopK: candidatePoolK,
      finalTopK,
      mode: rerankMode,
      signal,
    });
    didRerank = true;
  } else {
    candidates = candidates.slice(0, finalTopK);
  }

  // 4. Contextual Compression
  let compressionStats = null;
  let didCompress = false;
  if (shouldCompress && candidates.length > 0) {
    const compressed = await compressChunks(query.trim(), candidates, {
      useLlm: useLlmCompression,
      signal,
    });
    candidates = compressed.chunks;
    compressionStats = compressed.stats;
    didCompress = true;
  }

  // 5. Budgeted context assembly
  const seenIds = new Set();
  const selected = [];
  const contextBlocks = [];
  let charCount = 0;

  for (const item of candidates) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);

    const header = `[Chunk ID: ${item.id} | Source: ${item.source}${item.chapter ? ` | Chapter: ${item.chapter}` : ''} | Score: ${Number(item.score || 0).toFixed(3)}]`;
    const block = `${header}\n${item.content}`;

    if (selected.length > 0 && charCount + block.length > maxContextChars) {
      break;
    }

    selected.push(item);
    contextBlocks.push(block);
    charCount += block.length + 2;
  }

  const avgScore =
    selected.length > 0
      ? Number((selected.reduce((sum, c) => sum + Number(c.score || 0), 0) / selected.length).toFixed(4))
      : 0;

  const result = {
    chunks: selected,
    contextText: contextBlocks.join('\n\n---\n\n'),
    stats: {
      chunksRetrieved: selected.length,
      avgScore,
      totalContextChars: charCount,
      hybridEnabled: useHybrid,
      hybridWeight: effectiveHybridWeight,
      expandedQueries: queries,
      reranked: didRerank,
      compressed: didCompress,
      compressionStats,
      cacheHit: false,
      latencyMs: Date.now() - startedAt,
    },
  };

  if (useCache && selected.length > 0) {
    queryCache.set(cacheParams, result);
  }

  return result;
}
