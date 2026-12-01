# TechnoEdu RAG Phase 3 — Query Engine & Generator Enhancements

## Overview
Phase 3 upgrades the local TechnoEdu RAG pipeline into a production-quality query engine and mock test generator with hybrid retrieval, cross-encoder re-ranking, query expansion, contextual compression, multi-format question generation, quality verification, SSE streaming, two-tier caching, connection pooling, and observability.

## Architecture & Modules (`server/rag/`)
- [`hybrid-search.mjs`](../server/rag/hybrid-search.mjs): Combines FAISS/SQLite cosine similarity (`RAG_HYBRID_WEIGHT`, default `0.7`) with SQLite FTS5 BM25 keyword search (`0.3`), normalized and merged per chunk ID.
- [`reranker.mjs`](../server/rag/reranker.mjs): Cross-encoder re-ranking via Ollama `llama3.2:3b` (`RAG_RERANK_TOP_K=20` → `RAG_FINAL_TOP_K=5`) using `"Score relevance of document to query (0-1)"`.
- [`query-expansion.mjs`](../server/rag/query-expansion.mjs): Generates 2–3 related queries with the LLM to improve recall while deduplicating merged chunks.
- [`compressor.mjs`](../server/rag/compressor.mjs): Extracts query-relevant sentences/spans from retrieved chunks to reduce prompt token usage while preserving citations and key facts.
- [`cache.mjs`](../server/rag/cache.mjs):
  - `EmbeddingCache`: In-memory O(1) LRU cache (up to `RAG_EMBEDDING_CACHE_SIZE=10000`) keyed by `hash(model + content)`, backed by SQLite `rag_embedding_cache` persistence on shutdown.
  - `QueryCache`: TTL-based cache (`RAG_QUERY_CACHE_TTL=3600`s) keyed by `hash(query + filters + topK)`, invalidated automatically on ingestion/deletion.
  - `OllamaRequestPool`: Bounds concurrent Ollama calls (`RAG_MAX_CONCURRENT=3`) with `AbortSignal` cancellation support and connection reuse.
- [`prompts.mjs`](../server/rag/prompts.mjs): Few-shot examples for all 9 question types (`mcq`, `ar`, `match`, `fill`, `short`, `long`, `case_study`, `diagram`, `numerical`), Chain-of-Thought reasoning instructions, and refinement/variation/validation prompts.
- [`generator-advanced.mjs`](../server/rag/generator-advanced.mjs):
  - Self-consistency candidate generation (`3` variants, picks highest-scoring set).
  - Quality controls: `verifyCitations`, `detectHallucinations`, `calibrateDifficulty`, `checkDiversity`, and `validateQuestion`.
  - Batch generation (`generateQuestionsBatch`), single-question refinement (`refineQuestion`), and variations (`generateQuestionVariations`).
- [`streaming.mjs`](../server/rag/streaming.mjs): Server-Sent Events (`text/event-stream`) incremental question streaming and batch progress streaming with mid-stream `AbortController` cancellation on client disconnect.
- [`monitor.mjs`](../server/rag/monitor.mjs): Structured JSONL logs in `logs/rag/`, SQLite `rag_metrics` & `rag_feedback` persistence, p50/p95/p99 latency aggregation, cache hit rates, error rates by type, and quality tracking.

## Database Migrations (`server/db.mjs`)
- `rag_chunks_fts` (FTS5 virtual table on `content` with `UNINDEXED` metadata + `AFTER INSERT/UPDATE/DELETE` triggers + automatic backfill of existing `rag_chunks`).
- `rag_embedding_cache` (`hash`, `embedding` Float32Array BLOB, `model`, `created_at`).
- `rag_metrics` (`endpoint`, `latency_ms`, `tokens_input`, `tokens_output`, `cache_hit`, `error`, `metadata`, `created_at`).
- `rag_feedback` (`question_id`, `test_id`, `user_id`, `rating`, `thumbs`, `issue_type`, `citation_accurate`, `difficulty_accurate`, `comment`, `created_at`).

## API Endpoints (`server/rag/routes.mjs`)
All routes are protected by `requireAuth` and course enrollment isolation:
- `GET /api/rag/status` — Health, config, vector store stats, cache/pool stats, recent ingestions.
- `GET /api/rag/search` — Hybrid + expanded + reranked + compressed search (`hybridWeight`, `expandQuery`, `rerank`, `compress` query params).
- `POST /api/rag/generate-questions` — Supports JSON response or SSE streaming (`stream: true` or `Accept: text/event-stream`), all 9 question types, optional `selfConsistency`.
- `POST /api/rag/generate-questions/batch` — Concurrent batch generation with optional SSE progress streaming.
- `POST /api/rag/refine-question` — Regenerate a single question using targeted user feedback.
- `POST /api/rag/variations` — Generate alternative grounded variations of a question.
- `POST /api/rag/validate-question` — Run schema, citation, hallucination, and difficulty calibration checks.
- `POST /api/rag/feedback` — Record rating/thumbs up-down and citation/difficulty accuracy feedback.
- `GET /api/rag/metrics` — Latency percentiles (p50/p95/p99), cache hit rates, error breakdown, and feedback quality metrics.

## Configuration (`.env.example`)
```env
RAG_HYBRID_WEIGHT=0.7
RAG_RERANK_TOP_K=20
RAG_FINAL_TOP_K=5
RAG_QUERY_EXPANSION=true
RAG_COMPRESSION=true
RAG_EMBEDDING_CACHE_SIZE=10000
RAG_QUERY_CACHE_TTL=3600
RAG_MAX_CONCURRENT=3
RAG_STREAM_GENERATION=true
```

## Verification
```bash
npm run test:rag
npm run build
```
