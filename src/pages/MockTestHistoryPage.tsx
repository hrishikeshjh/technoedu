import React from 'react';
import { Link } from 'react-router-dom';
import { History, Plus } from 'lucide-react';
import { Breadcrumb } from '../components/common/Breadcrumb';
import { MockTestHistory } from '../components/rag/MockTestHistory';

export const MockTestHistoryPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#08090B] text-slate-900 dark:text-[#F8FAFC] pt-6 pb-20 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <Breadcrumb
            items={[
              { label: 'Home', path: '/' },
              { label: 'Dashboard', path: '/dashboard' },
              { label: 'AI Mock Test History' },
            ]}
          />

          <Link
            to="/mock-test-generator"
            className="no-min-touch inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-red hover:bg-brand-darkred text-white text-xs font-bold shadow-xs self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Generate New Mock Test</span>
          </Link>
        </div>

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-red-50 dark:bg-red-950/40 text-brand-red flex items-center justify-center shrink-0">
            <History className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
              Mock Test History &amp; Analytics
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-[#A7AFBD]">
              Review past AI-generated tests, inspect citations, or retry missed questions.
            </p>
          </div>
        </div>

        <MockTestHistory />
      </div>
    </div>
  );
};
