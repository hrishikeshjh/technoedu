import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from './useMotion';

interface UseLazyAnimationOptions {
  threshold?: number;
  rootMargin?: string;
  triggerOnce?: boolean;
  animationClass?: string;
  delay?: number;
}

export function useLazyAnimation<T extends HTMLElement = HTMLElement>(
  options: UseLazyAnimationOptions = {}
) {
  const {
    threshold = 0.1,
    rootMargin = '0px 0px -40px 0px',
    triggerOnce = true,
    animationClass = 'lazy-fade-in',
    delay = 0,
  } = options;

  const prefersReducedMotion = useReducedMotion();
  const [isVisible, setIsVisible] = useState(prefersReducedMotion);
  const elementRef = useRef<T>(null);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    if (prefersReducedMotion) {
      element.classList.add(animationClass, 'visible');
      setIsVisible(true);
      return;
    }

    element.classList.add(animationClass);
    let timeoutId: number | null = null;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (delay > 0) {
              timeoutId = window.setTimeout(() => {
                entry.target.classList.add('visible');
                setIsVisible(true);
              }, delay);
            } else {
              entry.target.classList.add('visible');
              setIsVisible(true);
            }

            if (triggerOnce) {
              observer.unobserve(entry.target);
            }
          } else if (!triggerOnce) {
            if (timeoutId !== null) {
              window.clearTimeout(timeoutId);
              timeoutId = null;
            }
            entry.target.classList.remove('visible');
            setIsVisible(false);
          }
        }
      },
      { threshold, rootMargin }
    );

    observer.observe(element);

    return () => {
      observer.disconnect();
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [threshold, rootMargin, triggerOnce, animationClass, delay, prefersReducedMotion]);

  return { ref: elementRef, isVisible };
}

/**
 * Hook for staggered lazy animations on multiple elements
 */
export function useStaggeredLazyAnimation<T extends HTMLElement = HTMLElement>(
  count: number,
  options: UseLazyAnimationOptions = {}
) {
  const prefersReducedMotion = useReducedMotion();
  const refs = useRef<(T | null)[]>(Array(count).fill(null));
  const [visibleIndices, setVisibleIndices] = useState<Set<number>>(new Set());

  useEffect(() => {
    const animClass = options.animationClass || 'lazy-fade-in';

    if (prefersReducedMotion) {
      const all = new Set<number>();
      refs.current.forEach((ref, idx) => {
        if (ref) {
          ref.classList.add(animClass, 'visible');
          all.add(idx);
        }
      });
      setVisibleIndices(all);
      return;
    }

    const timers: number[] = [];
    const indexMap = new Map<Element, number>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = indexMap.get(entry.target);
          if (index === undefined) continue;

          if (entry.isIntersecting) {
            const timer = window.setTimeout(() => {
              entry.target.classList.add('visible');
              setVisibleIndices((prev) => new Set(prev).add(index));
            }, (options.delay || 0) + index * 80);
            timers.push(timer);

            if (options.triggerOnce !== false) {
              observer.unobserve(entry.target);
            }
          } else if (options.triggerOnce === false) {
            entry.target.classList.remove('visible');
            setVisibleIndices((prev) => {
              const next = new Set(prev);
              next.delete(index);
              return next;
            });
          }
        }
      },
      {
        threshold: options.threshold || 0.1,
        rootMargin: options.rootMargin || '0px 0px -40px 0px',
      }
    );

    refs.current.forEach((ref, idx) => {
      if (ref) {
        indexMap.set(ref, idx);
        ref.classList.add(animClass);
        observer.observe(ref);
      }
    });

    return () => {
      observer.disconnect();
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [count, options.threshold, options.rootMargin, options.triggerOnce, options.animationClass, options.delay, prefersReducedMotion]);

  const setRef = (index: number) => (el: T | null) => {
    refs.current[index] = el;
  };

  return { setRef, visibleIndices };
}
