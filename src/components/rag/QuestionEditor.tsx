import React, { useState } from 'react';
import { Loader2, Plus, RefreshCw, Save, Sparkles, Trash2, X } from 'lucide-react';
import { getVariations, refineQuestion } from '../../lib/ragApi';
import type { BloomLevel, DifficultyLevel, GeneratedQuestion } from '../../types/rag';

interface QuestionEditorProps {
  question: GeneratedQuestion;
  onSave: (updated: GeneratedQuestion) => void;
  onCancel: () => void;
}

const DIFFICULTIES: DifficultyLevel[] = ['easy', 'medium', 'hard'];
const BLOOM_LEVELS: BloomLevel[] = [
  'remember',
  'understand',
  'apply',
  'analyze',
  'evaluate',
  'create',
];

export const QuestionEditor: React.FC<QuestionEditorProps> = ({
  question,
  onSave,
  onCancel,
}) => {
  const [questionText, setQuestionText] = useState(question.question);
  const [options, setOptions] = useState<string[]>(question.options || []);
  const [correctAnswer, setCorrectAnswer] = useState<string>(
    Array.isArray(question.correctAnswer)
      ? question.correctAnswer.join(', ')
      : String(question.correctAnswer || '')
  );
  const [explanation, setExplanation] = useState(question.explanation || '');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(question.difficulty || 'medium');
  const [bloomLevel, setBloomLevel] = useState<BloomLevel>(question.bloomLevel || 'understand');

  const [refineFeedback, setRefineFeedback] = useState('');
  const [isRefining, setIsRefining] = useState(false);
  const [isLoadingVariations, setIsLoadingVariations] = useState(false);
  const [variations, setVariations] = useState<GeneratedQuestion[]>([]);
  const [aiError, setAiError] = useState<string | null>(null);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedOptions = options.map((o) => o.trim()).filter(Boolean);
    const updatedAnswer = Array.isArray(question.correctAnswer)
      ? correctAnswer
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : correctAnswer.trim();

    onSave({
      ...question,
      question: questionText.trim(),
      options: cleanedOptions.length > 0 ? cleanedOptions : undefined,
      correctAnswer: updatedAnswer,
      explanation: explanation.trim(),
      difficulty,
      bloomLevel,
    });
  };

  const applyQuestionDraft = (next: GeneratedQuestion) => {
    setQuestionText(next.question);
    setOptions(next.options || []);
    setCorrectAnswer(
      Array.isArray(next.correctAnswer)
        ? next.correctAnswer.join(', ')
        : String(next.correctAnswer || '')
    );
    setExplanation(next.explanation || '');
    setDifficulty(next.difficulty || 'medium');
    setBloomLevel(next.bloomLevel || 'understand');
  };

  const handleRefineWithAi = async () => {
    const prompt = refineFeedback.trim() || 'Improve clarity, academic rigor, and distractor quality.';
    setIsRefining(true);
    setAiError(null);
    try {
      const refined = await refineQuestion(
        {
          ...question,
          question: questionText,
          options: options.length > 0 ? options : undefined,
          correctAnswer,
          explanation,
          difficulty,
          bloomLevel,
        },
        prompt,
        {
          courseId: question.metadata?.courseId,
          subjectIds: question.metadata?.subjectId ? [question.metadata.subjectId] : undefined,
          topicIds: question.metadata?.topicId ? [question.metadata.topicId] : undefined,
        }
      );
      applyQuestionDraft(refined);
      setRefineFeedback('');
    } catch (err: any) {
      setAiError(err?.message || 'Failed to refine question.');
    } finally {
      setIsRefining(false);
    }
  };

  const handleGenerateVariations = async () => {
    setIsLoadingVariations(true);
    setAiError(null);
    try {
      const vars = await getVariations(question, 3, {
        courseId: question.metadata?.courseId,
        subjectIds: question.metadata?.subjectId ? [question.metadata.subjectId] : undefined,
        topicIds: question.metadata?.topicId ? [question.metadata.topicId] : undefined,
      });
      setVariations(vars);
    } catch (err: any) {
      setAiError(err?.message || 'Failed to generate variations.');
    } finally {
      setIsLoadingVariations(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="space-y-4 p-4 sm:p-5 rounded-2xl border-2 border-brand-red/30 bg-white dark:bg-[#111318]"
    >
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-[#252932]">
        <span className="text-xs font-bold uppercase tracking-wider text-brand-red">
          Editing Question ({question.type.toUpperCase()})
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel editing"
          className="no-min-touch p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Question text */}
      <div className="space-y-1">
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          Question Prompt
        </label>
        <textarea
          rows={3}
          value={questionText}
          onChange={(e) => setQuestionText(e.target.value)}
          required
          className="w-full p-3 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-xs sm:text-sm text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red"
        />
      </div>

      {/* Options */}
      {(options.length > 0 || question.type === 'mcq' || question.type === 'ar') && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Options
            </label>
            <button
              type="button"
              onClick={() => setOptions([...options, ''])}
              className="no-min-touch inline-flex items-center gap-1 text-xs font-bold text-brand-red hover:underline"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Option</span>
            </button>
          </div>
          <div className="space-y-2">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-400 w-5">
                  {String.fromCharCode(65 + idx)}.
                </span>
                <input
                  type="text"
                  value={opt}
                  onChange={(e) => {
                    const next = [...options];
                    next[idx] = e.target.value;
                    setOptions(next);
                  }}
                  className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-xs text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red"
                />
                <button
                  type="button"
                  onClick={() => setOptions(options.filter((_, i) => i !== idx))}
                  aria-label={`Remove option ${idx + 1}`}
                  className="no-min-touch p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Correct Answer & Calibration */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-1 space-y-1">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Correct Answer
          </label>
          <input
            type="text"
            value={correctAnswer}
            onChange={(e) => setCorrectAnswer(e.target.value)}
            required
            className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-xs text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Difficulty
          </label>
          <select
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
            className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-xs text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red capitalize"
          >
            {DIFFICULTIES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Bloom Level
          </label>
          <select
            value={bloomLevel}
            onChange={(e) => setBloomLevel(e.target.value as BloomLevel)}
            className="w-full h-9 px-3 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-xs text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red capitalize"
          >
            {BLOOM_LEVELS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Explanation */}
      <div className="space-y-1">
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          Explanation
        </label>
        <textarea
          rows={2}
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          className="w-full p-3 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-xs text-slate-900 dark:text-[#F8FAFC] focus:outline-none focus:border-brand-red"
        />
      </div>

      {/* AI Refine & Variations */}
      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#15171C] border border-slate-200 dark:border-[#252932] space-y-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#A7AFBD] flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-brand-red" />
          <span>AI Regeneration Assistant</span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={refineFeedback}
            onChange={(e) => setRefineFeedback(e.target.value)}
            placeholder="Feedback (e.g. Make harder, clarify option B)..."
            className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#0E1015] text-xs text-slate-900 dark:text-[#F8FAFC]"
          />
          <button
            type="button"
            onClick={handleRefineWithAi}
            disabled={isRefining}
            className="no-min-touch inline-flex items-center justify-center gap-1.5 px-3.5 h-9 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90 disabled:opacity-50"
          >
            {isRefining ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{isRefining ? 'Refining...' : 'Refine with AI'}</span>
          </button>

          <button
            type="button"
            onClick={handleGenerateVariations}
            disabled={isLoadingVariations}
            className="no-min-touch inline-flex items-center justify-center gap-1.5 px-3.5 h-9 rounded-xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-50"
          >
            {isLoadingVariations ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-brand-red" />
            )}
            <span>Variations</span>
          </button>
        </div>

        {aiError && <p className="text-xs text-rose-600 dark:text-rose-400">{aiError}</p>}

        {variations.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#252932]">
            <div className="text-[11px] font-semibold text-slate-500">
              Select a variation to replace current draft:
            </div>
            {variations.map((v, i) => (
              <button
                key={v.id || i}
                type="button"
                onClick={() => {
                  applyQuestionDraft(v);
                  setVariations([]);
                }}
                className="w-full text-left p-2.5 rounded-xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] hover:border-brand-red/60 text-xs transition-colors"
              >
                <div className="font-semibold text-slate-800 dark:text-[#F8FAFC] line-clamp-2">
                  {v.question}
                </div>
                <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1">
                  Click to apply variation #{i + 1}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Footer actions */}
      <div className="flex items-center justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="no-min-touch px-4 py-2 rounded-xl border border-slate-200 dark:border-[#252932] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1A1D23]"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="no-min-touch inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-red hover:bg-brand-darkred text-white text-xs font-bold shadow-xs"
        >
          <Save className="w-3.5 h-3.5" />
          <span>Save Changes</span>
        </button>
      </div>
    </form>
  );
};
