import crypto from 'node:crypto';
import {
  getTickerProfile,
  type AnalystConsensus,
  type NewsArticle,
  type NewsCluster,
  type SentimentLabel,
  type SentimentResponse,
  type SocialSentimentBreakdown,
  type ImpactTag,
} from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import type {
  CacheAdapter,
  NewsService,
  RealtimeHub,
  StorageAdapter,
} from '../../types/container.js';
import {
  createNewsAggregator,
  getCuratedFallbackEventReactions,
  type NewsSourceAggregator,
  type RawNewsItem,
} from '../../adapters/news/index.js';
import {
  LiveSocialSentimentAdapter,
  buildFallbackSocialBreakdowns,
} from '../../adapters/news/social.js';
import type { SocialSentimentAdapter } from '../../adapters/news/types.js';
import { clusterArticles } from './dedup.js';
import {
  buildSentimentResponse,
  classifyImpactTag,
  clampScore,
  round4,
  scoreFinancialSentiment,
  scoreToLabel,
} from './sentiment.js';
import {
  createGeminiTickerDisambiguator,
  tagArticle,
  type GeminiDisambiguator,
} from './tagger.js';

export class TickerNotFoundError extends Error {
  readonly statusCode = 404;
  constructor(symbol: string) {
    super(`Unknown ticker symbol: ${symbol}`);
    this.name = 'TickerNotFoundError';
  }
}

export interface NewsServiceDeps {
  storage: StorageAdapter;
  cache: CacheAdapter;
  realtime: RealtimeHub;
  config: AppConfig;
  onNewArticles?: (articles: NewsArticle[]) => Promise<void>;
  aggregator?: NewsSourceAggregator;
  socialAdapter?: SocialSentimentAdapter;
  geminiDisambiguator?: GeminiDisambiguator | null;
  autoSeed?: boolean;
}

export interface NewsServiceExtended extends NewsService {
  getNewCount(sinceIso?: string, ticker?: string): Promise<number>;
  getArticleById(
    id: string,
  ): Promise<{ article: NewsArticle; cluster: NewsCluster } | null>;
}

function normalizeTickerInput(symbol?: string): string | undefined {
  if (!symbol) return undefined;
  const trimmed = symbol.trim().toUpperCase();
  if (!trimmed) return undefined;
  if (trimmed === 'BRK-B') return 'BRK.B';
  if (trimmed === 'SPX' || trimmed === 'SP500' || trimmed === 'SPY') return '^GSPC';
  return trimmed;
}

function generateArticleId(item: Pick<RawNewsItem, 'url' | 'source' | 'title'>): string {
  const basis = item.url.trim().toLowerCase() || `${item.source}|${item.title}`.toLowerCase();
  const digest = crypto.createHash('sha256').update(basis).digest('hex').slice(0, 20);
  return `art_${digest}`;
}

function consensusToAnalystBreakdown(
  consensus: AnalystConsensus,
  now: Date,
): SocialSentimentBreakdown {
  const buy = consensus.buyCount;
  const hold = consensus.holdCount;
  const sell = consensus.sellCount;
  const total = buy + hold + sell;
  if (total <= 0) {
    return {
      source: 'Analyst',
      score: 0,
      label: 'neutral',
      bullishPct: 34,
      neutralPct: 33,
      bearishPct: 33,
      mentionCount: consensus.totalAnalysts,
      updatedAt: consensus.updatedAt || now.toISOString(),
    };
  }
  const weighted = (buy * 0.75 + hold * 0 + sell * -0.75) / total;
  const score = round4(clampScore(weighted));
  const bullishPct = Math.round((buy / total) * 100);
  const bearishPct = Math.round((sell / total) * 100);
  const neutralPct = Math.max(0, 100 - bullishPct - bearishPct);

  return {
    source: 'Analyst',
    score,
    label: scoreToLabel(score),
    bullishPct,
    neutralPct,
    bearishPct,
    mentionCount: Math.max(total, consensus.totalAnalysts),
    updatedAt: consensus.updatedAt || now.toISOString(),
  };
}

export function createNewsService(deps: NewsServiceDeps): NewsServiceExtended {
  const aggregator = deps.aggregator ?? createNewsAggregator(deps.config);
  const socialAdapter =
    deps.socialAdapter ?? new LiveSocialSentimentAdapter(deps.config);
  const geminiDisambiguator =
    deps.geminiDisambiguator !== undefined
      ? deps.geminiDisambiguator
      : createGeminiTickerDisambiguator(deps.config);
  const autoSeed = deps.autoSeed ?? true;

  let seedPromise: Promise<void> | null = null;
  let activePollPromise: Promise<{
    fetched: number;
    inserted: number;
    newClusters: NewsCluster[];
  }> | null = null;

  async function ensureSeeded(): Promise<void> {
    if (!autoSeed) return;
    if (seedPromise) {
      await seedPromise;
      return;
    }

    const existing = await deps.storage.getNewsArticles({ limit: 1, offset: 0 });
    if (existing.total > 0) return;

    seedPromise = (async () => {
      try {
        await pollNewsSources();
      } finally {
        seedPromise = null;
      }
    })();

    await seedPromise;
  }

  async function enrichRawItems(items: readonly RawNewsItem[]): Promise<NewsArticle[]> {
    const byId = new Map<string, RawNewsItem>();
    for (const item of items) {
      if (!item.title || !item.url) continue;
      const id = generateArticleId(item);
      const prev = byId.get(id);
      if (!prev || item.snippet.length > prev.snippet.length) {
        byId.set(id, item);
      }
    }

    const articles: NewsArticle[] = [];
    for (const [id, item] of byId.entries()) {
      const tagResult = await tagArticle(item, {
        config: deps.config,
        geminiDisambiguator,
      });

      const sentimentResult = scoreFinancialSentiment(
        `${item.title}. ${item.snippet}`,
        item.hintedSentiment,
      );

      const impactTag = classifyImpactTag({
        title: item.title,
        snippet: item.snippet,
        source: item.source,
        isInvestorNews: tagResult.isInvestorNews,
        isFiling: item.isFiling,
        tickers: tagResult.tickers,
      });

      articles.push({
        id,
        title: item.title,
        snippet: item.snippet,
        url: item.url,
        source: item.source,
        publishedAt: item.publishedAt,
        tickers: tagResult.tickers,
        sentiment: sentimentResult.sentiment,
        sentimentScore: sentimentResult.sentimentScore,
        sentimentConfidence: sentimentResult.sentimentConfidence,
        impactTag,
        isInvestorNews: tagResult.isInvestorNews,
        imageUrl: item.imageUrl ?? null,
      });
    }

    return articles;
  }

  async function pollNewsSources(): Promise<{
    fetched: number;
    inserted: number;
    newClusters: NewsCluster[];
  }> {
    if (activePollPromise) {
      return activePollPromise;
    }

    activePollPromise = (async () => {
      try {
        const aggregated = await aggregator.fetchAll();
        const fetched = aggregated.items.length;
        if (fetched === 0) {
          return { fetched: 0, inserted: 0, newClusters: [] };
        }

        const enriched = await enrichRawItems(aggregated.items);
        if (enriched.length === 0) {
          return { fetched, inserted: 0, newClusters: [] };
        }

        const existingSnapshot = await deps.storage.getNewsArticles({
          limit: 600,
          offset: 0,
        });
        const existingIds = new Set(existingSnapshot.articles.map((a) => a.id));

        const newlyFound = enriched.filter((a) => !existingIds.has(a.id));

        // Cluster combined articles so clusterIds remain consistent across outlets
        const mergedForClustering = [
          ...enriched,
          ...existingSnapshot.articles.filter(
            (old) => !enriched.some((e) => e.id === old.id),
          ),
        ];
        const allClusters = clusterArticles(mergedForClustering);
        const clusterIdByArticleId = new Map<string, string>();
        for (const clu of allClusters) {
          for (const art of clu.articles) {
            clusterIdByArticleId.set(art.id, clu.clusterId);
          }
        }

        const enrichedWithCluster = enriched.map((a) => ({
          ...a,
          clusterId: clusterIdByArticleId.get(a.id),
        }));

        const inserted = await deps.storage.upsertNewsArticles(enrichedWithCluster);
        const newArticles =
          newlyFound.length > 0
            ? newlyFound.map((a) => ({
                ...a,
                clusterId: clusterIdByArticleId.get(a.id),
              }))
            : inserted > 0
              ? enrichedWithCluster.slice(0, inserted)
              : [];

        const newClusters =
          newArticles.length > 0 ? clusterArticles(newArticles) : [];

        if (inserted > 0) {
          const affectedTickers = Array.from(
            new Set(newArticles.flatMap((a) => a.tickers)),
          );

          await Promise.allSettled(
            affectedTickers.map((sym) =>
              deps.cache.del(`news:sentiment:${sym}`),
            ),
          );

          if (deps.onNewArticles && newArticles.length > 0) {
            try {
              await deps.onNewArticles(newArticles);
            } catch {
              // Alert hooks should never fail news ingestion
            }
          }

          deps.realtime.broadcast({
            type: 'news_available',
            timestamp: new Date().toISOString(),
            count: newClusters.length > 0 ? newClusters.length : inserted,
            tickers: affectedTickers,
            latestClusters: newClusters.slice(0, 5),
          });
        }

        return {
          fetched,
          inserted,
          newClusters,
        };
      } finally {
        activePollPromise = null;
      }
    })();

    return activePollPromise;
  }

  async function getGlobalFeed(filters?: {
    ticker?: string;
    source?: string;
    sentiment?: SentimentLabel;
    impactTag?: ImpactTag;
    sinceIso?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ clusters: NewsCluster[]; total: number; updatedAt: string }> {
    await ensureSeeded();

    const symbol = normalizeTickerInput(filters?.ticker);
    const limit = Math.max(1, Math.min(100, filters?.limit ?? 25));
    const offset = Math.max(0, filters?.offset ?? 0);

    const { articles } = await deps.storage.getNewsArticles({
      symbol,
      source: filters?.source,
      sentiment: filters?.sentiment,
      impactTag: filters?.impactTag,
      sinceIso: filters?.sinceIso,
      limit: 600,
      offset: 0,
    });

    const clusters = clusterArticles(articles);
    const paged = clusters.slice(offset, offset + limit);

    return {
      clusters: paged,
      total: clusters.length,
      updatedAt: new Date().toISOString(),
    };
  }

  async function getTickerNews(
    symbol: string,
    limit = 25,
  ): Promise<{ clusters: NewsCluster[]; updatedAt: string }> {
    const res = await getGlobalFeed({
      ticker: symbol,
      limit,
      offset: 0,
    });
    return {
      clusters: res.clusters,
      updatedAt: res.updatedAt,
    };
  }

  async function getInvestorNews(
    symbol?: string,
    limit = 25,
  ): Promise<NewsArticle[]> {
    await ensureSeeded();
    const normalized = normalizeTickerInput(symbol);
    const res = await deps.storage.getNewsArticles({
      symbol: normalized,
      isInvestorNews: true,
      limit: Math.max(1, Math.min(100, limit)),
      offset: 0,
    });
    return res.articles;
  }

  async function getNewCount(sinceIso?: string, ticker?: string): Promise<number> {
    await ensureSeeded();
    const normalizedTicker = normalizeTickerInput(ticker);
    const effectiveSince =
      sinceIso ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const { articles } = await deps.storage.getNewsArticles({
      symbol: normalizedTicker,
      sinceIso: effectiveSince,
      limit: 500,
      offset: 0,
    });

    return clusterArticles(articles).length;
  }

  async function getArticleById(
    id: string,
  ): Promise<{ article: NewsArticle; cluster: NewsCluster } | null> {
    await ensureSeeded();
    const { articles } = await deps.storage.getNewsArticles({
      limit: 800,
      offset: 0,
    });
    const clusters = clusterArticles(articles);
    for (const cluster of clusters) {
      const found = cluster.articles.find((a) => a.id === id);
      if (found) {
        return { article: found, cluster };
      }
    }
    return null;
  }

  async function getSentiment(symbol: string): Promise<SentimentResponse> {
    const normalized = normalizeTickerInput(symbol);
    if (!normalized) {
      throw new TickerNotFoundError(symbol);
    }
    const profile = getTickerProfile(normalized);
    if (!profile) {
      throw new TickerNotFoundError(normalized);
    }

    const cacheKey = `news:sentiment:${normalized}`;
    const cached = await deps.cache.get<SentimentResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    await ensureSeeded();
    const now = new Date();
    const fromDate = new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const [articlesRes, bars, liveSocial, analystConsensus] = await Promise.all([
      deps.storage.getNewsArticles({
        symbol: normalized,
        limit: 150,
        offset: 0,
      }),
      deps.storage.getOhlcvBars(normalized, fromDate).catch(() => []),
      socialAdapter
        .fetchSocialSentiment(normalized, profile.name)
        .catch(() => []),
      deps.storage.getAnalystConsensus(normalized).catch(() => null),
    ]);

    const fallbackSocial = buildFallbackSocialBreakdowns(
      normalized,
      articlesRes.articles,
      now,
    );

    const socialBySource = new Map<string, SocialSentimentBreakdown>();
    for (const fb of fallbackSocial) {
      socialBySource.set(fb.source, {
        source: fb.source,
        score: fb.score,
        label: fb.label,
        bullishPct: fb.bullishPct,
        neutralPct: fb.neutralPct,
        bearishPct: fb.bearishPct,
        mentionCount: fb.mentionCount,
        updatedAt: fb.updatedAt,
      });
    }
    for (const live of liveSocial) {
      socialBySource.set(live.source, {
        source: live.source,
        score: live.score,
        label: live.label,
        bullishPct: live.bullishPct,
        neutralPct: live.neutralPct,
        bearishPct: live.bearishPct,
        mentionCount: live.mentionCount,
        updatedAt: live.updatedAt,
      });
    }

    const socialSources = [
      socialBySource.get('Reddit')!,
      socialBySource.get('StockTwits')!,
    ].filter(Boolean);

    const analystBreakdown = analystConsensus
      ? consensusToAnalystBreakdown(analystConsensus, now)
      : undefined;

    const response = buildSentimentResponse({
      symbol: normalized,
      articles: articlesRes.articles,
      socialSources,
      analystBreakdown,
      bars,
      baselinePrice: profile.baselinePrice,
      fallbackEventReactions: getCuratedFallbackEventReactions(
        normalized,
        profile.baselinePrice,
        now,
      ),
      now,
    });

    await deps.storage.saveSentimentSnapshot(response).catch(() => undefined);
    await deps.cache.set(cacheKey, response, 60).catch(() => undefined);

    return response;
  }

  return {
    getGlobalFeed,
    getTickerNews,
    getInvestorNews,
    getSentiment,
    pollNewsSources,
    getNewCount,
    getArticleById,
  };
}
