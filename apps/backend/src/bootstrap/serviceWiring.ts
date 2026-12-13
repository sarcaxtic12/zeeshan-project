import type { WebSocketServer } from 'ws';
import type {
  FeedFreshnessEntry,
  GeminiQuotaBucket,
  NewsTriageRecord,
  Sec8kFilingEvent,
  ServerHealthMetrics,
} from '@meridian/shared';
import { createFxAdapter, type FxAdapter } from '../adapters/fx/index.js';
import {
  createMarketDataAdapter,
  type MarketDataAdapter,
} from '../adapters/market/index.js';
import { RssNewsAdapter } from '../adapters/news/index.js';
import {
  createGeminiQuotaGovernor,
  type QuotaStorageLike,
  type QuotaUsageAggregateRow,
} from '../ai/quotaGovernor.js';
import type { AppConfig } from '../config.js';
import {
  createCalendarService,
  createMarketService,
} from '../pipelines/market/service.js';
import { createNewsService } from '../pipelines/news/service.js';
import {
  createTriagePipeline,
  type TriageStorageLike,
} from '../pipelines/news/triage/index.js';
import { createSmartMoneyService } from '../pipelines/smart-money/service.js';
import {
  createRealtimeHub,
  type RealtimeHubController,
} from '../realtime/hub.js';
import { collectServerHealthMetrics } from '../routes/server.js';
import { HostHealthService } from '../services/hostHealthService.js';
import { createOwnerStateService } from '../services/ownerStateService.js';
import {
  createVerificationPoller,
  type VerificationPoller,
} from '../engine/ingest/poller.js';
import { seedExposureGraph } from '../engine/market/exposureMapper.js';
import { SqliteStorage } from '../storage/sqlite.js';
import type { NewsEngineRepo } from '../storage/repos/newsEngineRepo.js';
import { createCache, createStorage } from '../storage/index.js';
import type {
  AppServices,
  CacheAdapter,
  MarketService,
  QuotaGovernor,
  StorageAdapter,
  TriageService,
} from '../types/container.js';
import { createWebSocketServer } from './realtimeUpgrade.js';

export interface FeedFreshnessTracker {
  recordSuccess(name: string): void;
  recordError(name: string, err: unknown): void;
  snapshot(): FeedFreshnessEntry[];
}

export function createFeedFreshnessTracker(): FeedFreshnessTracker {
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

export interface WireServicesOptions {
  config: AppConfig;
  storage?: StorageAdapter;
  cache?: CacheAdapter;
  wss?: WebSocketServer;
  marketAdapter?: MarketDataAdapter;
  fxAdapter?: FxAdapter;
  disableLiveNetwork?: boolean;
}

export interface WiredServices {
  services: AppServices;
  realtime: RealtimeHubController;
  wss: WebSocketServer;
  feedTracker: FeedFreshnessTracker;
  hostHealth: HostHealthService;
  getServerHealth: () => Promise<ServerHealthMetrics>;
  newsEngineRepo: NewsEngineRepo | null;
  verificationPoller: VerificationPoller | null;
  getFeedCircuits: () => import('@meridian/shared').FeedCircuitStatus[];
}

export async function wireServices(
  options: WireServicesOptions,
): Promise<WiredServices> {
  const cfg = options.config;
  const storage = options.storage ?? createStorage(cfg);
  await storage.init();
  await storage.syncConfiguredAdmin(cfg.adminUsername);
  await storage.reconcileStalePendingTriageRows?.();

  const cache = options.cache ?? createCache(cfg);
  const wss = options.wss ?? createWebSocketServer();
  const realtime = createRealtimeHub(wss, cache, { storage });
  const feedTracker = createFeedFreshnessTracker();

  const marketAdapter =
    options.marketAdapter ??
    createMarketDataAdapter(cfg, {
      disableLiveNetwork: options.disableLiveNetwork,
    });
  const fxAdapter =
    options.fxAdapter ??
    createFxAdapter({
      disableLiveNetwork: options.disableLiveNetwork,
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

  // 2. Owner State Service
  let marketRef: MarketService | undefined;
  const ownerState = createOwnerStateService({
    storage,
    realtime,
    getMarketService: () => marketRef,
  });

  // 3. Critical News Triage Pipeline (in-app alerts + WS/SSE)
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
    rssAdapter: options.disableLiveNetwork ? undefined : new RssNewsAdapter(cfg),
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
      }
      return records;
    },
    ingestPriceAnomaly: async (anomaly) =>
      triagePipeline.investigateAnomaly(anomaly),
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

  // 4. Market, Calendar, News, Smart Money & Host Health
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

  const hostHealth = new HostHealthService(cfg.hostHelperSocket);

  const newsEngineRepo =
    storage instanceof SqliteStorage ? storage.newsEngine : null;
  let verificationPoller: VerificationPoller | null = null;
  if (newsEngineRepo) {
    seedExposureGraph(newsEngineRepo);
    verificationPoller = createVerificationPoller({
      repo: newsEngineRepo,
      secUserAgent: cfg.secUserAgent,
      finnhubApiKey: cfg.finnhubApiKey,
      disableLiveNetwork: options.disableLiveNetwork,
      onFeedHealthChange: (circuits) => {
        realtime.broadcast({
          type: 'feed_health',
          timestamp: new Date().toISOString(),
          data: circuits,
        });
      },
    });
    verificationPoller.seedSources();
  }

  const getFeedCircuits = () =>
    verificationPoller ? verificationPoller.getCircuits() : [];

  const getServerHealth = () =>
    collectServerHealthMetrics({
      config: cfg,
      storage,
      ownerState,
      quotaGovernor,
      getFeedFreshness: () => feedTracker.snapshot(),
      getFeedCircuits,
    });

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
  };

  return {
    services,
    realtime,
    wss,
    feedTracker,
    hostHealth,
    getServerHealth,
    newsEngineRepo,
    verificationPoller,
    getFeedCircuits,
  };
}
