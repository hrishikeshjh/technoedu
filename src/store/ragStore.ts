import { create } from 'zustand';
import {
  createTest,
  deleteTest,
  generateQuestionsStream,
  getHistory,
  getResults,
  getTest,
  registerQuestionsInCache,
  submitTestAttempt,
} from '../lib/ragApi';
import type {
  GeneratedQuestion,
  GenerateParams,
  MockTest,
  MockTestSummary,
  TestResults,
} from '../types/rag';

const DRAFT_PREFIX = 'technoedu_rag_draft_';
const LOCAL_TEST_PREFIX = 'technoedu_rag_test_';

interface SavedDraft {
  userAnswers: Record<string, string | string[]>;
  flaggedQuestions: Record<string, boolean>;
  questionTimeSpent: Record<string, number>;
  timeRemaining: number;
  currentQuestionIndex: number;
  updatedAt: string;
}

function loadDraft(testId: string): SavedDraft | null {
  try {
    const raw = localStorage.getItem(`${DRAFT_PREFIX}${testId}`);
    if (!raw) return null;
    return JSON.parse(raw) as SavedDraft;
  } catch {
    return null;
  }
}

function saveDraft(testId: string, draft: SavedDraft) {
  try {
    localStorage.setItem(`${DRAFT_PREFIX}${testId}`, JSON.stringify(draft));
  } catch {
    // Ignore quota errors
  }
}

function clearDraft(testId: string) {
  try {
    localStorage.removeItem(`${DRAFT_PREFIX}${testId}`);
  } catch {
    // Ignore
  }
}

function saveLocalTestCache(test: MockTest) {
  try {
    localStorage.setItem(`${LOCAL_TEST_PREFIX}${test.id}`, JSON.stringify(test));
  } catch {
    // Ignore
  }
}

function loadLocalTestCache(testId: string): MockTest | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_TEST_PREFIX}${testId}`);
    return raw ? (JSON.parse(raw) as MockTest) : null;
  } catch {
    return null;
  }
}

export interface RagState {
  // Generation
  isGenerating: boolean;
  generationProgress: number; // 0-100
  generationTotalRequested: number;
  generationStatus: string;
  generationError: string | null;
  generationWarning: string | null;
  lastGenerationParams: GenerateParams | null;
  generatedQuestions: GeneratedQuestion[];
  currentTestId: string | null;

  // Taking test
  activeTest: MockTest | null;
  isLoadingTest: boolean;
  testError: string | null;
  currentQuestionIndex: number;
  userAnswers: Record<string, string | string[]>;
  flaggedQuestions: Record<string, boolean>;
  questionTimeSpent: Record<string, number>;
  timeRemaining: number; // seconds
  initialDurationSeconds: number;
  isSubmittingTest: boolean;

  // Results & History
  lastResults: TestResults | null;
  testHistory: MockTestSummary[];
  isLoadingHistory: boolean;

  // Internal controller reference
  _abortController: AbortController | null;

  // Actions
  startGeneration: (params: GenerateParams) => Promise<void>;
  cancelGeneration: () => void;
  setGenerationProgress: (progress: number) => void;
  addGeneratedQuestion: (q: GeneratedQuestion) => void;
  updateQuestion: (id: string, updates: Partial<GeneratedQuestion>) => void;
  deleteQuestion: (id: string) => void;
  clearGeneratedQuestions: () => void;
  createTestFromGenerated: (options?: {
    title?: string;
    durationMinutes?: number;
    courseId?: string;
  }) => Promise<MockTest>;
  startTest: (testId: string, providedTest?: MockTest) => Promise<MockTest | null>;
  answerQuestion: (questionId: string, answer: string | string[]) => void;
  toggleFlagQuestion: (questionId: string) => void;
  goToQuestion: (index: number) => void;
  nextQuestion: () => void;
  prevQuestion: () => void;
  tickTimer: () => void;
  submitTest: () => Promise<TestResults>;
  loadHistory: (courseId?: string) => Promise<MockTestSummary[]>;
  removeTestFromHistory: (testId: string) => Promise<void>;
  loadResults: (testId: string) => Promise<TestResults | null>;
}

export const useRagStore = create<RagState>((set, get) => ({
  isGenerating: false,
  generationProgress: 0,
  generationTotalRequested: 0,
  generationStatus: '',
  generationError: null,
  generationWarning: null,
  lastGenerationParams: null,
  generatedQuestions: [],
  currentTestId: null,

  activeTest: null,
  isLoadingTest: false,
  testError: null,
  currentQuestionIndex: 0,
  userAnswers: {},
  flaggedQuestions: {},
  questionTimeSpent: {},
  timeRemaining: 90 * 60,
  initialDurationSeconds: 90 * 60,
  isSubmittingTest: false,

  lastResults: null,
  testHistory: [],
  isLoadingHistory: false,

  _abortController: null,

  startGeneration: async (params: GenerateParams) => {
    const prevController = get()._abortController;
    if (prevController) {
      prevController.abort();
    }

    const controller = new AbortController();
    set({
      isGenerating: true,
      generationProgress: 0,
      generationTotalRequested: params.count,
      generationStatus: 'Retrieving relevant study materials...',
      generationError: null,
      generationWarning: null,
      lastGenerationParams: params,
      generatedQuestions: [],
      currentTestId: null,
      _abortController: controller,
    });

    try {
      for await (const event of generateQuestionsStream(params, { signal: controller.signal })) {
        if (controller.signal.aborted) break;

        if (event.type === 'start') {
          set({
            currentTestId: event.testId || null,
            generationStatus: 'Searching indexed course notes & textbooks...',
            generationProgress: 5,
          });
        } else if (event.type === 'retrieval') {
          const count = event.metadata?.finalCount ?? event.metadata?.chunksRetrieved ?? 0;
          set({
            generationStatus: `Found ${count} grounded context passages. Generating questions...`,
            generationProgress: 12,
          });
        } else if (event.type === 'question' && event.question) {
          const existing = get().generatedQuestions;
          const alreadyExists = existing.some((q) => q.id === event.question!.id);
          const nextQuestions = alreadyExists ? existing : [...existing, event.question];
          const computedPct = Math.min(
            99,
            Math.max(
              get().generationProgress,
              Math.round((nextQuestions.length / Math.max(1, params.count)) * 100)
            )
          );
          set({
            generatedQuestions: nextQuestions,
            generationProgress: computedPct,
            generationStatus: `Generated ${nextQuestions.length} of ${params.count} questions...`,
          });
        } else if (event.type === 'progress' && typeof event.progress === 'number') {
          set({
            generationProgress: Math.max(get().generationProgress, event.progress),
            generationStatus:
              event.generated && event.total
                ? `Generated ${event.generated} of ${event.total} questions...`
                : get().generationStatus,
          });
        } else if (event.type === 'complete') {
          const finalQuestions =
            event.questions && event.questions.length > 0
              ? event.questions
              : get().generatedQuestions;
          registerQuestionsInCache(finalQuestions);
          const warning = event.metadata?.warning || null;
          set({
            isGenerating: false,
            generationProgress: 100,
            generatedQuestions: finalQuestions,
            currentTestId: event.testId || get().currentTestId,
            generationWarning: warning,
            generationStatus:
              finalQuestions.length > 0
                ? `Completed ${finalQuestions.length} verified questions.`
                : warning || 'No questions were generated for the selected filters.',
            _abortController: null,
          });
        } else if (event.type === 'cancelled') {
          set({
            isGenerating: false,
            generationStatus: `Cancelled (${get().generatedQuestions.length} questions kept).`,
            _abortController: null,
          });
        } else if (event.type === 'error') {
          set({
            isGenerating: false,
            generationError: event.error || 'Question generation failed.',
            generationStatus: 'Generation interrupted.',
            _abortController: null,
          });
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        set({
          isGenerating: false,
          generationStatus: `Generation cancelled (${get().generatedQuestions.length} questions kept).`,
          _abortController: null,
        });
        return;
      }
      set({
        isGenerating: false,
        generationError: err?.message || 'Unable to generate questions right now.',
        generationStatus: 'Error during generation.',
        _abortController: null,
      });
    }
  },

  cancelGeneration: () => {
    const controller = get()._abortController;
    if (controller) {
      controller.abort();
    }
    set({
      isGenerating: false,
      _abortController: null,
      generationStatus: `Generation cancelled (${get().generatedQuestions.length} questions kept).`,
    });
  },

  setGenerationProgress: (progress: number) => set({ generationProgress: progress }),

  addGeneratedQuestion: (q: GeneratedQuestion) => {
    registerQuestionsInCache([q]);
    set((state) => ({
      generatedQuestions: [...state.generatedQuestions, q],
    }));
  },

  updateQuestion: (id: string, updates: Partial<GeneratedQuestion>) => {
    set((state) => {
      const next = state.generatedQuestions.map((q) =>
        q.id === id ? { ...q, ...updates } : q
      );
      registerQuestionsInCache(next);
      return { generatedQuestions: next };
    });
  },

  deleteQuestion: (id: string) => {
    set((state) => ({
      generatedQuestions: state.generatedQuestions.filter((q) => q.id !== id),
    }));
  },

  clearGeneratedQuestions: () =>
    set({
      generatedQuestions: [],
      generationProgress: 0,
      generationStatus: '',
      generationError: null,
      generationWarning: null,
      currentTestId: null,
    }),

  createTestFromGenerated: async (options) => {
    const { generatedQuestions, currentTestId, lastGenerationParams } = get();
    if (generatedQuestions.length === 0) {
      throw new Error('Generate or add at least one question before creating a test.');
    }
    const courseId =
      options?.courseId ||
      lastGenerationParams?.courseId ||
      generatedQuestions[0]?.metadata?.courseId ||
      'ugc-net';
    const durationMinutes =
      options?.durationMinutes || Math.max(15, Math.min(180, generatedQuestions.length * 2));

    const test = await createTest({
      id: currentTestId || undefined,
      courseId,
      title: options?.title,
      questions: generatedQuestions,
      durationMinutes,
      metadata: {
        totalQuestions: generatedQuestions.length,
        difficulty: lastGenerationParams?.difficulty || 'mixed',
        bloomLevels: Array.from(new Set(generatedQuestions.map((q) => q.bloomLevel))),
        subjectIds: lastGenerationParams?.subjectIds || [],
        topicIds: lastGenerationParams?.topicIds || [],
        questionTypes: lastGenerationParams?.questionTypes || [],
      },
    });

    saveLocalTestCache(test);
    set({ currentTestId: test.id, activeTest: test });
    return test;
  },

  startTest: async (testId: string, providedTest?: MockTest) => {
    set({ isLoadingTest: true, testError: null });
    try {
      let test = providedTest || null;
      if (!test) {
        try {
          test = await getTest(testId);
        } catch (apiErr) {
          const cached = loadLocalTestCache(testId);
          if (!cached) throw apiErr;
          test = cached;
        }
      }

      if (!test) {
        set({ isLoadingTest: false, testError: 'Mock test not found.' });
        return null;
      }

      saveLocalTestCache(test);
      registerQuestionsInCache(test.questions || []);

      const durationSeconds = (test.durationMinutes || 90) * 60;
      const draft = loadDraft(testId);

      set({
        activeTest: test,
        currentTestId: test.id,
        isLoadingTest: false,
        testError: null,
        initialDurationSeconds: durationSeconds,
        currentQuestionIndex:
          draft && draft.currentQuestionIndex < test.questions.length
            ? draft.currentQuestionIndex
            : 0,
        userAnswers: draft?.userAnswers || {},
        flaggedQuestions: draft?.flaggedQuestions || {},
        questionTimeSpent: draft?.questionTimeSpent || {},
        timeRemaining:
          draft && draft.timeRemaining > 0 && draft.timeRemaining <= durationSeconds
            ? draft.timeRemaining
            : durationSeconds,
      });

      return test;
    } catch (err: any) {
      set({
        isLoadingTest: false,
        testError: err?.message || 'Failed to load mock test.',
      });
      return null;
    }
  },

  answerQuestion: (questionId: string, answer: string | string[]) => {
    set((state) => {
      const nextAnswers = { ...state.userAnswers, [questionId]: answer };
      if (state.currentTestId) {
        saveDraft(state.currentTestId, {
          userAnswers: nextAnswers,
          flaggedQuestions: state.flaggedQuestions,
          questionTimeSpent: state.questionTimeSpent,
          timeRemaining: state.timeRemaining,
          currentQuestionIndex: state.currentQuestionIndex,
          updatedAt: new Date().toISOString(),
        });
      }
      return { userAnswers: nextAnswers };
    });
  },

  toggleFlagQuestion: (questionId: string) => {
    set((state) => {
      const nextFlags = {
        ...state.flaggedQuestions,
        [questionId]: !state.flaggedQuestions[questionId],
      };
      if (state.currentTestId) {
        saveDraft(state.currentTestId, {
          userAnswers: state.userAnswers,
          flaggedQuestions: nextFlags,
          questionTimeSpent: state.questionTimeSpent,
          timeRemaining: state.timeRemaining,
          currentQuestionIndex: state.currentQuestionIndex,
          updatedAt: new Date().toISOString(),
        });
      }
      return { flaggedQuestions: nextFlags };
    });
  },

  goToQuestion: (index: number) => {
    set((state) => {
      const total = state.activeTest?.questions.length || 0;
      if (total === 0) return state;
      const clamped = Math.max(0, Math.min(total - 1, index));
      if (state.currentTestId) {
        saveDraft(state.currentTestId, {
          userAnswers: state.userAnswers,
          flaggedQuestions: state.flaggedQuestions,
          questionTimeSpent: state.questionTimeSpent,
          timeRemaining: state.timeRemaining,
          currentQuestionIndex: clamped,
          updatedAt: new Date().toISOString(),
        });
      }
      return { currentQuestionIndex: clamped };
    });
  },

  nextQuestion: () => {
    const { currentQuestionIndex, activeTest, goToQuestion } = get();
    const total = activeTest?.questions.length || 0;
    if (currentQuestionIndex < total - 1) {
      goToQuestion(currentQuestionIndex + 1);
    }
  },

  prevQuestion: () => {
    const { currentQuestionIndex, goToQuestion } = get();
    if (currentQuestionIndex > 0) {
      goToQuestion(currentQuestionIndex - 1);
    }
  },

  tickTimer: () => {
    set((state) => {
      if (!state.activeTest) return state;
      const nextRemaining = Math.max(0, state.timeRemaining - 1);
      const currentQ = state.activeTest.questions[state.currentQuestionIndex];
      const nextTimeSpent = { ...state.questionTimeSpent };
      if (currentQ?.id) {
        nextTimeSpent[currentQ.id] = (nextTimeSpent[currentQ.id] || 0) + 1;
      }

      if (state.currentTestId && nextRemaining % 5 === 0) {
        saveDraft(state.currentTestId, {
          userAnswers: state.userAnswers,
          flaggedQuestions: state.flaggedQuestions,
          questionTimeSpent: nextTimeSpent,
          timeRemaining: nextRemaining,
          currentQuestionIndex: state.currentQuestionIndex,
          updatedAt: new Date().toISOString(),
        });
      }
      return {
        timeRemaining: nextRemaining,
        questionTimeSpent: nextTimeSpent,
      };
    });
  },

  submitTest: async () => {
    const {
      activeTest,
      currentTestId,
      userAnswers,
      flaggedQuestions,
      questionTimeSpent,
      initialDurationSeconds,
      timeRemaining,
    } = get();

    const testId = activeTest?.id || currentTestId;
    if (!testId) {
      throw new Error('No active test to submit.');
    }

    const totalTimeSpent = Math.max(0, initialDurationSeconds - timeRemaining);
    const flaggedIds = Object.entries(flaggedQuestions)
      .filter(([, flagged]) => flagged)
      .map(([id]) => id);

    set({ isSubmittingTest: true });
    try {
      const results = await submitTestAttempt(testId, {
        answers: userAnswers,
        timeSpent: totalTimeSpent,
        perQuestionTime: questionTimeSpent,
        flaggedIds,
      });
      clearDraft(testId);
      set({ lastResults: results, isSubmittingTest: false });
      return results;
    } catch (err) {
      set({ isSubmittingTest: false });
      throw err;
    }
  },

  loadHistory: async (courseId?: string) => {
    set({ isLoadingHistory: true });
    try {
      const history = await getHistory(courseId);
      set({ testHistory: history, isLoadingHistory: false });
      return history;
    } catch {
      set({ isLoadingHistory: false });
      return [];
    }
  },

  removeTestFromHistory: async (testId: string) => {
    await deleteTest(testId);
    clearDraft(testId);
    set((state) => ({
      testHistory: state.testHistory.filter((t) => t.id !== testId),
    }));
  },

  loadResults: async (testId: string) => {
    try {
      const results = await getResults(testId);
      set({ lastResults: results });
      return results;
    } catch {
      return null;
    }
  },
}));
