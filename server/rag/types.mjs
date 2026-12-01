import { z } from 'zod';

/**
 * @typedef {'study_material' | 'pdf' | 'exam_syllabus' | 'roadmap' | 'custom'} RagSourceType
 *
 * @typedef {Object} RagDocumentInput
 * @property {string} [id]
 * @property {string} content
 * @property {RagSourceType | string} source
 * @property {string} courseId
 * @property {string | null} [subjectId]
 * @property {string | null} [topicId]
 * @property {string | null} [chapter]
 * @property {string | null} [difficulty]
 * @property {string[]} [tags]
 * @property {string | null} [url]
 *
 * @typedef {Object} RagChunkRecord
 * @property {string} id
 * @property {string} content
 * @property {number} embeddingId
 * @property {string} source
 * @property {string} courseId
 * @property {string | null} subjectId
 * @property {string | null} topicId
 * @property {string | null} chapter
 * @property {string | null} difficulty
 * @property {string[]} tags
 * @property {string | null} url
 * @property {string} createdAt
 *
 * @typedef {Object} SearchFilter
 * @property {number} [topK]
 * @property {string} [courseId]
 * @property {string[]} [subjectIds]
 * @property {string[]} [topicIds]
 * @property {string} [difficulty]
 * @property {string} [source]
 * @property {number} [minScore]
 *
 * @typedef {RagChunkRecord & { score: number }} SearchResultItem
 */

export const QuestionTypeEnum = z.enum([
  'mcq',
  'ar',
  'match',
  'fill',
  'short',
  'long',
  'case_study',
  'diagram',
  'numerical',
]);
export const DifficultyEnum = z.enum(['easy', 'medium', 'hard', 'mixed']);
export const BloomLevelEnum = z.enum([
  'remember',
  'understand',
  'apply',
  'analyze',
  'evaluate',
  'create',
]);

export const IngestDocumentSchema = z.object({
  id: z.string().min(1).optional(),
  content: z.string().min(1, 'Document content cannot be empty'),
  source: z.string().min(1).default('study_material'),
  courseId: z.string().min(1, 'courseId is required'),
  subjectId: z.string().nullable().optional(),
  topicId: z.string().nullable().optional(),
  chapter: z.string().nullable().optional(),
  difficulty: z.string().nullable().optional(),
  tags: z.array(z.string()).optional().default([]),
  url: z.string().nullable().optional(),
});

export const IngestRequestSchema = z.object({
  documents: z.array(IngestDocumentSchema).optional(),
  pdfPath: z.string().min(1).optional(),
  courseId: z.string().min(1).optional(),
  subjectId: z.string().nullable().optional(),
  topicId: z.string().nullable().optional(),
  chapter: z.string().nullable().optional(),
  difficulty: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  url: z.string().nullable().optional(),
  source: z.string().optional(),
  resetCourse: z.boolean().optional().default(false),
});

export const GenerateQuestionsRequestSchema = z.object({
  courseId: z.string().min(1, 'courseId is required'),
  subjectIds: z.array(z.string().min(1)).optional(),
  topicIds: z.array(z.string().min(1)).optional(),
  query: z.string().optional(),
  questionTypes: z.array(QuestionTypeEnum).min(1).default(['mcq']),
  count: z.number().int().min(1).max(50).default(5),
  difficulty: DifficultyEnum.default('medium'),
  bloomLevel: BloomLevelEnum.optional(),
  previousQuestionIds: z.array(z.string()).optional(),
  selfConsistency: z.boolean().optional(),
  stream: z.boolean().optional(),
  hybridWeight: z.number().min(0).max(1).optional(),
  expandQuery: z.boolean().optional(),
  rerank: z.boolean().optional(),
  compress: z.boolean().optional(),
});

export const SubQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string()).optional(),
  correctAnswer: z.union([z.string(), z.array(z.string())]),
  explanation: z.string().optional().default(''),
});

export const GeneratedQuestionSchema = z.object({
  id: z.string().min(1).optional(),
  type: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string()).optional(),
  correctAnswer: z.union([z.string(), z.array(z.string()), z.number()]).transform((v) =>
    typeof v === 'number' ? String(v) : v
  ),
  explanation: z.string().default(''),
  reasoning: z.string().optional(),
  difficulty: z.string().default('medium'),
  bloomLevel: z.string().default('understand'),
  sourceChunks: z.array(z.string()).default([]),
  subQuestions: z.array(SubQuestionSchema).optional(),
  steps: z.array(z.string()).optional(),
  diagramRef: z
    .object({
      placeholder: z.boolean().default(true),
      description: z.string().optional(),
      caption: z.string().optional(),
    })
    .optional(),
  matrix: z
    .object({
      listA: z.array(z.string()),
      listB: z.array(z.string()),
    })
    .optional(),
  quality: z
    .object({
      citationScore: z.number().optional(),
      hallucinationRisk: z.enum(['low', 'medium', 'high']).optional(),
      difficultyMatch: z.boolean().optional(),
      issues: z.array(z.string()).optional(),
    })
    .optional(),
  metadata: z
    .object({
      courseId: z.string().optional(),
      subjectId: z.string().nullable().optional(),
      topicId: z.string().nullable().optional(),
    })
    .optional(),
});

export const FeedbackRequestSchema = z.object({
  questionId: z.string().min(1),
  testId: z.string().optional(),
  rating: z.number().int().min(1).max(5).optional(),
  thumbs: z.enum(['up', 'down']).optional(),
  comment: z.string().max(1000).optional(),
  issueType: z.enum(['accurate', 'ambiguous', 'incorrect_answer', 'off_syllabus', 'other']).optional(),
  citationAccurate: z.boolean().optional(),
  difficultyAccurate: z.boolean().optional(),
});

export const BatchGenerateRequestSchema = z.object({
  requests: z.array(GenerateQuestionsRequestSchema).min(1).max(20),
  concurrency: z.number().int().min(1).max(5).optional(),
  stream: z.boolean().optional(),
});

export const RefineQuestionRequestSchema = z.object({
  courseId: z.string().min(1),
  subjectIds: z.array(z.string().min(1)).optional(),
  topicIds: z.array(z.string().min(1)).optional(),
  query: z.string().optional(),
  question: GeneratedQuestionSchema,
  feedback: z.string().min(1, 'feedback is required').max(2000),
});

export const VariationsRequestSchema = z.object({
  courseId: z.string().min(1),
  subjectIds: z.array(z.string().min(1)).optional(),
  topicIds: z.array(z.string().min(1)).optional(),
  query: z.string().optional(),
  question: GeneratedQuestionSchema,
  count: z.number().int().min(1).max(5).default(3),
});

export const ValidateQuestionRequestSchema = z.object({
  courseId: z.string().min(1).optional(),
  question: GeneratedQuestionSchema,
  contextChunks: z
    .array(
      z.object({
        id: z.string(),
        content: z.string(),
      })
    )
    .optional(),
  targetDifficulty: DifficultyEnum.optional(),
  targetBloomLevel: BloomLevelEnum.optional(),
  useLlm: z.boolean().optional().default(false),
});
