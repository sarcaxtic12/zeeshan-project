import { fetchWithRetry } from '../market/types.js';
import type { FxProviderOptions, RawFxRate } from './types.js';

interface BankOfCanadaValetResponse {
  observations?: Array<{
    d?: string;
    FXUSDCAD?: { v?: string };
  }>;
}

export class BankOfCanadaFxProvider {
  readonly name = 'bank_of_canada';
  private readonly options?: FxProviderOptions;

  constructor(options?: FxProviderOptions) {
    this.options = options;
  }

  async fetchUsdCad(): Promise<RawFxRate> {
    const url =
      'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1';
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
    const data = (await res.json()) as BankOfCanadaValetResponse;
    const obs = data.observations?.[0];
    const rate = Number(obs?.FXUSDCAD?.v);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error('Bank of Canada Valet returned invalid FXUSDCAD rate');
    }

    const nowIso = new Date().toISOString();
    return {
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: Math.round(rate * 10_000) / 10_000,
      updatedAt: nowIso,
      asOf: nowIso,
      provenance: 'live',
      source: 'Bank of Canada Valet',
      isStale: false,
      isDelayed: false,
    };
  }
}
