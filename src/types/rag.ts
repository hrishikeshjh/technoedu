export type QuestionType =
  | 'mcq'
  | 'ar'
  | 'match'
  | 'fill'
  | 'short'
  | 'long'
  | 'case'
  | 'case_study'
  | 'numerical'
  | 'diagram';

export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export type DifficultyFilter = DifficultyLevel | 'mixed';

export type BloomLevel =
  | 'remember'
  | 'understand'
  | 'apply'
  | 'analyze'
  | 'evaluate'
  | 'create';

export type HallucinationRisk = 'low' | 'medium' | 'high';

export interface QuestionQuality {
  citationScore?: number;
  hallucinationRisk?: HallucinationRisk;
  difficultyMatch?: boolean;
  issues?: string[];
}

export interface SubQuestion {
  id: string;
  question: string;
  options?: string[];
  correctAnswer: string | string[];
  explanation?: string;
}

export interface QuestionMatrix {
  listA: string[];
  listB: string[];
}

export interface GeneratedQuestion {
  id: string;
  type: QuestionType;
  question: string;
  options?: string[];
  correctAnswer: string | string[];
  explanation: string;
  reasoning?: string;
  difficulty: DifficultyLevel;
  bloomLevel: BloomLevel;
  sourceChunks: string[];
  subQuestions?: SubQuestion[];
  steps?: string[];
  matrix?: QuestionMatrix;
  diagramRef?: {
    placeholder?: boolean;
    description?: string;
    caption?: string;
  };
  quality?: QuestionQuality;
  metadata: {
    courseId: string;
    subjectId?: string | null;
    topicId?: string | null;
    subjectName?: string | null;
    topicName?: string | null;
  };
  hallucinationRisk?: HallucinationRisk;
  difficultyMatch?: boolean;
}

export interface MockTest {
  id: string;
  courseId: string;
  title?: string;
  questions: GeneratedQuestion[];
  createdAt: string;
  durationMinutes?: number;
  metadata: {
    totalQuestions: number;
    difficulty: string;
    bloomLevels: string[];
    subjectIds?: string[];
    topicIds?: string[];
    questionTypes?: string[];
  };
}

export interface MockTestSummary {
  id: string;
  courseId: string;
  courseName?: string;
  title: string;
  totalQuestions: number;
  difficulty: string;
  bloomLevels: string[];
  durationMinutes: number;
  createdAt: string;
  attemptCount: number;
  latestScore: number | null;
  latestAccuracy: number | null;
  lastAttemptedAt: string | null;
  status: 'not_started' | 'completed';
}

export interface QuestionResult {
  questionId: string;
  question: GeneratedQuestion;
  userAnswer: string | string[] | null;
  correctAnswer: string | string[];
  isCorrect: boolean;
  isAttempted: boolean;
  timeSpentSeconds: number;
  flagged?: boolean;
}

export interface BreakdownStat {
  correct: number;
  total: number;
}

export interface TestResults {
  testId: string;
  courseId: string;
  title?: string;
  score: number;
  totalQuestions: number;
  correctCount: number;
  incorrectCount?: number;
  unansweredCount?: number;
  accuracyPercent?: number;
  timeSpent: number;
  submittedAt?: string;
  bySubject: Record<string, BreakdownStat>;
  byType: Record<string, BreakdownStat>;
  byDifficulty: Record<string, BreakdownStat>;
  questionResults: QuestionResult[];
}

export interface ProgressEvent {
  type: 'start' | 'retrieval' | 'progress' | 'question' | 'complete' | 'cancelled' | 'error';
  testId?: string;
  progress?: number;
  generated?: number;
  total?: number;
  question?: GeneratedQuestion;
  questions?: GeneratedQuestion[];
  metadata?: Record<string, any>;
  error?: string;
  message?: string;
}

export interface GenerateParams {
  courseId: string;
  subjectIds?: string[];
  topicIds?: string[];
  query?: string;
  questionTypes: QuestionType[];
  count: number;
  difficulty: DifficultyFilter;
  bloomLevel?: BloomLevel;
  previousQuestionIds?: string[];
  selfConsistency?: boolean;
  stream?: boolean;
}

export interface BatchGenerateParams {
  requests: GenerateParams[];
  concurrency?: number;
  stream?: boolean;
}

export interface BatchResult {
  batchId: string;
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{
    index: number;
    success: boolean;
    testId?: string;
    questions?: GeneratedQuestion[];
    error?: string;
  }>;
}

export interface ValidationResult {
  valid: boolean;
  overallScore: number;
  schemaValid: boolean;
  citations: {
    valid: boolean;
    validIds: string[];
    invalidIds: string[];
    overlapScore: number;
  };
  hallucination: {
    passed: boolean;
    hallucinationRisk: HallucinationRisk;
    groundingScore: number;
  };
  difficulty: {
    calibrated: boolean;
    score: number;
  };
  issues: string[];
}

export interface SearchParams {
  q?: string;
  courseId?: string;
  subjectId?: string;
  topicId?: string;
  difficulty?: string;
  topK?: number;
  includeFacets?: boolean;
}

export interface RagChunkDetail {
  id: string;
  content: string;
  source: string;
  courseId: string;
  subjectId?: string | null;
  topicId?: string | null;
  chapter?: string | null;
  difficulty?: string | null;
  tags?: string[];
  url?: string | null;
  score?: number;
}

export interface TopicTreeTopic {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  documentCount: number;
}

export interface TopicTreeSubject {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  documentCount: number;
  topics: TopicTreeTopic[];
}

export interface SearchResult {
  courseId: string;
  query: string;
  total: number;
  results: RagChunkDetail[];
  facets?: {
    subjects: TopicTreeSubject[];
    totalDocuments: number;
  };
}

export interface RagMetrics {
  sinceHours: number;
  totalRequests: number;
  avgLatencyMs: number;
  cacheHitRate: number;
  errorRate: number;
  feedbackSummary?: {
    total: number;
    thumbsUp: number;
    thumbsDown: number;
    avgRating: number | null;
  };
}
