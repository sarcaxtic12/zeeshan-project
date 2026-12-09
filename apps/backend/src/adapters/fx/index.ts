import type { FxRate } from '@meridian/shared';
import type { FetchLike } from '../market/types.js';
import { BankOfCanadaFxProvider } from './bankOfCanada.js';
import { OpenErFxProvider } from './openEr.js';
import type { FxAdapter, RawFxRate } from './types.js';
import { YahooFxProvider } from './yahooFx.js';

export type { FxAdapter, RawFxRate } from './types.js';
export { BankOfCanadaFxProvider } from './bankOfCanada.js';
export { OpenErFxProvider } from './openEr.js';
export { YahooFxProvider } from './yahooFx.js';

export function createFxAdapter(options?: {
  fetchFn?: FetchLike;
  disableLiveNetwork?: boolean;
  getLastKnown?: () => Promise<FxRate | null>;
}): FxAdapter {
  const providers = options?.disableLiveNetwork
    ? []
    : [
        new BankOfCanadaFxProvider({ fetchFn: options?.fetchFn }),
        new OpenErFxProvider({ fetchFn: options?.fetchFn }),
        new YahooFxProvider({ fetchFn: options?.fetchFn }),
      ];

  let lastGoodRate: FxRate | null = null;

  return {
    name: 'composite_fx',
    async fetchUsdCad(): Promise<RawFxRate> {
      for (const provider of providers) {
        try {
          const fresh = await provider.fetchUsdCad();
          if (typeof fresh.rate === 'number' && Number.isFinite(fresh.rate) && fresh.rate > 0) {
            lastGoodRate = fresh;
            return fresh;
          }
        } catch {
          // Try next provider
        }
      }

      const cached =
        lastGoodRate ??
        (options?.getLastKnown ? await options.getLastKnown() : null);

      if (
        cached &&
        typeof cached.rate === 'number' &&
        Number.isFinite(cached.rate) &&
        cached.rate > 0
      ) {
        return {
          ...cached,
          asOf: cached.asOf ?? cached.updatedAt,
          provenance: 'cached',
          isStale: true,
          isDelayed: true,
          source: cached.source.includes('delayed')
            ? cached.source
            : `${cached.source} (delayed)`,
        };
      }

      const nowIso = new Date().toISOString();
      return {
        pair: 'USD/CAD',
        base: 'USD',
        quote: 'CAD',
        rate: null,
        updatedAt: nowIso,
        asOf: nowIso,
        provenance: 'unavailable',
        source: 'unavailable',
        isStale: true,
        isDelayed: true,
      };
    },
  };
}
