import type { CompanyProfile, OhlcvBar } from '@meridian/shared';
import { fetchWithRetry, type FetchLike, type RawQuote } from './types.js';

interface PolygonAggsResponse {
  status?: string;
  results?: Array<{
    t?: number;
    o?: number;
    h?: number;
    l?: number;
    c?: number;
    v?: number;
  }>;
}

export class PolygonMarketAdapter {
  readonly name = 'polygon';
  private readonly apiKey: string;
  private readonly fetchFn?: FetchLike;

  constructor(apiKey: string, options?: { fetchFn?: FetchLike }) {
    this.apiKey = apiKey;
    this.fetchFn = options?.fetchFn;
  }

  private toPolygonTicker(profile: CompanyProfile): string {
    if (profile.isBenchmark || profile.symbol === '^GSPC') {
      return 'I:SPX';
    }
    return profile.symbol.toUpperCase();
  }

  async fetchQuote(profile: CompanyProfile): Promise<RawQuote> {
    const ticker = this.toPolygonTicker(profile);
    const url = `https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(ticker)}/prev?adjusted=true&apiKey=${encodeURIComponent(this.apiKey)}`;
    const res = await fetchWithRetry(
      url,
      { headers: { Accept: 'application/json' } },
      { fetchFn: this.fetchFn, timeoutMs: 4000, retries: 1, backoffMs: 250 },
    );
    const data = (await res.json()) as PolygonAggsResponse;
    const bar = data.results?.[0];
    if (!bar || typeof bar.c !== 'number' || bar.c <= 0) {
      throw new Error(`Polygon prev quote unavailable for ${profile.symbol}`);
    }

    const openUsd = bar.o ?? bar.c;
    const changeUsd = Math.round((bar.c - openUsd) * 1000) / 1000;
    const changePct =
      openUsd > 0 ? Math.round((changeUsd / openUsd) * 10_000) / 100 : 0;

    return {
      symbol: profile.symbol,
      priceUsd: bar.c,
      changeUsd,
      changePct,
      previousCloseUsd: openUsd,
      openUsd,
      highUsd: bar.h ?? bar.c,
      lowUsd: bar.l ?? bar.c,
      volume: Math.max(0, Math.round(bar.v ?? 0)),
      updatedAt: bar.t
        ? new Date(bar.t).toISOString()
        : new Date().toISOString(),
      isStale: false,
      isDelayed: false,
      source: 'polygon',
    };
  }

  async fetchDailyHistory(
    profile: CompanyProfile,
    years = 5,
  ): Promise<OhlcvBar[]> {
    const ticker = this.toPolygonTicker(profile);
    const now = new Date();
    const from = new Date(
      now.getTime() - (years * 365.25 + 60) * 86_400_000,
    );
    const fromStr = from.toISOString().slice(0, 10);
    const toStr = now.toISOString().slice(0, 10);

    const url = `https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(ticker)}/range/1/day/${fromStr}/${toStr}?adjusted=true&sort=asc&limit=50000&apiKey=${encodeURIComponent(this.apiKey)}`;
    const res = await fetchWithRetry(
      url,
      { headers: { Accept: 'application/json' } },
      { fetchFn: this.fetchFn, timeoutMs: 5000, retries: 1, backoffMs: 250 },
    );
    const data = (await res.json()) as PolygonAggsResponse;
    const results = data.results ?? [];
    if (results.length === 0) {
      throw new Error(`Polygon returned 0 bars for ${profile.symbol}`);
    }

    const bars: OhlcvBar[] = [];
    for (const r of results) {
      if (
        typeof r.t !== 'number' ||
        typeof r.c !== 'number' ||
        !Number.isFinite(r.c) ||
        r.c <= 0
      ) {
        continue;
      }
      bars.push({
        date: new Date(r.t).toISOString().slice(0, 10),
        timestamp: r.t,
        open: r.o ?? r.c,
        high: r.h ?? r.c,
        low: r.l ?? r.c,
        close: r.c,
        volume: Math.max(0, Math.round(r.v ?? 0)),
      });
    }
    return bars;
  }
}
