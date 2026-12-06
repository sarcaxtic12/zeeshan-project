import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { animate, m, useMotionValue } from 'motion/react';
import { cn } from '../cn';
import { useReducedMotion } from './useReducedMotion';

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
   * Retained for API compatibility with expanding mobile dock labels;
   * ResizeObserver + Motion spring retargeting tracks label expansion smoothly.
   */
  collapseInactiveLabels?: boolean;
  /**
   * Enables horizontal pointer-drag scrubbing across pill items.
   * Normal taps (< 6px movement) still trigger standard button clicks.
   */
  draggable?: boolean;
  /**
   * Invoked when a drag gesture releases over a pill item.
   */
  onSelectId?: (id: string) => void;
  indicatorClassName?: string;
  className?: string;
  'data-testid'?: string;
}

interface PillBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SPRING_TRANSITION = {
  type: 'spring' as const,
  stiffness: 480,
  damping: 36,
  mass: 0.8,
};

const DRAG_THRESHOLD_PX = 6;

function escapeSelectorValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function measurePillBox(trackEl: HTMLElement, itemEl: HTMLElement): PillBox {
  const trackRect = trackEl.getBoundingClientRect();
  const itemRect = itemEl.getBoundingClientRect();
  return {
    x: itemRect.left - trackRect.left + trackEl.scrollLeft,
    y: itemRect.top - trackRect.top + trackEl.scrollTop,
    width: itemRect.width,
    height: itemRect.height,
  };
}

function boxesClose(a: PillBox | null, b: PillBox, eps = 0.5): boolean {
  if (!a) return false;
  return (
    Math.abs(a.x - b.x) < eps &&
    Math.abs(a.y - b.y) < eps &&
    Math.abs(a.width - b.width) < eps &&
    Math.abs(a.height - b.height) < eps
  );
}

/**
 * Compositor-driven sliding pill indicator for docks, tabs, and segmented controls.
 * Animates `x` and `width` via Motion springs (or instant jump under reduced motion),
 * supports optional pointer-drag scrubbing, and falls back cleanly in non-layout environments.
 */
export const SlidingPillTrack: React.FC<SlidingPillTrackProps> = ({
  activeId,
  children,
  collapseInactiveLabels = false,
  draggable = false,
  onSelectId,
  indicatorClassName = 'bg-[var(--accent)] shadow-sm',
  className,
  'data-testid': dataTestId,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const [indicatorReady, setIndicatorReady] = useState(false);

  const indicatorX = useMotionValue(0);
  const indicatorY = useMotionValue(0);
  const indicatorWidth = useMotionValue(0);
  const indicatorHeight = useMotionValue(0);

  const hasSnappedInitialRef = useRef(false);
  const lastTargetBoxRef = useRef<PillBox | null>(null);
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  // Pointer-drag tracking refs
  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const isDraggingRef = useRef(false);
  const dragTargetIdRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);

  const moveIndicatorTo = useCallback(
    (box: PillBox, instant: boolean) => {
      lastTargetBoxRef.current = box;
      if (instant || reducedMotionRef.current) {
        indicatorX.jump(box.x);
        indicatorY.jump(box.y);
        indicatorWidth.jump(box.width);
        indicatorHeight.jump(box.height);
        return;
      }
      animate(indicatorX, box.x, SPRING_TRANSITION);
      animate(indicatorY, box.y, SPRING_TRANSITION);
      animate(indicatorWidth, box.width, SPRING_TRANSITION);
      animate(indicatorHeight, box.height, SPRING_TRANSITION);
    },
    [indicatorHeight, indicatorWidth, indicatorX, indicatorY],
  );

  const syncToItemId = useCallback(
    (targetId: string, forceInstant = false) => {
      const trackEl = trackRef.current;
      if (!trackEl || typeof window === 'undefined') return;

      const trackRect = trackEl.getBoundingClientRect();
      if (trackRect.width <= 0 || trackRect.height <= 0) {
        return;
      }

      const activeEl = trackEl.querySelector<HTMLElement>(
        `[data-pill-id="${escapeSelectorValue(targetId)}"]`,
      );
      if (!activeEl) {
        setIndicatorReady(false);
        return;
      }

      const box = measurePillBox(trackEl, activeEl);
      if (box.width <= 0 || box.height <= 0) {
        return;
      }

      const shouldSnap = forceInstant || !hasSnappedInitialRef.current;
      hasSnappedInitialRef.current = true;

      if (shouldSnap || !boxesClose(lastTargetBoxRef.current, box)) {
        moveIndicatorTo(box, shouldSnap);
      }
      setIndicatorReady(true);
    },
    [moveIndicatorTo],
  );

  useLayoutEffect(() => {
    if (isDraggingRef.current) return;
    syncToItemId(activeId);
  }, [activeId, collapseInactiveLabels, syncToItemId]);

  // Smoothly re-sync on resize or font load without killing in-flight transitions
  useEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl || typeof window === 'undefined') return;

    const syncIfIdle = () => {
      if (!hasSnappedInitialRef.current || isDraggingRef.current) return;
      syncToItemId(activeId);
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(syncIfIdle);
      ro.observe(trackEl);
      const activeEl = trackEl.querySelector<HTMLElement>(
        `[data-pill-id="${escapeSelectorValue(activeId)}"]`,
      );
      if (activeEl) {
        ro.observe(activeEl);
      }
    }

    let fontCancelled = false;
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!fontCancelled) {
          syncIfIdle();
        }
      });
    }

    return () => {
      fontCancelled = true;
      ro?.disconnect();
    };
  }, [activeId, syncToItemId]);

  const clearDragTargets = (trackEl: HTMLElement | null) => {
    if (!trackEl) return;
    const items = trackEl.querySelectorAll<HTMLElement>('[data-drag-target]');
    items.forEach((el) => {
      el.removeAttribute('data-drag-target');
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggable) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    pointerIdRef.current = e.pointerId;
    startXRef.current = e.clientX;
    isDraggingRef.current = false;
    dragTargetIdRef.current = null;
    suppressClickRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggable || pointerIdRef.current !== e.pointerId) return;
    const trackEl = trackRef.current;
    if (!trackEl) return;

    const dx = Math.abs(e.clientX - startXRef.current);
    if (!isDraggingRef.current) {
      if (dx <= DRAG_THRESHOLD_PX) return;
      isDraggingRef.current = true;
      if (typeof trackEl.setPointerCapture === 'function') {
        try {
          trackEl.setPointerCapture(e.pointerId);
        } catch {
          // ignore if capture is unavailable in synthetic test environments
        }
      }
    }

    const items = Array.from(
      trackEl.querySelectorAll<HTMLElement>('[data-pill-id]'),
    );
    if (items.length === 0) return;

    const trackRect = trackEl.getBoundingClientRect();
    let hoveredItem = items[0];
    let bestDist = Number.POSITIVE_INFINITY;

    for (const item of items) {
      const rect = item.getBoundingClientRect();
      if (e.clientX >= rect.left && e.clientX <= rect.right) {
        hoveredItem = item;
        break;
      }
      const center = rect.left + rect.width / 2;
      const dist = Math.abs(e.clientX - center);
      if (dist < bestDist) {
        bestDist = dist;
        hoveredItem = item;
      }
    }

    const hoveredId = hoveredItem.dataset.pillId ?? null;
    if (dragTargetIdRef.current !== hoveredId) {
      clearDragTargets(trackEl);
      hoveredItem.setAttribute('data-drag-target', 'true');
      dragTargetIdRef.current = hoveredId;
    }

    const hoveredBox = measurePillBox(trackEl, hoveredItem);
    const firstBox = measurePillBox(trackEl, items[0]);
    const lastBox = measurePillBox(trackEl, items[items.length - 1]);
    const minX = firstBox.x;
    const maxX = Math.max(minX, lastBox.x + lastBox.width - hoveredBox.width);
    const pointerXInTrack = e.clientX - trackRect.left + trackEl.scrollLeft;
    const clampedX = Math.min(
      maxX,
      Math.max(minX, pointerXInTrack - hoveredBox.width / 2),
    );

    indicatorX.jump(clampedX);
    indicatorY.jump(hoveredBox.y);
    indicatorHeight.jump(hoveredBox.height);
    if (reducedMotionRef.current) {
      indicatorWidth.jump(hoveredBox.width);
    } else {
      animate(indicatorWidth, hoveredBox.width, SPRING_TRANSITION);
    }
    setIndicatorReady(true);
  };

  const finishDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    if (!draggable || pointerIdRef.current !== e.pointerId) return;
    const trackEl = trackRef.current;
    const wasDragging = isDraggingRef.current;
    const targetId = dragTargetIdRef.current;

    clearDragTargets(trackEl);
    if (
      wasDragging &&
      trackEl &&
      typeof trackEl.releasePointerCapture === 'function'
    ) {
      try {
        if (
          typeof trackEl.hasPointerCapture !== 'function' ||
          trackEl.hasPointerCapture(e.pointerId)
        ) {
          trackEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore release errors
      }
    }

    pointerIdRef.current = null;
    isDraggingRef.current = false;
    dragTargetIdRef.current = null;

    if (!wasDragging) return;

    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);

    if (!cancelled && targetId && targetId !== activeId && onSelectId) {
      onSelectId(targetId);
      syncToItemId(targetId);
    } else {
      syncToItemId(activeId);
    }
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <SlidingPillContext.Provider value={{ indicatorReady }}>
      <div
        ref={trackRef}
        data-testid={dataTestId}
        style={draggable ? { touchAction: 'none' } : undefined}
        onPointerDown={draggable ? handlePointerDown : undefined}
        onPointerMove={draggable ? handlePointerMove : undefined}
        onPointerUp={draggable ? (e) => finishDrag(e, false) : undefined}
        onPointerCancel={draggable ? (e) => finishDrag(e, true) : undefined}
        onClickCapture={draggable ? handleClickCapture : undefined}
        className={cn('relative', className)}
      >
        <m.span
          aria-hidden="true"
          data-testid="sliding-pill-indicator"
          style={{
            x: indicatorX,
            y: indicatorY,
            width: indicatorWidth,
            height: indicatorHeight,
          }}
          className={cn(
            'sliding-pill-indicator pointer-events-none absolute left-0 top-0 z-0 rounded-full',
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
