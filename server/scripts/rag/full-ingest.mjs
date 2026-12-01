import { getDb } from '../../db.mjs';
import { checkOllamaHealth, getVectorStore } from '../../rag/index.mjs';
import { ingestExams } from './ingest-exams.mjs';
import { ingestPdfDirectory } from './ingest-pdf-directory.mjs';
import { ingestPdfs } from './ingest-pdfs.mjs';
import { ingestRoadmaps } from './ingest-roadmaps.mjs';
import { ingestStudyMaterials } from './ingest-study-materials.mjs';
import { isMainModule, logProgress, parseCliArgs } from './shared.mjs';

const SOURCE_RUNNERS = [
  {
    key: 'study_material',
    aliases: ['study_material', 'study-materials', 'materials'],
    label: 'Study Materials (studyMaterialData.ts)',
    run: ingestStudyMaterials,
  },
  {
    key: 'exam_syllabus',
    aliases: ['exam_syllabus', 'exams', 'exam'],
    label: 'Exam Syllabi & Directory (examsData.ts, completeExamDirectory.ts)',
    run: ingestExams,
  },
  {
    key: 'roadmap',
    aliases: ['roadmap', 'roadmaps'],
    label: 'Learning Roadmaps (roadmapData.ts)',
    run: ingestRoadmaps,
  },
  {
    key: 'pdf_directory',
    aliases: ['pdf_directory', 'pdf-directory', 'directory'],
    label: 'Subject PDF Directory (subjectPdfDirectory.json)',
    run: ingestPdfDirectory,
  },
  {
    key: 'pdf',
    aliases: ['pdf', 'pdfs'],
    label: 'Local PDFs (public/materials/ncert & upsc)',
    run: ingestPdfs,
  },
];

function printUsage() {
  console.log(`
TechnoEdu RAG Phase 2 - Full Document Ingestion Pipeline

Usage:
  npm run rag:ingest [-- [options]]
  node server/scripts/rag/full-ingest.mjs [options]

Options:
  --clear, -c         Clear existing FAISS index and rag_chunks before ingesting
  --resume, -r        Skip chunk IDs that already exist in SQLite rag_chunks
  --source <name>     Ingest a single source:
                        study_material | exam_syllabus | roadmap | pdf_directory | pdf
  --batch-size <n>    Embedding batch size (default: 32, max: 128)
  --limit <n>         Limit number of documents/PDFs per source (for testing)
  --dry-run           Parse and chunk all sources without calling Ollama or writing DB
  --help, -h          Show this help message
`);
}

/**
 * Orchestrates full or selective RAG ingestion across all TechnoEdu sources.
 */
export async function runFullIngest(options = {}) {
  const startedAtMs = Date.now();
  const db = options.db || getDb();
  const vectorStore = options.vectorStore || getVectorStore();
  const dryRun = Boolean(options.dryRun);

  if (!dryRun) {
    const health = await checkOllamaHealth();
    if (!health.reachable) {
      throw new Error(`Ollama is not reachable at ${health.baseUrl}: ${health.error}`);
    }
    if (!health.embeddingModelAvailable) {
      throw new Error(
        `Embedding model "${health.embeddingModel}" is not installed in Ollama. Run: ollama pull ${health.embeddingModel}`
      );
    }
    logProgress(
      'full-ingest',
      `Ollama verified (${health.baseUrl}) | embeddingModel=${health.embeddingModel}`
    );
  }

  await vectorStore.init();

  if (options.clear && !dryRun) {
    logProgress('full-ingest', 'Resetting existing FAISS index and SQLite rag_chunks (--clear)...');
    await vectorStore.reset();
  }

  let runners = SOURCE_RUNNERS;
  if (options.source) {
    const target = options.source.toLowerCase();
    runners = SOURCE_RUNNERS.filter((r) => r.aliases.includes(target));
    if (runners.length === 0) {
      throw new Error(
        `Unknown --source "${options.source}". Valid options: ${SOURCE_RUNNERS.map((r) => r.key).join(', ')}`
      );
    }
  }

  const perSourceResults = [];

  for (let i = 0; i < runners.length; i++) {
    const runner = runners[i];
    logProgress('full-ingest', `--- [${i + 1}/${runners.length}] Starting: ${runner.label} ---`);

    const res = await runner.run({
      db,
      vectorStore,
      batchSize: options.batchSize ?? 32,
      resume: Boolean(options.resume),
      dryRun,
      limit: options.limit ?? null,
    });

    if (!dryRun) {
      await vectorStore.persist();
      logProgress('full-ingest', `Checkpoint saved after ${runner.key} (totalVectors=${vectorStore.getTotalVectors()})`);
    }

    perSourceResults.push(res);
  }

  const stats = await vectorStore.getStats();
  const totalElapsedSec = ((Date.now() - startedAtMs) / 1000).toFixed(1);

  console.log('\n============================================================');
  console.log('TECHNOEDU RAG INGESTION SUMMARY');
  console.log('============================================================');
  for (const r of perSourceResults) {
    console.log(
      `  • ${r.source.padEnd(15)} | docs=${String(r.documentsProcessed).padStart(4)} | chunks=${String(r.chunksCreated).padStart(5)} | skipped=${String(r.chunksSkipped || 0).padStart(4)} | errors=${r.errors} | ${(r.elapsedMs / 1000).toFixed(1)}s`
    );
  }
  console.log('------------------------------------------------------------');
  console.log(`  Backend           : ${stats.backend}`);
  console.log(`  Dimension         : ${stats.dimension ?? 'N/A'}`);
  console.log(`  Total Vectors     : ${stats.totalVectors}`);
  console.log(`  Total DB Chunks   : ${stats.totalChunksInDb}`);
  console.log(`  Vector Store Path : ${stats.vectorStorePath}`);
  console.log(`  Total Elapsed     : ${totalElapsedSec}s`);
  console.log('\n  Chunks by Source:');
  for (const row of stats.bySource) {
    console.log(`    - ${row.source}: ${row.count}`);
  }
  console.log('\n  Chunks by Course:');
  for (const row of stats.byCourse) {
    console.log(`    - ${row.courseId}: ${row.count}`);
  }
  console.log('============================================================\n');

  return {
    perSourceResults,
    stats,
    elapsedMs: Date.now() - startedAtMs,
  };
}

if (isMainModule(import.meta.url)) {
  const args = parseCliArgs();
  if (args.help) {
    printUsage();
    process.exit(0);
  }
  try {
    await runFullIngest(args);
  } catch (err) {
    console.error(`[RAG:full-ingest] FATAL: ${err.message}`);
    process.exit(1);
  }
}
