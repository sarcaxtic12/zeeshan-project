import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { WebSocketServer } from 'ws';
import {
  APP_BUILD_SHA,
  APP_MIN_SUPPORTED_VERSION,
  APP_RELEASED_AT,
  APP_RELEASE_TYPE,
  APP_VERSION,
  getReleaseInfo,
  normalizeTickerSymbol,
  type FeedFreshnessEntry,
  type GeminiQuotaBucket,
  type NewsTriageRecord,
  type Sec8kFilingEvent,
  type UserAccount,
} from '@meridian/shared';
import { createFxAdapter, type FxAdapter } from './adapters/fx/index.js';
import {
  createMarketDataAdapter,
  type MarketDataAdapter,
} from './adapters/market/index.js';
import { RssNewsAdapter } from './adapters/news/index.js';
import {
  createGeminiQuotaGovernor,
  type QuotaStorageLike,
  type QuotaUsageAggregateRow,
} from './ai/quotaGovernor.js';
import { config as defaultConfig, type AppConfig } from './config.js';
import { createDiscordBotService } from './discord/bot.js';
import {
  startMarketScheduler,
  type MarketSchedulerHandle,
} from './pipelines/market/scheduler.js';
import {
  createCalendarService,
  createMarketService,
} from './pipelines/market/service.js';
import { createNewsService } from './pipelines/news/service.js';
import {
  createTriagePipeline,
  type TriageStorageLike,
} from './pipelines/news/triage/index.js';
import { createSmartMoneyService } from './pipelines/smart-money/service.js';
import {
  createRealtimeHub,
  type RealtimeHubController,
} from './realtime/hub.js';
import { createCalendarRouter } from './routes/calendar.js';
import { createMacroRouter } from './routes/macro.js';
import { createMarketRouter } from './routes/market.js';
import { createNewsRouter } from './routes/news.js';
import { createAdminRouter } from './routes/admin.js';
import {
  SESSION_COOKIE_NAME,
  createApprovalGateMiddleware,
  createAuthRouter,
  createSessionMiddleware,
  hashSessionToken,
} from './routes/auth.js';
import {
  createAccessGateMiddleware,
  createOwnerRouter,
  isRequestUnlocked,
} from './routes/owner.js';
import {
  classifyRequestOrigin,
  getRequestClientIp,
  parseCookies,
} from './utils/security.js';
import { createSearchRouter } from './routes/search.js';
import {
  collectServerHealthMetrics,
  createServerRouter,
} from './routes/server.js';
import { createSmartMoneyRouter } from './routes/smartMoney.js';
import { createTriageRouter } from './routes/triage.js';
import { HostHealthService } from './services/hostHealthService.js';
import { createOwnerStateService } from './services/ownerStateService.js';
import { createCache, createStorage } from './storage/index.js';
import type {
  AppServices,
  CacheAdapter,
  DiscordBotService,
  MarketService,
  QuotaGovernor,
  StorageAdapter,
  TriageService,
} from './types/container.js';

export interface CreateAppOptions {
  config?: AppConfig;
  storage?: StorageAdapter;
  cache?: CacheAdapter;
  wss?: WebSocketServer;
  marketAdapter?: MarketDataAdapter;
  fxAdapter?: FxAdapter;
  disableLiveNetwork?: boolean;
  disableDiscord?: boolean;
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

export function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: readonly string[],
  publicBaseUrl?: string,
): boolean {
  if (!origin) return true;
  if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
    return true;
  }
  const hasPublicBaseUrl = Boolean(publicBaseUrl && publicBaseUrl.trim().length > 0);
  if (hasPublicBaseUrl) {
    try {
      const expectedOrigin = new URL(publicBaseUrl!).origin.toLowerCase();
      const requestOrigin = new URL(origin).origin.toLowerCase();
      if (requestOrigin === expectedOrigin) {
        return true;
      }
    } catch {
      // Ignore malformed origin or publicBaseUrl
    }
  }
  if (
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:') ||
    origin === 'http://localhost' ||
    origin === 'https://localhost' ||
    /^https?:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(?::\d+)?$/i.test(
      origin,
    ) ||
    /^https?:\/\/[a-z0-9-]+\.(local|lan|home)(?::\d+)?$/i.test(origin) ||
    (!hasPublicBaseUrl &&
      /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net(?::\d+)?$/i.test(origin))
  ) {
    return true;
  }
  return false;
}

function createFeedFreshnessTracker() {
  const feeds = new Map<string, FeedFreshnessEntry>();
  const ensure = (name: string): FeedFreshnessEntry => {
    let entry = feeds.get(name);
    if (!entry) {
      entry = {
        name,
        lastSuccessAt: null,
        lastErrorAt: null,
        lastErrorMessage: null,
        consecutiveErrors: 0,
        status: 'unavailable',
      };
      feeds.set(name, entry);
    }
    return entry;
  };

  // Pre-seed known feeds so dashboard shows structured entries immediately
  for (const name of ['quotes', 'macro', 'fx', 'news', 'sec_edgar']) {
    ensure(name);
  }

  return {
    recordSuccess(name: string): void {
      const entry = ensure(name);
      entry.lastSuccessAt = new Date().toISOString();
      entry.lastErrorMessage = null;
      entry.consecutiveErrors = 0;
      entry.status = 'healthy';
    },
    recordError(name: string, err: unknown): void {
      const entry = ensure(name);
      entry.lastErrorAt = new Date().toISOString();
      entry.lastErrorMessage =
        err instanceof Error ? err.message.slice(0, 200) : String(err);
      entry.consecutiveErrors += 1;
      entry.status = entry.lastSuccessAt ? 'degraded' : 'unavailable';
    },
    snapshot(): FeedFreshnessEntry[] {
      return Array.from(feeds.values()).map((e) => ({ ...e }));
    },
  };
}

export type WebSocketUpgradeAuthResult =
  | { allowed: true; user: UserAccount | null }
  | {
      allowed: false;
      statusCode: 401 | 403;
      reason: string;
      code: string;
    };

export async function authorizeWebSocketUpgrade(
  req: IncomingMessage,
  cfg: AppConfig,
  storage: StorageAdapter,
): Promise<WebSocketUpgradeAuthResult> {
  if (!isOriginAllowed(req.headers.origin, cfg.corsOrigins, cfg.publicBaseUrl)) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Forbidden',
      code: 'ORIGIN_NOT_ALLOWED',
    };
  }

  const origin = classifyRequestOrigin(req);
  if (!isRequestUnlocked(req, cfg)) {
    void storage
      .recordActivityLog({
        eventType: 'access_blocked',
        userId: null,
        username: null,
        ip: getRequestClientIp(req),
        route: 'WS /ws',
        statusCode: 401,
        metadata: { reason: 'LOCKED', accessContext: origin.accessContext },
      })
      .catch(() => {});
    return {
      allowed: false,
      statusCode: 401,
      reason: 'Unauthorized',
      code: 'LOCKED',
    };
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
  const rawHeader = req.headers['x-meridian-session'];
  const headerToken =
    typeof rawHeader === 'string'
      ? rawHeader.trim()
      : Array.isArray(rawHeader) && typeof rawHeader[0] === 'string'
        ? rawHeader[0].trim()
        : '';
  const rawToken = cookieToken || headerToken || '';

  let user: UserAccount | null = null;
  if (rawToken) {
    user = await storage.getSessionUser(hashSessionToken(rawToken));
  }

  if (user && user.status !== 'approved') {
    const code =
      user.status === 'suspended' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_PENDING';
    void storage
      .recordActivityLog({
        eventType: 'access_blocked',
        userId: user.id,
        username: user.username,
        ip: getRequestClientIp(req),
        route: 'WS /ws',
        statusCode: 403,
        metadata: { reason: code, status: user.status },
      })
      .catch(() => {});
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Forbidden',
      code,
    };
  }

  if (origin.accessContext === 'remote' && !user) {
    void storage
      .recordActivityLog({
        eventType: 'access_blocked',
        userId: null,
        username: null,
        ip: getRequestClientIp(req),
        route: 'WS /ws',
        statusCode: 401,
        metadata: {
          reason: 'AUTH_REQUIRED',
          accessContext: origin.accessContext,
        },
      })
      .catch(() => {});
    return {
      allowed: false,
      statusCode: 401,
      reason: 'Unauthorized',
      code: 'AUTH_REQUIRED',
    };
  }

  return { allowed: true, user };
}

export async function createApp(
  options?: CreateAppOptions,
): Promise<CreatedApp> {
  const cfg = options?.config ?? defaultConfig;
  const storage = options?.storage ?? createStorage(cfg);
  await storage.init();
  await storage.syncConfiguredAdmin(cfg.adminUsername);
  await storage.reconcileStalePendingTriageRows?.();

  const cache = options?.cache ?? createCache(cfg);
  const wss =
    options?.wss ??
    new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const realtime = createRealtimeHub(wss, cache);
  const feedTracker = createFeedFreshnessTracker();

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

  // 1. Gemini Quota Governor (backed by SQLite ledger)
  const quotaStorageBridge: QuotaStorageLike = {
    recordGeminiQuotaUsage: async (entry) => {
      await storage.recordGeminiQuotaUsage(entry);
    },
    getGeminiQuotaUsageByDate: async (datePt) => {
      const rows = await storage.getGeminiQuotaUsageForDate(datePt);
      const aggMap = new Map<string, QuotaUsageAggregateRow>();
      for (const row of rows) {
        const key = `${row.bucket}::${row.model}`;
        let agg = aggMap.get(key);
        if (!agg) {
          agg = {
            bucket: row.bucket,
            model: row.model,
            requests: 0,
            promptTokens: 0,
            outputTokens: 0,
            rateLimitErrors: 0,
          };
          aggMap.set(key, agg);
        }
        agg.requests += row.requests;
        agg.promptTokens += row.promptTokens;
        agg.outputTokens += row.outputTokens;
        if (row.hadRateLimitError) {
          agg.rateLimitErrors += 1;
        }
      }
      return Array.from(aggMap.values());
    },
    getGeminiQuotaRpmCount: async (sinceMinuteBucket) => {
      const sinceIso = sinceMinuteBucket.includes('T')
        ? `${sinceMinuteBucket}:00.000Z`
        : sinceMinuteBucket;
      return storage.getGeminiQuotaRequestsSince(sinceIso);
    },
  };

  const geminiQuotaGovernor = createGeminiQuotaGovernor({
    config: {
      triageModel: cfg.gemini.triageModel,
      dailyCapTriage: cfg.gemini.dailyCapTriage,
      maxRpm: cfg.gemini.maxRpm,
    },
    storage: quotaStorageBridge,
    realtime,
  });

  const quotaGovernor: QuotaGovernor = {
    getStatus: () => geminiQuotaGovernor.getQuotaStatus(),
    canMakeRequest: async (bucket: GeminiQuotaBucket) => {
      const status = await geminiQuotaGovernor.getQuotaStatus();
      const check = geminiQuotaGovernor.canExecute(bucket);
      return {
        allowed: check.allowed,
        reason: check.reason,
        status: check.status ?? status,
      };
    },
    recordRequest: (input) =>
      geminiQuotaGovernor.recordUsage({
        bucket: input.bucket,
        model: input.model,
        requests: input.hadRateLimitError ? 0 : 1,
        promptTokens: input.promptTokens ?? 0,
        outputTokens: input.outputTokens ?? 0,
        hadRateLimitError: Boolean(input.hadRateLimitError),
      }),
  };

  // 2. Single-Owner State Service (deferred market ref to break circular dep)
  let marketRef: MarketService | undefined;
  let discordBotRef:
    | ReturnType<typeof createDiscordBotService>
    | undefined;

  const ownerState = createOwnerStateService({
    storage,
    realtime,
    getMarketService: () => marketRef,
  });

  // 3. Critical News Triage Pipeline (3-stage funnel + live pending/complete WS pulse)
  const triageStorageBridge: TriageStorageLike = {
    upsertTriageRecord: (record) => storage.upsertTriageRecord(record),
    getTriageRecords: async (filters) =>
      storage.getTriageFeed({
        severity: filters?.severity,
        symbol: filters?.symbol,
        catalystType: filters?.catalystType,
        limit: filters?.limit,
      }),
    getTriageRecordById: (id) => storage.getTriageRecordById(id),
    getAppSettings: (userId) => storage.getAppSettings(userId),
    getWatchlist: (userId) => storage.getWatchlist(userId),
    getPortfolioPositions: (userId) => storage.getPortfolioPositions(userId),
    getCustomWatchTopics: (userId) => storage.getCustomWatchTopics(userId),
    getNoiseBlocklist: () => storage.getNoiseBlocklist(),
    upsertNoiseBlocklistEntry: async (entry) => {
      await storage.upsertNoiseBlocklistEntry(entry);
    },
    getAlertCooldown: (clusterKey) => storage.getAlertCooldown(clusterKey),
    upsertAlertCooldown: (record) =>
      storage.upsertAlertCooldown({
        ...record,
        mutedUntil: record.mutedUntil ?? null,
      }),
    saveAlertEvent: (event) => storage.saveAlertEvent(event),
    getQuote: (symbol) => storage.getQuote(symbol),
  };

  const triagePipeline = createTriagePipeline({
    apiKey: cfg.gemini.apiKey,
    triageModel: cfg.gemini.triageModel,
    storage: triageStorageBridge,
    quotaGovernor: geminiQuotaGovernor,
    realtime,
    rssAdapter: options?.disableLiveNetwork
      ? undefined
      : new RssNewsAdapter(cfg),
    discordDispatcher: {
      dispatchTriageAlert: async (record) => {
        if (!discordBotRef) return undefined;
        const result = await discordBotRef.dispatchTriageAlert(record);
        return result.sent
          ? { messageId: result.messageId, channelId: result.channelId }
          : undefined;
      },
      sendTestAlert: async () => {
        if (!discordBotRef) {
          return { ok: false, error: 'Discord bot is not configured.' };
        }
        const res = await discordBotRef.sendTestAlert();
        return {
          ok: res.ok,
          messageId: res.messageId,
          error: res.ok ? undefined : res.message,
        };
      },
    },
  });

  const triage: TriageService = {
    getFeed: async (filters) => {
      if (Array.isArray(filters?.severity) && filters.severity.length > 0) {
        const all = await triagePipeline.getTriageFeed({
          watchlistOnly: filters.watchlistOnly,
          symbol: filters.symbol,
          catalystType: filters.catalystType,
          limit: Math.max(filters.limit ?? 50, 100),
          userId: filters.userId,
        });
        const sevSet = new Set(filters.severity);
        return {
          ...all,
          items: all.items
            .filter((item) => sevSet.has(item.severity))
            .slice(0, filters.limit ?? 50),
        };
      }
      return triagePipeline.getTriageFeed({
        severity: Array.isArray(filters?.severity)
          ? filters.severity[0]
          : filters?.severity,
        watchlistOnly: filters?.watchlistOnly,
        symbol: filters?.symbol,
        catalystType: filters?.catalystType,
        limit: filters?.limit,
        userId: filters?.userId,
      });
    },
    ingestArticles: async (articles) => {
      const summary = await triagePipeline.ingestArticles(articles);
      return summary.records;
    },
    ingestSec8kEvents: async (events: readonly Sec8kFilingEvent[]) => {
      const records: NewsTriageRecord[] = [];
      for (const ev of events) {
        const rec = await triagePipeline.ingestSec8kEvent(ev);
        if (rec) records.push(rec);
        if (discordBotRef) {
          void discordBotRef.dispatchSec8kAlert(ev).catch(() => {});
        }
      }
      return records;
    },
    ingestPriceAnomaly: async (anomaly) => {
      const record = await triagePipeline.investigateAnomaly(anomaly);
      if (discordBotRef) {
        void discordBotRef.dispatchAnomalyAlert(anomaly).catch(() => {});
      }
      return record;
    },
    submitFeedback: async (triageId, action) => {
      const res = await triagePipeline.submitFeedback(triageId, action);
      return {
        record: res.record,
        mutedUntil: res.cooldown?.mutedUntil ?? undefined,
        addedBlocklistPattern: res.blocklistEntry?.pattern,
      };
    },
    flushPendingBatch: () => triagePipeline.flushPendingBatch(),
  };

  // 4. Market, Calendar, News, Smart Money Services
  const market = createMarketService({
    storage,
    cache,
    realtime,
    config: cfg,
    ownerState,
    marketAdapter,
    fxAdapter,
    onAnomalyDetected: async (anomaly) => {
      await triage.ingestPriceAnomaly?.(anomaly);
    },
  });
  marketRef = market;

  const calendar = createCalendarService({
    storage,
    ownerState,
  });

  const news = createNewsService({
    storage,
    cache,
    realtime,
    config: cfg,
    quotaGovernor: geminiQuotaGovernor,
    autoSeed: false,
    onNewArticles: async (articles) => {
      if (articles.length > 0) {
        await triage.ingestArticles(articles);
      }
      await ownerState.evaluateAlerts();
    },
  });

  const smartMoney = createSmartMoneyService({
    storage,
    cache,
    realtime,
    newsService: news,
    ownerState,
    triageService: triage,
    config: cfg,
  });

  // 5. Server Health Collector (shared by REST + Discord /health + Watchdog)
  const getServerHealth = () =>
    collectServerHealthMetrics({
      config: cfg,
      storage,
      ownerState,
      quotaGovernor,
      discord: discordService,
      getFeedFreshness: () => feedTracker.snapshot(),
    });

  // 6. Bidirectional Discord Bot (gracefully disabled if DISCORD_BOT_TOKEN is blank)
  const discordBot = createDiscordBotService({
    discordConfig: options?.disableDiscord
      ? {}
      : {
          botToken: cfg.discord.botToken,
          guildId: cfg.discord.guildId,
          ownerUserId: cfg.discord.ownerUserId,
          channelCritical: cfg.discord.channelCritical,
          channelWatchlist: cfg.discord.channelWatchlist,
          channelFilings: cfg.discord.channelFilings,
          channelHealth: cfg.discord.channelHealth,
          publicBaseUrl: cfg.publicBaseUrl,
        },
    getSettings: () => ownerState.getSettings(),
    getWatchlist: () => ownerState.getWatchlist(),
    addWatchlistTicker: async (input) => {
      const added = await ownerState.addWatchlistTicker({
        symbol: input.symbol,
        alertSensitivity: input.alertSensitivity ?? 'normal',
        notes: input.notes ?? null,
        isCustom: true,
      });
      return added.item;
    },
    removeWatchlistTicker: async (symbol) => {
      const before = await ownerState.getWatchlist();
      const canonical = normalizeTickerSymbol(symbol);
      const existed = before.some(
        (w) => normalizeTickerSymbol(w.symbol) === canonical,
      );
      if (existed) {
        await ownerState.removeWatchlistTicker(canonical);
      }
      return existed;
    },
    addCustomWatchTopic: (input) =>
      ownerState.addCustomWatchTopic({
        query: input.query,
        linkedTickers: input.linkedTickers,
        severityBoost: input.severityBoost ?? 15,
        enabled: true,
      }),
    getPortfolioPositions: () => storage.getPortfolioPositions(),
    getPortfolioSummary: () => ownerState.getPortfolio(),
    upsertPortfolioPosition: async (input) => {
      const summary = await ownerState.upsertPortfolioPosition({
        symbol: input.symbol,
        shares: input.shares,
        avgCost: input.avgCost,
        costCurrency: input.costCurrency ?? 'USD',
        notes: input.notes ?? null,
      });
      const canonical = normalizeTickerSymbol(input.symbol);
      const found = summary.positions.find(
        (p) => p.position.symbol === canonical,
      )?.position;
      if (!found) {
        throw new Error(`Failed to persist position for ${canonical}`);
      }
      return found;
    },
    removePortfolioPosition: async (symbol) => {
      const before = await storage.getPortfolioPositions();
      const canonical = normalizeTickerSymbol(symbol);
      const existed = before.some(
        (p) => normalizeTickerSymbol(p.symbol) === canonical,
      );
      if (existed) {
        await ownerState.deletePortfolioPosition(canonical);
      }
      return existed;
    },
    getQuote: (symbol) => market.getQuote(symbol),
    getFxRate: () => market.getFxRate(),
    getHistoryBars: async (symbol, days = 30) => {
      const range = days <= 5 ? '5D' : days <= 35 ? '1M' : '6M';
      const hist = await market.getHistory(symbol, range);
      return hist.bars.slice(-Math.max(days, 10));
    },
    getCatalystMarkers: async (symbol) => {
      const hist = await market.getHistory(symbol, '1M');
      return hist.catalysts ?? [];
    },
    getLatestHeadline: async (symbol) => {
      const feed = await news.getTickerNews(symbol, 1);
      const rep = feed.clusters[0]?.representativeArticle;
      if (!rep) return null;
      return {
        title: rep.title,
        source: rep.source,
        url: rep.url,
        publishedAt: rep.publishedAt,
      };
    },
    getTriageById: (id) => triagePipeline.getTriageById(id),
    getRecentTriage: async (opts) => {
      const feed = await triage.getFeed({
        symbol: opts?.symbol,
        limit: opts?.limit ?? 20,
      });
      if (!opts?.sinceIso) return feed.items;
      const sinceMs = Date.parse(opts.sinceIso);
      return feed.items.filter((i) => Date.parse(i.createdAt) >= sinceMs);
    },
    getRecentSec8k: (symbol, limit = 5) =>
      smartMoney.getRecent8kEvents({ symbol, limit }),
    muteStoryCluster: async (clusterKey, durationHours = 6) => {
      const res = await triagePipeline.submitFeedback(clusterKey, 'mute_6h');
      const mutedUntil =
        res.cooldown?.mutedUntil ??
        new Date(Date.now() + durationHours * 3_600_000).toISOString();
      return { clusterKey, mutedUntil };
    },
    recordTriageFeedback: async (triageId, action) => {
      const res = await triagePipeline.submitFeedback(triageId, action);
      return {
        triage: res.record,
        blocklistEntry: res.blocklistEntry ?? null,
      };
    },
    addNoiseBlocklistPattern: (input) =>
      ownerState.addNoiseBlocklistEntry({
        kind: input.kind,
        pattern: input.pattern,
        reason: input.reason ?? null,
      }),
    getServerHealth,
    broadcastStateSync: (domain) => {
      realtime.broadcast({
        type: 'state_sync',
        timestamp: new Date().toISOString(),
        domain,
      });
    },
  });
  discordBotRef = discordBot;

  const discordService: DiscordBotService & {
    isEnabled: () => boolean;
    sendBackupNotification: (info: {
      filename: string;
      sizeBytes: number;
    }) => Promise<unknown>;
  } = {
    start: () => discordBot.start(),
    stop: () => discordBot.stop(),
    isEnabled: () => discordBot.isEnabled(),
    isConnected: () => discordBot.isConnected(),
    getLatencyMs: () => discordBot.getLatencyMs(),
    dispatchTriageAlert: (record) => discordBot.dispatchTriageAlert(record),
    dispatchSec8kAlert: (event) => discordBot.dispatchSec8kAlert(event),
    dispatchAnomalyAlert: (anomaly) =>
      discordBot.dispatchAnomalyAlert(anomaly),
    sendBackupNotification: (info) => discordBot.sendBackupNotification(info),
    sendTestAlert: async () => {
      const res = await discordBot.sendTestAlert();
      return {
        ok: res.ok,
        channelId: res.channelId,
        messageId: res.messageId,
        error: res.ok ? undefined : res.message,
      };
    },
  };

  const services: AppServices = {
    config: cfg,
    storage,
    cache,
    realtime,
    ownerState,
    market,
    calendar,
    news,
    triage,
    smartMoney,
    quotaGovernor,
    discord: discordService,
  };

  // 7. Express Application & Middleware
  const app = express();
  app.set('trust proxy', 'loopback');

  app.use(
    helmet({
      crossOriginResourcePolicy: false,
      crossOriginOpenerPolicy: false,
      contentSecurityPolicy: false,
      hsts: false,
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (isOriginAllowed(origin, cfg.corsOrigins, cfg.publicBaseUrl)) {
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
      discordConnected: discordService.isConnected(),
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

  const hostHealth = new HostHealthService();

  // Mount V2 REST Routers
  app.use(
    '/api/auth',
    createAuthRouter({ storage, config: cfg, realtimeHub: realtime }),
  );
  app.use(
    '/api/admin',
    createAdminRouter({
      storage,
      config: cfg,
      realtimeHub: realtime,
      hostHealth,
      getServerHealth,
      onBackupCreated: (info) => discordService.sendBackupNotification(info),
    }),
  );
  app.use(
    '/api/server',
    createServerRouter({
      config: cfg,
      storage,
      ownerState,
      quotaGovernor,
      discord: discordService,
      getFeedFreshness: () => feedTracker.snapshot(),
    }),
  );
  app.use('/api/market', createMarketRouter(market));
  app.use('/api/macro', createMacroRouter(market));
  app.use('/api/calendar', createCalendarRouter(calendar));
  app.use('/api/triage', createTriageRouter({ triage, discord: discordService }));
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

  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const message =
        statusCode < 500 && err instanceof Error
          ? err.message
          : 'Internal server error';
      if (statusCode >= 500) {
        console.error('[meridian-backend] unhandled error:', err);
      }
      res.status(statusCode).json({ error: message });
    },
  );

  // 8. Bootstrap & Adaptive 3-Regime Schedulers
  const bootstrap = async (): Promise<void> => {
    if (options?.disableLiveNetwork) {
      await calendar.syncEarningsCalendar().catch(() => {});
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

  const startSchedulers = (): MarketSchedulerHandle => {
    return startMarketScheduler({
      marketService: market,
      storage,
      ownerState,
      calendarService: calendar,
      newsService: news,
      smartMoneyService: smartMoney,
      feedTracker,
    });
  };

  const close = async (): Promise<void> => {
    await discordService.stop().catch(() => {});
    await realtime.close().catch(() => {});
    await cache.close().catch(() => {});
    await storage.close().catch(() => {});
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
