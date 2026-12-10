import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from './cn';
import { useReducedMotion } from './motion/useReducedMotion';
import { uxRadius } from './ux';

export interface ScrollablePillShellProps {
  children: React.ReactNode;
  /**
   * Current active pill value. When this changes AFTER initial mount,
   * the shell scrolls horizontally (never vertically) to reveal the
   * matching `[data-pill-id="<activeValue>"]` element.
   */
  activeValue?: string;
  fullWidth?: boolean;
  className?: string;
  scrollContainerClassName?: string;
  'data-testid'?: string;
}

function escapeSelectorValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

/**
 * Universal phone-width scrollable pill capsule.
 * Keeps the outer rounded capsule border 100% intact inside narrow viewports,
 * scrolls inner pill tracks horizontally with subtle edge depth fades,
 * and horizontally reveals newly selected pills without ever touching window scroll.
 */
export const ScrollablePillShell: React.FC<ScrollablePillShellProps> = ({
  children,
  activeValue,
  fullWidth = false,
  className,
  scrollContainerClassName,
  'data-testid': dataTestId,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const prevValueRef = useRef<string | undefined>(activeValue);

  const updateScrollEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 2) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft < maxScroll - 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof window === 'undefined') return;

    updateScrollEdges();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(updateScrollEdges);
      ro.observe(el);
      if (el.firstElementChild instanceof HTMLElement) {
        ro.observe(el.firstElementChild);
      }
    }

    window.addEventListener('resize', updateScrollEdges, { passive: true });
    let fontCancelled = false;
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!fontCancelled) {
          updateScrollEdges();
        }
      });
    }

    return () => {
      fontCancelled = true;
      ro?.disconnect();
      window.removeEventListener('resize', updateScrollEdges);
    };
  }, [updateScrollEdges]);

  // Only reveal newly selected pill horizontally AFTER initial mount (never on cold load or inline option re-renders)
  useEffect(() => {
    if (activeValue === undefined) {
      prevValueRef.current = activeValue;
      return;
    }
    if (prevValueRef.current === activeValue) {
      return;
    }
    prevValueRef.current = activeValue;

    const scrollEl = scrollRef.current;
    if (!scrollEl || typeof scrollEl.scrollTo !== 'function') return;
    if (scrollEl.scrollWidth <= scrollEl.clientWidth + 1) return;

    const activeEl = scrollEl.querySelector<HTMLElement>(
      `[data-pill-id="${escapeSelectorValue(activeValue)}"]`,
    );
    if (!activeEl) return;

    const scrollRect = scrollEl.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const itemLeft = activeRect.left - scrollRect.left + scrollEl.scrollLeft;
    const itemRight = itemLeft + activeRect.width;
    const visibleLeft = scrollEl.scrollLeft;
    const visibleRight = visibleLeft + scrollEl.clientWidth;
    const edgePad = 24;

    let targetLeft: number | null = null;
    if (itemLeft < visibleLeft + edgePad) {
      targetLeft = Math.max(0, itemLeft - edgePad);
    } else if (itemRight > visibleRight - edgePad) {
      targetLeft = Math.min(
        scrollEl.scrollWidth - scrollEl.clientWidth,
        itemRight - scrollEl.clientWidth + edgePad,
      );
    }

    if (targetLeft !== null) {
      scrollEl.scrollTo({
        left: targetLeft,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [activeValue, reducedMotion]);

  return (
    <div
      data-scrollable-pill-shell=""
      data-testid={dataTestId}
      className={cn(
        'relative max-w-full min-w-0 overflow-hidden border border-[var(--hairline-border)] bg-[var(--surface-low)] p-1',
        uxRadius('pill'),
        fullWidth ? 'flex w-full' : 'inline-flex max-w-full',
        className,
      )}
    >
      <div
        ref={scrollRef}
        data-pill-scroll-container="true"
        onScroll={updateScrollEdges}
        className={cn(
          'max-w-full min-w-0 overflow-x-auto overscroll-x-contain no-scrollbar flex items-center',
          fullWidth && 'w-full',
          scrollContainerClassName,
        )}
      >
        {children}
      </div>

      {canScrollLeft && (
        <span
          aria-hidden="true"
          data-testid="pill-scroll-fade-left"
          className={cn(
            'pointer-events-none absolute inset-y-1 left-1 z-20 w-6 bg-gradient-to-r from-[var(--surface-low)] to-transparent',
            uxRadius('pill', 'start'),
          )}
        />
      )}

      {canScrollRight && (
        <span
          aria-hidden="true"
          data-testid="pill-scroll-fade-right"
          className={cn(
            'pointer-events-none absolute inset-y-1 right-1 z-20 w-6 bg-gradient-to-l from-[var(--surface-low)] to-transparent',
            uxRadius('pill', 'end'),
          )}
        />
      )}
    </div>
  );
};

ScrollablePillShell.displayName = 'ScrollablePillShell';
