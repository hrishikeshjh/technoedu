import { getApiUrl, parseJsonResponse } from './apiClient';
import { getStoredToken } from '../context/AuthContext';
import type {
  BatchGenerateParams,
  BatchResult,
  GeneratedQuestion,
  GenerateParams,
  MockTest,
  MockTestSummary,
  ProgressEvent,
  QuestionType,
  RagChunkDetail,
  RagMetrics,
  SearchParams,
  SearchResult,
  TestResults,
  TopicTreeSubject,
  ValidationResult,
} from '../types/rag';

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(extra || {}),
  };
  const token = getStoredToken();
  if (token && token !== 'cookie-session') {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

function mapQuestionTypeForBackend(t: QuestionType): string {
  return t === 'case' ? 'case_study' : t;
}

export function normalizeGeneratedQuestion(raw: any): GeneratedQuestion {
  const quality = raw?.quality || {};
  return {
    ...raw,
    id: raw?.id || `q_${Math.random().toString(36).slice(2, 10)}`,
    type: (raw?.type || 'mcq') as QuestionType,
    question: raw?.question || '',
    options: Array.isArray(raw?.options) ? raw.options : undefined,
    correctAnswer: raw?.correctAnswer ?? '',
    explanation: raw?.explanation || '',
    difficulty: raw?.difficulty || 'medium',
    bloomLevel: raw?.bloomLevel || 'understand',
    sourceChunks: Array.isArray(raw?.sourceChunks) ? raw.sourceChunks : [],
    metadata: {
      courseId: raw?.metadata?.courseId || '',
      subjectId: raw?.metadata?.subjectId ?? null,
      topicId: raw?.metadata?.topicId ?? null,
      subjectName: raw?.metadata?.subjectName ?? null,
      topicName: raw?.metadata?.topicName ?? null,
    },
    quality,
    hallucinationRisk: raw?.hallucinationRisk ?? quality?.hallucinationRisk,
    difficultyMatch: raw?.difficultyMatch ?? quality?.difficultyMatch,
  };
}

// Local registry so refineQuestion(id, feedback) & getVariations(id, count) work with either an ID or a question object
const questionCache = new Map<string, GeneratedQuestion>();

export function registerQuestionsInCache(questions: GeneratedQuestion[]) {
  for (const q of questions) {
    if (q?.id) questionCache.set(q.id, q);
  }
}

async function resolveQuestionArg(
  questionOrId: string | GeneratedQuestion
): Promise<GeneratedQuestion> {
  if (typeof questionOrId !== 'string') {
    registerQuestionsInCache([questionOrId]);
    return questionOrId;
  }
  const cached = questionCache.get(questionOrId);
  if (cached) return cached;
  throw new Error(`Question "${questionOrId}" not found in active session cache.`);
}

/**
 * Parses an SSE stream (text/event-stream) and yields typed ProgressEvents.
 */
export async function* generateQuestionsStream(
  params: GenerateParams,
  options?: { signal?: AbortSignal }
): AsyncGenerator<ProgressEvent> {
  const payload = {
    ...params,
    questionTypes: params.questionTypes.map(mapQuestionTypeForBackend),
    stream: true,
  };

  const res = await fetch(getApiUrl('/api/rag/generate-questions'), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders({ Accept: 'text/event-stream' }),
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData?.error || `Generation failed (HTTP ${res.status})`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    const json = await parseJsonResponse<any>(res);
    const questions = (json.questions || []).map(normalizeGeneratedQuestion);
    registerQuestionsInCache(questions);
    for (let i = 0; i < questions.length; i++) {
      yield {
        type: 'question',
        testId: json.testId,
        question: questions[i],
        progress: Math.round(((i + 1) / Math.max(1, questions.length)) * 100),
      };
    }
    yield {
      type: 'complete',
      testId: json.testId,
      questions,
      metadata: json.metadata,
      progress: 100,
    };
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const parseSseBlock = (block: string): ProgressEvent | null => {
    const lines = block.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return null;
    const rawData = dataLines.join('\n');
    let parsed: any = {};
    try {
      parsed = JSON.parse(rawData);
    } catch {
      parsed = { message: rawData };
    }

    if (eventName === 'question' && parsed.question) {
      const q = normalizeGeneratedQuestion(parsed.question);
      registerQuestionsInCache([q]);
      return {
        type: 'question',
        testId: parsed.testId,
        question: q,
      };
    }

    if (eventName === 'progress') {
      return {
        type: 'progress',
        testId: parsed.testId,
        progress: parsed.percent ?? parsed.progress ?? 0,
        generated: parsed.generated,
        total: parsed.total,
      };
    }

    if (eventName === 'complete') {
      const questions = Array.isArray(parsed.questions)
        ? parsed.questions.map(normalizeGeneratedQuestion)
        : [];
      registerQuestionsInCache(questions);
      return {
        type: 'complete',
        testId: parsed.testId,
        questions,
        metadata: parsed.metadata,
        progress: 100,
      };
    }

    if (eventName === 'error') {
      return {
        type: 'error',
        error: parsed.error || parsed.message || 'Streaming generation failed',
      };
    }

    if (eventName === 'cancelled') {
      return {
        type: 'cancelled',
        testId: parsed.testId,
        questions: Array.isArray(parsed.questions)
          ? parsed.questions.map(normalizeGeneratedQuestion)
          : undefined,
        message: parsed.message || 'Generation cancelled',
      };
    }

    if (eventName === 'start' || eventName === 'retrieval') {
      return {
        type: eventName,
        testId: parsed.testId,
        total: parsed.totalRequested,
        metadata: parsed,
      };
    }

    return null;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';

      for (const block of blocks) {
        if (!block.trim()) continue;
        const evt = parseSseBlock(block);
        if (evt) yield evt;
      }
    }

    if (buffer.trim()) {
      const evt = parseSseBlock(buffer);
      if (evt) yield evt;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function generateQuestionsBatch(params: BatchGenerateParams): Promise<BatchResult> {
  const payload = {
    ...params,
    requests: params.requests.map((r) => ({
      ...r,
      questionTypes: r.questionTypes.map(mapQuestionTypeForBackend),
    })),
  };

  const res = await fetch(getApiUrl('/api/rag/generate-questions/batch'), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify(payload),
  });

  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Batch question generation failed');
  }

  return {
    batchId: data.batchId,
    total: data.total,
    succeeded: data.succeeded,
    failed: data.failed,
    results: (data.results || []).map((item: any) => ({
      ...item,
      questions: Array.isArray(item.questions)
        ? item.questions.map(normalizeGeneratedQuestion)
        : undefined,
    })),
  };
}

export async function refineQuestion(
  questionOrId: string | GeneratedQuestion,
  feedback: string,
  context?: { courseId?: string; subjectIds?: string[]; topicIds?: string[]; query?: string }
): Promise<GeneratedQuestion> {
  const question = await resolveQuestionArg(questionOrId);
  const courseId = context?.courseId || question.metadata?.courseId || 'ugc-net';

  const res = await fetch(getApiUrl('/api/rag/refine-question'), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify({
      courseId,
      subjectIds: context?.subjectIds,
      topicIds: context?.topicIds,
      query: context?.query,
      question: {
        ...question,
        type: mapQuestionTypeForBackend(question.type),
      },
      feedback,
    }),
  });

  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to refine question');
  }

  const normalized = normalizeGeneratedQuestion({
    ...data.question,
    quality: data.validation
      ? {
          citationScore: data.validation.citations?.overlapScore,
          hallucinationRisk: data.validation.hallucination?.hallucinationRisk,
          difficultyMatch: data.validation.difficulty?.calibrated,
          issues: data.validation.issues,
        }
      : data.question?.quality,
  });
  registerQuestionsInCache([normalized]);
  return normalized;
}

export async function getVariations(
  questionOrId: string | GeneratedQuestion,
  count: number = 3,
  context?: { courseId?: string; subjectIds?: string[]; topicIds?: string[]; query?: string }
): Promise<GeneratedQuestion[]> {
  const question = await resolveQuestionArg(questionOrId);
  const courseId = context?.courseId || question.metadata?.courseId || 'ugc-net';

  const res = await fetch(getApiUrl('/api/rag/variations'), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify({
      courseId,
      subjectIds: context?.subjectIds,
      topicIds: context?.topicIds,
      query: context?.query,
      question: {
        ...question,
        type: mapQuestionTypeForBackend(question.type),
      },
      count: Math.max(1, Math.min(5, count)),
    }),
  });

  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to generate variations');
  }

  const variations = (data.variations || []).map(normalizeGeneratedQuestion);
  registerQuestionsInCache(variations);
  return variations;
}

export async function validateQuestion(question: GeneratedQuestion): Promise<ValidationResult> {
  const res = await fetch(getApiUrl('/api/rag/validate-question'), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify({
      courseId: question.metadata?.courseId || undefined,
      question: {
        ...question,
        type: mapQuestionTypeForBackend(question.type),
      },
    }),
  });

  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to validate question');
  }
  return data.validation as ValidationResult;
}

export async function searchStudyMaterials(params: SearchParams): Promise<SearchResult> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.courseId) qs.set('courseId', params.courseId);
  if (params.subjectId) qs.set('subjectId', params.subjectId);
  if (params.topicId) qs.set('topicId', params.topicId);
  if (params.difficulty) qs.set('difficulty', params.difficulty);
  if (params.topK) qs.set('topK', String(params.topK));
  if (params.includeFacets) qs.set('facets', 'true');

  const res = await fetch(getApiUrl(`/api/rag/search?${qs.toString()}`), {
    method: 'GET',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });

  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Study material search failed');
  }
  return {
    courseId: data.courseId,
    query: data.query || '',
    total: data.total || 0,
    results: data.results || [],
    facets: data.facets,
  };
}

export async function getTopicTreeFacets(
  courseId: string
): Promise<{ subjects: TopicTreeSubject[]; totalDocuments: number }> {
  const result = await searchStudyMaterials({ courseId, includeFacets: true });
  return result.facets || { subjects: [], totalDocuments: 0 };
}

export async function getChunkDetails(chunkIds: string[]): Promise<RagChunkDetail[]> {
  if (!chunkIds || chunkIds.length === 0) return [];
  const qs = new URLSearchParams({ ids: chunkIds.join(',') });
  const res = await fetch(getApiUrl(`/api/rag/chunks?${qs.toString()}`), {
    method: 'GET',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to load citation chunks');
  }
  return data.chunks || [];
}

export async function getMetrics(sinceHours = 24): Promise<RagMetrics> {
  const res = await fetch(getApiUrl(`/api/rag/metrics?sinceHours=${sinceHours}`), {
    method: 'GET',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to fetch RAG metrics');
  }
  return data.metrics as RagMetrics;
}

export async function submitFeedback(
  questionId: string,
  rating: 'up' | 'down',
  comment?: string,
  extras?: {
    testId?: string;
    issueType?: 'accurate' | 'ambiguous' | 'incorrect_answer' | 'off_syllabus' | 'other';
    citationAccurate?: boolean;
    difficultyAccurate?: boolean;
  }
): Promise<void> {
  const res = await fetch(getApiUrl('/api/rag/feedback'), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify({
      questionId,
      thumbs: rating,
      rating: rating === 'up' ? 5 : 2,
      comment: comment?.trim() || undefined,
      ...(extras || {}),
    }),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to submit feedback');
  }
}

export async function createTest(payload: {
  id?: string;
  courseId: string;
  title?: string;
  questions: GeneratedQuestion[];
  metadata?: Record<string, any>;
  durationMinutes?: number;
}): Promise<MockTest> {
  const res = await fetch(getApiUrl('/api/rag/tests'), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to save mock test');
  }
  const test = data.test as MockTest;
  registerQuestionsInCache(test.questions || []);
  return test;
}

export async function getHistory(courseId?: string): Promise<MockTestSummary[]> {
  const qs = courseId ? `?courseId=${encodeURIComponent(courseId)}` : '';
  const res = await fetch(getApiUrl(`/api/rag/tests${qs}`), {
    method: 'GET',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to load mock test history');
  }
  return (data.tests || []) as MockTestSummary[];
}

export async function getTest(testId: string): Promise<MockTest> {
  const res = await fetch(getApiUrl(`/api/rag/tests/${encodeURIComponent(testId)}`), {
    method: 'GET',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to load mock test');
  }
  const test = data.test as MockTest;
  test.questions = (test.questions || []).map(normalizeGeneratedQuestion);
  registerQuestionsInCache(test.questions);
  return test;
}

export async function deleteTest(testId: string): Promise<void> {
  const res = await fetch(getApiUrl(`/api/rag/tests/${encodeURIComponent(testId)}`), {
    method: 'DELETE',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to delete mock test');
  }
}

export async function submitTestAttempt(
  testId: string,
  payload: {
    answers: Record<string, string | string[]>;
    timeSpent: number;
    perQuestionTime?: Record<string, number>;
    flaggedIds?: string[];
  }
): Promise<TestResults> {
  const res = await fetch(getApiUrl(`/api/rag/tests/${encodeURIComponent(testId)}/submit`), {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to submit mock test');
  }
  return data.results as TestResults;
}

export async function getResults(testId: string): Promise<TestResults> {
  const res = await fetch(getApiUrl(`/api/rag/tests/${encodeURIComponent(testId)}/results`), {
    method: 'GET',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  const data = await parseJsonResponse<any>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to load mock test results');
  }
  return data.results as TestResults;
}
