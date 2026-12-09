import { useSyncExternalStore } from 'react';
import { getMarketStatus, type MarketStatusInfo } from '@meridian/shared';

export interface MarketClockSnapshot {
  nowMs: number;
  marketStatus: MarketStatusInfo;
}

const IS_VITEST = Boolean(import.meta.env?.VITEST);

function createSnapshot(nowMs: number): MarketClockSnapshot {
  return {
    nowMs,
    marketStatus: getMarketStatus(new Date(nowMs)),
  };
}

let clockSnapshot: MarketClockSnapshot = createSnapshot(Date.now());
const clockListeners = new Set<() => void>();
let tickTimer: ReturnType<typeof setInterval> | null = null;
let visibilityBound = false;

function emitClock(nowMs: number = Date.now()): void {
  clockSnapshot = createSnapshot(nowMs);
  for (const listener of clockListeners) {
    listener();
  }
}

function handleVisibilityChange(): void {
  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    clockListeners.size > 0
  ) {
    emitClock();
  }
}

function startClockIfNeeded(): void {
  if (tickTimer || typeof window === 'undefined' || IS_VITEST) return;
  tickTimer = setInterval(() => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      return;
    }
    emitClock();
  }, 1000);

  if (!visibilityBound && typeof document !== 'undefined') {
    visibilityBound = true;
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
}

function stopClockIfIdle(): void {
  if (clockListeners.size > 0) return;
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (visibilityBound && typeof document !== 'undefined') {
    visibilityBound = false;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  }
}

function subscribeClock(listener: () => void): () => void {
  clockListeners.add(listener);
  if (clockListeners.size === 1) {
    clockSnapshot = createSnapshot(Date.now());
    startClockIfNeeded();
  }
  return () => {
    clockListeners.delete(listener);
    stopClockIfIdle();
  };
}

function getClockSnapshot(): MarketClockSnapshot {
  return clockSnapshot;
}

export function tickMarketClockForTests(nowMs: number = Date.now()): void {
  emitClock(nowMs);
}

export function useMarketClock(): MarketClockSnapshot {
  return useSyncExternalStore(
    subscribeClock,
    getClockSnapshot,
    getClockSnapshot,
  );
}
