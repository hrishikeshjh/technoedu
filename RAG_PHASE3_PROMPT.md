MASTER PROMPT: PHASE 3 - RAG QUERY ENGINE & GENERATOR ENHANCEMENTS
Enhance the RAG query engine and question generator for production-quality mock test generation.

## SCOPE
Improve retrieval quality, generation accuracy, and add advanced features for the TechnoEdu RAG system.

## IMPLEMENTATION REQUIREMENTS

### 1. RETRIEVAL ENHANCEMENTS

#### A. Hybrid Search (Vector + BM25)
- Implement BM25 keyword search alongside FAISS vector search
- Combine scores with configurable weights (e.g., 0.7 vector + 0.3 keyword)
- Use `node:sqlite` FTS5 virtual table for BM25 index on chunk content
- Configurable via environment variable: `RAG_HYBRID_WEIGHT=0.7`

#### B. Cross-Encoder Re-ranking
- Use Ollama `llama3.2:3b` as cross-encoder for re-ranking top-20 results
- Prompt: "Score relevance of document to query (0-1)"
- Re-rank top-K (default 20) → return top-K' (default 5)
- Configurable: `RAG_RERANK_TOP_K=20`, `RAG_FINAL_TOP_K=5`

#### C. Query Expansion
- Use LLM to generate 2-3 related queries for better recall
- Example: "photosynthesis" → ["photosynthesis process", "light dependent reactions", "calvin cycle"]
- Combine results, deduplicate by chunk ID

#### D. Contextual Compression
- Extract only relevant sentences from retrieved chunks
- Use LLM to identify relevant spans for the query
- Reduce token usage while maintaining relevance

### 2. GENERATOR ENHANCEMENTS

#### A. Improved Prompt Templates
- Few-shot examples for each question type
- Chain-of-thought reasoning for complex questions
- Strict JSON schema enforcement with Zod
- Self-consistency: generate 3 variants, pick best

#### B. Question Types Expansion
Add support for:
- **Case Study Questions**: Scenario-based multi-part questions
- **Diagram-Based**: Questions referencing diagrams (placeholder for future)
- **Numerical/Calculation**: Step-by-step solutions
- **Match the Following (Matrix)**: Complex matching

#### C. Quality Controls
- **Citation Verification**: Verify every claim cites a source chunk
- **Hallucination Detection**: Cross-check facts against retrieved context
- **Difficulty Calibration**: Validate difficulty matches Bloom's level
- **Diversity Check**: Ensure questions cover different aspects of topic

#### C. Streaming Generation
- Stream questions as they're generated (Server-Sent Events)
- Allow frontend to show progress
- Cancel generation mid-stream

### 3. API ENHANCEMENTS

#### A. Batch Generation
- `POST /api/rag/generate-questions/batch` - Generate multiple test sets
- Parallel processing with concurrency control
- Progress callbacks via SSE

#### B. Question Refinement
- `POST /api/rag/refine-question` - Regenerate single question with feedback
- `POST /api/rag/variations` - Generate alternative versions

#### C. Question Validation
- `POST /api/rag/validate-question` - Check quality, citations, difficulty

### 4. CACHING & PERFORMANCE

#### A. Embedding Cache
- LRU cache for embeddings (max 10,000 entries)
- Persist to disk on shutdown
- Cache key: hash(content + model)

#### B. Query Cache
- Cache frequent queries (TTL 1 hour)
- Cache key: hash(query + filters + topK)

#### C. Connection Pooling
- Reuse Ollama connections
- Limit concurrent requests (max 3)

### 5. MONITORING & OBSERVABILITY

#### A. Request Logging
- Log all RAG requests with latency, token counts, filter params
- Structured JSON logs to `logs/rag/`

#### B. Metrics Collection
- Retrieval latency (p50, p95, p99)
- Generation latency
- Cache hit rates
- Error rates by type

#### C. Quality Metrics
- User feedback aggregation (thumbs up/down)
- Citation accuracy tracking
- Difficulty accuracy tracking

## TECHNICAL IMPLEMENTATION

### Files to Create/Modify

```
server/rag/
├── hybrid-search.mjs        # BM25 + FAISS hybrid search
├── reranker.mjs             # Cross-encoder re-ranking
├── query-expansion.mjs      # LLM-based query expansion
├── compressor.mjs           # Contextual compression
├── cache.mjs                # LRU + persistent caches
├── generator-advanced.mjs   # Enhanced generator with quality checks
├── streaming.mjs            # SSE streaming for generation
├── monitor.mjs              # Metrics & logging
└── index.mjs                # Updated exports
```

### Database Additions
```sql
-- BM25 FTS5 virtual table
CREATE VIRTUAL TABLE rag_chunks_fts USING fts5(
  content,
  chunk_id UNINDEXED,
  course_id UNINDEXED,
  subject_id UNINDEXED,
  topic_id UNINDEXED
);

-- Cache table
CREATE TABLE rag_embedding_cache (
  hash TEXT PRIMARY KEY,
  embedding BLOB NOT NULL,  -- Float32Array
  model TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Metrics table
CREATE TABLE rag_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL,
  latency_ms INTEGER NOT NULL,
  tokens_input INTEGER,
  tokens_output INTEGER,
  cache_hit BOOLEAN,
  error TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### Configuration (.env additions)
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

## TESTING REQUIREMENTS

### Unit Tests (`tests/rag/phase3.test.mjs`)
1. Hybrid search returns relevant results
2. Re-ranking improves precision
3. Query expansion increases recall
4. Compression reduces tokens while preserving relevance
5. Cache hits/misses work correctly
6. Streaming generation works
7. Quality checks catch hallucinations
8. Difficulty calibration works

### Integration Tests
1. Full pipeline: query → hybrid search → rerank → compress → generate
2. Caching improves latency on repeated queries
3. SSE streaming works end-to-end

## VERIFICATION CRITERIA
1. All tests pass: `npm run test:rag`
2. Build passes: `npm run build`
3. Search relevance improved (manual spot-check)
4. Generation quality improved (manual review)
5. Latency within acceptable limits (<3s for generation)

## DELIVERABLES
1. Enhanced RAG modules in `server/rag/`
2. Database migrations (FTS5, cache, metrics tables)
3. Updated `.env.example` with new config
4. Tests in `tests/rag/phase3.test.mjs`
4. Documentation in `docs/rag-phase3.md`

---

**EXECUTE PHASE 3 NOW**: Implement all enhancements.
EOF
cat /home/rishi/Desktop/TechnoEdu/technoedu/RAG_PHASE3_PROMPT.md