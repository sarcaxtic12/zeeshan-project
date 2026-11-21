import type { CompanyProfile, OhlcvBar } from '@meridian/shared';
import { fetchWithRetry, type FetchLike, type RawQuote } from './types.js';

interface FinnhubQuotePayload {
  c?: number; // current
  d?: number; // change
  dp?: number; // percent change
  h?: number; // high
  l?: number; // low
  o?: number; // open
  pc?: number; // previous close
  t?: number; // unix timestamp
}

interface FinnhubCandlePayload {
  s?: string;
  c?: number[];
  h?: number[];
  l?: number[];
  o?: number[];
  t?: number[];
  v?: number[];
}

export class FinnhubMarketAdapter {
  readonly name = 'finnhub';
  private readonly apiKey: string;
  private readonly fetchFn?: FetchLike;

  constructor(apiKey: string, options?: { fetchFn?: FetchLike }) {
    this.apiKey = apiKey;
    this.fetchFn = options?.fetchFn;
  }

  async fetchQuote(profile: CompanyProfile): Promise<RawQuote> {
    if (
      profile.isBenchmark ||
      profile.symbol.startsWith('^') ||
      profile.symbol.endsWith('.TO')
    ) {
      throw new Error(
        `Finnhub free US stock quote skipped for ${profile.symbol}`,
      );
    }

    const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(profile.symbol)}&token=${encodeURIComponent(this.apiKey)}`;
    const res = await fetchWithRetry(
      url,
      { headers: { Accept: 'application/json' } },
      { fetchFn: this.fetchFn, timeoutMs: 3500, retries: 1, backoffMs: 250 },
    );
    const data = (await res.json()) as FinnhubQuotePayload;

    if (typeof data.c !== 'number' || !Number.isFinite(data.c) || data.c <= 0) {
      throw new Error(`Finnhub quote invalid for ${profile.symbol}`);
    }

    const previousCloseUsd =
      typeof data.pc === 'number' && data.pc > 0 ? data.pc : data.c;
    const changeUsd =
      typeof data.d === 'number' && Number.isFinite(data.d)
        ? data.d
        : Math.round((data.c - previousCloseUsd) * 1000) / 1000;
    const changePct =
      typeof data.dp === 'number' && Number.isFinite(data.dp)
        ? Math.round(data.dp * 100) / 100
        : previousCloseUsd > 0
          ? Math.round((changeUsd / previousCloseUsd) * 10_000) / 100
          : 0;

    return {
      symbol: profile.symbol,
      name: profile.name,
      priceUsd: data.c,
      changeUsd,
      changePct,
      previousCloseUsd,
      openUsd: typeof data.o === 'number' && data.o > 0 ? data.o : data.c,
      highUsd: typeof data.h === 'number' && data.h > 0 ? data.h : data.c,
      lowUsd: typeof data.l === 'number' && data.l > 0 ? data.l : data.c,
      volume: 0,
      currency: 'USD',
      nativePrice: data.c,
      updatedAt:
        typeof data.t === 'number' && data.t > 0
          ? new Date(data.t * 1000).toISOString()
          : new Date().toISOString(),
      isStale: false,
      isDelayed: false,
      source: 'finnhub',
    };
  }

  async fetchDailyHistory(
    profile: CompanyProfile,
    years = 5,
  ): Promise<OhlcvBar[]> {
    if (
      profile.isBenchmark ||
      profile.symbol.startsWith('^') ||
      profile.symbol.endsWith('.TO')
    ) {
      throw new Error(`Finnhub candle skipped for ${profile.symbol}`);
    }

    const toSec = Math.floor(Date.now() / 1000);
    const fromSec = Math.floor(toSec - (years * 365.25 + 60) * 86_400);
    const url = `https://finnhub.io/api/v1/stock/candle?symbol=${encodeURIComponent(profile.symbol)}&resolution=D&from=${fromSec}&to=${toSec}&token=${encodeURIComponent(this.apiKey)}`;
    const res = await fetchWithRetry(
      url,
      { headers: { Accept: 'application/json' } },
      { fetchFn: this.fetchFn, timeoutMs: 4500, retries: 1, backoffMs: 250 },
    );
    const data = (await res.json()) as FinnhubCandlePayload;
    if (data.s !== 'ok' || !data.t || !data.c || data.t.length === 0) {
      throw new Error(`Finnhub candles unavailable for ${profile.symbol}`);
    }

    const bars: OhlcvBar[] = [];
    for (let i = 0; i < data.t.length; i++) {
      const ms = data.t[i] * 1000;
      const close = data.c[i];
      if (!Number.isFinite(close) || close <= 0) continue;
      bars.push({
        date: new Date(ms).toISOString().slice(0, 10),
        timestamp: ms,
        open: data.o?.[i] ?? close,
        high: data.h?.[i] ?? close,
        low: data.l?.[i] ?? close,
        close,
        volume: Math.max(0, Math.round(data.v?.[i] ?? 0)),
        dataSource: 'finnhub',
      });
    }
    return bars;
  }
}
