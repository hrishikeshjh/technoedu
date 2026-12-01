import { Ollama } from 'ollama';
import { getEmbeddingCache, getOllamaPool } from './cache.mjs';
import { getRagConfig } from './config.mjs';

let cachedClient = null;
let cachedBaseUrl = null;

/**
 * Returns a shared Ollama SDK client configured from RAG_OLLAMA_BASE_URL.
 * Reuses HTTP keep-alive connections across requests.
 * @param {string} [baseUrl]
 * @returns {Ollama}
 */
export function getOllamaClient(baseUrl) {
  const targetUrl = baseUrl || getRagConfig().ollamaBaseUrl;
  if (!cachedClient || cachedBaseUrl !== targetUrl) {
    cachedClient = new Ollama({ host: targetUrl });
    cachedBaseUrl = targetUrl;
  }
  return cachedClient;
}

/**
 * Executes an Ollama chat request through the shared concurrency-bounded pool.
 * @param {import('ollama').ChatRequest & { stream?: false }} payload
 * @param {{ baseUrl?: string, signal?: AbortSignal, pool?: import('./cache.mjs').OllamaRequestPool }} [options]
 */
export async function ollamaChat(payload, options = {}) {
  const client = getOllamaClient(options.baseUrl);
  const pool = options.pool || getOllamaPool();
  return pool.run(() => client.chat(payload), { signal: options.signal });
}

/**
 * L2-normalizes a vector so inner product equals cosine similarity.
 * @param {number[] | Float32Array} vector
 * @returns {number[]}
 */
export function normalizeVector(vector) {
  if (!vector || vector.length === 0) {
    throw new Error('Cannot normalize an empty embedding vector');
  }

  let normSq = 0;
  for (let i = 0; i < vector.length; i++) {
    const v = vector[i];
    normSq += v * v;
  }

  const norm = Math.sqrt(normSq);
  if (norm === 0 || !Number.isFinite(norm)) {
    return Array.from(vector, () => 0);
  }

  const normalized = new Array(vector.length);
  for (let i = 0; i < vector.length; i++) {
    normalized[i] = vector[i] / norm;
  }
  return normalized;
}

/**
 * Generates a normalized embedding vector for a single text input via Ollama,
 * backed by the two-tier EmbeddingCache and OllamaRequestPool.
 * @param {string} text
 * @param {{
 *   model?: string,
 *   baseUrl?: string,
 *   normalize?: boolean,
 *   useCache?: boolean,
 *   cache?: import('./cache.mjs').EmbeddingCache,
 *   db?: import('node:sqlite').DatabaseSync,
 *   signal?: AbortSignal,
 *   pool?: import('./cache.mjs').OllamaRequestPool,
 * }} [options]
 * @returns {Promise<number[]>}
 */
export async function embedText(text, options = {}) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) {
    throw new Error('embedText requires a non-empty text string');
  }

  const config = getRagConfig();
  const model = options.model || config.embeddingModel;
  const shouldNormalize = options.normalize !== false;
  const useCache = options.useCache !== false && shouldNormalize;
  const cache = options.cache || getEmbeddingCache();

  if (useCache) {
    const cached = cache.get(clean, model, options.db);
    if (cached) {
      return cached;
    }
  }

  const client = getOllamaClient(options.baseUrl);
  const pool = options.pool || getOllamaPool();

  const response = await pool.run(
    () =>
      client.embeddings({
        model,
        prompt: clean,
      }),
    { signal: options.signal }
  );

  if (!response?.embedding || !Array.isArray(response.embedding) || response.embedding.length === 0) {
    throw new Error(`Ollama returned an empty embedding for model "${model}"`);
  }

  const vector = shouldNormalize ? normalizeVector(response.embedding) : response.embedding;

  if (useCache) {
    cache.set(clean, model, vector, options.db);
  }

  return vector;
}

/**
 * Generates normalized embedding vectors for multiple texts with bounded concurrency.
 * @param {string[]} texts
 * @param {{ model?: string, baseUrl?: string, normalize?: boolean, concurrency?: number, useCache?: boolean, cache?: import('./cache.mjs').EmbeddingCache, db?: import('node:sqlite').DatabaseSync }} [options]
 * @returns {Promise<number[][]>}
 */
export async function embedBatch(texts, options = {}) {
  if (!Array.isArray(texts) || texts.length === 0) return [];

  const config = getRagConfig();
  const concurrency = Math.max(1, Math.min(config.maxConcurrent, options.concurrency ?? config.maxConcurrent));
  const results = new Array(texts.length);
  let cursor = 0;

  async function worker() {
    while (cursor < texts.length) {
      const idx = cursor++;
      results[idx] = await embedText(texts[idx], options);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, texts.length) }, () => worker());
  await Promise.all(workers);

  return results;
}

/**
 * Checks Ollama server reachability and verifies configured embedding and LLM models.
 * @returns {Promise<{
 *   reachable: boolean,
 *   baseUrl: string,
 *   embeddingModel: string,
 *   llmModel: string,
 *   embeddingModelAvailable: boolean,
 *   llmModelAvailable: boolean,
 *   installedModels: string[],
 *   error: string | null,
 * }>}
 */
export async function checkOllamaHealth() {
  const config = getRagConfig();
  const client = getOllamaClient(config.ollamaBaseUrl);

  try {
    const listed = await client.list();
    const installedModels = (listed.models || []).map((m) => m.name || m.model).filter(Boolean);

    const hasModel = (target) =>
      installedModels.some(
        (name) => name === target || name === `${target}:latest` || name.startsWith(`${target}:`)
      );

    return {
      reachable: true,
      baseUrl: config.ollamaBaseUrl,
      embeddingModel: config.embeddingModel,
      llmModel: config.llmModel,
      embeddingModelAvailable: hasModel(config.embeddingModel),
      llmModelAvailable: hasModel(config.llmModel),
      installedModels,
      error: null,
    };
  } catch (err) {
    return {
      reachable: false,
      baseUrl: config.ollamaBaseUrl,
      embeddingModel: config.embeddingModel,
      llmModel: config.llmModel,
      embeddingModelAvailable: false,
      llmModelAvailable: false,
      installedModels: [],
      error: err?.message || 'Unable to connect to Ollama',
    };
  }
}
