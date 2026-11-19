import type { CompanyProfile, OhlcvBar } from '@meridian/shared';
import { fetchWithRetry, type FetchLike, type RawQuote } from './types.js';

const YAHOO_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
    error?: { description?: string } | null;
  };
}

export function toYahooSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (upper === '^GSPC') return '^GSPC';
  return upper.replace(/\./g, '-');
}

export class YahooMarketAdapter {
  readonly name = 'yahoo';
  private readonly fetchFn?: FetchLike;

  constructor(options?: { fetchFn?: FetchLike }) {
    this.fetchFn = options?.fetchFn;
  }

  private async queryChart(
    symbol: string,
    params: Record<string, string>,
  ): Promise<NonNullable<NonNullable<YahooChartResponse['chart']>['result']>[0]> {
    const yahooSym = toYahooSymbol(symbol);
    const qs = new URLSearchParams(params);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?${qs.toString()}`;
    const res = await fetchWithRetry(
      url,
      {
        headers: {
          'User-Agent': YAHOO_USER_AGENT,
          Accept: 'application/json',
        },
      },
      { fetchFn: this.fetchFn, timeoutMs: 3500, retries: 1, backoffMs: 250 },
    );
    const data = (await res.json()) as YahooChartResponse;
    const result = data.chart?.result?.[0];
    if (!result) {
      throw new Error(
        data.chart?.error?.description ?? `Yahoo chart empty for ${symbol}`,
      );
    }
    return result;
  }

  async fetchQuote(profile: CompanyProfile): Promise<RawQuote> {
    const result = await this.queryChart(profile.symbol, {
      range: '5d',
      interval: '1d',
      includePrePost: 'false',
    });

    const meta = result.meta ?? {};
    const quoteSeries = result.indicators?.quote?.[0];
    const closes = (quoteSeries?.close ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n),
    );
    const opens = (quoteSeries?.open ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n),
    );
    const highs = (quoteSeries?.high ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n),
    );
    const lows = (quoteSeries?.low ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n),
    );
    const vols = (quoteSeries?.volume ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n),
    );

    const priceUsd =
      typeof meta.regularMarketPrice === 'number' &&
      Number.isFinite(meta.regularMarketPrice)
        ? meta.regularMarketPrice
        : closes[closes.length - 1];

    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      throw new Error(`Invalid Yahoo price for ${profile.symbol}`);
    }

    const previousCloseUsd =
      (typeof meta.previousClose === 'number' && meta.previousClose > 0
        ? meta.previousClose
        : undefined) ??
      (closes.length >= 2 ? closes[closes.length - 2] : undefined) ??
      (typeof meta.chartPreviousClose === 'number' &&
      meta.chartPreviousClose > 0
        ? meta.chartPreviousClose
        : priceUsd);

    const changeUsd = Math.round((priceUsd - previousCloseUsd) * 1000) / 1000;
    const changePct =
      previousCloseUsd > 0
        ? Math.round((changeUsd / previousCloseUsd) * 10_000) / 100
        : 0;

    const openUsd = opens[opens.length - 1] ?? priceUsd;
    const highUsd =
      meta.regularMarketDayHigh ?? highs[highs.length - 1] ?? Math.max(openUsd, priceUsd);
    const lowUsd =
      meta.regularMarketDayLow ?? lows[lows.length - 1] ?? Math.min(openUsd, priceUsd);
    const volume = meta.regularMarketVolume ?? vols[vols.length - 1] ?? 0;

    return {
      symbol: profile.symbol,
      priceUsd,
      changeUsd,
      changePct,
      previousCloseUsd,
      openUsd,
      highUsd,
      lowUsd,
      volume,
      updatedAt: meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toISOString()
        : new Date().toISOString(),
      isStale: false,
      isDelayed: false,
      source: 'yahoo',
    };
  }

  async fetchDailyHistory(
    profile: CompanyProfile,
    years = 5,
  ): Promise<OhlcvBar[]> {
    const nowSec = Math.floor(Date.now() / 1000);
    // Add 90 calendar days buffer so 5Y always yields >= 1300 trading bars
    const period1 = Math.floor(
      nowSec - (years * 365.25 + 90) * 86_400,
    );
    const result = await this.queryChart(profile.symbol, {
      period1: String(period1),
      period2: String(nowSec),
      interval: '1d',
      includeAdjustedClose: 'true',
    });

    const timestamps = result.timestamp ?? [];
    const q = result.indicators?.quote?.[0];
    if (!q || timestamps.length === 0) {
      throw new Error(`No Yahoo daily bars for ${profile.symbol}`);
    }

    const bars: OhlcvBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      const v = q.volume?.[i] ?? 0;
      if (
        typeof ts !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(c) ||
        c <= 0
      ) {
        continue;
      }
      const ms = ts * 1000;
      bars.push({
        date: new Date(ms).toISOString().slice(0, 10),
        timestamp: ms,
        open: Math.round(o * 1000) / 1000,
        high: Math.round(h * 1000) / 1000,
        low: Math.round(l * 1000) / 1000,
        close: Math.round(c * 1000) / 1000,
        volume: Math.max(0, Math.round(v ?? 0)),
      });
    }

    if (bars.length === 0) {
      throw new Error(`Yahoo returned 0 valid bars for ${profile.symbol}`);
    }
    return bars;
  }

  async fetchIntradayHistory(
    profile: CompanyProfile,
    range: '1D' | '5D',
  ): Promise<OhlcvBar[]> {
    const result = await this.queryChart(profile.symbol, {
      range: range === '1D' ? '1d' : '5d',
      interval: range === '1D' ? '5m' : '15m',
      includePrePost: 'false',
    });
    const timestamps = result.timestamp ?? [];
    const q = result.indicators?.quote?.[0];
    if (!q || timestamps.length === 0) {
      throw new Error(`No Yahoo intraday bars for ${profile.symbol}`);
    }

    const bars: OhlcvBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      const v = q.volume?.[i] ?? 0;
      if (
        typeof ts !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(c) ||
        c <= 0
      ) {
        continue;
      }
      const ms = ts * 1000;
      bars.push({
        date: new Date(ms).toISOString(),
        timestamp: ms,
        open: Math.round(o * 1000) / 1000,
        high: Math.round(h * 1000) / 1000,
        low: Math.round(l * 1000) / 1000,
        close: Math.round(c * 1000) / 1000,
        volume: Math.max(0, Math.round(v ?? 0)),
      });
    }
    if (bars.length === 0) {
      throw new Error(`Yahoo intraday returned 0 bars for ${profile.symbol}`);
    }
    return bars;
  }
}
