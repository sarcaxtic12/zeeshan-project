import {
  normalizeTickerSymbol,
  type MarketSessionState,
  type TimingState,
} from '@meridian/shared';

const CACHE_TTL_MS = 60_000;
const YAHOO_USER_AGENT = 'Mozilla/5.0';
const MIN_SIGMA_PCT = 0.05;

const ET_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export interface IntradayReactionMetrics {
  symbol: string;
  priceNative: number | null;
  priceCurrency: 'USD' | 'CAD' | null;
  deltaSinceWirePct: number | null;
  intradayZScore: number | null;
  relativeVolume: number | null;
  quoteLagSec: number | null;
}

export interface FetchIntradayReactionOptions {
  fetchImpl?: typeof fetch;
  nowMs?: number;
  bypassCache?: boolean;
}

export interface TimingClassifierInput {
  isHalted: boolean;
  marketSession: MarketSessionState;
  verificationScore: number;
  hopCount: 0 | 1 | 2;
  dtMinutes: number;
  dtMarketMinutes?: number;
  intradayZScore: number | null;
  relativeVolume: number | null;
  quoteLagSec: number | null;
  isMidOrSmallCapEarnings?: boolean;
}

export interface TimingClassifierOutput {
  timingState: TimingState;
  quoteDelayWarning: boolean;
  peadWatch: boolean;
}

interface ParsedChartBar {
  timestampSec: number;
  close: number;
  volume: number;
}

interface CachedChartPayload {
  fetchedAtMs: number;
  currency: 'USD' | 'CAD' | null;
  regularMarketPrice: number | null;
  regularMarketTimeSec: number | null;
  chartPreviousClose: number | null;
  bars: ParsedChartBar[];
}

const chartCache = new Map<string, CachedChartPayload>();

export function clearIntradayReactionCache(): void {
  chartCache.clear();
}

export function getMarketSession(
  symbol: string,
  now: Date = new Date(),
): MarketSessionState {
  const cleanSymbol = normalizeTickerSymbol(symbol);
  const isTsx = cleanSymbol.endsWith('.TO') || cleanSymbol.endsWith('.V');

  const parts = ET_FORMATTER.formatToParts(now);
  let weekday = '';
  let rawHour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === 'weekday') {
      weekday = part.value;
    } else if (part.type === 'hour') {
      rawHour = Number.parseInt(part.value, 10);
    } else if (part.type === 'minute') {
      minute = Number.parseInt(part.value, 10);
    }
  }

  // ICU en-US with hour12:false can emit "24" for midnight
  const hour = rawHour === 24 ? 0 : rawHour;
  const minutesOfDay = hour * 60 + minute;

  const isWeekday =
    weekday === 'Mon' ||
    weekday === 'Tue' ||
    weekday === 'Wed' ||
    weekday === 'Thu' ||
    weekday === 'Fri';

  const RTH_START = 9 * 60 + 30; // 09:30 ET
  const RTH_END = 16 * 60; // 16:00 ET

  if (isTsx) {
    if (isWeekday && minutesOfDay >= RTH_START && minutesOfDay < RTH_END) {
      return 'RTH';
    }
    return 'CLOSED';
  }

  // US 23/5 sessions
  const PRE_START = 4 * 60; // 04:00 ET
  const AH_END = 20 * 60; // 20:00 ET
  const OVERNIGHT_START = 21 * 60; // 21:00 ET

  if (weekday === 'Sat') {
    return 'CLOSED';
  }

  if (weekday === 'Sun') {
    return minutesOfDay >= OVERNIGHT_START ? 'OVERNIGHT_23_5' : 'CLOSED';
  }

  // Mon–Fri
  if (minutesOfDay < PRE_START) {
    return 'OVERNIGHT_23_5';
  }
  if (minutesOfDay < RTH_START) {
    return 'PRE_MARKET';
  }
  if (minutesOfDay < RTH_END) {
    return 'RTH';
  }
  if (minutesOfDay < AH_END) {
    return 'AFTER_HOURS';
  }
  if (minutesOfDay < OVERNIGHT_START) {
    return 'CLOSED';
  }
  // 21:00–24:00 ET
  return weekday === 'Fri' ? 'CLOSED' : 'OVERNIGHT_23_5';
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
        regularMarketPrice?: number;
        regularMarketTime?: number;
        chartPreviousClose?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function parseYahooCurrency(
  rawCurrency: string | undefined,
  symbol: string,
): 'USD' | 'CAD' | null {
  if (rawCurrency === 'USD' || rawCurrency === 'CAD') {
    return rawCurrency;
  }
  const upper = rawCurrency?.toUpperCase();
  if (upper === 'USD' || upper === 'CAD') {
    return upper;
  }
  if (symbol.endsWith('.TO') || symbol.endsWith('.V')) {
    return 'CAD';
  }
  return 'USD';
}

function parseYahooChartPayload(
  data: YahooChartResponse,
  symbol: string,
  nowMs: number,
): CachedChartPayload | null {
  const result = data.chart?.result?.[0];
  if (!result) return null;

  const meta = result.meta ?? {};
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result.indicators?.quote?.[0];
  const closes = Array.isArray(quote?.close) ? quote.close : [];
  const volumes = Array.isArray(quote?.volume) ? quote.volume : [];

  const bars: ParsedChartBar[] = [];
  const len = Math.min(timestamps.length, closes.length);
  for (let i = 0; i < len; i += 1) {
    const ts = timestamps[i];
    const close = closes[i];
    if (
      typeof ts === 'number' &&
      Number.isFinite(ts) &&
      typeof close === 'number' &&
      Number.isFinite(close) &&
      close > 0
    ) {
      const vol = volumes[i];
      bars.push({
        timestampSec: ts,
        close,
        volume:
          typeof vol === 'number' && Number.isFinite(vol) && vol >= 0 ? vol : 0,
      });
    }
  }

  return {
    fetchedAtMs: nowMs,
    currency: parseYahooCurrency(meta.currency, symbol),
    regularMarketPrice:
      typeof meta.regularMarketPrice === 'number' &&
      Number.isFinite(meta.regularMarketPrice)
        ? meta.regularMarketPrice
        : null,
    regularMarketTimeSec:
      typeof meta.regularMarketTime === 'number' &&
      Number.isFinite(meta.regularMarketTime)
        ? Math.floor(meta.regularMarketTime)
        : null,
    chartPreviousClose:
      typeof meta.chartPreviousClose === 'number' &&
      Number.isFinite(meta.chartPreviousClose) &&
      meta.chartPreviousClose > 0
        ? meta.chartPreviousClose
        : null,
    bars,
  };
}

function computeReactionMetrics(
  symbol: string,
  payload: CachedChartPayload,
  wireAnchorMs: number,
  nowMs: number,
): IntradayReactionMetrics {
  const { bars } = payload;
  const latestBar = bars.length > 0 ? bars[bars.length - 1]! : null;
  const priceNative = payload.regularMarketPrice ?? latestBar?.close ?? null;
  const quoteLagSec =
    payload.regularMarketTimeSec !== null
      ? Math.max(0, Math.floor(nowMs / 1000) - payload.regularMarketTimeSec)
      : null;

  if (priceNative === null || bars.length === 0) {
    return {
      symbol,
      priceNative,
      priceCurrency: payload.currency,
      deltaSinceWirePct: null,
      intradayZScore: null,
      relativeVolume: null,
      quoteLagSec,
    };
  }

  const anchorSec = Math.floor(wireAnchorMs / 1000);
  // Find the last bar at or before wireAnchorMs as the pre-news baseline
  let anchorIdx = -1;
  for (let i = 0; i < bars.length; i += 1) {
    if (bars[i]!.timestampSec <= anchorSec) {
      anchorIdx = i;
    } else {
      break;
    }
  }

  const anchorPrice =
    anchorIdx >= 0
      ? bars[anchorIdx]!.close
      : (payload.chartPreviousClose ?? bars[0]!.close);

  const deltaSinceWirePct =
    anchorPrice > 0
      ? Number((((priceNative - anchorPrice) / anchorPrice) * 100).toFixed(4))
      : null;

  // Compute 5m bar percentage returns for intraday volatility estimate
  const returnsPct: number[] = [];
  for (let i = 1; i < bars.length; i += 1) {
    const prev = bars[i - 1]!.close;
    const curr = bars[i]!.close;
    if (prev > 0) {
      returnsPct.push(((curr - prev) / prev) * 100);
    }
  }

  let intradayZScore: number | null = null;
  if (deltaSinceWirePct !== null && returnsPct.length >= 2) {
    const mean =
      returnsPct.reduce((acc, r) => acc + r, 0) / returnsPct.length;
    let varianceSum = 0;
    for (const r of returnsPct) {
      const diff = r - mean;
      varianceSum += diff * diff;
    }
    const sigma5m = Math.max(
      MIN_SIGMA_PCT,
      Math.sqrt(varianceSum / (returnsPct.length - 1)),
    );
    const barsSinceWire = Math.max(
      1,
      anchorIdx >= 0 ? bars.length - 1 - anchorIdx : bars.length,
    );
    const scaledSigma = sigma5m * Math.sqrt(barsSinceWire);
    intradayZScore = Number((deltaSinceWirePct / scaledSigma).toFixed(3));
  }

  // Relative volume: recent post-wire average volume vs prior baseline average volume
  let relativeVolume: number | null = null;
  const postStartIdx =
    anchorIdx >= 0 && anchorIdx < bars.length - 1
      ? anchorIdx + 1
      : Math.max(0, bars.length - 3);
  const recentBars = bars.slice(postStartIdx);
  const baselineBars = bars.slice(0, postStartIdx);

  const recentNonZero = recentBars.filter((b) => b.volume > 0);
  const baselineNonZero = baselineBars.filter((b) => b.volume > 0);
  if (recentNonZero.length > 0 && baselineNonZero.length > 0) {
    const recentAvg =
      recentNonZero.reduce((sum, b) => sum + b.volume, 0) /
      recentNonZero.length;
    const baselineAvg =
      baselineNonZero.reduce((sum, b) => sum + b.volume, 0) /
      baselineNonZero.length;
    if (baselineAvg > 0) {
      relativeVolume = Number((recentAvg / baselineAvg).toFixed(3));
    }
  }

  return {
    symbol,
    priceNative,
    priceCurrency: payload.currency,
    deltaSinceWirePct,
    intradayZScore,
    relativeVolume,
    quoteLagSec,
  };
}

export async function fetchIntradayReaction(
  symbol: string,
  wireAnchorMs: number,
  verificationScore: number,
  options?: FetchIntradayReactionOptions,
): Promise<IntradayReactionMetrics | null> {
  if (verificationScore < 4.0) {
    return null;
  }

  const normalizedSymbol = normalizeTickerSymbol(symbol);
  if (!normalizedSymbol) {
    return null;
  }

  const nowMs = options?.nowMs ?? Date.now();
  const cached = !options?.bypassCache ? chartCache.get(normalizedSymbol) : undefined;
  if (cached && nowMs - cached.fetchedAtMs < CACHE_TTL_MS) {
    return computeReactionMetrics(normalizedSymbol, cached, wireAnchorMs, nowMs);
  }

  const fetcher = options?.fetchImpl ?? fetch;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(normalizedSymbol)}?interval=5m&range=5d&includePrePost=true`;

  try {
    const response = await fetcher(url, {
      headers: {
        'User-Agent': YAHOO_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return null;
    }

    const json = (await response.json()) as YahooChartResponse;
    const parsed = parseYahooChartPayload(json, normalizedSymbol, nowMs);
    if (!parsed) {
      return null;
    }

    chartCache.set(normalizedSymbol, parsed);
    return computeReactionMetrics(normalizedSymbol, parsed, wireAnchorMs, nowMs);
  } catch {
    return null;
  }
}

export function classifyTimingState(
  input: TimingClassifierInput,
): TimingClassifierOutput {
  const {
    isHalted,
    marketSession,
    verificationScore,
    hopCount,
    dtMinutes,
    dtMarketMinutes,
    intradayZScore,
    relativeVolume,
    quoteLagSec,
    isMidOrSmallCapEarnings,
  } = input;

  const absZ =
    intradayZScore !== null && Number.isFinite(intradayZScore)
      ? Math.abs(intradayZScore)
      : 0;
  const rvol =
    relativeVolume !== null && Number.isFinite(relativeVolume)
      ? relativeVolume
      : 1.0;
  const isExtended =
    marketSession === 'PRE_MARKET' ||
    marketSession === 'AFTER_HOURS' ||
    marketSession === 'OVERNIGHT_23_5';
  const dtMarket = dtMarketMinutes ?? dtMinutes;
  const quoteDelayWarning =
    marketSession === 'RTH' && quoteLagSec !== null && quoteLagSec > 180;
  const horizonMin = hopCount === 2 ? 45 : 15;

  // Priority 1: Active regulatory/exchange trading halt
  if (isHalted) {
    return {
      timingState: 'HALTED_PENDING_NEWS',
      quoteDelayWarning,
      peadWatch: false,
    };
  }

  // Priority 2: Market closed
  if (marketSession === 'CLOSED') {
    return {
      timingState: 'MARKET_CLOSED_PENDING_OPEN',
      quoteDelayWarning: false,
      peadWatch: false,
    };
  }

  // Priority 3: Unverified rumor overreaction
  if (verificationScore < 3.5 && absZ >= 2.0 && (rvol >= 2.0 || isExtended)) {
    return {
      timingState: 'UNVERIFIED_RUMOR_OVERREACTION',
      quoteDelayWarning,
      peadWatch: false,
    };
  }

  // Priority 4: Extended hours early unpriced
  if (isExtended && absZ < 1.5 && dtMinutes < 30) {
    return {
      timingState: 'EARLY_UNPRICED',
      quoteDelayWarning: false,
      peadWatch: false,
    };
  }

  // Priority 5: Extended hours actively reacting
  if (isExtended && absZ >= 1.5) {
    return {
      timingState: 'ACTIVELY_REACTING',
      quoteDelayWarning: false,
      peadWatch: false,
    };
  }

  // Priority 6: RTH early unpriced (strictly blocked when quoteDelayWarning is true)
  if (
    marketSession === 'RTH' &&
    !quoteDelayWarning &&
    dtMarket <= 5 &&
    absZ < 1.2 &&
    rvol < 1.8
  ) {
    return {
      timingState: 'EARLY_UNPRICED',
      quoteDelayWarning: false,
      peadWatch: false,
    };
  }

  // Priority 7: RTH actively reacting within horizon
  if (
    marketSession === 'RTH' &&
    dtMarket <= horizonMin &&
    (absZ >= 1.2 || rvol >= 2.0)
  ) {
    return {
      timingState: 'ACTIVELY_REACTING',
      quoteDelayWarning,
      peadWatch: false,
    };
  }

  // Priority 8: RTH likely priced in after horizon
  if (marketSession === 'RTH' && dtMarket > horizonMin && absZ >= 1.8) {
    return {
      timingState: 'LIKELY_PRICED_IN',
      quoteDelayWarning,
      peadWatch: hopCount === 2 || Boolean(isMidOrSmallCapEarnings),
    };
  }

  // Priority 9: RTH no material reaction or priced prior
  if (
    marketSession === 'RTH' &&
    dtMarket > horizonMin &&
    absZ < 1.0 &&
    rvol < 1.5
  ) {
    return {
      timingState: 'NO_MATERIAL_REACTION_OR_PRICED_PRIOR',
      quoteDelayWarning,
      peadWatch: false,
    };
  }

  // Fallback for intermediate RTH/extended cases (e.g., quoteDelayWarning with dt <= 5)
  return {
    timingState:
      absZ >= 1.2
        ? 'ACTIVELY_REACTING'
        : 'NO_MATERIAL_REACTION_OR_PRICED_PRIOR',
    quoteDelayWarning,
    peadWatch: false,
  };
}
