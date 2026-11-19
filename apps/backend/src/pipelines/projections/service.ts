import {
  convertUsdToCad,
  getTickerProfile,
  type CompanyProfile,
  type NewsCluster,
  type ProjectionsResponse,
} from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import type {
  CacheAdapter,
  MarketService,
  NewsService,
  ProjectionsService,
  StorageAdapter,
} from '../../types/container.js';
import { getAnalystConsensus } from './analyst.js';
import { buildLongTermBands } from './longTerm.js';
import { buildShortTermTrajectory } from './shortTerm.js';

export const PROJECTIONS_DISCLAIMER =
  'Projections are estimates, not financial advice.';

const PROJECTIONS_RESPONSE_TTL_SEC = 60;

export class UnknownSymbolError extends Error {
  public readonly statusCode = 404;

  constructor(symbol: string) {
    super(`Unknown ticker symbol: ${symbol}`);
    this.name = 'UnknownSymbolError';
  }
}

export interface ProjectionsServiceDeps {
  storage: StorageAdapter;
  cache: CacheAdapter;
  marketService: MarketService;
  newsService: NewsService;
  config: AppConfig;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

async function resolveProfile(
  symbol: string,
  storage: StorageAdapter,
): Promise<CompanyProfile | undefined> {
  const staticProfile = getTickerProfile(symbol);
  if (staticProfile) {
    return staticProfile;
  }
  const storedTickers = await storage.getTickers().catch(() => []);
  return storedTickers.find((item) => item.symbol.toUpperCase() === symbol);
}

/**
 * Creates the ProjectionsService combining short-term news/momentum trajectories,
 * 5Y seeded Monte Carlo GBM long-term bands, and Wall Street analyst consensus.
 */
export function createProjectionsService(
  deps: ProjectionsServiceDeps,
): ProjectionsService {
  return {
    async getProjections(rawSymbol: string): Promise<ProjectionsResponse> {
      const symbol = rawSymbol.trim().toUpperCase();
      const profile = await resolveProfile(symbol, deps.storage);
      if (!profile) {
        throw new UnknownSymbolError(symbol);
      }

      const cacheKey = `projections:response:${symbol}`;
      const cached = await deps.cache
        .get<ProjectionsResponse>(cacheKey)
        .catch(() => null);
      if (cached) {
        return {
          ...cached,
          disclaimer: PROJECTIONS_DISCLAIMER,
        };
      }

      const [quoteRes, fxRes, historyRes, newsRes, sentimentRes] =
        await Promise.allSettled([
          deps.marketService.getQuote(symbol),
          deps.marketService.getFxRate(),
          deps.marketService.getHistory(symbol, '5Y'),
          deps.newsService.getTickerNews(symbol, 20),
          deps.newsService.getSentiment(symbol),
        ]);

      const quote =
        quoteRes.status === 'fulfilled' ? quoteRes.value : null;
      const fx = fxRes.status === 'fulfilled' ? fxRes.value : null;
      let bars =
        historyRes.status === 'fulfilled' ? historyRes.value.bars : [];
      if (bars.length === 0) {
        bars = await deps.storage.getOhlcvBars(symbol).catch(() => []);
      }

      let newsClusters: NewsCluster[] =
        newsRes.status === 'fulfilled' ? newsRes.value.clusters : [];
      if (newsClusters.length === 0) {
        const storedNews = await deps.storage
          .getNewsArticles({ symbol, limit: 20 })
          .catch(() => ({ articles: [], total: 0 }));
        newsClusters = storedNews.articles.map((article) => ({
          clusterId: article.clusterId ?? `cluster-${article.id}`,
          representativeArticle: article,
          sourcesCount: 1,
          sources: [article.source],
          articles: [article],
          tickers: article.tickers,
          sentiment: article.sentiment,
          sentimentScore: article.sentimentScore,
          sentimentConfidence: article.sentimentConfidence,
          impactTag: article.impactTag,
          latestPublishedAt: article.publishedAt,
        }));
      }

      const sentiment =
        sentimentRes.status === 'fulfilled' ? sentimentRes.value : null;

      const latestBarClose =
        bars.length > 0 ? bars[bars.length - 1].close : 0;
      const currentPriceUsd =
        quote && Number.isFinite(quote.priceUsd) && quote.priceUsd > 0
          ? quote.priceUsd
          : latestBarClose > 0
            ? latestBarClose
            : profile.baselinePrice;

      const fxRate =
        quote && Number.isFinite(quote.fxRate) && quote.fxRate > 0
          ? quote.fxRate
          : fx && Number.isFinite(fx.rate) && fx.rate > 0
            ? fx.rate
            : 1.385;

      const now = new Date();
      const analystConsensus = await getAnalystConsensus({
        symbol,
        profile,
        currentPriceUsd,
        storage: deps.storage,
        cache: deps.cache,
        config: deps.config,
        now,
      });

      const shortTerm = buildShortTermTrajectory({
        symbol,
        currentPriceUsd,
        fxRate,
        bars,
        quote,
        newsClusters,
        sentiment,
        now,
      });

      const longTermBands = buildLongTermBands({
        symbol,
        currentPriceUsd,
        fxRate,
        bars,
        analystConsensus,
        now,
      });

      const response: ProjectionsResponse = {
        symbol,
        currentPriceUsd: round2(currentPriceUsd),
        currentPriceCad: round2(convertUsdToCad(currentPriceUsd, fxRate)),
        fxRate,
        shortTerm,
        longTermBands,
        analystConsensus,
        methodologyNote:
          'Short-term trajectory blends 5D/20D volatility-adjusted price momentum, relative volume, and news/social sentiment delta. Long-term P10/P50/P90 cones are generated via deterministic seeded Geometric Brownian Motion (1,000 antithetic Monte Carlo paths) calibrated to 5Y historical log-returns and volatility, aligned with Wall Street 12M consensus targets.',
        disclaimer: PROJECTIONS_DISCLAIMER,
        updatedAt: now.toISOString(),
      };

      await deps.cache
        .set(cacheKey, response, PROJECTIONS_RESPONSE_TTL_SEC)
        .catch(() => undefined);

      return response;
    },
  };
}
