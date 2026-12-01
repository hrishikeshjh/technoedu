import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, FolderOpen, Search, X } from 'lucide-react';
import { getTopicTreeFacets } from '../../lib/ragApi';
import { COURSE_CONFIGS } from '../../lib/personalization/courseConfig';
import type { TopicTreeSubject } from '../../types/rag';

interface TopicSelectorProps {
  courseId: string;
  selectedSubjectIds: string[];
  selectedTopicIds: string[];
  onChangeSubjects: (subjectIds: string[]) => void;
  onChangeTopics: (topicIds: string[]) => void;
  initialSubjects?: TopicTreeSubject[];
}

export const TopicSelector: React.FC<TopicSelectorProps> = ({
  courseId,
  selectedSubjectIds,
  selectedTopicIds,
  onChangeSubjects,
  onChangeTopics,
  initialSubjects,
}) => {
  const [subjects, setSubjects] = useState<TopicTreeSubject[]>(initialSubjects || []);
  const [totalDocs, setTotalDocs] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (initialSubjects && initialSubjects.length > 0) {
      setSubjects(initialSubjects);
      return;
    }
    if (!courseId) return;

    let cancelled = false;
    const loadFacets = async () => {
      setLoading(true);
      setError(null);
      try {
        const facets = await getTopicTreeFacets(courseId);
        if (cancelled) return;
        if (facets.subjects && facets.subjects.length > 0) {
          setSubjects(facets.subjects);
          setTotalDocs(facets.totalDocuments || 0);
          setExpandedSubjects((prev) => ({
            ...prev,
            [facets.subjects[0].id]: true,
          }));
        } else {
          const cfg = COURSE_CONFIGS[courseId];
          const fallback: TopicTreeSubject[] = (cfg?.defaultSubjects || []).map((s) => ({
            id: s.id,
            name: s.name,
            slug: s.slug,
            description: s.description,
            documentCount: 0,
            topics: [],
          }));
          setSubjects(fallback);
        }
      } catch (err: any) {
        if (cancelled) return;
        const cfg = COURSE_CONFIGS[courseId];
        if (cfg?.defaultSubjects?.length) {
          setSubjects(
            cfg.defaultSubjects.map((s) => ({
              id: s.id,
              name: s.name,
              slug: s.slug,
              description: s.description,
              documentCount: 0,
              topics: [],
            }))
          );
        } else {
          setError(err?.message || 'Unable to load syllabus subjects');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadFacets();
    return () => {
      cancelled = true;
    };
  }, [courseId, initialSubjects]);

  const filteredSubjects = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return subjects;
    return subjects
      .map((sub) => {
        const subjectMatches = sub.name.toLowerCase().includes(q);
        const matchingTopics = sub.topics.filter((t) => t.name.toLowerCase().includes(q));
        if (matchingTopics.length > 0) {
          return { ...sub, topics: matchingTopics };
        }
        if (subjectMatches) return sub;
        return null;
      })
      .filter(Boolean) as TopicTreeSubject[];
  }, [subjects, searchTerm]);

  const toggleExpand = (subjectId: string) => {
    setExpandedSubjects((prev) => ({ ...prev, [subjectId]: !prev[subjectId] }));
  };

  const toggleSubject = (subjectId: string) => {
    if (selectedSubjectIds.includes(subjectId)) {
      onChangeSubjects(selectedSubjectIds.filter((id) => id !== subjectId));
    } else {
      onChangeSubjects([...selectedSubjectIds, subjectId]);
    }
  };

  const toggleTopic = (topicId: string) => {
    if (selectedTopicIds.includes(topicId)) {
      onChangeTopics(selectedTopicIds.filter((id) => id !== topicId));
    } else {
      onChangeTopics([...selectedTopicIds, topicId]);
    }
  };

  const selectedChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; kind: 'subject' | 'topic' }> = [];
    for (const sub of subjects) {
      if (selectedSubjectIds.includes(sub.id)) {
        chips.push({ id: sub.id, label: sub.name, kind: 'subject' });
      }
      for (const t of sub.topics) {
        if (selectedTopicIds.includes(t.id)) {
          chips.push({ id: t.id, label: t.name, kind: 'topic' });
        }
      }
    }
    return chips;
  }, [subjects, selectedSubjectIds, selectedTopicIds]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="rag-topic-search"
          className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider"
        >
          Subjects &amp; Topics
        </label>
        <span className="text-[11px] text-slate-500 dark:text-[#7F8795]">
          {totalDocs > 0 ? `${totalDocs} indexed chunks` : 'Optional scope filter'}
        </span>
      </div>

      {/* Search bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id="rag-topic-search"
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search subjects or topics..."
          aria-label="Search subjects or topics"
          className="w-full h-9 pl-9 pr-8 rounded-xl border border-slate-200 dark:border-[#252932] bg-slate-50 dark:bg-[#0E1015] text-xs text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
        />
        {searchTerm && (
          <button
            type="button"
            onClick={() => setSearchTerm('')}
            aria-label="Clear topic search"
            className="no-min-touch absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Selected chips */}
      {selectedChips.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Selected subjects and topics">
          {selectedChips.map((chip) => (
            <span
              key={`${chip.kind}-${chip.id}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/40 text-[11px] font-semibold text-brand-red dark:text-red-300"
            >
              <span className="truncate max-w-[180px]">{chip.label}</span>
              <button
                type="button"
                onClick={() =>
                  chip.kind === 'subject' ? toggleSubject(chip.id) : toggleTopic(chip.id)
                }
                aria-label={`Remove ${chip.label}`}
                className="no-min-touch hover:text-rose-800 dark:hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={() => {
              onChangeSubjects([]);
              onChangeTopics([]);
            }}
            className="no-min-touch text-[11px] font-semibold text-slate-500 hover:text-brand-red px-1.5"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Tree list */}
      <div
        role="tree"
        aria-label="Course subjects and topics"
        className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#0E1015] divide-y divide-slate-100 dark:divide-[#1E222B]"
      >
        {loading ? (
          <div className="p-4 space-y-2.5 animate-pulse">
            <div className="h-4 bg-slate-100 dark:bg-[#15171C] rounded w-3/4" />
            <div className="h-4 bg-slate-100 dark:bg-[#15171C] rounded w-2/3" />
            <div className="h-4 bg-slate-100 dark:bg-[#15171C] rounded w-1/2" />
          </div>
        ) : error ? (
          <div className="p-4 text-xs text-rose-600 dark:text-rose-400">{error}</div>
        ) : filteredSubjects.length === 0 ? (
          <div className="p-4 text-xs text-slate-500 dark:text-[#7F8795] flex items-center gap-2">
            <FolderOpen className="w-4 h-4" />
            <span>No matching subjects or topics found.</span>
          </div>
        ) : (
          filteredSubjects.map((subject) => {
            const isSubjectSelected = selectedSubjectIds.includes(subject.id);
            const isExpanded = Boolean(expandedSubjects[subject.id] || searchTerm.trim());
            const hasTopics = subject.topics && subject.topics.length > 0;

            return (
              <div key={subject.id} role="treeitem" aria-expanded={hasTopics ? isExpanded : undefined}>
                <div className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-[#15171C] transition-colors">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {hasTopics ? (
                      <button
                        type="button"
                        onClick={() => toggleExpand(subject.id)}
                        aria-label={isExpanded ? `Collapse ${subject.name}` : `Expand ${subject.name}`}
                        className="no-min-touch p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                    ) : (
                      <span className="w-4" />
                    )}

                    <label className="flex items-center gap-2 cursor-pointer min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isSubjectSelected}
                        onChange={() => toggleSubject(subject.id)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                          isSubjectSelected
                            ? 'bg-brand-red border-brand-red text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318]'
                        }`}
                      >
                        {isSubjectSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span className="text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] truncate">
                        {subject.name}
                      </span>
                    </label>
                  </div>

                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-[#15171C] text-slate-500 dark:text-[#A7AFBD] shrink-0">
                    {subject.documentCount} docs
                  </span>
                </div>

                {hasTopics && isExpanded && (
                  <div className="pl-9 pr-3 pb-2 space-y-1 bg-slate-50/40 dark:bg-[#111318]/40">
                    {subject.topics.map((topic) => {
                      const isTopicSelected = selectedTopicIds.includes(topic.id);
                      return (
                        <label
                          key={topic.id}
                          className="flex items-center justify-between gap-2 py-1.5 px-2 rounded-lg hover:bg-slate-100/70 dark:hover:bg-[#1A1D23] cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={isTopicSelected}
                              onChange={() => toggleTopic(topic.id)}
                              className="sr-only"
                            />
                            <span
                              aria-hidden="true"
                              className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border transition-colors ${
                                isTopicSelected
                                  ? 'bg-brand-red border-brand-red text-white'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318]'
                              }`}
                            >
                              {isTopicSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </span>
                            <span className="text-xs text-slate-700 dark:text-[#A7AFBD] truncate">
                              {topic.name}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 dark:text-[#7F8795] shrink-0">
                            {topic.documentCount}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
