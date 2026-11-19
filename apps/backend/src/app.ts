import cors from 'cors';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { WebSocketServer } from 'ws';
import { createChatService } from './ai/service.js';
import { createFxAdapter, type FxAdapter } from './adapters/fx/index.js';
import {
  createMarketDataAdapter,
  type MarketDataAdapter,
} from './adapters/market/index.js';
import { config as defaultConfig, type AppConfig } from './config.js';
import { startMarketScheduler, type MarketSchedulerHandle } from './pipelines/market/scheduler.js';
import { createMarketService } from './pipelines/market/service.js';
import { createNewsService } from './pipelines/news/service.js';
import { createProjectionsService } from './pipelines/projections/service.js';
import { createSmartMoneyService } from './pipelines/smart-money/service.js';
import {
  createRealtimeHub,
  type RealtimeHubController,
} from './realtime/hub.js';
import { createChatRouter } from './routes/chat.js';
import { createMarketRouter } from './routes/market.js';
import { createNewsRouter } from './routes/news.js';
import { createProjectionsRouter } from './routes/projections.js';
import { createSearchRouter } from './routes/search.js';
import { createSmartMoneyRouter } from './routes/smartMoney.js';
import { createUserRouter } from './routes/user.js';
import { createUserService } from './services/userService.js';
import { createCache, createStorage } from './storage/index.js';
import type {
  AppServices,
  CacheAdapter,
  StorageAdapter,
  UserService,
} from './types/container.js';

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

function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: readonly string[],
): boolean {
  if (!origin) return true;
  if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
    return true;
  }
  if (
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:') ||
    origin === 'capacitor://localhost' ||
    origin === 'http://localhost' ||
    origin === 'https://localhost'
  ) {
    return true;
  }
  return false;
}

export async function createApp(
  options?: CreateAppOptions,
): Promise<CreatedApp> {
  const cfg = options?.config ?? defaultConfig;
  const storage = options?.storage ?? createStorage(cfg);
  await storage.init();

  const cache = options?.cache ?? createCache(cfg);
  const wss = options?.wss ?? new WebSocketServer({ noServer: true });
  const realtime = createRealtimeHub(wss, cache);

  const marketAdapter =
    options?.marketAdapter ??
    createMarketDataAdapter(cfg, {
      disableLiveNetwork: options?.disableLiveNetwork,
    });
  const fxAdapter =
    options?.fxAdapter ??
    createFxAdapter({
      disableLiveNetwork: options?.disableLiveNetwork,
      getLastKnown: () => storage.getLatestFxRate(),
    });

  let userServiceRef: UserService | null = null;

  const market = createMarketService({
    storage,
    cache,
    realtime,
    config: cfg,
    marketAdapter,
    fxAdapter,
  });

  const news = createNewsService({
    storage,
    cache,
    realtime,
    config: cfg,
    onNewArticles: async () => {
      if (userServiceRef) {
        await userServiceRef.evaluateAlerts();
      }
    },
  });

  const smartMoney = createSmartMoneyService({
    storage,
    cache,
    realtime,
    newsService: news,
    config: cfg,
  });

  const projections = createProjectionsService({
    storage,
    cache,
    marketService: market,
    newsService: news,
    config: cfg,
  });

  const chat = createChatService({
    config: cfg,
    market,
    news,
    smartMoney,
    projections,
  });

  const user = createUserService({
    storage,
    cache,
    realtime,
    market,
    config: cfg,
  });
  userServiceRef = user;

  const services: AppServices = {
    config: cfg,
    storage,
    cache,
    realtime,
    market,
    news,
    smartMoney,
    projections,
    chat,
    user,
  };

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: false,
      contentSecurityPolicy: false,
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (isOriginAllowed(origin, cfg.corsOrigins)) {
          callback(null, true);
        } else {
          callback(new Error(`CORS origin not allowed: ${origin}`));
        }
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      max: 600,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.path === '/health' || req.path === '/stream',
    }),
  );

  app.get('/api/health', async (_req, res) => {
    const [dbHealth, cacheHealth] = await Promise.all([
      storage.healthCheck(),
      cache.healthCheck(),
    ]);
    const ok = dbHealth.ok && cacheHealth.ok;
    res.status(ok ? 200 : 503).json({
      ok,
      status: ok ? 'ok' : 'degraded',
      service: 'meridian-backend',
      timestamp: new Date().toISOString(),
      db: dbHealth,
      cache: cacheHealth,
      wsClients: realtime.getClientCount(),
      marketStatus: market.getMarketStatus(),
    });
  });

  app.get('/api/stream', (req, res) => {
    realtime.handleSse(req, res);
  });

  app.use('/api/market', createMarketRouter(market));
  app.use('/api/user', createUserRouter(user, cfg));
  app.use('/api/search', createSearchRouter({ storage, smartMoney }));
  app.use('/api', createNewsRouter(news));
  app.use('/api/smart-money', createSmartMoneyRouter(smartMoney));
  app.use('/api/projections', createProjectionsRouter(projections));
  app.use(
    '/api/chat',
    createChatRouter({ chat, market, news, smartMoney, projections }),
  );

  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const message =
        statusCode < 500 && err instanceof Error
          ? err.message
          : cfg.nodeEnv === 'production'
            ? 'Internal server error'
            : err instanceof Error
              ? err.message
              : 'Internal server error';
      res.status(statusCode).json({ error: message });
    },
  );

  return {
    app,
    services,
    realtime,
    wss,

    async bootstrap(): Promise<void> {
      await market.backfillHistory({ years: 5 });
      await Promise.allSettled([
        market.refreshFxRate(),
        market.refreshLiveQuotes(),
        news.pollNewsSources(),
        smartMoney.refreshSmartMoney(),
      ]);
      await user.evaluateAlerts().catch(() => undefined);
    },

    startSchedulers(): MarketSchedulerHandle {
      return startMarketScheduler({
        marketService: market,
        newsService: news,
        smartMoneyService: smartMoney,
        userService: user,
      });
    },

    async close(): Promise<void> {
      await realtime.close();
      wss.close();
      await cache.close();
      await storage.close();
    },
  };
}
