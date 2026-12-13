import crypto from 'node:crypto';
import {
  TOP_12_BELLWETHERS,
  getTickerProfile,
  normalizeTickerSymbol,
  type AnalystConsensusSummary,
  type CustomWatchTopic,
  type ImpactTag,
  type NewsArticle,
  type NewsCluster,
  type OhlcvBar,
  type PortfolioPosition,
  type SentimentLabel,
  type SentimentResponse,
  type WatchlistItem,
  type WsServerMessage,
} from '@meridian/shared';
import {
  createNewsAggregator,
  type FeedEtagCacheProvider,
  type NewsAdapterConfigLike,
  type NewsSourceAggregator,
  type RawNewsItem,
} from '../../adapters/news/index.js';
import { fetchFmpAnalystConsensus } from '../../adapters/market/fmpAnalyst.js';
import { LiveSocialSentimentAdapter } from '../../adapters/news/social.js';
import type { SocialSentimentAdapter } from '../../adapters/news/types.js';
import { clusterArticles } from './dedup.js';
import {
  buildSentimentResponse,
  classifyImpactTag,
  scoreFinancialSentiment,
} from './sentiment.js';
import {
  createGeminiTickerDisambiguator,
  tagArticle,
  type GeminiDisambiguator,
  type TaggerConfigLike,
} from './tagger.js';
import type { GeminiQuotaGovernor } from '../../ai/quotaGovernor.js';

export class TickerNotFoundError extends Error {
  readonly statusCode = 404;
  constructor(symbol: string) {
    super(`Unknown ticker symbol: ${symbol}`);
    this.name = 'TickerNotFoundError';
  }
}

export interface NewsStorageLike extends Partial<FeedEtagCacheProvider> {
  upsertNewsArticles(articles: readonly NewsArticle[]): Promise<number>;
  getNewsArticleById?(id: string): Promise<NewsArticle | null>;
  getNewsArticlesByClusterId?(clusterId: string): Promise<NewsArticle[]>;
  getNewsArticles(filters?: {
    symbol?: string;
    source?: string;
    sentiment?: SentimentLabel;
    impactTag?: ImpactTag;
    isInvestorNews?: boolean;
    sinceIso?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ articles: NewsArticle[]; total: number }>;
  getOhlcvBars(
    symbol: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<OhlcvBar[]>;
  saveSentimentSnapshot(snapshot: SentimentResponse): Promise<void>;
  getSentimentSnapshot(symbol: string): Promise<SentimentResponse | null>;
  getWatchlist?: () => Promise<WatchlistItem[]> | WatchlistItem[];
  getPortfolioPositions?: () =>
    | Promise<PortfolioPosition[]>
    | PortfolioPosition[];
  getCustomWatchTopics?: () =>
    | Promise<CustomWatchTopic[]>
    | CustomWatchTopic[];
}

export interface NewsCacheLike {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
}

export interface NewsRealtimeLike {
  broadcast(message: WsServerMessage): void;
}

export interface NewsServiceDeps {
  storage: NewsStorageLike;
  cache: NewsCacheLike;
  realtime: NewsRealtimeLike;
  config: NewsAdapterConfigLike & TaggerConfigLike & { fmpApiKey?: string };
  quotaGovernor?: Pick<
    GeminiQuotaGovernor,
    'checkAndConsume' | 'recordRateLimitError'
  >;
  onNewArticles?: (articles: NewsArticle[]) => Promise<void>;
  aggregator?: NewsSourceAggregator;
  socialAdapter?: SocialSentimentAdapter;
  geminiDisambiguator?: GeminiDisambiguator | null;
  autoSeed?: boolean;
}

export interface NewsServiceExtended {
  getGlobalFeed(filters?: {
    ticker?: string;
    source?: string;
    sentiment?: SentimentLabel;
    impactTag?: ImpactTag;
    sinceIso?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ clusters: NewsCluster[]; total: number; updatedAt: string }>;
  getTickerNews(
    symbol: string,
    limit?: number,
  ): Promise<{ clusters: NewsCluster[]; updatedAt: string }>;
  getInvestorNews(symbol?: string, limit?: number): Promise<NewsArticle[]>;
  getSentiment(symbol: string): Promise<SentimentResponse>;
  getAnalystConsensus(symbol: string): Promise<AnalystConsensusSummary | null>;
  pollNewsSources(options?: {
    tier?: 'tier1_tracked' | 'tier2_broad' | 'all';
  }): Promise<{
    fetched: number;
    inserted: number;
    newClusters: NewsCluster[];
  }>;
  getNewCount(sinceIso?: string, ticker?: string): Promise<number>;
  getArticleById(
    id: string,
  ): Promise<{ article: NewsArticle; cluster: NewsCluster } | null>;
}

function normalizeTickerInput(symbol?: string): string | undefined {
  if (!symbol) return undefined;
  const trimmed = symbol.trim();
  if (!trimmed) return undefined;
  const normalized = normalizeTickerSymbol(trimmed);
  if (normalized === 'SPX' || normalized === 'SP500') return '^GSPC';
  return normalized;
}

function generateArticleId(
  item: Pick<RawNewsItem, 'url' | 'source' | 'title'>,
): string {
  const basis =
    item.url.trim().toLowerCase() ||
    `${item.source}|${item.title}`.toLowerCase();
  const digest = crypto
    .createHash('sha256')
    .update(basis)
    .digest('hex')
    .slice(0, 20);
  return `art_${digest}`;
}

export function createNewsService(deps: NewsServiceDeps): NewsServiceExtended {
  const etagCache: FeedEtagCacheProvider | undefined =
    deps.storage.getFeedEtag && deps.storage.upsertFeedEtag
      ? {
          getFeedEtag: (url) => deps.storage.getFeedEtag!(url),
          upsertFeedEtag: (rec) => deps.storage.upsertFeedEtag!(rec),
        }
      : undefined;

  const aggregator =
    deps.aggregator ??
    createNewsAggregator(deps.config, {
      etagCache,
    });
  const socialAdapter =
    deps.socialAdapter ?? new LiveSocialSentimentAdapter(deps.config);
  const geminiDisambiguator =
    deps.geminiDisambiguator !== undefined
      ? deps.geminiDisambiguator
      : createGeminiTickerDisambiguator(deps.config, {
          quotaGovernor: deps.quotaGovernor,
        });
  const autoSeed = deps.autoSeed ?? true;

  let seedPromise: Promise<void> | null = null;
  let activePollPromise: Promise<{
    fetched: number;
    inserted: number;
    newClusters: NewsCluster[];
  }> | null = null;

  async function resolveActiveUniverse(): Promise<{
    symbols: string[];
    customTopics: CustomWatchTopic[];
  }> {
    const [watchlist, portfolio, topics] = await Promise.all([
      Promise.resolve(deps.storage.getWatchlist?.()).catch(() => []),
      Promise.resolve(deps.storage.getPortfolioPositions?.()).catch(() => []),
      Promise.resolve(deps.storage.getCustomWatchTopics?.()).catch(() => []),
    ]);

    const symbols = Array.from(
      new Set([
        ...TOP_12_BELLWETHERS,
        ...(Array.isArray(watchlist)
          ? watchlist.map((w) => normalizeTickerSymbol(w.symbol))
          : []),
        ...(Array.isArray(portfolio)
          ? portfolio
              .filter((p) => p.shares > 0)
              .map((p) => normalizeTickerSymbol(p.symbol))
          : []),
      ]),
    );

    return {
      symbols,
      customTopics: Array.isArray(topics) ? topics : [],
    };
  }

  async function ensureSeeded(): Promise<void> {
    if (!autoSeed) return;
    if (seedPromise) {
      await seedPromise;
      return;
    }

    const existing = await deps.storage.getNewsArticles({
      limit: 1,
      offset: 0,
    });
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

  async function enrichRawItems(
    items: readonly RawNewsItem[],
    universe: { symbols: string[]; customTopics: CustomWatchTopic[] },
  ): Promise<NewsArticle[]> {
    const byId = new Map<string, RawNewsItem>();
    for (const item of items) {
      if (!item.title || !item.url) continue;
      const id = generateArticleId(item);
      const prev = byId.get(id);
      if (!prev || item.snippet.length > prev.snippet.length) {
        byId.set(id, item);
      }
    }

    const nowIso = new Date().toISOString();
    const articles: NewsArticle[] = [];
    for (const [id, item] of byId.entries()) {
      const tagResult = await tagArticle(item, {
        config: deps.config,
        geminiDisambiguator,
        customTopics: universe.customTopics,
        customSymbols: universe.symbols,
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
        matchedExecutives: tagResult.matchedExecutives,
        matchedSupplyChain: tagResult.matchedSupplyChain,
        matchedRegulatoryMacro: tagResult.matchedRegulatoryMacro,
      });

      articles.push({
        id,
        title: item.title,
        snippet: item.snippet,
        url: item.url,
        source: item.source,
        publishedAt: item.publishedAt,
        tickers: tagResult.tickers,
        matchedEntities:
          tagResult.matchedEntities.length > 0
            ? tagResult.matchedEntities
            : undefined,
        sentiment: sentimentResult.sentiment,
        sentimentScore: sentimentResult.sentimentScore,
        sentimentConfidence: sentimentResult.sentimentConfidence,
        impactTag,
        isInvestorNews: tagResult.isInvestorNews,
        imageUrl: item.imageUrl ?? null,
        provenance: 'live',
        asOf: nowIso,
      });
    }

    return articles;
  }

  async function pollNewsSources(options?: {
    tier?: 'tier1_tracked' | 'tier2_broad' | 'all';
  }): Promise<{
    fetched: number;
    inserted: number;
    newClusters: NewsCluster[];
  }> {
    if (activePollPromise) {
      return activePollPromise;
    }

    activePollPromise = (async () => {
      try {
        const universe = await resolveActiveUniverse();
        const aggregated = await aggregator.fetchAll({
          symbols: universe.symbols,
          customTopics: universe.customTopics,
          tier: options?.tier ?? 'all',
        });
        const fetched = aggregated.items.length;
        if (fetched === 0) {
          return { fetched: 0, inserted: 0, newClusters: [] };
        }

        const enriched = await enrichRawItems(aggregated.items, universe);
        if (enriched.length === 0) {
          return { fetched, inserted: 0, newClusters: [] };
        }

        const existingSnapshot = await deps.storage.getNewsArticles({
          limit: 600,
          offset: 0,
        });
        const existingIds = new Set(
          existingSnapshot.articles.map((a) => a.id),
        );

        const newlyFound = enriched.filter((a) => !existingIds.has(a.id));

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

        const inserted =
          await deps.storage.upsertNewsArticles(enrichedWithCluster);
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
              // Triage / alert hooks should never fail news ingestion
            }
          }

          deps.realtime.broadcast({
            type: 'news',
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

  async function getNewCount(
    sinceIso?: string,
    ticker?: string,
  ): Promise<number> {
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
    if (deps.storage.getNewsArticleById) {
      const article = await deps.storage.getNewsArticleById(id);
      if (!article) return null;
      const clusterPeers =
        article.clusterId && deps.storage.getNewsArticlesByClusterId
          ? await deps.storage.getNewsArticlesByClusterId(article.clusterId)
          : [article];
      const hasSelf = clusterPeers.some((a) => a.id === article.id);
      const articlesForCluster = hasSelf
        ? clusterPeers
        : [article, ...clusterPeers];
      const clusters = clusterArticles(articlesForCluster);
      const matchedCluster =
        clusters.find((c) => c.articles.some((a) => a.id === article.id)) ??
        clusters[0];
      if (!matchedCluster) return null;
      return { article, cluster: matchedCluster };
    }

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

    const [articlesRes, bars, liveSocial] = await Promise.all([
      deps.storage.getNewsArticles({
        symbol: normalized,
        limit: 150,
        offset: 0,
      }),
      deps.storage.getOhlcvBars(normalized, fromDate).catch(() => []),
      socialAdapter
        .fetchSocialSentiment(normalized, profile?.name)
        .catch(() => []),
    ]);

    const response = buildSentimentResponse({
      symbol: normalized,
      articles: articlesRes.articles,
      socialSources: liveSocial,
      bars,
      now,
    });

    await deps.storage.saveSentimentSnapshot(response).catch(() => undefined);
    await deps.cache.set(cacheKey, response, 60).catch(() => undefined);

    return response;
  }

  async function getAnalystConsensus(
    symbol: string,
  ): Promise<AnalystConsensusSummary | null> {
    return fetchFmpAnalystConsensus(symbol, deps.config.fmpApiKey);
  }

  return {
    getGlobalFeed,
    getTickerNews,
    getInvestorNews,
    getSentiment,
    getAnalystConsensus,
    pollNewsSources,
    getNewCount,
    getArticleById,
  };
}
