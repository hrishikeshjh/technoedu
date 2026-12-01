import fs from 'node:fs';
import path from 'node:path';
import { PDFParse } from 'pdf-parse';
import { getDb } from '../db.mjs';
import { chunkDocument } from './chunker.mjs';
import { embedBatch } from './embeddings.mjs';
import { getVectorStore } from './vectorstore.mjs';

/**
 * Reads a file into a Buffer via streaming so large PDFs don't block in a single sync read.
 * @param {string} filePath
 * @returns {Promise<Buffer>}
 */
export function readFileStreamBuffer(filePath) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

/**
 * Extracts plain text and per-page entries from a local PDF file path or Buffer using pdf-parse v2.
 * @param {string | Buffer | Uint8Array} input
 * @returns {Promise<{ text: string, numPages: number, pages: Array<{ num: number, text: string }> }>}
 */
export async function extractTextFromPdf(input) {
  const buffer = typeof input === 'string' ? await readFileStreamBuffer(input) : input;
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return {
      text: result?.text || '',
      numPages: result?.total || result?.pages?.length || 0,
      pages: Array.isArray(result?.pages) ? result.pages : [],
    };
  } finally {
    await parser.destroy();
  }
}

/**
 * Ingests an array of structured documents into the RAG vector store and logs execution.
 * @param {import('./types.mjs').RagDocumentInput[]} documents
 * @param {{
 *   source?: string,
 *   chunkSize?: number,
 *   chunkOverlap?: number,
 *   resetCourse?: boolean,
 *   vectorStore?: import('./vectorstore.mjs').VectorStore,
 *   db?: import('node:sqlite').DatabaseSync,
 * }} [options]
 * @returns {Promise<{ logId: number, documentsProcessed: number, chunksCreated: number, totalVectors: number, backend: string }>}
 */
export async function ingestDocuments(documents, options = {}) {
  const db = options.db || getDb();
  const vectorStore = options.vectorStore || getVectorStore();
  const logSource = options.source || documents[0]?.source || 'study_material';
  const startedAt = new Date().toISOString();

  const logInsert = db
    .prepare(
      `INSERT INTO rag_ingestion_log (source, documents_processed, chunks_created, status, started_at)
       VALUES (?, 0, 0, 'started', ?)`
    )
    .run(logSource, startedAt);
  const logId = Number(logInsert.lastInsertRowid);

  try {
    if (!Array.isArray(documents) || documents.length === 0) {
      throw new Error('ingestDocuments requires at least one document');
    }

    if (options.resetCourse && documents[0]?.courseId) {
      await vectorStore.deleteByFilter({ courseId: documents[0].courseId });
    }

    const allChunks = [];
    for (const doc of documents) {
      const chunks = chunkDocument(doc, {
        chunkSize: options.chunkSize,
        chunkOverlap: options.chunkOverlap,
      });
      allChunks.push(...chunks);
    }

    if (allChunks.length === 0) {
      throw new Error('No non-empty text chunks produced from input documents');
    }

    const embeddings = await embedBatch(allChunks.map((c) => c.content));
    const items = allChunks.map((chunk, i) => ({
      chunk,
      embedding: embeddings[i],
    }));

    const storeResult = await vectorStore.addVectors(items);
    const completedAt = new Date().toISOString();

    db.prepare(
      `UPDATE rag_ingestion_log
       SET documents_processed = ?, chunks_created = ?, status = 'completed', completed_at = ?
       WHERE id = ?`
    ).run(documents.length, allChunks.length, completedAt, logId);

    return {
      logId,
      documentsProcessed: documents.length,
      chunksCreated: allChunks.length,
      totalVectors: storeResult.totalVectors,
      backend: storeResult.backend,
    };
  } catch (err) {
    db.prepare(
      `UPDATE rag_ingestion_log
       SET status = 'failed', error_message = ?, completed_at = ?
       WHERE id = ?`
    ).run(err?.message || 'Ingestion failed', new Date().toISOString(), logId);
    throw err;
  }
}

/**
 * Convenience helper to extract text from a local PDF file and ingest it.
 * @param {string} filePath
 * @param {{
 *   courseId: string,
 *   subjectId?: string | null,
 *   topicId?: string | null,
 *   chapter?: string | null,
 *   difficulty?: string | null,
 *   tags?: string[],
 *   url?: string | null,
 *   vectorStore?: import('./vectorstore.mjs').VectorStore,
 *   db?: import('node:sqlite').DatabaseSync,
 * }} metadata
 */
export async function ingestPdfFile(filePath, metadata) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`PDF file not found: ${filePath}`);
  }
  const { text, numPages } = await extractTextFromPdf(filePath);
  if (!text.trim()) {
    throw new Error(`No extractable text found in PDF: ${filePath}`);
  }

  const filename = path.basename(filePath, path.extname(filePath));
  const result = await ingestDocuments(
    [
      {
        id: `pdf_${filename}`,
        content: text,
        source: 'pdf',
        courseId: metadata.courseId,
        subjectId: metadata.subjectId ?? null,
        topicId: metadata.topicId ?? null,
        chapter: metadata.chapter ?? filename,
        difficulty: metadata.difficulty ?? null,
        tags: metadata.tags ?? [],
        url: metadata.url ?? null,
      },
    ],
    {
      source: 'pdf',
      vectorStore: metadata.vectorStore,
      db: metadata.db,
    }
  );

  return { ...result, numPages };
}
