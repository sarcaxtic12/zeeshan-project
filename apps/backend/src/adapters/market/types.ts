import type {
  CompanyProfile,
  MacroQuote,
  MacroSymbolDefinition,
  OhlcvBar,
} from '@meridian/shared';

export interface RawQuote {
  symbol: string;
  name?: string;
  priceUsd: number;
  changeUsd: number;
  changePct: number;
  previousCloseUsd: number;
  openUsd: number;
  highUsd: number;
  lowUsd: number;
  volume: number;
  avgVolume?: number;
  marketCapBillions?: number;
  currency?: 'USD' | 'CAD';
  nativePrice?: number;
  fiftyTwoWeekLow?: number;
  fiftyTwoWeekHigh?: number;
  exchange?: string;
  updatedAt: string;
  isStale: boolean;
  isDelayed: boolean;
  source: string;
}

export interface CustomSymbolOnboardingPayload {
  profile: CompanyProfile;
  quote: RawQuote;
  bars: OhlcvBar[];
}

export interface MarketDataAdapter {
  readonly name: string;
  fetchQuotes(profiles: readonly CompanyProfile[]): Promise<RawQuote[]>;
  fetchMacroQuotes(
    definitions?: readonly MacroSymbolDefinition[],
  ): Promise<MacroQuote[]>;
  fetchDailyHistory(
    profile: CompanyProfile,
    years?: number,
  ): Promise<OhlcvBar[]>;
  fetchIntradayHistory(
    profile: CompanyProfile,
    range: '1D' | '5D',
  ): Promise<OhlcvBar[]>;
  lookupCustomSymbol(symbol: string): Promise<CustomSymbolOnboardingPayload>;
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
  const timeoutMs = options?.timeoutMs ?? 4500;
  const retries = options?.retries ?? 2;
  const backoffMs = options?.backoffMs ?? 350;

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
      // Do not retry permanent 401/403/404 errors
      if (
        response.status === 401 ||
        response.status === 403 ||
        response.status === 404
      ) {
        throw new Error(`HTTP ${response.status} from ${url.split('?')[0]}`);
      }
      // Exponential backoff on HTTP 429 or 5xx
      lastError = new Error(`HTTP ${response.status} from ${url.split('?')[0]}`);
    } catch (err) {
      lastError = err;
      if (
        err instanceof Error &&
        /HTTP (401|403|404)\b/.test(err.message)
      ) {
        throw err;
      }
    }
    if (attempt < retries) {
      const jitter = Math.floor(Math.random() * 120);
      await new Promise((resolve) =>
        setTimeout(resolve, backoffMs * Math.pow(2, attempt) + jitter),
      );
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
