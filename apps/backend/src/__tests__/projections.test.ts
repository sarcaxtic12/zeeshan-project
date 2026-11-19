import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getTickerProfile,
  type AnalystConsensus,
  type NewsArticle,
  type NewsCluster,
  type OhlcvBar,
  type ProjectionsResponse,
  type Quote,
  type SentimentResponse,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import {
  buildFallbackAnalystConsensus,
  getAnalystConsensus,
} from '../pipelines/projections/analyst.js';
import { buildLongTermBands } from '../pipelines/projections/longTerm.js';
import {
  createProjectionsService,
  PROJECTIONS_DISCLAIMER,
  UnknownSymbolError,
} from '../pipelines/projections/service.js';
import { buildShortTermTrajectory } from '../pipelines/projections/shortTerm.js';
import { createProjectionsRouter } from '../routes/projections.js';
import type {
  CacheAdapter,
  MarketService,
  NewsService,
  StorageAdapter,
} from '../types/container.js';

function makeConfig(overrides?: Partial<AppConfig['providers']>): AppConfig {
  return {
    repoRoot: process.cwd(),
    port: 4000,
    nodeEnv: 'test',
    corsOrigins: ['http://localhost:5173'],
    sqlitePath: ':memory:',
    gemini: {
      modelFast: 'gemini-2.5-flash',
      modelDeep: 'gemini-2.5-pro',
    },
    providers: {
      secEdgarUserAgent: 'MeridianTest/1.0 (test@meridian.local)',
      ...overrides,
    },
    push: {
      vapidSubject: 'mailto:test@meridian.local',
    },
    auth: {
      jwtSecret: 'test-secret',
    },
  };
}

function makeSyntheticBars(
  days = 1260,
  startPrice = 100,
  dailyDrift = 0.0005,
  dailySwing = 0.014,
): OhlcvBar[] {
  const bars: OhlcvBar[] = [];
  let price = startPrice;
  const baseDate = new Date('2021-11-18T21:00:00.000Z');
  for (let i = 0; i < days; i++) {
    const d = new Date(baseDate.getTime() + i * 86_400_000);
    // Skip weekends deterministically
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
      continue;
    }
    const wave = Math.sin(i * 0.37) * dailySwing;
    price = Math.max(5, price * Math.exp(dailyDrift + wave));
    bars.push({
      date: d.toISOString().slice(0, 10),
      timestamp: d.getTime(),
      open: Number((price * 0.995).toFixed(2)),
      high: Number((price * 1.012).toFixed(2)),
      low: Number((price * 0.988).toFixed(2)),
      close: Number(price.toFixed(2)),
      volume: 42_000_000 + (i % 7) * 1_500_000,
    });
  }
  return bars;
}

function makeNewsClusters(
  symbol: string,
  sentiment: 'bullish' | 'bearish',
): NewsCluster[] {
  const score = sentiment === 'bullish' ? 0.72 : -0.68;
  const articles: NewsArticle[] = [
    {
      id: `art-${symbol}-1`,
      title:
        sentiment === 'bullish'
          ? `${symbol} raises Q4 data center guidance after record enterprise demand`
          : `${symbol} cuts Q4 margin guidance amid supply chain headwinds`,
      snippet: 'Management updated quarterly outlook alongside analyst Q&A.',
      url: `https://example.com/news/${symbol.toLowerCase()}-1`,
      source: 'CNBC',
      publishedAt: '2026-11-18T14:30:00.000Z',
      tickers: [symbol],
      sentiment,
      sentimentScore: score,
      sentimentConfidence: 0.9,
      impactTag: 'Guidance',
    },
    {
      id: `art-${symbol}-2`,
      title:
        sentiment === 'bullish'
          ? `Major hyperscalers expand ${symbol} next-gen compute orders`
          : `Regulatory inquiry pressures ${symbol} European licensing revenue`,
      snippet: 'Channel checks indicate shifting near-term order cadence.',
      url: `https://example.com/news/${symbol.toLowerCase()}-2`,
      source: 'MarketWatch',
      publishedAt: '2026-11-17T18:15:00.000Z',
      tickers: [symbol],
      sentiment,
      sentimentScore: score * 0.85,
      sentimentConfidence: 0.82,
      impactTag: sentiment === 'bullish' ? 'Product' : 'Legal',
    },
  ];

  return articles.map((article, idx) => ({
    clusterId: `cluster-${symbol}-${idx}`,
    representativeArticle: article,
    sourcesCount: 2,
    sources: [article.source, 'Yahoo Finance'],
    articles: [article],
    tickers: [symbol],
    sentiment: article.sentiment,
    sentimentScore: article.sentimentScore,
    sentimentConfidence: article.sentimentConfidence,
    impactTag: article.impactTag,
    latestPublishedAt: article.publishedAt,
  }));
}

function createMemoryCache(): CacheAdapter {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (store.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      store.set(key, value);
    },
    async del(key: string) {
      store.delete(key);
    },
    async publish() {
      // noop
    },
    async subscribe() {
      return async () => undefined;
    },
    async healthCheck() {
      return { ok: true, engine: 'memory' as const };
    },
    async close() {
      // noop
    },
  };
}

function createMockStorage(
  overrides?: Partial<StorageAdapter>,
): StorageAdapter {
  const consensusStore = new Map<string, AnalystConsensus>();
  return {
    async init() {},
    async close() {},
    async healthCheck() {
      return { ok: true, engine: 'sqlite', latencyMs: 1 };
    },
    async upsertTickers() {},
    async getTickers() {
      return [];
    },
    async upsertQuotes() {},
    async getQuote() {
      return null;
    },
    async getAllQuotes() {
      return [];
    },
    async upsertFxRate() {},
    async getLatestFxRate() {
      return null;
    },
    async upsertOhlcvBars() {},
    async getOhlcvBars() {
      return [];
    },
    async upsertNewsArticles() {
      return 0;
    },
    async getNewsArticles() {
      return { articles: [], total: 0 };
    },
    async saveSentimentSnapshot() {},
    async getSentimentSnapshot() {
      return null;
    },
    async upsertFunds() {},
    async getFunds() {
      return [];
    },
    async upsertInstitutionalHoldings() {},
    async getInstitutionalHoldingsBySymbol() {
      return [];
    },
    async getInstitutionalHoldingsByFund() {
      return [];
    },
    async upsertInsiderTrades() {},
    async getInsiderTrades() {
      return [];
    },
    async upsertCongressTrades() {},
    async getCongressTrades() {
      return [];
    },
    async upsertAnalystConsensus(consensus) {
      consensusStore.set(consensus.symbol, consensus);
    },
    async getAnalystConsensus(symbol) {
      return consensusStore.get(symbol) ?? null;
    },
    async getOrCreateGuestUser(id) {
      return { id, displayName: 'Guest', isGuest: true };
    },
    async getUserById() {
      return null;
    },
    async getUserByEmail() {
      return null;
    },
    async createUser(input) {
      return { id: input.id, email: input.email, displayName: input.displayName, isGuest: false };
    },
    async getUserSettings() {
      return null;
    },
    async upsertUserSettings() {},
    async getWatchlist() {
      return [];
    },
    async replaceWatchlist() {},
    async getAlertRules() {
      return [];
    },
    async upsertAlertRule() {},
    async deleteAlertRule() {},
    async saveAlertEvent() {},
    async getAlertEvents() {
      return [];
    },
    async markAlertRead() {},
    async savePushSubscription() {},
    async getPushSubscriptions() {
      return [];
    },
    ...overrides,
  };
}

describe('Projections Engine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('longTerm Monte Carlo GBM', () => {
    it('guarantees P10 <= P50 <= P90 across all monthly horizons (0M, 3M, 6M, 12M) in USD and CAD', () => {
      const bars = makeSyntheticBars(1400, 90, 0.0006, 0.018);
      const profile = getTickerProfile('NVDA')!;
      const consensus = buildFallbackAnalystConsensus(
        profile,
        142.5,
        new Date('2026-11-18T20:00:00.000Z'),
      );

      const bands = buildLongTermBands({
        symbol: 'NVDA',
        currentPriceUsd: 142.5,
        fxRate: 1.385,
        bars,
        analystConsensus: consensus,
        now: new Date('2026-11-18T20:00:00.000Z'),
      });

      expect(bands.length).toBe(13);
      expect(bands.map((b) => b.monthsAhead)).toEqual([
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
      ]);

      for (const point of bands) {
        expect(point.p10Usd).toBeGreaterThan(0);
        expect(point.p10Usd).toBeLessThanOrEqual(point.p50Usd);
        expect(point.p50Usd).toBeLessThanOrEqual(point.p90Usd);

        expect(point.p10Cad).toBeGreaterThan(0);
        expect(point.p10Cad).toBeLessThanOrEqual(point.p50Cad);
        expect(point.p50Cad).toBeLessThanOrEqual(point.p90Cad);
      }

      const b3 = bands.find((b) => b.monthsAhead === 3)!;
      const b6 = bands.find((b) => b.monthsAhead === 6)!;
      const b12 = bands.find((b) => b.monthsAhead === 12)!;

      // Uncertainty cone widens over longer horizons
      expect(b6.p90Usd - b6.p10Usd).toBeGreaterThan(b3.p90Usd - b3.p10Usd);
      expect(b12.p90Usd - b12.p10Usd).toBeGreaterThan(b6.p90Usd - b6.p10Usd);

      // Analyst target line aligns cleanly to 12M consensus mean
      expect(b12.analystTargetAvgUsd).toBe(consensus.targetMeanUsd);
    });

    it('is deterministic for the same symbol and inputs and handles empty bars gracefully', () => {
      const now = new Date('2026-11-18T20:00:00.000Z');
      const run1 = buildLongTermBands({
        symbol: 'AAPL',
        currentPriceUsd: 228.4,
        fxRate: 1.39,
        bars: [],
        now,
      });
      const run2 = buildLongTermBands({
        symbol: 'AAPL',
        currentPriceUsd: 228.4,
        fxRate: 1.39,
        bars: [],
        now,
      });

      expect(run1).toEqual(run2);
      expect(run1).toHaveLength(13);
      for (const point of run1) {
        expect(point.p10Usd).toBeLessThanOrEqual(point.p50Usd);
        expect(point.p50Usd).toBeLessThanOrEqual(point.p90Usd);
      }
    });
  });

  describe('shortTerm trajectory & catalyst linking', () => {
    it('projects bullish trajectory with confidence bands and real news catalyst markers', () => {
      const now = new Date('2026-11-18T18:00:00.000Z');
      const bars = makeSyntheticBars(90, 120, 0.004, 0.008);
      const lastClose = bars[bars.length - 1].close;
      const quote: Quote = {
        symbol: 'NVDA',
        priceUsd: Number((lastClose * 1.03).toFixed(2)),
        priceCad: Number((lastClose * 1.03 * 1.385).toFixed(2)),
        changeUsd: 4.1,
        changeCad: 5.68,
        changePct: 3.0,
        previousCloseUsd: lastClose,
        openUsd: lastClose,
        highUsd: lastClose * 1.035,
        lowUsd: lastClose * 0.995,
        volume: 85_000_000,
        avgVolume: 45_000_000,
        fxRate: 1.385,
        updatedAt: now.toISOString(),
        isStale: false,
        source: 'test',
      };
      const clusters = makeNewsClusters('NVDA', 'bullish');
      const sentiment: SentimentResponse = {
        symbol: 'NVDA',
        overallScore: 0.65,
        overallLabel: 'bullish',
        confidence: 0.88,
        mentionCount24h: 120,
        breakdown: [],
        timeline: [
          {
            timestamp: '2026-11-16T16:00:00.000Z',
            date: '2026-11-16',
            sentimentScore: 0.25,
            priceUsd: lastClose * 0.98,
            mentionVolume: 60,
          },
          {
            timestamp: '2026-11-18T16:00:00.000Z',
            date: '2026-11-18',
            sentimentScore: 0.72,
            priceUsd: quote.priceUsd,
            mentionVolume: 120,
          },
        ],
        eventReactions: [],
        disclaimer: PROJECTIONS_DISCLAIMER,
        updatedAt: now.toISOString(),
      };

      const trajectory = buildShortTermTrajectory({
        symbol: 'NVDA',
        currentPriceUsd: quote.priceUsd,
        fxRate: 1.385,
        bars,
        quote,
        newsClusters: clusters,
        sentiment,
        now,
      });

      expect(trajectory.symbol).toBe('NVDA');
      expect(trajectory.horizonDays).toBe(5);
      expect(trajectory.direction).toBe('bullish');
      expect(trajectory.expectedMovePct).toBeGreaterThan(0);
      expect(trajectory.momentumScore).toBeGreaterThan(0);

      const historicalPoints = trajectory.points.filter((p) => p.isHistorical);
      const forwardPoints = trajectory.points.filter((p) => !p.isHistorical);
      expect(historicalPoints.length).toBeGreaterThan(0);
      expect(forwardPoints.length).toBe(11); // Now + 10 half-day steps

      for (const pt of trajectory.points) {
        expect(pt.lowerBandUsd).toBeLessThanOrEqual(pt.projectedPriceUsd);
        expect(pt.projectedPriceUsd).toBeLessThanOrEqual(pt.upperBandUsd);
        expect(pt.lowerBandCad).toBeLessThanOrEqual(pt.projectedPriceCad);
        expect(pt.projectedPriceCad).toBeLessThanOrEqual(pt.upperBandCad);
        if (!pt.isHistorical && pt.label !== 'Now') {
          const day = new Date(pt.timestamp).getUTCDay();
          expect(day).not.toBe(0);
          expect(day).not.toBe(6);
        }
      }

      for (let i = 1; i < forwardPoints.length; i++) {
        expect(Date.parse(forwardPoints[i].timestamp)).toBeGreaterThan(
          Date.parse(forwardPoints[i - 1].timestamp),
        );
      }

      expect(trajectory.catalysts).toHaveLength(2);
      expect(trajectory.catalysts[0]).toMatchObject({
        articleId: 'art-NVDA-1',
        articleTitle: clusters[0].representativeArticle.title,
        articleUrl: clusters[0].representativeArticle.url,
        impactTag: 'Guidance',
        sentiment: 'bullish',
      });
    });

    it('projects bearish trajectory when momentum and news sentiment turn negative', () => {
      const now = new Date('2026-11-18T18:00:00.000Z');
      const bars = makeSyntheticBars(90, 200, -0.005, 0.008);
      const lastClose = bars[bars.length - 1].close;
      const trajectory = buildShortTermTrajectory({
        symbol: 'INTC',
        currentPriceUsd: lastClose * 0.96,
        fxRate: 1.385,
        bars,
        newsClusters: makeNewsClusters('INTC', 'bearish'),
        now,
      });

      expect(trajectory.direction).toBe('bearish');
      expect(trajectory.expectedMovePct).toBeLessThan(0);
      expect(trajectory.catalysts[0]?.articleId).toBe('art-INTC-1');
    });

    it('steps forward points strictly monotonically across weekends when anchored on Saturday', () => {
      const saturday = new Date('2026-11-21T13:00:00.000Z');
      const bars = makeSyntheticBars(60, 150, 0.001, 0.01);
      const trajectory = buildShortTermTrajectory({
        symbol: 'MSFT',
        currentPriceUsd: 424.8,
        fxRate: 1.385,
        bars,
        newsClusters: [],
        now: saturday,
      });

      const forward = trajectory.points.filter((p) => !p.isHistorical);
      expect(forward).toHaveLength(11);
      for (let i = 1; i < forward.length; i++) {
        const ts = Date.parse(forward[i].timestamp);
        const prevTs = Date.parse(forward[i - 1].timestamp);
        expect(ts).toBeGreaterThan(prevTs);
        const day = new Date(ts).getUTCDay();
        expect(day).not.toBe(0);
        expect(day).not.toBe(6);
      }
    });
  });

  describe('analyst consensus bounds & provider adapters', () => {
    it('generates valid target bounds and rating distributions in fallback mode', () => {
      const now = new Date('2026-11-18T18:00:00.000Z');
      for (const sym of ['NVDA', 'KO', 'BRK.B', '^GSPC']) {
        const profile = getTickerProfile(sym)!;
        const consensus = buildFallbackAnalystConsensus(
          profile,
          profile.baselinePrice,
          now,
        );

        expect(consensus.targetLowUsd).toBeLessThanOrEqual(
          consensus.targetMeanUsd,
        );
        expect(consensus.targetMeanUsd).toBeLessThanOrEqual(
          consensus.targetHighUsd,
        );
        expect(consensus.totalAnalysts).toBe(
          consensus.buyCount + consensus.holdCount + consensus.sellCount,
        );
        expect(consensus.totalAnalysts).toBeGreaterThan(0);
        expect(consensus.recentChanges.length).toBeGreaterThan(0);
      }
    });

    it('fetches and normalizes Finnhub analyst targets and ratings when key is configured', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input) => {
          const url = String(input);
          if (url.includes('/stock/price-target')) {
            return new Response(
              JSON.stringify({
                targetLow: 120,
                targetMean: 165,
                targetHigh: 200,
                targetMedian: 162,
              }),
              { status: 200 },
            );
          }
          if (url.includes('/stock/recommendation')) {
            return new Response(
              JSON.stringify([
                {
                  strongBuy: 18,
                  buy: 22,
                  hold: 6,
                  sell: 1,
                  strongSell: 0,
                  period: '2026-11-01',
                },
              ]),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify([
              {
                action: 'upgrade',
                company: 'Goldman Sachs',
                fromGrade: 'Neutral',
                toGrade: 'Buy',
                gradeTime: 1763337600,
              },
            ]),
            { status: 200 },
          );
        });

      const consensus = await getAnalystConsensus({
        symbol: 'NVDA',
        profile: getTickerProfile('NVDA')!,
        currentPriceUsd: 141.5,
        storage: createMockStorage(),
        cache: createMemoryCache(),
        config: makeConfig({ finnhubApiKey: 'demo-finnhub-key' }),
      });

      expect(fetchSpy).toHaveBeenCalled();
      expect(consensus.targetLowUsd).toBe(120);
      expect(consensus.targetMeanUsd).toBe(165);
      expect(consensus.targetHighUsd).toBe(200);
      expect(consensus.buyCount).toBe(40);
      expect(consensus.holdCount).toBe(6);
      expect(consensus.sellCount).toBe(1);
      expect(consensus.totalAnalysts).toBe(47);
      expect(consensus.consensusLabel).toBe('Strong Buy');
      expect(consensus.recentChanges[0]).toMatchObject({
        firm: 'Goldman Sachs',
        action: 'Upgraded',
        ratingFrom: 'Neutral',
        ratingTo: 'Buy',
      });
    });

    it('falls back cleanly when Finnhub returns HTTP 403', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response('Forbidden', { status: 403 }),
      );

      const profile = getTickerProfile('AAPL')!;
      const consensus = await getAnalystConsensus({
        symbol: 'AAPL',
        profile,
        currentPriceUsd: 228.4,
        storage: createMockStorage(),
        cache: createMemoryCache(),
        config: makeConfig({ finnhubApiKey: 'bad-key' }),
      });

      expect(consensus.symbol).toBe('AAPL');
      expect(consensus.targetLowUsd).toBeLessThan(consensus.targetMeanUsd);
      expect(consensus.targetMeanUsd).toBeLessThan(consensus.targetHighUsd);
      expect(consensus.totalAnalysts).toBeGreaterThan(0);
    });

    it('fetches and normalizes FMP analyst consensus when fmpApiKey is configured', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('price-target-consensus')) {
          return new Response(
            JSON.stringify([
              {
                targetLow: 380,
                targetConsensus: 485,
                targetHigh: 550,
                targetMedian: 480,
              },
            ]),
            { status: 200 },
          );
        }
        if (url.includes('upgrades-downgrades-consensus')) {
          return new Response(
            JSON.stringify([
              {
                strongBuy: 16,
                buy: 14,
                hold: 5,
                sell: 1,
                strongSell: 0,
              },
            ]),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify([
            {
              gradingCompany: 'Morgan Stanley',
              previousGrade: 'Equal-Weight',
              newGrade: 'Overweight',
              action: 'upgrade',
              publishedDate: '2026-11-10T12:00:00.000Z',
              priceWhenPosted: 495,
            },
          ]),
          { status: 200 },
        );
      });

      const consensus = await getAnalystConsensus({
        symbol: 'MSFT',
        profile: getTickerProfile('MSFT')!,
        currentPriceUsd: 424.8,
        storage: createMockStorage(),
        cache: createMemoryCache(),
        config: makeConfig({ fmpApiKey: 'demo-fmp-key' }),
      });

      expect(consensus.targetLowUsd).toBe(380);
      expect(consensus.targetMeanUsd).toBe(485);
      expect(consensus.targetHighUsd).toBe(550);
      expect(consensus.buyCount).toBe(30);
      expect(consensus.holdCount).toBe(5);
      expect(consensus.sellCount).toBe(1);
      expect(consensus.recentChanges[0]).toMatchObject({
        firm: 'Morgan Stanley',
        action: 'Upgraded',
        priceTargetUsd: 495,
      });
    });
  });

  describe('service & projections HTTP router', () => {
    function buildServiceDeps() {
      const bars = makeSyntheticBars(1300, 95, 0.0005, 0.015);
      const latestClose = bars[bars.length - 1].close;
      const cache = createMemoryCache();
      const storage = createMockStorage();

      const marketService = {
        async getQuote(symbol: string) {
          const profile = getTickerProfile(symbol);
          if (!profile) return null;
          return {
            symbol,
            priceUsd: profile.symbol === 'NVDA' ? 142.0 : profile.baselinePrice,
            priceCad:
              (profile.symbol === 'NVDA' ? 142.0 : profile.baselinePrice) *
              1.385,
            changeUsd: 1.8,
            changeCad: 2.49,
            changePct: 1.28,
            previousCloseUsd: 140.2,
            openUsd: 140.5,
            highUsd: 143.0,
            lowUsd: 139.8,
            volume: 62_000_000,
            avgVolume: 48_000_000,
            fxRate: 1.385,
            updatedAt: new Date().toISOString(),
            isStale: false,
            source: 'mock',
          };
        },
        async getFxRate() {
          return {
            pair: 'USD/CAD',
            base: 'USD' as const,
            quote: 'CAD' as const,
            rate: 1.385,
            updatedAt: new Date().toISOString(),
            source: 'mock',
            isStale: false,
          };
        },
        async getHistory(symbol: string) {
          return {
            symbol,
            range: '5Y' as const,
            interval: '1d' as const,
            currency: 'USD' as const,
            fxRate: 1.385,
            bars: bars.map((b) => ({
              ...b,
              close: Number((b.close * (142 / latestClose)).toFixed(2)),
            })),
            stats: {
              range: '5Y' as const,
              totalReturnPct: 45,
              cagrPct: 7.8,
              maxDrawdown: null,
              volatilityAnnualizedPct: 28,
              periodHigh: 150,
              periodLow: 70,
              startPrice: 95,
              endPrice: 142,
            },
            drawdowns: [],
            updatedAt: new Date().toISOString(),
          };
        },
      } as unknown as MarketService;

      const newsService = {
        async getTickerNews(symbol: string) {
          return {
            clusters: makeNewsClusters(symbol, 'bullish'),
            updatedAt: new Date().toISOString(),
          };
        },
        async getSentiment(symbol: string) {
          return {
            symbol,
            overallScore: 0.45,
            overallLabel: 'bullish' as const,
            confidence: 0.85,
            mentionCount24h: 84,
            breakdown: [],
            timeline: [],
            eventReactions: [],
            disclaimer: PROJECTIONS_DISCLAIMER,
            updatedAt: new Date().toISOString(),
          };
        },
      } as unknown as NewsService;

      return createProjectionsService({
        storage,
        cache,
        marketService,
        newsService,
        config: makeConfig(),
      });
    }

    it('includes mandatory disclaimer on service response and rejects unknown symbols', async () => {
      const service = buildServiceDeps();
      const result = await service.getProjections('nvda');

      expect(result.symbol).toBe('NVDA');
      expect(result.disclaimer).toBe(
        'Projections are estimates, not financial advice.',
      );
      expect(result.shortTerm.catalysts.length).toBeGreaterThan(0);
      expect(result.longTermBands.length).toBe(13);

      await expect(service.getProjections('NOPE999')).rejects.toBeInstanceOf(
        UnknownSymbolError,
      );
    });

    it('serves GET /api/projections/:symbol including BRK.B and ^GSPC with disclaimer and validates bad inputs', async () => {
      const service = buildServiceDeps();
      const app = express();
      app.use('/api/projections', createProjectionsRouter(service));

      const res = await request(app).get('/api/projections/NVDA');
      expect(res.status).toBe(200);
      const body = res.body as ProjectionsResponse;
      expect(body.symbol).toBe('NVDA');
      expect(body.disclaimer).toBe(
        'Projections are estimates, not financial advice.',
      );
      expect(body.analystConsensus.targetLowUsd).toBeLessThanOrEqual(
        body.analystConsensus.targetMeanUsd,
      );
      expect(body.analystConsensus.targetMeanUsd).toBeLessThanOrEqual(
        body.analystConsensus.targetHighUsd,
      );
      for (const band of body.longTermBands) {
        expect(band.p10Usd).toBeLessThanOrEqual(band.p50Usd);
        expect(band.p50Usd).toBeLessThanOrEqual(band.p90Usd);
      }

      const brkRes = await request(app).get('/api/projections/BRK.B');
      expect(brkRes.status).toBe(200);
      expect(brkRes.body.symbol).toBe('BRK.B');

      const spxRes = await request(app).get('/api/projections/%5EGSPC');
      expect(spxRes.status).toBe(200);
      expect(spxRes.body.symbol).toBe('^GSPC');

      const notFoundRes = await request(app).get('/api/projections/UNKNOWN123');
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.body.disclaimer).toBe(
        'Projections are estimates, not financial advice.',
      );

      const badRes = await request(app).get('/api/projections/bad!sym');
      expect(badRes.status).toBe(400);
      expect(badRes.body.disclaimer).toBe(
        'Projections are estimates, not financial advice.',
      );
    });

    it('falls back to stored news articles when newsService returns no clusters', async () => {
      const storedArticle: NewsArticle = {
        id: 'stored-aapl-1',
        title: 'Apple expands custom silicon roadmap for 2027 Mac lineup',
        snippet: 'Supply chain commentary points to higher M-series adoption.',
        url: 'https://example.com/apple-silicon',
        source: 'CNBC',
        publishedAt: '2026-11-18T12:00:00.000Z',
        tickers: ['AAPL'],
        sentiment: 'bullish',
        sentimentScore: 0.58,
        sentimentConfidence: 0.86,
        impactTag: 'Product',
      };

      const storage = createMockStorage({
        async getNewsArticles() {
          return { articles: [storedArticle], total: 1 };
        },
      });
      const marketService = {
        async getQuote() {
          return null;
        },
        async getFxRate() {
          return {
            pair: 'USD/CAD',
            base: 'USD' as const,
            quote: 'CAD' as const,
            rate: 1.385,
            updatedAt: new Date().toISOString(),
            source: 'mock',
            isStale: false,
          };
        },
        async getHistory() {
          return {
            symbol: 'AAPL',
            range: '5Y' as const,
            interval: '1d' as const,
            currency: 'USD' as const,
            fxRate: 1.385,
            bars: [],
            stats: {
              range: '5Y' as const,
              totalReturnPct: 0,
              cagrPct: null,
              maxDrawdown: null,
              volatilityAnnualizedPct: 0,
              periodHigh: 0,
              periodLow: 0,
              startPrice: 0,
              endPrice: 0,
            },
            drawdowns: [],
            updatedAt: new Date().toISOString(),
          };
        },
      } as unknown as MarketService;

      const newsService = {
        async getTickerNews() {
          return { clusters: [], updatedAt: new Date().toISOString() };
        },
        async getSentiment() {
          throw new Error('Sentiment temporarily unavailable');
        },
      } as unknown as NewsService;

      const service = createProjectionsService({
        storage,
        cache: createMemoryCache(),
        marketService,
        newsService,
        config: makeConfig(),
      });

      const response = await service.getProjections('AAPL');
      expect(response.currentPriceUsd).toBe(228.4);
      expect(response.disclaimer).toBe(PROJECTIONS_DISCLAIMER);
      expect(response.shortTerm.catalysts[0]?.articleId).toBe('stored-aapl-1');
    });
  });
});
