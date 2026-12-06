import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { cn } from '../cn';

interface SlidingPillContextValue {
  indicatorReady: boolean;
}

const SlidingPillContext = createContext<SlidingPillContextValue>({
  indicatorReady: false,
});

export function useSlidingPillIndicatorReady(): boolean {
  return useContext(SlidingPillContext).indicatorReady;
}

export interface SlidingPillTrackProps {
  activeId: string;
  children: React.ReactNode;
  /**
   * When true, computes resting clip-path insets using collapsed item widths
   * around the active item so horizontal active-label expansion and the sliding
   * indicator finish in one synchronized compositor pass without mid-flight restarts.
   */
  collapseInactiveLabels?: boolean;
  indicatorClassName?: string;
  className?: string;
  'data-testid'?: string;
}

interface ClipInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function measureDirectBox(
  trackEl: HTMLElement,
  activeEl: HTMLElement,
): ClipInsets {
  const trackRect = trackEl.getBoundingClientRect();
  const activeRect = activeEl.getBoundingClientRect();
  return {
    top: Math.max(0, activeRect.top - trackRect.top),
    right: Math.max(0, trackRect.right - activeRect.right),
    bottom: Math.max(0, trackRect.bottom - activeRect.bottom),
    left: Math.max(0, activeRect.left - trackRect.left),
  };
}

function measureCollapsedItemWidth(el: HTMLElement): number {
  const cs = window.getComputedStyle(el);
  const padL = Number.parseFloat(cs.paddingLeft) || 0;
  const padR = Number.parseFloat(cs.paddingRight) || 0;
  const borderL = Number.parseFloat(cs.borderLeftWidth) || 0;
  const borderR = Number.parseFloat(cs.borderRightWidth) || 0;
  const iconEl = el.querySelector<HTMLElement>('[data-pill-icon]');
  const iconW = iconEl ? iconEl.getBoundingClientRect().width : 0;
  if (iconW > 0) {
    return borderL + padL + iconW + padR + borderR;
  }
  return el.getBoundingClientRect().height || el.getBoundingClientRect().width;
}

function measureCollapsedModeTarget(
  trackEl: HTMLElement,
  items: HTMLElement[],
  activeIndex: number,
): ClipInsets {
  const trackCs = window.getComputedStyle(trackEl);
  const trackRect = trackEl.getBoundingClientRect();
  const activeRect = items[activeIndex].getBoundingClientRect();
  const padL = Number.parseFloat(trackCs.paddingLeft) || 0;
  const padR = Number.parseFloat(trackCs.paddingRight) || 0;
  const borderL = Number.parseFloat(trackCs.borderLeftWidth) || 0;
  const borderR = Number.parseFloat(trackCs.borderRightWidth) || 0;
  const gap = Number.parseFloat(trackCs.columnGap) || 0;

  let leftSum = borderL + padL + activeIndex * gap;
  for (let i = 0; i < activeIndex; i += 1) {
    leftSum += measureCollapsedItemWidth(items[i]);
  }

  let rightSum =
    borderR + padR + Math.max(0, items.length - 1 - activeIndex) * gap;
  for (let i = activeIndex + 1; i < items.length; i += 1) {
    rightSum += measureCollapsedItemWidth(items[i]);
  }

  return {
    top: Math.max(0, activeRect.top - trackRect.top),
    right: Math.max(0, rightSum),
    bottom: Math.max(0, trackRect.bottom - activeRect.bottom),
    left: Math.max(0, leftSum),
  };
}

function insetsClose(
  a: ClipInsets | null,
  b: ClipInsets,
  eps = 0.25,
): boolean {
  if (!a) return false;
  return (
    Math.abs(a.top - b.top) < eps &&
    Math.abs(a.right - b.right) < eps &&
    Math.abs(a.bottom - b.bottom) < eps &&
    Math.abs(a.left - b.left) < eps
  );
}

/**
 * Generic, state-driven sliding highlight indicator for pill docks, tabs, and segmented controls.
 * Uses CSS `clip-path: inset(... round 9999px)` so curved capsule ends never warp
 * and layout/CLS stays at zero. Falls back automatically when rendered in non-layout environments (jsdom).
 */
export const SlidingPillTrack: React.FC<SlidingPillTrackProps> = ({
  activeId,
  children,
  collapseInactiveLabels = false,
  indicatorClassName = 'bg-[var(--accent)] shadow-sm',
  className,
  'data-testid': dataTestId,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [insets, setInsets] = useState<ClipInsets | null>(null);
  const [indicatorReady, setIndicatorReady] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const hasSnappedInitialRef = useRef(false);
  const prevActiveIdRef = useRef(activeId);
  const transitioningUntilRef = useRef(0);
  const settleTimerRef = useRef<number | null>(null);
  const insetsRef = useRef<ClipInsets | null>(null);
  insetsRef.current = insets;

  const commitInsets = (next: ClipInsets) => {
    if (!insetsClose(insetsRef.current, next)) {
      insetsRef.current = next;
      setInsets(next);
    }
  };

  useLayoutEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl || typeof window === 'undefined') return;

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }

    const trackRect = trackEl.getBoundingClientRect();
    if (trackRect.width <= 0 || trackRect.height <= 0) {
      return;
    }

    const items = Array.from(
      trackEl.querySelectorAll<HTMLElement>('[data-pill-id]'),
    );
    const activeIndex = items.findIndex(
      (el) => el.dataset.pillId === activeId,
    );

    if (activeIndex === -1) {
      setIndicatorReady(false);
      return;
    }

    const activeChanged = prevActiveIdRef.current !== activeId;
    prevActiveIdRef.current = activeId;

    if (!hasSnappedInitialRef.current) {
      hasSnappedInitialRef.current = true;
      setIsResizing(true);
      commitInsets(measureDirectBox(trackEl, items[activeIndex]));
      setIndicatorReady(true);
      return;
    }

    if (collapseInactiveLabels && activeChanged) {
      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      transitioningUntilRef.current = now + 340;
      const predicted = measureCollapsedModeTarget(trackEl, items, activeIndex);
      commitInsets(predicted);
      setIndicatorReady(true);

      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        transitioningUntilRef.current = 0;
        const currentTrack = trackRef.current;
        if (!currentTrack) return;
        const currentActive = currentTrack.querySelector<HTMLElement>(
          `[data-pill-id="${CSS?.escape ? CSS.escape(activeId) : activeId}"]`,
        );
        if (!currentActive) return;
        const exact = measureDirectBox(currentTrack, currentActive);
        if (!insetsClose(insetsRef.current, exact, 0.5)) {
          setIsResizing(true);
          commitInsets(exact);
        }
      }, 340);
      return;
    }

    commitInsets(measureDirectBox(trackEl, items[activeIndex]));
    setIndicatorReady(true);
  }, [activeId, collapseInactiveLabels]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
  }, []);

  // Clear snap lock after two animation frames so the non-transitioned snap frame paints first
  useEffect(() => {
    if (!isResizing || typeof window === 'undefined') return;
    if (typeof window.requestAnimationFrame !== 'function') {
      setIsResizing(false);
      return;
    }
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setIsResizing(false);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [isResizing]);

  // Keep indicator aligned on viewport resize or font load (outside active mobile slide window)
  useEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl || typeof window === 'undefined') return;

    const syncExact = () => {
      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now < transitioningUntilRef.current) return;
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const activeEl = trackEl.querySelector<HTMLElement>(
        `[data-pill-id="${CSS?.escape ? CSS.escape(activeId) : activeId}"]`,
      );
      if (!activeEl) return;
      const exact = measureDirectBox(trackEl, activeEl);
      if (!insetsClose(insetsRef.current, exact)) {
        setIsResizing(true);
        commitInsets(exact);
      }
      setIndicatorReady(true);
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => {
        if (!hasSnappedInitialRef.current) return;
        syncExact();
      });
      ro.observe(trackEl);
    }

    let fontCancelled = false;
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!fontCancelled && hasSnappedInitialRef.current) {
          syncExact();
        }
      });
    }

    return () => {
      fontCancelled = true;
      ro?.disconnect();
    };
  }, [activeId]);

  const clipPathValue = insets
    ? `inset(${insets.top.toFixed(1)}px ${insets.right.toFixed(1)}px ${insets.bottom.toFixed(1)}px ${insets.left.toFixed(1)}px round 9999px)`
    : undefined;

  return (
    <SlidingPillContext.Provider value={{ indicatorReady }}>
      <div
        ref={trackRef}
        data-testid={dataTestId}
        data-resizing={isResizing ? 'true' : undefined}
        className={cn('relative', className)}
      >
        <span
          aria-hidden="true"
          data-testid="sliding-pill-indicator"
          style={
            clipPathValue
              ? {
                  clipPath: clipPathValue,
                  WebkitClipPath: clipPathValue,
                }
              : undefined
          }
          className={cn(
            'sliding-pill-indicator pointer-events-none absolute inset-0 z-0 rounded-pill',
            indicatorClassName,
            indicatorReady ? 'opacity-100' : 'opacity-0',
          )}
        />
        {children}
      </div>
    </SlidingPillContext.Provider>
  );
};

SlidingPillTrack.displayName = 'SlidingPillTrack';
