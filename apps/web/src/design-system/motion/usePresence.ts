import { useEffect, useRef, useState } from 'react';
import { MOTION_TIMINGS_MS, useReducedMotion } from './useReducedMotion';

export type PresenceStatus = 'unmounted' | 'entering' | 'entered' | 'exiting';

export interface UsePresenceOptions {
  enterDurationMs?: number;
  exitDurationMs?: number;
  instantEnter?: boolean;
  /** Enables async presence transitions in Vitest when explicitly testing animations/inert. */
  forceAnimateInTests?: boolean;
}

export interface PresenceResult {
  isMounted: boolean;
  status: PresenceStatus;
}

function isVitestEnv(): boolean {
  return Boolean(import.meta.env?.VITEST);
}

/**
 * Lightweight zero-dependency mount/enter/exit lifecycle hook.
 * Keeps `exiting` DOM mounted briefly so CSS compositor exit transitions finish,
 * while synchronously unmounting in normal Vitest runs unless `forceAnimateInTests` is set.
 */
export function usePresence(
  isOpen: boolean,
  options: UsePresenceOptions = {},
): PresenceResult {
  const {
    enterDurationMs = MOTION_TIMINGS_MS.normal,
    exitDurationMs = MOTION_TIMINGS_MS.exit,
    instantEnter = false,
    forceAnimateInTests = false,
  } = options;
  const reducedMotion = useReducedMotion();
  const skipTimers = isVitestEnv() && !forceAnimateInTests;

  const [status, setStatus] = useState<PresenceStatus>(() =>
    isOpen ? (instantEnter || skipTimers ? 'entered' : 'entering') : 'unmounted',
  );
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearScheduled = () => {
      if (raf1Ref.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(raf1Ref.current);
        raf1Ref.current = null;
      }
      if (raf2Ref.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(raf2Ref.current);
        raf2Ref.current = null;
      }
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    clearScheduled();

    if (skipTimers) {
      setStatus(isOpen ? 'entered' : 'unmounted');
      return clearScheduled;
    }

    if (isOpen) {
      if (instantEnter) {
        setStatus('entered');
        return clearScheduled;
      }
      setStatus('entering');
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        raf1Ref.current = window.requestAnimationFrame(() => {
          raf2Ref.current = window.requestAnimationFrame(() => {
            setStatus('entered');
          });
        });
      } else {
        setStatus('entered');
      }
      const settleMs = reducedMotion ? MOTION_TIMINGS_MS.reduced : enterDurationMs;
      timerRef.current = setTimeout(() => {
        setStatus('entered');
      }, settleMs + 20);
    } else {
      setStatus((prev) => {
        if (prev === 'unmounted') return 'unmounted';
        return 'exiting';
      });
      const resolvedExit = reducedMotion
        ? MOTION_TIMINGS_MS.micro
        : exitDurationMs;
      timerRef.current = setTimeout(() => {
        setStatus('unmounted');
      }, resolvedExit);
    }

    return clearScheduled;
  }, [isOpen, enterDurationMs, exitDurationMs, instantEnter, reducedMotion, skipTimers]);

  return {
    isMounted: status !== 'unmounted',
    status,
  };
}
