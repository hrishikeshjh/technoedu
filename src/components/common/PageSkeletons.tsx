import React from 'react';

interface SkeletonProps {
  className?: string;
}

export const SkeletonBlock: React.FC<SkeletonProps> = ({ className = '' }) => (
  <div
    aria-hidden="true"
    className={`skeleton-shimmer rounded-xl bg-slate-200/80 dark:bg-[#1A1D23] ${className}`}
  />
);

export const SkeletonText: React.FC<{ lines?: number; className?: string }> = ({
  lines = 3,
  className = '',
}) => (
  <div className={`space-y-2.5 ${className}`} aria-hidden="true">
    {Array.from({ length: lines }).map((_, idx) => (
      <SkeletonBlock
        key={idx}
        className={`h-3.5 rounded-md ${idx === lines - 1 ? 'w-2/3' : 'w-full'}`}
      />
    ))}
  </div>
);

export const DashboardSkeleton: React.FC = () => (
  <div
    className="min-h-screen bg-slate-50 dark:bg-[#08090B] pt-6 pb-20"
    role="status"
    aria-busy="true"
    aria-label="Loading dashboard"
  >
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SkeletonBlock className="h-5 w-44 rounded-lg" />
        <SkeletonBlock className="h-9 w-40 rounded-xl" />
      </div>

      {/* Hero banner skeleton */}
      <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-3xl p-6 sm:p-8 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-3 flex-1">
            <SkeletonBlock className="h-5 w-32 rounded-full" />
            <SkeletonBlock className="h-8 w-72 max-w-full" />
            <SkeletonBlock className="h-4 w-96 max-w-full" />
          </div>
          <div className="flex gap-2.5">
            <SkeletonBlock className="h-10 w-32 rounded-xl" />
            <SkeletonBlock className="h-10 w-28 rounded-xl" />
          </div>
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-2xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <SkeletonBlock className="h-4 w-24 rounded-md" />
              <SkeletonBlock className="h-8 w-8 rounded-lg" />
            </div>
            <SkeletonBlock className="h-7 w-20" />
            <SkeletonBlock className="h-2 w-full rounded-full" />
          </div>
        ))}
      </div>

      {/* Two-column content skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-3xl p-6 space-y-4">
          <SkeletonBlock className="h-5 w-48" />
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-16 w-full rounded-2xl" />
          ))}
        </div>
        <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-3xl p-6 space-y-4">
          <SkeletonBlock className="h-5 w-36" />
          {[0, 1, 2].map((i) => (
            <SkeletonBlock key={i} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      </div>
    </div>
  </div>
);

export const CourseHubSkeleton: React.FC = () => (
  <div
    className="min-h-screen bg-slate-50 dark:bg-[#08090B] pt-6 pb-20"
    role="status"
    aria-busy="true"
    aria-label="Loading course hub"
  >
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <div className="flex items-center justify-between">
        <SkeletonBlock className="h-5 w-52 rounded-lg" />
        <SkeletonBlock className="h-9 w-36 rounded-xl" />
      </div>

      <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex items-start gap-4">
          <SkeletonBlock className="h-14 w-14 rounded-2xl shrink-0" />
          <div className="space-y-2.5 flex-1">
            <SkeletonBlock className="h-4 w-36 rounded-full" />
            <SkeletonBlock className="h-8 w-64 max-w-full" />
            <SkeletonBlock className="h-4 w-full max-w-xl" />
          </div>
        </div>
        <div className="flex gap-2 pt-4 border-t border-slate-100 dark:border-[#252932]">
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-9 w-28 rounded-xl" />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-2xl p-5 space-y-3"
          >
            <SkeletonBlock className="h-4 w-24 rounded-full" />
            <SkeletonBlock className="h-5 w-4/5" />
            <SkeletonText lines={2} />
            <SkeletonBlock className="h-9 w-full rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const DirectoryGridSkeleton: React.FC = () => (
  <div
    className="w-full bg-white dark:bg-[#08090B] pt-6 sm:pt-8 pb-16"
    role="status"
    aria-busy="true"
    aria-label="Loading directory"
  >
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <SkeletonBlock className="h-4 w-32 rounded-md" />
      <div className="space-y-3 pb-6 border-b border-slate-200 dark:border-[#252932]">
        <SkeletonBlock className="h-9 w-80 max-w-full" />
        <SkeletonBlock className="h-4 w-full max-w-2xl" />
      </div>
      <SkeletonBlock className="h-24 w-full rounded-2xl" />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-2xl overflow-hidden p-5 space-y-4"
          >
            <SkeletonBlock className="h-36 w-full rounded-xl" />
            <SkeletonBlock className="h-5 w-3/4" />
            <SkeletonText lines={2} />
            <div className="flex justify-between items-center pt-2">
              <SkeletonBlock className="h-6 w-24 rounded-full" />
              <SkeletonBlock className="h-8 w-20 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const ArticleDetailSkeleton: React.FC = () => (
  <div
    className="w-full bg-white dark:bg-[#08090B] pt-6 sm:pt-8 pb-20"
    role="status"
    aria-busy="true"
    aria-label="Loading article"
  >
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <SkeletonBlock className="h-4 w-48 rounded-md" />
      <div className="space-y-3">
        <div className="flex gap-2">
          <SkeletonBlock className="h-6 w-24 rounded-full" />
          <SkeletonBlock className="h-6 w-20 rounded-full" />
        </div>
        <SkeletonBlock className="h-10 w-5/6" />
        <SkeletonBlock className="h-5 w-2/3" />
      </div>
      <SkeletonBlock className="h-64 sm:h-80 w-full rounded-2xl" />
      <div className="space-y-4 pt-4">
        <SkeletonText lines={4} />
        <SkeletonText lines={4} />
      </div>
    </div>
  </div>
);

export const ExamDetailSkeleton: React.FC = () => (
  <div
    className="w-full bg-white dark:bg-[#08090B] pt-6 sm:pt-8 pb-16"
    role="status"
    aria-busy="true"
    aria-label="Loading examination details"
  >
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <SkeletonBlock className="h-4 w-44 rounded-md" />
      <div className="bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row justify-between gap-6">
        <div className="flex items-start gap-4 flex-1">
          <SkeletonBlock className="h-16 w-16 rounded-2xl shrink-0" />
          <div className="space-y-3 flex-1">
            <div className="flex gap-2">
              <SkeletonBlock className="h-6 w-16 rounded-md" />
              <SkeletonBlock className="h-6 w-24 rounded-md" />
            </div>
            <SkeletonBlock className="h-8 w-72 max-w-full" />
            <SkeletonText lines={2} />
          </div>
        </div>
        <SkeletonBlock className="h-28 w-56 rounded-xl shrink-0" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <SkeletonBlock className="h-44 w-full rounded-2xl" />
          <SkeletonBlock className="h-44 w-full rounded-2xl" />
        </div>
        <SkeletonBlock className="h-72 w-full rounded-2xl" />
      </div>
    </div>
  </div>
);

export const GenericPageSkeleton: React.FC = () => (
  <div
    className="w-full min-h-[70vh] bg-white dark:bg-[#08090B] pt-8 pb-16"
    role="status"
    aria-busy="true"
    aria-label="Loading page"
  >
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <SkeletonBlock className="h-4 w-36 rounded-md" />
      <SkeletonBlock className="h-9 w-72 max-w-full" />
      <SkeletonText lines={3} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
        <SkeletonBlock className="h-40 w-full rounded-2xl" />
        <SkeletonBlock className="h-40 w-full rounded-2xl" />
      </div>
    </div>
  </div>
);
