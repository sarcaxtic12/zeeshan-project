import express from 'express';
import type { WebSocketServer } from 'ws';
import type { FxAdapter } from './adapters/fx/index.js';
import type { MarketDataAdapter } from './adapters/market/index.js';
import {
  authorizeWebSocketUpgrade,
  type WebSocketUpgradeAuthResult,
} from './bootstrap/realtimeUpgrade.js';
import { mountRoutes } from './bootstrap/routeWiring.js';
import {
  applySecurityMiddleware,
  attachErrorHandler,
  isOriginAllowed,
} from './bootstrap/securityMiddleware.js';
import { wireServices } from './bootstrap/serviceWiring.js';
import { config as defaultConfig, type AppConfig } from './config.js';
import {
  startMarketScheduler,
  type MarketSchedulerHandle,
} from './pipelines/market/scheduler.js';
import type { RealtimeHubController } from './realtime/hub.js';
import type {
  AppServices,
  CacheAdapter,
  StorageAdapter,
} from './types/container.js';

export {
  authorizeWebSocketUpgrade,
  isOriginAllowed,
  type WebSocketUpgradeAuthResult,
};

export interface CreateAppOptions {
  config?: AppConfig;
  storage?: StorageAdapter;
  cache?: CacheAdapter;
  wss?: WebSocketServer;
  marketAdapter?: MarketDataAdapter;
  fxAdapter?: FxAdapter;
  disableLiveNetwork?: boolean;
}

export interface CreatedApp {
  app: express.Express;
  services: AppServices;
  realtime: RealtimeHubController;
  wss: WebSocketServer;
  bootstrap: () => Promise<void>;
  startSchedulers: () => MarketSchedulerHandle;
  close: () => Promise<void>;
}

export async function createApp(
  options?: CreateAppOptions,
): Promise<CreatedApp> {
  const cfg = options?.config ?? defaultConfig;
  const wired = await wireServices({
    config: cfg,
    storage: options?.storage,
    cache: options?.cache,
    wss: options?.wss,
    marketAdapter: options?.marketAdapter,
    fxAdapter: options?.fxAdapter,
    disableLiveNetwork: options?.disableLiveNetwork,
  });

  const app = express();
  applySecurityMiddleware(app, cfg);
  mountRoutes(app, wired);
  attachErrorHandler(app);

  const { services, realtime, wss, feedTracker } = wired;
  const { storage, cache, ownerState, market, calendar, news, smartMoney } =
    services;

  const bootstrap = async (): Promise<void> => {
    if (options?.disableLiveNetwork) {
      await calendar.syncEarningsCalendar().catch(() => undefined);
      return;
    }

    await market.backfillHistory({ years: 5 }).catch((err) => {
      console.error('[meridian-backend] history backfill warning:', err);
    });

    await Promise.allSettled([
      market
        .refreshFxRate()
        .then((fx) => {
          if (fx.provenance !== 'unavailable' && fx.rate != null) {
            feedTracker.recordSuccess('fx');
          } else {
            feedTracker.recordError('fx', new Error('FX rate unavailable'));
          }
        })
        .catch((err) => feedTracker.recordError('fx', err)),
      market
        .refreshLiveQuotes()
        .then((q) => {
          if (q.length > 0) feedTracker.recordSuccess('quotes');
        })
        .catch((err) => feedTracker.recordError('quotes', err)),
      market
        .refreshMacroQuotes()
        .then((m) => {
          if (m.length > 0) feedTracker.recordSuccess('macro');
        })
        .catch((err) => feedTracker.recordError('macro', err)),
      calendar.syncEarningsCalendar(),
      news
        .pollNewsSources()
        .then((r) => {
          if (r.fetched > 0) feedTracker.recordSuccess('news');
        })
        .catch((err) => feedTracker.recordError('news', err)),
      smartMoney
        .refreshSmartMoney()
        .then(() => feedTracker.recordSuccess('sec_edgar'))
        .catch((err) => feedTracker.recordError('sec_edgar', err)),
    ]);
  };

  const startSchedulers = (): MarketSchedulerHandle =>
    startMarketScheduler({
      marketService: market,
      storage,
      ownerState,
      calendarService: calendar,
      newsService: news,
      smartMoneyService: smartMoney,
      feedTracker,
    });

  const close = async (): Promise<void> => {
    await realtime.close().catch(() => undefined);
    await cache.close().catch(() => undefined);
    await storage.close().catch(() => undefined);
  };

  return {
    app,
    services,
    realtime,
    wss,
    bootstrap,
    startSchedulers,
    close,
  };
}
