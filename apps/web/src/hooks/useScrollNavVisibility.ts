import { useEffect, useState } from 'react';

export interface UseScrollNavVisibilityOptions {
  enabled?: boolean;
  paused?: boolean;
  velocityThresholdPxPerMs?: number;
  minDownTravelPx?: number;
  minScrollY?: number;
  settleDelayMs?: number;
}

const DEFAULT_VELOCITY_THRESHOLD_PX_PER_MS = 0.9;
const DEFAULT_MIN_DOWN_TRAVEL_PX = 48;
const DEFAULT_MIN_SCROLL_Y = 80;
const DEFAULT_SETTLE_DELAY_MS = 180;
const UPWARD_REVEAL_DELTA_PX = -6;
const TOP_REVEAL_SCROLL_Y = 40;
const MIN_DT_MS = 8;

function readScrollY(): number {
  if (typeof window === 'undefined') return 0;
  return Math.max(0, window.scrollY || window.pageYOffset || 0);
}

function readTimestamp(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Tracks fast downward scrolling on `window` to auto-collapse the mobile
 * bottom navigation dock, immediately revealing it on upward scroll, near
 * the top of the page, or once scroll momentum settles.
 */
export function useScrollNavVisibility(
  options: UseScrollNavVisibilityOptions = {},
): boolean {
  const {
    enabled = true,
    paused = false,
    velocityThresholdPxPerMs = DEFAULT_VELOCITY_THRESHOLD_PX_PER_MS,
    minDownTravelPx = DEFAULT_MIN_DOWN_TRAVEL_PX,
    minScrollY = DEFAULT_MIN_SCROLL_Y,
    settleDelayMs = DEFAULT_SETTLE_DELAY_MS,
  } = options;

  const [isHidden, setIsHidden] = useState(false);

  useEffect(() => {
    if (!enabled || paused || typeof window === 'undefined') {
      setIsHidden(false);
      return;
    }

    let lastY = readScrollY();
    let lastTime = readTimestamp();
    let downTravel = 0;
    let settleTimer: number | null = null;

    const clearSettleTimer = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const handleScroll = () => {
      const currentY = readScrollY();
      const now = readTimestamp();
      const dy = currentY - lastY;
      const dt = now - lastTime;

      lastY = currentY;
      lastTime = now;

      if (currentY <= TOP_REVEAL_SCROLL_Y || dy <= UPWARD_REVEAL_DELTA_PX) {
        downTravel = 0;
        setIsHidden(false);
      } else if (dy > 0) {
        downTravel += dy;
        const velocity = dy / Math.max(dt, MIN_DT_MS);
        if (
          velocity >= velocityThresholdPxPerMs &&
          downTravel >= minDownTravelPx &&
          currentY > minScrollY
        ) {
          setIsHidden(true);
        }
      }

      clearSettleTimer();
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        downTravel = 0;
        setIsHidden(false);
      }, settleDelayMs);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      clearSettleTimer();
      window.removeEventListener('scroll', handleScroll);
    };
  }, [
    enabled,
    paused,
    velocityThresholdPxPerMs,
    minDownTravelPx,
    minScrollY,
    settleDelayMs,
  ]);

  return enabled && !paused ? isHidden : false;
}
