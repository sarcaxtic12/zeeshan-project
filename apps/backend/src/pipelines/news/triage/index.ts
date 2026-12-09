import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_APP_SETTINGS,
  TOP_12_BELLWETHERS,
  normalizeTickerSymbol,
  type AlertEvent,
  type AppSettings,
  type CatalystType,
  type CriticalSeverity,
  type CustomWatchTopic,
  type NewsArticle,
  type NewsTriageRecord,
  type NoiseBlocklistEntry,
  type PendingTriageCard,
  type PortfolioPosition,
  type PriceAnomalyEvent,
  type Quote,
  type Sec8kFilingEvent,
  type TriageFeedbackAction,
  type TriageFeedResponse,
  type TriagePriceContext,
  type WatchlistItem,
  type WsServerMessage,
} from '@meridian/shared';
import {
  buildTargetedTickerGoogleNewsFeed,
  type RawNewsItem,
  type RssNewsAdapter,
} from '../../../adapters/news/index.js';
import {
  GEMINI_CALL_TIMEOUT_MS,
  withGeminiTimeout,
} from '../../../ai/geminiTimeout.js';
import type { GeminiQuotaGovernor } from '../../../ai/quotaGovernor.js';
import {
  Stage3CooldownManager,
  type AlertCooldownRecord,
  type Stage3DispatchDecision,
} from './cooldown.js';
import {
  DEFAULT_NOISE_BLOCKLIST,
  Stage0DedupFilter,
  computeStoryClusterKey,
  extractBlocklistPatternFromFalseAlarm,
  matchesNoiseBlocklist,
} from './dedup.js';
import {
  Stage2GeminiTriageClassifier,
  buildHeuristicTriageResult,
  type GeminiTriageClientLike,
} from './geminiTriage.js';
import {
  preScoreArticleStage1,
  type Stage1PreScoreResult,
} from './preScorer.js';

export * from './dedup.js';
export * from './preScorer.js';
export * from './geminiTriage.js';
export * from './cooldown.js';

const MAX_MEMORY_TRIAGE_RECORDS = 500;

export interface TriageStorageLike {
  upsertTriageRecord?: (record: NewsTriageRecord) => Promise<void> | void;
  getTriageRecords?: (filters?: {
    severity?: CriticalSeverity;
    watchlistOnly?: boolean;
    symbol?: string;
    catalystType?: CatalystType;
    limit?: number;
  }) => Promise<NewsTriageRecord[]> | NewsTriageRecord[];
  getTriageRecordById?: (
    id: string,
  ) => Promise<NewsTriageRecord | null> | NewsTriageRecord | null;
  getAppSettings?: (
    userId?: string,
  ) => Promise<AppSettings | null> | AppSettings | null;
  getWatchlist?: (
    userId?: string,
  ) => Promise<WatchlistItem[]> | WatchlistItem[];
  getPortfolioPositions?: (
    userId?: string,
  ) => Promise<PortfolioPosition[]> | PortfolioPosition[];
  getCustomWatchTopics?: (
    userId?: string,
  ) => Promise<CustomWatchTopic[]> | CustomWatchTopic[];
  getNoiseBlocklist?: () =>
    | Promise<NoiseBlocklistEntry[]>
    | NoiseBlocklistEntry[];
  upsertNoiseBlocklistEntry?: (
    entry: NoiseBlocklistEntry,
  ) => Promise<void> | void;
  getAlertCooldown?: (
    clusterKey: string,
  ) => Promise<AlertCooldownRecord | null> | AlertCooldownRecord | null;
  upsertAlertCooldown?: (record: AlertCooldownRecord) => Promise<void> | void;
  saveAlertEvent?: (event: AlertEvent) => Promise<void> | void;
  getQuote?: (symbol: string) => Promise<Quote | null> | Quote | null;
}

export interface TriageDiscordDispatcherLike {
  dispatchTriageAlert?: (
    record: NewsTriageRecord,
    decision: Stage3DispatchDecision,
  ) => Promise<{ messageId?: string; channelId?: string } | void>;
  sendTestAlert?: () => Promise<{ ok: boolean; messageId?: string; error?: string }>;
}

export interface CriticalNewsTriagePipelineOptions {
  apiKey?: string;
  triageModel?: string;
  fallbackModel?: string;
  debounceMs?: number;
  maxBatchSize?: number;
  timeoutMs?: number;
  skipFreshnessGate?: boolean;
  storage?: TriageStorageLike;
  quotaGovernor?: GeminiQuotaGovernor;
  realtime?: {
    broadcast: (message: WsServerMessage) => void;
  };
  discordDispatcher?: TriageDiscordDispatcherLike;
  rssAdapter?: Pick<RssNewsAdapter, 'fetchSingleFeed'>;
  createGeminiClient?: (apiKey: string) => GeminiTriageClientLike;
}

export interface TriageIngestionItem {
  id?: string;
  title: string;
  snippet?: string;
  url: string;
  source: string;
  publishedAt: string;
  tickers?: string[];
  hintedTickers?: string[];
  isFiling?: boolean;
  secItemCodes?: string[];
}

export interface TriageIngestionSummary {
  evaluated: number;
  droppedStage0: number;
  storedLowStage1: number;
  triagedStage2: number;
  dispatchedDiscord: number;
  records: NewsTriageRecord[];
}

/**
 * Full 3-Stage Zero-Cost Critical News Intelligence Funnel + Anomaly Investigator.
 */
export class CriticalNewsTriagePipeline {
  readonly stage0: Stage0DedupFilter;
  readonly stage2: Stage2GeminiTriageClassifier;
  readonly stage3: Stage3CooldownManager;

  private readonly apiKey?: string;
  private readonly triageModel: string;
  private readonly timeoutMs: number;
  private readonly storage?: TriageStorageLike;
  private readonly quotaGovernor?: GeminiQuotaGovernor;
  private readonly realtime?: {
    broadcast: (message: WsServerMessage) => void;
  };
  private discordDispatcher?: TriageDiscordDispatcherLike;
  private readonly rssAdapter?: Pick<RssNewsAdapter, 'fetchSingleFeed'>;
  private readonly createGeminiClient?: (
    apiKey: string,
  ) => GeminiTriageClientLike;

  private readonly memoryRecords = new Map<string, NewsTriageRecord>();
  private readonly memoryBlocklist = new Map<string, NoiseBlocklistEntry>();

  constructor(options: CriticalNewsTriagePipelineOptions = {}) {
    this.apiKey = options.apiKey?.trim() || undefined;
    this.triageModel = options.triageModel?.trim() || 'gemini-2.5-flash-lite';
    this.timeoutMs = options.timeoutMs ?? GEMINI_CALL_TIMEOUT_MS;
    this.storage = options.storage;
    this.quotaGovernor = options.quotaGovernor;
    this.realtime = options.realtime;
    this.discordDispatcher = options.discordDispatcher;
    this.rssAdapter = options.rssAdapter;
    this.createGeminiClient = options.createGeminiClient;

    this.stage0 = new Stage0DedupFilter({
      skipFreshnessGate: options.skipFreshnessGate ?? false,
    });

    this.stage3 = new Stage3CooldownManager({
      storage: options.storage,
    });

    this.stage2 = new Stage2GeminiTriageClassifier({
      apiKey: this.apiKey,
      triageModel: this.triageModel,
      fallbackModel: options.fallbackModel ?? 'gemini-2.5-flash',
      debounceMs: options.debounceMs ?? 6000,
      maxBatchSize: options.maxBatchSize ?? 6,
      timeoutMs: this.timeoutMs,
      quotaGovernor: this.quotaGovernor,
      createClient: this.createGeminiClient,
      realtime: this.realtime,
      onTriagePending: async (pendingCard) => {
        await this.persistRecord(pendingCard);
      },
      onTriageComplete: async (completedRecord) => {
        await this.persistRecord(completedRecord);
      },
    });
  }

  setDiscordDispatcher(dispatcher: TriageDiscordDispatcherLike): void {
    this.discordDispatcher = dispatcher;
  }

  private setMemoryRecord(record: NewsTriageRecord): void {
    if (this.memoryRecords.has(record.id)) {
      this.memoryRecords.delete(record.id);
    } else if (this.memoryRecords.size >= MAX_MEMORY_TRIAGE_RECORDS) {
      const oldestKey = this.memoryRecords.keys().next().value;
      if (oldestKey !== undefined) {
        this.memoryRecords.delete(oldestKey);
      }
    }
    this.memoryRecords.set(record.id, record);
  }

  private async persistRecord(record: NewsTriageRecord): Promise<void> {
    this.setMemoryRecord(record);
    if (this.storage?.upsertTriageRecord) {
      try {
        await this.storage.upsertTriageRecord(record);
      } catch {
        // Keep in-memory copy
      }
    }
  }

  private async loadOwnerContext(userId?: string): Promise<{
    settings: AppSettings;
    watchlist: WatchlistItem[];
    watchlistSymbols: Set<string>;
    portfolioSymbols: Set<string>;
    customTopics: CustomWatchTopic[];
    customBlocklist: NoiseBlocklistEntry[];
  }> {
    let settings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      updatedAt: new Date().toISOString(),
    };
    let watchlist: WatchlistItem[] = [];
    let portfolioPositions: PortfolioPosition[] = [];
    let customTopics: CustomWatchTopic[] = [];
    let storedBlocklist: NoiseBlocklistEntry[] = [];

    if (this.storage) {
      const [s, w, p, t, b] = await Promise.all([
        Promise.resolve(this.storage.getAppSettings?.(userId)).catch(() => null),
        Promise.resolve(this.storage.getWatchlist?.(userId)).catch(() => []),
        Promise.resolve(this.storage.getPortfolioPositions?.(userId)).catch(
          () => [],
        ),
        Promise.resolve(this.storage.getCustomWatchTopics?.(userId)).catch(
          () => [],
        ),
        Promise.resolve(this.storage.getNoiseBlocklist?.()).catch(() => []),
      ]);
      if (s) settings = s;
      if (Array.isArray(w)) watchlist = w;
      if (Array.isArray(p)) portfolioPositions = p;
      if (Array.isArray(t)) customTopics = t;
      if (Array.isArray(b)) storedBlocklist = b;
    }

    const watchlistSymbols = new Set<string>(
      watchlist.length > 0
        ? watchlist.map((w) => normalizeTickerSymbol(w.symbol))
        : TOP_12_BELLWETHERS,
    );
    const portfolioSymbols = new Set<string>(
      portfolioPositions
        .filter((pos) => pos.shares > 0)
        .map((pos) => normalizeTickerSymbol(pos.symbol)),
    );

    const customBlocklist = [
      ...storedBlocklist,
      ...Array.from(this.memoryBlocklist.values()).filter(
        (m) => !storedBlocklist.some((sb) => sb.pattern === m.pattern),
      ),
    ];

    return {
      settings,
      watchlist,
      watchlistSymbols,
      portfolioSymbols,
      customTopics,
      customBlocklist,
    };
  }

  private async buildPriceContext(
    tickers: readonly string[],
  ): Promise<TriagePriceContext | null> {
    if (!this.storage?.getQuote || tickers.length === 0) return null;
    const primary = tickers[0]!;
    try {
      const quote = await this.storage.getQuote(primary);
      if (!quote || quote.fxRate == null || quote.priceCad == null) return null;
      return {
        symbol: quote.symbol,
        priceUsd: quote.priceUsd,
        priceCad: quote.priceCad,
        dayChangePct: quote.changePct,
        delta15mPct: null,
        relativeVolume:
          quote.avgVolume && quote.avgVolume > 0
            ? Math.round((quote.volume / quote.avgVolume) * 100) / 100
            : null,
        fxRate: quote.fxRate,
        capturedAt: quote.updatedAt,
      };
    } catch {
      return null;
    }
  }

  /**
   * Ingest a batch of newly fetched articles or filings through Stage 0 -> Stage 1 -> Stage 2 -> Stage 3.
   */
  async ingestArticles(
    items: readonly (NewsArticle | TriageIngestionItem)[],
    options: {
      flushImmediately?: boolean;
      skipFreshnessGate?: boolean;
      now?: Date;
    } = {},
  ): Promise<TriageIngestionSummary> {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const ownerCtx = await this.loadOwnerContext();

    let droppedStage0 = 0;
    let storedLowStage1 = 0;
    let triagedStage2 = 0;
    let dispatchedDiscord = 0;

    const stage2Promises: Array<Promise<NewsTriageRecord>> = [];
    const lowRecords: NewsTriageRecord[] = [];

    for (const item of items) {
      const articleId =
        item.id ??
        `art_${crypto
          .createHash('sha256')
          .update(item.url || item.title)
          .digest('hex')
          .slice(0, 16)}`;

      // STAGE 1 Pre-Scorer first tags entities/tickers so Stage 0 clusterKey includes primary ticker
      const preScoreInitial = preScoreArticleStage1(
        {
          title: item.title,
          snippet: item.snippet,
          url: item.url,
          source: item.source,
          publishedAt: item.publishedAt,
          isFiling: 'isFiling' in item ? item.isFiling : undefined,
          secItemCodes: 'secItemCodes' in item ? item.secItemCodes : undefined,
          hintedTickers:
            'hintedTickers' in item
              ? item.hintedTickers
              : 'tickers' in item
                ? item.tickers
                : undefined,
        },
        {
          portfolioSymbols: ownerCtx.portfolioSymbols,
          watchlistSymbols: ownerCtx.watchlistSymbols,
          customWatchTopics: ownerCtx.customTopics,
        },
      );

      // STAGE 0 — Hard Gate, Deduplication & Clickbait Filter
      const stage0Res = this.stage0.evaluate(
        {
          articleId,
          title: item.title,
          snippet: item.snippet,
          url: item.url,
          source: item.source,
          publishedAt: item.publishedAt,
          tickers: preScoreInitial.affectedTickers,
        },
        {
          customBlocklist: ownerCtx.customBlocklist,
          now,
          skipFreshnessGate: options.skipFreshnessGate,
        },
      );

      if (!stage0Res.passed) {
        droppedStage0 += 1;
        continue;
      }

      // Re-evaluate Stage 1 with accurate multi-source corroboration count from Stage 0
      const preScore: Stage1PreScoreResult =
        stage0Res.sourceCount > 1
          ? preScoreArticleStage1(
              {
                title: item.title,
                snippet: item.snippet,
                url: item.url,
                source: item.source,
                publishedAt: item.publishedAt,
                isFiling: 'isFiling' in item ? item.isFiling : undefined,
                secItemCodes:
                  'secItemCodes' in item ? item.secItemCodes : undefined,
                hintedTickers: preScoreInitial.affectedTickers,
                sourceCount: stage0Res.sourceCount,
              },
              {
                portfolioSymbols: ownerCtx.portfolioSymbols,
                watchlistSymbols: ownerCtx.watchlistSymbols,
                customWatchTopics: ownerCtx.customTopics,
              },
            )
          : preScoreInitial;

      // Stage 1 Routing Decision: score < 40 -> Store as LOW/NOISE with 0 Gemini calls!
      if (!preScore.passToStage2) {
        storedLowStage1 += 1;
        const lowRecord: NewsTriageRecord = {
          id: `tr_${crypto.randomBytes(6).toString('hex')}`,
          clusterKey: stage0Res.clusterKey,
          articleId,
          headline: item.title,
          source: item.source,
          url: item.url,
          analysisStatus: 'complete',
          stageReached: 1,
          localScore: preScore.localScore,
          severity: preScore.preliminarySeverity,
          relevancyScore: preScore.relevancyScore,
          surpriseFactor: preScore.surpriseFactor,
          timeHorizon: preScore.timeHorizon,
          sourceCount: stage0Res.sourceCount,
          catalystType: preScore.catalystType,
          impactDirection: preScore.impactDirection,
          confidence: preScore.confidence,
          affectedTickers: preScore.affectedTickers,
          matchedEntities: preScore.matchedEntities,
          whyItMatters: null,
          marketImpactHypothesis: null,
          priceContext: null,
          modelUsed: 'local_scorer',
          dispatchedToDiscord: false,
          userFeedback: null,
          createdAt: nowIso,
        };
        await this.persistRecord(lowRecord);
        lowRecords.push(lowRecord);
        continue;
      }

      // Score >= 40 -> Enqueue into Stage 2 (broadcasts `triage_pending` immediately!)
      const priceContext = await this.buildPriceContext(
        preScore.affectedTickers,
      );

      stage2Promises.push(
        this.stage2.enqueueCandidate(
          {
            articleId,
            clusterKey: stage0Res.clusterKey,
            headline: item.title,
            snippet: item.snippet,
            source: item.source,
            url: item.url,
            publishedAt: item.publishedAt,
            sourceCount: stage0Res.sourceCount,
            sources: stage0Res.sources,
            preScore,
            priceContext,
            now,
          },
          { flushImmediately: false },
        ),
      );
    }

    if (options.flushImmediately ?? true) {
      await this.stage2.flushPendingBatch();
    }

    const stage2Records = await Promise.all(stage2Promises);
    triagedStage2 = stage2Records.length;

    // STAGE 3 — Cooldown, Escalation & Discord Dispatch
    for (const record of stage2Records) {
      const dispatched = await this.runStage3Dispatch(record, ownerCtx, now);
      if (dispatched) {
        dispatchedDiscord += 1;
      }
    }

    return {
      evaluated: items.length,
      droppedStage0,
      storedLowStage1,
      triagedStage2,
      dispatchedDiscord,
      records: [...stage2Records, ...lowRecords],
    };
  }

  /**
   * Ingest an official decoded SEC Form 8-K Material Event directly into the triage funnel.
   */
  async ingestSec8kEvent(
    filing: Sec8kFilingEvent,
    options: { flushImmediately?: boolean; now?: Date } = {},
  ): Promise<NewsTriageRecord | null> {
    const headline = `[SEC Form 8-K] ${filing.companyName} (${filing.symbol}) — Items ${filing.itemCodes.join(', ')}: ${filing.itemLabels.join('; ')}`;
    const summary = await this.ingestArticles(
      [
        {
          id: `8k_${filing.id}`,
          title: headline,
          snippet: filing.summary ?? headline,
          url: filing.edgarUrl,
          source: 'SEC EDGAR 8-K',
          publishedAt: filing.acceptedAt,
          hintedTickers: [filing.symbol],
          isFiling: true,
          secItemCodes: filing.itemCodes,
        },
      ],
      {
        flushImmediately: options.flushImmediately ?? true,
        skipFreshnessGate: true,
        now: options.now,
      },
    );
    return summary.records[0] ?? null;
  }

  /**
   * Vector E — Dynamic Intraday Price & Volume Anomaly Trigger.
   * Immediately checks targeted Google News RSS for the anomalous ticker & its executives;
   * if RSS has not syndicated the reason yet, uses 1 single Gemini Free-Tier call with
   * Google Search Grounding (or deterministic fallback) and dispatches a CRITICAL alert.
   */
  async investigateAnomaly(
    anomaly: PriceAnomalyEvent,
    options: { now?: Date } = {},
  ): Promise<NewsTriageRecord> {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const symbol = normalizeTickerSymbol(anomaly.symbol);
    const ownerCtx = await this.loadOwnerContext();

    // 1. Out-of-band targeted Google News RSS sweep for the anomalous symbol
    let breakingItems: RawNewsItem[] = [];
    if (this.rssAdapter) {
      try {
        const targetedFeed = buildTargetedTickerGoogleNewsFeed(symbol, 2);
        breakingItems = await this.rssAdapter.fetchSingleFeed(targetedFeed);
      } catch {
        breakingItems = [];
      }
    }

    if (breakingItems.length > 0) {
      const ingested = await this.ingestArticles(
        breakingItems.slice(0, 3),
        {
          flushImmediately: true,
          now,
        },
      );
      const highSignal = ingested.records.find(
        (r) => r.severity === 'CRITICAL' || r.severity === 'HIGH',
      );
      if (highSignal) {
        return highSignal;
      }
    }

    // 2. If RSS still shows nothing, run 1 quota-governed Gemini Google Search Grounding query
    const sign = anomaly.pctMove >= 0 ? '+' : '';
    const headline = `${symbol} Intraday Price Anomaly: ${sign}${anomaly.pctMove.toFixed(2)}% in ${anomaly.windowMinutes}m (${anomaly.relativeVolume.toFixed(1)}x rel vol)`;
    const clusterKey = computeStoryClusterKey(headline, [symbol]);
    const triageId =
      anomaly.triageId ?? `tr_anom_${crypto.randomBytes(5).toString('hex')}`;

    let explanation =
      anomaly.explanation ??
      `${symbol} moved ${sign}${anomaly.pctMove.toFixed(2)}% over ${anomaly.windowMinutes} minutes on ${anomaly.relativeVolume.toFixed(1)}x normal relative volume ($${anomaly.priceStartUsd.toFixed(2)} → $${anomaly.priceCurrentUsd.toFixed(2)} USD).`;
    let modelUsed = 'heuristic';

    if (this.apiKey) {
      const check = this.quotaGovernor
        ? await this.quotaGovernor.checkAndConsume('anomaly_search', {
            requests: 1,
          })
        : { allowed: true, model: this.triageModel };

      if (check.allowed) {
        try {
          const client: GeminiTriageClientLike = this.createGeminiClient
            ? this.createGeminiClient(this.apiKey)
            : (new GoogleGenAI({
                apiKey: this.apiKey,
              }) as unknown as GeminiTriageClientLike);

          const searchPrompt = `${symbol} just moved ${sign}${anomaly.pctMove.toFixed(2)}% in ${anomaly.windowMinutes} minutes on ${anomaly.relativeVolume.toFixed(1)}x volume. Find the breaking reason right now in 2 factual sentences.`;
          const res = await withGeminiTimeout(
            (abortSignal) =>
              client.models.generateContent({
                model: check.model,
                contents: searchPrompt,
                config: {
                  tools: [{ googleSearch: {} }],
                  temperature: 0.2,
                  maxOutputTokens: 240,
                  abortSignal,
                },
              }),
            this.timeoutMs,
          );
          if (res.text && res.text.trim().length > 10) {
            explanation = res.text.trim();
            modelUsed = check.model;
          }
        } catch {
          // Keep deterministic explanation
        }
      }
    }

    const quote = await Promise.resolve(
      this.storage?.getQuote?.(symbol),
    ).catch(() => null);
    const fxRate =
      quote &&
      typeof quote.fxRate === 'number' &&
      Number.isFinite(quote.fxRate) &&
      quote.fxRate > 0
        ? quote.fxRate
        : null;
    const priceContext: TriagePriceContext | null =
      fxRate !== null
        ? {
            symbol,
            priceUsd: anomaly.priceCurrentUsd,
            priceCad: Math.round(anomaly.priceCurrentUsd * fxRate * 100) / 100,
            dayChangePct: quote?.changePct ?? anomaly.pctMove,
            delta15mPct: anomaly.pctMove,
            relativeVolume: anomaly.relativeVolume,
            fxRate,
            capturedAt: anomaly.detectedAt,
          }
        : null;

    const record: NewsTriageRecord = {
      id: triageId,
      clusterKey,
      articleId: `anom_${anomaly.id}`,
      headline,
      source: 'Meridian Anomaly Detector',
      url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
      analysisStatus: 'complete',
      stageReached: modelUsed === 'heuristic' ? 3 : 2,
      localScore: 92,
      severity: 'CRITICAL',
      relevancyScore: ownerCtx.portfolioSymbols.has(symbol)
        ? 98
        : ownerCtx.watchlistSymbols.has(symbol)
          ? 92
          : 85,
      surpriseFactor: 'genuine_surprise',
      timeHorizon: 'intraday',
      sourceCount: 1,
      catalystType: 'price_anomaly',
      impactDirection: anomaly.direction === 'up' ? 'bullish' : 'bearish',
      confidence: 0.9,
      affectedTickers: [symbol],
      matchedEntities: [`${symbol} (${sign}${anomaly.pctMove.toFixed(2)}% / ${anomaly.relativeVolume.toFixed(1)}x vol)`],
      whyItMatters: explanation,
      marketImpactHypothesis: `Intraday ${anomaly.triggeredBy.replace(/_/g, ' ')} breakout`,
      priceContext,
      modelUsed,
      dispatchedToDiscord: false,
      userFeedback: null,
      createdAt: nowIso,
    };

    await this.persistRecord(record);
    this.realtime?.broadcast({
      type: 'triage_complete',
      timestamp: nowIso,
      data: record,
    });

    await this.runStage3Dispatch(record, ownerCtx, now);
    return record;
  }

  private async runStage3Dispatch(
    record: NewsTriageRecord,
    ownerCtx: Awaited<ReturnType<CriticalNewsTriagePipeline['loadOwnerContext']>>,
    now: Date,
  ): Promise<boolean> {
    const decision = await this.stage3.evaluateAndRecord(record, {
      settings: ownerCtx.settings,
      watchlist: ownerCtx.watchlist,
      portfolioSymbols: ownerCtx.portfolioSymbols,
      now,
    });

    if (!decision.shouldDispatch) {
      return false;
    }

    let discordResult: { messageId?: string; channelId?: string } | void =
      undefined;
    if (this.discordDispatcher?.dispatchTriageAlert) {
      try {
        discordResult = await this.discordDispatcher.dispatchTriageAlert(
          record,
          decision,
        );
      } catch {
        // Discord outage should never break local alerting
      }
    }

    record.dispatchedToDiscord = true;
    await this.persistRecord(record);

    const primarySymbol = record.affectedTickers[0] ?? 'MARKET';
    const alertEvent: AlertEvent = {
      id: `alt_${crypto.randomBytes(6).toString('hex')}`,
      ruleId: null,
      triageId: record.id,
      symbol: primarySymbol,
      severity:
        record.severity === 'CRITICAL'
          ? 'CRITICAL'
          : record.severity === 'HIGH'
            ? 'HIGH'
            : 'MEDIUM',
      title: record.headline,
      body: record.whyItMatters ?? record.headline,
      discordMessageId: discordResult?.messageId ?? null,
      discordChannelId: discordResult?.channelId ?? null,
      isRead: false,
      triggeredAt: now.toISOString(),
    };

    if (this.storage?.saveAlertEvent) {
      try {
        await this.storage.saveAlertEvent(alertEvent);
      } catch {
        // Ignore persistence error
      }
    }

    this.realtime?.broadcast({
      type: 'alert',
      timestamp: alertEvent.triggeredAt,
      data: alertEvent,
    });

    return true;
  }

  async getTriageFeed(filters?: {
    severity?: CriticalSeverity;
    watchlistOnly?: boolean;
    symbol?: string;
    catalystType?: CatalystType;
    limit?: number;
    userId?: string;
  }): Promise<TriageFeedResponse> {
    const nowIso = new Date().toISOString();
    const limit = Math.max(1, Math.min(200, filters?.limit ?? 50));
    const ownerCtx = await this.loadOwnerContext(filters?.userId);
    const trackedSet = new Set<string>([
      ...ownerCtx.portfolioSymbols,
      ...ownerCtx.watchlistSymbols,
    ]);

    let records: NewsTriageRecord[] = [];
    if (this.storage?.getTriageRecords) {
      try {
        records = await this.storage.getTriageRecords(filters);
      } catch {
        records = Array.from(this.memoryRecords.values());
      }
    } else {
      records = Array.from(this.memoryRecords.values());
    }

    // Merge any in-memory pending/complete records not yet in storage snapshot
    const byId = new Map<string, NewsTriageRecord>();
    for (const r of records) byId.set(r.id, r);
    for (const r of this.memoryRecords.values()) {
      if (!byId.has(r.id)) byId.set(r.id, r);
    }

    let list = Array.from(byId.values());

    if (filters?.severity) {
      if (filters.severity === 'HIGH') {
        list = list.filter(
          (r) => r.severity === 'CRITICAL' || r.severity === 'HIGH',
        );
      } else {
        list = list.filter((r) => r.severity === filters.severity);
      }
    } else {
      list = list.filter((r) => r.severity !== 'NOISE');
    }

    if (filters?.catalystType) {
      list = list.filter((r) => r.catalystType === filters.catalystType);
    }

    if (filters?.symbol) {
      const sym = normalizeTickerSymbol(filters.symbol);
      list = list.filter((r) =>
        r.affectedTickers.some((t) => normalizeTickerSymbol(t) === sym),
      );
    }

    if (filters?.watchlistOnly) {
      list = list.filter((r) =>
        r.affectedTickers.some((t) => trackedSet.has(normalizeTickerSymbol(t))),
      );
    }

    // Order with pending analysis cards & owner's tracked portfolio/watchlist first, then newest
    list.sort((a, b) => {
      if (a.analysisStatus === 'pending' && b.analysisStatus !== 'pending') {
        return -1;
      }
      if (b.analysisStatus === 'pending' && a.analysisStatus !== 'pending') {
        return 1;
      }
      const aTracked = a.affectedTickers.some((t) =>
        ownerCtx.portfolioSymbols.has(normalizeTickerSymbol(t)),
      )
        ? 2
        : a.affectedTickers.some((t) =>
              trackedSet.has(normalizeTickerSymbol(t)),
            )
          ? 1
          : 0;
      const bTracked = b.affectedTickers.some((t) =>
        ownerCtx.portfolioSymbols.has(normalizeTickerSymbol(t)),
      )
        ? 2
        : b.affectedTickers.some((t) =>
              trackedSet.has(normalizeTickerSymbol(t)),
            )
          ? 1
          : 0;
      if (aTracked !== bTracked) {
        return bTracked - aTracked;
      }
      return b.createdAt.localeCompare(a.createdAt);
    });

    return {
      items: list.slice(0, limit),
      provenance: 'live',
      asOf: nowIso,
      updatedAt: nowIso,
    };
  }

  async getTriageById(id: string): Promise<NewsTriageRecord | null> {
    const inMem = this.memoryRecords.get(id);
    if (inMem) return inMem;
    if (this.storage?.getTriageRecordById) {
      try {
        return await this.storage.getTriageRecordById(id);
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Handle user feedback from either the Web UI (`POST /api/triage/:id/feedback`) or
   * Discord buttons (`[🔕 Mute Story 6h]` / `[🚫 False Alarm (Train Filter)]`).
   */
  async submitFeedback(
    triageIdOrClusterKey: string,
    action: TriageFeedbackAction,
    now: Date = new Date(),
  ): Promise<{
    record: NewsTriageRecord | null;
    blocklistEntry?: NoiseBlocklistEntry;
    cooldown?: AlertCooldownRecord;
  }> {
    let record = await this.getTriageById(triageIdOrClusterKey);
    if (!record) {
      // Also allow looking up by clusterKey (for Discord `triage:mute:<clusterKey>`)
      for (const r of this.memoryRecords.values()) {
        if (r.clusterKey === triageIdOrClusterKey) {
          record = r;
          break;
        }
      }
    }

    const clusterKey = record?.clusterKey ?? triageIdOrClusterKey;

    if (action === 'useful') {
      if (record) {
        record.userFeedback = 'useful';
        await this.persistRecord(record);
      }
      return { record };
    }

    if (action === 'mute_6h') {
      const cooldown = await this.stage3.muteCluster(clusterKey, 6, now);
      if (record) {
        record.userFeedback = 'muted';
        await this.persistRecord(record);
      }
      return { record, cooldown };
    }

    // action === 'false_alarm' -> Train noise_blocklist & mute cluster
    const cooldown = await this.stage3.muteCluster(clusterKey, 24, now);
    let blocklistEntry: NoiseBlocklistEntry | undefined;

    if (record) {
      record.userFeedback = 'false_alarm';
      record.severity = 'NOISE';
      await this.persistRecord(record);

      const extracted = extractBlocklistPatternFromFalseAlarm(record);
      blocklistEntry = {
        id: `blk_${crypto.randomBytes(5).toString('hex')}`,
        kind: extracted.kind,
        pattern: extracted.pattern,
        reason: extracted.reason,
        hitCount: 1,
        createdAt: now.toISOString(),
      };
      this.memoryBlocklist.set(blocklistEntry.id, blocklistEntry);
      if (this.storage?.upsertNoiseBlocklistEntry) {
        try {
          await this.storage.upsertNoiseBlocklistEntry(blocklistEntry);
        } catch {
          // Keep in memory
        }
      }

      this.realtime?.broadcast({
        type: 'state_sync',
        timestamp: now.toISOString(),
        domain: 'noise_blocklist',
      });
    }

    return { record, blocklistEntry, cooldown };
  }

  async flushPendingBatch(): Promise<NewsTriageRecord[]> {
    return this.stage2.flushPendingBatch();
  }
}

export function createTriagePipeline(
  options?: CriticalNewsTriagePipelineOptions,
): CriticalNewsTriagePipeline {
  return new CriticalNewsTriagePipeline(options);
}
