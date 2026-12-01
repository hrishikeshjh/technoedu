import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  LayoutGrid,
  Loader2,
  Send,
} from 'lucide-react';
import { useRagStore } from '../../store/ragStore';
import { ModalContainer } from '../common/InteractiveUI';
import { QualityBadges } from './QualityBadges';

interface MockTestRunnerProps {
  testId: string;
}

function formatTimer(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const MockTestRunner: React.FC<MockTestRunnerProps> = ({ testId }) => {
  const navigate = useNavigate();
  const {
    activeTest,
    isLoadingTest,
    testError,
    currentQuestionIndex,
    userAnswers,
    flaggedQuestions,
    timeRemaining,
    isSubmittingTest,
    startTest,
    answerQuestion,
    toggleFlagQuestion,
    goToQuestion,
    nextQuestion,
    prevQuestion,
    tickTimer,
    submitTest,
  } = useRagStore();

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showMobilePalette, setShowMobilePalette] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (testId) {
      startTest(testId);
    }
  }, [testId, startTest]);

  // Countdown timer
  useEffect(() => {
    if (!activeTest || isSubmittingTest) return;
    const interval = setInterval(() => {
      tickTimer();
    }, 1000);
    return () => clearInterval(interval);
  }, [activeTest, isSubmittingTest, tickTimer]);

  // Auto-submit when timer expires
  useEffect(() => {
    if (activeTest && timeRemaining === 0 && !isSubmittingTest) {
      handleConfirmSubmit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeRemaining, activeTest]);

  const handleConfirmSubmit = async () => {
    setSubmitError(null);
    try {
      const results = await submitTest();
      setShowConfirmModal(false);
      navigate(`/mock-test/results/${results.testId}`, { replace: true });
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to submit test.');
    }
  };

  if (isLoadingTest) {
    return (
      <div className="rounded-3xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] p-8 space-y-4 animate-pulse">
        <div className="h-6 bg-slate-200 dark:bg-[#252932] rounded w-1/3" />
        <div className="h-24 bg-slate-100 dark:bg-[#15171C] rounded w-full" />
        <div className="h-12 bg-slate-100 dark:bg-[#15171C] rounded w-full" />
      </div>
    );
  }

  if (testError || !activeTest || activeTest.questions.length === 0) {
    return (
      <div className="rounded-3xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] p-8 text-center space-y-3">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
          Unable to Load Mock Test
        </h2>
        <p className="text-xs text-slate-500 dark:text-[#A7AFBD]">
          {testError || 'This mock test could not be found or contains no questions.'}
        </p>
        <button
          type="button"
          onClick={() => navigate('/mock-test-generator')}
          className="px-4 py-2 rounded-xl bg-brand-red text-white text-xs font-bold"
        >
          Generate a New Test
        </button>
      </div>
    );
  }

  const questions = activeTest.questions;
  const currentQ = questions[currentQuestionIndex] || questions[0];
  const currentAnswer = userAnswers[currentQ.id];
  const isFlagged = Boolean(flaggedQuestions[currentQ.id]);

  const answeredCount = questions.filter((q) => {
    const ans = userAnswers[q.id];
    if (Array.isArray(ans)) return ans.length > 0;
    return typeof ans === 'string' && ans.trim() !== '';
  }).length;
  const flaggedCount = questions.filter((q) => flaggedQuestions[q.id]).length;
  const unansweredCount = questions.length - answeredCount;
  const lowTime = timeRemaining <= 300;

  return (
    <div className="space-y-5">
      {/* Top Runner Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
            {activeTest.title || 'AI Mock Test'}
          </h1>
          <p className="text-[11px] text-slate-500 dark:text-[#7F8795]">
            Question {currentQuestionIndex + 1} of {questions.length} • Auto-saved locally
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            aria-label="Time remaining"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-extrabold tabular-nums ${
              lowTime
                ? 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-900/50 dark:text-rose-300 animate-pulse'
                : 'bg-slate-50 border-slate-200 text-slate-800 dark:bg-[#15171C] dark:border-[#252932] dark:text-[#F8FAFC]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{formatTimer(timeRemaining)}</span>
          </div>

          <button
            type="button"
            onClick={() => setShowMobilePalette((v) => !v)}
            className="lg:hidden no-min-touch p-2 rounded-xl border border-slate-200 dark:border-[#252932] text-slate-600 dark:text-slate-300"
            aria-label="Toggle question palette"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowConfirmModal(true)}
            className="no-min-touch inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-red hover:bg-brand-darkred text-white text-xs font-bold shadow-xs"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Submit Test</span>
          </button>
        </div>
      </div>

      {/* Main Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Question Area (8 cols) */}
        <div className="lg:col-span-8 rounded-3xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-[#252932]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white dark:bg-[#252932] text-xs font-bold">
                Question {currentQuestionIndex + 1}
              </span>
              <QualityBadges
                difficulty={currentQ.difficulty}
                bloomLevel={currentQ.bloomLevel}
                compact
              />
            </div>

            <button
              type="button"
              onClick={() => toggleFlagQuestion(currentQ.id)}
              aria-pressed={isFlagged}
              className={`no-min-touch inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                isFlagged
                  ? 'bg-amber-50 border-amber-300 text-amber-700 dark:bg-amber-950/40 dark:border-amber-900/50 dark:text-amber-300'
                  : 'border-slate-200 dark:border-[#252932] text-slate-600 dark:text-[#A7AFBD] hover:border-amber-300'
              }`}
            >
              <Flag className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFlagged ? 'Flagged' : 'Flag for Review'}</span>
            </button>
          </div>

          {/* Prompt */}
          <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-[#F8FAFC] leading-relaxed whitespace-pre-line">
            {currentQ.question}
          </p>

          {/* Matrix for Match questions */}
          {currentQ.matrix && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-[#15171C] border border-slate-200 dark:border-[#252932] text-xs">
              <div>
                <div className="font-bold text-slate-500 mb-1">List I</div>
                <ul className="space-y-1 text-slate-700 dark:text-slate-300">
                  {currentQ.matrix.listA.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-bold text-slate-500 mb-1">List II</div>
                <ul className="space-y-1 text-slate-700 dark:text-slate-300">
                  {currentQ.matrix.listB.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Answer Input based on options / type */}
          {currentQ.options && currentQ.options.length > 0 ? (
            <div className="space-y-2.5" role="radiogroup" aria-label={`Options for question ${currentQuestionIndex + 1}`}>
              {currentQ.options.map((opt, idx) => {
                const isSelected = currentAnswer === opt;
                return (
                  <button
                    key={idx}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => answerQuestion(currentQ.id, opt)}
                    className={`w-full text-left p-3.5 rounded-2xl border text-xs sm:text-sm flex items-start gap-3 transition-all ${
                      isSelected
                        ? 'border-brand-red bg-red-50/70 dark:bg-red-950/30 text-brand-red dark:text-red-300 font-semibold shadow-xs'
                        : 'border-slate-200 dark:border-[#252932] bg-slate-50/50 dark:bg-[#15171C] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold ${
                        isSelected
                          ? 'bg-brand-red text-white'
                          : 'border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="flex-1 pt-0.5">{opt}</span>
                  </button>
                );
              })}
            </div>
          ) : currentQ.type === 'fill' || currentQ.type === 'numerical' ? (
            <div className="space-y-1.5">
              <label
                htmlFor="rag-runner-input"
                className="block text-xs font-semibold text-slate-600 dark:text-[#A7AFBD]"
              >
                Your {currentQ.type === 'numerical' ? 'Numerical' : 'Answer'} Response
              </label>
              <input
                id="rag-runner-input"
                type={currentQ.type === 'numerical' ? 'text' : 'text'}
                value={typeof currentAnswer === 'string' ? currentAnswer : ''}
                onChange={(e) => answerQuestion(currentQ.id, e.target.value)}
                placeholder="Type your answer..."
                className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-sm text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label
                htmlFor="rag-runner-textarea"
                className="block text-xs font-semibold text-slate-600 dark:text-[#A7AFBD]"
              >
                Your Written Response
              </label>
              <textarea
                id="rag-runner-textarea"
                rows={5}
                value={typeof currentAnswer === 'string' ? currentAnswer : ''}
                onChange={(e) => answerQuestion(currentQ.id, e.target.value)}
                placeholder="Write a clear, structured response..."
                className="w-full p-4 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-sm text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red"
              />
            </div>
          )}

          {/* Footer Navigation */}
          <div className="pt-4 border-t border-slate-100 dark:border-[#252932] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={prevQuestion}
              disabled={currentQuestionIndex === 0}
              className="no-min-touch inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-[#252932] text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1A1D23] disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <button
              type="button"
              onClick={() => answerQuestion(currentQ.id, '')}
              className="no-min-touch text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white"
            >
              Clear Response
            </button>

            {currentQuestionIndex < questions.length - 1 ? (
              <button
                type="button"
                onClick={nextQuestion}
                className="no-min-touch inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowConfirmModal(true)}
                className="no-min-touch inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-red text-white text-xs font-bold hover:bg-brand-darkred"
              >
                <span>Finish &amp; Review</span>
                <CheckCircle2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Question Navigator Grid (4 cols) */}
        <aside
          aria-label="Question navigation grid"
          className={`${
            showMobilePalette ? 'block' : 'hidden'
          } lg:block lg:col-span-4 rounded-3xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] p-5 shadow-sm space-y-4`}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Question Grid
            </h2>
            <span className="text-[11px] font-semibold text-slate-500">
              {answeredCount}/{questions.length} Answered
            </span>
          </div>

          <div className="grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const ans = userAnswers[q.id];
              const isAnswered = Array.isArray(ans)
                ? ans.length > 0
                : typeof ans === 'string' && ans.trim() !== '';
              const qFlagged = Boolean(flaggedQuestions[q.id]);
              const isCurrent = idx === currentQuestionIndex;

              let btnClass =
                'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#15171C] dark:text-[#A7AFBD] dark:border-[#252932]';
              if (qFlagged) {
                btnClass =
                  'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
              } else if (isAnswered) {
                btnClass =
                  'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800';
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    goToQuestion(idx);
                    setShowMobilePalette(false);
                  }}
                  aria-label={`Jump to question ${idx + 1}${isAnswered ? ', answered' : ''}${
                    qFlagged ? ', flagged' : ''
                  }`}
                  className={`no-min-touch h-9 rounded-xl border text-xs font-bold transition-all ${btnClass} ${
                    isCurrent ? 'ring-2 ring-brand-red ring-offset-1 dark:ring-offset-[#111318]' : ''
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="pt-3 border-t border-slate-100 dark:border-[#252932] grid grid-cols-2 gap-2 text-[11px] text-slate-500 dark:text-[#A7AFBD]">
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-emerald-500/80" />
              <span>Answered ({answeredCount})</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-amber-400/90" />
              <span>Flagged ({flaggedCount})</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-slate-300 dark:bg-slate-600" />
              <span>Unanswered ({unansweredCount})</span>
            </div>
          </div>
        </aside>
      </div>

      {/* Submit Confirmation Modal */}
      <ModalContainer
        isOpen={showConfirmModal}
        onClose={() => !isSubmittingTest && setShowConfirmModal(false)}
        ariaLabel="Confirm Mock Test Submission"
        maxWidthClass="max-w-md"
      >
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-3xl p-6 shadow-2xl space-y-4">
          <h3 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
            Submit Mock Test?
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#A7AFBD] leading-relaxed">
            Review your attempt summary before submitting for grading and citation analysis.
          </p>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
              <div className="text-lg font-extrabold text-emerald-600">{answeredCount}</div>
              <div className="text-[10px] font-bold text-slate-500 uppercase">Answered</div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30">
              <div className="text-lg font-extrabold text-amber-600">{flaggedCount}</div>
              <div className="text-[10px] font-bold text-slate-500 uppercase">Flagged</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#15171C]">
              <div className="text-lg font-extrabold text-slate-700 dark:text-slate-200">
                {unansweredCount}
              </div>
              <div className="text-[10px] font-bold text-slate-500 uppercase">Unanswered</div>
            </div>
          </div>

          {submitError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{submitError}</p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowConfirmModal(false)}
              disabled={isSubmittingTest}
              className="no-min-touch px-4 py-2 rounded-xl border border-slate-200 dark:border-[#252932] text-xs font-bold text-slate-600 dark:text-slate-300"
            >
              Continue Test
            </button>
            <button
              type="button"
              onClick={handleConfirmSubmit}
              disabled={isSubmittingTest}
              className="no-min-touch inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-brand-red hover:bg-brand-darkred text-white text-xs font-bold disabled:opacity-50"
            >
              {isSubmittingTest && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isSubmittingTest ? 'Submitting...' : 'Confirm Submit'}</span>
            </button>
          </div>
        </div>
      </ModalContainer>
    </div>
  );
};
