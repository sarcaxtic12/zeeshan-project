import {
  ALL_SYMBOLS,
  BENCHMARK_TICKER,
  TOP_12_PROFILES,
  getTickerProfile,
  normalizeTickerSymbol,
  type CompanyProfile,
} from '@meridian/shared';
import type { MarketDataAdapter } from '../../adapters/market/index.js';
import type { StorageAdapter } from '../../types/container.js';

export interface BackfillOptions {
  storage: StorageAdapter;
  marketAdapter: MarketDataAdapter;
  years?: number;
  symbols?: string[];
  force?: boolean;
}

/**
 * Force-repaired real 5-year historical OHLCV backfill.
 * - Purges any legacy non-Yahoo synthetic bars from `ohlcv_daily`.
 * - Defaults to the Focused Universe (`TOP_12_BELLWETHERS` + Watchlist + Portfolio + `^GSPC` benchmark)
 *   so we never hammer Yahoo with 100 unused symbols.
 * - Auto-heals any ticker whose latest stored bar close diverges by >12% from its live quote.
 * - Strictly zero synthetic GBM fallback bars.
 */
export async function runMarketBackfill(
  options: BackfillOptions,
): Promise<{ processed: number; barsInserted: number; purgedLegacyBars: number }> {
  const years = Math.max(1, options.years ?? 5);
  const minRequiredBars = years >= 5 ? 1200 : Math.floor(years * 235);

  const purgedLegacyBars = await options.storage.purgeNonYahooOhlcvBars();
  await options.storage.upsertTickers(ALL_SYMBOLS);

  let targetSymbols: string[];
  if (options.symbols && options.symbols.length > 0) {
    targetSymbols = Array.from(
      new Set(options.symbols.map((s) => normalizeTickerSymbol(s))),
    );
  } else {
    const [watchlist, portfolio] = await Promise.all([
      options.storage.getWatchlist(),
      options.storage.getPortfolioPositions(),
    ]);
    const focused = new Set<string>([
      BENCHMARK_TICKER.symbol,
      ...TOP_12_PROFILES.map((p) => p.symbol),
      ...watchlist.map((w) => normalizeTickerSymbol(w.symbol)),
      ...portfolio.map((p) => normalizeTickerSymbol(p.symbol)),
    ]);
    targetSymbols = Array.from(focused);
  }

  const targets: CompanyProfile[] = [];
  for (const sym of targetSymbols) {
    const profile =
      getTickerProfile(sym) ??
      (await options.storage.getTicker(sym)) ?? {
        symbol: sym,
        name: sym,
        sector: sym.endsWith('.TO') ? 'Canadian TSX / ETF' : 'Custom Tracked',
        industry: 'Public Equity / ETF',
        cik: '',
        description: `Tracked symbol ${sym}`,
        aliases: [sym],
        baselinePrice: 0,
        marketCapBillions: null,
        peRatio: null,
        dividendYield: 0,
        fiftyTwoWeekLow: 0,
        fiftyTwoWeekHigh: 0,
        nextEarningsDate: null,
        currency: sym.endsWith('.TO') ? 'CAD' : 'USD',
        isCustom: true,
      };
    targets.push(profile);
  }

  let processed = 0;
  let barsInserted = 0;
  const nowMs = Date.now();

  for (const profile of targets) {
    if (!options.force) {
      const existing = await options.storage.getOhlcvBars(profile.symbol);
      const quote = await options.storage.getQuote(profile.symbol);
      if (existing.length >= minRequiredBars) {
        const lastBar = existing[existing.length - 1];
        const ageDays = (nowMs - lastBar.timestamp) / 86_400_000;
        const priceDivergencePct =
          quote && quote.priceUsd > 0 && lastBar.close > 0
            ? Math.abs((quote.priceUsd - lastBar.close) / quote.priceUsd) * 100
            : 0;
        if (
          ageDays <= 5 &&
          priceDivergencePct <= 12 &&
          lastBar.dataSource === 'yahoo'
        ) {
          processed += 1;
          continue;
        }
      }
    }

    const bars = await options.marketAdapter.fetchDailyHistory(profile, years);
    if (bars.length > 0) {
      await options.storage.upsertOhlcvBars(profile.symbol, bars, 'yahoo');
      barsInserted += bars.length;
    }
    processed += 1;
  }

  return { processed, barsInserted, purgedLegacyBars };
}
