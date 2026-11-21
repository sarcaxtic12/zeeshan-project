import { WebSocketServer } from 'ws';
import { config } from '../config.js';
import { createMarketService } from '../pipelines/market/service.js';
import { createRealtimeHub } from '../realtime/hub.js';
import { createOwnerStateService } from '../services/ownerStateService.js';
import { createCache, createStorage } from '../storage/index.js';

function parseCliArgs(argv: readonly string[]): {
  force: boolean;
  symbols?: string[];
} {
  let force = false;
  let symbols: string[] | undefined;

  for (const arg of argv) {
    if (arg === '--force' || arg === '-f') {
      force = true;
    } else if (arg.startsWith('--symbols=')) {
      const list = arg
        .slice('--symbols='.length)
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      if (list.length > 0) {
        symbols = list;
      }
    }
  }

  return { force, symbols };
}

async function main(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2));
  const storage = createStorage(config);
  await storage.init();
  const cache = createCache(config);
  const wss = new WebSocketServer({ noServer: true });
  const realtime = createRealtimeHub(wss, cache);

  try {
    const ownerState = createOwnerStateService({
      storage,
      realtime,
    });
    const market = createMarketService({
      storage,
      cache,
      realtime,
      config,
      ownerState,
    });

    console.log(
      `[backfill] Starting 5-year real Yahoo Finance OHLCV backfill (force=${cli.force})...`,
    );
    const start = Date.now();
    const result = await market.backfillHistory({
      years: 5,
      symbols: cli.symbols,
      force: cli.force,
    });
    await market.refreshFxRate();
    await market.refreshLiveQuotes(cli.symbols);
    await market.refreshMacroQuotes();
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(2);
    console.log(
      `[backfill] Complete in ${elapsedSec}s: processed=${result.processed} symbols, barsInserted=${result.barsInserted}`,
    );
  } finally {
    await realtime.close();
    wss.close();
    await cache.close();
    await storage.close();
  }
}

main().catch((err) => {
  console.error('[backfill] Failed:', err);
  process.exit(1);
});
