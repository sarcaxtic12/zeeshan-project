import {
  ALL_SYMBOLS,
  BENCHMARK_TICKER,
  TICKERS,
  calcCagr,
  calcMaxDrawdown,
  calcSma,
  calcTopDrawdowns,
  calcTotalReturn,
  calcVolatility,
  convertUsdToCad,
  getMarketStatus,
  getTickerProfile,
  normalizeCompareSeries,
  type ChartRange,
  type CompanyProfile,
  type CompareResponse,
  type CurrencyCode,
  type EarningsCalendarItem,
  type FxRate,
  type HeatmapSector,
  type HistoryResponse,
  type MarketOverview,
  type MarketStatusInfo,
  type OhlcvBar,
  type Quote,
  type SentimentMover,
} from '@meridian/shared';
import {
  createFxAdapter,
  type FxAdapter,
} from '../../adapters/fx/index.js';
import {
  createMarketDataAdapter,
  generateFallbackQuote,
  type MarketDataAdapter,
  type RawQuote,
} from '../../adapters/market/index.js';
import type { AppConfig } from '../../config.js';
import type {
  CacheAdapter,
  MarketService,
  RealtimeHub,
  StorageAdapter,
} from '../../types/container.js';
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
const SPARKLINES_CACHE_KEY = 'market:sparklines';

function rawToQuote(
  raw: RawQuote,
  profile: CompanyProfile,
  fxRate: number,
  sparkline?: number[],
): Quote {
  return {
    symbol: profile.symbol,
    name: profile.name,
    priceUsd: raw.priceUsd,
    priceCad: convertUsdToCad(raw.priceUsd, fxRate),
    changeUsd: raw.changeUsd,
    changeCad: convertUsdToCad(raw.changeUsd, fxRate),
    changePct: raw.changePct,
    previousCloseUsd: raw.previousCloseUsd,
    openUsd: raw.openUsd,
    highUsd: raw.highUsd,
    lowUsd: raw.lowUsd,
    volume: raw.volume,
    avgVolume: raw.avgVolume,
    marketCapBillions: profile.marketCapBillions,
    fxRate,
    updatedAt: raw.updatedAt,
    isStale: raw.isStale,
    source: raw.source,
    ...(sparkline && sparkline.length > 0 ? { sparkline } : {}),
  };
}

function syncQuoteFx(
  quote: Quote,
  fxRate: number,
  sparkline?: number[],
): Quote {
  return {
    ...quote,
    fxRate,
    priceCad: convertUsdToCad(quote.priceUsd, fxRate),
    changeCad: convertUsdToCad(quote.changeUsd, fxRate),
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
  marketAdapter?: MarketDataAdapter;
  fxAdapter?: FxAdapter;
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

  let refreshQuotesInFlight: Promise<void> | null = null;
  let refreshFxInFlight: Promise<void> | null = null;

  async function getSparklineMap(): Promise<Record<string, number[]>> {
    const cached =
      await deps.cache.get<Record<string, number[]>>(SPARKLINES_CACHE_KEY);
    if (cached) return cached;

    const map: Record<string, number[]> = {};
    for (const profile of ALL_SYMBOLS) {
      const bars = await deps.storage.getOhlcvBars(profile.symbol);
      if (bars.length > 0) {
        map[profile.symbol] = bars.slice(-20).map((b) => b.close);
      }
    }
    await deps.cache.set(SPARKLINES_CACHE_KEY, map, 300);
    return map;
  }

  async function getFxRate(): Promise<FxRate> {
    const cached = await deps.cache.get<FxRate>(FX_CACHE_KEY);
    if (cached && Number.isFinite(cached.rate) && cached.rate > 0) {
      return cached;
    }

    const stored = await deps.storage.getLatestFxRate();
    if (stored && Number.isFinite(stored.rate) && stored.rate > 0) {
      await deps.cache.set(FX_CACHE_KEY, stored, 60);
      return stored;
    }

    await refreshFxRate();
    const afterRefresh = await deps.storage.getLatestFxRate();
    if (afterRefresh) {
      return afterRefresh;
    }

    return {
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: 1.3842,
      updatedAt: new Date().toISOString(),
      source: 'fallback (delayed)',
      isStale: true,
    };
  }

  async function refreshFxRate(): Promise<void> {
    if (refreshFxInFlight) {
      return refreshFxInFlight;
    }
    refreshFxInFlight = (async () => {
      try {
        const rawFx = await fxAdapter.fetchUsdCad();
        const fx: FxRate = {
          pair: rawFx.pair,
          base: rawFx.base,
          quote: rawFx.quote,
          rate: rawFx.rate,
          updatedAt: rawFx.updatedAt,
          source: rawFx.source,
          isStale: rawFx.isStale,
        };
        await deps.storage.upsertFxRate(fx);
        await deps.cache.set(FX_CACHE_KEY, fx, 90);
        deps.realtime.broadcast({
          type: 'fx_update',
          timestamp: fx.updatedAt,
          fx,
        });
      } finally {
        refreshFxInFlight = null;
      }
    })();
    return refreshFxInFlight;
  }

  async function refreshLiveQuotes(): Promise<void> {
    if (refreshQuotesInFlight) {
      return refreshQuotesInFlight;
    }
    refreshQuotesInFlight = (async () => {
      try {
        await deps.storage.upsertTickers(ALL_SYMBOLS);
        const fx = await getFxRate();
        const rawQuotes = await marketAdapter.fetchQuotes(ALL_SYMBOLS);
        const rawBySymbol = new Map(
          rawQuotes.map((q) => [q.symbol.toUpperCase(), q]),
        );
        const sparklines = await getSparklineMap();

        const quotes: Quote[] = ALL_SYMBOLS.map((profile) => {
          const raw =
            rawBySymbol.get(profile.symbol.toUpperCase()) ??
            generateFallbackQuote(profile);
          return rawToQuote(raw, profile, fx.rate, sparklines[profile.symbol]);
        });

        await deps.storage.upsertQuotes(quotes);
        await deps.cache.set(QUOTES_CACHE_KEY, quotes, 60);

        const nowIso = new Date().toISOString();
        deps.realtime.broadcast({
          type: 'quote_update',
          timestamp: nowIso,
          quotes,
        });
        deps.realtime.broadcast({
          type: 'market_status',
          timestamp: nowIso,
          status: getMarketStatus(),
        });

        if (deps.onAfterRefresh) {
          await deps.onAfterRefresh().catch((err) => {
            console.warn('[market] onAfterRefresh error:', err);
          });
        }
      } finally {
        refreshQuotesInFlight = null;
      }
    })();
    return refreshQuotesInFlight;
  }

  async function getAllQuotes(_currency?: CurrencyCode): Promise<{
    quotes: Quote[];
    fx: FxRate;
    marketStatus: MarketStatusInfo;
  }> {
    const fx = await getFxRate();
    const marketStatus = getMarketStatus();

    let quotes = await deps.cache.get<Quote[]>(QUOTES_CACHE_KEY);
    if (!quotes || quotes.length === 0) {
      quotes = await deps.storage.getAllQuotes();
    }

    if (quotes.length < ALL_SYMBOLS.length) {
      await refreshLiveQuotes();
      quotes = await deps.storage.getAllQuotes();
    }

    const sparklines = await getSparklineMap();
    const synced = quotes.map((q) =>
      syncQuoteFx(q, fx.rate, sparklines[q.symbol]),
    );
    return {
      quotes: synced,
      fx,
      marketStatus,
    };
  }

  async function getQuote(symbol: string): Promise<Quote | null> {
    const profile = getTickerProfile(symbol);
    if (!profile) return null;

    const fx = await getFxRate();
    let quote = await deps.storage.getQuote(profile.symbol);
    if (!quote) {
      await refreshLiveQuotes();
      quote = await deps.storage.getQuote(profile.symbol);
    }
    if (!quote) {
      const raw = generateFallbackQuote(profile);
      quote = rawToQuote(raw, profile, fx.rate);
    }
    const sparklines = await getSparklineMap();
    return syncQuoteFx(quote, fx.rate, sparklines[profile.symbol]);
  }

  async function getTickerDetail(symbol: string): Promise<{
    profile: CompanyProfile;
    quote: Quote;
    fx: FxRate;
    marketStatus: MarketStatusInfo;
  } | null> {
    const profile = getTickerProfile(symbol);
    if (!profile) return null;

    const fx = await getFxRate();
    const quote = (await getQuote(profile.symbol))!;
    const marketStatus = getMarketStatus();

    return {
      profile,
      quote,
      fx,
      marketStatus,
    };
  }

  async function getHistory(
    symbol: string,
    range: ChartRange,
  ): Promise<HistoryResponse> {
    const profile = getTickerProfile(symbol);
    if (!profile) {
      throw new HttpError(404, `Unknown ticker symbol: ${symbol}`);
    }

    const fx = await getFxRate();

    if (range === '1D' || range === '5D') {
      const cacheKey = `market:history:${profile.symbol}:${range}`;
      const cached = await deps.cache.get<HistoryResponse>(cacheKey);
      if (cached) {
        return { ...cached, fxRate: fx.rate };
      }

      const intraday = await marketAdapter.fetchIntradayHistory(profile, range);
      const closes = intraday.map((b) => b.close);
      const sma50 = calcSma(closes, 50);
      const sma200 = calcSma(closes, 200);
      const bars: OhlcvBar[] = intraday.map((b, idx) => ({
        ...b,
        sma50: sma50[idx],
        sma200: sma200[idx],
      }));

      const startPrice = bars[0]?.close ?? profile.baselinePrice;
      const endPrice = bars[bars.length - 1]?.close ?? profile.baselinePrice;
      const periodHigh =
        bars.length > 0 ? Math.max(...bars.map((b) => b.high)) : endPrice;
      const periodLow =
        bars.length > 0 ? Math.min(...bars.map((b) => b.low)) : endPrice;

      const response: HistoryResponse = {
        symbol: profile.symbol,
        range,
        interval: range === '1D' ? '5m' : '15m',
        currency: 'USD',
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
        updatedAt: new Date().toISOString(),
        isStale: false,
      };
      await deps.cache.set(cacheKey, response, 60);
      return response;
    }

    let allDaily = await deps.storage.getOhlcvBars(profile.symbol);
    if (allDaily.length < 1250) {
      await runMarketBackfill({
        storage: deps.storage,
        marketAdapter,
        years: 5,
        symbols: [profile.symbol],
      });
      allDaily = await deps.storage.getOhlcvBars(profile.symbol);
    }

    const allCloses = allDaily.map((b) => b.close);
    const sma50 = calcSma(allCloses, 50);
    const sma200 = calcSma(allCloses, 200);
    const enrichedDaily: OhlcvBar[] = allDaily.map((b, idx) => ({
      ...b,
      sma50: sma50[idx],
      sma200: sma200[idx],
    }));

    const sliced = sliceBarsForRange(enrichedDaily, range);
    const slicedCloses = sliced.map((b) => b.close);
    const startPrice = sliced[0]?.close ?? profile.baselinePrice;
    const endPrice = sliced[sliced.length - 1]?.close ?? profile.baselinePrice;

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

    return {
      symbol: profile.symbol,
      range,
      interval: '1d',
      currency: 'USD',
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
      updatedAt: new Date().toISOString(),
      isStale: false,
    };
  }

  async function compareTickers(
    symbols: string[],
    range: ChartRange,
  ): Promise<CompareResponse> {
    const cleanSymbols: string[] = [];
    const seen = new Set<string>();
    for (const raw of symbols) {
      const upper = raw.trim().toUpperCase();
      if (!upper || seen.has(upper)) continue;
      const profile = getTickerProfile(upper);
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
        const profile = getTickerProfile(sym)!;
        const history = await getHistory(sym, range);
        return {
          symbol: profile.symbol,
          name: profile.name,
          isBenchmark: Boolean(profile.isBenchmark),
          bars: history.bars,
        };
      }),
    );

    const series = normalizeCompareSeries(histories);
    return {
      range,
      symbols: cleanSymbols,
      series,
      updatedAt: new Date().toISOString(),
    };
  }

  async function getMarketOverview(): Promise<MarketOverview> {
    const { quotes, fx, marketStatus } = await getAllQuotes();
    const quoteBySymbol = new Map(
      quotes.map((q) => [q.symbol.toUpperCase(), q]),
    );

    const benchmark =
      quoteBySymbol.get(BENCHMARK_TICKER.symbol) ??
      rawToQuote(
        generateFallbackQuote(BENCHMARK_TICKER),
        BENCHMARK_TICKER,
        fx.rate,
      );

    const equityQuotes = quotes.filter(
      (q) => q.symbol !== BENCHMARK_TICKER.symbol,
    );
    const sortedDesc = [...equityQuotes].sort(
      (a, b) => b.changePct - a.changePct,
    );
    const gainers = sortedDesc.slice(0, 8);
    const losers = [...sortedDesc].reverse().slice(0, 8);

    // Group equities into sector heatmap
    const sectorMap = new Map<
      string,
      {
        sector: string;
        totalMarketCapBillions: number;
        weightedPctSum: number;
        stocks: HeatmapSector['stocks'];
      }
    >();

    for (const profile of TICKERS) {
      const q = quoteBySymbol.get(profile.symbol);
      if (!q) continue;
      let group = sectorMap.get(profile.sector);
      if (!group) {
        group = {
          sector: profile.sector,
          totalMarketCapBillions: 0,
          weightedPctSum: 0,
          stocks: [],
        };
        sectorMap.set(profile.sector, group);
      }
      group.totalMarketCapBillions += profile.marketCapBillions;
      group.weightedPctSum += q.changePct * profile.marketCapBillions;
      group.stocks.push({
        symbol: profile.symbol,
        name: profile.name,
        sector: profile.sector,
        priceUsd: q.priceUsd,
        priceCad: q.priceCad,
        changePct: q.changePct,
        marketCapBillions: profile.marketCapBillions,
      });
    }

    const sectors: HeatmapSector[] = Array.from(sectorMap.values())
      .map((g) => ({
        sector: g.sector,
        totalMarketCapBillions: Math.round(g.totalMarketCapBillions * 10) / 10,
        avgChangePct:
          g.totalMarketCapBillions > 0
            ? Math.round((g.weightedPctSum / g.totalMarketCapBillions) * 100) /
              100
            : 0,
        stocks: g.stocks.sort(
          (a, b) => b.marketCapBillions - a.marketCapBillions,
        ),
      }))
      .sort((a, b) => b.totalMarketCapBillions - a.totalMarketCapBillions);

    // Aggregate recent news mentions & sentiment snapshots
    const { articles } = await deps.storage.getNewsArticles({ limit: 250 });
    const mentionAcc = new Map<
      string,
      { count: number; scoreSum: number }
    >();
    for (const article of articles) {
      for (const sym of article.tickers) {
        const upper = sym.toUpperCase();
        if (!getTickerProfile(upper) || upper === BENCHMARK_TICKER.symbol) {
          continue;
        }
        const entry = mentionAcc.get(upper) ?? { count: 0, scoreSum: 0 };
        entry.count += 1;
        entry.scoreSum += article.sentimentScore;
        mentionAcc.set(upper, entry);
      }
    }

    let mostMentioned = Array.from(mentionAcc.entries())
      .map(([symbol, agg]) => {
        const prof = getTickerProfile(symbol)!;
        const q = quoteBySymbol.get(symbol);
        return {
          symbol,
          name: prof.name,
          articleCount: agg.count,
          sentimentScore:
            Math.round((agg.scoreSum / Math.max(1, agg.count)) * 100) / 100,
          changePct: q?.changePct ?? 0,
        };
      })
      .sort((a, b) => b.articleCount - a.articleCount)
      .slice(0, 8);

    if (mostMentioned.length === 0) {
      mostMentioned = [...equityQuotes]
        .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
        .slice(0, 6)
        .map((q) => ({
          symbol: q.symbol,
          name: q.name ?? q.symbol,
          articleCount: 0,
          sentimentScore: 0,
          changePct: q.changePct,
        }));
    }

    const sentimentMovers: SentimentMover[] = [];
    for (const candidate of mostMentioned.slice(0, 8)) {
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
        sentimentDelta:
          Math.round((latestScore - prevScore) * 100) / 100,
        mentionCount: snap?.mentionCount24h ?? candidate.articleCount,
        priceChangePct: candidate.changePct,
      });
    }
    sentimentMovers.sort(
      (a, b) => Math.abs(b.sentimentDelta) - Math.abs(a.sentimentDelta),
    );

    return {
      benchmark,
      marketStatus,
      fx,
      gainers,
      losers,
      mostMentioned,
      sentimentMovers: sentimentMovers.slice(0, 6),
      sectors,
      updatedAt: new Date().toISOString(),
    };
  }

  async function getEarningsCalendar(): Promise<EarningsCalendarItem[]> {
    const { quotes } = await getAllQuotes();
    const quoteBySymbol = new Map(
      quotes.map((q) => [q.symbol.toUpperCase(), q]),
    );

    const items: EarningsCalendarItem[] = TICKERS.filter(
      (t) => Boolean(t.nextEarningsDate),
    ).map((profile, idx) => {
      const q = quoteBySymbol.get(profile.symbol);
      const price = q?.priceUsd ?? profile.baselinePrice;
      const quarterlyEps =
        profile.peRatio && profile.peRatio > 0
          ? Math.round((price / profile.peRatio / 4) * 100) / 100
          : null;
      const revEstB =
        Math.round((profile.marketCapBillions * 0.045) * 100) / 100;

      return {
        symbol: profile.symbol,
        name: profile.name,
        sector: profile.sector,
        reportDate: profile.nextEarningsDate!,
        fiscalQuarter: deriveFiscalQuarter(profile.nextEarningsDate!),
        timing: idx % 3 === 0 ? 'BMO' : 'AMC',
        epsEstimate: quarterlyEps,
        revenueEstimateBillions: revEstB,
        priceUsd: price,
        changePct: q?.changePct ?? 0,
      };
    });

    items.sort((a, b) => a.reportDate.localeCompare(b.reportDate));
    return items;
  }

  async function backfillHistory(options?: {
    years?: number;
    symbols?: string[];
  }): Promise<{ processed: number; barsInserted: number }> {
    const res = await runMarketBackfill({
      storage: deps.storage,
      marketAdapter,
      years: options?.years ?? 5,
      symbols: options?.symbols,
    });
    await deps.cache.del(SPARKLINES_CACHE_KEY);
    return res;
  }

  return {
    getAllQuotes,
    getQuote,
    getTickerDetail,
    getHistory,
    compareTickers,
    getFxRate,
    getMarketStatus: () => getMarketStatus(),
    getMarketOverview,
    getEarningsCalendar,
    refreshLiveQuotes,
    refreshFxRate,
    backfillHistory,
  };
}
