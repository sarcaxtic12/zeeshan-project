import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_HOMEPAGE_LAYOUT,
  normalizeHomepageLayout,
  type AppSettings,
  type ChartRange,
  type ColorblindPalette,
  type ContrastLevel,
  type CurrencyCode,
  type CustomThemeConfig,
  type GlassQualityTier,
  type HomepageLayoutConfig,
  type HomepageSectionId,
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
const ALWAYS_BLACK_SYSTEM_BARS_STORAGE_KEY = 'meridian:alwaysBlackSystemBars';
const SETTINGS_STORAGE_KEY = 'meridian:appSettings';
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

export type HomepageLayoutPatch = {
  sectionOrder?: HomepageSectionId[];
  visible?: Partial<Record<HomepageSectionId, boolean>>;
  limits?: Partial<HomepageLayoutConfig['limits']>;
};

export type HomepageLayoutUpdater =
  | HomepageLayoutPatch
  | HomepageLayoutConfig
  | ((
      prev: HomepageLayoutConfig,
    ) => HomepageLayoutConfig | HomepageLayoutPatch);

export interface PreferencesState {
  settings: AppSettings;
  theme: LocalThemeMode;
  resolvedTheme: ResolvedTheme;
  customTheme: CustomThemeConfig;
  contrastLevel: ContrastLevel;
  colorblindPalette: ColorblindPalette;
  density: InformationDensity;
  glassQuality: GlassQualityTier;
  primaryCurrency: CurrencyCode;
  defaultChartRange: ChartRange;
  showMovingAverages: boolean;
  showDrawdowns: boolean;
  showCatalystMarkers: boolean;
  reducedMotionOverride: boolean;
  alwaysBlackSystemBars: boolean;
  overviewBubbleCount: number;
  overviewBubbleSymbols: string[];
  homepageLayout: HomepageLayoutConfig;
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

function normalizeOverviewBubbleCount(raw?: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(10, Math.max(1, Math.round(raw)));
  }
  return DEFAULT_APP_SETTINGS.overviewBubbleCount ?? 8;
}

function normalizeOverviewBubbleSymbols(raw?: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const cleaned = entry.trim().toUpperCase();
    if (!cleaned || cleaned.length > 20 || !/^[A-Z0-9.^_-]+$/.test(cleaned)) {
      continue;
    }
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 10) break;
  }
  return out;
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

function loadStoredCustomTheme(
  fallbackSettingsCustom?: CustomThemeConfig | null,
): CustomThemeConfig {
  try {
    const raw = safeGet(CUSTOM_THEME_STORAGE_KEY);
    if (raw) {
      return normalizeCustomThemeConfig(JSON.parse(raw));
    }
  } catch {
    // fallback below
  }
  if (fallbackSettingsCustom) {
    return normalizeCustomThemeConfig(fallbackSettingsCustom);
  }
  return normalizeCustomThemeConfig(DEFAULT_CUSTOM_THEME);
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
  const customTheme = loadStoredCustomTheme(savedSettings.customTheme);
  const contrastLevel = normalizeContrast(
    safeGet(CONTRAST_STORAGE_KEY) || savedSettings.contrastLevel,
  );
  const colorblindPalette = normalizePalette(
    safeGet(PALETTE_STORAGE_KEY) || savedSettings.colorblindPalette,
  );
  const density = normalizeDensity(
    safeGet(DENSITY_STORAGE_KEY) || savedSettings.density,
  );

  const glassQuality: GlassQualityTier = 'reduced';

  const rawCurrency =
    safeGet(CURRENCY_STORAGE_KEY) || savedSettings.primaryCurrency;
  const primaryCurrency: CurrencyCode =
    rawCurrency === 'USD' ? 'USD' : rawCurrency === 'CAD' ? 'CAD' : 'USD';

  const rawReducedMotion = safeGet(REDUCED_MOTION_STORAGE_KEY);
  const reducedMotionOverride =
    rawReducedMotion !== null
      ? rawReducedMotion === 'true'
      : Boolean(savedSettings.reducedMotionOverride);

  const rawAlwaysBlack = safeGet(ALWAYS_BLACK_SYSTEM_BARS_STORAGE_KEY);
  const alwaysBlackSystemBars =
    rawAlwaysBlack !== null
      ? rawAlwaysBlack === 'true'
      : Boolean(savedSettings.alwaysBlackSystemBars);

  const baseLayout = normalizeHomepageLayout(savedSettings.homepageLayout);
  const overviewBubbleCount =
    savedSettings.homepageLayout !== undefined
      ? baseLayout.limits.bubbleCount
      : normalizeOverviewBubbleCount(savedSettings.overviewBubbleCount);
  const homepageLayout: HomepageLayoutConfig =
    overviewBubbleCount !== baseLayout.limits.bubbleCount
      ? normalizeHomepageLayout({
          ...baseLayout,
          limits: {
            ...baseLayout.limits,
            bubbleCount: overviewBubbleCount,
          },
        })
      : baseLayout;
  const overviewBubbleSymbols = normalizeOverviewBubbleSymbols(
    savedSettings.overviewBubbleSymbols,
  );

  const mergedSettings: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    ...savedSettings,
    theme,
    customTheme: savedSettings.customTheme
      ? normalizeCustomThemeConfig(savedSettings.customTheme)
      : theme === 'custom'
        ? customTheme
        : null,
    glassQuality,
    contrastLevel,
    colorblindPalette,
    density,
    reducedMotionOverride,
    alwaysBlackSystemBars,
    overviewBubbleCount,
    overviewBubbleSymbols,
    homepageLayout,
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
    customTheme,
    contrastLevel,
    colorblindPalette,
    density,
    glassQuality,
    primaryCurrency,
    defaultChartRange: mergedSettings.defaultChartRange,
    showMovingAverages: mergedSettings.showMovingAverages,
    showDrawdowns: mergedSettings.showDrawdowns,
    showCatalystMarkers: mergedSettings.showCatalystMarkers,
    reducedMotionOverride,
    alwaysBlackSystemBars,
    overviewBubbleCount,
    overviewBubbleSymbols,
    homepageLayout,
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
            statusBarStyle: built.statusBarStyle,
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
    const useBlackSystemBars = isDark || next.alwaysBlackSystemBars;
    const systemBarColor = useBlackSystemBars
      ? THEME_META_COLORS.oled
      : canvasColor;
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
      appleStatus.setAttribute(
        'content',
        useBlackSystemBars ? 'black-translucent' : 'default',
      );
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
  safeSet(
    ALWAYS_BLACK_SYSTEM_BARS_STORAGE_KEY,
    next.alwaysBlackSystemBars ? 'true' : 'false',
  );
  safeSet(SETTINGS_STORAGE_KEY, JSON.stringify(next.settings));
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
    const alwaysBlackSystemBars =
      serverSettings.alwaysBlackSystemBars !== undefined
        ? Boolean(serverSettings.alwaysBlackSystemBars)
        : state.alwaysBlackSystemBars;
    const hasServerLayout = serverSettings.homepageLayout !== undefined;
    const baseLayout = hasServerLayout
      ? normalizeHomepageLayout(serverSettings.homepageLayout)
      : state.homepageLayout;
    const serverBubbleCount =
      serverSettings.overviewBubbleCount !== undefined
        ? normalizeOverviewBubbleCount(serverSettings.overviewBubbleCount)
        : undefined;
    const resolvedBubbleCount = hasServerLayout
      ? baseLayout.limits.bubbleCount
      : serverBubbleCount ?? baseLayout.limits.bubbleCount;
    const homepageLayout =
      resolvedBubbleCount !== baseLayout.limits.bubbleCount
        ? normalizeHomepageLayout({
            ...baseLayout,
            limits: {
              ...baseLayout.limits,
              bubbleCount: resolvedBubbleCount,
            },
          })
        : baseLayout;
    const overviewBubbleCount = homepageLayout.limits.bubbleCount;
    const overviewBubbleSymbols =
      serverSettings.overviewBubbleSymbols !== undefined
        ? normalizeOverviewBubbleSymbols(serverSettings.overviewBubbleSymbols)
        : state.overviewBubbleSymbols;
    const glassQuality: GlassQualityTier = 'reduced';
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
      glassQuality,
      contrastLevel,
      colorblindPalette,
      density,
      reducedMotionOverride,
      alwaysBlackSystemBars,
      overviewBubbleCount,
      overviewBubbleSymbols,
      homepageLayout,
      primaryCurrency,
      discordCategories: {
        ...state.settings.discordCategories,
        ...(serverSettings.discordCategories ?? {}),
      },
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
      glassQuality,
      primaryCurrency,
      defaultChartRange: merged.defaultChartRange,
      showMovingAverages: merged.showMovingAverages,
      showDrawdowns: merged.showDrawdowns,
      showCatalystMarkers: merged.showCatalystMarkers,
      reducedMotionOverride,
      alwaysBlackSystemBars,
      overviewBubbleCount,
      overviewBubbleSymbols,
      homepageLayout,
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
      localStorage.removeItem(SETTINGS_STORAGE_KEY);
      localStorage.removeItem(THEME_STORAGE_KEY);
      localStorage.removeItem(CUSTOM_THEME_STORAGE_KEY);
      localStorage.removeItem(CUSTOM_THEME_VARS_STORAGE_KEY);
      localStorage.removeItem(CURRENCY_STORAGE_KEY);
      localStorage.removeItem(CONTRAST_STORAGE_KEY);
      localStorage.removeItem(PALETTE_STORAGE_KEY);
      localStorage.removeItem(DENSITY_STORAGE_KEY);
      localStorage.removeItem(REDUCED_MOTION_STORAGE_KEY);
      localStorage.removeItem(ALWAYS_BLACK_SYSTEM_BARS_STORAGE_KEY);
    }
  } catch {
    // ignore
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
  alwaysBlackSystemBars?: boolean;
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
        alwaysBlackSystemBars: nextAlwaysBlack,
        overviewBubbleCount: nextBubbleCount,
        overviewBubbleSymbols: nextBubbleSymbols,
        homepageLayout: nextHomepageLayout,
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

      const nextQuality: GlassQualityTier = 'reduced';
      const nextCurrency =
        backendPatch.primaryCurrency ?? state.primaryCurrency;
      const resolvedReducedMotion =
        nextReducedMotion !== undefined
          ? Boolean(nextReducedMotion)
          : state.reducedMotionOverride;
      if (nextReducedMotion !== undefined) {
        backendPatch.reducedMotionOverride = resolvedReducedMotion;
      }
      const resolvedAlwaysBlack =
        nextAlwaysBlack !== undefined
          ? Boolean(nextAlwaysBlack)
          : state.alwaysBlackSystemBars;
      if (nextAlwaysBlack !== undefined) {
        backendPatch.alwaysBlackSystemBars = resolvedAlwaysBlack;
      }

      const hasLayoutPatch = nextHomepageLayout !== undefined;
      const hasBubblePatch = nextBubbleCount !== undefined;
      let resolvedHomepageLayout = hasLayoutPatch
        ? normalizeHomepageLayout(nextHomepageLayout)
        : state.homepageLayout;
      let resolvedBubbleCount = resolvedHomepageLayout.limits.bubbleCount;
      if (hasBubblePatch) {
        const normalizedBubbleCount =
          normalizeOverviewBubbleCount(nextBubbleCount);
        if (
          !hasLayoutPatch ||
          resolvedHomepageLayout.limits.bubbleCount ===
            state.homepageLayout.limits.bubbleCount
        ) {
          resolvedBubbleCount = normalizedBubbleCount;
        }
      }
      if (resolvedBubbleCount !== resolvedHomepageLayout.limits.bubbleCount) {
        resolvedHomepageLayout = normalizeHomepageLayout({
          ...resolvedHomepageLayout,
          limits: {
            ...resolvedHomepageLayout.limits,
            bubbleCount: resolvedBubbleCount,
          },
        });
      }
      if (hasLayoutPatch || hasBubblePatch) {
        backendPatch.homepageLayout = resolvedHomepageLayout;
        backendPatch.overviewBubbleCount = resolvedBubbleCount;
      }

      const resolvedBubbleSymbols =
        nextBubbleSymbols !== undefined
          ? normalizeOverviewBubbleSymbols(nextBubbleSymbols)
          : state.overviewBubbleSymbols;
      if (nextBubbleSymbols !== undefined) {
        backendPatch.overviewBubbleSymbols = resolvedBubbleSymbols;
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
        glassQuality: nextQuality,
        contrastLevel: resolvedContrast,
        colorblindPalette: resolvedPalette,
        density: resolvedDensity,
        reducedMotionOverride: resolvedReducedMotion,
        alwaysBlackSystemBars: resolvedAlwaysBlack,
        overviewBubbleCount: resolvedBubbleCount,
        overviewBubbleSymbols: resolvedBubbleSymbols,
        homepageLayout: resolvedHomepageLayout,
        primaryCurrency: nextCurrency,
        discordCategories: {
          ...state.settings.discordCategories,
          ...(backendPatch.discordCategories ?? {}),
        },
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
          glassQuality: nextQuality,
          primaryCurrency: nextCurrency,
          defaultChartRange: nextSettings.defaultChartRange,
          showMovingAverages: nextSettings.showMovingAverages,
          showDrawdowns: nextSettings.showDrawdowns,
          showCatalystMarkers: nextSettings.showCatalystMarkers,
          reducedMotionOverride: resolvedReducedMotion,
          alwaysBlackSystemBars: resolvedAlwaysBlack,
          overviewBubbleCount: resolvedBubbleCount,
          overviewBubbleSymbols: resolvedBubbleSymbols,
          homepageLayout: resolvedHomepageLayout,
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

  const setGlassQuality = useCallback(
    (_glassQuality: GlassQualityTier) => {
      updateSettings({ glassQuality: 'reduced' });
    },
    [updateSettings],
  );

  const setPrimaryCurrency = useCallback(
    (primaryCurrency: CurrencyCode) => {
      updateSettings({ primaryCurrency });
    },
    [updateSettings],
  );

  const setAlwaysBlackSystemBars = useCallback(
    (alwaysBlackSystemBars: boolean) => {
      updateSettings({ alwaysBlackSystemBars: Boolean(alwaysBlackSystemBars) });
    },
    [updateSettings],
  );

  const setOverviewBubbleCount = useCallback(
    (overviewBubbleCount: number) => {
      updateSettings({
        overviewBubbleCount: normalizeOverviewBubbleCount(overviewBubbleCount),
      });
    },
    [updateSettings],
  );

  const setOverviewBubbleSymbols = useCallback(
    (overviewBubbleSymbols: string[]) => {
      updateSettings({
        overviewBubbleSymbols:
          normalizeOverviewBubbleSymbols(overviewBubbleSymbols),
      });
    },
    [updateSettings],
  );

  const updateHomepageLayout = useCallback(
    (updaterOrPatch: HomepageLayoutUpdater) => {
      const current = state.homepageLayout;
      const rawNext =
        typeof updaterOrPatch === 'function'
          ? updaterOrPatch(current)
          : updaterOrPatch;
      const merged = normalizeHomepageLayout({
        sectionOrder: rawNext.sectionOrder ?? current.sectionOrder,
        visible: rawNext.visible
          ? { ...current.visible, ...rawNext.visible }
          : current.visible,
        limits: rawNext.limits
          ? { ...current.limits, ...rawNext.limits }
          : current.limits,
      });
      updateSettings({
        homepageLayout: merged,
        overviewBubbleCount: merged.limits.bubbleCount,
      });
    },
    [updateSettings],
  );

  const resetHomepageLayout = useCallback(() => {
    const defaults = normalizeHomepageLayout(DEFAULT_HOMEPAGE_LAYOUT);
    updateSettings({
      homepageLayout: defaults,
      overviewBubbleCount: defaults.limits.bubbleCount,
    });
  }, [updateSettings]);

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
      glassQuality: snap.glassQuality,
      setGlassQuality,
      primaryCurrency: snap.primaryCurrency,
      setPrimaryCurrency,
      defaultChartRange: snap.defaultChartRange,
      showMovingAverages: snap.showMovingAverages,
      showDrawdowns: snap.showDrawdowns,
      showCatalystMarkers: snap.showCatalystMarkers,
      reducedMotionOverride: snap.reducedMotionOverride,
      alwaysBlackSystemBars: snap.alwaysBlackSystemBars,
      setAlwaysBlackSystemBars,
      overviewBubbleCount: snap.overviewBubbleCount,
      setOverviewBubbleCount,
      overviewBubbleSymbols: snap.overviewBubbleSymbols,
      setOverviewBubbleSymbols,
      homepageLayout: snap.homepageLayout,
      updateHomepageLayout,
      resetHomepageLayout,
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
      setGlassQuality,
      setPrimaryCurrency,
      setAlwaysBlackSystemBars,
      setOverviewBubbleCount,
      setOverviewBubbleSymbols,
      updateHomepageLayout,
      resetHomepageLayout,
      updateSettings,
    ],
  );
}
