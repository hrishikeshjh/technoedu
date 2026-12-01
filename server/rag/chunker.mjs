import crypto from 'node:crypto';
import { getRagConfig } from './config.mjs';

const DEFAULT_SEPARATORS = ['\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' ', ''];

/**
 * Normalizes raw text whitespace before splitting.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Merges small splits into chunks up to chunkSize with chunkOverlap character overlap.
 * @param {string[]} splits
 * @param {number} chunkSize
 * @param {number} chunkOverlap
 * @param {string} separator
 * @returns {string[]}
 */
function mergeSplits(splits, chunkSize, chunkOverlap, separator) {
  const docs = [];
  let currentParts = [];
  let currentLen = 0;
  const sepLen = separator.length;

  for (const part of splits) {
    const partLen = part.length;
    const addedLen = currentParts.length > 0 ? partLen + sepLen : partLen;

    if (currentLen + addedLen > chunkSize && currentParts.length > 0) {
      const doc = currentParts.join(separator).trim();
      if (doc) docs.push(doc);

      // Retain trailing parts up to chunkOverlap characters
      while (
        currentParts.length > 0 &&
        (currentLen > chunkOverlap || (currentLen + addedLen > chunkSize && currentLen > 0))
      ) {
        const removed = currentParts.shift();
        currentLen -= removed.length + (currentParts.length > 0 ? sepLen : 0);
      }
    }

    currentParts.push(part);
    currentLen += currentParts.length > 1 ? partLen + sepLen : partLen;
  }

  const remaining = currentParts.join(separator).trim();
  if (remaining) docs.push(remaining);

  return docs;
}

/**
 * Recursively splits text using a hierarchy of separators.
 * @param {string} text
 * @param {number} chunkSize
 * @param {number} chunkOverlap
 * @param {string[]} separators
 * @returns {string[]}
 */
function recursiveSplit(text, chunkSize, chunkOverlap, separators) {
  if (text.length <= chunkSize) {
    return text.trim() ? [text.trim()] : [];
  }

  let chosenSeparator = '';
  let nextSeparators = [];

  for (let i = 0; i < separators.length; i++) {
    const sep = separators[i];
    if (sep === '' || text.includes(sep)) {
      chosenSeparator = sep;
      nextSeparators = separators.slice(i + 1);
      break;
    }
  }

  // Base character split when no separator matches
  if (chosenSeparator === '') {
    const step = Math.max(1, chunkSize - chunkOverlap);
    const slices = [];
    for (let start = 0; start < text.length; start += step) {
      const slice = text.slice(start, start + chunkSize).trim();
      if (slice) slices.push(slice);
      if (start + chunkSize >= text.length) break;
    }
    return slices;
  }

  const rawParts = text.split(chosenSeparator).filter((p) => p.length > 0);
  const goodSplits = [];
  const finalChunks = [];

  for (const part of rawParts) {
    if (part.length < chunkSize) {
      goodSplits.push(part);
    } else {
      if (goodSplits.length > 0) {
        finalChunks.push(...mergeSplits(goodSplits, chunkSize, chunkOverlap, chosenSeparator));
        goodSplits.length = 0;
      }
      if (nextSeparators.length === 0) {
        finalChunks.push(...recursiveSplit(part, chunkSize, chunkOverlap, ['']));
      } else {
        finalChunks.push(...recursiveSplit(part, chunkSize, chunkOverlap, nextSeparators));
      }
    }
  }

  if (goodSplits.length > 0) {
    finalChunks.push(...mergeSplits(goodSplits, chunkSize, chunkOverlap, chosenSeparator));
  }

  return finalChunks;
}

/**
 * Splits text into overlapping chunks using recursive character splitting.
 * @param {string} text
 * @param {{ chunkSize?: number, chunkOverlap?: number, separators?: string[] }} [options]
 * @returns {string[]}
 */
export function splitText(text, options = {}) {
  const defaults = getRagConfig();
  const chunkSize = Math.max(50, options.chunkSize ?? defaults.chunkSize);
  const chunkOverlap = Math.min(
    Math.max(0, options.chunkOverlap ?? defaults.chunkOverlap),
    chunkSize - 1
  );
  const separators = options.separators ?? DEFAULT_SEPARATORS;

  const clean = normalizeText(text);
  if (!clean) return [];

  return recursiveSplit(clean, chunkSize, chunkOverlap, separators);
}

/**
 * Splits a document into metadata-enriched chunk objects ready for embedding.
 * @param {import('./types.mjs').RagDocumentInput} doc
 * @param {{ chunkSize?: number, chunkOverlap?: number }} [options]
 * @returns {Array<Omit<import('./types.mjs').RagChunkRecord, 'embeddingId' | 'createdAt'>>}
 */
export function chunkDocument(doc, options = {}) {
  if (!doc || !doc.content) return [];
  if (!doc.courseId) {
    throw new Error('chunkDocument requires a valid courseId');
  }

  const baseId =
    doc.id ||
    `doc_${crypto.createHash('sha1').update(`${doc.courseId}:${doc.source || 'study_material'}:${doc.content.slice(0, 200)}`).digest('hex').slice(0, 12)}`;

  const pieces = splitText(doc.content, options);
  const tags = Array.isArray(doc.tags) ? doc.tags : [];

  return pieces.map((content, index) => ({
    id: `${baseId}_chunk_${index}`,
    content,
    source: doc.source || 'study_material',
    courseId: doc.courseId,
    subjectId: doc.subjectId ?? null,
    topicId: doc.topicId ?? null,
    chapter: doc.chapter ?? null,
    difficulty: doc.difficulty ?? null,
    tags,
    url: doc.url ?? null,
  }));
}
