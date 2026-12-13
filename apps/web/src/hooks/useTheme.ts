import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ChartRange,
  type ColorblindPalette,
  type ContrastLevel,
  type CurrencyCode,
  type CustomThemeConfig,
  type InformationDensity,
  type ThemeMode,
} from '@meridian/shared';
import {
  DEFAULT_CUSTOM_THEME,
  THEME_META_COLORS,
} from '../design-system/tokens';
import { getSettings, updateSettings as apiUpdateSettings } from '../lib/api';
import {
  CUSTOM_THEME_CSS_VARS,
  buildCustomThemeVariables,
  isDarkHex,
  normalizeCustomThemeConfig,
} from '../lib/customTheme';

const THEME_STORAGE_KEY = 'meridian:theme';
const CUSTOM_THEME_STORAGE_KEY = 'meridian:customTheme';
const CUSTOM_THEME_VARS_STORAGE_KEY = 'meridian:customThemeVars';
const CURRENCY_STORAGE_KEY = 'meridian:primaryCurrency';
const REDUCED_MOTION_STORAGE_KEY = 'meridian:reducedMotion';
const CONTRAST_STORAGE_KEY = 'meridian:contrast';
const PALETTE_STORAGE_KEY = 'meridian:palette';
const DENSITY_STORAGE_KEY = 'meridian:density';

export type LocalThemeMode = ThemeMode;
export type ResolvedTheme =
  | 'daylight'
  | 'sand'
  | 'twilight'
  | 'midnight'
  | 'emerald'
  | 'obsidian'
  | 'oled'
  | 'custom';
export type {
  ContrastLevel,
  ColorblindPalette,
  CustomThemeConfig,
  InformationDensity,
};

export interface PreferencesState {
  settings: AppSettings;
  theme: LocalThemeMode;
  resolvedTheme: ResolvedTheme;
  customTheme: CustomThemeConfig;
  contrastLevel: ContrastLevel;
  colorblindPalette: ColorblindPalette;
  density: InformationDensity;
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
    // ignore storage errors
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

export function isDarkResolvedTheme(
  resolved: ResolvedTheme,
  customTheme?: CustomThemeConfig,
): boolean {
  if (resolved === 'custom') {
    return isDarkHex((customTheme ?? DEFAULT_CUSTOM_THEME).canvas);
  }
  return (
    resolved === 'twilight' ||
    resolved === 'midnight' ||
    resolved === 'emerald' ||
    resolved === 'obsidian' ||
    resolved === 'oled'
  );
}

export function normalizeThemeMode(raw?: string | null): LocalThemeMode {
  if (raw === 'sand') return 'sand';
  if (raw === 'twilight' || raw === 'dark') return 'twilight';
  if (raw === 'midnight') return 'midnight';
  if (raw === 'emerald') return 'emerald';
  if (raw === 'obsidian') return 'obsidian';
  if (raw === 'oled') return 'oled';
  if (raw === 'system') return 'system';
  if (raw === 'custom') return 'custom';
  return 'daylight';
}

export function resolveThemeMode(mode: LocalThemeMode | string): ResolvedTheme {
  if (mode === 'sand') return 'sand';
  if (mode === 'twilight' || mode === 'dark') return 'twilight';
  if (mode === 'midnight') return 'midnight';
  if (mode === 'emerald') return 'emerald';
  if (mode === 'obsidian') return 'obsidian';
  if (mode === 'oled') return 'oled';
  if (mode === 'custom') return 'custom';
  if (mode === 'daylight' || mode === 'light') return 'daylight';
  return getSystemPrefersDark() ? 'twilight' : 'daylight';
}

function normalizeContrast(raw?: string | null): ContrastLevel {
  return raw === 'high' ? 'high' : 'standard';
}

function normalizePalette(raw?: string | null): ColorblindPalette {
  return raw === 'blue_orange' ? 'blue_orange' : 'default';
}

function normalizeDensity(raw?: string | null): InformationDensity {
  if (raw === 'compact' || raw === 'spacious') return raw;
  return 'comfortable';
}

function loadStoredCustomTheme(): CustomThemeConfig {
  try {
    const raw = safeGet(CUSTOM_THEME_STORAGE_KEY);
    if (raw) {
      return normalizeCustomThemeConfig(JSON.parse(raw));
    }
  } catch {
    // fallback to default custom starter
  }
  return normalizeCustomThemeConfig(DEFAULT_CUSTOM_THEME);
}

function loadInitialState(): PreferencesState {
  const theme = normalizeThemeMode(safeGet(THEME_STORAGE_KEY));
  const customTheme = loadStoredCustomTheme();
  const contrastLevel = normalizeContrast(safeGet(CONTRAST_STORAGE_KEY));
  const colorblindPalette = normalizePalette(safeGet(PALETTE_STORAGE_KEY));
  const density = normalizeDensity(safeGet(DENSITY_STORAGE_KEY));
  const rawCurrency = safeGet(CURRENCY_STORAGE_KEY);
  const primaryCurrency: CurrencyCode =
    rawCurrency === 'USD' ? 'USD' : rawCurrency === 'CAD' ? 'CAD' : 'CAD';
  const reducedMotionOverride = safeGet(REDUCED_MOTION_STORAGE_KEY) === 'true';

  const mergedSettings: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    theme,
    customTheme: theme === 'custom' ? customTheme : null,
    contrastLevel,
    colorblindPalette,
    density,
    reducedMotionOverride,
    primaryCurrency,
    updatedAt: new Date(0).toISOString(),
  };

  return {
    settings: mergedSettings,
    theme,
    resolvedTheme: resolveThemeMode(theme),
    customTheme,
    contrastLevel,
    colorblindPalette,
    density,
    primaryCurrency,
    defaultChartRange: mergedSettings.defaultChartRange,
    showMovingAverages: mergedSettings.showMovingAverages,
    showDrawdowns: mergedSettings.showDrawdowns,
    showCatalystMarkers: mergedSettings.showCatalystMarkers,
    reducedMotionOverride,
    syncedFromServer: false,
  };
}

let state: PreferencesState = loadInitialState();
let activeCustomThemePreview: CustomThemeConfig | null = null;
const listeners = new Set<() => void>();

let themeSwitchRaf1: number | null = null;
let themeSwitchRaf2: number | null = null;
let themeSwitchTimeout: ReturnType<typeof setTimeout> | null = null;

function clearThemeSwitchLockTimer(): void {
  if (
    typeof window !== 'undefined' &&
    typeof window.cancelAnimationFrame === 'function'
  ) {
    if (themeSwitchRaf1 !== null) window.cancelAnimationFrame(themeSwitchRaf1);
    if (themeSwitchRaf2 !== null) window.cancelAnimationFrame(themeSwitchRaf2);
  }
  if (themeSwitchTimeout !== null) {
    clearTimeout(themeSwitchTimeout);
  }
  themeSwitchRaf1 = null;
  themeSwitchRaf2 = null;
  themeSwitchTimeout = null;
}

function clearCustomCssVars(root: HTMLElement): void {
  for (const varName of CUSTOM_THEME_CSS_VARS) {
    root.style.removeProperty(varName);
  }
}

function applyDomTheme(
  next: PreferencesState,
  options?: { previewConfig?: CustomThemeConfig | null; skipLock?: boolean },
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const previewConfig =
    options && 'previewConfig' in options
      ? options.previewConfig
      : activeCustomThemePreview;
  const effectiveResolved: ResolvedTheme = previewConfig
    ? 'custom'
    : next.resolvedTheme;
  const effectiveCustomTheme = previewConfig ?? next.customTheme;
  const shouldLock = !options?.skipLock;

  if (shouldLock) {
    clearThemeSwitchLockTimer();
    root.dataset.themeSwitching = 'true';
  }

  try {
    let isDark: boolean;
    let canvasColor: string;

    if (effectiveResolved === 'custom') {
      const built = buildCustomThemeVariables(effectiveCustomTheme, {
        contrastLevel: next.contrastLevel,
        colorblindPalette: next.colorblindPalette,
      });
      for (const [varName, value] of Object.entries(built.vars)) {
        root.style.setProperty(varName, value);
      }
      isDark = built.isDark;
      canvasColor = built.metaThemeColor;
      if (!previewConfig) {
        safeSet(
          CUSTOM_THEME_VARS_STORAGE_KEY,
          JSON.stringify({
            isDark: built.isDark,
            metaThemeColor: built.metaThemeColor,
            statusBarStyle: 'default',
            vars: built.vars,
          }),
        );
      }
    } else {
      clearCustomCssVars(root);
      isDark = isDarkResolvedTheme(effectiveResolved);
      canvasColor = THEME_META_COLORS[effectiveResolved];
    }

    root.setAttribute('data-theme', effectiveResolved);
    root.setAttribute('data-contrast', next.contrastLevel);
    root.setAttribute('data-palette', next.colorblindPalette);
    root.setAttribute('data-density', next.density);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    const systemBarColor = isDark ? THEME_META_COLORS.oled : canvasColor;
    root.style.backgroundColor = canvasColor;
    root.classList.toggle('dark', isDark);
    root.classList.toggle('light', !isDark);
    root.classList.toggle('reduced-motion', Boolean(next.reducedMotionOverride));

    const metas = document.querySelectorAll('meta[name="theme-color"]');
    for (const meta of metas) {
      meta.setAttribute('content', systemBarColor);
    }
    const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (colorSchemeMeta) {
      colorSchemeMeta.setAttribute('content', isDark ? 'dark' : 'light');
    }
    const appleStatus = document.querySelector(
      'meta[name="apple-mobile-web-app-status-bar-style"]',
    );
    if (appleStatus) {
      appleStatus.setAttribute('content', 'default');
    }
  } finally {
    if (shouldLock) {
      if (
        typeof window !== 'undefined' &&
        typeof window.requestAnimationFrame === 'function'
      ) {
        themeSwitchRaf1 = window.requestAnimationFrame(() => {
          themeSwitchRaf1 = null;
          themeSwitchRaf2 = window.requestAnimationFrame(() => {
            themeSwitchRaf2 = null;
            delete root.dataset.themeSwitching;
          });
        });
      } else {
        themeSwitchTimeout = setTimeout(() => {
          themeSwitchTimeout = null;
          delete root.dataset.themeSwitching;
        }, 0);
      }
    }
  }
}

let lastLocalMutationAt = 0;

function emitState(
  next: PreferencesState,
  backendPatch?: Partial<AppSettings>,
): void {
  const hasBackendPatch =
    backendPatch !== undefined && Object.keys(backendPatch).length > 0;
  state = next;
  if (hasBackendPatch) {
    lastLocalMutationAt = Date.now();
  }
  safeSet(THEME_STORAGE_KEY, next.theme);
  safeSet(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(next.customTheme));
  safeSet(CONTRAST_STORAGE_KEY, next.contrastLevel);
  safeSet(PALETTE_STORAGE_KEY, next.colorblindPalette);
  safeSet(DENSITY_STORAGE_KEY, next.density);
  safeSet(CURRENCY_STORAGE_KEY, next.primaryCurrency);
  safeSet(
    REDUCED_MOTION_STORAGE_KEY,
    next.reducedMotionOverride ? 'true' : 'false',
  );
  applyDomTheme(next);
  for (const listener of listeners) {
    listener();
  }
  if (hasBackendPatch && backendPatch) {
    void apiUpdateSettings(backendPatch).catch(() => {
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
      emitState({
        ...state,
        resolvedTheme: resolveThemeMode('system'),
      });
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
    const customTheme =
      serverSettings.customTheme !== undefined &&
      serverSettings.customTheme !== null
        ? normalizeCustomThemeConfig(serverSettings.customTheme)
        : state.customTheme;
    const contrastLevel =
      serverSettings.contrastLevel !== undefined
        ? normalizeContrast(serverSettings.contrastLevel)
        : state.contrastLevel;
    const colorblindPalette =
      serverSettings.colorblindPalette !== undefined
        ? normalizePalette(serverSettings.colorblindPalette)
        : state.colorblindPalette;
    const density =
      serverSettings.density !== undefined
        ? normalizeDensity(serverSettings.density)
        : state.density;
    const reducedMotionOverride =
      serverSettings.reducedMotionOverride !== undefined
        ? Boolean(serverSettings.reducedMotionOverride)
        : state.reducedMotionOverride;
    const primaryCurrency =
      serverSettings.primaryCurrency ?? state.primaryCurrency;
    const merged: AppSettings = {
      ...state.settings,
      ...serverSettings,
      theme,
      customTheme:
        serverSettings.customTheme !== undefined
          ? serverSettings.customTheme
            ? normalizeCustomThemeConfig(serverSettings.customTheme)
            : null
          : state.settings.customTheme,
      contrastLevel,
      colorblindPalette,
      density,
      reducedMotionOverride,
      primaryCurrency,
    };
    const next: PreferencesState = {
      ...state,
      settings: merged,
      theme,
      resolvedTheme: resolveThemeMode(theme),
      customTheme,
      contrastLevel,
      colorblindPalette,
      density,
      primaryCurrency,
      defaultChartRange: merged.defaultChartRange,
      showMovingAverages: merged.showMovingAverages,
      showDrawdowns: merged.showDrawdowns,
      showCatalystMarkers: merged.showCatalystMarkers,
      reducedMotionOverride,
      syncedFromServer: true,
    };
    emitState(next);
  } catch {
    // ignore offline/test env errors
  }
}

export function resetPreferencesForTests(): void {
  activeCustomThemePreview = null;
  state = loadInitialState();
  lastLocalMutationAt = 0;
  applyDomTheme(state);
  serverSyncStarted = false;
  for (const listener of listeners) {
    listener();
  }
}

export function resetPreferencesOnLogout(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(THEME_STORAGE_KEY);
      localStorage.removeItem(CURRENCY_STORAGE_KEY);
      localStorage.removeItem(CUSTOM_THEME_STORAGE_KEY);
      localStorage.removeItem(CUSTOM_THEME_VARS_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  activeCustomThemePreview = null;
  lastLocalMutationAt = 0;
  serverSyncStarted = false;
  state = loadInitialState();
  applyDomTheme(state);
  for (const listener of listeners) {
    listener();
  }
}

export interface LocalUiPreferencesPatch {
  theme?: LocalThemeMode | 'light' | 'dark';
  customTheme?: CustomThemeConfig | null;
  reducedMotionOverride?: boolean;
  contrastLevel?: ContrastLevel;
  colorblindPalette?: ColorblindPalette;
  density?: InformationDensity;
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
      patch: Omit<Partial<AppSettings>, 'theme'> & LocalUiPreferencesPatch,
    ) => {
      const {
        reducedMotionOverride: nextReducedMotion,
        contrastLevel: nextContrast,
        colorblindPalette: nextPalette,
        density: nextDensity,
        theme: rawNextTheme,
        customTheme: rawNextCustomTheme,
        ...rawBackendPatch
      } = patch;

      const backendPatch: Partial<AppSettings> = { ...rawBackendPatch };

      let nextTheme = state.theme;
      if (rawNextTheme !== undefined) {
        nextTheme = normalizeThemeMode(rawNextTheme);
        backendPatch.theme = nextTheme;
      }

      let nextCustomTheme = state.customTheme;
      let nextSettingsCustomTheme = state.settings.customTheme ?? null;
      if (rawNextCustomTheme !== undefined) {
        if (rawNextCustomTheme === null) {
          nextCustomTheme = normalizeCustomThemeConfig(DEFAULT_CUSTOM_THEME);
          nextSettingsCustomTheme = null;
          backendPatch.customTheme = null;
        } else {
          nextCustomTheme = normalizeCustomThemeConfig(rawNextCustomTheme);
          nextSettingsCustomTheme = nextCustomTheme;
          backendPatch.customTheme = nextCustomTheme;
        }
      }

      const nextCurrency =
        backendPatch.primaryCurrency ?? state.primaryCurrency;
      const resolvedReducedMotion =
        nextReducedMotion !== undefined
          ? Boolean(nextReducedMotion)
          : state.reducedMotionOverride;
      if (nextReducedMotion !== undefined) {
        backendPatch.reducedMotionOverride = resolvedReducedMotion;
      }
      const resolvedContrast =
        nextContrast !== undefined
          ? normalizeContrast(nextContrast)
          : state.contrastLevel;
      if (nextContrast !== undefined) {
        backendPatch.contrastLevel = resolvedContrast;
      }
      const resolvedPalette =
        nextPalette !== undefined
          ? normalizePalette(nextPalette)
          : state.colorblindPalette;
      if (nextPalette !== undefined) {
        backendPatch.colorblindPalette = resolvedPalette;
      }
      const resolvedDensity =
        nextDensity !== undefined
          ? normalizeDensity(nextDensity)
          : state.density;
      if (nextDensity !== undefined) {
        backendPatch.density = resolvedDensity;
      }

      const nextSettings: AppSettings = {
        ...state.settings,
        ...backendPatch,
        theme: nextTheme,
        customTheme: nextSettingsCustomTheme,
        contrastLevel: resolvedContrast,
        colorblindPalette: resolvedPalette,
        density: resolvedDensity,
        reducedMotionOverride: resolvedReducedMotion,
        primaryCurrency: nextCurrency,
        updatedAt: new Date().toISOString(),
      };

      emitState(
        {
          ...state,
          settings: nextSettings,
          theme: nextTheme,
          resolvedTheme: resolveThemeMode(nextTheme),
          customTheme: nextCustomTheme,
          contrastLevel: resolvedContrast,
          colorblindPalette: resolvedPalette,
          density: resolvedDensity,
          primaryCurrency: nextCurrency,
          defaultChartRange: nextSettings.defaultChartRange,
          showMovingAverages: nextSettings.showMovingAverages,
          showDrawdowns: nextSettings.showDrawdowns,
          showCatalystMarkers: nextSettings.showCatalystMarkers,
          reducedMotionOverride: resolvedReducedMotion,
        },
        backendPatch,
      );
    },
    [],
  );

  const setTheme = useCallback(
    (theme: LocalThemeMode | 'light' | 'dark') => {
      activeCustomThemePreview = null;
      updateSettings({ theme: normalizeThemeMode(theme) });
    },
    [updateSettings],
  );

  const setCustomTheme = useCallback(
    (
      config: CustomThemeConfig,
      options?: { activate?: boolean },
    ) => {
      activeCustomThemePreview = null;
      const normalized = normalizeCustomThemeConfig(config);
      const activate = options?.activate ?? true;
      updateSettings(
        activate
          ? { theme: 'custom', customTheme: normalized }
          : { customTheme: normalized },
      );
    },
    [updateSettings],
  );

  const previewCustomTheme = useCallback((config: CustomThemeConfig | null) => {
    if (config === null) {
      activeCustomThemePreview = null;
      applyDomTheme(state, { previewConfig: null, skipLock: true });
      return;
    }
    const normalized = normalizeCustomThemeConfig(config);
    activeCustomThemePreview = normalized;
    applyDomTheme(state, { previewConfig: normalized, skipLock: true });
  }, []);

  const setContrastLevel = useCallback(
    (contrastLevel: ContrastLevel) => {
      updateSettings({ contrastLevel });
    },
    [updateSettings],
  );

  const setColorblindPalette = useCallback(
    (colorblindPalette: ColorblindPalette) => {
      updateSettings({ colorblindPalette });
    },
    [updateSettings],
  );

  const setDensity = useCallback(
    (density: InformationDensity) => {
      updateSettings({ density });
    },
    [updateSettings],
  );

  const setPrimaryCurrency = useCallback(
    (primaryCurrency: CurrencyCode) => {
      updateSettings({ primaryCurrency });
    },
    [updateSettings],
  );

  return useMemo(
    () => ({
      settings: snap.settings,
      theme: snap.theme,
      resolvedTheme: snap.resolvedTheme,
      setTheme,
      customTheme: snap.customTheme,
      setCustomTheme,
      previewCustomTheme,
      contrastLevel: snap.contrastLevel,
      setContrastLevel,
      colorblindPalette: snap.colorblindPalette,
      setColorblindPalette,
      density: snap.density,
      setDensity,
      primaryCurrency: snap.primaryCurrency,
      setPrimaryCurrency,
      defaultChartRange: snap.defaultChartRange,
      showMovingAverages: snap.showMovingAverages,
      showDrawdowns: snap.showDrawdowns,
      showCatalystMarkers: snap.showCatalystMarkers,
      reducedMotionOverride: snap.reducedMotionOverride,
      updateSettings,
      syncFromServer: syncPreferencesFromServer,
    }),
    [
      snap,
      setTheme,
      setCustomTheme,
      previewCustomTheme,
      setContrastLevel,
      setColorblindPalette,
      setDensity,
      setPrimaryCurrency,
      updateSettings,
    ],
  );
}
