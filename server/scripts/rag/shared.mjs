import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { getDb } from '../../db.mjs';
import { chunkDocument, getRagConfig, getVectorStore } from '../../rag/index.mjs';
import { embedBatch } from '../../rag/embeddings.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

export const CANONICAL_COURSES = [
  'ugc-net',
  'neet-ug',
  'jee-main',
  'gate',
  'upsc-cse',
  'cuet',
  'comp-sci',
  'general',
];

/**
 * Timestamped console logger for RAG ingestion scripts.
 */
export function logProgress(scope, message) {
  const tsStr = new Date().toISOString();
  console.log(`[${tsStr}] [RAG:${scope}] ${message}`);
}

/**
 * Checks whether the current ES module is being executed directly from Node CLI.
 */
export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
}

/**
 * Parses common CLI flags across all ingestion scripts.
 */
export function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = {
    clear: false,
    resume: false,
    dryRun: false,
    source: null,
    limit: null,
    batchSize: 32,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--clear' || arg === '-c') opts.clear = true;
    else if (arg === '--resume' || arg === '-r') opts.resume = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--source' && argv[i + 1]) opts.source = argv[++i];
    else if (arg.startsWith('--source=')) opts.source = arg.split('=')[1];
    else if (arg === '--limit' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    } else if (arg.startsWith('--limit=')) {
      const n = Number.parseInt(arg.split('=')[1], 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    } else if (arg === '--batch-size' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) opts.batchSize = Math.min(128, n);
    } else if (arg.startsWith('--batch-size=')) {
      const n = Number.parseInt(arg.split('=')[1], 10);
      if (Number.isFinite(n) && n > 0) opts.batchSize = Math.min(128, n);
    }
  }

  return opts;
}

/**
 * Transpiles and evaluates a TypeScript data module from src/data/ into plain JS exports.
 */
export function loadTsModule(relativePath) {
  const fullPath = path.isAbsolute(relativePath)
    ? relativePath
    : path.resolve(ROOT_DIR, relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const script = new vm.Script(
    `(function(exports, module) {\n${transpiled.outputText}\n})`,
    { filename: fullPath }
  );
  const fn = script.runInThisContext();
  fn(mod.exports, mod);
  return mod.exports;
}

/**
 * Converts arbitrary text into a clean lowercase slug suitable for IDs.
 */
export function slugify(text, maxLen = 48) {
  return String(text || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen) || 'item';
}

/**
 * Maps an exam name, course label, or category to one of the 8 canonical TechnoEdu course IDs.
 * Picks the earliest-mentioned canonical course in rawText so primary target exams win.
 */
export function normalizeCourseId(rawText, fallback = 'general') {
  const text = String(rawText || '').toLowerCase();
  if (!text.trim()) return fallback;

  if (CANONICAL_COURSES.includes(text.trim())) {
    return text.trim();
  }

  const candidates = [
    ['ugc-net', /(ugc[\s-]*net|\bjrf\b|e-pg pathshala|\bepgp\b|teaching|\bctet\b|wb[\s-]*tet|wb[\s-]*set|wbssc|\bslet\b)/],
    ['neet-ug', /(\bneet\b|medical|biology|anatomy|physiology|jenpas|nursing|pharmacy|\baiims\b|\bmcat\b|paramedical)/],
    ['jee-main', /(\bjee\b|wbjee|bitsat|viteee|calculus|precalculus)/],
    ['gate', /(\bgate\b|\bese\b|ssc[\s-]*je|civil engineering|electrical engineering|mechanical engineering|engineering mathematics)/],
    ['upsc-cse', /(\bupsc\b|\bcse\b|civil services|\bwbcs\b|state psc|\bpsc\b|polity|constitution|indian history|indian economic)/],
    ['cuet', /(\bcuet\b)/],
    ['comp-sci', /(comp[\s-]*sci|computer science|artificial intelligence|machine learning|data science|algorithms|\bai\b)/],
  ];

  let bestCourse = fallback;
  let bestIndex = Infinity;
  for (const [courseId, regex] of candidates) {
    const match = regex.exec(text);
    if (match && match.index < bestIndex) {
      bestIndex = match.index;
      bestCourse = courseId;
    }
  }

  return bestCourse;
}

/**
 * Collects all matching canonical course IDs and readable tags from text/arrays.
 */
export function extractCourseTags(inputs) {
  const combined = (Array.isArray(inputs) ? inputs : [inputs])
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const tags = new Set();
  const patterns = [
    ['ugc-net', /(ugc[\s-]*net|\bjrf\b)/],
    ['neet-ug', /(\bneet\b|medical|biology|anatomy|jenpas)/],
    ['jee-main', /(\bjee\b|wbjee|bitsat)/],
    ['gate', /(\bgate\b|\bese\b|ssc[\s-]*je)/],
    ['upsc-cse', /(\bupsc\b|\bcse\b|civil services|\bias\b|\bips\b)/],
    ['cuet', /(\bcuet\b)/],
    ['comp-sci', /(computer science|comp[\s-]*sci|algorithms|\bai\b)/],
    ['wbcs', /(\bwbcs\b|wbpsc)/],
    ['gre', /\bgre\b/],
    ['gmat', /\bgmat\b/],
    ['sat', /\bsat\b/],
    ['ielts', /\bielts\b/],
    ['toefl', /\btoefl\b/],
    ['clat', /\bclat\b/],
    ['cat', /\bcat\b/],
    ['banking', /(banking|\brbi\b|\bibps\b|\bsbi\b)/],
    ['ssc', /\bssc\b/],
  ];

  for (const [tag, regex] of patterns) {
    if (regex.test(combined)) tags.add(tag);
  }
  return Array.from(tags);
}

/**
 * Maps subject/topic text to a normalized lowercase subject_id slug.
 */
export function normalizeSubjectId(rawText, fallback = 'general') {
  const text = String(rawText || '').toLowerCase();
  if (!text.trim()) return fallback;

  const rules = [
    ['polity', /(polity|political science|constitution|governance|civic|bare act|parliament|judiciary|federalism)/],
    ['history', /(history|ancient|medieval|modern india|freedom struggle|world history)/],
    ['geography', /(geography|physical environment|human geography|climate|monsoon|biodiversity)/],
    ['economics', /(econom|macroeconomics|microeconomics|budget|monetary|rbi|banking|fiscal|accounting|finance|commerce)/],
    ['physics', /(physics|mechanics|optics|electrodynamics|thermodynamics|waves|acoustics|quantum)/],
    ['chemistry', /(chemistry|organic|inorganic|physical chemistry|thermochemistry|electrochemistry)/],
    ['biology', /(biology|botany|zoology|anatomy|physiology|genetics|cell|ecology|biotech)/],
    ['mathematics', /(math|algebra|calculus|geometry|trigonometry|probability|statistics|quantitative|numeracy|data interpretation)/],
    ['computer-science', /(computer|ict|algorithm|data structure|operating system|dbms|networking|software|ai|machine learning)/],
    ['teaching-aptitude', /(teaching|pedagogy|learner|evaluation|classroom)/],
    ['research-aptitude', /(research|hypothesis|sampling|methodology)/],
    ['law', /(law|legal|clat|lsat|ailet|slat|judicial|kanoon|torts|contract)/],
    ['management', /(management|mba|cat|xat|snap|nmat|decision science)/],
    ['english', /(english|reading|writing|grammar|vocabulary|etymology|pronunciation|ielts|toefl|pte|duolingo|comprehension)/],
    ['reasoning', /(reasoning|logic|csat|analytical|verbal|nyaya|indian logic)/],
    ['essay', /(essay|ethics|integrity|aptitude)/],
    ['environment', /(environment|ecology|climate change|iucn)/],
    ['general-studies', /(general studies|gs paper|prelims|mains|current affairs)/],
  ];

  for (const [subjectId, regex] of rules) {
    if (regex.test(text)) return subjectId;
  }

  return slugify(rawText, 32) || fallback;
}

/**
 * Maps varying difficulty strings to 'easy' | 'medium' | 'hard'.
 */
export function normalizeDifficulty(rawText, fallback = 'medium') {
  const text = String(rawText || '').toLowerCase().trim();
  if (!text) return fallback;
  if (/(easy|foundation|basic|beginner|class 6|class 7|class 8|class 9|class 10|n5)/.test(text)) {
    return 'easy';
  }
  if (/(hard|advanced|mastery|mains|gate|jee advanced|upsc|olympiad)/.test(text)) {
    return 'hard';
  }
  if (/(medium|core|applied|intermediate|class 11|class 12)/.test(text)) {
    return 'medium';
  }
  return fallback;
}

/**
 * Generates embeddings with exponential backoff retry (up to 3 retries).
 */
export async function embedBatchWithRetry(texts, options = {}) {
  const maxRetries = options.maxRetries ?? 3;
  const concurrency = options.concurrency ?? 4;
  let lastError = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await embedBatch(texts, { concurrency });
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const delayMs = 750 * Math.pow(2, attempt - 1);
        logProgress('embed', `Embedding batch failed (attempt ${attempt}/${maxRetries}): ${err.message}. Retrying in ${delayMs}ms...`);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  throw lastError || new Error('Embedding failed after retries');
}

/**
 * Returns Set of chunk IDs already present in rag_chunks for fast --resume skipping.
 */
export function getExistingChunkIdSet(db, chunkIds) {
  const existing = new Set();
  if (!Array.isArray(chunkIds) || chunkIds.length === 0) return existing;

  const CHUNK_QUERY_SIZE = 500;
  for (let i = 0; i < chunkIds.length; i += CHUNK_QUERY_SIZE) {
    const slice = chunkIds.slice(i, i + CHUNK_QUERY_SIZE);
    const placeholders = slice.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT id FROM rag_chunks WHERE id IN (${placeholders})`)
      .all(...slice);
    for (const row of rows) {
      existing.add(row.id);
    }
  }
  return existing;
}

/**
 * Validates chunk quality before embedding & insertion.
 */
export function isValidChunk(chunk, minChars = 20) {
  if (!chunk || typeof chunk.content !== 'string') return false;
  const trimmed = chunk.content.trim();
  if (trimmed.length < minChars) return false;
  if (!chunk.id || !chunk.courseId || !chunk.source) return false;
  // Filter pure page-marker artifacts or symbol-only strings
  const alphaNumCount = (trimmed.match(/[a-zA-Z0-9]/g) || []).length;
  if (alphaNumCount < Math.min(10, minChars)) return false;
  return true;
}

/**
 * Chunks documents, filters invalid/duplicate chunks, embeds in batches of 32,
 * inserts into VectorStore + SQLite with periodic FAISS checkpoints, and logs to rag_ingestion_log.
 */
export async function ingestDocumentsBatched({
  documents,
  logSource,
  vectorStore = getVectorStore(),
  db = getDb(),
  batchSize = 32,
  checkpointEvery = 8,
  resume = false,
  dryRun = false,
  minChunkChars = 20,
  chunkSize,
  chunkOverlap,
  onProgress,
}) {
  const startedAtMs = Date.now();
  const startedAt = new Date().toISOString();
  const config = getRagConfig();
  const effectiveChunkSize = chunkSize ?? config.chunkSize;
  const effectiveChunkOverlap = chunkOverlap ?? config.chunkOverlap;

  if (!Array.isArray(documents) || documents.length === 0) {
    return {
      logId: null,
      source: logSource,
      documentsProcessed: 0,
      chunksCreated: 0,
      chunksSkipped: 0,
      errors: 0,
      totalVectors: vectorStore.getTotalVectors(),
      elapsedMs: Date.now() - startedAtMs,
    };
  }

  let allChunks = [];
  for (const doc of documents) {
    try {
      const chunks = chunkDocument(doc, {
        chunkSize: effectiveChunkSize,
        chunkOverlap: effectiveChunkOverlap,
      });
      for (const c of chunks) {
        if (isValidChunk(c, minChunkChars)) {
          allChunks.push(c);
        }
      }
    } catch (err) {
      logProgress(logSource, `Chunking error for doc ${doc?.id || 'unknown'}: ${err.message}`);
    }
  }

  let chunksSkipped = 0;
  if (resume && allChunks.length > 0) {
    const existingIds = getExistingChunkIdSet(
      db,
      allChunks.map((c) => c.id)
    );
    if (existingIds.size > 0) {
      const before = allChunks.length;
      allChunks = allChunks.filter((c) => !existingIds.has(c.id));
      chunksSkipped = before - allChunks.length;
    }
  }

  if (dryRun) {
    return {
      logId: null,
      source: logSource,
      documentsProcessed: documents.length,
      chunksCreated: allChunks.length,
      chunksSkipped,
      errors: 0,
      totalVectors: vectorStore.getTotalVectors(),
      elapsedMs: Date.now() - startedAtMs,
      dryRun: true,
    };
  }

  if (allChunks.length === 0) {
    logProgress(logSource, `No new chunks to embed (skipped ${chunksSkipped} already indexed).`);
    return {
      logId: null,
      source: logSource,
      documentsProcessed: documents.length,
      chunksCreated: 0,
      chunksSkipped,
      errors: 0,
      totalVectors: vectorStore.getTotalVectors(),
      elapsedMs: Date.now() - startedAtMs,
    };
  }

  const logInsert = db
    .prepare(
      `INSERT INTO rag_ingestion_log (source, documents_processed, chunks_created, status, started_at)
       VALUES (?, 0, 0, 'started', ?)`
    )
    .run(logSource, startedAt);
  const logId = Number(logInsert.lastInsertRowid);

  let chunksCreated = 0;
  let errors = 0;

  try {
    await vectorStore.init();

    const totalBatches = Math.ceil(allChunks.length / batchSize);
    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
      const slice = allChunks.slice(batchIdx * batchSize, (batchIdx + 1) * batchSize);

      try {
        const embeddings = await embedBatchWithRetry(
          slice.map((c) => c.content),
          { maxRetries: 3, concurrency: 4 }
        );

        const items = slice.map((chunk, i) => ({
          chunk,
          embedding: embeddings[i],
        }));

        const isCheckpoint = (batchIdx + 1) % checkpointEvery === 0 || batchIdx === totalBatches - 1;
        await vectorStore.addVectors(items, { persist: isCheckpoint });
        chunksCreated += slice.length;

        if (typeof onProgress === 'function') {
          onProgress({
            batch: batchIdx + 1,
            totalBatches,
            chunksCreated,
            totalChunks: allChunks.length,
          });
        }
      } catch (batchErr) {
        errors++;
        logProgress(
          logSource,
          `Batch ${batchIdx + 1}/${totalBatches} failed after retries: ${batchErr.message}`
        );
      }
    }

    await vectorStore.persist();

    const status = chunksCreated === 0 && errors > 0 ? 'failed' : 'completed';
    db.prepare(
      `UPDATE rag_ingestion_log
       SET documents_processed = ?, chunks_created = ?, status = ?, error_message = ?, completed_at = ?
       WHERE id = ?`
    ).run(
      documents.length,
      chunksCreated,
      status,
      errors > 0 ? `${errors} batch(es) failed during embedding` : null,
      new Date().toISOString(),
      logId
    );

    return {
      logId,
      source: logSource,
      documentsProcessed: documents.length,
      chunksCreated,
      chunksSkipped,
      errors,
      totalVectors: vectorStore.getTotalVectors(),
      elapsedMs: Date.now() - startedAtMs,
    };
  } catch (err) {
    db.prepare(
      `UPDATE rag_ingestion_log
       SET documents_processed = ?, chunks_created = ?, status = 'failed', error_message = ?, completed_at = ?
       WHERE id = ?`
    ).run(documents.length, chunksCreated, err?.message || 'Ingestion failed', new Date().toISOString(), logId);
    throw err;
  }
}
