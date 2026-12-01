import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { useReducedMotion, useThrottledScroll } from '../../hooks/useMotion';
import {
  ArticleDetailSkeleton,
  CourseHubSkeleton,
  DashboardSkeleton,
  DirectoryGridSkeleton,
  ExamDetailSkeleton,
  GenericPageSkeleton,
} from './PageSkeletons';

/**
 * Preserves scroll positions across back/forward (POP) browser navigation,
 * while scrolling smoothly to hash targets or resetting to top on PUSH/REPLACE.
 */
export const SmartScrollRestoration: React.FC = () => {
  const location = useLocation();
  const navigationType = useNavigationType();
  const reducedMotion = useReducedMotion();
  const scrollPositionsRef = useRef<Map<string, number>>(new Map());
  const currentKeyRef = useRef<string>(location.key || `${location.pathname}${location.search}`);

  useThrottledScroll(() => {
    const key = currentKeyRef.current;
    scrollPositionsRef.current.set(key, window.scrollY || window.pageYOffset || 0);
  }, 60);

  useEffect(() => {
    const key = location.key || `${location.pathname}${location.search}`;
    currentKeyRef.current = key;

    if (navigationType === 'POP') {
      const savedY = scrollPositionsRef.current.get(key);
      if (typeof savedY === 'number') {
        requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, behavior: 'auto' });
        });
        return;
      }
    }

    if (location.hash) {
      const id = location.hash.slice(1);
      const target = document.getElementById(id);
      if (target) {
        requestAnimationFrame(() => {
          target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
        });
        return;
      }
    }

    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname, location.search, location.hash, location.key, navigationType, reducedMotion]);

  return null;
};

/**
 * Route-level GPU fade + slide transition wrapper.
 */
export const PageTransition: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const reducedMotion = useReducedMotion();

  if (reducedMotion) {
    return <>{children}</>;
  }

  return (
    <div key={location.pathname} className="page-enter">
      {children}
    </div>
  );
};

/**
 * Delayed Suspense fallback: only renders the skeleton if route loading takes > 200ms,
 * preventing flash of skeletons on fast local/cached transitions.
 */
export const DelayedRouteFallback: React.FC<{ delayMs?: number }> = ({ delayMs = 200 }) => {
  const [visible, setVisible] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, pathname]);

  if (!visible) {
    return <div className="min-h-[60vh]" aria-hidden="true" />;
  }

  if (pathname.startsWith('/dashboard') || pathname.startsWith('/planner') || pathname.startsWith('/my-learning')) {
    return <DashboardSkeleton />;
  }
  if (pathname.startsWith('/courses')) {
    return <CourseHubSkeleton />;
  }
  if (pathname.startsWith('/blogs/') && pathname !== '/blogs/contribute') {
    return <ArticleDetailSkeleton />;
  }
  if (pathname.startsWith('/exams/') && pathname !== '/exams') {
    return <ExamDetailSkeleton />;
  }
  if (
    pathname === '/exams' ||
    pathname === '/blogs' ||
    pathname === '/library' ||
    pathname === '/study-materials' ||
    pathname === '/platforms' ||
    pathname === '/directory'
  ) {
    return <DirectoryGridSkeleton />;
  }

  return <GenericPageSkeleton />;
};

/**
 * Subtle top scroll progress bar using GPU-only transform: scaleX().
 */
export const ScrollProgressBar: React.FC<{ hidden?: boolean }> = ({ hidden = false }) => {
  const reducedMotion = useReducedMotion();
  const [progress, setProgress] = useState(0);

  useThrottledScroll((scrollY) => {
    if (hidden || reducedMotion) return;
    const doc = document.documentElement;
    const maxScroll = doc.scrollHeight - window.innerHeight;
    if (maxScroll <= 40) {
      setProgress(0);
      return;
    }
    setProgress(Math.min(1, Math.max(0, scrollY / maxScroll)));
  }, 16);

  if (hidden || reducedMotion || progress <= 0.005) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 h-[2px] z-[60] pointer-events-none"
    >
      <div
        className="h-full w-full bg-gradient-to-r from-brand-red via-rose-500 to-brand-darkred origin-left will-change-transform"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>
  );
};
