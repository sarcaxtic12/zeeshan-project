import rawEntityGraph from '../data/entity-graph.json' with { type: 'json' };
import rawFunds from '../data/funds.json' with { type: 'json' };
import rawMacroCalendar from '../data/macro-calendar.json' with { type: 'json' };
import rawMacroSymbols from '../data/macro-symbols.json' with { type: 'json' };
import rawReleases from '../data/releases.json' with { type: 'json' };
import rawTickers from '../data/tickers.json' with { type: 'json' };
import type { CalendarEvent } from './types/calendar.js';
import type {
  CompanyProfile,
  EntityGraphData,
  MacroSymbolDefinition,
  TickerEntityMatches,
} from './types/market.js';
import type {
  ReleaseInfoResponse,
  ReleaseManifest,
} from './types/release.js';
import type { FundProfile } from './types/smartMoney.js';
import type { AppSettings } from './types/user.js';
import {
  APP_BUILD_SHA,
  APP_MIN_SUPPORTED_VERSION,
  APP_RELEASED_AT,
  APP_RELEASE_TYPE,
  APP_VERSION,
} from './version.js';

export * from './types/market.js';
export * from './types/news.js';
export * from './types/smartMoney.js';
export * from './types/user.js';
export * from './types/ws.js';
export * from './types/uiProps.js';
export * from './types/calendar.js';
export * from './types/release.js';

export * from './math/financial.js';
export * from './math/marketHours.js';
export * from './version.js';

/**
 * Authoritative V2 Focused Universe: Preloaded Top 12 mega-cap bellwethers.
 * The owner can dynamically add unlimited custom US, TSX (.TO), and ETF tickers on top.
 */
export const TOP_12_BELLWETHERS = [
  'NVDA',
  'AAPL',
  'MSFT',
  'AMZN',
  'GOOGL',
  'META',
  'TSLA',
  'AVGO',
  'BRK-B',
  'JPM',
  'LLY',
  'AMD',
] as const;

export type Top12Symbol = (typeof TOP_12_BELLWETHERS)[number];

const top12Set = new Set<string>(TOP_12_BELLWETHERS);

/**
 * Normalize a ticker symbol to uppercase canonical form.
 * Converts U.S. share-class dot notation (`BRK.B`, `BF.B`) to Yahoo Finance hyphen notation (`BRK-B`, `BF-B`)
 * while preserving international exchange suffixes like `.TO` (`XEQT.TO`, `VFV.TO`, `SHOP.TO`).
 */
export function normalizeTickerSymbol(symbol: string): string {
  const cleaned = symbol.trim().toUpperCase();
  const shareClassMatch = /^([A-Z]{2,4})\.([AB])$/.exec(cleaned);
  if (shareClassMatch) {
    return `${shareClassMatch[1]}-${shareClassMatch[2]}`;
  }
  return cleaned;
}

export function isTop12Symbol(symbol: string): boolean {
  return top12Set.has(normalizeTickerSymbol(symbol));
}

const allUniverseEntries = (rawTickers as CompanyProfile[]).map((entry) => ({
  ...entry,
  symbol: normalizeTickerSymbol(entry.symbol),
  isTop12: top12Set.has(normalizeTickerSymbol(entry.symbol)),
}));

export const ALL_SYMBOLS: readonly CompanyProfile[] = allUniverseEntries;

export const TICKERS: readonly CompanyProfile[] = allUniverseEntries.filter(
  (item) => !item.isBenchmark,
);

const foundBenchmark = allUniverseEntries.find((item) => item.isBenchmark);
if (!foundBenchmark) {
  throw new Error('tickers.json is missing required ^GSPC benchmark entry');
}

export const BENCHMARK_TICKER: CompanyProfile = foundBenchmark;

export const FUNDS: readonly FundProfile[] = rawFunds as FundProfile[];

export const ENTITY_GRAPH: EntityGraphData = rawEntityGraph as EntityGraphData;

export const MACRO_SYMBOLS: readonly MacroSymbolDefinition[] =
  rawMacroSymbols as MacroSymbolDefinition[];

export const MACRO_CALENDAR_EVENTS: readonly CalendarEvent[] =
  rawMacroCalendar as CalendarEvent[];

export const RELEASE_MANIFEST: ReleaseManifest =
  rawReleases as ReleaseManifest;

export function getReleaseInfo(): ReleaseInfoResponse {
  const releases = RELEASE_MANIFEST.releases ?? [];
  const latestRelease =
    releases.find((entry) => entry.version === APP_VERSION) ??
    releases[0] ??
    null;
  const minSupportedVersion =
    RELEASE_MANIFEST.minSupportedVersion || APP_MIN_SUPPORTED_VERSION;

  return {
    currentServerVersion: APP_VERSION,
    releaseType: APP_RELEASE_TYPE,
    releasedAt: APP_RELEASED_AT,
    buildSha: APP_BUILD_SHA,
    minSupportedVersion,
    latestRelease,
    releases,
  };
}

export const DEFAULT_APP_SETTINGS: Omit<AppSettings, 'updatedAt'> = {
  theme: 'daylight',
  glassQuality: 'reduced',
  contrastLevel: 'standard',
  colorblindPalette: 'default',
  density: 'comfortable',
  reducedMotionOverride: false,
  alwaysBlackSystemBars: false,
  overviewBubbleCount: 8,
  overviewBubbleSymbols: [],
  primaryCurrency: 'CAD',
  defaultChartRange: '1Y',
  showMovingAverages: true,
  showDrawdowns: false,
  showCatalystMarkers: true,
  discordAlertProfile: 'high_signal',
  discordCategories: {
    executive: true,
    sec_8k: true,
    anomaly: true,
    supply_chain: true,
    macro: true,
    insiders: true,
    earnings: true,
  },
  quietHoursEnabled: false,
  quietHoursStartEt: '23:00',
  quietHoursEndEt: '07:00',
  quietHoursAllowCritical: true,
  anomalyPctThreshold: 2.5,
  anomalyRelVolThreshold: 3.0,
};

const tickerIndex = new Map<string, CompanyProfile>();
for (const item of allUniverseEntries) {
  tickerIndex.set(item.symbol.toUpperCase(), item);
  if (item.symbol.includes('-')) {
    tickerIndex.set(item.symbol.replace('-', '.').toUpperCase(), item);
  }
}

export const TOP_12_PROFILES: readonly CompanyProfile[] = TOP_12_BELLWETHERS.map(
  (sym) => {
    const profile = tickerIndex.get(sym);
    if (!profile) {
      throw new Error(`tickers.json is missing Top 12 bellwether ${sym}`);
    }
    return profile;
  },
);

const fundIndex = new Map<string, FundProfile>(
  FUNDS.map((fund) => [fund.id.toLowerCase(), fund]),
);

const macroIndex = new Map<string, MacroSymbolDefinition>(
  MACRO_SYMBOLS.map((item) => [item.symbol.toUpperCase(), item]),
);

export function getTickerProfile(symbol: string): CompanyProfile | undefined {
  const normalized = normalizeTickerSymbol(symbol);
  return (
    tickerIndex.get(normalized) ?? tickerIndex.get(symbol.trim().toUpperCase())
  );
}

export function getFundProfileById(id: string): FundProfile | undefined {
  return fundIndex.get(id.trim().toLowerCase());
}

export function getMacroSymbol(
  symbol: string,
): MacroSymbolDefinition | undefined {
  return macroIndex.get(symbol.trim().toUpperCase());
}

/**
 * Retrieve all executives, supply-chain nodes, products, and regulatory/macro phrases
 * linked to a specific ticker symbol in `entity-graph.json`.
 */
export function getEntitiesForTicker(symbol: string): TickerEntityMatches {
  const canonical = normalizeTickerSymbol(symbol);
  return {
    executives: ENTITY_GRAPH.executives.filter((e) =>
      e.tickers.some((t) => normalizeTickerSymbol(t) === canonical),
    ),
    supplyChain: ENTITY_GRAPH.supplyChain.filter((s) =>
      s.tickers.some((t) => normalizeTickerSymbol(t) === canonical),
    ),
    products: ENTITY_GRAPH.products.filter((p) =>
      p.tickers.some((t) => normalizeTickerSymbol(t) === canonical),
    ),
    regulatoryMacro: ENTITY_GRAPH.regulatoryMacro.filter((r) =>
      r.tickers.some((t) => normalizeTickerSymbol(t) === canonical),
    ),
  };
}
