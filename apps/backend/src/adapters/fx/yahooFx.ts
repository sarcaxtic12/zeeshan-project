import { fetchWithRetry } from '../market/types.js';
import type { FxProviderOptions, RawFxRate } from './types.js';

interface YahooFxChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketTime?: number;
      };
    }>;
  };
}

export class YahooFxProvider {
  readonly name = 'yahoo_fx';
  private readonly options?: FxProviderOptions;

  constructor(options?: FxProviderOptions) {
    this.options = options;
  }

  async fetchUsdCad(): Promise<RawFxRate> {
    const url =
      'https://query1.finance.yahoo.com/v8/finance/chart/USDCAD=X?range=1d&interval=5m';
    const res = await fetchWithRetry(
      url,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
      },
      {
        fetchFn: this.options?.fetchFn,
        timeoutMs: 3500,
        retries: 1,
        backoffMs: 250,
      },
    );
    const data = (await res.json()) as YahooFxChartResponse;
    const meta = data.chart?.result?.[0]?.meta;
    const rate = Number(meta?.regularMarketPrice);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error('Yahoo FX returned invalid USDCAD=X price');
    }

    const updatedAt =
      typeof meta?.regularMarketTime === 'number'
        ? new Date(meta.regularMarketTime * 1000).toISOString()
        : new Date().toISOString();
    return {
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: Math.round(rate * 10_000) / 10_000,
      updatedAt,
      asOf: updatedAt,
      provenance: 'live',
      source: 'Yahoo FX (USDCAD=X)',
      isStale: false,
      isDelayed: false,
    };
  }
}
