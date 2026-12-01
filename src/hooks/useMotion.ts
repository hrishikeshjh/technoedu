import { useEffect, useRef, useState, useCallback } from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Reactive hook for `prefers-reduced-motion: reduce`.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    setReduced(mq.matches);

    const onChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
    };

    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  return reduced;
}

/**
 * Throttles scroll callbacks to ~16ms (60fps) via requestAnimationFrame.
 */
export function useThrottledScroll(
  onScroll: (scrollY: number) => void,
  throttleMs = 16
): void {
  const callbackRef = useRef(onScroll);
  callbackRef.current = onScroll;

  useEffect(() => {
    let rafId: number | null = null;
    let lastInvoke = 0;

    const handleScroll = () => {
      const now = performance.now();
      if (rafId !== null) return;

      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (now - lastInvoke >= throttleMs || lastInvoke === 0) {
          lastInvoke = performance.now();
          callbackRef.current(window.scrollY || window.pageYOffset || 0);
        }
      });
    };

    // Invoke once on mount so initial state matches scroll position
    callbackRef.current(window.scrollY || window.pageYOffset || 0);
    window.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [throttleMs]);
}

export interface SwipeHandlers {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onSwipeUp?: () => void;
  onSwipeDown?: () => void;
  threshold?: number;
}

/**
 * Lightweight touch swipe gesture recognizer for drawers, tabs, and carousels.
 */
export function useSwipeGesture({
  onSwipeLeft,
  onSwipeRight,
  onSwipeUp,
  onSwipeDown,
  threshold = 48,
}: SwipeHandlers) {
  const startRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    startRef.current = { x: touch.clientX, y: touch.clientY, time: performance.now() };
  }, []);

  const onTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      const start = startRef.current;
      startRef.current = null;
      if (!start) return;
      const touch = e.changedTouches[0];
      if (!touch) return;

      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const dt = performance.now() - start.time;

      // Ignore slow drags (> 600ms)
      if (dt > 600) return;

      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) >= threshold) {
        if (dx < 0) onSwipeLeft?.();
        else onSwipeRight?.();
      } else if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) >= threshold) {
        if (dy < 0) onSwipeUp?.();
        else onSwipeDown?.();
      }
    },
    [onSwipeLeft, onSwipeRight, onSwipeUp, onSwipeDown, threshold]
  );

  return { onTouchStart, onTouchEnd };
}

export interface RippleItem {
  id: number;
  x: number;
  y: number;
  size: number;
}

/**
 * Creates GPU-accelerated ripple coordinates on pointer interaction.
 * Automatically disables ripples under prefers-reduced-motion.
 */
export function useRipple() {
  const reducedMotion = useReducedMotion();
  const [ripples, setRipples] = useState<RippleItem[]>([]);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  const triggerRipple = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (reducedMotion) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 2;
      const x = e.clientX - rect.left - size / 2;
      const y = e.clientY - rect.top - size / 2;
      const id = Date.now() + Math.random();

      setRipples((prev) => [...prev.slice(-2), { id, x, y, size }]);

      const timer = window.setTimeout(() => {
        setRipples((prev) => prev.filter((r) => r.id !== id));
      }, 650);
      timersRef.current.push(timer);
    },
    [reducedMotion]
  );

  return { ripples, triggerRipple };
}

/**
 * Lightweight requestAnimationFrame FPS monitor.
 * Samples frame cadence and exposes the rolling FPS metric without blocking main thread.
 */
export function useFpsMonitor(enabled = false): number {
  const [fps, setFps] = useState<number>(60);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let rafId = 0;
    let frames = 0;
    let lastSample = performance.now();

    const tick = (now: number) => {
      frames += 1;
      const elapsed = now - lastSample;
      if (elapsed >= 1000) {
        const currentFps = Math.round((frames * 1000) / elapsed);
        setFps(currentFps);
        (window as unknown as { __technoEduFps?: number }).__technoEduFps = currentFps;
        frames = 0;
        lastSample = now;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [enabled]);

  return fps;
}
