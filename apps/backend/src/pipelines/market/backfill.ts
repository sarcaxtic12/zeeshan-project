import {
  ALL_SYMBOLS,
  type CompanyProfile,
} from '@meridian/shared';
import {
  generateHistoricalDailyBars,
  type MarketDataAdapter,
} from '../../adapters/market/index.js';
import type { StorageAdapter } from '../../types/container.js';

export interface BackfillOptions {
  storage: StorageAdapter;
  marketAdapter: MarketDataAdapter;
  years?: number;
  symbols?: string[];
  force?: boolean;
}

export async function runMarketBackfill(
  options: BackfillOptions,
): Promise<{ processed: number; barsInserted: number }> {
  const years = Math.max(1, options.years ?? 5);
  const minRequiredBars = years >= 5 ? 1250 : Math.floor(years * 240);

  await options.storage.upsertTickers(ALL_SYMBOLS);

  const requestedSet =
    options.symbols && options.symbols.length > 0
      ? new Set(options.symbols.map((s) => s.trim().toUpperCase()))
      : null;

  const targets: CompanyProfile[] = requestedSet
    ? ALL_SYMBOLS.filter((p) => requestedSet.has(p.symbol.toUpperCase()))
    : [...ALL_SYMBOLS];

  let processed = 0;
  let barsInserted = 0;
  const nowMs = Date.now();

  for (const profile of targets) {
    if (!options.force) {
      const existing = await options.storage.getOhlcvBars(profile.symbol);
      if (existing.length >= minRequiredBars) {
        const lastBar = existing[existing.length - 1];
        const ageDays = (nowMs - lastBar.timestamp) / 86_400_000;
        if (ageDays <= 5) {
          processed += 1;
          continue;
        }
      }
    }

    let bars = await options.marketAdapter.fetchDailyHistory(profile, years);
    if (bars.length < minRequiredBars) {
      const synthetic = generateHistoricalDailyBars(profile, years);
      const byDate = new Map(synthetic.map((b) => [b.date, b]));
      for (const b of bars) {
        byDate.set(b.date, b);
      }
      bars = Array.from(byDate.values()).sort((a, b) =>
        a.date.localeCompare(b.date),
      );
    }

    await options.storage.upsertOhlcvBars(profile.symbol, bars);
    processed += 1;
    barsInserted += bars.length;
  }

  return { processed, barsInserted };
}
