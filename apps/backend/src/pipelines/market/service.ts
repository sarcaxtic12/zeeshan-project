import {
  ALL_SYMBOLS,
  BENCHMARK_TICKER,
  MACRO_CALENDAR_EVENTS,
  MACRO_SYMBOLS,
  TICKERS,
  TOP_12_BELLWETHERS,
  calcCagr,
  calcMaxDrawdown,
  calcSma,
  calcTopDrawdowns,
  calcTotalReturn,
  calcVolatility,
  computePortfolioPositionMetrics,
  convertCadToUsd,
  tryConvertUsdToCad,
  getEntitiesForTicker,
  getMarketStatus,
  getTickerProfile,
  isTop12Symbol,
  normalizeCompareSeries,
  normalizeTickerSymbol,
  type BubbleMarketStock,
  type CalendarEvent,
  type CalendarResponse,
  type ChartCatalystMarker,
  type ChartRange,
  type CompanyProfile,
  type CompareResponse,
  type CurrencyCode,
  type DataProvenance,
  type EarningsCalendarItem,
  type FxRate,
  type HistoryResponse,
  type MacroPulseResponse,
  type MacroQuote,
  type MarketOverview,
  type MarketSectorAggregate,
  type MarketStatusInfo,
  type OhlcvBar,
  type PortfolioPositionMetrics,
  type PriceAnomalyEvent,
  type Quote,
  type SentimentMover,
  type TickerEntityMatches,
} from '@meridian/shared';
import {
  createFxAdapter,
  type FxAdapter,
} from '../../adapters/fx/index.js';
import {
  createMarketDataAdapter,
  type MarketDataAdapter,
  type RawQuote,
} from '../../adapters/market/index.js';
import type { AppConfig } from '../../config.js';
import { DEFAULT_USER_ID } from '../../storage/sqlite.js';
import type {
  CacheAdapter,
  CalendarService,
  MarketService,
  OwnerStateService,
  RealtimeHub,
  StorageAdapter,
} from '../../types/container.js';
import { AnomalyDetector } from './anomaly.js';
import { runMarketBackfill } from './backfill.js';

export class HttpError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const FX_CACHE_KEY = 'market:fx:usdcad';
const QUOTES_CACHE_KEY = 'market:quotes:all';
const MACRO_CACHE_KEY = 'market:macro:all';
const SPARKLINES_CACHE_KEY = 'market:sparklines';

function rawToQuote(
  raw: RawQuote,
  profile: CompanyProfile,
  fxRate: number | null,
  sparkline?: number[],
): Quote {
  const isCadNative =
    raw.currency === 'CAD' ||
    profile.currency === 'CAD' ||
    profile.symbol.endsWith('.TO');

  const validFx =
    typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0
      ? fxRate
      : null;

  const nativePrice = raw.nativePrice ?? raw.priceUsd;
  const priceUsd = isCadNative
    ? convertCadToUsd(nativePrice, validFx)
    : raw.priceUsd;
  const priceCad = isCadNative
    ? nativePrice
    : tryConvertUsdToCad(raw.priceUsd, validFx);

  const changeUsd = isCadNative
    ? convertCadToUsd(raw.changeUsd, validFx)
    : raw.changeUsd;
  const changeCad = isCadNative
    ? raw.changeUsd
    : tryConvertUsdToCad(raw.changeUsd, validFx);

  const previousCloseUsd = isCadNative
    ? convertCadToUsd(raw.previousCloseUsd, validFx)
    : raw.previousCloseUsd;
  const openUsd = isCadNative
    ? convertCadToUsd(raw.openUsd, validFx)
    : raw.openUsd;
  const highUsd = isCadNative
    ? convertCadToUsd(raw.highUsd, validFx)
    : raw.highUsd;
  const lowUsd = isCadNative
    ? convertCadToUsd(raw.lowUsd, validFx)
    : raw.lowUsd;

  const provenance: DataProvenance = raw.isStale ? 'cached' : 'live';

  return {
    symbol: normalizeTickerSymbol(profile.symbol),
    name: raw.name ?? profile.name,
    priceUsd,
    priceCad,
    changeUsd,
    changeCad,
    changePct: raw.changePct,
    previousCloseUsd,
    openUsd,
    highUsd,
    lowUsd,
    volume: raw.volume,
    avgVolume: raw.avgVolume,
    marketCapBillions: raw.marketCapBillions ?? profile.marketCapBillions,
    fxRate: validFx,
    currency: isCadNative ? 'CAD' : 'USD',
    nativePrice,
    updatedAt: raw.updatedAt,
    asOf: raw.updatedAt,
    provenance,
    isStale: raw.isStale,
    source: raw.source,
    ...(sparkline && sparkline.length > 0 ? { sparkline } : {}),
  };
}

function syncQuoteFx(
  quote: Quote,
  fxRate: number | null,
  sparkline?: number[],
): Quote {
  const isCadNative =
    quote.currency === 'CAD' || quote.symbol.endsWith('.TO');
  const validFx =
    typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0
      ? fxRate
      : null;
  const priceCad =
    isCadNative && quote.nativePrice
      ? quote.nativePrice
      : tryConvertUsdToCad(quote.priceUsd, validFx);
  const priceUsd =
    isCadNative && quote.nativePrice
      ? convertCadToUsd(quote.nativePrice, validFx)
      : quote.priceUsd;
  const changeCad = isCadNative
    ? quote.changeCad
    : tryConvertUsdToCad(quote.changeUsd, validFx);
  return {
    ...quote,
    fxRate: validFx,
    priceUsd,
    priceCad,
    changeCad,
    asOf: quote.asOf || quote.updatedAt,
    provenance: quote.provenance ?? (quote.isStale ? 'cached' : 'live'),
    ...(sparkline && sparkline.length > 0 && !quote.sparkline
      ? { sparkline }
      : {}),
  };
}

function sliceBarsForRange(
  bars: readonly OhlcvBar[],
  range: ChartRange,
): OhlcvBar[] {
  if (bars.length === 0 || range === 'MAX') {
    return [...bars];
  }

  const lastBar = bars[bars.length - 1];
  const anchor = new Date(`${lastBar.date.slice(0, 10)}T00:00:00Z`);

  let cutoffIso = '';
  switch (range) {
    case '1M': {
      const d = new Date(anchor.getTime());
      d.setUTCMonth(d.getUTCMonth() - 1);
      cutoffIso = d.toISOString().slice(0, 10);
      break;
    }
    case '6M': {
      const d = new Date(anchor.getTime());
      d.setUTCMonth(d.getUTCMonth() - 6);
      cutoffIso = d.toISOString().slice(0, 10);
      break;
    }
    case 'YTD': {
      cutoffIso = `${anchor.getUTCFullYear()}-01-01`;
      break;
    }
    case '1Y': {
      const d = new Date(anchor.getTime());
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      cutoffIso = d.toISOString().slice(0, 10);
      break;
    }
    case '5Y': {
      const d = new Date(anchor.getTime());
      d.setUTCFullYear(d.getUTCFullYear() - 5);
      cutoffIso = d.toISOString().slice(0, 10);
      break;
    }
    default:
      return [...bars];
  }

  const sliced = bars.filter((b) => b.date >= cutoffIso);
  return sliced.length >= 2 ? sliced : bars.slice(-Math.min(22, bars.length));
}

function deriveFiscalQuarter(dateStr: string): string {
  const month = Number(dateStr.slice(5, 7)) || 1;
  const year = dateStr.slice(0, 4);
  if (month <= 3) return `Q4 ${Number(year) - 1}`;
  if (month <= 6) return `Q1 ${year}`;
  if (month <= 9) return `Q2 ${year}`;
  return `Q3 ${year}`;
}

export interface CreateMarketServiceDeps {
  storage: StorageAdapter;
  cache: CacheAdapter;
  realtime: RealtimeHub;
  config: AppConfig;
  ownerState?: OwnerStateService;
  marketAdapter?: MarketDataAdapter;
  fxAdapter?: FxAdapter;
  anomalyDetector?: AnomalyDetector;
  onAnomalyDetected?: (anomaly: PriceAnomalyEvent) => Promise<void>;
  onAfterRefresh?: () => Promise<void>;
}

export function createMarketService(
  deps: CreateMarketServiceDeps,
): MarketService {
  const marketAdapter =
    deps.marketAdapter ?? createMarketDataAdapter(deps.config);
  const fxAdapter =
    deps.fxAdapter ??
    createFxAdapter({
      getLastKnown: () => deps.storage.getLatestFxRate(),
    });
  const anomalyDetector = deps.anomalyDetector ?? new AnomalyDetector();

  let refreshQuotesInFlight: Promise<Quote[]> | null = null;
  let refreshFxInFlight: Promise<FxRate> | null = null;
  let refreshMacroInFlight: Promise<MacroQuote[]> | null = null;
  let tickersSeededPromise: Promise<void> | null = null;

  function ensureBaseTickersSeeded(): Promise<void> {
    if (!tickersSeededPromise) {
      tickersSeededPromise = deps.storage
        .upsertTickers(ALL_SYMBOLS)
        .catch((err) => {
          tickersSeededPromise = null;
          throw err;
        });
    }
    return tickersSeededPromise;
  }

  async function resolveProfile(
    symbol: string,
  ): Promise<CompanyProfile | null> {
    const canonical = normalizeTickerSymbol(symbol);
    return (
      getTickerProfile(canonical) ?? (await deps.storage.getTicker(canonical))
    );
  }

  async function getFocusedProfiles(
    explicitSymbols?: string[],
  ): Promise<CompanyProfile[]> {
    let symbols: string[];
    if (explicitSymbols && explicitSymbols.length > 0) {
      symbols = explicitSymbols.map((s) => normalizeTickerSymbol(s));
    } else if (deps.ownerState) {
      symbols = await deps.ownerState.getActiveTrackedSymbols();
    } else {
      const [watchlist, portfolio] = await Promise.all([
        deps.storage.getWatchlist(),
        deps.storage.getPortfolioPositions(),
      ]);
      const set = new Set<string>([
        BENCHMARK_TICKER.symbol,
        ...TOP_12_BELLWETHERS,
        ...watchlist.map((w) => normalizeTickerSymbol(w.symbol)),
        ...portfolio.map((p) => normalizeTickerSymbol(p.symbol)),
      ]);
      symbols = Array.from(set);
    }

    if (!symbols.includes(BENCHMARK_TICKER.symbol)) {
      symbols.push(BENCHMARK_TICKER.symbol);
    }

    const profiles: CompanyProfile[] = [];
    for (const sym of symbols) {
      const prof = await resolveProfile(sym);
      if (prof) {
        profiles.push(prof);
      } else {
        profiles.push({
          symbol: sym,
          name: sym,
          sector: sym.endsWith('.TO')
            ? 'Canadian TSX / ETF'
            : 'Custom Tracked',
          industry: 'Public Equity / ETF',
          cik: '',
          description: `Tracked security ${sym}`,
          aliases: [sym],
          baselinePrice: 0,
          marketCapBillions: null,
          peRatio: null,
          dividendYield: 0,
          fiftyTwoWeekLow: 0,
          fiftyTwoWeekHigh: 0,
          nextEarningsDate: null,
          currency: sym.endsWith('.TO') ? 'CAD' : 'USD',
          isCustom: true,
        });
      }
    }
    return profiles;
  }

  async function getSparklineMap(
    symbols?: readonly string[],
  ): Promise<Record<string, number[]>> {
    const cached =
      await deps.cache.get<Record<string, number[]>>(SPARKLINES_CACHE_KEY);
    if (cached && (!symbols || symbols.every((s) => s in cached))) {
      return cached;
    }

    const map: Record<string, number[]> = cached ? { ...cached } : {};
    const targetSyms =
      symbols ??
      [
        BENCHMARK_TICKER.symbol,
        ...TOP_12_BELLWETHERS,
      ];
    const missingSyms = targetSyms
      .map((s) => normalizeTickerSymbol(s))
      .filter((s) => !(s in map));

    if (missingSyms.length > 0) {
      if (deps.storage.getRecentOhlcvCloses) {
        const recent = await deps.storage.getRecentOhlcvCloses(missingSyms, 20);
        for (const [sym, closes] of Object.entries(recent)) {
          if (closes.length > 0) {
            map[sym] = closes;
          }
        }
      } else {
        for (const canonical of missingSyms) {
          const bars = await deps.storage.getOhlcvBars(canonical);
          if (bars.length > 0) {
            map[canonical] = bars.slice(-20).map((b) => b.close);
          }
        }
      }
    }
    await deps.cache.set(SPARKLINES_CACHE_KEY, map, 300);
    return map;
  }

  async function getFxRate(): Promise<FxRate> {
    const cached = await deps.cache.get<FxRate>(FX_CACHE_KEY);
    if (
      cached &&
      typeof cached.rate === 'number' &&
      Number.isFinite(cached.rate) &&
      cached.rate > 0
    ) {
      return cached;
    }

    const stored = await deps.storage.getLatestFxRate();
    if (
      stored &&
      typeof stored.rate === 'number' &&
      Number.isFinite(stored.rate) &&
      stored.rate > 0
    ) {
      await deps.cache.set(FX_CACHE_KEY, stored, 60);
      return stored;
    }

    return refreshFxRate();
  }

  async function refreshFxRate(): Promise<FxRate> {
    if (refreshFxInFlight) {
      return refreshFxInFlight;
    }
    refreshFxInFlight = (async () => {
      try {
        const rawFx = await fxAdapter.fetchUsdCad();
        const hasValidRate =
          typeof rawFx.rate === 'number' &&
          Number.isFinite(rawFx.rate) &&
          rawFx.rate > 0;
        const provenance: DataProvenance =
          !hasValidRate ||
          rawFx.provenance === 'unavailable' ||
          rawFx.source.includes('fallback') ||
          rawFx.source === 'unavailable'
            ? 'unavailable'
            : rawFx.isStale
              ? 'cached'
              : 'live';
        const fx: FxRate = {
          pair: rawFx.pair,
          base: rawFx.base,
          quote: rawFx.quote,
          rate: provenance === 'unavailable' ? null : rawFx.rate,
          updatedAt: rawFx.updatedAt,
          asOf: rawFx.updatedAt,
          provenance,
          source: rawFx.source,
          isStale: rawFx.isStale,
        };
        if (provenance !== 'unavailable' && fx.rate !== null) {
          await deps.storage.upsertFxRate(fx);
        }
        await deps.cache.set(FX_CACHE_KEY, fx, 90);
        deps.realtime.broadcast({
          type: 'fx',
          timestamp: fx.updatedAt,
          data: fx,
        });
        return fx;
      } finally {
        refreshFxInFlight = null;
      }
    })();
    return refreshFxInFlight;
  }

  async function refreshLiveQuotes(
    explicitSymbols?: string[],
  ): Promise<Quote[]> {
    if (refreshQuotesInFlight && !explicitSymbols) {
      return refreshQuotesInFlight;
    }
    const promise = (async () => {
      try {
        await ensureBaseTickersSeeded();
        const [fx, profiles, settings] = await Promise.all([
          getFxRate(),
          getFocusedProfiles(explicitSymbols),
          deps.storage.getAppSettings(),
        ]);

        const rawQuotes = await marketAdapter.fetchQuotes(profiles);
        const sparklines = await getSparklineMap(
          profiles.map((p) => p.symbol),
        );

        const profileMap = new Map<string, CompanyProfile>(
          profiles.map((p) => [normalizeTickerSymbol(p.symbol), p]),
        );

        const freshQuotes: Quote[] = [];
        for (const raw of rawQuotes) {
          const sym = normalizeTickerSymbol(raw.symbol);
          const profile = profileMap.get(sym) ?? getTickerProfile(sym);
          if (!profile) continue;
          freshQuotes.push(
            rawToQuote(raw, profile, fx.rate, sparklines[sym]),
          );
        }

        if (freshQuotes.length > 0) {
          await deps.storage.upsertQuotes(freshQuotes);
          await deps.cache.del(QUOTES_CACHE_KEY);

          const nowIso = new Date().toISOString();
          deps.realtime.broadcast({
            type: 'quote',
            timestamp: nowIso,
            data: freshQuotes,
          });
          deps.realtime.broadcast({
            type: 'market_status',
            timestamp: nowIso,
            data: getMarketStatus(),
          });

          // Evaluate intraday price/volume anomalies
          const anomalies = anomalyDetector.ingestQuotes(freshQuotes, {
            pctThreshold: settings.anomalyPctThreshold,
            relVolThreshold: settings.anomalyRelVolThreshold,
          });
          for (const anomaly of anomalies) {
            deps.realtime.broadcast({
              type: 'anomaly',
              timestamp: anomaly.detectedAt,
              data: anomaly,
            });
            if (deps.onAnomalyDetected) {
              await deps.onAnomalyDetected(anomaly).catch(() => undefined);
            }
          }
        }

        if (deps.onAfterRefresh) {
          await deps.onAfterRefresh().catch(() => undefined);
        }

        return freshQuotes;
      } finally {
        if (!explicitSymbols) {
          refreshQuotesInFlight = null;
        }
      }
    })();

    if (!explicitSymbols) {
      refreshQuotesInFlight = promise;
    }
    return promise;
  }

  async function refreshMacroQuotes(): Promise<MacroQuote[]> {
    if (refreshMacroInFlight) {
      return refreshMacroInFlight;
    }
    refreshMacroInFlight = (async () => {
      try {
        const live = await marketAdapter.fetchMacroQuotes(MACRO_SYMBOLS);
        if (live.length > 0) {
          await deps.storage.upsertMacroQuotes(live);
          await deps.cache.set(MACRO_CACHE_KEY, live, 60);
          deps.realtime.broadcast({
            type: 'macro',
            timestamp: new Date().toISOString(),
            data: live,
          });
          return live;
        }
        const stored = await deps.storage.getMacroQuotes();
        return stored.map((q) => ({ ...q, provenance: 'cached' }));
      } finally {
        refreshMacroInFlight = null;
      }
    })();
    return refreshMacroInFlight;
  }

  async function getMacroPulse(): Promise<MacroPulseResponse> {
    const fx = await getFxRate();
    let quotes = await deps.cache.get<MacroQuote[]>(MACRO_CACHE_KEY);
    if (!quotes || quotes.length === 0) {
      quotes = await deps.storage.getMacroQuotes();
      if (quotes.length === 0) {
        quotes = await refreshMacroQuotes();
      } else {
        quotes = quotes.map((q) => ({ ...q, provenance: 'cached' }));
      }
    }

    const bySym = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));
    const ordered: MacroQuote[] = [];
    for (const def of MACRO_SYMBOLS) {
      const found = bySym.get(def.symbol.toUpperCase());
      if (found) {
        ordered.push({
          ...found,
          shortLabel: def.shortLabel,
        });
      }
    }

    const nowIso = new Date().toISOString();
    const provenance: DataProvenance =
      ordered.length === 0
        ? 'unavailable'
        : ordered.every((q) => q.provenance === 'live')
          ? 'live'
          : 'cached';
    const asOf = ordered[0]?.asOf ?? fx.asOf ?? nowIso;

    return {
      quotes: ordered,
      fx,
      provenance,
      asOf,
      updatedAt: nowIso,
    };
  }

  async function getAllQuotes(_currency?: CurrencyCode): Promise<{
    quotes: Quote[];
    fx: FxRate;
    marketStatus: MarketStatusInfo;
    provenance: DataProvenance;
    asOf: string;
  }> {
    const fx = await getFxRate();
    const marketStatus = getMarketStatus();

    let quotes = await deps.cache.get<Quote[]>(QUOTES_CACHE_KEY);
    if (!quotes || quotes.length === 0) {
      quotes = await deps.storage.getAllQuotes();
      if (quotes.length === 0) {
        await refreshLiveQuotes();
        quotes = await deps.storage.getAllQuotes();
      }
      if (quotes.length > 0) {
        await deps.cache.set(QUOTES_CACHE_KEY, quotes, 30);
      }
    }

    const sparklines = await getSparklineMap(quotes.map((q) => q.symbol));
    const synced = quotes.map((q) =>
      syncQuoteFx(q, fx.rate, sparklines[q.symbol]),
    );
    const nowIso = new Date().toISOString();
    const provenance: DataProvenance =
      synced.length === 0
        ? 'unavailable'
        : synced.every((q) => q.provenance === 'live' && !q.isStale)
          ? 'live'
          : 'cached';
    const asOf = synced[0]?.asOf ?? fx.asOf ?? nowIso;

    return {
      quotes: synced,
      fx,
      marketStatus,
      provenance,
      asOf,
    };
  }

  async function getQuote(symbol: string): Promise<Quote | null> {
    const canonical = normalizeTickerSymbol(symbol);
    const fx = await getFxRate();

    let quote = await deps.storage.getQuote(canonical);
    if (!quote) {
      await refreshLiveQuotes([canonical]);
      quote = await deps.storage.getQuote(canonical);
    }
    if (!quote) {
      return null;
    }

    const sparklines = await getSparklineMap([canonical]);
    return syncQuoteFx(quote, fx.rate, sparklines[canonical]);
  }

  async function getTickerDetail(
    symbol: string,
    userId = DEFAULT_USER_ID,
  ): Promise<{
    profile: CompanyProfile;
    quote: Quote | null;
    fx: FxRate;
    marketStatus: MarketStatusInfo;
    entities: TickerEntityMatches;
    position: PortfolioPositionMetrics | null;
    provenance: DataProvenance;
    asOf: string;
  } | null> {
    const canonical = normalizeTickerSymbol(symbol);
    let profile = await resolveProfile(canonical);
    if (!profile) {
      try {
        const onboarded = await onboardCustomSymbol(canonical);
        profile = onboarded.profile;
      } catch {
        return null;
      }
    }

    const [fx, quote, positions] = await Promise.all([
      getFxRate(),
      getQuote(profile.symbol),
      deps.storage.getPortfolioPositions(userId),
    ]);

    const marketStatus = getMarketStatus();
    const entities = getEntitiesForTicker(profile.symbol);
    const matchedPos = positions.find(
      (p) => normalizeTickerSymbol(p.symbol) === profile.symbol,
    );
    const position = matchedPos
      ? computePortfolioPositionMetrics(matchedPos, quote, fx.rate)
      : null;

    const provenance: DataProvenance = quote ? quote.provenance : 'unavailable';
    const asOf = quote?.asOf ?? fx.asOf ?? new Date().toISOString();

    return {
      profile,
      quote,
      fx,
      marketStatus,
      entities,
      position,
      provenance,
      asOf,
    };
  }

  async function buildChartCatalysts(
    symbol: string,
    fromDateIso?: string,
  ): Promise<ChartCatalystMarker[]> {
    const canonical = normalizeTickerSymbol(symbol);
    const [sec8k, insiders, triage] = await Promise.all([
      deps.storage.getSec8kEvents({ symbol: canonical, limit: 30 }),
      deps.storage.getInsiderTrades({ symbol: canonical, limit: 40 }),
      deps.storage.getTriageFeed({
        symbol: canonical,
        severity: ['CRITICAL', 'HIGH'],
        limit: 40,
      }),
    ]);

    const markers: ChartCatalystMarker[] = [];

    for (const ev of sec8k) {
      const date = ev.filingDate.slice(0, 10);
      if (fromDateIso && date < fromDateIso) continue;
      markers.push({
        id: `cat-8k-${ev.id}`,
        date,
        timestamp: Date.parse(`${date}T16:00:00Z`),
        symbol: canonical,
        kind: 'sec_8k',
        severity: ev.severity,
        title: `SEC 8-K (${ev.itemCodes.map((c) => `Item ${c}`).join(', ')})`,
        summary: ev.summary,
        impactDirection: 'uncertain',
        url: ev.edgarUrl,
        filingId: ev.id,
      });
    }

    for (const trade of insiders) {
      if (trade.transactionType !== 'BUY') continue;
      const date = trade.transactionDate.slice(0, 10);
      if (fromDateIso && date < fromDateIso) continue;
      markers.push({
        id: `cat-ins-${trade.id}`,
        date,
        timestamp: Date.parse(`${date}T16:00:00Z`),
        symbol: canonical,
        kind: 'insider_buy',
        severity: trade.totalValueUsd >= 1_000_000 ? 'CRITICAL' : 'HIGH',
        title: `Insider Buy: ${trade.insiderName} ($${Math.round(trade.totalValueUsd).toLocaleString('en-US')})`,
        summary: `${trade.insiderName} (${trade.role}) purchased ${trade.shares.toLocaleString('en-US')} shares at $${trade.priceUsd.toFixed(2)}.`,
        impactDirection: 'bullish',
        url: trade.edgarUrl ?? null,
        filingId: trade.id,
      });
    }

    for (const item of triage) {
      const date = item.createdAt.slice(0, 10);
      if (fromDateIso && date < fromDateIso) continue;
      markers.push({
        id: `cat-tr-${item.id}`,
        date,
        timestamp: Date.parse(item.createdAt),
        symbol: canonical,
        kind:
          item.catalystType === 'price_anomaly'
            ? 'price_anomaly'
            : item.severity === 'CRITICAL'
              ? 'critical_news'
              : 'high_news',
        severity: item.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
        title: item.headline,
        summary: item.whyItMatters,
        impactDirection: item.impactDirection,
        url: item.url,
        triageId: item.id,
      });
    }

    return markers.sort((a, b) => a.date.localeCompare(b.date));
  }

  async function getHistory(
    symbol: string,
    range: ChartRange,
  ): Promise<HistoryResponse> {
    const canonical = normalizeTickerSymbol(symbol);
    let profile = await resolveProfile(canonical);
    if (!profile) {
      try {
        const onboarded = await onboardCustomSymbol(canonical);
        profile = onboarded.profile;
      } catch {
        throw new HttpError(404, `Unknown ticker symbol: ${symbol}`);
      }
    }

    const fx = await getFxRate();
    const nowIso = new Date().toISOString();

    if (range === '1D' || range === '5D') {
      const cacheKey = `market:history:${profile.symbol}:${range}`;
      const cached = await deps.cache.get<HistoryResponse>(cacheKey);
      if (cached && cached.bars.length > 0) {
        return { ...cached, fxRate: fx.rate };
      }

      const intraday = await marketAdapter.fetchIntradayHistory(profile, range);
      if (intraday.length > 0) {
        const closes = intraday.map((b) => b.close);
        const sma50 = calcSma(closes, 50);
        const sma200 = calcSma(closes, 200);
        const bars: OhlcvBar[] = intraday.map((b, idx) => ({
          ...b,
          sma50: sma50[idx],
          sma200: sma200[idx],
        }));

        const startPrice = bars[0].close;
        const endPrice = bars[bars.length - 1].close;
        const periodHigh = Math.max(...bars.map((b) => b.high));
        const periodLow = Math.min(...bars.map((b) => b.low));
        const catalysts = await buildChartCatalysts(
          profile.symbol,
          bars[0].date.slice(0, 10),
        );

        const response: HistoryResponse = {
          symbol: profile.symbol,
          range,
          interval: range === '1D' ? '5m' : '15m',
          currency: profile.currency ?? 'USD',
          fxRate: fx.rate,
          bars,
          stats: {
            range,
            totalReturnPct: calcTotalReturn(startPrice, endPrice),
            cagrPct: null,
            maxDrawdown: calcMaxDrawdown(bars),
            volatilityAnnualizedPct: calcVolatility(closes, 252),
            periodHigh,
            periodLow,
            startPrice,
            endPrice,
          },
          drawdowns: calcTopDrawdowns(bars, 3),
          catalysts,
          provenance: 'live',
          asOf: bars[bars.length - 1].date,
          updatedAt: nowIso,
          isStale: false,
          dataSource: 'yahoo',
        };
        await deps.cache.set(cacheKey, response, 60);
        return response;
      }
      // If intraday endpoint is temporarily unreachable, fall through to latest cached daily bars
    }

    let allDaily = await deps.storage.getOhlcvBars(profile.symbol);
    if (allDaily.length === 0) {
      await runMarketBackfill({
        storage: deps.storage,
        marketAdapter,
        years: 5,
        symbols: [profile.symbol],
      });
      allDaily = await deps.storage.getOhlcvBars(profile.symbol);
    }

    if (allDaily.length === 0) {
      return {
        symbol: profile.symbol,
        range,
        interval: '1d',
        currency: profile.currency ?? 'USD',
        fxRate: fx.rate,
        bars: [],
        stats: {
          range,
          totalReturnPct: 0,
          cagrPct: null,
          maxDrawdown: null,
          volatilityAnnualizedPct: 0,
          periodHigh: 0,
          periodLow: 0,
          startPrice: 0,
          endPrice: 0,
        },
        drawdowns: [],
        catalysts: [],
        provenance: 'unavailable',
        asOf: nowIso,
        updatedAt: nowIso,
        isStale: true,
        dataSource: 'unavailable',
      };
    }

    const allCloses = allDaily.map((b) => b.close);
    const sma50 = calcSma(allCloses, 50);
    const sma200 = calcSma(allCloses, 200);
    const enrichedDaily: OhlcvBar[] = allDaily.map((b, idx) => ({
      ...b,
      sma50: sma50[idx],
      sma200: sma200[idx],
    }));

    const sliced =
      range === '1D'
        ? enrichedDaily.slice(-2)
        : range === '5D'
          ? enrichedDaily.slice(-5)
          : sliceBarsForRange(enrichedDaily, range);

    const slicedCloses = sliced.map((b) => b.close);
    const startPrice = sliced[0]?.close ?? 0;
    const endPrice = sliced[sliced.length - 1]?.close ?? 0;

    const spanDays =
      sliced.length >= 2
        ? Math.max(
            1,
            (sliced[sliced.length - 1].timestamp - sliced[0].timestamp) /
              86_400_000,
          )
        : 1;
    const spanYears = spanDays / 365.25;
    const cagrPct =
      spanYears >= 0.45 ? calcCagr(startPrice, endPrice, spanYears) : null;

    const periodHigh =
      sliced.length > 0 ? Math.max(...sliced.map((b) => b.high)) : endPrice;
    const periodLow =
      sliced.length > 0 ? Math.min(...sliced.map((b) => b.low)) : endPrice;

    const catalysts = await buildChartCatalysts(
      profile.symbol,
      sliced[0]?.date.slice(0, 10),
    );
    const lastBarDate = sliced[sliced.length - 1]?.date ?? nowIso;

    return {
      symbol: profile.symbol,
      range,
      interval: '1d',
      currency: profile.currency ?? 'USD',
      fxRate: fx.rate,
      bars: sliced,
      stats: {
        range,
        totalReturnPct: calcTotalReturn(startPrice, endPrice),
        cagrPct,
        maxDrawdown: calcMaxDrawdown(sliced),
        volatilityAnnualizedPct: calcVolatility(slicedCloses, 252),
        periodHigh,
        periodLow,
        startPrice,
        endPrice,
      },
      drawdowns: calcTopDrawdowns(sliced, 3),
      catalysts,
      provenance: 'live',
      asOf: lastBarDate,
      updatedAt: nowIso,
      isStale: false,
      dataSource: sliced[sliced.length - 1]?.dataSource ?? 'yahoo',
    };
  }

  async function compareTickers(
    symbols: string[],
    range: ChartRange,
  ): Promise<CompareResponse> {
    const cleanSymbols: string[] = [];
    const seen = new Set<string>();
    for (const raw of symbols) {
      const canonical = normalizeTickerSymbol(raw);
      if (!canonical || seen.has(canonical)) continue;
      const profile = await resolveProfile(canonical);
      if (profile) {
        seen.add(profile.symbol);
        cleanSymbols.push(profile.symbol);
      }
      if (cleanSymbols.length >= 5) break;
    }

    if (cleanSymbols.length === 0) {
      cleanSymbols.push('NVDA', BENCHMARK_TICKER.symbol);
    }

    const histories = await Promise.all(
      cleanSymbols.map(async (sym) => {
        const profile = (await resolveProfile(sym)) ?? {
          symbol: sym,
          name: sym,
          isBenchmark: sym === BENCHMARK_TICKER.symbol,
        };
        const history = await getHistory(sym, range);
        return {
          symbol: profile.symbol,
          name: profile.name,
          isBenchmark: Boolean(profile.isBenchmark),
          bars: history.bars,
          provenance: history.provenance,
        };
      }),
    );

    const series = normalizeCompareSeries(histories);
    const nowIso = new Date().toISOString();
    const provenance: DataProvenance = histories.every(
      (h) => h.bars.length === 0,
    )
      ? 'unavailable'
      : histories.every((h) => h.provenance === 'live')
        ? 'live'
        : 'cached';

    return {
      range,
      symbols: cleanSymbols,
      series,
      provenance,
      asOf: nowIso,
      updatedAt: nowIso,
    };
  }

  async function getMarketOverview(
    userId = DEFAULT_USER_ID,
  ): Promise<MarketOverview> {
    const [
      { quotes, fx, marketStatus, provenance, asOf },
      macroPulse,
      watchlist,
      portfolio,
      storedProfiles,
    ] = await Promise.all([
      getAllQuotes(),
      getMacroPulse(),
      deps.storage.getWatchlist(userId),
      deps.storage.getPortfolioPositions(userId),
      deps.storage.getTickers(),
    ]);

    const quoteBySymbol = new Map(
      quotes.map((q) => [normalizeTickerSymbol(q.symbol), q]),
    );
    const watchlistSet = new Set(
      watchlist.map((w) => normalizeTickerSymbol(w.symbol)),
    );
    const portfolioSet = new Set(
      portfolio.map((p) => normalizeTickerSymbol(p.symbol)),
    );

    const benchmark = quoteBySymbol.get(BENCHMARK_TICKER.symbol) ?? null;

    const equityQuotes = quotes.filter(
      (q) => q.symbol !== BENCHMARK_TICKER.symbol,
    );
    const sortedDesc = [...equityQuotes].sort(
      (a, b) => b.changePct - a.changePct,
    );
    const gainers = sortedDesc.slice(0, 8);
    const losers = [...sortedDesc].reverse().slice(0, 8);

    const trackedSymbols = new Set<string>([
      ...TOP_12_BELLWETHERS,
      ...watchlistSet,
      ...portfolioSet,
    ]);
    const trackedQuotes = equityQuotes.filter((q) =>
      trackedSymbols.has(normalizeTickerSymbol(q.symbol)),
    );

    // Build sector aggregates for BubbleMarketMap across all priced stocks
    const profileBySymbol = new Map<string, CompanyProfile>();
    for (const p of TICKERS) {
      profileBySymbol.set(normalizeTickerSymbol(p.symbol), p);
    }
    for (const p of storedProfiles) {
      if (!p.isBenchmark) {
        profileBySymbol.set(normalizeTickerSymbol(p.symbol), p);
      }
    }

    const sectorMap = new Map<
      string,
      {
        sector: string;
        totalMarketCapBillions: number;
        weightedPctSum: number;
        stocks: BubbleMarketStock[];
      }
    >();

    for (const q of equityQuotes) {
      const sym = normalizeTickerSymbol(q.symbol);
      const profile = profileBySymbol.get(sym);
      const sector = profile?.sector ?? 'Custom Tracked';
      const marketCap =
        q.marketCapBillions ?? profile?.marketCapBillions ?? null;

      let group = sectorMap.get(sector);
      if (!group) {
        group = {
          sector,
          totalMarketCapBillions: 0,
          weightedPctSum: 0,
          stocks: [],
        };
        sectorMap.set(sector, group);
      }

      if (marketCap != null && marketCap > 0) {
        group.totalMarketCapBillions += marketCap;
        group.weightedPctSum += q.changePct * marketCap;
      }
      group.stocks.push({
        symbol: sym,
        name: q.name ?? profile?.name ?? sym,
        sector,
        priceUsd: q.priceUsd,
        priceCad: q.priceCad,
        changePct: q.changePct,
        marketCapBillions: marketCap,
        isTop12: isTop12Symbol(sym),
        isWatchlist: watchlistSet.has(sym),
        isPortfolio: portfolioSet.has(sym),
        isCustom: profile?.isCustom ?? !isTop12Symbol(sym),
        provenance: q.provenance,
      });
    }

    const sectors: MarketSectorAggregate[] = Array.from(sectorMap.values())
      .map((g) => ({
        sector: g.sector,
        totalMarketCapBillions:
          Math.round(g.totalMarketCapBillions * 10) / 10,
        avgChangePct:
          g.totalMarketCapBillions > 0
            ? Math.round((g.weightedPctSum / g.totalMarketCapBillions) * 100) /
              100
            : g.stocks.length > 0
              ? Math.round(
                  (g.stocks.reduce((acc, s) => acc + s.changePct, 0) /
                    g.stocks.length) *
                    100,
                ) / 100
              : 0,
        stocks: g.stocks.sort(
          (a, b) => (b.marketCapBillions ?? -1) - (a.marketCapBillions ?? -1),
        ),
      }))
      .sort((a, b) => b.totalMarketCapBillions - a.totalMarketCapBillions);

    // Aggregate recent news mentions
    const { articles } = await deps.storage.getNewsArticles({ limit: 250 });
    const mentionAcc = new Map<
      string,
      { count: number; scoreSum: number }
    >();
    for (const article of articles) {
      for (const sym of article.tickers) {
        const canonical = normalizeTickerSymbol(sym);
        if (canonical === BENCHMARK_TICKER.symbol) continue;
        const entry = mentionAcc.get(canonical) ?? { count: 0, scoreSum: 0 };
        entry.count += 1;
        entry.scoreSum += article.sentimentScore;
        mentionAcc.set(canonical, entry);
      }
    }

    const mostMentioned = Array.from(mentionAcc.entries())
      .map(([symbol, agg]) => {
        const prof = profileBySymbol.get(symbol);
        const q = quoteBySymbol.get(symbol);
        return {
          symbol,
          name: prof?.name ?? q?.name ?? symbol,
          articleCount: agg.count,
          sentimentScore:
            Math.round((agg.scoreSum / Math.max(1, agg.count)) * 100) / 100,
          changePct: q?.changePct ?? 0,
        };
      })
      .sort((a, b) => b.articleCount - a.articleCount)
      .slice(0, 8);

    const sentimentMovers: SentimentMover[] = [];
    for (const candidate of mostMentioned.slice(0, 6)) {
      const snap = await deps.storage.getSentimentSnapshot(candidate.symbol);
      const timeline = snap?.timeline ?? [];
      const latestScore = snap?.overallScore ?? candidate.sentimentScore;
      const prevScore =
        timeline.length >= 2
          ? timeline[timeline.length - 2].sentimentScore
          : 0;
      sentimentMovers.push({
        symbol: candidate.symbol,
        name: candidate.name,
        sentimentScore: Math.round(latestScore * 100) / 100,
        sentimentDelta: Math.round((latestScore - prevScore) * 100) / 100,
        mentionCount: snap?.mentionCount24h ?? candidate.articleCount,
        priceChangePct: candidate.changePct,
      });
    }

    const nowIso = new Date().toISOString();
    return {
      benchmark,
      marketStatus,
      fx,
      macro: macroPulse.quotes,
      gainers,
      losers,
      trackedQuotes,
      mostMentioned,
      sentimentMovers,
      sectors,
      provenance,
      asOf,
      updatedAt: nowIso,
    };
  }

  async function getEarningsCalendar(): Promise<EarningsCalendarItem[]> {
    const [{ quotes }, profiles] = await Promise.all([
      getAllQuotes(),
      getFocusedProfiles(),
    ]);
    const quoteBySymbol = new Map(
      quotes.map((q) => [normalizeTickerSymbol(q.symbol), q]),
    );

    const items: EarningsCalendarItem[] = profiles
      .filter((t) => !t.isBenchmark && Boolean(t.nextEarningsDate))
      .map((profile) => {
        const q = quoteBySymbol.get(profile.symbol);
        return {
          symbol: profile.symbol,
          name: profile.name,
          sector: profile.sector,
          reportDate: profile.nextEarningsDate!,
          fiscalQuarter: deriveFiscalQuarter(profile.nextEarningsDate!),
          timing: null,
          epsEstimate: null,
          revenueEstimateBillions: null,
          priceUsd: q?.priceUsd,
          changePct: q?.changePct,
        };
      });

    items.sort((a, b) => a.reportDate.localeCompare(b.reportDate));
    return items;
  }

  async function onboardCustomSymbol(symbol: string): Promise<{
    profile: CompanyProfile;
    quote: Quote | null;
    barsInserted: number;
  }> {
    const canonical = normalizeTickerSymbol(symbol);
    const payload = await marketAdapter.lookupCustomSymbol(canonical);
    await deps.storage.upsertTickers([payload.profile]);
    if (payload.bars.length > 0) {
      await deps.storage.upsertOhlcvBars(
        payload.profile.symbol,
        payload.bars,
        'yahoo',
      );
    }

    const fx = await getFxRate();
    const sparkline = payload.bars.slice(-20).map((b) => b.close);
    const quote = rawToQuote(
      payload.quote,
      payload.profile,
      fx.rate,
      sparkline,
    );
    await deps.storage.upsertQuotes([quote]);
    await deps.cache.del(QUOTES_CACHE_KEY);
    await deps.cache.del(SPARKLINES_CACHE_KEY);

    deps.realtime.broadcast({
      type: 'quote',
      timestamp: quote.updatedAt,
      data: [quote],
    });

    return {
      profile: payload.profile,
      quote,
      barsInserted: payload.bars.length,
    };
  }

  async function backfillHistory(options?: {
    years?: number;
    symbols?: string[];
    force?: boolean;
  }): Promise<{ processed: number; barsInserted: number }> {
    const res = await runMarketBackfill({
      storage: deps.storage,
      marketAdapter,
      years: options?.years ?? 5,
      symbols: options?.symbols,
      force: options?.force,
    });
    await deps.cache.del(SPARKLINES_CACHE_KEY);
    return {
      processed: res.processed,
      barsInserted: res.barsInserted,
    };
  }

  return {
    getAllQuotes,
    getQuote,
    getTickerDetail,
    getHistory,
    compareTickers,
    getFxRate,
    getMacroPulse,
    getMarketStatus: () => getMarketStatus(),
    getMarketOverview,
    getEarningsCalendar,
    onboardCustomSymbol,
    refreshLiveQuotes,
    refreshMacroQuotes,
    refreshFxRate,
    backfillHistory,
  };
}

export interface CreateCalendarServiceDeps {
  storage: StorageAdapter;
  ownerState?: OwnerStateService;
}

export function createCalendarService(
  deps: CreateCalendarServiceDeps,
): CalendarService {
  async function syncEarningsCalendar(
    explicitSymbols?: string[],
  ): Promise<number> {
    const trackedSymbols =
      explicitSymbols ??
      (deps.ownerState
        ? await deps.ownerState.getActiveTrackedSymbols()
        : [...TOP_12_BELLWETHERS]);

    const nowIso = new Date().toISOString();
    const earningsEvents: CalendarEvent[] = [];

    for (const rawSym of trackedSymbols) {
      const sym = normalizeTickerSymbol(rawSym);
      const profile =
        getTickerProfile(sym) ?? (await deps.storage.getTicker(sym));
      if (!profile || !profile.nextEarningsDate) continue;

      earningsEvents.push({
        id: `earn-${sym}-${profile.nextEarningsDate}`,
        kind: 'earnings',
        symbol: sym,
        title: `${profile.symbol} Earnings Release (${deriveFiscalQuarter(profile.nextEarningsDate)})`,
        eventDate: profile.nextEarningsDate,
        eventTimeEt: null,
        importance: isTop12Symbol(sym) ? 'CRITICAL' : 'HIGH',
        source: 'yahoo',
        updatedAt: nowIso,
      });
    }

    const allEvents = [...MACRO_CALENDAR_EVENTS, ...earningsEvents];
    await deps.storage.upsertCalendarEvents(allEvents);
    return earningsEvents.length;
  }

  async function getUpcomingCalendar(options?: {
    daysAhead?: number;
    symbol?: string;
    limit?: number;
  }): Promise<CalendarResponse> {
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const daysAhead = Math.max(1, Math.min(options?.daysAhead ?? 90, 365));
    const endDateIso = new Date(
      now.getTime() + daysAhead * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);

    const events = await deps.storage.getCalendarEvents({
      fromDate: todayIso,
      toDate: endDateIso,
      symbol: options?.symbol,
      limit: options?.limit ?? 40,
    });

    const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
    const enriched: CalendarEvent[] = events.map((ev) => {
      const evMs = Date.parse(`${ev.eventDate}T00:00:00Z`);
      const daysUntil = Number.isFinite(evMs)
        ? Math.max(0, Math.round((evMs - todayMs) / 86_400_000))
        : 0;
      return {
        ...ev,
        daysUntil,
      };
    });

    const nowIso = now.toISOString();
    return {
      events: enriched,
      provenance: 'live',
      asOf: nowIso,
      updatedAt: nowIso,
    };
  }

  return {
    getUpcomingCalendar,
    syncEarningsCalendar,
  };
}
