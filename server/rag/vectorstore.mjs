import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db.mjs';
import { getQueryCache } from './cache.mjs';
import { getRagConfig } from './config.mjs';

function floatArrayToBuffer(vec) {
  const f32 = vec instanceof Float32Array ? vec : Float32Array.from(vec);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

function bufferToFloat32Array(blob) {
  if (!blob) return null;
  if (blob instanceof Float32Array) return blob;
  return new Float32Array(blob.buffer, blob.byteOffset, Math.floor(blob.byteLength / 4));
}

function dotProduct(a, b) {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

function formatChunkRow(row, score = 0) {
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
  };
}

function buildFilterSql(filters = {}) {
  const clauses = [];
  const params = [];

  if (filters.courseId) {
    clauses.push('course_id = ?');
    params.push(filters.courseId);
  }
  if (Array.isArray(filters.subjectIds) && filters.subjectIds.length > 0) {
    const placeholders = filters.subjectIds.map(() => '?').join(', ');
    clauses.push(`subject_id IN (${placeholders})`);
    params.push(...filters.subjectIds);
  }
  if (Array.isArray(filters.topicIds) && filters.topicIds.length > 0) {
    const placeholders = filters.topicIds.map(() => '?').join(', ');
    clauses.push(`topic_id IN (${placeholders})`);
    params.push(...filters.topicIds);
  }
  if (filters.difficulty && filters.difficulty !== 'mixed') {
    clauses.push('LOWER(difficulty) = LOWER(?)');
    params.push(filters.difficulty);
  }
  if (filters.source) {
    clauses.push('source = ?');
    params.push(filters.source);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

export class VectorStore {
  /**
   * @param {{ db?: import('node:sqlite').DatabaseSync, vectorStorePath?: string, forceSqliteFallback?: boolean }} [options]
   */
  constructor(options = {}) {
    const config = getRagConfig();
    this.db = options.db || getDb();
    this.vectorStorePath = options.vectorStorePath || config.vectorStorePath;
    this.forceSqliteFallback = options.forceSqliteFallback ?? config.forceSqliteFallback;
    this.indexPath = path.join(this.vectorStorePath, 'index.faiss');
    this.metaPath = path.join(this.vectorStorePath, 'meta.json');

    this.faiss = null;
    this.index = null;
    this.dimension = null;
    this.backend = 'sqlite';
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return this;

    fs.mkdirSync(this.vectorStorePath, { recursive: true });

    if (!this.forceSqliteFallback) {
      try {
        const mod = await import('faiss-node');
        const faissLib = mod.default || mod;
        if (faissLib && typeof faissLib.IndexFlatIP === 'function') {
          this.faiss = faissLib;
          this.backend = 'faiss';
        }
      } catch (err) {
        console.warn('[RAG VectorStore] faiss-node unavailable, falling back to SQLite Float32Array:', err.message);
        this.faiss = null;
        this.backend = 'sqlite';
      }
    }

    if (this.backend === 'faiss') {
      if (fs.existsSync(this.indexPath)) {
        try {
          this.index = this.faiss.IndexFlatIP.read(this.indexPath);
          this.dimension = this.index.getDimension();
          const dbCount =
            this.db
              .prepare('SELECT COUNT(*) as cnt FROM rag_chunks WHERE embedding IS NOT NULL')
              .get()?.cnt ?? 0;
          if (this.index.ntotal() !== dbCount) {
            console.warn(
              `[RAG VectorStore] FAISS ntotal (${this.index.ntotal()}) != SQLite (${dbCount}); resyncing from SQLite`
            );
            this._rebuildFaissFromDb();
          }
        } catch (err) {
          console.warn('[RAG VectorStore] Failed to read index.faiss, rebuilding from SQLite:', err.message);
          this.index = null;
          this._rebuildFaissFromDb();
        }
      } else {
        this._rebuildFaissFromDb();
      }
    } else {
      const sample = this.db
        .prepare('SELECT embedding FROM rag_chunks WHERE embedding IS NOT NULL LIMIT 1')
        .get();
      if (sample?.embedding) {
        this.dimension = Math.floor(sample.embedding.byteLength / 4);
      }
    }

    this.initialized = true;
    return this;
  }

  _persistMeta() {
    fs.mkdirSync(this.vectorStorePath, { recursive: true });
    fs.writeFileSync(
      this.metaPath,
      JSON.stringify(
        {
          backend: this.backend,
          dimension: this.dimension,
          totalVectors: this.index ? this.index.ntotal() : 0,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
  }

  _persistFaiss() {
    if (this.backend !== 'faiss' || !this.index) return;
    fs.mkdirSync(this.vectorStorePath, { recursive: true });
    this.index.write(this.indexPath);
    this._persistMeta();
  }

  _rebuildFaissFromDb() {
    if (this.backend !== 'faiss' || !this.faiss) return;

    const rows = this.db
      .prepare('SELECT id, embedding FROM rag_chunks WHERE embedding IS NOT NULL ORDER BY rowid ASC')
      .all();

    if (rows.length === 0) {
      this.index = null;
      if (fs.existsSync(this.indexPath)) {
        fs.unlinkSync(this.indexPath);
      }
      this._persistMeta();
      return;
    }

    const firstVec = bufferToFloat32Array(rows[0].embedding);
    const dim = firstVec.length;
    this.dimension = dim;
    const newIndex = new this.faiss.IndexFlatIP(dim);
    const flatVectors = [];

    const updateStmt = this.db.prepare('UPDATE rag_chunks SET embedding_id = ? WHERE id = ?');
    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < rows.length; i++) {
        const vec = bufferToFloat32Array(rows[i].embedding);
        if (!vec || vec.length !== dim) continue;
        for (let j = 0; j < dim; j++) {
          flatVectors.push(vec[j]);
        }
        updateStmt.run(i, rows[i].id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (flatVectors.length > 0) {
      newIndex.add(flatVectors);
    }
    this.index = newIndex;
    this._persistFaiss();
  }

  /**
   * Persists the current FAISS index and metadata file to disk.
   */
  async persist() {
    await this.init();
    if (this.backend === 'faiss' && this.index) {
      this._persistFaiss();
    } else {
      this._persistMeta();
    }
  }

  /**
   * Inserts or replaces chunk records along with their L2-normalized embedding vectors.
   * @param {Array<{ chunk: Omit<import('./types.mjs').RagChunkRecord, 'embeddingId' | 'createdAt'>, embedding: number[] }>} items
   * @param {{ persist?: boolean }} [options]
   * @returns {Promise<{ added: number, totalVectors: number, backend: string }>}
   */
  async addVectors(items, options = {}) {
    await this.init();
    if (!Array.isArray(items) || items.length === 0) {
      return { added: 0, totalVectors: this.getTotalVectors(), backend: this.backend };
    }
    const shouldPersist = options.persist !== false;

    const firstDim = items[0].embedding.length;
    if (this.dimension && this.dimension !== firstDim) {
      throw new Error(
        `Embedding dimension mismatch: store expects ${this.dimension}, received ${firstDim}`
      );
    }
    this.dimension = firstDim;

    // Remove any pre-existing chunks with the same IDs so FAISS stays synchronized
    const incomingIds = items.map((item) => item.chunk.id);
    const existingPlaceholders = incomingIds.map(() => '?').join(', ');
    const existingCountRow = this.db
      .prepare(`SELECT COUNT(*) as cnt FROM rag_chunks WHERE id IN (${existingPlaceholders})`)
      .get(...incomingIds);

    if (existingCountRow && existingCountRow.cnt > 0) {
      await this.deleteByFilter({ ids: incomingIds });
    }

    if (this.backend === 'faiss' && !this.index) {
      this.index = new this.faiss.IndexFlatIP(this.dimension);
    }

    const startEmbeddingId =
      this.backend === 'faiss' && this.index
        ? this.index.ntotal()
        : (this.db.prepare('SELECT COALESCE(MAX(embedding_id), -1) as maxId FROM rag_chunks').get()?.maxId ?? -1) + 1;

    const now = new Date().toISOString();
    const insertStmt = this.db.prepare(`
      INSERT INTO rag_chunks (
        id, content, embedding_id, embedding, source, course_id, subject_id,
        topic_id, chapter, difficulty, tags, url, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const flatVectors = [];

    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < items.length; i++) {
        const { chunk, embedding } = items[i];
        if (!embedding || embedding.length !== this.dimension) {
          throw new Error(`Invalid embedding length for chunk ${chunk.id}`);
        }
        const embeddingId = startEmbeddingId + i;
        const blob = floatArrayToBuffer(embedding);

        insertStmt.run(
          chunk.id,
          chunk.content,
          embeddingId,
          blob,
          chunk.source || 'study_material',
          chunk.courseId,
          chunk.subjectId ?? null,
          chunk.topicId ?? null,
          chunk.chapter ?? null,
          chunk.difficulty ?? null,
          JSON.stringify(chunk.tags || []),
          chunk.url ?? null,
          now
        );

        if (this.backend === 'faiss') {
          for (let j = 0; j < embedding.length; j++) {
            flatVectors.push(embedding[j]);
          }
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (this.backend === 'faiss' && this.index && flatVectors.length > 0) {
      this.index.add(flatVectors);
      if (shouldPersist) {
        this._persistFaiss();
      }
    } else if (shouldPersist) {
      this._persistMeta();
    }

    getQueryCache().invalidate();

    return {
      added: items.length,
      totalVectors: this.getTotalVectors(),
      backend: this.backend,
    };
  }

  /**
   * Performs cosine similarity search with optional metadata filters.
   * @param {number[]} queryVector
   * @param {import('./types.mjs').SearchFilter} [filters]
   * @returns {Promise<import('./types.mjs').SearchResultItem[]>}
   */
  async search(queryVector, filters = {}) {
    await this.init();

    const config = getRagConfig();
    const topK = Math.max(1, filters.topK ?? config.topK);
    const minScore = filters.minScore ?? -1;

    if (!queryVector || queryVector.length === 0) {
      return [];
    }

    const hasFilters = Boolean(
      filters.courseId ||
        (filters.subjectIds && filters.subjectIds.length > 0) ||
        (filters.topicIds && filters.topicIds.length > 0) ||
        (filters.difficulty && filters.difficulty !== 'mixed') ||
        filters.source
    );

    if (this.backend === 'faiss' && this.index && this.index.ntotal() > 0) {
      const ntotal = this.index.ntotal();
      const candidateK = hasFilters ? Math.min(ntotal, Math.max(topK * 10, 100)) : Math.min(ntotal, topK);
      const result = this.index.search(Array.from(queryVector), candidateK);

      const validPairs = [];
      for (let i = 0; i < result.labels.length; i++) {
        const label = result.labels[i];
        const score = result.distances[i];
        if (label >= 0 && score >= minScore) {
          validPairs.push({ embeddingId: label, score });
        }
      }

      if (validPairs.length === 0 && candidateK === ntotal) {
        return [];
      }

      if (validPairs.length > 0) {
        const scoreByEmbeddingId = new Map(validPairs.map((p) => [p.embeddingId, p.score]));
        const { whereSql, params } = buildFilterSql(filters);
        const embPlaceholders = validPairs.map(() => '?').join(', ');
        const filterJoin = whereSql
          ? `${whereSql} AND embedding_id IN (${embPlaceholders})`
          : `WHERE embedding_id IN (${embPlaceholders})`;

        const rows = this.db
          .prepare(`SELECT * FROM rag_chunks ${filterJoin}`)
          .all(...params, ...validPairs.map((p) => p.embeddingId));

        const formatted = rows
          .map((row) => formatChunkRow(row, scoreByEmbeddingId.get(row.embedding_id) ?? 0))
          .sort((a, b) => b.score - a.score)
          .slice(0, topK);

        if (formatted.length >= topK || candidateK === ntotal) {
          return formatted;
        }
      }
      // Fall through to filtered SQLite scan when filtered subset is smaller/sparser than candidateK
    }

    return this._searchSqlite(queryVector, filters, topK, minScore);
  }

  _searchSqlite(queryVector, filters, topK, minScore) {
    const { whereSql, params } = buildFilterSql(filters);
    const embeddingCondition = whereSql
      ? `${whereSql} AND embedding IS NOT NULL`
      : 'WHERE embedding IS NOT NULL';

    const rows = this.db
      .prepare(`SELECT * FROM rag_chunks ${embeddingCondition}`)
      .all(...params);

    const scored = [];
    for (const row of rows) {
      const vec = bufferToFloat32Array(row.embedding);
      if (!vec) continue;
      const score = dotProduct(queryVector, vec);
      if (score >= minScore) {
        scored.push(formatChunkRow(row, score));
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  /**
   * Deletes chunks matching courseId, source, or explicit chunk IDs and resynchronizes FAISS.
   * @param {{ courseId?: string, source?: string, ids?: string[] }} filter
   * @returns {Promise<{ deleted: number }>}
   */
  async deleteByFilter(filter = {}) {
    await this.init();

    const clauses = [];
    const params = [];

    if (filter.courseId) {
      clauses.push('course_id = ?');
      params.push(filter.courseId);
    }
    if (filter.source) {
      clauses.push('source = ?');
      params.push(filter.source);
    }
    if (Array.isArray(filter.ids) && filter.ids.length > 0) {
      clauses.push(`id IN (${filter.ids.map(() => '?').join(', ')})`);
      params.push(...filter.ids);
    }

    if (clauses.length === 0) {
      return { deleted: 0 };
    }

    const res = this.db
      .prepare(`DELETE FROM rag_chunks WHERE ${clauses.join(' AND ')}`)
      .run(...params);

    if (res.changes > 0 && this.backend === 'faiss') {
      this._rebuildFaissFromDb();
    } else if (res.changes > 0) {
      this._persistMeta();
    }

    if (res.changes > 0) {
      getQueryCache().invalidate();
    }

    return { deleted: Number(res.changes || 0) };
  }

  /**
   * Clears all indexed vectors from both SQLite metadata and FAISS disk files.
   */
  async reset() {
    await this.init();
    this.db.exec('DELETE FROM rag_chunks');
    this.index = null;
    this.dimension = null;
    if (fs.existsSync(this.indexPath)) {
      fs.unlinkSync(this.indexPath);
    }
    this._persistMeta();
    getQueryCache().invalidate();
  }

  getTotalVectors() {
    if (this.backend === 'faiss' && this.index) {
      return this.index.ntotal();
    }
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM rag_chunks').get();
    return row?.cnt ?? 0;
  }

  /**
   * Returns vector store statistics grouped by course and source.
   */
  async getStats() {
    await this.init();
    const totalRow = this.db.prepare('SELECT COUNT(*) as cnt FROM rag_chunks').get();
    const byCourse = this.db
      .prepare('SELECT course_id as courseId, COUNT(*) as count FROM rag_chunks GROUP BY course_id')
      .all();
    const bySource = this.db
      .prepare('SELECT source, COUNT(*) as count FROM rag_chunks GROUP BY source')
      .all();

    return {
      backend: this.backend,
      dimension: this.dimension,
      totalVectors: this.getTotalVectors(),
      totalChunksInDb: totalRow?.cnt ?? 0,
      vectorStorePath: this.vectorStorePath,
      byCourse,
      bySource,
    };
  }
}

let defaultStore = null;

export function getVectorStore() {
  if (!defaultStore) {
    defaultStore = new VectorStore();
  }
  return defaultStore;
}
