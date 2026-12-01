import React, { useId, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, ExternalLink, FileText, RefreshCw } from 'lucide-react';
import { getChunkDetails } from '../../lib/ragApi';
import type { RagChunkDetail } from '../../types/rag';

interface CitationViewerProps {
  sourceChunks: string[];
  prefetchedChunks?: RagChunkDetail[];
  defaultExpanded?: boolean;
}

export const CitationViewer: React.FC<CitationViewerProps> = ({
  sourceChunks,
  prefetchedChunks,
  defaultExpanded = false,
}) => {
  const panelId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [chunks, setChunks] = useState<RagChunkDetail[]>(prefetchedChunks || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(Boolean(prefetchedChunks && prefetchedChunks.length > 0));

  const fetchChunks = async () => {
    if (!sourceChunks || sourceChunks.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getChunkDetails(sourceChunks);
      setChunks(data);
      setHasLoaded(true);
    } catch (err: any) {
      setError(err?.message || 'Unable to load source citations.');
    } finally {
      setLoading(false);
    }
  };

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && !hasLoaded && !loading) {
      fetchChunks();
    }
  };

  if (!sourceChunks || sourceChunks.length === 0) {
    return (
      <div className="text-[11px] text-slate-400 dark:text-[#7F8795] italic">
        No source citations attached.
      </div>
    );
  }

  return (
    <div className="border border-slate-200 dark:border-[#252932] rounded-xl bg-slate-50/70 dark:bg-[#0E1015] overflow-hidden">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="no-min-touch w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-[#A7AFBD] hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-[#15171C] transition-colors"
      >
        <span className="inline-flex items-center gap-2">
          <BookOpen className="w-3.5 h-3.5 text-brand-red shrink-0" aria-hidden="true" />
          <span>
            Source Citations ({sourceChunks.length} {sourceChunks.length === 1 ? 'chunk' : 'chunks'})
          </span>
        </span>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div
          id={panelId}
          className="px-3.5 pb-3.5 pt-2 border-t border-slate-200 dark:border-[#252932] space-y-2.5"
        >
          {loading && (
            <div className="space-y-2 animate-pulse" aria-label="Loading citations">
              <div className="h-3 bg-slate-200 dark:bg-[#252932] rounded w-1/3" />
              <div className="h-12 bg-slate-200 dark:bg-[#252932] rounded w-full" />
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                onClick={fetchChunks}
                className="no-min-touch inline-flex items-center gap-1 px-2 py-1 rounded bg-white dark:bg-[#15171C] border border-rose-200 dark:border-rose-900/40 text-[11px] font-semibold hover:bg-rose-50"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {!loading && !error && chunks.length > 0 && (
            <div className="space-y-2">
              {chunks.map((chunk) => (
                <div
                  key={chunk.id}
                  className="p-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] text-xs space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 dark:bg-red-950/40 text-brand-red dark:text-red-400 text-[10px] font-bold uppercase">
                        <FileText className="w-3 h-3" aria-hidden="true" />
                        {chunk.source.replace(/_/g, ' ')}
                      </span>
                      {chunk.chapter && (
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          {chunk.chapter}
                        </span>
                      )}
                      {chunk.difficulty && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#15171C] text-slate-500 dark:text-[#A7AFBD] capitalize">
                          {chunk.difficulty}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 dark:text-[#7F8795]">
                      #{chunk.id.slice(0, 12)}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-[#A7AFBD] leading-relaxed whitespace-pre-line">
                    {chunk.content}
                  </p>

                  {chunk.url && (
                    <a
                      href={chunk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-red hover:underline"
                    >
                      <span>Open Original Source</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}

          {!loading && !error && chunks.length === 0 && (
            <div className="flex flex-wrap gap-1.5">
              {sourceChunks.map((id) => (
                <span
                  key={id}
                  className="px-2 py-1 rounded bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] text-[11px] font-mono text-slate-600 dark:text-[#A7AFBD]"
                >
                  {id}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
