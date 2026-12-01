MASTER PROMPT: RAG IMPLEMENTATION PLAN FOR TECHNOEDU (UPDATED)
Create a comprehensive implementation plan for Retrieval-Augmented Generation (RAG) system to analyze study materials and generate mock questions in the TechnoEdu project.

## PROJECT CONTEXT (VERIFIED)
- **Project**: TechnoEdu - Educational platform for exam preparation (UGC-NET, NEET, JEE, etc.)
- **Stack**: React 18 + TypeScript + Vite + Tailwind CSS + SQLite (node:sqlite) + Express backend (ESM .mjs)
- **Existing Data**: 
  - Study materials in `/src/data/studyMaterialData.ts` (~87KB)
  - Exam directory in `/src/data/examsData.ts` (~128KB)
  - Subject PDF directory in `/src/data/subjectPdfDirectory.json` (180 PDFs downloaded locally)
  - PDF links reference in `/study-material-pdf-links.txt` (47KB)
  - SQLite database at `/data/technoedu.db` with tables: `courses`, `course_subjects`, `course_topics`, `learning_resources`, `user_learning_profiles`, `user_course_enrollments`, `user_mock_attempts`
- **Auth**: SQLite session tokens (HttpOnly cookie + Bearer header), `requireAuth(req, res)` with `user.role` and `user.enrollments`
- **Personalization**: Course-based content isolation (UGC-NET, NEET, JEE, etc.)
- **Local LLM**: Ollama installed (`/usr/local/bin/ollama`)
- **PDFs**: 180 PDFs already downloaded in `public/materials/ncert/` and `public/materials/upsc/`
- **Frontend Routes**: `/courses/:slug/mock-tests`, `/mock-tests`, `/practice`, `/dashboard` behind `ProtectedRoute`

## RAG SYSTEM REQUIREMENTS

### Core Functionality
1. **Document Ingestion**: Process study materials (local PDFs, structured data, text) into searchable chunks
2. **Vector Embeddings**: Generate embeddings for semantic search (local sentence-transformers via Ollama or transformers.js)
3. **Retrieval**: Fetch relevant context based on user query/course/topic
4. **Generation**: Use local LLM (Ollama) to generate mock questions from retrieved context
5. **Personalization**: Filter by user's enrolled course (UGC-NET, NEET, JEE, etc.)

### Technical Stack (LOCAL-FIRST)
- **Embedding Model**: `nomic-embed-text` via Ollama or `all-MiniLM-L6-v2` via transformers.js (browser-compatible)
- **Vector Store**: FAISS (via `faiss-node`) or simple SQLite-based vector search (no external DB)
- **LLM**: Ollama (`llama3.1:8b` or `mistral:7b`)
- **Framework**: Custom RAG pipeline (no LangChain to avoid bundling issues)
- **Backend**: Extend existing Express server (`server/` ESM modules)

## IMPLEMENTATION PLAN

### PHASE 1: INFRASTRUCTURE SETUP (Days 1-3)
**Goal**: Set up local RAG infrastructure using existing stack

#### 1.1 Add Dependencies
```bash
npm install faiss-node ollama pdf-parse zod
npm install -D @types/pdf-parse
```

#### 1.2 Environment Configuration (`.env`)
```env
# RAG Configuration
RAG_EMBEDDING_MODEL=nomic-embed-text
RAG_LLM_MODEL=llama3.1:8b
RAG_CHUNK_SIZE=1000
RAG_CHUNK_OVERLAP=200
RAG_TOP_K=5
RAG_VECTOR_STORE_PATH=./data/vectorstore
RAG_OLLAMA_BASE_URL=http://localhost:11434
```

#### 1.3 Server-Side RAG Modules (`server/rag/`)
```
server/rag/
├── index.mjs              # Main exports
├── vectorstore.mjs        # FAISS wrapper (save/load/search)
├── embeddings.mjs         # Embedding generation via Ollama
├── chunker.mjs            # Text splitting (recursive character)
├── ingest.mjs             # Document ingestion pipeline
├── retriever.mjs          # Semantic search with filters
├── generator.mjs          # Question generation via Ollama
├── prompts.mjs            # Prompt templates
└── types.mjs              # TypeScript types (JSDoc)
```

#### 1.4 Vector Store Design (FAISS + SQLite Metadata)
- **FAISS Index**: `data/vectorstore/index.faiss` - stores embeddings
- **SQLite Metadata**: Extend `technoedu.db` with `rag_chunks` table:
```sql
CREATE TABLE rag_chunks (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  embedding_id INTEGER NOT NULL,  -- FAISS index position
  source TEXT NOT NULL,           -- 'study_material' | 'pdf' | 'exam_syllabus' | 'roadmap'
  course_id TEXT NOT NULL,        -- 'ugc-net', 'neet-ug', 'jee-main', etc.
  subject_id TEXT,
  topic_id TEXT,
  chapter TEXT,
  difficulty TEXT,
  tags TEXT,                      -- JSON array
  url TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_rag_course ON rag_chunks(course_id);
CREATE INDEX idx_rag_subject ON rag_chunks(subject_id);
```

### PHASE 2: DOCUMENT INGESTION PIPELINE (Days 4-7)
**Goal**: Ingest all existing study materials into vector store

#### 2.1 Data Sources (All Local)
1. **Structured Study Materials**: `/src/data/studyMaterialData.ts` - Parse TypeScript objects
2. **Exam Syllabus**: `/src/data/examsData.ts`, `/src/data/completeExamDirectory.ts`
3. **Local PDFs**: `public/materials/ncert/`, `public/materials/upsc/` (180 files)
4. **Roadmap Data**: `/src/data/roadmapData.ts`
5. **Subject PDF Directory**: `/src/data/subjectPdfDirectory.json` - metadata mapping

#### 2.2 Ingestion Scripts (`server/scripts/`)
```
server/scripts/
├── ingest-study-materials.mjs   # Parse TS data files
├── ingest-pdfs.mjs              # Extract text from local PDFs
├── ingest-exams.mjs             # Exam syllabi & topics
├── ingest-roadmaps.mjs          # Roadmap data
└── full-ingest.mjs              # Master runner
```

#### 2.3 Chunking Strategy
- **Chunk Size**: 1000 chars
- **Overlap**: 200 chars
- **Splitter**: Recursive character (paragraphs → sentences → words)
- **Metadata Enrichment**: Auto-tag with course/subject/topic from source structure

#### 2.4 Ingestion Command
```bash
npm run rag:ingest
# or
node server/scripts/full-ingest.mjs
```

### PHASE 3: RAG QUERY ENGINE (Days 8-11)
**Goal**: Build retrieval + generation pipeline

#### 3.1 Retriever (`server/rag/retriever.mjs`)
- **Semantic Search**: FAISS k-NN with cosine similarity
- **Filters**: `course_id`, `subject_id`, `topic_id`, `difficulty`
- **Hybrid Search**: Vector + BM25 keyword (optional)
- **Re-ranking**: Cross-encoder via Ollama (optional)

#### 3.2 Context Assembly
- **Token Budget**: Max 3000 tokens for context
- **Deduplication**: Remove overlapping chunks
- **Citation Tracking**: Include chunk IDs in response

#### 3.3 Question Generator (`server/rag/generator.mjs`)
- **Prompt Templates** per question type:
  - MCQ (single/multiple correct)
  - Assertion-Reason (AR)
  - Match the Following
  - Fill in the Blanks
  - Short Answer
  - Long Answer
- **Bloom's Taxonomy**: remember, understand, apply, analyze, evaluate, create
- **Difficulty Calibration**: easy/medium/hard based on user level
- **Output Format**: Strict JSON with citations

### PHASE 4: API ENDPOINTS (Days 12-14)
**Goal**: Expose RAG functionality via REST API

#### 4.1 New Routes (`server/api/rag.mjs`)
```javascript
// POST /api/rag/generate-questions
// GET /api/rag/search
// POST /api/rag/ingest (admin)
// GET /api/rag/status
// POST /api/rag/feedback
```

#### 4.2 Request/Response Schemas
```typescript
// Generate Questions Request
{
  courseId: string;              // Required - user's enrolled course
  subjectIds?: string[];         // Optional filter
  topicIds?: string[];           // Optional filter
  questionTypes: ('mcq' | 'ar' | 'match' | 'fill' | 'short' | 'long')[];
  count: number;                 // 5-50
  difficulty: 'easy' | 'medium' | 'hard' | 'mixed';
  bloomLevel?: 'remember' | 'understand' | 'apply' | 'analyze' | 'evaluate' | 'create';
  previousQuestionIds?: string[]; // Avoid duplicates
}

// Generated Question Response
{
  id: string;
  type: string;
  question: string;
  options?: string[];            // For MCQ
  correctAnswer: string | string[];
  explanation: string;
  difficulty: string;
  bloomLevel: string;
  sourceChunks: string[];        // Citations (chunk IDs)
  metadata: { courseId, subjectId, topicId };
}
```

#### 4.3 Integration with Existing Auth
- Use `requireAuth(req, res)` from `server/auth.mjs`
- Auto-filter by `user.enrollments` (course access control)
- Rate limiting per user

### PHASE 5: FRONTEND INTEGRATION (Days 15-18)
**Goal**: User-facing mock test generation UI

#### 5.1 New Components (`src/components/rag/`)
```
src/components/rag/
├── MockTestGenerator.tsx        # Main generator form
├── TopicSelector.tsx            # Course/Subject/Topic picker
├── QuestionPreview.tsx          # Preview generated questions
├── QuestionEditor.tsx           # Edit/regenerate individual
├── MockTestRunner.tsx           # Take the test
├── MockTestResults.tsx          # Review with explanations
└── CitationViewer.tsx           # View source context
```

#### 5.2 Pages (Protected Routes)
- `/mock-test-generator` - Main generation interface
- `/mock-test/:testId` - Take test
- `/mock-test/results/:testId` - Review with explanations

#### 5.3 Integration Points
- Add "Generate Mock Test" button to Dashboard
- Add to Course Hub (`/courses/:slug`)
- Add to Study Material pages

### PHASE 6: PERSONALIZATION & ANALYTICS (Days 19-21)
**Goal**: Adaptive learning features

#### 6.1 Progress Tracking
- Store generated questions + user answers in `user_mock_attempts`
- Track weak areas by topic
- Adaptive difficulty based on performance

#### 6.2 Spaced Repetition
- Schedule review questions based on forgetting curve
- Integrate with existing `smartRevisionData.ts`

#### 6.2 Analytics Dashboard
- Question quality metrics (user ratings)
- Coverage analysis (topic coverage)
- Usage statistics

## API DESIGN DETAILS

### Generate Mock Questions Endpoint
```
POST /api/rag/generate-questions
Authorization: Bearer <token> (or HttpOnly cookie)
Content-Type: application/json

{
  "courseId": "ugc-net",
  "subjectIds": ["polity", "history"],
  "topicIds": ["constitution", "ancient-history"],
  "questionTypes": ["mcq", "ar", "short"],
  "count": 20,
  "difficulty": "medium",
  "bloomLevel": "apply"
}
```

### Response
```json
{
  "testId": "uuid",
  "questions": [
    {
      "id": "q1",
      "type": "mcq",
      "question": "Which article of the Indian Constitution deals with...",
      "options": ["Article 14", "Article 19", "Article 21", "Article 32"],
      "correctAnswer": ["Article 21"],
      "explanation": "Article 21 deals with... [Source: NCERT Class 11, Ch 2]",
      "difficulty": "medium",
      "bloomLevel": "understand",
      "sourceChunks": ["chunk-uuid-1", "chunk-uuid-2"],
      "metadata": { "courseId": "ugc-net", "subjectId": "polity", "topicId": "fundamental-rights" }
    }
  ],
  "metadata": {
    "generatedAt": "2024-01-15T10:30:00Z",
    "modelUsed": "llama3.1:8b",
    "retrievalStats": { "chunksRetrieved": 12, "avgScore": 0.87 }
  }
}
```

## VECTOR STORE SCHEMA (FAISS + SQLite)

### FAISS Index
- File: `data/vectorstore/index.faiss`
- Type: `IndexFlatIP` (inner product for cosine similarity)
- Dimension: 768 (nomic-embed-text) or 384 (all-MiniLM-L6-v2)

### SQLite Metadata Table
```sql
-- rag_chunks table (see Phase 1.4)
-- Additional: rag_ingestion_log for tracking
CREATE TABLE rag_ingestion_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  documents_processed INTEGER,
  chunks_created INTEGER,
  status TEXT,  -- 'started', 'completed', 'failed'
  error_message TEXT,
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME
);
```

## PROMPT TEMPLATES (`server/rag/prompts.mjs`)

### Question Generation Prompt
```
You are an expert exam question setter for {courseName} ({subjectName}).

Context from study materials:
{retrieved_context}

Generate {count} {difficulty} level {questionType} questions on {topicName}.
Bloom's Taxonomy Level: {bloomLevel}

Requirements:
- Questions must be answerable ONLY from the provided context
- Include clear explanations with citations
- Match the exact format specified
- Avoid ambiguity
- Align with {courseName} exam pattern

Format: JSON array of questions with fields: id, type, question, options?, correctAnswer, explanation, difficulty, bloomLevel, sourceChunks[]
```

## DEPLOYMENT CONSIDERATIONS

### Local Development (Current)
- Ollama for local LLM (no API costs)
- FAISS local persistence
- All processing on-device

### Production (Future)
- Managed vector DB (Pinecone/Weaviate)
- GPU-accelerated embedding inference
- LLM API with rate limiting
- Async job queue for ingestion (BullMQ/Redis)

## TESTING PLAN

### Unit Tests (`tests/rag/`)
- Chunker: correct chunk sizes, overlap
- Embeddings: deterministic for same input
- FAISS: add/search/delete works
- Retriever: filters work, scores reasonable
- Generator: valid JSON, all required fields

### Integration Tests
- Full ingestion → retrieval → generation pipeline
- Course filtering works correctly
- Citation accuracy

### Evaluation Metrics
- **Retrieval**: Recall@5, MRR
- **Generation**: Human eval (relevance, accuracy, clarity)
- **End-to-End**: Question quality rating by users

## DELIVERABLES

1. **RAG Library** (`server/rag/`)
2. **Ingestion Scripts** (`server/scripts/`)
3. **API Endpoint** (`server/api/rag.mjs`)
4. **Frontend Components** (`src/components/rag/`)
4. **Database Migration** (rag_chunks table)
5. **Test Suite** (`tests/rag/`)
6. **Documentation** (`docs/rag-implementation.md`)

## TIMELINE ESTIMATE (UPDATED)

| Phase | Duration | Dependencies |
|-------|----------|--------------|
| 1. Infrastructure | 3 days | None |
| 2. Ingestion Pipeline | 4 days | Phase 1 |
| 3. RAG Query Engine | 4 days | Phase 1, 2 |
| 4. API Endpoints | 3 days | Phase 3 |
| 5. Frontend Integration | 4 days | Phase 4 |
| 6. Personalization | 3 days | Phase 5 |
| **Total** | **~21 days** | |

## RISK MITIGATION

| Risk | Mitigation |
|------|------------|
| LLM hallucination | Strict grounding, citations required, low temperature (0.1) |
| PDF parsing failures | Fallback to structured data, manual review queue |
| FAISS performance | Batch indexing, IVF index for large datasets |
| Ollama latency | Model warmup, streaming responses |
| Vector store sync | Transactional writes, periodic persistence |

---

**READY TO START**: Phase 1 - Infrastructure Setup

**Next Action**: Run `agy` to implement Phase 1 (server/rag modules, FAISS setup, dependencies, environment config)
EOF
cat /home/rishi/Desktop/TechnoEdu/technoedu/RAG_IMPLEMENTATION_PLAN.md