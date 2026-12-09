import {
  MACRO_SYMBOLS,
  getTickerProfile,
  isTop12Symbol,
  normalizeTickerSymbol,
  type CompanyProfile,
  type MacroQuote,
  type MacroSymbolDefinition,
  type OhlcvBar,
} from '@meridian/shared';
import {
  fetchWithRetry,
  type CustomSymbolOnboardingPayload,
  type FetchLike,
  type RawQuote,
} from './types.js';

const YAHOO_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        shortName?: string;
        longName?: string;
        currency?: string;
        exchangeName?: string;
        FullExchangeName?: string;
        instrumentType?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
        fiftyTwoWeekHigh?: number;
        fiftyTwoWeekLow?: number;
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

/**
 * Convert an internal symbol to Yahoo Finance v8 symbol format.
 * Preserves `.TO` (TSX), `.V` (TSXV), `.NE` (NEO), `DX-Y.NYB`, `=F`, and `^` indices,
 * while converting U.S. share-class dot notation (`BRK.B` -> `BRK-B`).
 */
export function toYahooSymbol(symbol: string): string {
  const cleaned = symbol.trim().toUpperCase();
  if (
    cleaned.startsWith('^') ||
    cleaned.includes('=') ||
    cleaned === 'DX-Y.NYB'
  ) {
    return cleaned;
  }
  return normalizeTickerSymbol(cleaned);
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
  ): Promise<
    NonNullable<NonNullable<YahooChartResponse['chart']>['result']>[0]
  > {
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
      { fetchFn: this.fetchFn, timeoutMs: 4500, retries: 2, backoffMs: 350 },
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

  async fetchQuote(
    profileOrSymbol: CompanyProfile | { symbol: string; name?: string },
  ): Promise<RawQuote> {
    const symbol = normalizeTickerSymbol(profileOrSymbol.symbol);
    const result = await this.queryChart(symbol, {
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

    const nativePrice =
      typeof meta.regularMarketPrice === 'number' &&
      Number.isFinite(meta.regularMarketPrice)
        ? meta.regularMarketPrice
        : closes[closes.length - 1];

    if (!Number.isFinite(nativePrice) || nativePrice <= 0) {
      throw new Error(`Invalid Yahoo price for ${symbol}`);
    }

    const previousClose =
      (typeof meta.previousClose === 'number' && meta.previousClose > 0
        ? meta.previousClose
        : undefined) ??
      (closes.length >= 2 ? closes[closes.length - 2] : undefined) ??
      (typeof meta.chartPreviousClose === 'number' &&
      meta.chartPreviousClose > 0
        ? meta.chartPreviousClose
        : nativePrice);

    const change = Math.round((nativePrice - previousClose) * 1000) / 1000;
    const changePct =
      previousClose > 0
        ? Math.round((change / previousClose) * 10_000) / 100
        : 0;

    const open = opens[opens.length - 1] ?? nativePrice;
    const high =
      meta.regularMarketDayHigh ??
      highs[highs.length - 1] ??
      Math.max(open, nativePrice);
    const low =
      meta.regularMarketDayLow ??
      lows[lows.length - 1] ??
      Math.min(open, nativePrice);
    const volume = meta.regularMarketVolume ?? vols[vols.length - 1] ?? 0;
    const avgVolume =
      vols.length > 0
        ? Math.round(vols.reduce((acc, v) => acc + v, 0) / vols.length)
        : undefined;

    const currency: 'USD' | 'CAD' =
      (meta.currency ?? '').toUpperCase() === 'CAD' || symbol.endsWith('.TO')
        ? 'CAD'
        : 'USD';

    return {
      symbol,
      name:
        meta.longName ??
        meta.shortName ??
        ('name' in profileOrSymbol ? profileOrSymbol.name : undefined),
      priceUsd: nativePrice,
      changeUsd: change,
      changePct,
      previousCloseUsd: previousClose,
      openUsd: open,
      highUsd: high,
      lowUsd: low,
      volume,
      avgVolume,
      currency,
      nativePrice,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow,
      exchange: meta.exchangeName,
      updatedAt: meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toISOString()
        : new Date().toISOString(),
      isStale: false,
      isDelayed: false,
      source: 'yahoo',
    };
  }

  async fetchMacroQuote(def: MacroSymbolDefinition): Promise<MacroQuote> {
    const result = await this.queryChart(def.symbol, {
      range: '5d',
      interval: '1d',
      includePrePost: 'false',
    });

    const meta = result.meta ?? {};
    const quoteSeries = result.indicators?.quote?.[0];
    const closes = (quoteSeries?.close ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n),
    );

    const price =
      typeof meta.regularMarketPrice === 'number' &&
      Number.isFinite(meta.regularMarketPrice)
        ? meta.regularMarketPrice
        : closes[closes.length - 1];

    if (!Number.isFinite(price) || price <= 0) {
      throw new Error(`Invalid Yahoo macro price for ${def.symbol}`);
    }

    const prevClose =
      (typeof meta.previousClose === 'number' && meta.previousClose > 0
        ? meta.previousClose
        : undefined) ??
      (closes.length >= 2 ? closes[closes.length - 2] : undefined) ??
      (typeof meta.chartPreviousClose === 'number' &&
      meta.chartPreviousClose > 0
        ? meta.chartPreviousClose
        : price);

    const change = Math.round((price - prevClose) * 1000) / 1000;
    const changePct =
      prevClose > 0 ? Math.round((change / prevClose) * 10_000) / 100 : 0;
    const updatedAt = meta.regularMarketTime
      ? new Date(meta.regularMarketTime * 1000).toISOString()
      : new Date().toISOString();

    return {
      symbol: def.symbol,
      label: def.label,
      shortLabel: def.shortLabel,
      category: def.category,
      price: Math.round(price * 100) / 100,
      change: Math.round(change * 100) / 100,
      changePct,
      unit: def.unit,
      provenance: 'live',
      asOf: updatedAt,
      updatedAt,
    };
  }

  async fetchMacroQuotes(
    definitions: readonly MacroSymbolDefinition[] = MACRO_SYMBOLS,
  ): Promise<MacroQuote[]> {
    const out: MacroQuote[] = [];
    for (const def of definitions) {
      try {
        const quote = await this.fetchMacroQuote(def);
        out.push(quote);
      } catch {
        // Omit unavailable macro symbol; caller falls back to last cached DB snapshot
      }
    }
    return out;
  }

  async fetchDailyHistory(
    profile: Pick<CompanyProfile, 'symbol'>,
    years = 5,
  ): Promise<OhlcvBar[]> {
    const nowSec = Math.floor(Date.now() / 1000);
    const period1 = Math.floor(nowSec - (years * 365.25 + 90) * 86_400);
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
        dataSource: 'yahoo',
      });
    }

    if (bars.length === 0) {
      throw new Error(`Yahoo returned 0 valid bars for ${profile.symbol}`);
    }
    return bars;
  }

  async fetchIntradayHistory(
    profile: Pick<CompanyProfile, 'symbol'>,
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
        dataSource: 'yahoo',
      });
    }
    if (bars.length === 0) {
      throw new Error(`Yahoo intraday returned 0 bars for ${profile.symbol}`);
    }
    return bars;
  }

  async lookupCustomSymbol(
    rawSymbol: string,
  ): Promise<CustomSymbolOnboardingPayload> {
    const symbol = normalizeTickerSymbol(rawSymbol);
    const staticProfile = getTickerProfile(symbol);
    const quote = await this.fetchQuote(staticProfile ?? { symbol });
    const bars = await this.fetchDailyHistory({ symbol }, 5);

    const closes = bars.map((b) => b.close);
    const last252 = closes.slice(-252);
    const low52 =
      quote.fiftyTwoWeekLow ??
      (last252.length > 0 ? Math.min(...last252) : quote.priceUsd);
    const high52 =
      quote.fiftyTwoWeekHigh ??
      (last252.length > 0 ? Math.max(...last252) : quote.priceUsd);

    const profile: CompanyProfile = staticProfile
      ? {
          ...staticProfile,
          symbol,
          fiftyTwoWeekLow: low52,
          fiftyTwoWeekHigh: high52,
          isTop12: isTop12Symbol(symbol),
        }
      : {
          symbol,
          name: quote.name ?? symbol,
          sector: symbol.endsWith('.TO')
            ? 'Canadian TSX / ETF'
            : 'Custom Tracked',
          industry: quote.exchange
            ? `${quote.exchange} Listed Security`
            : 'Public Equity / ETF',
          cik: '',
          description: `${quote.name ?? symbol} (${symbol}) tracked live via Yahoo Finance.`,
          aliases: Array.from(
            new Set([symbol, quote.name ?? symbol].filter(Boolean)),
          ),
          baselinePrice: quote.priceUsd,
          marketCapBillions: quote.marketCapBillions ?? null,
          peRatio: null,
          dividendYield: 0,
          fiftyTwoWeekLow: low52,
          fiftyTwoWeekHigh: high52,
          nextEarningsDate: null,
          exchange: quote.exchange,
          currency: quote.currency ?? (symbol.endsWith('.TO') ? 'CAD' : 'USD'),
          isCustom: !isTop12Symbol(symbol),
          isTop12: isTop12Symbol(symbol),
        };

    return {
      profile,
      quote,
      bars,
    };
  }
}
