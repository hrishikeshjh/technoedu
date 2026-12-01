# TechnoEdu RAG Phase 2 — Document Ingestion Pipeline

## Overview
Phase 2 populates the local TechnoEdu RAG vector store (`data/vectorstore/index.faiss` + SQLite `rag_chunks` and `rag_ingestion_log` in `data/technoedu.db`) from all local structured datasets and 180 downloaded PDF textbooks/question papers.

## Modular Ingestion Scripts (`server/scripts/rag/`)
- [`shared.mjs`](../server/scripts/rag/shared.mjs): TypeScript transpile loader (`typescript` + `node:vm`), canonical course/subject/difficulty normalizers, chunk validation, retryable Ollama embedding batches (size 32, max 3 retries), `--resume` deduplication, and `rag_ingestion_log` tracking.
- [`ingest-study-materials.mjs`](../server/scripts/rag/ingest-study-materials.mjs): Parses `src/data/studyMaterialData.ts` into overview + topic-level chunks (`source = 'study_material'`).
- [`ingest-exams.mjs`](../server/scripts/rag/ingest-exams.mjs): Parses `src/data/examsData.ts` and `src/data/completeExamDirectory.ts` (`source = 'exam_syllabus'`).
- [`ingest-roadmaps.mjs`](../server/scripts/rag/ingest-roadmaps.mjs): Parses `src/data/roadmapData.ts` including level notes, high-yield strategies, video takeaways, and practice quiz explanations (`source = 'roadmap'`).
- [`ingest-pdf-directory.mjs`](../server/scripts/rag/ingest-pdf-directory.mjs): Parses `src/data/subjectPdfDirectory.json` into textbook/chapter catalog metadata (`source = 'study_material'`) and exports `loadPdfMetadataIndex()` to enrich PDF ingestion.
- [`ingest-pdfs.mjs`](../server/scripts/rag/ingest-pdfs.mjs): Streams and extracts text per page from all 180 PDFs in `public/materials/ncert/` and `public/materials/upsc/` via `pdf-parse` v2 (`PDFParse`), preserves page numbers in `chapter` and `tags`, skips image-scanned PDFs cleanly, and checkpoints FAISS periodically (`source = 'pdf'`).
- [`full-ingest.mjs`](../server/scripts/rag/full-ingest.mjs): Master CLI orchestrator supporting `--clear`, `--resume`, `--source`, `--batch-size`, `--limit`, and `--dry-run`.

## Chunking & Metadata Schema
- **Chunking**: Recursive character splitter (`server/rag/chunker.mjs`), `1000` characters per chunk, `200` character overlap.
- **Embeddings**: `nomic-embed-text` (768 dimensions, L2-normalized) via Ollama in batches of `32`.
- **Vector Store**: FAISS `IndexFlatIP` persisted at `data/vectorstore/index.faiss` with SQLite metadata & Float32Array backup in `rag_chunks`.
- **Canonical Courses**: `ugc-net`, `neet-ug`, `jee-main`, `gate`, `upsc-cse`, `cuet`, `comp-sci`, `general`.

## CLI Commands
```bash
# Full ingestion across all sources (clean reset)
npm run rag:ingest -- --clear

# Resume an interrupted ingestion run without re-embedding existing chunks
npm run rag:ingest -- --resume

# Ingest individual sources
npm run rag:ingest:materials
npm run rag:ingest:exams
npm run rag:ingest:roadmaps
npm run rag:ingest:directory
npm run rag:ingest:pdfs

# Dry run (parse and chunk without calling Ollama or writing DB)
npm run rag:ingest -- --dry-run

# Verify RAG Phase 1 & Phase 2 tests
npm run test:rag
```
