import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { initDatabase } from '../../server/db.mjs';
import { VectorStore, retrieveContext } from '../../server/rag/index.mjs';
import { CANONICAL_COURSES } from '../../server/scripts/rag/shared.mjs';
import { buildStudyMaterialDocuments } from '../../server/scripts/rag/ingest-study-materials.mjs';
import { buildExamDocuments } from '../../server/scripts/rag/ingest-exams.mjs';
import { buildRoadmapDocuments, ingestRoadmaps } from '../../server/scripts/rag/ingest-roadmaps.mjs';
import {
  buildPdfDirectoryDocuments,
  loadPdfMetadataIndex,
} from '../../server/scripts/rag/ingest-pdf-directory.mjs';
import {
  discoverLocalPdfFiles,
  ingestPdfs,
  resolvePdfMetadata,
} from '../../server/scripts/rag/ingest-pdfs.mjs';
import { runFullIngest } from '../../server/scripts/rag/full-ingest.mjs';

function createTempContext() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'technoedu-rag-p2-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const vectorPath = path.join(tmpDir, 'vectorstore');
  const db = new DatabaseSync(dbPath);
  initDatabase(db);
  return { tmpDir, dbPath, vectorPath, db };
}

test('1. Source document builders extract structured data with valid canonical metadata', () => {
  const studyDocs = buildStudyMaterialDocuments();
  assert.ok(studyDocs.length >= 43, `Expected >=43 study material docs, got ${studyDocs.length}`);
  for (const d of studyDocs) {
    assert.equal(d.source, 'study_material');
    assert.ok(CANONICAL_COURSES.includes(d.courseId), `Invalid courseId: ${d.courseId}`);
    assert.ok(['easy', 'medium', 'hard'].includes(d.difficulty), `Invalid difficulty: ${d.difficulty}`);
    assert.ok(d.content.length > 50);
  }

  const examDocs = buildExamDocuments();
  assert.ok(examDocs.length >= 160, `Expected >=160 exam docs, got ${examDocs.length}`);
  for (const d of examDocs) {
    assert.equal(d.source, 'exam_syllabus');
    assert.ok(CANONICAL_COURSES.includes(d.courseId), `Invalid courseId: ${d.courseId}`);
  }

  const roadmapDocs = buildRoadmapDocuments();
  assert.ok(roadmapDocs.length >= 40, `Expected >=40 roadmap docs, got ${roadmapDocs.length}`);
  for (const d of roadmapDocs) {
    assert.equal(d.source, 'roadmap');
    assert.ok(CANONICAL_COURSES.includes(d.courseId), `Invalid courseId: ${d.courseId}`);
  }

  const pdfDirDocs = buildPdfDirectoryDocuments();
  assert.ok(pdfDirDocs.length >= 25, `Expected >=25 pdf directory docs, got ${pdfDirDocs.length}`);
});

test('2. PDF metadata index enriches all 180 local PDFs cleanly', () => {
  const metaIndex = loadPdfMetadataIndex();
  const pdfFiles = discoverLocalPdfFiles();
  assert.equal(pdfFiles.length, 180, `Expected 180 local PDFs, found ${pdfFiles.length}`);

  const sampleNcert = pdfFiles.find((f) => f.endsWith('keps201.pdf'));
  assert.ok(sampleNcert, 'Expected keps201.pdf in public/materials');
  const ncertMeta = resolvePdfMetadata(sampleNcert, metaIndex);
  assert.equal(ncertMeta.courseId, 'upsc-cse');
  assert.equal(ncertMeta.subjectId, 'polity');
  assert.ok(ncertMeta.chapter.includes('Constitution'));

  const sampleUpsc = pdfFiles.find((f) => f.endsWith('2023_GS_1.pdf'));
  assert.ok(sampleUpsc, 'Expected 2023_GS_1.pdf in public/materials');
  const upscMeta = resolvePdfMetadata(sampleUpsc, metaIndex);
  assert.equal(upscMeta.courseId, 'upsc-cse');
  assert.equal(upscMeta.difficulty, 'hard');
});

test('3. End-to-end ingestion, --resume idempotency, PDF error handling & retrieval on temp store', async () => {
  const { tmpDir, vectorPath, db } = createTempContext();
  try {
    const store = new VectorStore({ db, vectorStorePath: vectorPath });

    // Run full ingest with --limit 2 on roadmaps only first
    const r1 = await runFullIngest({
      db,
      vectorStore: store,
      source: 'roadmap',
      limit: 2,
      clear: true,
    });
    assert.equal(r1.perSourceResults.length, 1);
    const firstVectors = r1.stats.totalVectors;
    assert.ok(firstVectors >= 2, 'Expected roadmap vectors to be indexed');

    // Re-run with --resume: must skip existing chunks and keep vector count identical
    const r2 = await ingestRoadmaps({
      db,
      vectorStore: store,
      limit: 2,
      resume: true,
    });
    assert.equal(r2.chunksCreated, 0);
    assert.ok(r2.chunksSkipped >= firstVectors);
    assert.equal(store.getTotalVectors(), firstVectors);

    // Ingest 1 real NCERT PDF + 1 nonexistent PDF to verify graceful error handling
    const samplePdf = path.resolve(process.cwd(), 'public/materials/ncert/keps2/keps201.pdf');
    const missingPdf = path.join(tmpDir, 'corrupt-missing.pdf');
    const pdfRes = await ingestPdfs({
      db,
      vectorStore: store,
      files: [missingPdf, samplePdf],
      resume: false,
    });
    assert.equal(pdfRes.documentsProcessed, 1);
    assert.equal(pdfRes.errors, 1);
    assert.ok(pdfRes.chunksCreated >= 5, 'Expected multiple page chunks from keps201.pdf');

    // Verify retrieval works on ingested PDF pages and preserves Page metadata
    const retrieved = await retrieveContext({
      query: 'Why do we need a constitution and how was the Indian Constitution made',
      courseId: 'upsc-cse',
      source: 'pdf',
      topK: 3,
      vectorStore: store,
    });
    assert.ok(retrieved.chunks.length >= 1);
    assert.ok(retrieved.chunks[0].chapter.includes('Page '), 'Expected page number in chapter metadata');

    // Verify rag_ingestion_log entries recorded
    const logs = db.prepare('SELECT * FROM rag_ingestion_log ORDER BY id ASC').all();
    assert.ok(logs.length >= 2);
    assert.ok(logs.every((l) => l.status === 'completed'));
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
