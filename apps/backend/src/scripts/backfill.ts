import { WebSocketServer } from 'ws';
import { config } from '../config.js';
import { createMarketService } from '../pipelines/market/service.js';
import { createRealtimeHub } from '../realtime/hub.js';
import { createCache, createStorage } from '../storage/index.js';

async function main(): Promise<void> {
  const storage = createStorage(config);
  await storage.init();
  const cache = createCache(config);
  const wss = new WebSocketServer({ noServer: true });
  const realtime = createRealtimeHub(wss, cache);

  try {
    const market = createMarketService({
      storage,
      cache,
      realtime,
      config,
    });

    console.log('[backfill] Starting 5+ year historical OHLCV backfill...');
    const start = Date.now();
    const result = await market.backfillHistory({ years: 5 });
    await market.refreshFxRate();
    await market.refreshLiveQuotes();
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
