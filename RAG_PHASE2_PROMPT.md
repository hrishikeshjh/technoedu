MASTER PROMPT: PHASE 2 - DOCUMENT INGESTION PIPELINE
Implement the complete document ingestion pipeline for the TechnoEdu RAG system.

## SCOPE
Ingest ALL existing study materials into the vector store:
1. **Structured Study Materials** - `/src/data/studyMaterialData.ts`
2. **Exam Syllabus** - `/src/data/examsData.ts`, `/src/data/completeExamDirectory.ts`
3. **Local PDFs** - `public/materials/ncert/`, `public/materials/upsc/` (180 files)
4. **Roadmap Data** - `/src/data/roadmapData.ts`
5. **Subject PDF Directory** - `/src/data/subjectPdfDirectory.json`

## IMPLEMENTATION REQUIREMENTS

### 1. Ingestion Scripts (`server/scripts/rag/`)
Create modular ingestion scripts:

```
server/scripts/rag/
├── ingest-study-materials.mjs   # Parse TypeScript data files
├── ingest-pdfs.mjs              # Extract text from local PDFs
├── ingest-exams.mjs             # Exam syllabi & topics
├── ingest-roadmaps.mjs          # Roadmap data
├── ingest-pdf-directory.mjs     # Subject PDF directory metadata
└── full-ingest.mjs              # Master runner with progress
```

### 2. Data Processing Logic

#### A. Study Materials (`studyMaterialData.ts`)
- Parse TypeScript file, extract topics, content, metadata
- Each topic → chunks with metadata: `courseId`, `subjectId`, `topicId`, `difficulty`
- Source: `'study_material'`

#### B. Exam Syllabus (`examsData.ts`, `completeExamDirectory.ts`)
- Parse exam categories, subjects, topics, subtopics
- Each topic → chunks with exam context
- Source: `'exam_syllabus'`

#### C. Local PDFs (`public/materials/ncert/`, `public/materials/upsc/`)
- 180 PDFs already downloaded
- Use `pdf-parse` v2 to extract text
- Chunk with metadata: `courseId` (from folder structure), `subjectId`, `chapter`
- Source: `'pdf'`
- Handle PDF parsing errors gracefully

#### D. Roadmap Data (`roadmapData.ts`)
- Parse learning roadmaps, milestones, resources
- Source: `'roadmap'`

#### E. PDF Directory (`subjectPdfDirectory.json`)
- Already has metadata for 180 PDFs
- Use to enrich PDF chunks with subject/topic mapping

### 3. Chunking Strategy
- Use existing `chunker.mjs` (1000 chars, 200 overlap)
- Recursive character splitter
- Preserve metadata through chunking

### 4. Metadata Enrichment
Each chunk must have:
```javascript
{
  id: uuid,
  content: string,
  embedding_id: integer,  // FAISS index
  source: 'study_material' | 'pdf' | 'exam_syllabus' | 'roadmap',
  course_id: string,      // 'ugc-net', 'neet-ug', 'jee-main', 'gate', 'upsc-cse', 'cuet', 'comp-sci', 'general'
  subject_id: string,     // 'polity', 'history', 'physics', 'chemistry', 'mathematics', etc.
  topic_id: string,
  chapter: string,
  difficulty: 'easy' | 'medium' | 'hard',
  tags: string[],
  url: string,
  created_at: datetime
}
```

### 5. Ingestion Flow
1. Clear existing FAISS index (or append mode)
2. Process each source in sequence
3. For each document:
   - Extract text
   - Chunk
   - Generate embeddings (batch for efficiency)
   - Add to FAISS index
   - Store metadata in SQLite `rag_chunks`
   - Log progress
3. Verify ingestion with stats

### 6. Master Runner (`full-ingest.mjs`)
- Command: `npm run rag:ingest` or `node server/scripts/rag/full-ingest.mjs`
- Options: `--clear` (reset), `--source` (specific source), `--resume`
- Progress logging with timestamps
- Error handling with retry
- Final stats report

### 7. NPM Scripts
Add to `package.json`:
```json
{
  "scripts": {
    "rag:ingest": "node server/scripts/rag/full-ingest.mjs",
    "rag:ingest:pdfs": "node server/scripts/rag/ingest-pdfs.mjs",
    "rag:ingest:materials": "node server/scripts/rag/ingest-study-materials.mjs",
    "rag:ingest:exams": "node server/scripts/rag/ingest-exams.mjs",
    "rag:ingest:roadmaps": "node server/scripts/rag/ingest-roadmaps.mjs"
  }
}
```

## TECHNICAL DETAILS

### PDF Processing
- Use `pdf-parse` v2 (already tested)
- Handle large PDFs with streaming
- Extract text per page for better chunking
- Preserve page numbers in metadata

### Embedding Generation
- Batch embeddings (batch size 32)
- Use Ollama `nomic-embed-text` via `ollama.embeddings()`
- Handle rate limits/errors with retry

### FAISS Index Management
- Save index after each source (checkpoint)
- Load existing index if resuming
- Persist to `data/vectorstore/index.faiss`

### SQLite Logging
- Log each ingestion run in `rag_ingestion_log`
- Track: documents processed, chunks created, errors

## ERROR HANDLING
- Skip failed PDFs, log error, continue
- Retry failed embeddings (max 3 retries)
- Validate chunks before insertion
- Skip empty/invalid chunks

## VERIFICATION
After ingestion:
1. Run `npm run rag:ingest`
2. Check `npm run test:rag` passes
3. Test `/api/rag/status` shows correct counts
4. Test `/api/rag/search` returns relevant results

## DELIVERABLES
1. Ingestion scripts in `server/scripts/rag/`
2. Updated `package.json` with npm scripts
3. Ingestion logs in `rag_ingestion_log` table
4. Populated FAISS index + SQLite `rag_chunks`
5. Documentation of ingestion process

## NEXT STEPS AFTER PHASE 2
Phase 3: RAG Query Engine enhancements (re-ranking, hybrid search)
Phase 3: Question Generator improvements

---

**EXECUTE PHASE 2 NOW**: Implement all ingestion scripts and run full ingestion.
EOF
cat /home/rishi/Desktop/TechnoEdu/technoedu/RAG_PHASE2_PROMPT.md