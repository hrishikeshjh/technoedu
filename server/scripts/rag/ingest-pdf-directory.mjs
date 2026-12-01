import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db.mjs';
import { getVectorStore } from '../../rag/index.mjs';
import {
  ROOT_DIR,
  extractCourseTags,
  ingestDocumentsBatched,
  isMainModule,
  logProgress,
  normalizeCourseId,
  normalizeDifficulty,
  normalizeSubjectId,
  parseCliArgs,
  slugify,
} from './shared.mjs';

const PDF_DIR_PATH = path.resolve(ROOT_DIR, 'src/data/subjectPdfDirectory.json');

function loadDirectoryJson() {
  return JSON.parse(fs.readFileSync(PDF_DIR_PATH, 'utf8'));
}

/**
 * Builds a fast lookup index for all 180 local PDFs from subjectPdfDirectory.json.
 * Keys include relative paths ('public/materials/...', '/materials/...') and file base codes ('keps201', '2024_GS_1').
 * @returns {Map<string, {
 *   courseId: string,
 *   subjectId: string,
 *   topicId: string,
 *   chapter: string,
 *   textbookTitle: string,
 *   className: string | null,
 *   difficulty: 'easy' | 'medium' | 'hard',
 *   tags: string[],
 *   url: string | null,
 * }>}
 */
export function loadPdfMetadataIndex() {
  const data = loadDirectoryJson();
  const index = new Map();
  const subjects = data?.subjects || {};

  for (const [subjectName, subjectObj] of Object.entries(subjects)) {
    const subjectId = normalizeSubjectId(subjectName);

    // NCERT Textbooks & Chapters
    for (const tb of subjectObj.textbooks || []) {
      const targetExams = Array.isArray(tb.targetExams) ? tb.targetExams : [];
      const courseId = normalizeCourseId(
        `${targetExams.join(' ')} ${subjectName} ${tb.title}`,
        'general'
      );
      const difficulty = normalizeDifficulty(
        tb.class ? `class ${tb.class} ${targetExams.join(' ')}` : targetExams.join(' '),
        'medium'
      );
      const baseTags = Array.from(
        new Set([
          'ncert',
          subjectId,
          tb.code ? String(tb.code).toLowerCase() : null,
          tb.class ? `class-${tb.class}` : null,
          ...extractCourseTags(targetExams),
        ].filter(Boolean))
      );

      for (const ch of tb.chapters || []) {
        const localPath = ch.localPath ? ch.localPath.replace(/^\/+/, '') : '';
        const code = localPath ? path.basename(localPath, '.pdf') : null;
        const entry = {
          courseId,
          subjectId,
          topicId: slugify(ch.title || tb.title),
          chapter: `${tb.title}${tb.class ? ` (Class ${tb.class})` : ''} - ${ch.title}`,
          textbookTitle: tb.title,
          className: tb.class || null,
          difficulty,
          tags: Array.from(new Set([...baseTags, ch.chapterNumber ? `ch-${ch.chapterNumber}` : null].filter(Boolean))),
          url: ch.githubRawUrl || ch.directPdfUrl || tb.fullBookDirectUrl || null,
        };

        if (localPath) {
          index.set(localPath, entry);
          index.set(`public/${localPath}`, entry);
          index.set(`/${localPath}`, entry);
        }
        if (code) {
          index.set(code, entry);
        }
      }
    }

    // UPSC Civil Services PYQs
    for (const qp of subjectObj.questionPapers || []) {
      const localPath = qp.localPath ? qp.localPath.replace(/^\/+/, '') : '';
      const code = qp.code || (localPath ? path.basename(localPath, '.pdf') : null);
      const paperSubject = normalizeSubjectId(qp.paperName, 'general-studies');
      const entry = {
        courseId: 'upsc-cse',
        subjectId: paperSubject,
        topicId: slugify(`upsc-${qp.year}-${qp.paperName}`),
        chapter: `UPSC CSE ${qp.year} - ${qp.paperName}`,
        textbookTitle: 'UPSC Civil Services Official PYQ Archive',
        className: null,
        difficulty: 'hard',
        tags: Array.from(
          new Set([
            'upsc-cse',
            'pyq',
            String(qp.year),
            paperSubject,
            code ? String(code).toLowerCase() : null,
          ].filter(Boolean))
        ),
        url: qp.githubRawUrl || qp.directPdfUrl || qp.officialPortal || null,
      };

      if (localPath) {
        index.set(localPath, entry);
        index.set(`public/${localPath}`, entry);
        index.set(`/${localPath}`, entry);
      }
      if (code) {
        index.set(code, entry);
      }
    }
  }

  return index;
}

/**
 * Builds structured documents representing textbook & chapter catalog metadata from subjectPdfDirectory.json.
 */
export function buildPdfDirectoryDocuments() {
  const data = loadDirectoryJson();
  const docs = [];
  const subjects = data?.subjects || {};

  for (const [subjectName, subjectObj] of Object.entries(subjects)) {
    const subjectId = normalizeSubjectId(subjectName);
    const categories = Array.isArray(subjectObj.categories) ? subjectObj.categories : [];

    for (const tb of subjectObj.textbooks || []) {
      const targetExams = Array.isArray(tb.targetExams) ? tb.targetExams : [];
      const courseId = normalizeCourseId(
        `${targetExams.join(' ')} ${subjectName} ${tb.title}`,
        'general'
      );
      const difficulty = normalizeDifficulty(
        tb.class ? `class ${tb.class} ${targetExams.join(' ')}` : 'medium',
        'medium'
      );
      const chapters = Array.isArray(tb.chapters) ? tb.chapters : [];
      const chapterList = chapters.map((c) => c.title).filter(Boolean);
      const tags = Array.from(
        new Set([
          'pdf-directory',
          'textbook',
          subjectId,
          tb.code ? String(tb.code).toLowerCase() : null,
          tb.class ? `class-${tb.class}` : null,
          ...extractCourseTags(targetExams),
        ].filter(Boolean))
      );

      const content = [
        `Subject: ${subjectName}`,
        `Textbook: ${tb.title}${tb.class ? ` (Class ${tb.class})` : ''}`,
        tb.source ? `Source: ${tb.source}` : null,
        categories.length > 0 ? `Categories: ${categories.join(', ')}` : null,
        targetExams.length > 0 ? `Target Exams: ${targetExams.join(', ')}` : null,
        chapters.length > 0 ? `Total Chapters: ${chapters.length}` : null,
        chapterList.length > 0 ? `Chapter Index:\n- ${chapterList.join('\n- ')}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      docs.push({
        id: `pdfdir_${slugify(subjectName)}_${slugify(tb.code || tb.title)}`,
        content,
        source: 'study_material',
        courseId,
        subjectId,
        topicId: slugify(tb.title),
        chapter: `${tb.title} (Directory Index)`,
        difficulty,
        tags,
        url: tb.fullBookDirectUrl || tb.officialPortal || null,
      });
    }

    if (Array.isArray(subjectObj.questionPapers) && subjectObj.questionPapers.length > 0) {
      const paperLines = subjectObj.questionPapers.map(
        (qp) => `- ${qp.year} ${qp.paperName} (${qp.code}): ${qp.directPdfUrl || qp.officialPortal}`
      );
      docs.push({
        id: `pdfdir_upsc_pyq_catalog`,
        content: [
          `Subject: ${subjectName}`,
          `Official UPSC Civil Services Previous Year Question Papers Catalog`,
          `Categories: ${categories.join(', ')}`,
          `Available Question Papers (${subjectObj.questionPapers.length}):`,
          ...paperLines,
        ].join('\n'),
        source: 'study_material',
        courseId: 'upsc-cse',
        subjectId: 'general-studies',
        topicId: 'upsc-pyq-catalog',
        chapter: 'UPSC Civil Services PYQ Catalog',
        difficulty: 'hard',
        tags: ['pdf-directory', 'upsc-cse', 'pyq', '2023', '2024'],
        url: 'https://upsc.gov.in/examinations/previous-question-papers',
      });
    }
  }

  return docs;
}

export async function ingestPdfDirectory(options = {}) {
  const db = options.db || getDb();
  const vectorStore = options.vectorStore || getVectorStore();
  let docs = buildPdfDirectoryDocuments();
  if (options.limit) docs = docs.slice(0, options.limit);

  logProgress('pdf-directory', `Prepared ${docs.length} catalog documents from subjectPdfDirectory.json`);
  const result = await ingestDocumentsBatched({
    documents: docs,
    logSource: 'pdf_directory',
    vectorStore,
    db,
    batchSize: options.batchSize ?? 32,
    resume: Boolean(options.resume),
    dryRun: Boolean(options.dryRun),
  });
  logProgress(
    'pdf-directory',
    `Completed: docs=${result.documentsProcessed}, chunks=${result.chunksCreated}, skipped=${result.chunksSkipped}, errors=${result.errors}, totalVectors=${result.totalVectors}`
  );
  return result;
}

if (isMainModule(import.meta.url)) {
  const args = parseCliArgs();
  if (args.clear) {
    const store = getVectorStore();
    await store.reset();
    logProgress('pdf-directory', 'Cleared existing vector store (--clear).');
  }
  await ingestPdfDirectory(args);
}
