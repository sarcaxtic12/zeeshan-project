import { useSyncExternalStore } from 'react';
import type { QualityTier, QualityTierPreference } from './types';

export interface QualityTierSnapshot {
  preference: QualityTierPreference;
  effectiveTier: QualityTier;
  prefersReducedMotion: boolean;
  autoSteppedDown: boolean;
  avgFrameMs: number;
  supportsBackdropFilter: boolean;
}

const FRAME_BUDGET_THRESHOLD_MS = 22;
const CONSECUTIVE_SLOW_SECONDS_REQUIRED = 3;
const WINDOW_DURATION_MS = 1000;
const STORAGE_KEY = 'meridian:glassQuality';

function detectPrefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function detectSupportsBackdropFilter(): boolean {
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') {
    return true;
  }
  return (
    CSS.supports('backdrop-filter', 'blur(12px)') ||
    CSS.supports('-webkit-backdrop-filter', 'blur(12px)')
  );
}

function detectInitialAutoTier(): QualityTier {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency > 0 &&
    navigator.hardwareConcurrency <= 2
  ) {
    return 'balanced';
  }
  return 'ultra';
}

function readStoredPreference(): QualityTierPreference {
  try {
    if (typeof localStorage === 'undefined') return 'auto';
    const raw = localStorage.getItem(STORAGE_KEY);
    if (
      raw === 'auto' ||
      raw === 'ultra' ||
      raw === 'balanced' ||
      raw === 'reduced'
    ) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function writeStoredPreference(pref: QualityTierPreference): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, pref);
    }
  } catch {
    // ignore storage errors
  }
}

export class QualityTierController {
  private preference: QualityTierPreference = 'auto';
  private autoTier: QualityTier = 'ultra';
  private prefersReducedMotion = false;
  private autoSteppedDown = false;
  private supportsBackdropFilter = true;
  private avgFrameMs = 16.6;

  private windowElapsedMs = 0;
  private windowFrameSumMs = 0;
  private windowFrameCount = 0;
  private consecutiveSlowSeconds = 0;
  private lastTimestampMs: number | null = null;

  private listeners = new Set<() => void>();
  private mediaQueryBound = false;
  private mediaQueryList: MediaQueryList | null = null;
  private mediaQueryHandler: ((e: MediaQueryListEvent) => void) | null = null;
  private snapshot: QualityTierSnapshot;

  constructor(options?: { skipStorage?: boolean }) {
    this.prefersReducedMotion = detectPrefersReducedMotion();
    this.supportsBackdropFilter = detectSupportsBackdropFilter();
    this.autoTier = detectInitialAutoTier();
    this.preference = options?.skipStorage ? 'auto' : readStoredPreference();
    this.snapshot = this.buildSnapshot();
    this.applyDomAttribute();
    this.bindMediaQuery();
  }

  private resolveEffectiveTier(): QualityTier {
    if (this.prefersReducedMotion) {
      return 'reduced';
    }
    if (this.preference !== 'auto') {
      return this.preference;
    }
    return this.autoTier;
  }

  private buildSnapshot(): QualityTierSnapshot {
    return {
      preference: this.preference,
      effectiveTier: this.resolveEffectiveTier(),
      prefersReducedMotion: this.prefersReducedMotion,
      autoSteppedDown: this.autoSteppedDown,
      avgFrameMs: Number(this.avgFrameMs.toFixed(2)),
      supportsBackdropFilter: this.supportsBackdropFilter,
    };
  }

  private applyDomAttribute(): void {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute(
      'data-glass-quality',
      this.snapshot.effectiveTier,
    );
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    this.applyDomAttribute();
    for (const listener of this.listeners) {
      listener();
    }
  }

  private bindMediaQuery(): void {
    if (
      this.mediaQueryBound ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    this.mediaQueryBound = true;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.mediaQueryList = mql;
    this.mediaQueryHandler = (event: MediaQueryListEvent) => {
      this.setReducedMotionDetected(event.matches);
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', this.mediaQueryHandler);
    }
  }

  public refreshEnvironment(): void {
    const reduced = detectPrefersReducedMotion();
    const supportsBackdrop = detectSupportsBackdropFilter();
    if (
      reduced !== this.prefersReducedMotion ||
      supportsBackdrop !== this.supportsBackdropFilter
    ) {
      this.prefersReducedMotion = reduced;
      this.supportsBackdropFilter = supportsBackdrop;
      this.emit();
    }
  }

  public setReducedMotionDetected(reduced: boolean): void {
    if (this.prefersReducedMotion === reduced) return;
    this.prefersReducedMotion = reduced;
    this.emit();
  }

  public setPreference(preference: QualityTierPreference): void {
    this.preference = preference;
    writeStoredPreference(preference);
    if (preference === 'auto') {
      this.autoTier = detectInitialAutoTier();
      this.autoSteppedDown = false;
      this.consecutiveSlowSeconds = 0;
      this.resetWindowCounters();
    }
    this.emit();
  }

  private resetWindowCounters(): void {
    this.windowElapsedMs = 0;
    this.windowFrameSumMs = 0;
    this.windowFrameCount = 0;
    this.lastTimestampMs = null;
  }

  /**
   * Feeds a measured rAF frame duration into the rolling 1-second frame budget monitor.
   * If 3 consecutive seconds average > 22ms/frame while in `'auto'` mode, steps down:
   *   `'ultra'` -> `'balanced'` -> `'reduced'`.
   */
  public recordFrame(frameDurationMs: number, timestampMs?: number): void {
    if (!Number.isFinite(frameDurationMs) || frameDurationMs <= 0) return;

    // Ignore absurd tab-background spikes (> 250ms single gap)
    if (frameDurationMs > 250) {
      this.lastTimestampMs = timestampMs ?? null;
      return;
    }

    let elapsedIncrement = frameDurationMs;
    if (typeof timestampMs === 'number' && Number.isFinite(timestampMs)) {
      if (this.lastTimestampMs !== null) {
        const wallDelta = timestampMs - this.lastTimestampMs;
        if (wallDelta > 0 && wallDelta <= 250) {
          elapsedIncrement = wallDelta;
        }
      }
      this.lastTimestampMs = timestampMs;
    }

    this.windowElapsedMs += elapsedIncrement;
    this.windowFrameSumMs += frameDurationMs;
    this.windowFrameCount += 1;

    if (this.windowElapsedMs >= WINDOW_DURATION_MS) {
      const windowAvg =
        this.windowFrameCount > 0
          ? this.windowFrameSumMs / this.windowFrameCount
          : frameDurationMs;
      this.avgFrameMs = windowAvg;
      this.windowElapsedMs = 0;
      this.windowFrameSumMs = 0;
      this.windowFrameCount = 0;

      if (windowAvg > FRAME_BUDGET_THRESHOLD_MS) {
        this.consecutiveSlowSeconds += 1;
        if (
          this.consecutiveSlowSeconds >= CONSECUTIVE_SLOW_SECONDS_REQUIRED &&
          this.preference === 'auto' &&
          !this.prefersReducedMotion
        ) {
          const nextTier = this.stepDownTier(this.autoTier);
          this.consecutiveSlowSeconds = 0;
          if (nextTier !== this.autoTier) {
            this.autoTier = nextTier;
            this.autoSteppedDown = true;
            this.emit();
            return;
          }
        }
      } else {
        this.consecutiveSlowSeconds = 0;
      }

      this.snapshot = this.buildSnapshot();
    }
  }

  private stepDownTier(current: QualityTier): QualityTier {
    if (current === 'ultra') return 'balanced';
    return 'reduced';
  }

  public getSnapshot(): QualityTierSnapshot {
    return this.snapshot;
  }

  public getEffectiveTier(): QualityTier {
    return this.snapshot.effectiveTier;
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public resetForTests(options?: {
    preference?: QualityTierPreference;
    prefersReducedMotion?: boolean;
    initialAutoTier?: QualityTier;
  }): void {
    this.preference = options?.preference ?? 'auto';
    this.prefersReducedMotion =
      options?.prefersReducedMotion ?? detectPrefersReducedMotion();
    this.autoTier = options?.initialAutoTier ?? 'ultra';
    this.autoSteppedDown = false;
    this.avgFrameMs = 16.6;
    this.consecutiveSlowSeconds = 0;
    this.resetWindowCounters();
    this.emit();
  }

  public dispose(): void {
    if (
      this.mediaQueryList &&
      this.mediaQueryHandler &&
      typeof this.mediaQueryList.removeEventListener === 'function'
    ) {
      this.mediaQueryList.removeEventListener('change', this.mediaQueryHandler);
    }
    this.mediaQueryBound = false;
    this.listeners.clear();
  }
}

export const qualityTierController = new QualityTierController();

export function useGlassQualityTier(): QualityTierSnapshot {
  return useSyncExternalStore(
    qualityTierController.subscribe,
    () => qualityTierController.getSnapshot(),
    () => qualityTierController.getSnapshot(),
  );
}
