import React from 'react';
import { useParams } from 'react-router-dom';
import { Breadcrumb } from '../components/common/Breadcrumb';
import { MockTestRunner } from '../components/rag/MockTestRunner';

export const MockTestPage: React.FC = () => {
  const { testId = '' } = useParams<{ testId: string }>();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#08090B] text-slate-900 dark:text-[#F8FAFC] pt-6 pb-20 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <Breadcrumb
          items={[
            { label: 'Home', path: '/' },
            { label: 'Mock Tests', path: '/mock-test-history' },
            { label: 'Active Simulation' },
          ]}
        />

        <MockTestRunner testId={testId} />
      </div>
    </div>
  );
};
