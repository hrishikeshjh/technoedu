import crypto from 'node:crypto';
import { getDb } from '../db.mjs';
import { getRagConfig } from './config.mjs';

function stableSerialize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableSerialize(v)).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k])}`).join(',')}}`;
}

/**
 * Generates a deterministic SHA-256 hash key for cache lookups.
 * @param {unknown} input
 * @returns {string}
 */
export function hashCacheKey(input) {
  const serialized = typeof input === 'string' ? input : stableSerialize(input);
  return crypto.createHash('sha256').update(serialized).digest('hex');
}

function floatArrayToBuffer(vec) {
  const f32 = vec instanceof Float32Array ? vec : Float32Array.from(vec);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

function bufferToNumberArray(blob) {
  if (!blob) return null;
  const f32 =
    blob instanceof Float32Array
      ? blob
      : new Float32Array(blob.buffer, blob.byteOffset, Math.floor(blob.byteLength / 4));
  return Array.from(f32);
}

/**
 * O(1) Map-backed LRU cache with optional per-entry TTL.
 */
export class LRUCache {
  /**
   * @param {{ maxSize?: number, ttlMs?: number }} [options]
   */
  constructor(options = {}) {
    this.maxSize = Math.max(1, options.maxSize ?? 1000);
    this.ttlMs = options.ttlMs ?? 0;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }

    if (this.ttlMs > 0 && Date.now() > entry.expiresAt) {
      this.map.delete(key);
      this.misses++;
      return undefined;
    }

    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  has(key) {
    const entry = this.map.get(key);
    if (!entry) return false;
    if (this.ttlMs > 0 && Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return false;
    }
    return true;
  }

  set(key, value, customTtlMs) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }

    const effectiveTtl = customTtlMs ?? this.ttlMs;
    this.map.set(key, {
      value,
      expiresAt: effectiveTtl > 0 ? Date.now() + effectiveTtl : Infinity,
    });
  }

  delete(key) {
    return this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }

  getStats() {
    const total = this.hits + this.misses;
    return {
      size: this.map.size,
      maxSize: this.maxSize,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? Number((this.hits / total).toFixed(4)) : 0,
    };
  }
}

/**
 * Two-tier Embedding Cache: fast in-memory LRU + SQLite `rag_embedding_cache` persistence.
 */
export class EmbeddingCache {
  /**
   * @param {{ maxSize?: number, db?: import('node:sqlite').DatabaseSync }} [options]
   */
  constructor(options = {}) {
    const config = getRagConfig();
    this.lru = new LRUCache({ maxSize: options.maxSize ?? config.embeddingCacheSize });
    this.db = options.db || null;
    this.dirty = new Map();
  }

  static makeKey(content, model) {
    return hashCacheKey(`${model}\0${content}`);
  }

  _resolveDb(db) {
    if (db) return db;
    if (this.db) return this.db;
    try {
      return getDb();
    } catch {
      return null;
    }
  }

  get(content, model, db) {
    const key = EmbeddingCache.makeKey(content, model);
    const l1 = this.lru.get(key);
    if (l1 !== undefined) {
      return l1;
    }

    const activeDb = this._resolveDb(db);
    if (activeDb) {
      try {
        const row = activeDb
          .prepare('SELECT embedding FROM rag_embedding_cache WHERE hash = ? AND model = ?')
          .get(key, model);
        if (row?.embedding) {
          const vec = bufferToNumberArray(row.embedding);
          if (vec && vec.length > 0) {
            this.lru.set(key, vec);
            // Count SQLite warm hit as a hit rather than miss
            this.lru.misses = Math.max(0, this.lru.misses - 1);
            this.lru.hits++;
            return vec;
          }
        }
      } catch {
        // Table might not exist in isolated unit test DBs
      }
    }

    return null;
  }

  set(content, model, embedding, db) {
    if (!Array.isArray(embedding) || embedding.length === 0) return;
    const key = EmbeddingCache.makeKey(content, model);
    this.lru.set(key, embedding);
    this.dirty.set(key, { model, embedding });
    if (db) this.db = db;
  }

  /**
   * Persists all pending dirty embeddings to SQLite `rag_embedding_cache`.
   * @param {import('node:sqlite').DatabaseSync} [db]
   * @returns {number} Number of entries persisted
   */
  persist(db) {
    if (this.dirty.size === 0) return 0;
    const activeDb = this._resolveDb(db);
    if (!activeDb) return 0;

    let written = 0;
    const entries = Array.from(this.dirty.entries());
    try {
      const stmt = activeDb.prepare(
        `INSERT OR REPLACE INTO rag_embedding_cache (hash, embedding, model, created_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)`
      );
      activeDb.exec('BEGIN');
      try {
        for (const [key, entry] of entries) {
          stmt.run(key, floatArrayToBuffer(entry.embedding), entry.model);
          written++;
        }
        activeDb.exec('COMMIT');
        this.dirty.clear();
      } catch (err) {
        activeDb.exec('ROLLBACK');
        throw err;
      }
    } catch {
      // Ignore persistence errors if DB is already closed during shutdown
    }
    return written;
  }

  /**
   * Loads recent cached embeddings from SQLite into the in-memory LRU.
   * @param {import('node:sqlite').DatabaseSync} [db]
   * @param {number} [limit]
   * @returns {number}
   */
  loadFromDisk(db, limit) {
    const activeDb = this._resolveDb(db);
    if (!activeDb) return 0;
    const maxRows = Math.min(this.lru.maxSize, limit ?? this.lru.maxSize);
    try {
      const rows = activeDb
        .prepare('SELECT hash, embedding FROM rag_embedding_cache ORDER BY rowid DESC LIMIT ?')
        .all(maxRows);
      let loaded = 0;
      for (let i = rows.length - 1; i >= 0; i--) {
        const vec = bufferToNumberArray(rows[i].embedding);
        if (vec && vec.length > 0) {
          this.lru.set(rows[i].hash, vec);
          loaded++;
        }
      }
      return loaded;
    } catch {
      return 0;
    }
  }

  clear(db) {
    this.lru.clear();
    this.dirty.clear();
    const activeDb = this._resolveDb(db);
    if (activeDb) {
      try {
        activeDb.exec('DELETE FROM rag_embedding_cache');
      } catch {
        // ignore
      }
    }
  }

  getStats() {
    return {
      ...this.lru.getStats(),
      pendingPersist: this.dirty.size,
    };
  }
}

/**
 * TTL-aware Query Cache keyed on hash(query + filters + topK).
 */
export class QueryCache {
  /**
   * @param {{ maxSize?: number, ttlSeconds?: number }} [options]
   */
  constructor(options = {}) {
    const config = getRagConfig();
    const ttlSeconds = options.ttlSeconds ?? config.queryCacheTtl;
    this.lru = new LRUCache({
      maxSize: options.maxSize ?? 500,
      ttlMs: ttlSeconds > 0 ? ttlSeconds * 1000 : 0,
    });
  }

  static makeKey({ query, filters = {}, topK, mode = 'default' }) {
    return hashCacheKey({
      query: String(query || '').trim().toLowerCase(),
      filters,
      topK,
      mode,
    });
  }

  get(params) {
    if (this.lru.ttlMs === 0) return null;
    const val = this.lru.get(QueryCache.makeKey(params));
    return val ?? null;
  }

  set(params, result) {
    if (this.lru.ttlMs === 0) return;
    this.lru.set(QueryCache.makeKey(params), result);
  }

  invalidate() {
    this.lru.clear();
  }

  getStats() {
    return this.lru.getStats();
  }
}

/**
 * Concurrency-bounded request pool for Ollama calls with AbortSignal support.
 */
export class OllamaRequestPool {
  /**
   * @param {number} [maxConcurrent]
   */
  constructor(maxConcurrent) {
    const config = getRagConfig();
    this.maxConcurrent = Math.max(1, maxConcurrent ?? config.maxConcurrent);
    this.active = 0;
    this.queue = [];
    this.totalExecuted = 0;
    this.totalErrors = 0;
  }

  /**
   * Runs an async task bounded by maxConcurrent slots.
   * @template T
   * @param {(signal?: AbortSignal) => Promise<T>} fn
   * @param {{ signal?: AbortSignal }} [options]
   * @returns {Promise<T>}
   */
  async run(fn, options = {}) {
    const { signal } = options;
    if (signal?.aborted) {
      throw new DOMException('Request aborted', 'AbortError');
    }

    if (this.active >= this.maxConcurrent) {
      await new Promise((resolve, reject) => {
        const entry = { resolve, reject, onAbort: null };
        if (signal) {
          entry.onAbort = () => {
            const idx = this.queue.indexOf(entry);
            if (idx !== -1) this.queue.splice(idx, 1);
            reject(new DOMException('Request aborted while queued', 'AbortError'));
          };
          signal.addEventListener('abort', entry.onAbort, { once: true });
        }
        this.queue.push(entry);
      });
    }

    if (signal?.aborted) {
      throw new DOMException('Request aborted', 'AbortError');
    }

    this.active++;
    this.totalExecuted++;
    try {
      return await fn(signal);
    } catch (err) {
      this.totalErrors++;
      throw err;
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) {
        if (signal && next.onAbort) {
          signal.removeEventListener('abort', next.onAbort);
        }
        next.resolve();
      }
    }
  }

  getStats() {
    return {
      maxConcurrent: this.maxConcurrent,
      active: this.active,
      queued: this.queue.length,
      totalExecuted: this.totalExecuted,
      totalErrors: this.totalErrors,
    };
  }
}

let sharedEmbeddingCache = null;
let sharedQueryCache = null;
let sharedOllamaPool = null;
let shutdownHookRegistered = false;

function ensureShutdownFlush() {
  if (shutdownHookRegistered) return;
  shutdownHookRegistered = true;

  const flush = () => {
    if (sharedEmbeddingCache) {
      sharedEmbeddingCache.persist();
    }
  };

  process.once('beforeExit', flush);
  process.once('exit', flush);
}

export function getEmbeddingCache() {
  if (!sharedEmbeddingCache) {
    sharedEmbeddingCache = new EmbeddingCache();
    ensureShutdownFlush();
  }
  return sharedEmbeddingCache;
}

export function getQueryCache() {
  if (!sharedQueryCache) {
    sharedQueryCache = new QueryCache();
  }
  return sharedQueryCache;
}

export function getOllamaPool() {
  if (!sharedOllamaPool) {
    sharedOllamaPool = new OllamaRequestPool();
  }
  return sharedOllamaPool;
}

export function getAllCacheStats() {
  return {
    embeddingCache: getEmbeddingCache().getStats(),
    queryCache: getQueryCache().getStats(),
    ollamaPool: getOllamaPool().getStats(),
  };
}
