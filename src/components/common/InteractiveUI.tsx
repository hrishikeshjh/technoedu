import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useReducedMotion, useRipple, useSwipeGesture } from '../../hooks/useMotion';

interface InteractiveButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  loadingText?: string;
  enableRipple?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost';
}

/**
 * Interactive button with press scale (0.98), GPU ripple, loading spinner, and animated focus ring.
 */
export const InteractiveButton: React.FC<InteractiveButtonProps> = ({
  children,
  loading = false,
  loadingText,
  enableRipple = true,
  variant = 'primary',
  className = '',
  disabled,
  onClick,
  ...rest
}) => {
  const { ripples, triggerRipple } = useRipple();
  const isDisabled = disabled || loading;

  const variantClasses =
    variant === 'primary'
      ? 'bg-brand-red hover:bg-brand-darkred text-white shadow-red-glow'
      : variant === 'secondary'
      ? 'bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#252932] text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1A1D23]'
      : 'text-slate-600 dark:text-[#A7AFBD] hover:bg-slate-100 dark:hover:bg-[#1A1D23] hover:text-slate-900 dark:hover:text-white';

  return (
    <button
      type="button"
      disabled={isDisabled}
      aria-busy={loading || undefined}
      onClick={(e) => {
        if (enableRipple && !isDisabled) triggerRipple(e);
        onClick?.(e);
      }}
      className={`btn-interactive inline-flex items-center justify-center gap-2 font-bold disabled:opacity-50 disabled:pointer-events-none ${variantClasses} ${className}`}
      {...rest}
    >
      {ripples.map((r) => (
        <span
          key={r.id}
          aria-hidden="true"
          className="pointer-events-none absolute rounded-full bg-current/20 animate-ripple"
          style={{ left: r.x, top: r.y, width: r.size, height: r.size }}
        />
      ))}
      {loading ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          <span>{loadingText || children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
};

export interface SlidingTabItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
}

interface SlidingTabsProps {
  items: SlidingTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  className?: string;
  ariaLabel?: string;
}

/**
 * Accessible tabs with a GPU-accelerated sliding indicator (`translateX` + `scaleX`)
 * and keyboard arrow navigation.
 */
export const SlidingTabs: React.FC<SlidingTabsProps> = ({
  items,
  activeId,
  onChange,
  className = '',
  ariaLabel = 'Tabs',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({ left: 0, width: 0 });

  useEffect(() => {
    const updateIndicator = () => {
      const container = containerRef.current;
      const activeEl = tabRefs.current[activeId];
      if (!container || !activeEl) return;
      const containerRect = container.getBoundingClientRect();
      const activeRect = activeEl.getBoundingClientRect();
      setIndicator({
        left: activeRect.left - containerRect.left + container.scrollLeft,
        width: activeRect.width,
      });
    };

    updateIndicator();
    window.addEventListener('resize', updateIndicator, { passive: true });
    return () => window.removeEventListener('resize', updateIndicator);
  }, [activeId, items]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = items[(idx + 1) % items.length];
      onChange(next.id);
      tabRefs.current[next.id]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = items[(idx - 1 + items.length) % items.length];
      onChange(prev.id);
      tabRefs.current[prev.id]?.focus();
    }
  };

  const swipeHandlers = useSwipeGesture({
    onSwipeLeft: () => {
      const idx = items.findIndex((i) => i.id === activeId);
      if (idx >= 0 && idx < items.length - 1) onChange(items[idx + 1].id);
    },
    onSwipeRight: () => {
      const idx = items.findIndex((i) => i.id === activeId);
      if (idx > 0) onChange(items[idx - 1].id);
    },
  });

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      {...swipeHandlers}
      className={`relative flex items-center gap-1 overflow-x-auto category-scroll p-1 rounded-2xl bg-slate-100/80 dark:bg-[#15171C] border border-slate-200/80 dark:border-[#252932] ${className}`}
    >
      {/* GPU sliding indicator */}
      {indicator.width > 0 && (
        <div
          aria-hidden="true"
          className={`absolute top-1 bottom-1 left-0 rounded-xl bg-white dark:bg-[#111318] shadow-xs border border-slate-200/70 dark:border-[#2A2F3A] pointer-events-none ${
            prefersReducedMotion ? '' : 'transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]'
          }`}
          style={{
            width: `${indicator.width}px`,
            transform: `translate3d(${indicator.left}px, 0, 0)`,
          }}
        />
      )}

      {items.map((item, idx) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[item.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative z-10 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors duration-200 active:scale-[0.98] no-min-touch focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red/40 ${
              isActive
                ? 'text-brand-red dark:text-white'
                : 'text-slate-600 dark:text-[#A7AFBD] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-[#1E222B] text-slate-600 dark:text-[#A7AFBD]">
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

interface TooltipProps {
  content: string;
  children: React.ReactElement;
  position?: 'top' | 'bottom';
}

/**
 * Accessible delayed tooltip with smooth GPU fade + positioning entrance.
 */
export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  position = 'top',
}) => {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {React.cloneElement(children, {
        'aria-describedby': open ? tooltipId : undefined,
      })}
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`tooltip-bubble pointer-events-none absolute left-1/2 -translate-x-1/2 z-50 whitespace-nowrap rounded-lg bg-slate-900 dark:bg-[#1E222B] text-white text-[11px] font-medium px-2.5 py-1 shadow-lg border border-slate-700/40 ${
            position === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          {content}
        </span>
      )}
    </span>
  );
};

interface ModalContainerProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

/**
 * Accessible modal wrapper with backdrop blur, scale+fade entrance,
 * Escape key handling, body scroll lock, and overscroll-contain.
 */
export const ModalContainer: React.FC<ModalContainerProps> = ({
  isOpen,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  maxWidthClass = 'max-w-2xl',
  children,
}) => {
  useEffect(() => {
    if (!isOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className="modal-backdrop fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal-panel w-full ${maxWidthClass}`}>
        {children}
      </div>
    </div>
  );
};
