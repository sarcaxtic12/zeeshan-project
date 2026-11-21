import { fetchWithRetry } from '../market/types.js';
import type { FxProviderOptions, RawFxRate } from './types.js';

interface OpenErResponse {
  result?: string;
  rates?: { CAD?: number };
  time_last_update_unix?: number;
}

export class OpenErFxProvider {
  readonly name = 'open_er';
  private readonly options?: FxProviderOptions;

  constructor(options?: FxProviderOptions) {
    this.options = options;
  }

  async fetchUsdCad(): Promise<RawFxRate> {
    const url = 'https://open.er-api.com/v6/latest/USD';
    const res = await fetchWithRetry(
      url,
      { headers: { Accept: 'application/json' } },
      {
        fetchFn: this.options?.fetchFn,
        timeoutMs: 3500,
        retries: 1,
        backoffMs: 250,
      },
    );
    const data = (await res.json()) as OpenErResponse;
    const rate = Number(data.rates?.CAD);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error('Open ER returned invalid CAD rate');
    }

    const updatedAt =
      typeof data.time_last_update_unix === 'number'
        ? new Date(data.time_last_update_unix * 1000).toISOString()
        : new Date().toISOString();
    return {
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: Math.round(rate * 10_000) / 10_000,
      updatedAt,
      asOf: updatedAt,
      provenance: 'live',
      source: 'Open Exchange Rates',
      isStale: false,
      isDelayed: false,
    };
  }
}
