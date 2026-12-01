import React from 'react';
import { ShieldAlert, ShieldCheck, ShieldQuestion, Brain, Gauge, CheckCircle2 } from 'lucide-react';
import type { BloomLevel, DifficultyLevel, HallucinationRisk } from '../../types/rag';

interface QualityBadgesProps {
  difficulty?: DifficultyLevel | string;
  bloomLevel?: BloomLevel | string;
  hallucinationRisk?: HallucinationRisk;
  difficultyMatch?: boolean;
  citationScore?: number;
  compact?: boolean;
}

const DIFFICULTY_STYLES: Record<string, string> = {
  easy: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50',
  medium: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50',
  hard: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/50',
};

const BLOOM_LABELS: Record<string, string> = {
  remember: 'Remember',
  understand: 'Understand',
  apply: 'Apply',
  analyze: 'Analyze',
  evaluate: 'Evaluate',
  create: 'Create',
};

const RISK_STYLES: Record<HallucinationRisk, { cls: string; label: string; Icon: typeof ShieldCheck }> = {
  low: {
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50',
    label: 'Low Risk',
    Icon: ShieldCheck,
  },
  medium: {
    cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50',
    label: 'Medium Risk',
    Icon: ShieldQuestion,
  },
  high: {
    cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/50',
    label: 'High Risk',
    Icon: ShieldAlert,
  },
};

export const QualityBadges: React.FC<QualityBadgesProps> = ({
  difficulty = 'medium',
  bloomLevel = 'understand',
  hallucinationRisk,
  difficultyMatch,
  citationScore,
  compact = false,
}) => {
  const diffKey = String(difficulty).toLowerCase();
  const diffClass =
    DIFFICULTY_STYLES[diffKey] ||
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#15171C] dark:text-[#A7AFBD] dark:border-[#252932]';

  const bloomKey = String(bloomLevel).toLowerCase();
  const bloomText = BLOOM_LABELS[bloomKey] || bloomLevel;

  const riskConfig = hallucinationRisk ? RISK_STYLES[hallucinationRisk] : null;
  const RiskIcon = riskConfig?.Icon;

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Question quality indicators">
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold capitalize ${diffClass}`}
        title={`Difficulty: ${difficulty}`}
      >
        <Gauge className="w-3 h-3" aria-hidden="true" />
        <span>{difficulty}</span>
      </span>

      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900/50"
        title={`Bloom's Taxonomy Level: ${bloomText}`}
      >
        <Brain className="w-3 h-3" aria-hidden="true" />
        <span>{bloomText}</span>
      </span>

      {riskConfig && RiskIcon && (
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${riskConfig.cls}`}
          title={`Hallucination Risk: ${riskConfig.label}`}
        >
          <RiskIcon className="w-3 h-3" aria-hidden="true" />
          <span>{compact ? riskConfig.label.split(' ')[0] : riskConfig.label}</span>
        </span>
      )}

      {!compact && difficultyMatch && (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium bg-slate-50 text-slate-600 border-slate-200 dark:bg-[#15171C] dark:text-[#A7AFBD] dark:border-[#252932]"
          title="Difficulty calibrated to target"
        >
          <CheckCircle2 className="w-3 h-3 text-emerald-500" aria-hidden="true" />
          <span>Calibrated</span>
        </span>
      )}

      {!compact && typeof citationScore === 'number' && citationScore > 0 && (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium bg-slate-50 text-slate-600 border-slate-200 dark:bg-[#15171C] dark:text-[#A7AFBD] dark:border-[#252932]"
          title="Source citation overlap score"
        >
          Grounding {Math.round(citationScore * 100)}%
        </span>
      )}
    </div>
  );
};
