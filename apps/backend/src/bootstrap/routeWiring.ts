import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import {
  APP_BUILD_SHA,
  APP_MIN_SUPPORTED_VERSION,
  APP_RELEASED_AT,
  APP_RELEASE_TYPE,
  APP_VERSION,
  getReleaseInfo,
} from '@meridian/shared';
import { createAccountRouter } from '../routes/account.js';
import { createAdminRouter } from '../routes/admin.js';
import {
  createApprovalGateMiddleware,
  createAuthRouter,
  createSessionMiddleware,
} from '../routes/auth.js';
import { createCalendarRouter } from '../routes/calendar.js';
import { createMacroRouter } from '../routes/macro.js';
import { createMarketRouter } from '../routes/market.js';
import { createNewsRouter } from '../routes/news.js';
import {
  createAccessGateMiddleware,
  createOwnerRouter,
} from '../routes/owner.js';
import { createSearchRouter } from '../routes/search.js';
import { createServerRouter } from '../routes/server.js';
import { createSmartMoneyRouter } from '../routes/smartMoney.js';
import { createTriageRouter } from '../routes/triage.js';
import { createVerifyRouter } from '../routes/verify.js';
import type { WiredServices } from './serviceWiring.js';

export function mountRoutes(app: Express, wired: WiredServices): void {
  const {
    services,
    realtime,
    feedTracker,
    hostHealth,
    getServerHealth,
    newsEngineRepo,
    getFeedCircuits,
  } = wired;
  const {
    config: cfg,
    storage,
    cache,
    ownerState,
    market,
    calendar,
    news,
    triage,
    smartMoney,
    quotaGovernor,
  } = services;

  // Optional remote passphrase access gate (enforced on Funnel/remote traffic; bypassed on direct LAN/loopback)
  app.use('/api', createAccessGateMiddleware(cfg, storage));

  // Resolve DB-backed HttpOnly session (req.user)
  app.use('/api', createSessionMiddleware(storage));

  // Enforce approval status for signed-in users & require auth for remote traffic
  app.use('/api', createApprovalGateMiddleware(cfg, storage));

  // Public health probe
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
      version: APP_VERSION,
      releaseType: APP_RELEASE_TYPE,
      minSupportedVersion: APP_MIN_SUPPORTED_VERSION,
      buildSha: APP_BUILD_SHA,
      releasedAt: APP_RELEASED_AT,
      uptimeSec: Math.round(process.uptime()),
      dbOk: dbHealth.ok,
      timestamp: new Date().toISOString(),
      db: dbHealth,
      cache: cacheHealth,
      wsClients: realtime.getClientCount(),
      marketStatus: market.getMarketStatus(),
    });
  });

  // Public release manifest & version-gate metadata
  app.get('/api/release', (_req, res) => {
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, max-age=0',
    );
    res.setHeader('Pragma', 'no-cache');
    res.json(getReleaseInfo());
  });

  // SSE Realtime fallback stream
  app.get('/api/stream', (req, res) => {
    realtime.handleSse(req, res);
  });

  // Mount V2 REST Routers
  app.use(
    '/api/auth',
    createAuthRouter({ storage, config: cfg, realtimeHub: realtime }),
  );
  app.use(
    '/api',
    createAccountRouter({ storage, config: cfg, realtimeHub: realtime }),
  );
  app.use(
    '/api/admin',
    createAdminRouter({
      storage,
      config: cfg,
      realtimeHub: realtime,
      hostHealth,
      getServerHealth,
    }),
  );
  app.use(
    '/api/server',
    createServerRouter({
      config: cfg,
      storage,
      ownerState,
      quotaGovernor,
      getFeedFreshness: () => feedTracker.snapshot(),
      getFeedCircuits,
    }),
  );
  if (newsEngineRepo) {
    app.use(
      '/api',
      createVerifyRouter({
        repo: newsEngineRepo,
        storage,
        getFeedCircuits,
        embedModel: cfg.embedModel,
        disableLiveNetwork: cfg.nodeEnv === 'test',
      }),
    );
  }
  app.use('/api/market', createMarketRouter(market));
  app.use('/api/macro', createMacroRouter(market));
  app.use('/api/calendar', createCalendarRouter(calendar));
  app.use('/api/triage', createTriageRouter({ triage }));
  app.use('/api/smart-money', createSmartMoneyRouter(smartMoney));
  app.use('/api/search', createSearchRouter({ storage, smartMoney }));
  app.use('/api', createOwnerRouter({ config: cfg, ownerState, storage }));
  app.use('/api', createNewsRouter(news, { fmpApiKey: cfg.fmpApiKey }));

  // Ensure unknown /api/* paths return clean JSON 404 (never SPA HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Single-Process Static PWA Delivery (`apps/web/dist`)
  const webDistDir = path.resolve(cfg.repoRoot, 'apps', 'web', 'dist');
  const webIndexHtml = path.join(webDistDir, 'index.html');
  if (cfg.serveStaticWeb && fs.existsSync(webIndexHtml)) {
    const assetsDir = path.join(webDistDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use(
        '/assets',
        express.static(assetsDir, {
          immutable: true,
          maxAge: '1y',
        }),
      );
    }
    app.use(
      express.static(webDistDir, {
        index: false,
        maxAge: '10m',
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest' ||
            base === 'index.html'
          ) {
            res.setHeader(
              'Cache-Control',
              'no-store, no-cache, must-revalidate, max-age=0',
            );
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader(
        'Cache-Control',
        'no-store, no-cache, must-revalidate, max-age=0',
      );
      res.sendFile(webIndexHtml);
    });
  }
}
