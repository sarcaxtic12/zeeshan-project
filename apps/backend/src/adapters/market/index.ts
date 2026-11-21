import {
  MACRO_SYMBOLS,
  type CompanyProfile,
  type MacroQuote,
  type MacroSymbolDefinition,
  type OhlcvBar,
} from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import { FinnhubMarketAdapter } from './finnhub.js';
import type {
  CustomSymbolOnboardingPayload,
  FetchLike,
  MarketDataAdapter,
  RawQuote,
} from './types.js';
import { YahooMarketAdapter, toYahooSymbol } from './yahoo.js';

export type {
  CustomSymbolOnboardingPayload,
  FetchLike,
  MarketDataAdapter,
  RawQuote,
} from './types.js';
export { FinnhubMarketAdapter } from './finnhub.js';
export { YahooMarketAdapter, toYahooSymbol } from './yahoo.js';

class ProviderCircuitBreaker {
  private consecutiveFailures = 0;
  private openUntilMs = 0;

  constructor(
    private readonly failureThreshold = 4,
    private readonly cooldownMs = 2 * 60_000,
  ) {}

  isOpen(): boolean {
    if (this.openUntilMs === 0) return false;
    if (Date.now() >= this.openUntilMs) {
      this.openUntilMs = 0;
      this.consecutiveFailures = 0;
      return false;
    }
    return true;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntilMs = 0;
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.openUntilMs = Date.now() + this.cooldownMs;
    }
  }
}

async function runWithPacedConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  paceDelayMs: number,
  worker: (item: T) => Promise<R | null>,
): Promise<R[]> {
  const results: Array<R | null> = new Array(items.length).fill(null);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]);
      if (paceDelayMs > 0 && nextIndex < items.length) {
        await new Promise((resolve) => setTimeout(resolve, paceDelayMs));
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, Math.max(1, items.length)) },
    () => runWorker(),
  );
  await Promise.all(workers);
  return results.filter((r): r is R => r !== null);
}

/**
 * Create a strict Zero-Fake-Data market adapter powered by Yahoo Finance v8
 * (and optional free-tier Finnhub when FINNHUB_API_KEY is configured).
 * Never fabricates synthetic quotes or GBM bars.
 */
export function createMarketDataAdapter(
  config: AppConfig,
  options?: {
    fetchFn?: FetchLike;
    disableLiveNetwork?: boolean;
    paceDelayMs?: number;
  },
): MarketDataAdapter {
  const disableLive = Boolean(options?.disableLiveNetwork);
  const paceDelayMs = options?.paceDelayMs ?? 90;

  const finnhubKey =
    config.finnhubApiKey ?? config.providers?.finnhubApiKey;
  const finnhub =
    !disableLive && finnhubKey
      ? new FinnhubMarketAdapter(finnhubKey, {
          fetchFn: options?.fetchFn,
        })
      : null;
  const yahoo = !disableLive
    ? new YahooMarketAdapter({ fetchFn: options?.fetchFn })
    : null;

  const finnhubBreaker = new ProviderCircuitBreaker();
  const yahooBreaker = new ProviderCircuitBreaker();

  async function fetchSingleQuote(
    profile: CompanyProfile,
  ): Promise<RawQuote | null> {
    // Prefer Yahoo for full OHLC + volume + CAD/TSX support; use Finnhub as secondary or fast fallback
    if (yahoo && !yahooBreaker.isOpen()) {
      try {
        const q = await yahoo.fetchQuote(profile);
        yahooBreaker.recordSuccess();
        return q;
      } catch {
        yahooBreaker.recordFailure();
      }
    }

    if (finnhub && !finnhubBreaker.isOpen()) {
      try {
        const q = await finnhub.fetchQuote(profile);
        finnhubBreaker.recordSuccess();
        return q;
      } catch {
        if (!profile.isBenchmark && !profile.symbol.endsWith('.TO')) {
          finnhubBreaker.recordFailure();
        }
      }
    }

    return null;
  }

  return {
    name: 'yahoo_v8_live',

    async fetchQuotes(profiles: readonly CompanyProfile[]): Promise<RawQuote[]> {
      if (disableLive || profiles.length === 0) {
        return [];
      }
      return runWithPacedConcurrency(
        profiles,
        4,
        paceDelayMs,
        fetchSingleQuote,
      );
    },

    async fetchMacroQuotes(
      definitions: readonly MacroSymbolDefinition[] = MACRO_SYMBOLS,
    ): Promise<MacroQuote[]> {
      if (disableLive || !yahoo || yahooBreaker.isOpen()) {
        return [];
      }
      try {
        const quotes = await yahoo.fetchMacroQuotes(definitions);
        if (quotes.length > 0) {
          yahooBreaker.recordSuccess();
        }
        return quotes;
      } catch {
        yahooBreaker.recordFailure();
        return [];
      }
    },

    async fetchDailyHistory(
      profile: CompanyProfile,
      years = 5,
    ): Promise<OhlcvBar[]> {
      if (disableLive) {
        return [];
      }

      if (yahoo && !yahooBreaker.isOpen()) {
        try {
          const bars = await yahoo.fetchDailyHistory(profile, years);
          if (bars.length > 0) {
            yahooBreaker.recordSuccess();
            return bars;
          }
        } catch {
          yahooBreaker.recordFailure();
        }
      }

      if (finnhub && !finnhubBreaker.isOpen()) {
        try {
          const bars = await finnhub.fetchDailyHistory(profile, years);
          if (bars.length > 0) {
            finnhubBreaker.recordSuccess();
            return bars;
          }
        } catch {
          if (!profile.isBenchmark && !profile.symbol.endsWith('.TO')) {
            finnhubBreaker.recordFailure();
          }
        }
      }

      return [];
    },

    async fetchIntradayHistory(
      profile: CompanyProfile,
      range: '1D' | '5D',
    ): Promise<OhlcvBar[]> {
      if (disableLive || !yahoo || yahooBreaker.isOpen()) {
        return [];
      }
      try {
        const bars = await yahoo.fetchIntradayHistory(profile, range);
        yahooBreaker.recordSuccess();
        return bars;
      } catch {
        yahooBreaker.recordFailure();
        return [];
      }
    },

    async lookupCustomSymbol(
      symbol: string,
    ): Promise<CustomSymbolOnboardingPayload> {
      if (disableLive || !yahoo) {
        throw new Error(
          `Live Yahoo Finance validation is disabled; cannot onboard custom symbol ${symbol}`,
        );
      }
      return yahoo.lookupCustomSymbol(symbol);
    },
  };
}
