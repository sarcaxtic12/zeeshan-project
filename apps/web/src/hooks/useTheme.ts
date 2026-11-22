import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ChartRange,
  type CurrencyCode,
  type GlassQualityTier,
  type ThemeMode,
} from '@meridian/shared';
import { qualityTierController } from '../engine/liquidGlass';
import { getSettings, updateSettings as apiUpdateSettings } from '../lib/api';

const THEME_STORAGE_KEY = 'meridian:theme';
const QUALITY_STORAGE_KEY = 'meridian:glassQuality';
const CURRENCY_STORAGE_KEY = 'meridian:primaryCurrency';
const SETTINGS_STORAGE_KEY = 'meridian:appSettings';

export type ResolvedTheme = 'daylight' | 'twilight';

export interface PreferencesState {
  settings: AppSettings;
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  glassQuality: GlassQualityTier;
  primaryCurrency: CurrencyCode;
  defaultChartRange: ChartRange;
  showMovingAverages: boolean;
  showDrawdowns: boolean;
  showCatalystMarkers: boolean;
  reducedMotionOverride: boolean;
  syncedFromServer: boolean;
}

function safeGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(key: string, val: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, val);
    }
  } catch {
    // ignore
  }
}

function getSystemPrefersDark(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function normalizeThemeMode(raw?: string | null): ThemeMode {
  if (raw === 'twilight' || raw === 'dark') return 'twilight';
  if (raw === 'system') return 'system';
  return 'daylight';
}

export function resolveThemeMode(mode: ThemeMode | string): ResolvedTheme {
  if (mode === 'twilight' || mode === 'dark') return 'twilight';
  if (mode === 'daylight' || mode === 'light') return 'daylight';
  return getSystemPrefersDark() ? 'twilight' : 'daylight';
}

function loadInitialState(): PreferencesState {
  let savedSettings: Partial<AppSettings> = {};
  try {
    const raw = safeGet(SETTINGS_STORAGE_KEY);
    if (raw) {
      savedSettings = JSON.parse(raw) as Partial<AppSettings>;
    }
  } catch {
    savedSettings = {};
  }

  const rawTheme = safeGet(THEME_STORAGE_KEY) || savedSettings.theme;
  const theme = normalizeThemeMode(rawTheme);

  const rawQuality = safeGet(QUALITY_STORAGE_KEY) || savedSettings.glassQuality;
  const glassQuality: GlassQualityTier =
    rawQuality === 'auto' ||
    rawQuality === 'ultra' ||
    rawQuality === 'balanced' ||
    rawQuality === 'reduced'
      ? rawQuality
      : DEFAULT_APP_SETTINGS.glassQuality;

  const rawCurrency =
    safeGet(CURRENCY_STORAGE_KEY) || savedSettings.primaryCurrency;
  const primaryCurrency: CurrencyCode =
    rawCurrency === 'USD' ? 'USD' : rawCurrency === 'CAD' ? 'CAD' : 'USD';

  const mergedSettings: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    ...savedSettings,
    theme,
    glassQuality,
    primaryCurrency,
    discordCategories: {
      ...DEFAULT_APP_SETTINGS.discordCategories,
      ...(savedSettings.discordCategories ?? {}),
    },
    updatedAt: savedSettings.updatedAt ?? new Date(0).toISOString(),
  };

  return {
    settings: mergedSettings,
    theme,
    resolvedTheme: resolveThemeMode(theme),
    glassQuality,
    primaryCurrency,
    defaultChartRange: mergedSettings.defaultChartRange,
    showMovingAverages: mergedSettings.showMovingAverages,
    showDrawdowns: mergedSettings.showDrawdowns,
    showCatalystMarkers: mergedSettings.showCatalystMarkers,
    reducedMotionOverride: glassQuality === 'reduced',
    syncedFromServer: false,
  };
}

let state: PreferencesState = loadInitialState();
const listeners = new Set<() => void>();

function applyDomTheme(next: PreferencesState): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isTwilight = next.resolvedTheme === 'twilight';
  root.setAttribute('data-theme', next.resolvedTheme);
  root.classList.toggle('dark', isTwilight);
  root.classList.toggle('light', !isTwilight);
  root.classList.toggle(
    'reduced-motion',
    Boolean(next.reducedMotionOverride || next.glassQuality === 'reduced'),
  );

  qualityTierController.setPreference(next.glassQuality);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', isTwilight ? '#191F2B' : '#EDF2F7');
  }
}

let lastLocalMutationAt = 0;

function emitState(next: PreferencesState, persistBackend = false): void {
  state = next;
  if (persistBackend) {
    lastLocalMutationAt = Date.now();
  }
  safeSet(THEME_STORAGE_KEY, next.theme);
  safeSet(QUALITY_STORAGE_KEY, next.glassQuality);
  safeSet(CURRENCY_STORAGE_KEY, next.primaryCurrency);
  safeSet(SETTINGS_STORAGE_KEY, JSON.stringify(next.settings));
  applyDomTheme(next);
  for (const listener of listeners) {
    listener();
  }
  if (persistBackend) {
    void apiUpdateSettings(next.settings).catch(() => {
      // keep local state seamlessly if offline
    });
  }
}

let mediaQueryBound = false;
function ensureMediaQueryListener(): void {
  if (
    mediaQueryBound ||
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return;
  }
  mediaQueryBound = true;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (state.theme === 'system') {
      emitState(
        {
          ...state,
          resolvedTheme: resolveThemeMode('system'),
        },
        false,
      );
    }
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PreferencesState {
  return state;
}

let serverSyncStarted = false;

export async function syncPreferencesFromServer(): Promise<void> {
  const startedAt = Date.now();
  try {
    const serverSettings = await getSettings({ skipCache: true });
    if (!serverSettings) return;
    if (
      lastLocalMutationAt > 0 &&
      Date.now() - lastLocalMutationAt < 3000 &&
      lastLocalMutationAt >= startedAt - 2500
    ) {
      return;
    }
    const theme = normalizeThemeMode(serverSettings.theme ?? state.theme);
    const glassQuality = serverSettings.glassQuality ?? state.glassQuality;
    const primaryCurrency =
      serverSettings.primaryCurrency ?? state.primaryCurrency;
    const merged: AppSettings = {
      ...state.settings,
      ...serverSettings,
      theme,
      glassQuality,
      primaryCurrency,
      discordCategories: {
        ...state.settings.discordCategories,
        ...(serverSettings.discordCategories ?? {}),
      },
    };
    const next: PreferencesState = {
      settings: merged,
      theme,
      resolvedTheme: resolveThemeMode(theme),
      glassQuality,
      primaryCurrency,
      defaultChartRange: merged.defaultChartRange,
      showMovingAverages: merged.showMovingAverages,
      showDrawdowns: merged.showDrawdowns,
      showCatalystMarkers: merged.showCatalystMarkers,
      reducedMotionOverride: glassQuality === 'reduced',
      syncedFromServer: true,
    };
    emitState(next, false);
  } catch {
    // ignore offline/test env errors
  }
}

export function resetPreferencesForTests(): void {
  state = loadInitialState();
  lastLocalMutationAt = 0;
  applyDomTheme(state);
  serverSyncStarted = false;
  for (const listener of listeners) {
    listener();
  }
}

export function useTheme() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    ensureMediaQueryListener();
    applyDomTheme(state);
    if (!serverSyncStarted) {
      serverSyncStarted = true;
      if (typeof window !== 'undefined' && !import.meta.env?.VITEST) {
        void syncPreferencesFromServer();
      }
    }
  }, []);

  const updateSettings = useCallback(
    (
      patch: Partial<AppSettings> & {
        reducedMotionOverride?: boolean;
      },
    ) => {
      const nextTheme = patch.theme
        ? normalizeThemeMode(patch.theme)
        : state.theme;
      const nextQuality: GlassQualityTier =
        patch.glassQuality ??
        (patch.reducedMotionOverride !== undefined
          ? patch.reducedMotionOverride
            ? 'reduced'
            : 'auto'
          : state.glassQuality);
      const nextCurrency = patch.primaryCurrency ?? state.primaryCurrency;

      const nextSettings: AppSettings = {
        ...state.settings,
        ...patch,
        theme: nextTheme,
        glassQuality: nextQuality,
        primaryCurrency: nextCurrency,
        discordCategories: {
          ...state.settings.discordCategories,
          ...(patch.discordCategories ?? {}),
        },
        updatedAt: new Date().toISOString(),
      };

      emitState(
        {
          ...state,
          settings: nextSettings,
          theme: nextTheme,
          resolvedTheme: resolveThemeMode(nextTheme),
          glassQuality: nextQuality,
          primaryCurrency: nextCurrency,
          defaultChartRange: nextSettings.defaultChartRange,
          showMovingAverages: nextSettings.showMovingAverages,
          showDrawdowns: nextSettings.showDrawdowns,
          showCatalystMarkers: nextSettings.showCatalystMarkers,
          reducedMotionOverride: nextQuality === 'reduced',
        },
        true,
      );
    },
    [],
  );

  const setTheme = useCallback(
    (theme: ThemeMode | 'light' | 'dark') => {
      updateSettings({ theme: normalizeThemeMode(theme) });
    },
    [updateSettings],
  );

  const setGlassQuality = useCallback(
    (glassQuality: GlassQualityTier) => {
      updateSettings({ glassQuality });
    },
    [updateSettings],
  );

  const setPrimaryCurrency = useCallback(
    (primaryCurrency: CurrencyCode) => {
      updateSettings({ primaryCurrency });
    },
    [updateSettings],
  );

  return {
    settings: snap.settings,
    theme: snap.theme,
    resolvedTheme: snap.resolvedTheme,
    setTheme,
    glassQuality: snap.glassQuality,
    setGlassQuality,
    primaryCurrency: snap.primaryCurrency,
    setPrimaryCurrency,
    defaultChartRange: snap.defaultChartRange,
    showMovingAverages: snap.showMovingAverages,
    showDrawdowns: snap.showDrawdowns,
    showCatalystMarkers: snap.showCatalystMarkers,
    reducedMotionOverride: snap.reducedMotionOverride,
    updateSettings,
    syncFromServer: syncPreferencesFromServer,
  };
}
