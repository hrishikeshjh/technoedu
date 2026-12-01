import { getDb } from '../../db.mjs';
import { getVectorStore } from '../../rag/index.mjs';
import {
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
 * Builds structured learning roadmap, notes, strategy, and quiz documents from src/data/roadmapData.ts.
 */
export function buildRoadmapDocuments() {
  const { EXAM_ROADMAPS } = loadTsModule('src/data/roadmapData.ts');
  const docs = [];

  for (const [key, roadmap] of Object.entries(EXAM_ROADMAPS || {})) {
    const courseId = normalizeCourseId(roadmap.courseId || key, 'general');
    const overviewLevels = (roadmap.levels || [])
      .map((l) => `Level ${l.levelNumber} (${l.difficulty}): ${l.title} — ${l.topic}`)
      .join('\n- ');

    docs.push({
      id: `roadmap_${slugify(courseId)}_overview`,
      content: [
        `Course Roadmap: ${roadmap.courseName} (${roadmap.shortCode})`,
        `Tagline: ${roadmap.tagline}`,
        `Core Topics: ${(roadmap.topics || []).join(', ')}`,
        overviewLevels ? `Learning Milestones:\n- ${overviewLevels}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      source: 'roadmap',
      courseId,
      subjectId: 'general',
      topicId: `${courseId}-roadmap`,
      chapter: `${roadmap.shortCode} Complete Learning Roadmap`,
      difficulty: 'medium',
      tags: ['roadmap', courseId, slugify(roadmap.shortCode)],
      url: `/courses/${courseId}/roadmap`,
    });

    for (const level of roadmap.levels || []) {
      const subjectId = normalizeSubjectId(`${level.topic} ${level.title}`, 'general');
      const topicId = slugify(level.topic || level.title);
      const difficulty = normalizeDifficulty(level.difficulty, 'medium');
      const chapterLabel = `Level ${level.levelNumber}: ${level.title}`;

      // 1. Level Notes, Strategy, Video Takeaways
      const videoTakeaways = Array.isArray(level.videos)
        ? level.videos.map((v) => `- ${v.title} (${v.channel}): ${v.keyTakeaway}`).join('\n')
        : '';

      const basicPoints = Array.isArray(level.basicNotes?.keyPoints)
        ? level.basicNotes.keyPoints.map((p) => `- ${p}`).join('\n')
        : '';

      const advancedInsights = Array.isArray(level.advancedNotes?.highYieldInsights)
        ? level.advancedNotes.highYieldInsights.map((p) => `- ${p}`).join('\n')
        : '';

      const notesContent = [
        `Course: ${roadmap.courseName} (${roadmap.shortCode})`,
        `${chapterLabel} | Topic: ${level.topic} | Difficulty: ${level.difficulty}`,
        `Description: ${level.description}`,
        level.basicNotes?.summary ? `Summary: ${level.basicNotes.summary}` : null,
        basicPoints ? `Key Concepts:\n${basicPoints}` : null,
        level.advancedNotes?.title ? `Advanced Strategy (${level.advancedNotes.title}): ${level.advancedNotes.strategy}` : null,
        advancedInsights ? `High-Yield Insights:\n${advancedInsights}` : null,
        level.advancedNotes?.pyqTip ? `PYQ Tip: ${level.advancedNotes.pyqTip}` : null,
        videoTakeaways ? `Lecture Takeaways:\n${videoTakeaways}` : null,
      ]
        .filter(Boolean)
        .join('\n\n');

      docs.push({
        id: `roadmap_${slugify(courseId)}_${slugify(level.id)}_notes`,
        content: notesContent,
        source: 'roadmap',
        courseId,
        subjectId,
        topicId,
        chapter: chapterLabel,
        difficulty,
        tags: ['roadmap', courseId, subjectId, topicId, slugify(level.difficulty)],
        url: `/courses/${courseId}/roadmap`,
      });

      // 2. Level Practice Quiz Explanations
      if (Array.isArray(level.quiz) && level.quiz.length > 0) {
        const quizBlocks = level.quiz.map((q, idx) => {
          const correctText = Array.isArray(q.options) && q.options[q.correctIndex] !== undefined
            ? q.options[q.correctIndex]
            : '';
          return [
            `Q${idx + 1}: ${q.question}`,
            Array.isArray(q.options) ? `Options: ${q.options.join(' | ')}` : null,
            correctText ? `Correct Answer: ${correctText}` : null,
            q.explanation ? `Explanation: ${q.explanation}` : null,
          ]
            .filter(Boolean)
            .join('\n');
        });

        docs.push({
          id: `roadmap_${slugify(courseId)}_${slugify(level.id)}_quiz`,
          content: [
            `Practice Quiz Context — ${roadmap.courseName} | ${chapterLabel} (${level.topic})`,
            ...quizBlocks,
          ].join('\n\n'),
          source: 'roadmap',
          courseId,
          subjectId,
          topicId,
          chapter: `${chapterLabel} (Practice Quiz)`,
          difficulty,
          tags: ['roadmap', 'quiz', courseId, subjectId, topicId],
          url: `/courses/${courseId}/roadmap`,
        });
      }
    }
  }

  return docs;
}

export async function ingestRoadmaps(options = {}) {
  const db = options.db || getDb();
  const vectorStore = options.vectorStore || getVectorStore();
  let docs = buildRoadmapDocuments();
  if (options.limit) docs = docs.slice(0, options.limit);

  logProgress('roadmaps', `Prepared ${docs.length} documents from roadmapData.ts`);
  const result = await ingestDocumentsBatched({
    documents: docs,
    logSource: 'roadmap',
    vectorStore,
    db,
    batchSize: options.batchSize ?? 32,
    resume: Boolean(options.resume),
    dryRun: Boolean(options.dryRun),
  });
  logProgress(
    'roadmaps',
    `Completed: docs=${result.documentsProcessed}, chunks=${result.chunksCreated}, skipped=${result.chunksSkipped}, errors=${result.errors}, totalVectors=${result.totalVectors}`
  );
  return result;
}

if (isMainModule(import.meta.url)) {
  const args = parseCliArgs();
  if (args.clear) {
    const store = getVectorStore();
    await store.reset();
    logProgress('roadmaps', 'Cleared existing vector store (--clear).');
  }
  await ingestRoadmaps(args);
}
