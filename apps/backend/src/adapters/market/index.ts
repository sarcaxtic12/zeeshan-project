import type { CompanyProfile, OhlcvBar } from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import {
  createFallbackMarketAdapter,
  generateFallbackQuote,
  generateHistoricalDailyBars,
  generateIntradayBars,
} from './fallback.js';
import { FinnhubMarketAdapter } from './finnhub.js';
import { PolygonMarketAdapter } from './polygon.js';
import type { FetchLike, MarketDataAdapter, RawQuote } from './types.js';
import { YahooMarketAdapter } from './yahoo.js';

export type { MarketDataAdapter, RawQuote } from './types.js';
export {
  createFallbackMarketAdapter,
  generateFallbackQuote,
  generateHistoricalDailyBars,
  generateIntradayBars,
} from './fallback.js';
export { FinnhubMarketAdapter } from './finnhub.js';
export { PolygonMarketAdapter } from './polygon.js';
export { YahooMarketAdapter, toYahooSymbol } from './yahoo.js';

class ProviderCircuitBreaker {
  private consecutiveFailures = 0;
  private openUntilMs = 0;

  constructor(
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 5 * 60_000,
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

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    () => runWorker(),
  );
  await Promise.all(workers);
  return results;
}

export function createMarketDataAdapter(
  config: AppConfig,
  options?: { fetchFn?: FetchLike; disableLiveNetwork?: boolean },
): MarketDataAdapter {
  const fallback = createFallbackMarketAdapter();
  const disableLive = Boolean(options?.disableLiveNetwork);

  const finnhub =
    !disableLive && config.providers.finnhubApiKey
      ? new FinnhubMarketAdapter(config.providers.finnhubApiKey, {
          fetchFn: options?.fetchFn,
        })
      : null;
  const polygon =
    !disableLive && config.providers.polygonApiKey
      ? new PolygonMarketAdapter(config.providers.polygonApiKey, {
          fetchFn: options?.fetchFn,
        })
      : null;
  const yahoo = !disableLive
    ? new YahooMarketAdapter({ fetchFn: options?.fetchFn })
    : null;

  const finnhubBreaker = new ProviderCircuitBreaker();
  const polygonBreaker = new ProviderCircuitBreaker();
  const yahooBreaker = new ProviderCircuitBreaker();

  async function fetchSingleQuote(profile: CompanyProfile): Promise<RawQuote> {
    if (finnhub && !finnhubBreaker.isOpen()) {
      try {
        const q = await finnhub.fetchQuote(profile);
        finnhubBreaker.recordSuccess();
        return q;
      } catch {
        if (!profile.isBenchmark) {
          finnhubBreaker.recordFailure();
        }
      }
    }

    if (yahoo && !yahooBreaker.isOpen()) {
      try {
        const q = await yahoo.fetchQuote(profile);
        yahooBreaker.recordSuccess();
        return q;
      } catch {
        yahooBreaker.recordFailure();
      }
    }

    if (polygon && !polygonBreaker.isOpen()) {
      try {
        const q = await polygon.fetchQuote(profile);
        polygonBreaker.recordSuccess();
        return q;
      } catch {
        polygonBreaker.recordFailure();
      }
    }

    return generateFallbackQuote(profile);
  }

  return {
    name: 'composite',

    async fetchQuotes(profiles: readonly CompanyProfile[]): Promise<RawQuote[]> {
      if (disableLive) {
        return fallback.fetchQuotes(profiles);
      }
      return runWithConcurrency(profiles, 6, fetchSingleQuote);
    },

    async fetchDailyHistory(
      profile: CompanyProfile,
      years = 5,
    ): Promise<OhlcvBar[]> {
      if (!disableLive) {
        if (polygon && !polygonBreaker.isOpen()) {
          try {
            const bars = await polygon.fetchDailyHistory(profile, years);
            if (bars.length >= 250 * years) {
              polygonBreaker.recordSuccess();
              return bars;
            }
          } catch {
            polygonBreaker.recordFailure();
          }
        }

        if (finnhub && !finnhubBreaker.isOpen()) {
          try {
            const bars = await finnhub.fetchDailyHistory(profile, years);
            if (bars.length >= 250 * years) {
              finnhubBreaker.recordSuccess();
              return bars;
            }
          } catch {
            if (!profile.isBenchmark) {
              finnhubBreaker.recordFailure();
            }
          }
        }

        if (yahoo && !yahooBreaker.isOpen()) {
          try {
            const bars = await yahoo.fetchDailyHistory(profile, years);
            if (bars.length >= 250 * years) {
              yahooBreaker.recordSuccess();
              return bars;
            }
          } catch {
            yahooBreaker.recordFailure();
          }
        }
      }

      return generateHistoricalDailyBars(profile, years);
    },

    async fetchIntradayHistory(
      profile: CompanyProfile,
      range: '1D' | '5D',
    ): Promise<OhlcvBar[]> {
      if (!disableLive && yahoo && !yahooBreaker.isOpen()) {
        try {
          const bars = await yahoo.fetchIntradayHistory(profile, range);
          yahooBreaker.recordSuccess();
          return bars;
        } catch {
          yahooBreaker.recordFailure();
        }
      }
      return generateIntradayBars(profile, range);
    },
  };
}
