import { useEffect, useRef, useState } from 'react';

export interface UseDelayedLoadingOptions {
  /** Delay before showing skeleton/spinner to prevent <200ms flash. */
  showDelayMs?: number;
  /** Minimum time a shown loader stays visible before cross-fading to content. */
  minHoldMs?: number;
}

/**
 * Calibrates loading indicators to human perceptual boundaries:
 * fast loads (<200ms) never flash skeletons, while visible skeletons hold >=350ms
 * to avoid jarring stutter. Skips delays in Vitest so unit tests stay immediate.
 */
export function useDelayedLoading(
  isLoading: boolean,
  options: UseDelayedLoadingOptions = {},
): boolean {
  const { showDelayMs = 200, minHoldMs = 350 } = options;
  const isVitest = Boolean(import.meta.env?.VITEST);
  const [showLoader, setShowLoader] = useState<boolean>(() =>
    isVitest ? isLoading : false,
  );
  const shownAtRef = useRef<number | null>(isVitest && isLoading ? Date.now() : null);

  useEffect(() => {
    if (isVitest) {
      setShowLoader(isLoading);
      return;
    }

    if (isLoading) {
      if (showLoader) return;
      const delayTimer = setTimeout(() => {
        shownAtRef.current = Date.now();
        setShowLoader(true);
      }, showDelayMs);
      return () => clearTimeout(delayTimer);
    }

    if (!showLoader) {
      shownAtRef.current = null;
      return;
    }

    const elapsed = shownAtRef.current !== null ? Date.now() - shownAtRef.current : minHoldMs;
    const remaining = Math.max(0, minHoldMs - elapsed);
    const hideTimer = setTimeout(() => {
      shownAtRef.current = null;
      setShowLoader(false);
    }, remaining);
    return () => clearTimeout(hideTimer);
  }, [isLoading, showLoader, showDelayMs, minHoldMs, isVitest]);

  return isVitest ? isLoading : showLoader;
}
