import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { buildLoginRedirectUrl } from '../../lib/authRedirect';
import {
  CourseHubSkeleton,
  DashboardSkeleton,
  DirectoryGridSkeleton,
  ExamDetailSkeleton,
  GenericPageSkeleton,
} from '../common/PageSkeletons';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireOnboardingCompleted?: boolean;
  onlyWhenOnboardingIncomplete?: boolean;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  requireOnboardingCompleted = true,
  onlyWhenOnboardingIncomplete = false,
}) => {
  const { user, isAuthenticated, isLoading, sessionExpired } = useAuth();
  const location = useLocation();

  if (isLoading) {
    const p = location.pathname;
    if (p.startsWith('/dashboard') || p.startsWith('/planner') || p.startsWith('/my-learning')) {
      return <DashboardSkeleton />;
    }
    if (p.startsWith('/courses')) {
      return <CourseHubSkeleton />;
    }
    if (p.startsWith('/exams/') && p !== '/exams') {
      return <ExamDetailSkeleton />;
    }
    if (p === '/exams' || p === '/library' || p === '/study-materials' || p === '/platforms' || p === '/directory') {
      return <DirectoryGridSkeleton />;
    }
    return <GenericPageSkeleton />;
  }

  if (!isAuthenticated || !user) {
    const loginUrl = buildLoginRedirectUrl(
      location.pathname,
      location.search,
      sessionExpired ? 'expired' : undefined
    );
    return <Navigate to={loginUrl} replace />;
  }

  const onboardingDone = Boolean(user.learningProfile?.onboardingCompleted);

  if (onlyWhenOnboardingIncomplete && onboardingDone) {
    return <Navigate to="/dashboard" replace />;
  }

  if (requireOnboardingCompleted && !onboardingDone && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />;
  }

  return <>{children}</>;
};
