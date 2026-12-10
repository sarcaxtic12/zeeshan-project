import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { animate, useMotionValue, type MotionValue } from 'motion/react';
import { useReducedMotion } from './useReducedMotion';

export interface UseMagneticSwitchDragOptions {
  checked: boolean;
  disabled?: boolean;
  /** Horizontal travel distance of the switch thumb in pixels. */
  travelPx: number;
  onChange: (nextChecked: boolean) => void;
}

export interface UseMagneticSwitchDragResult {
  thumbX: MotionValue<number>;
  thumbScale: MotionValue<number>;
  isDragging: boolean;
  /** Live checked preview while dragging past the midpoint (falls back to `checked` at rest). */
  visualChecked: boolean;
  handlePointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  handleClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

const SWITCH_DRAG_THRESHOLD_PX = 4;
const SWITCH_MAGNETIC_PULL = 0.22;
const SWITCH_DRAG_SCALE = 1.08;
const SWITCH_FLICK_VELOCITY_PX_PER_MS = 0.35;
const SWITCH_FLICK_MIN_DELTA_PX = 6;

const SWITCH_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 32,
  mass: 0.75,
};

const SWITCH_DRAG_FOLLOW_SPRING = {
  type: 'spring' as const,
  stiffness: 680,
  damping: 42,
  mass: 0.45,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Reusable pointer-captured horizontal drag hook for binary pill switches.
 * Supports smooth magnetic thumb scrubbing (`> 4px`), subtle lift scale (`1.08`),
 * midpoint / flick commit on release, trailing click suppression, normal tap &
 * keyboard toggle preservation, and reduced-motion instant jumps.
 */
export function useMagneticSwitchDrag({
  checked,
  disabled = false,
  travelPx,
  onChange,
}: UseMagneticSwitchDragOptions): UseMagneticSwitchDragResult {
  const reducedMotion = useReducedMotion();
  const thumbX = useMotionValue(checked ? travelPx : 0);
  const thumbScale = useMotionValue(1);

  const [isDragging, setIsDragging] = useState(false);
  const [dragPreviewChecked, setDragPreviewChecked] = useState<boolean | null>(
    null,
  );

  const hasMountedRef = useRef(false);
  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const travelPxRef = useRef(travelPx);
  travelPxRef.current = travelPx;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const pointerIdRef = useRef<number | null>(null);
  const captureElRef = useRef<HTMLButtonElement | null>(null);
  const startXRef = useRef(0);
  const baseXRef = useRef(0);
  const lastXRef = useRef(0);
  const lastTimeRef = useRef(0);
  const velocityXRef = useRef(0);
  const lastDeltaXRef = useRef(0);
  const progressRef = useRef(checked ? 1 : 0);
  const isDraggingRef = useRef(false);
  const suppressClickRef = useRef(false);
  const windowCleanupRef = useRef<(() => void) | null>(null);

  const detachWindowListeners = useCallback(() => {
    if (windowCleanupRef.current) {
      windowCleanupRef.current();
      windowCleanupRef.current = null;
    }
  }, []);

  // Sync thumb position when `checked` or `travelPx` changes outside active drags
  useEffect(() => {
    if (isDraggingRef.current) return;
    const targetX = checked ? travelPx : 0;
    if (!hasMountedRef.current || reducedMotion) {
      hasMountedRef.current = true;
      thumbX.jump(targetX);
      return;
    }
    animate(thumbX, targetX, SWITCH_SPRING);
  }, [checked, reducedMotion, thumbX, travelPx]);

  useEffect(() => {
    return () => {
      detachWindowListeners();
      isDraggingRef.current = false;
      pointerIdRef.current = null;
      captureElRef.current = null;
    };
  }, [detachWindowListeners]);

  const processPointerMove = useCallback(
    (e: PointerEvent) => {
      const pointerId = e.pointerId ?? 0;
      if (pointerIdRef.current !== pointerId) return;

      const deltaX = e.clientX - startXRef.current;
      if (!isDraggingRef.current) {
        if (Math.abs(deltaX) <= SWITCH_DRAG_THRESHOLD_PX) return;
        isDraggingRef.current = true;
        setIsDragging(true);
        const captureEl = captureElRef.current;
        if (captureEl && typeof captureEl.setPointerCapture === 'function') {
          try {
            captureEl.setPointerCapture(pointerId);
          } catch {
            // ignore capture failures (window listeners still track drag)
          }
        }
        if (!reducedMotionRef.current) {
          animate(thumbScale, SWITCH_DRAG_SCALE, SWITCH_SPRING);
        }
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = Math.max(1, now - lastTimeRef.current);
      velocityXRef.current = (e.clientX - lastXRef.current) / dt;
      lastXRef.current = e.clientX;
      lastTimeRef.current = now;
      lastDeltaXRef.current = deltaX;

      const travel = Math.max(1, travelPxRef.current);
      const rawX = clamp(baseXRef.current + deltaX, 0, travel);
      const progress = rawX / travel;
      progressRef.current = progress;

      const nextPreview = progress >= 0.5;
      setDragPreviewChecked(nextPreview);

      const nearestX = nextPreview ? travel : 0;
      const blendedX = clamp(
        rawX + (nearestX - rawX) * SWITCH_MAGNETIC_PULL,
        0,
        travel,
      );

      if (reducedMotionRef.current) {
        thumbX.jump(nearestX);
      } else {
        animate(thumbX, blendedX, SWITCH_DRAG_FOLLOW_SPRING);
      }
    },
    [thumbScale, thumbX],
  );

  const finishDrag = useCallback(
    (pointerId: number, cancelled: boolean) => {
      if (pointerIdRef.current !== pointerId) return;
      detachWindowListeners();

      const captureEl = captureElRef.current;
      const wasDragging = isDraggingRef.current;

      if (
        wasDragging &&
        captureEl &&
        typeof captureEl.releasePointerCapture === 'function'
      ) {
        try {
          if (
            typeof captureEl.hasPointerCapture !== 'function' ||
            captureEl.hasPointerCapture(pointerId)
          ) {
            captureEl.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore release errors
        }
      }

      pointerIdRef.current = null;
      captureElRef.current = null;
      isDraggingRef.current = false;
      setIsDragging(false);
      setDragPreviewChecked(null);

      if (!wasDragging) return;

      suppressClickRef.current = true;
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }

      if (reducedMotionRef.current) {
        thumbScale.jump(1);
      } else {
        animate(thumbScale, 1, SWITCH_SPRING);
      }

      let nextChecked = checkedRef.current;
      if (!cancelled) {
        const isFlick =
          Math.abs(velocityXRef.current) >= SWITCH_FLICK_VELOCITY_PX_PER_MS &&
          Math.abs(lastDeltaXRef.current) >= SWITCH_FLICK_MIN_DELTA_PX;
        nextChecked = isFlick
          ? velocityXRef.current > 0
          : progressRef.current >= 0.5;
      }

      const targetX = nextChecked ? travelPxRef.current : 0;
      if (reducedMotionRef.current) {
        thumbX.jump(targetX);
      } else {
        animate(thumbX, targetX, SWITCH_SPRING);
      }

      if (!cancelled && nextChecked !== checkedRef.current) {
        onChangeRef.current(nextChecked);
      }
    },
    [detachWindowListeners, thumbScale, thumbX],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (disabledRef.current || typeof window === 'undefined') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      detachWindowListeners();

      const pointerId = e.pointerId ?? 0;
      pointerIdRef.current = pointerId;
      captureElRef.current = e.currentTarget;
      startXRef.current = e.clientX;
      baseXRef.current = checkedRef.current ? travelPxRef.current : 0;
      lastXRef.current = e.clientX;
      lastTimeRef.current =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      velocityXRef.current = 0;
      lastDeltaXRef.current = 0;
      progressRef.current = checkedRef.current ? 1 : 0;
      isDraggingRef.current = false;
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

      windowCleanupRef.current = () => {
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerCancel);
      };
    },
    [detachWindowListeners, finishDrag, processPointerMove],
  );

  const handleClick = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!disabledRef.current) {
      onChangeRef.current(!checkedRef.current);
    }
  }, []);

  const visualChecked =
    isDragging && dragPreviewChecked !== null ? dragPreviewChecked : checked;

  return {
    thumbX,
    thumbScale,
    isDragging,
    visualChecked,
    handlePointerDown,
    handleClick,
  };
}
