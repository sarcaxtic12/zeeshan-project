import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  AnimatePresence,
  animate,
  m,
  useMotionValue,
  useTransform,
} from 'motion/react';
import { cn } from '../cn';
import { uxRadius } from '../ux';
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
   * Computes deterministic resting geometry from collapsed icon widths + active
   * expanded label width so expanding mobile dock labels never chase mid-transition
   * ResizeObserver frames.
   */
  collapseInactiveLabels?: boolean;
  /**
   * Enables horizontal pointer-drag scrubbing across pill items with magnetic
   * detent blending and pop-out lens lift.
   * Normal taps (<= 5px movement) still trigger standard button clicks.
   */
  draggable?: boolean;
  /**
   * Invoked when a drag gesture releases over a different pill item.
   */
  onSelectId?: (id: string) => void;
  /**
   * Optional callback fired when horizontal pointer drag starts (`true`) and
   * ends or cancels (`false`).
   */
  onDragStateChange?: (dragging: boolean) => void;
  /**
   * Optional label resolver for a floating pill preview rendered directly above
   * the dragged highlight showing the currently hovered item's full title.
   */
  getDragLabel?: (id: string) => string;
  /**
   * Optional scale factor applied to the sliding pill indicator while dragging
   * (defaults to `1.07` for nav docks; compact segmented/tab controls use `1.04`).
   */
  dragScale?: number;
  indicatorClassName?: string;
  className?: string;
  'data-testid'?: string;
}

interface PillBox {
  x: number;
  width: number;
}

interface DragItemSnapshot {
  id: string;
  el: HTMLElement;
  box: PillBox;
}

const SPRING_TRANSITION = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 32,
  mass: 0.75,
};

const DRAG_FOLLOW_SPRING = {
  type: 'spring' as const,
  stiffness: 680,
  damping: 42,
  mass: 0.45,
};

const DRAG_PREVIEW_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 34,
  mass: 0.65,
};

const DRAG_THRESHOLD_PX = 4;
const MIN_PILL_WIDTH = 36;
const SETTLE_DELAY_MS = 260;
const MAGNETIC_PULL_FACTOR = 0.35;
const DEFAULT_DRAG_SCALE = 1.07;
const OVERFLOW_TOLERANCE_PX = 2;
const EDGE_AUTOSCROLL_ZONE_PX = 28;
const EDGE_AUTOSCROLL_STEP_PX = 14;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isPillDisabled(el: HTMLElement): boolean {
  return (
    el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
  );
}

function findScrollContainer(trackEl: HTMLElement): HTMLElement | null {
  const marked = trackEl.closest<HTMLElement>(
    '[data-pill-scroll-container="true"]',
  );
  if (marked) return marked;
  if (typeof window === 'undefined') return null;

  let parent = trackEl.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const overflowX = window.getComputedStyle(parent).overflowX;
    if (overflowX === 'auto' || overflowX === 'scroll') {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

function isContainerOverflowing(container: HTMLElement | null): boolean {
  if (!container) return false;
  return container.scrollWidth > container.clientWidth + OVERFLOW_TOLERANCE_PX;
}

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
    x: Math.round(
      itemRect.left - trackRect.left - trackEl.clientLeft + trackEl.scrollLeft,
    ),
    width: Math.round(itemRect.width),
  };
}

function boxesClose(a: PillBox | null, b: PillBox, eps = 0.5): boolean {
  if (!a) return false;
  return Math.abs(a.x - b.x) < eps && Math.abs(a.width - b.width) < eps;
}

/**
 * Computes the deterministic final resting box of `targetId` inside `trackEl`.
 * When `collapseInactiveLabels` is enabled, uses each tab's collapsed icon width
 * plus the active tab's natural expanded label width so the spring arcs directly
 * to the final destination without chasing CSS `grid-template-columns` frames.
 */
function computeDeterministicPillBox(
  trackEl: HTMLElement,
  targetId: string,
  collapseInactiveLabels: boolean,
): PillBox | null {
  const items = Array.from(
    trackEl.querySelectorAll<HTMLElement>('[data-pill-id]'),
  );
  const targetIdx = items.findIndex((el) => el.dataset.pillId === targetId);
  if (targetIdx < 0) return null;

  const targetEl = items[targetIdx];
  const liveTargetBox = measurePillBox(trackEl, targetEl);

  if (!collapseInactiveLabels) {
    return liveTargetBox;
  }

  const trackStyle = window.getComputedStyle(trackEl);
  const gap = parseFloat(trackStyle.columnGap || trackStyle.gap || '0') || 0;
  const padLeft = parseFloat(trackStyle.paddingLeft || '0') || 0;

  let cursorX = padLeft;
  let targetX = liveTargetBox.x;
  let targetWidth = liveTargetBox.width;
  let canComputeDeterministic = true;

  for (let i = 0; i < items.length; i += 1) {
    const el = items[i];
    const labelWrap = el.querySelector<HTMLElement>('.pill-tab-label-wrap');
    const iconEl = el.querySelector<HTMLElement>('[data-pill-icon]');
    const itemStyle = window.getComputedStyle(el);
    const padX =
      (parseFloat(itemStyle.paddingLeft) || 0) +
      (parseFloat(itemStyle.paddingRight) || 0);
    const borderX =
      (parseFloat(itemStyle.borderLeftWidth) || 0) +
      (parseFloat(itemStyle.borderRightWidth) || 0);
    const minW = parseFloat(itemStyle.minWidth) || 0;

    let collapsedWidth: number;
    let expandedExtraWidth = 0;

    if (labelWrap) {
      const iconWidth = iconEl ? iconEl.getBoundingClientRect().width : 0;
      collapsedWidth = Math.max(minW, padX + borderX + iconWidth);
      const labelInner = labelWrap.querySelector<HTMLElement>(
        '.pill-tab-label-inner',
      );
      const labelTextEl = labelInner?.firstElementChild as HTMLElement | null;
      const intrinsicLabelWidth = Math.max(
        labelInner?.scrollWidth ?? 0,
        labelTextEl ? labelTextEl.getBoundingClientRect().width : 0,
        labelTextEl?.offsetWidth ?? 0,
      );
      expandedExtraWidth = intrinsicLabelWidth;
    } else {
      collapsedWidth = el.getBoundingClientRect().width;
    }

    if (collapsedWidth <= 0) {
      canComputeDeterministic = false;
      break;
    }

    const finalWidth =
      i === targetIdx
        ? Math.max(MIN_PILL_WIDTH, collapsedWidth + expandedExtraWidth)
        : collapsedWidth;

    if (i === targetIdx) {
      targetX = cursorX;
      targetWidth = finalWidth;
    }

    cursorX += finalWidth + gap;
  }

  if (!canComputeDeterministic) {
    return {
      x: liveTargetBox.x,
      width:
        liveTargetBox.width > 0
          ? Math.round(Math.max(MIN_PILL_WIDTH, liveTargetBox.width))
          : 0,
    };
  }

  return {
    x: Math.round(targetX),
    width: Math.round(Math.max(MIN_PILL_WIDTH, targetWidth)),
  };
}

function snapshotDragItems(trackEl: HTMLElement): DragItemSnapshot[] {
  const items = Array.from(
    trackEl.querySelectorAll<HTMLElement>('[data-pill-id]'),
  );
  const snapshots: DragItemSnapshot[] = [];
  for (const el of items) {
    const id = el.dataset.pillId;
    if (!id || isPillDisabled(el)) continue;
    snapshots.push({
      id,
      el,
      box: measurePillBox(trackEl, el),
    });
  }
  return snapshots;
}

function findHoveredIndex(
  boxes: readonly DragItemSnapshot[],
  pointerXInTrack: number,
): number {
  if (boxes.length <= 1) return 0;
  for (let i = 0; i < boxes.length - 1; i += 1) {
    const cur = boxes[i].box;
    const next = boxes[i + 1].box;
    const midpoint = (cur.x + cur.width + next.x) / 2;
    if (pointerXInTrack < midpoint) {
      return i;
    }
  }
  return boxes.length - 1;
}

/**
 * Compositor-driven sliding pill indicator for docks, tabs, and segmented controls.
 * Animates `x` and `width` via Motion springs (or instant jump under reduced motion),
 * computes deterministic resting geometry for collapsing mobile docks, supports
 * overflow-safe magnetic detent pointer-drag scrubbing with pop-out lift and floating
 * title preview, and falls back cleanly in non-layout environments.
 */
export const SlidingPillTrack: React.FC<SlidingPillTrackProps> = ({
  activeId,
  children,
  collapseInactiveLabels = false,
  draggable = false,
  onSelectId,
  onDragStateChange,
  getDragLabel,
  dragScale = DEFAULT_DRAG_SCALE,
  indicatorClassName = 'bg-[var(--accent)] shadow-[var(--shadow-pill)]',
  className,
  'data-testid': dataTestId,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const [indicatorReady, setIndicatorReady] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const indicatorX = useMotionValue(0);
  const indicatorWidth = useMotionValue(0);
  const previewCenterX = useTransform<number, number>(
    [indicatorX, indicatorWidth],
    ([x, w]) => x + w / 2,
  );

  const hasSnappedInitialRef = useRef(false);
  const lastTargetBoxRef = useRef<PillBox | null>(null);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const onSelectIdRef = useRef(onSelectId);
  onSelectIdRef.current = onSelectId;
  const onDragStateChangeRef = useRef(onDragStateChange);
  onDragStateChangeRef.current = onDragStateChange;
  const collapseInactiveLabelsRef = useRef(collapseInactiveLabels);
  collapseInactiveLabelsRef.current = collapseInactiveLabels;

  // Deterministic label-expansion settle refs
  const settleTimerRef = useRef<number | null>(null);
  const transitioningUntilRef = useRef(0);

  // Pointer-drag tracking refs
  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const isDraggingRef = useRef(false);
  const dragTargetIdRef = useRef<string | null>(null);
  const dragBoxesRef = useRef<DragItemSnapshot[] | null>(null);
  const activeScrollContainerRef = useRef<HTMLElement | null>(null);
  const suppressClickRef = useRef(false);
  const windowDragCleanupRef = useRef<(() => void) | null>(null);

  const detachWindowDragListeners = useCallback(() => {
    if (windowDragCleanupRef.current) {
      windowDragCleanupRef.current();
      windowDragCleanupRef.current = null;
    }
  }, []);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const moveIndicatorTo = useCallback(
    (box: PillBox, instant: boolean) => {
      lastTargetBoxRef.current = box;
      if (instant || reducedMotionRef.current) {
        indicatorX.jump(box.x);
        indicatorWidth.jump(box.width);
        return;
      }
      animate(indicatorX, box.x, SPRING_TRANSITION);
      animate(indicatorWidth, box.width, SPRING_TRANSITION);
    },
    [indicatorWidth, indicatorX],
  );

  const syncToItemId = useCallback(
    (
      targetId: string,
      options: {
        forceInstant?: boolean;
        forceAnimate?: boolean;
        useLiveMeasurement?: boolean;
      } = {},
    ) => {
      const {
        forceInstant = false,
        forceAnimate = false,
        useLiveMeasurement = false,
      } = options;
      const trackEl = trackRef.current;
      if (!trackEl || typeof window === 'undefined') return;

      const trackRect = trackEl.getBoundingClientRect();
      if (trackRect.width <= 0 || trackRect.height <= 0) {
        return;
      }

      let box: PillBox | null = null;
      if (useLiveMeasurement || !collapseInactiveLabels) {
        const activeEl = trackEl.querySelector<HTMLElement>(
          `[data-pill-id="${escapeSelectorValue(targetId)}"]`,
        );
        if (!activeEl) {
          setIndicatorReady(false);
          return;
        }
        const liveBox = measurePillBox(trackEl, activeEl);
        box = collapseInactiveLabels
          ? {
              x: liveBox.x,
              width:
                liveBox.width > 0
                  ? Math.round(Math.max(MIN_PILL_WIDTH, liveBox.width))
                  : 0,
            }
          : liveBox;
      } else {
        box = computeDeterministicPillBox(trackEl, targetId, true);
        if (!box) {
          setIndicatorReady(false);
          return;
        }
      }

      if (box.width <= 0) {
        return;
      }

      const shouldSnap = forceInstant || !hasSnappedInitialRef.current;
      hasSnappedInitialRef.current = true;

      if (
        shouldSnap ||
        forceAnimate ||
        !boxesClose(lastTargetBoxRef.current, box)
      ) {
        moveIndicatorTo(box, shouldSnap);
      }
      setIndicatorReady(true);
    },
    [collapseInactiveLabels, moveIndicatorTo],
  );

  const scheduleSettleCheck = useCallback(
    (targetId: string) => {
      if (!collapseInactiveLabels || typeof window === 'undefined') return;
      clearSettleTimer();
      transitioningUntilRef.current = Date.now() + SETTLE_DELAY_MS;
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        if (isDraggingRef.current) return;
        if (activeIdRef.current !== targetId) return;
        syncToItemId(targetId, { useLiveMeasurement: true });
      }, SETTLE_DELAY_MS);
    },
    [clearSettleTimer, collapseInactiveLabels, syncToItemId],
  );

  useLayoutEffect(() => {
    if (isDraggingRef.current) return;
    syncToItemId(activeId);
    if (collapseInactiveLabels && hasSnappedInitialRef.current) {
      scheduleSettleCheck(activeId);
    }
  }, [activeId, collapseInactiveLabels, scheduleSettleCheck, syncToItemId]);

  useEffect(() => {
    return () => {
      clearSettleTimer();
      detachWindowDragListeners();
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        onDragStateChangeRef.current?.(false);
      }
    };
  }, [clearSettleTimer, detachWindowDragListeners]);

  // Re-sync on idle viewport/container resize or font load without chasing CSS transitions,
  // and keep overflow-safe drag mode in sync with the nearest horizontal scroll container.
  useEffect(() => {
    const trackEl = trackRef.current;
    if (!trackEl || typeof window === 'undefined') return;

    const scrollContainer = findScrollContainer(trackEl);

    const updateOverflowState = () => {
      const nextOverflowing = isContainerOverflowing(scrollContainer);
      setIsOverflowing((prev) =>
        prev === nextOverflowing ? prev : nextOverflowing,
      );
    };

    const syncIfIdle = () => {
      updateOverflowState();
      if (!hasSnappedInitialRef.current || isDraggingRef.current) return;
      if (collapseInactiveLabels && Date.now() < transitioningUntilRef.current) {
        return;
      }
      syncToItemId(activeId, { useLiveMeasurement: true });
    };

    updateOverflowState();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(syncIfIdle);
      ro.observe(trackEl);
      if (scrollContainer && scrollContainer !== trackEl) {
        ro.observe(scrollContainer);
      }
      if (!collapseInactiveLabels) {
        const activeEl = trackEl.querySelector<HTMLElement>(
          `[data-pill-id="${escapeSelectorValue(activeId)}"]`,
        );
        if (activeEl) {
          ro.observe(activeEl);
        }
      }
    }

    window.addEventListener('resize', syncIfIdle, { passive: true });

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
      window.removeEventListener('resize', syncIfIdle);
    };
  }, [activeId, collapseInactiveLabels, syncToItemId]);

  const clearDragTargets = (trackEl: HTMLElement | null) => {
    if (!trackEl) return;
    const items = trackEl.querySelectorAll<HTMLElement>('[data-drag-target]');
    items.forEach((el) => {
      el.removeAttribute('data-drag-target');
    });
  };

  const processPointerMove = useCallback(
    (e: PointerEvent) => {
      const pointerId = e.pointerId ?? 0;
      if (pointerIdRef.current !== pointerId) return;
      const trackEl = trackRef.current;
      if (!trackEl) return;

      const dx = Math.abs(e.clientX - startXRef.current);
      if (!isDraggingRef.current) {
        if (dx <= DRAG_THRESHOLD_PX) return;
        const snapshots = snapshotDragItems(trackEl);
        if (snapshots.length === 0) return;
        isDraggingRef.current = true;
        setIsDragging(true);
        onDragStateChangeRef.current?.(true);
        clearSettleTimer();
        dragBoxesRef.current = snapshots;
        if (typeof trackEl.setPointerCapture === 'function') {
          try {
            trackEl.setPointerCapture(pointerId);
          } catch {
            // ignore if capture is unavailable or dropped (window listeners still track)
          }
        }
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const boxes =
        dragBoxesRef.current && dragBoxesRef.current.length > 0
          ? dragBoxesRef.current
          : snapshotDragItems(trackEl);
      if (boxes.length === 0) return;

      // Gently auto-scroll overflowing ScrollablePillShell when dragging near left/right edges
      const scrollContainer = activeScrollContainerRef.current;
      if (scrollContainer && isContainerOverflowing(scrollContainer)) {
        const scrollRect = scrollContainer.getBoundingClientRect();
        const maxScrollLeft =
          scrollContainer.scrollWidth - scrollContainer.clientWidth;
        if (
          e.clientX < scrollRect.left + EDGE_AUTOSCROLL_ZONE_PX &&
          scrollContainer.scrollLeft > 0
        ) {
          const ratio = clamp(
            (scrollRect.left + EDGE_AUTOSCROLL_ZONE_PX - e.clientX) /
              EDGE_AUTOSCROLL_ZONE_PX,
            0.25,
            1,
          );
          scrollContainer.scrollLeft = Math.max(
            0,
            scrollContainer.scrollLeft -
              Math.round(EDGE_AUTOSCROLL_STEP_PX * ratio),
          );
        } else if (
          e.clientX > scrollRect.right - EDGE_AUTOSCROLL_ZONE_PX &&
          scrollContainer.scrollLeft < maxScrollLeft
        ) {
          const ratio = clamp(
            (e.clientX - (scrollRect.right - EDGE_AUTOSCROLL_ZONE_PX)) /
              EDGE_AUTOSCROLL_ZONE_PX,
            0.25,
            1,
          );
          scrollContainer.scrollLeft = Math.min(
            maxScrollLeft,
            scrollContainer.scrollLeft +
              Math.round(EDGE_AUTOSCROLL_STEP_PX * ratio),
          );
        }
      }

      const trackRect = trackEl.getBoundingClientRect();
      const pointerXInTrack =
        e.clientX - trackRect.left - trackEl.clientLeft + trackEl.scrollLeft;
      const hoveredIdx = findHoveredIndex(boxes, pointerXInTrack);
      const hovered = boxes[hoveredIdx];
      const hoveredId = hovered.id;
      const hoveredBox = hovered.box;

      if (dragTargetIdRef.current !== hoveredId) {
        clearDragTargets(trackEl);
        hovered.el.setAttribute('data-drag-target', 'true');
        dragTargetIdRef.current = hoveredId;
        setDragTargetId(hoveredId);
      }

      const pillWidth = Math.round(
        collapseInactiveLabelsRef.current
          ? Math.max(MIN_PILL_WIDTH, hoveredBox.width)
          : hoveredBox.width,
      );
      const firstBox = boxes[0].box;
      const lastBox = boxes[boxes.length - 1].box;
      const minX = firstBox.x;
      const maxX = Math.max(minX, lastBox.x + lastBox.width - pillWidth);

      const clampedPointerX = clamp(pointerXInTrack - pillWidth / 2, minX, maxX);
      const nearestCenterX = hoveredBox.x + (hoveredBox.width - pillWidth) / 2;
      const blendedX = clamp(
        clampedPointerX +
          (nearestCenterX - clampedPointerX) * MAGNETIC_PULL_FACTOR,
        minX,
        maxX,
      );

      // Invalidate resting box cache so release ALWAYS spring-snaps cleanly back to a tab
      lastTargetBoxRef.current = null;

      if (reducedMotionRef.current) {
        indicatorX.jump(blendedX);
        indicatorWidth.jump(pillWidth);
      } else {
        animate(indicatorX, blendedX, DRAG_FOLLOW_SPRING);
        animate(indicatorWidth, pillWidth, SPRING_TRANSITION);
      }
      setIndicatorReady(true);
    },
    [clearSettleTimer, indicatorWidth, indicatorX],
  );

  const finishDrag = useCallback(
    (pointerId: number, cancelled: boolean) => {
      if (pointerIdRef.current !== pointerId) return;
      detachWindowDragListeners();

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
            trackEl.hasPointerCapture(pointerId)
          ) {
            trackEl.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore release errors
        }
      }

      pointerIdRef.current = null;
      isDraggingRef.current = false;
      dragTargetIdRef.current = null;
      dragBoxesRef.current = null;
      activeScrollContainerRef.current = null;
      setIsDragging(false);
      setDragTargetId(null);

      if (!wasDragging) return;

      onDragStateChangeRef.current?.(false);

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);

      const currentActiveId = activeIdRef.current;
      const resolvedId = !cancelled && targetId ? targetId : currentActiveId;
      if (
        !cancelled &&
        targetId &&
        targetId !== currentActiveId &&
        onSelectIdRef.current
      ) {
        onSelectIdRef.current(targetId);
      }
      syncToItemId(resolvedId, { forceInstant: false, forceAnimate: true });
      if (collapseInactiveLabelsRef.current) {
        scheduleSettleCheck(resolvedId);
      }
    },
    [detachWindowDragListeners, scheduleSettleCheck, syncToItemId],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggable || typeof window === 'undefined') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const trackEl = trackRef.current;
    if (!trackEl) return;

    const targetPill =
      (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-pill-id]') ??
      null;
    if (targetPill && isPillDisabled(targetPill)) return;

    const scrollContainer = findScrollContainer(trackEl);
    const overflowing = isContainerOverflowing(scrollContainer);
    if (overflowing) {
      // Preserve native horizontal scrolling on inactive items inside overflowing strips;
      // grabbing the active pill initiates magnetic drag + edge auto-scroll.
      if (!targetPill || targetPill.dataset.pillId !== activeIdRef.current) {
        return;
      }
    }

    detachWindowDragListeners();

    const pointerId = e.pointerId ?? 0;
    pointerIdRef.current = pointerId;
    startXRef.current = e.clientX;
    isDraggingRef.current = false;
    dragTargetIdRef.current = null;
    dragBoxesRef.current = null;
    activeScrollContainerRef.current = overflowing ? scrollContainer : null;
    suppressClickRef.current = false;

    const onWindowPointerMove = (moveEvent: PointerEvent) => {
      processPointerMove(moveEvent);
    };
    const onWindowPointerUp = (upEvent: PointerEvent) => {
      finishDrag(upEvent.pointerId ?? 0, false);
    };
    const onWindowPointerCancel = (cancelEvent: PointerEvent) => {
      finishDrag(cancelEvent.pointerId ?? 0, true);
    };

    window.addEventListener('pointermove', onWindowPointerMove, {
      passive: false,
    });
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);

    windowDragCleanupRef.current = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const dragLabel =
    isDragging && dragTargetId && getDragLabel ? getDragLabel(dragTargetId) : '';

  const dragModeAttr = !draggable
    ? undefined
    : isOverflowing
      ? 'active-only'
      : 'true';

  const trackTouchStyle = !draggable
    ? undefined
    : isOverflowing
      ? { touchAction: 'pan-x pan-y' as const }
      : { touchAction: 'none' as const };

  return (
    <SlidingPillContext.Provider value={{ indicatorReady }}>
      <div
        ref={trackRef}
        data-testid={dataTestId}
        data-pill-draggable={dragModeAttr}
        data-dragging={isDragging ? 'true' : undefined}
        style={trackTouchStyle}
        onPointerDown={draggable ? handlePointerDown : undefined}
        onClickCapture={draggable ? handleClickCapture : undefined}
        className={cn(
          'group/pill-track relative',
          draggable && (isOverflowing ? 'select-none' : 'touch-none select-none'),
          className,
        )}
      >
        <m.span
          aria-hidden="true"
          data-testid="sliding-pill-indicator"
          animate={{ scale: isDragging && !reducedMotion ? dragScale : 1 }}
          transition={reducedMotion ? { duration: 0 } : SPRING_TRANSITION}
          style={{
            x: indicatorX,
            width: indicatorWidth,
          }}
          className={cn(
            'sliding-pill-indicator pointer-events-none absolute inset-y-0 left-0 z-0 rounded-full',
            indicatorClassName,
            isDragging && 'shadow-md ring-1 ring-[var(--border-strong)]',
            indicatorReady ? 'opacity-100' : 'opacity-0',
          )}
        />

        <AnimatePresence>
          {isDragging && dragLabel && (
            <m.div
              key="sliding-pill-drag-preview"
              data-testid="sliding-pill-drag-preview"
              aria-hidden="true"
              style={{
                x: previewCenterX,
                translate: '-50% 0',
                transformOrigin: 'center bottom',
              }}
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 6, scale: 0.92 }
              }
              animate={
                reducedMotion
                  ? { opacity: 1 }
                  : { opacity: 1, y: 0, scale: 1 }
              }
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 4, scale: 0.94 }
              }
              transition={
                reducedMotion ? { duration: 0.08 } : DRAG_PREVIEW_SPRING
              }
              className={cn(
                'pointer-events-none absolute left-0 bottom-[calc(100%+10px)] z-30 whitespace-nowrap border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1 text-xs font-semibold leading-tight text-[var(--text-primary)] shadow-md',
                uxRadius('pill'),
              )}
            >
              {dragLabel}
            </m.div>
          )}
        </AnimatePresence>

        {children}
      </div>
    </SlidingPillContext.Provider>
  );
};

SlidingPillTrack.displayName = 'SlidingPillTrack';
