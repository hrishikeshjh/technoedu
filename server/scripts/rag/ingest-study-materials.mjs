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
 * Builds structured RAG documents from src/data/studyMaterialData.ts.
 * Produces an overview document per study material plus topic-level documents for each keyTopic.
 */
export function buildStudyMaterialDocuments() {
  const { studyMaterialData } = loadTsModule('src/data/studyMaterialData.ts');
  const docs = [];

  for (const item of studyMaterialData || []) {
    const courseId = normalizeCourseId(`${item.examName} ${item.title} ${item.category}`, 'general');
    const subjectId = normalizeSubjectId(`${item.title} ${(item.keyTopics || []).join(' ')}`, 'general');
    const difficulty = normalizeDifficulty(`${item.title} ${item.category} ${item.examName}`, 'medium');
    const courseTags = extractCourseTags([item.examName, item.title, item.category]);
    const baseTags = Array.from(
      new Set([
        'study-material',
        slugify(item.category),
        subjectId,
        ...courseTags,
      ].filter(Boolean))
    );

    const chaptersList = Array.isArray(item.chapterPdfUrls)
      ? item.chapterPdfUrls.map((c) => c.chapter).filter(Boolean)
      : [];

    const overviewContent = [
      `Title: ${item.title}`,
      `Category: ${item.category}`,
      `Target Exam: ${item.examName}`,
      item.sourcePlatform ? `Platform: ${item.sourcePlatform}` : null,
      item.licenseType ? `License: ${item.licenseType}` : null,
      item.pageCount ? `Pages: ${item.pageCount}` : null,
      `Summary: ${item.previewSummary}`,
      Array.isArray(item.keyTopics) && item.keyTopics.length > 0
        ? `Key Topics: ${item.keyTopics.join('; ')}`
        : null,
      chaptersList.length > 0 ? `Chapters Included:\n- ${chaptersList.join('\n- ')}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    docs.push({
      id: `sm_${item.id}`,
      content: overviewContent,
      source: 'study_material',
      courseId,
      subjectId,
      topicId: slugify(item.title),
      chapter: item.title,
      difficulty,
      tags: baseTags,
      url: item.directPdfUrl || item.sourceUrl || null,
    });

    // Topic-level documents enriched with material context
    for (let idx = 0; idx < (item.keyTopics || []).length; idx++) {
      const topic = item.keyTopics[idx];
      const topicSubject = normalizeSubjectId(`${topic} ${item.title}`, subjectId);
      const topicId = slugify(topic);

      const topicContent = [
        `Topic: ${topic}`,
        `Study Material: ${item.title}`,
        `Exam: ${item.examName}`,
        `Category: ${item.category}`,
        `Context: ${item.previewSummary}`,
        `Related Key Topics: ${(item.keyTopics || []).join(', ')}`,
      ].join('\n');

      docs.push({
        id: `sm_${item.id}_t${idx}_${topicId}`,
        content: topicContent,
        source: 'study_material',
        courseId,
        subjectId: topicSubject,
        topicId,
        chapter: `${item.title} — ${topic}`,
        difficulty,
        tags: Array.from(new Set([...baseTags, topicId])),
        url: item.directPdfUrl || item.sourceUrl || null,
      });
    }
  }

  return docs;
}

export async function ingestStudyMaterials(options = {}) {
  const db = options.db || getDb();
  const vectorStore = options.vectorStore || getVectorStore();
  let docs = buildStudyMaterialDocuments();
  if (options.limit) docs = docs.slice(0, options.limit);

  logProgress('study-materials', `Prepared ${docs.length} documents from studyMaterialData.ts`);
  const result = await ingestDocumentsBatched({
    documents: docs,
    logSource: 'study_material',
    vectorStore,
    db,
    batchSize: options.batchSize ?? 32,
    resume: Boolean(options.resume),
    dryRun: Boolean(options.dryRun),
  });
  logProgress(
    'study-materials',
    `Completed: docs=${result.documentsProcessed}, chunks=${result.chunksCreated}, skipped=${result.chunksSkipped}, errors=${result.errors}, totalVectors=${result.totalVectors}`
  );
  return result;
}

if (isMainModule(import.meta.url)) {
  const args = parseCliArgs();
  if (args.clear) {
    const store = getVectorStore();
    await store.reset();
    logProgress('study-materials', 'Cleared existing vector store (--clear).');
  }
  await ingestStudyMaterials(args);
}
