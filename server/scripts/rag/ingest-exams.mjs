import { getDb } from '../../db.mjs';
import { getVectorStore } from '../../rag/index.mjs';
import {
  extractCourseTags,
  ingestDocumentsBatched,
  isMainModule,
  loadTsModule,
  logProgress,
  normalizeCourseId,
  normalizeDifficulty,
  normalizeSubjectId,
  parseCliArgs,
  slugify,
} from './shared.mjs';

/**
 * Builds structured exam syllabus & directory documents from
 * src/data/examsData.ts and src/data/completeExamDirectory.ts.
 */
export function buildExamDocuments() {
  const { examsData } = loadTsModule('src/data/examsData.ts');
  const { completeExamDirectory } = loadTsModule('src/data/completeExamDirectory.ts');
  const docs = [];

  // 1. Detailed examsData.ts entries
  for (const exam of examsData || []) {
    const courseId = normalizeCourseId(`${exam.id} ${exam.name} ${exam.category}`, 'general');
    const difficulty = normalizeDifficulty(`${exam.name} ${exam.category}`, 'medium');
    const baseTags = Array.from(
      new Set([
        'exam-syllabus',
        exam.id,
        slugify(exam.shortCode),
        slugify(exam.category),
        ...extractCourseTags([exam.id, exam.name, ...(exam.popularTopics || [])]),
      ].filter(Boolean))
    );

    const overviewLines = [
      `Exam: ${exam.name} (${exam.shortCode})`,
      `Category: ${exam.category}`,
      exam.tag ? `Tag: ${exam.tag}` : null,
      `Description: ${exam.description}`,
      Array.isArray(exam.syllabusHighlights) && exam.syllabusHighlights.length > 0
        ? `Syllabus Highlights:\n- ${exam.syllabusHighlights.join('\n- ')}`
        : null,
      Array.isArray(exam.popularTopics) && exam.popularTopics.length > 0
        ? `Popular Topics: ${exam.popularTopics.join(', ')}`
        : null,
      Array.isArray(exam.recommendedTextbooks) && exam.recommendedTextbooks.length > 0
        ? `Recommended Textbooks:\n- ${exam.recommendedTextbooks
            .map((b) => `${b.title} by ${b.author} (${b.platform})`)
            .join('\n- ')}`
        : null,
      Array.isArray(exam.openSourcePlatforms) && exam.openSourcePlatforms.length > 0
        ? `Open Study Platforms: ${exam.openSourcePlatforms
            .map((p) => `${p.name} (${p.provider}: ${p.description})`)
            .join('; ')}`
        : null,
    ].filter(Boolean);

    docs.push({
      id: `exam_${slugify(exam.id)}_overview`,
      content: overviewLines.join('\n'),
      source: 'exam_syllabus',
      courseId,
      subjectId: 'general-studies',
      topicId: slugify(exam.id),
      chapter: `${exam.shortCode} Syllabus Overview`,
      difficulty,
      tags: baseTags,
      url: exam.officialPortalUrl || exam.officialPYQUrl || null,
    });

    // Topic-level syllabus chunks
    for (let idx = 0; idx < (exam.topicResources || []).length; idx++) {
      const tr = exam.topicResources[idx];
      const topicSubject = normalizeSubjectId(`${tr.topicName} ${tr.description}`, 'general-studies');
      const topicId = slugify(tr.topicName);

      const topicContent = [
        `Exam: ${exam.name} (${exam.shortCode})`,
        `Syllabus Topic: ${tr.topicName}`,
        `Topic Details: ${tr.description}`,
        tr.resourceTitle ? `Primary Resource: ${tr.resourceTitle} (${tr.platformName} - ${tr.platformType})` : null,
        Array.isArray(exam.syllabusHighlights) && exam.syllabusHighlights.length > 0
          ? `Exam Context: ${exam.syllabusHighlights.join(' | ')}`
          : null,
      ]
        .filter(Boolean)
        .join('\n');

      docs.push({
        id: `exam_${slugify(exam.id)}_topic_${idx}_${topicId}`,
        content: topicContent,
        source: 'exam_syllabus',
        courseId,
        subjectId: topicSubject,
        topicId,
        chapter: `${exam.shortCode} — ${tr.topicName}`,
        difficulty,
        tags: Array.from(new Set([...baseTags, topicSubject, topicId])),
        url: tr.resourceUrl || exam.officialPortalUrl || null,
      });
    }
  }

  // 2. Complete Exam Directory (128 national/state/international exams)
  for (const entry of completeExamDirectory || []) {
    const courseId = normalizeCourseId(
      `${entry.id} ${entry.name} ${entry.category} ${entry.conductingBody}`,
      'general'
    );
    const subjectId = normalizeSubjectId(entry.category, 'general');
    const difficulty = normalizeDifficulty(`${entry.name} ${entry.category}`, 'medium');
    const materialsText = Array.isArray(entry.studyMaterials)
      ? entry.studyMaterials.map((m) => m.title).filter(Boolean).join('; ')
      : '';

    const content = [
      `Exam Directory Entry: ${entry.name} (${entry.shortCode})`,
      `Conducting Body: ${entry.conductingBody}`,
      `Region: ${entry.region}`,
      `Category: ${entry.category}`,
      entry.docsLabel ? `Official Documentation: ${entry.docsLabel}` : null,
      entry.pyqLabel ? `Previous Papers: ${entry.pyqLabel}` : null,
      materialsText ? `Recommended Study Materials: ${materialsText}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    docs.push({
      id: `examdir_${slugify(entry.id)}`,
      content,
      source: 'exam_syllabus',
      courseId,
      subjectId,
      topicId: slugify(entry.id),
      chapter: `${entry.shortCode} (${entry.region})`,
      difficulty,
      tags: Array.from(
        new Set([
          'exam-directory',
          slugify(entry.region),
          slugify(entry.category),
          slugify(entry.shortCode),
          ...extractCourseTags([entry.id, entry.name, entry.category]),
        ].filter(Boolean))
      ),
      url: entry.officialPortalUrl || entry.docsUrl || null,
    });
  }

  return docs;
}

export async function ingestExams(options = {}) {
  const db = options.db || getDb();
  const vectorStore = options.vectorStore || getVectorStore();
  let docs = buildExamDocuments();
  if (options.limit) docs = docs.slice(0, options.limit);

  logProgress('exams', `Prepared ${docs.length} documents from examsData.ts & completeExamDirectory.ts`);
  const result = await ingestDocumentsBatched({
    documents: docs,
    logSource: 'exam_syllabus',
    vectorStore,
    db,
    batchSize: options.batchSize ?? 32,
    resume: Boolean(options.resume),
    dryRun: Boolean(options.dryRun),
  });
  logProgress(
    'exams',
    `Completed: docs=${result.documentsProcessed}, chunks=${result.chunksCreated}, skipped=${result.chunksSkipped}, errors=${result.errors}, totalVectors=${result.totalVectors}`
  );
  return result;
}

if (isMainModule(import.meta.url)) {
  const args = parseCliArgs();
  if (args.clear) {
    const store = getVectorStore();
    await store.reset();
    logProgress('exams', 'Cleared existing vector store (--clear).');
  }
  await ingestExams(args);
}
