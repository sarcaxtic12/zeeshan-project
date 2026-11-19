import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type {
  ChartRange,
  CurrencyCode,
  ThemeMode,
  UserSettings,
} from '@meridian/shared';
import { apiGet, apiPut } from '../lib/api';
import { syncNativeStatusBar } from '../lib/native';

const THEME_STORAGE_KEY = 'meridian:theme';
const CURRENCY_STORAGE_KEY = 'meridian:primaryCurrency';
const SETTINGS_STORAGE_KEY = 'meridian:userSettings';

export type ResolvedTheme = 'dark' | 'light';

export interface PreferencesState {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  primaryCurrency: CurrencyCode;
  defaultChartRange: ChartRange;
  showMovingAverages: boolean;
  showDrawdowns: boolean;
  pushNotificationsEnabled: boolean;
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

function getSystemPrefersLight(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches;
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  return getSystemPrefersLight() ? 'light' : 'dark';
}

function loadInitialState(): PreferencesState {
  let savedSettings: Partial<UserSettings> = {};
  try {
    const raw = safeGet(SETTINGS_STORAGE_KEY);
    if (raw) {
      savedSettings = JSON.parse(raw) as Partial<UserSettings>;
    }
  } catch {
    savedSettings = {};
  }

  const rawTheme = safeGet(THEME_STORAGE_KEY) || savedSettings.theme;
  const theme: ThemeMode =
    rawTheme === 'light' || rawTheme === 'dark' || rawTheme === 'system'
      ? rawTheme
      : 'dark';

  const rawCurrency =
    safeGet(CURRENCY_STORAGE_KEY) || savedSettings.primaryCurrency;
  const primaryCurrency: CurrencyCode = rawCurrency === 'CAD' ? 'CAD' : 'USD';

  return {
    theme,
    resolvedTheme: resolveThemeMode(theme),
    primaryCurrency,
    defaultChartRange: savedSettings.defaultChartRange ?? '1Y',
    showMovingAverages: savedSettings.showMovingAverages ?? true,
    showDrawdowns: savedSettings.showDrawdowns ?? true,
    pushNotificationsEnabled: savedSettings.pushNotificationsEnabled ?? false,
    reducedMotionOverride: savedSettings.reducedMotionOverride ?? false,
    syncedFromServer: false,
  };
}

let state: PreferencesState = loadInitialState();
const listeners = new Set<() => void>();

function applyDomTheme(next: PreferencesState): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', next.resolvedTheme);
  root.classList.toggle('dark', next.resolvedTheme === 'dark');
  root.classList.toggle('light', next.resolvedTheme === 'light');
  root.classList.toggle('reduced-motion', Boolean(next.reducedMotionOverride));

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute(
      'content',
      next.resolvedTheme === 'dark' ? '#090B0E' : '#F6F7F9',
    );
  }
  void syncNativeStatusBar(next.resolvedTheme);
}

function emitState(next: PreferencesState, persistBackend = false): void {
  state = next;
  safeSet(THEME_STORAGE_KEY, next.theme);
  safeSet(CURRENCY_STORAGE_KEY, next.primaryCurrency);
  safeSet(
    SETTINGS_STORAGE_KEY,
    JSON.stringify({
      theme: next.theme,
      primaryCurrency: next.primaryCurrency,
      defaultChartRange: next.defaultChartRange,
      showMovingAverages: next.showMovingAverages,
      showDrawdowns: next.showDrawdowns,
      pushNotificationsEnabled: next.pushNotificationsEnabled,
      reducedMotionOverride: next.reducedMotionOverride,
    } satisfies UserSettings),
  );
  applyDomTheme(next);
  for (const listener of listeners) {
    listener();
  }
  if (persistBackend) {
    void apiPut<UserSettings>('/api/user/settings', {
      theme: next.theme,
      primaryCurrency: next.primaryCurrency,
      defaultChartRange: next.defaultChartRange,
      showMovingAverages: next.showMovingAverages,
      showDrawdowns: next.showDrawdowns,
      pushNotificationsEnabled: next.pushNotificationsEnabled,
      reducedMotionOverride: next.reducedMotionOverride,
    }).catch(() => {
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
  const mq = window.matchMedia('(prefers-color-scheme: light)');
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
  try {
    const res = await apiGet<UserSettings | { settings: UserSettings }>(
      '/api/user/settings',
    );
    const serverSettings =
      res && typeof res === 'object' && 'settings' in res ? res.settings : res;
    if (!serverSettings) return;
    const theme = serverSettings.theme ?? state.theme;
    const next: PreferencesState = {
      theme,
      resolvedTheme: resolveThemeMode(theme),
      primaryCurrency: serverSettings.primaryCurrency ?? state.primaryCurrency,
      defaultChartRange:
        serverSettings.defaultChartRange ?? state.defaultChartRange,
      showMovingAverages:
        serverSettings.showMovingAverages ?? state.showMovingAverages,
      showDrawdowns: serverSettings.showDrawdowns ?? state.showDrawdowns,
      pushNotificationsEnabled:
        serverSettings.pushNotificationsEnabled ??
        state.pushNotificationsEnabled,
      reducedMotionOverride:
        serverSettings.reducedMotionOverride ?? state.reducedMotionOverride,
      syncedFromServer: true,
    };
    emitState(next, false);
  } catch {
    // ignore offline/test env errors
  }
}

export function resetPreferencesForTests(): void {
  state = loadInitialState();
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

  const setTheme = useCallback((theme: ThemeMode) => {
    emitState(
      {
        ...state,
        theme,
        resolvedTheme: resolveThemeMode(theme),
      },
      true,
    );
  }, []);

  const setPrimaryCurrency = useCallback((primaryCurrency: CurrencyCode) => {
    emitState(
      {
        ...state,
        primaryCurrency,
      },
      true,
    );
  }, []);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    const nextTheme = patch.theme ?? state.theme;
    emitState(
      {
        ...state,
        ...patch,
        theme: nextTheme,
        resolvedTheme: resolveThemeMode(nextTheme),
      },
      true,
    );
  }, []);

  return {
    theme: snap.theme,
    resolvedTheme: snap.resolvedTheme,
    setTheme,
    primaryCurrency: snap.primaryCurrency,
    setPrimaryCurrency,
    defaultChartRange: snap.defaultChartRange,
    showMovingAverages: snap.showMovingAverages,
    showDrawdowns: snap.showDrawdowns,
    pushNotificationsEnabled: snap.pushNotificationsEnabled,
    reducedMotionOverride: snap.reducedMotionOverride,
    updateSettings,
    syncFromServer: syncPreferencesFromServer,
  };
}
