import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db.mjs';
import { chunkDocument, getRagConfig, getVectorStore } from '../../rag/index.mjs';
import { extractTextFromPdf } from '../../rag/ingest.mjs';
import { loadPdfMetadataIndex } from './ingest-pdf-directory.mjs';
import {
  ROOT_DIR,
  embedBatchWithRetry,
  getExistingChunkIdSet,
  isMainModule,
  isValidChunk,
  logProgress,
  normalizeCourseId,
  normalizeSubjectId,
  parseCliArgs,
  slugify,
} from './shared.mjs';

const MATERIALS_DIR = path.resolve(ROOT_DIR, 'public/materials');

/**
 * Recursively discovers all .pdf files under public/materials/ (sorted deterministically).
 */
export function discoverLocalPdfFiles(baseDir = MATERIALS_DIR) {
  const results = [];
  if (!fs.existsSync(baseDir)) return results;

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.pdf')) {
        results.push(fullPath);
      }
    }
  }

  walk(baseDir);
  return results;
}

/**
 * Resolves enriched metadata for a local PDF using subjectPdfDirectory.json with folder fallback.
 */
export function resolvePdfMetadata(filePath, pdfMetaIndex) {
  const relFromRoot = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');
  const relWithoutPublic = relFromRoot.replace(/^public\//, '');
  const code = path.basename(filePath, path.extname(filePath));

  const enriched =
    pdfMetaIndex.get(relFromRoot) ||
    pdfMetaIndex.get(relWithoutPublic) ||
    pdfMetaIndex.get(`/${relWithoutPublic}`) ||
    pdfMetaIndex.get(code);

  if (enriched) {
    return enriched;
  }

  // Fallback derived from folder structure (public/materials/upsc/... or public/materials/ncert/<book>/...)
  const parts = relWithoutPublic.split('/');
  const folderGroup = parts[1] || 'general';
  const subFolder = parts[2] || code;

  if (folderGroup === 'upsc') {
    return {
      courseId: 'upsc-cse',
      subjectId: normalizeSubjectId(code, 'general-studies'),
      topicId: slugify(`upsc-${subFolder}-${code}`),
      chapter: `UPSC ${subFolder} - ${code}`,
      textbookTitle: 'UPSC Official PYQ',
      className: null,
      difficulty: 'hard',
      tags: ['pdf', 'upsc-cse', 'pyq', slugify(subFolder)],
      url: `/${relWithoutPublic}`,
    };
  }

  return {
    courseId: normalizeCourseId(subFolder, 'general'),
    subjectId: normalizeSubjectId(subFolder, 'general'),
    topicId: slugify(code),
    chapter: `${subFolder} - ${code}`,
    textbookTitle: subFolder,
    className: null,
    difficulty: 'medium',
    tags: ['pdf', slugify(folderGroup), slugify(subFolder)],
    url: `/${relWithoutPublic}`,
  };
}

/**
 * Extracts text per page from all local PDFs, chunks them with page metadata,
 * embeds in batches with retry, and persists checkpoints to FAISS + SQLite.
 */
export async function ingestPdfs(options = {}) {
  const startedAtMs = Date.now();
  const startedAt = new Date().toISOString();
  const db = options.db || getDb();
  const vectorStore = options.vectorStore || getVectorStore();
  const config = getRagConfig();
  const batchSize = options.batchSize ?? 32;
  const checkpointEvery = options.checkpointEvery ?? 8;
  const resume = Boolean(options.resume);
  const dryRun = Boolean(options.dryRun);

  const pdfMetaIndex = loadPdfMetadataIndex();
  let pdfFiles = Array.isArray(options.files) ? options.files : discoverLocalPdfFiles();
  if (options.limit) {
    pdfFiles = pdfFiles.slice(0, options.limit);
  }

  logProgress('pdfs', `Discovered ${pdfFiles.length} local PDF files to process`);

  if (pdfFiles.length === 0) {
    return {
      logId: null,
      source: 'pdf',
      documentsProcessed: 0,
      chunksCreated: 0,
      chunksSkipped: 0,
      scannedSkipped: 0,
      errors: 0,
      totalVectors: vectorStore.getTotalVectors(),
      elapsedMs: Date.now() - startedAtMs,
    };
  }

  let logId = null;
  if (!dryRun) {
    await vectorStore.init();
    const logInsert = db
      .prepare(
        `INSERT INTO rag_ingestion_log (source, documents_processed, chunks_created, status, started_at)
         VALUES ('pdf', 0, 0, 'started', ?)`
      )
      .run(startedAt);
    logId = Number(logInsert.lastInsertRowid);
  }

  const pendingChunks = [];
  let documentsProcessed = 0;
  let chunksCreated = 0;
  let chunksSkipped = 0;
  let scannedSkipped = 0;
  let batchErrors = 0;
  const pdfErrors = [];
  let batchesSincePersist = 0;

  async function flushPendingChunks(forceAll = false) {
    while (pendingChunks.length >= batchSize || (forceAll && pendingChunks.length > 0)) {
      const slice = pendingChunks.splice(0, batchSize);
      let toProcess = slice;

      if (resume) {
        const existing = getExistingChunkIdSet(
          db,
          slice.map((c) => c.id)
        );
        if (existing.size > 0) {
          toProcess = slice.filter((c) => !existing.has(c.id));
          chunksSkipped += slice.length - toProcess.length;
        }
      }

      if (toProcess.length === 0) continue;

      if (dryRun) {
        chunksCreated += toProcess.length;
        continue;
      }

      try {
        const embeddings = await embedBatchWithRetry(
          toProcess.map((c) => c.content),
          { maxRetries: 3, concurrency: 4 }
        );
        const items = toProcess.map((chunk, i) => ({
          chunk,
          embedding: embeddings[i],
        }));

        batchesSincePersist++;
        const shouldPersist = forceAll && pendingChunks.length === 0
          ? true
          : batchesSincePersist >= checkpointEvery;

        await vectorStore.addVectors(items, { persist: shouldPersist });
        if (shouldPersist) batchesSincePersist = 0;
        chunksCreated += toProcess.length;
      } catch (err) {
        batchErrors++;
        logProgress('pdfs', `Embedding batch failed after retries: ${err.message}`);
      }
    }
  }

  try {
    for (let i = 0; i < pdfFiles.length; i++) {
      const filePath = pdfFiles[i];
      const relPath = path.relative(MATERIALS_DIR, filePath).replace(/\\/g, '/');
      const fileSlug = slugify(relPath.replace(/\.pdf$/i, ''), 64);
      const meta = resolvePdfMetadata(filePath, pdfMetaIndex);

      let extracted;
      try {
        extracted = await extractTextFromPdf(filePath);
      } catch (err) {
        pdfErrors.push({ file: relPath, error: err?.message || 'PDF parse failed' });
        logProgress('pdfs', `[${i + 1}/${pdfFiles.length}] ERROR parsing ${relPath}: ${err?.message}`);
        continue;
      }

      const pages =
        Array.isArray(extracted.pages) && extracted.pages.length > 0
          ? extracted.pages
          : extracted.text
            ? [{ num: 1, text: extracted.text }]
            : [];

      let pdfValidChunks = 0;
      for (const page of pages) {
        const pageNum = page.num || 1;
        const pageText = typeof page.text === 'string' ? page.text.trim() : '';
        if (pageText.length < 20) continue;

        const pageDoc = {
          id: `pdf_${fileSlug}_p${pageNum}`,
          content: pageText,
          source: 'pdf',
          courseId: meta.courseId,
          subjectId: meta.subjectId,
          topicId: meta.topicId,
          chapter: `${meta.chapter} (Page ${pageNum})`,
          difficulty: meta.difficulty,
          tags: Array.from(new Set([...(meta.tags || []), `page:${pageNum}`])),
          url: meta.url,
        };

        const chunks = chunkDocument(pageDoc, {
          chunkSize: config.chunkSize,
          chunkOverlap: config.chunkOverlap,
        });

        for (const chunk of chunks) {
          if (isValidChunk(chunk, 20)) {
            pendingChunks.push(chunk);
            pdfValidChunks++;
          }
        }
      }

      if (pdfValidChunks === 0) {
        scannedSkipped++;
        logProgress(
          'pdfs',
          `[${i + 1}/${pdfFiles.length}] SKIP ${relPath} (no extractable text across ${extracted.numPages} pages — likely scanned PDF)`
        );
        continue;
      }

      documentsProcessed++;
      await flushPendingChunks(false);

      if ((i + 1) % 10 === 0 || i === pdfFiles.length - 1) {
        if (!dryRun) {
          await vectorStore.persist();
          batchesSincePersist = 0;
          db.prepare(
            `UPDATE rag_ingestion_log SET documents_processed = ?, chunks_created = ? WHERE id = ?`
          ).run(documentsProcessed, chunksCreated, logId);
        }
        logProgress(
          'pdfs',
          `Progress [${i + 1}/${pdfFiles.length}] | docs=${documentsProcessed}, chunks=${chunksCreated}, skipped=${chunksSkipped}, scanned=${scannedSkipped}, errors=${pdfErrors.length + batchErrors}`
        );
      }
    }

    await flushPendingChunks(true);
    if (!dryRun) {
      await vectorStore.persist();
    }

    const totalErrors = pdfErrors.length + batchErrors;
    if (!dryRun && logId !== null) {
      const errSummary =
        totalErrors > 0
          ? `PDF errors (${pdfErrors.length}): ${pdfErrors.slice(0, 5).map((e) => e.file).join(', ')}; batchErrors=${batchErrors}`
          : null;
      db.prepare(
        `UPDATE rag_ingestion_log
         SET documents_processed = ?, chunks_created = ?, status = 'completed', error_message = ?, completed_at = ?
         WHERE id = ?`
      ).run(documentsProcessed, chunksCreated, errSummary, new Date().toISOString(), logId);
    }

    const result = {
      logId,
      source: 'pdf',
      documentsProcessed,
      chunksCreated,
      chunksSkipped,
      scannedSkipped,
      errors: totalErrors,
      pdfErrors,
      totalVectors: vectorStore.getTotalVectors(),
      elapsedMs: Date.now() - startedAtMs,
      ...(dryRun ? { dryRun: true } : {}),
    };

    logProgress(
      'pdfs',
      `Completed in ${Math.round(result.elapsedMs / 1000)}s: docs=${documentsProcessed}, chunks=${chunksCreated}, skipped=${chunksSkipped}, scanned=${scannedSkipped}, errors=${totalErrors}, totalVectors=${result.totalVectors}`
    );

    return result;
  } catch (err) {
    if (!dryRun && logId !== null) {
      db.prepare(
        `UPDATE rag_ingestion_log
         SET documents_processed = ?, chunks_created = ?, status = 'failed', error_message = ?, completed_at = ?
         WHERE id = ?`
      ).run(documentsProcessed, chunksCreated, err?.message || 'PDF ingestion failed', new Date().toISOString(), logId);
    }
    throw err;
  }
}

if (isMainModule(import.meta.url)) {
  const args = parseCliArgs();
  if (args.clear) {
    const store = getVectorStore();
    await store.reset();
    logProgress('pdfs', 'Cleared existing vector store (--clear).');
  }
  await ingestPdfs(args);
}
