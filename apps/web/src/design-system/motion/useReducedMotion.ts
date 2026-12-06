import { useEffect, useState } from 'react';

export const MOTION_TIMINGS_MS = {
  instant: 0,
  micro: 120,
  fast: 150,
  normal: 220,
  exit: 160,
  drawer: 420,
  drawerExit: 300,
  reduced: 120,
} as const;

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  const hasRootClass = document.documentElement.classList.contains('reduced-motion');
  const osReduce =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return hasRootClass || osReduce;
}

/**
 * Tracks both OS `prefers-reduced-motion: reduce` and the app's manual
 * `:root.reduced-motion` override setting reactively.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(readReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const update = () => {
      setReduced(readReducedMotion());
    };
    update();

    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
    }

    const observer =
      typeof MutationObserver === 'function'
        ? new MutationObserver(update)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      if (mq && typeof mq.removeEventListener === 'function') {
        mq.removeEventListener('change', update);
      }
      observer?.disconnect();
    };
  }, []);

  return reduced;
}
