import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { History, Sparkles } from 'lucide-react';
import { Breadcrumb } from '../components/common/Breadcrumb';
import { MockTestGenerator } from '../components/rag/MockTestGenerator';

export const MockTestGeneratorPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialCourseId = searchParams.get('courseId') || undefined;
  const subjectId = searchParams.get('subjectId');
  const topicId = searchParams.get('topicId');
  const initialQuery = searchParams.get('topic') || searchParams.get('q') || '';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#08090B] text-slate-900 dark:text-[#F8FAFC] pt-6 pb-20 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <Breadcrumb
            items={[
              { label: 'Home', path: '/' },
              { label: 'Dashboard', path: '/dashboard' },
              { label: 'AI Mock Test Generator' },
            ]}
          />

          <Link
            to="/mock-test-history"
            className="no-min-touch inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#252932] bg-white dark:bg-[#111318] text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-brand-red/40 hover:text-brand-red transition-colors self-start sm:self-auto"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Test History</span>
          </Link>
        </div>

        <div className="rounded-3xl bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 dark:from-[#111318] dark:via-[#161920] dark:to-[#111318] text-white p-6 sm:p-8 border border-slate-800 dark:border-[#252932]">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-brand-red/20 text-brand-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                AI-Powered Mock Test Generator
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl leading-relaxed">
                Generate custom exam questions directly from your indexed textbooks, NCERT PDFs, and syllabus notes with verified citations and Bloom&apos;s taxonomy alignment.
              </p>
            </div>
          </div>
        </div>

        <MockTestGenerator
          initialCourseId={initialCourseId}
          initialSubjectIds={subjectId ? [subjectId] : []}
          initialTopicIds={topicId ? [topicId] : []}
          initialQuery={initialQuery}
        />
      </div>
    </div>
  );
};
