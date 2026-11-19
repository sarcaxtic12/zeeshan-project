import type { CompanyProfile, OhlcvBar } from '@meridian/shared';

export interface RawQuote {
  symbol: string;
  priceUsd: number;
  changeUsd: number;
  changePct: number;
  previousCloseUsd: number;
  openUsd: number;
  highUsd: number;
  lowUsd: number;
  volume: number;
  avgVolume?: number;
  updatedAt: string;
  isStale: boolean;
  isDelayed: boolean;
  source: string;
}

export interface MarketDataAdapter {
  readonly name: string;
  fetchQuotes(profiles: readonly CompanyProfile[]): Promise<RawQuote[]>;
  fetchDailyHistory(
    profile: CompanyProfile,
    years?: number,
  ): Promise<OhlcvBar[]>;
  fetchIntradayHistory(
    profile: CompanyProfile,
    range: '1D' | '5D',
  ): Promise<OhlcvBar[]>;
}

export type FetchLike = typeof fetch;

export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options?: {
    fetchFn?: FetchLike;
    timeoutMs?: number;
    retries?: number;
    backoffMs?: number;
  },
): Promise<Response> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 4000;
  const retries = options?.retries ?? 1;
  const backoffMs = options?.backoffMs ?? 300;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetchFn(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) {
        return response;
      }
      // Do not retry client auth/rate-limit errors
      if (
        response.status === 401 ||
        response.status === 403 ||
        response.status === 404 ||
        response.status === 429
      ) {
        throw new Error(`HTTP ${response.status} from ${url.split('?')[0]}`);
      }
      lastError = new Error(`HTTP ${response.status} from ${url.split('?')[0]}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < retries) {
      await new Promise((resolve) =>
        setTimeout(resolve, backoffMs * Math.pow(2, attempt)),
      );
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
