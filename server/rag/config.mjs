import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFiles } from '../env.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

function parsePositiveInt(value, fallback) {
  const num = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const num = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function parseFloatClamped(value, fallback, min = 0, max = 1) {
  const num = Number.parseFloat(String(value ?? ''));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

/**
 * Returns the resolved RAG configuration from environment variables and defaults.
 */
export function getRagConfig() {
  loadEnvFiles();

  const chunkSize = parsePositiveInt(process.env.RAG_CHUNK_SIZE, 1000);
  const rawOverlap = parseNonNegativeInt(process.env.RAG_CHUNK_OVERLAP, 200);
  const chunkOverlap = Math.min(rawOverlap, Math.max(0, chunkSize - 1));

  const rawVectorPath = (process.env.RAG_VECTOR_STORE_PATH || './data/vectorstore').trim();
  const vectorStorePath = process.env.VERCEL
    ? '/tmp/vectorstore'
    : path.isAbsolute(rawVectorPath)
      ? rawVectorPath
      : path.resolve(ROOT_DIR, rawVectorPath);

  const rawLogsDir = (process.env.RAG_LOGS_DIR || './logs/rag').trim();
  const logsDir = process.env.VERCEL
    ? '/tmp/logs/rag'
    : path.isAbsolute(rawLogsDir)
      ? rawLogsDir
      : path.resolve(ROOT_DIR, rawLogsDir);

  const llmModel = (process.env.RAG_LLM_MODEL || 'llama3.2:3b').trim();

  return {
    embeddingModel: (process.env.RAG_EMBEDDING_MODEL || 'nomic-embed-text').trim(),
    llmModel,
    rerankModel: (process.env.RAG_RERANK_MODEL || llmModel).trim(),
    chunkSize,
    chunkOverlap,
    topK: parsePositiveInt(process.env.RAG_TOP_K, 5),
    vectorStorePath,
    logsDir,
    ollamaBaseUrl: (process.env.RAG_OLLAMA_BASE_URL || 'http://localhost:11434').trim(),
    forceSqliteFallback: process.env.RAG_VECTOR_BACKEND === 'sqlite',
    hybridWeight: parseFloatClamped(process.env.RAG_HYBRID_WEIGHT, 0.7, 0, 1),
    rerankTopK: parsePositiveInt(process.env.RAG_RERANK_TOP_K, 20),
    finalTopK: parsePositiveInt(process.env.RAG_FINAL_TOP_K, 5),
    queryExpansion: parseBoolean(process.env.RAG_QUERY_EXPANSION, true),
    compression: parseBoolean(process.env.RAG_COMPRESSION, true),
    embeddingCacheSize: parsePositiveInt(process.env.RAG_EMBEDDING_CACHE_SIZE, 10000),
    queryCacheTtl: parseNonNegativeInt(process.env.RAG_QUERY_CACHE_TTL, 3600),
    maxConcurrent: parsePositiveInt(process.env.RAG_MAX_CONCURRENT, 3),
    streamGeneration: parseBoolean(process.env.RAG_STREAM_GENERATION, true),
    selfConsistency: parseBoolean(process.env.RAG_SELF_CONSISTENCY, false),
  };
}
