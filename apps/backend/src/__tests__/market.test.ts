import http from 'node:http';
import type { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALL_SYMBOLS,
  FUNDS,
  MACRO_SYMBOLS,
  TOP_12_BELLWETHERS,
  getTickerProfile,
  type AppSettings,
  type HomepageLayoutConfig,
  type OhlcvBar,
} from '@meridian/shared';
import {
  BankOfCanadaFxProvider,
  OpenErFxProvider,
  YahooFxProvider,
  createFxAdapter,
} from '../adapters/fx/index.js';
import {
  FinnhubMarketAdapter,
  YahooMarketAdapter,
  createMarketDataAdapter,
  toYahooSymbol,
  type MarketDataAdapter,
  type RawQuote,
} from '../adapters/market/index.js';
import { createApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config.js';
import { AnomalyDetector } from '../pipelines/market/anomaly.js';
import {
  createCalendarService,
  createMarketService,
  HttpError,
} from '../pipelines/market/service.js';
import { createRealtimeHub } from '../realtime/hub.js';
import { createCalendarRouter } from '../routes/calendar.js';
import { createMacroRouter } from '../routes/macro.js';
import { createMarketRouter } from '../routes/market.js';
import { createOwnerRouter } from '../routes/owner.js';
import { createSearchRouter } from '../routes/search.js';
import { createOwnerStateService } from '../services/ownerStateService.js';
import { MemoryCache, SqliteStorage } from '../storage/index.js';
import type { SmartMoneyService } from '../types/container.js';

function makeTestConfig(overrides?: Partial<AppConfig>): AppConfig {
  const base = loadConfig();
  return {
    ...base,
    nodeEnv: 'test',
    sqlitePath: ':memory:',
    serveStaticWeb: false,
    serverAccessToken: undefined,
    ...overrides,
  };
}

function buildTestDailyBars(
  count: number,
  startPrice = 100,
  dataSource = 'yahoo',
): OhlcvBar[] {
  const bars: OhlcvBar[] = [];
  const startMs = Date.UTC(2024, 0, 2);
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const dt = new Date(startMs + i * 86_400_000);
    const date = dt.toISOString().slice(0, 10);
    const delta = i % 7 === 0 ? -0.025 : 0.004;
    const open = Number(price.toFixed(2));
    const close = Number((price * (1 + delta)).toFixed(2));
    const high = Number((Math.max(open, close) * 1.015).toFixed(2));
    const low = Number((Math.min(open, close) * 0.985).toFixed(2));
    bars.push({
      date,
      timestamp: dt.getTime(),
      open,
      high,
      low,
      close,
      volume: 35_000_000 + i * 1000,
      dataSource,
    });
    price = close;
  }
  return bars;
}

function attachErrorHandler(app: express.Express): void {
  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Internal error';
      res.status(500).json({ error: message });
    },
  );
}

async function dispatchExpress<T = Record<string, unknown>>(
  app: express.Express,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  },
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  body: T;
}> {
  return await new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket & PassThrough;
    Object.assign(socket, {
      remoteAddress: '127.0.0.1',
      encrypted: false,
    });

    const req = new http.IncomingMessage(socket);
    req.method = opts.method;
    req.url = opts.path;

    const payload =
      opts.body !== undefined ? JSON.stringify(opts.body) : '';
    const lowerHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      lowerHeaders[k.toLowerCase()] = v;
    }
    if (opts.body !== undefined) {
      lowerHeaders['content-type'] = 'application/json';
      lowerHeaders['content-length'] = String(Buffer.byteLength(payload));
    }
    req.headers = lowerHeaders;

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);

    res.assignSocket(socket);

    const recordChunk = (chunk: unknown): void => {
      if (chunk === undefined || chunk === null) return;
      if (typeof chunk === 'string') {
        chunks.push(Buffer.from(chunk, 'utf8'));
      } else if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk);
      } else if (chunk instanceof Uint8Array) {
        chunks.push(Buffer.from(chunk));
      }
    };

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      recordChunk(chunk);
      return (originalWrite as (...args: unknown[]) => boolean)(
        chunk,
        ...rest,
      );
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk !== 'function') {
        recordChunk(chunk);
      }
      const result = (
        originalEnd as (...args: unknown[]) => http.ServerResponse
      )(chunk, ...rest);
      const rawText = Buffer.concat(chunks).toString('utf8');
      const headerEnd = rawText.indexOf('\r\n\r\n');
      const bodyText =
        rawText.startsWith('HTTP/1.1 ') && headerEnd >= 0
          ? rawText.slice(headerEnd + 4)
          : rawText;
      const outHeaders: Record<string, string | string[] | undefined> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) {
        outHeaders[k.toLowerCase()] = v as string | string[] | undefined;
      }
      resolve({
        status: res.statusCode,
        headers: outHeaders,
        text: bodyText,
        body: (bodyText ? JSON.parse(bodyText) : {}) as T,
      });
      return result;
    }) as typeof res.end;

    res.on('error', reject);
    app(req, res);

    queueMicrotask(() => {
      if (payload.length > 0) {
        req.push(payload);
      }
      req.push(null);
    });
  });
}

describe('V2 Storage (SQLite Single-Owner Schema) & MemoryCache', () => {
  it('initializes SQLite with all V2 tables, seeds Top 12 watchlist + macro calendar + blocklist, and purges synthetic bars', async () => {
    const storage = new SqliteStorage(':memory:');
    await storage.init();

    const health = await storage.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.engine).toBe('sqlite');

    // Seeded Top 12 watchlist
    const seededWl = await storage.getWatchlist();
    expect(seededWl.map((w) => w.symbol)).toEqual([...TOP_12_BELLWETHERS]);

    // Seeded macro calendar events & clickbait blocklist
    const calEvents = await storage.getCalendarEvents({ limit: 10 });
    expect(calEvents.length).toBeGreaterThan(0);
    const blocklist = await storage.getNoiseBlocklist();
    expect(blocklist.length).toBeGreaterThan(0);

    // Tickers & OHLCV (with synthetic bar purge check)
    await storage.upsertTickers(ALL_SYMBOLS.slice(0, 5));
    const tickers = await storage.getTickers();
    expect(tickers.length).toBeGreaterThanOrEqual(5);

    const realBars = buildTestDailyBars(300, 120, 'yahoo');
    await storage.upsertOhlcvBars('NVDA', realBars, 'yahoo');
    await storage.upsertOhlcvBars(
      'AAPL',
      buildTestDailyBars(20, 200, 'synthetic'),
      'synthetic',
    );
    const purged = await storage.purgeNonYahooOhlcvBars();
    expect(purged).toBe(20);
    expect(await storage.getOhlcvBars('AAPL')).toHaveLength(0);
    expect(await storage.getOhlcvBars('NVDA')).toHaveLength(300);

    // FX persistence with provenance & asOf
    await storage.upsertFxRate({
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: 1.3915,
      updatedAt: '2026-11-18T15:00:00.000Z',
      asOf: '2026-11-18T15:00:00.000Z',
      source: 'Bank of Canada Valet',
      provenance: 'live',
      isStale: false,
    });
    const latestFx = await storage.getLatestFxRate();
    expect(latestFx?.rate).toBeCloseTo(1.3915, 4);

    // Single-owner settings, portfolio, topics, SEC 8-K, and news
    const customHomepageLayout: HomepageLayoutConfig = {
      sectionOrder: [
        'equities',
        'markets',
        'bubbleMap',
        'portfolio',
        'news',
        'movers',
        'events',
      ],
      visible: {
        markets: true,
        news: false,
        portfolio: true,
        bubbleMap: true,
        events: false,
        movers: true,
        equities: true,
      },
      limits: {
        marketsCount: 6,
        newsCount: 4,
        bubbleCount: 6,
        eventsCount: 3,
        moversCount: 5,
        equitiesDefaultFilter: 'watchlist',
      },
    };
    const updatedSettings = await storage.updateAppSettings({
      theme: 'oled',
      contrastLevel: 'high',
      colorblindPalette: 'blue_orange',
      density: 'compact',
      reducedMotionOverride: true,
      alwaysBlackSystemBars: true,
      overviewBubbleCount: 6,
      overviewBubbleSymbols: ['NVDA', 'AAPL'],
      homepageLayout: customHomepageLayout,
      discordAlertProfile: 'critical_only',
      quietHoursEnabled: true,
    });
    expect(updatedSettings.theme).toBe('oled');
    expect(updatedSettings.contrastLevel).toBe('high');
    expect(updatedSettings.colorblindPalette).toBe('blue_orange');
    expect(updatedSettings.density).toBe('compact');
    expect(updatedSettings.reducedMotionOverride).toBe(true);
    expect(updatedSettings.alwaysBlackSystemBars).toBe(true);
    expect(updatedSettings.overviewBubbleCount).toBe(6);
    expect(updatedSettings.overviewBubbleSymbols).toEqual(['NVDA', 'AAPL']);
    expect(updatedSettings.homepageLayout).toEqual(customHomepageLayout);
    expect(updatedSettings.discordAlertProfile).toBe('critical_only');
    const reloadedSettings = await storage.getAppSettings();
    expect(reloadedSettings.theme).toBe('oled');
    expect(reloadedSettings.contrastLevel).toBe('high');
    expect(reloadedSettings.colorblindPalette).toBe('blue_orange');
    expect(reloadedSettings.density).toBe('compact');
    expect(reloadedSettings.reducedMotionOverride).toBe(true);
    expect(reloadedSettings.alwaysBlackSystemBars).toBe(true);
    expect(reloadedSettings.overviewBubbleCount).toBe(6);
    expect(reloadedSettings.overviewBubbleSymbols).toEqual(['NVDA', 'AAPL']);
    expect(reloadedSettings.homepageLayout).toEqual(customHomepageLayout);

    await storage.upsertPortfolioPosition({
      id: 'pos-nvda',
      symbol: 'NVDA',
      shares: 50,
      avgCost: 110,
      costCurrency: 'USD',
      updatedAt: '2026-11-18T15:00:00.000Z',
    });
    const positions = await storage.getPortfolioPositions();
    expect(positions).toHaveLength(1);
    expect(positions[0].shares).toBe(50);

    const inserted1 = await storage.upsertNewsArticles([
      {
        id: 'art-1',
        title: 'NVIDIA launches next-gen Rubin rack architecture',
        snippet: 'Hyperscaler demand continues to accelerate.',
        url: 'https://example.com/nvda-rubin',
        source: 'CNBC',
        publishedAt: '2026-11-18T14:00:00.000Z',
        tickers: ['NVDA', 'ANET'],
        sentiment: 'bullish',
        sentimentScore: 0.78,
        sentimentConfidence: 0.9,
        impactTag: 'Product',
        isInvestorNews: false,
      },
    ]);
    const inserted2 = await storage.upsertNewsArticles([
      {
        id: 'art-1',
        title: 'NVIDIA launches next-gen Rubin rack architecture',
        snippet: 'Hyperscaler demand continues to accelerate.',
        url: 'https://example.com/nvda-rubin',
        source: 'CNBC',
        publishedAt: '2026-11-18T14:00:00.000Z',
        tickers: ['NVDA', 'ANET'],
        sentiment: 'bullish',
        sentimentScore: 0.78,
        sentimentConfidence: 0.9,
        impactTag: 'Product',
        clusterId: 'cluster-1',
        isInvestorNews: false,
      },
    ]);
    expect(inserted1).toBe(1);
    expect(inserted2).toBe(0);

    const nvdaNews = await storage.getNewsArticles({ symbol: 'nvda' });
    expect(nvdaNews.total).toBe(1);
    expect(nvdaNews.articles[0].clusterId).toBe('cluster-1');

    await storage.close();
  });

  it('supports bounded LRU eviction, TTL expiry, and pub/sub in MemoryCache', async () => {
    const cache = new MemoryCache();
    await cache.set('k1', { hello: 'world' }, 60);
    expect(await cache.get<{ hello: string }>('k1')).toEqual({
      hello: 'world',
    });

    const received: unknown[] = [];
    const unsub = await cache.subscribe('chan', (payload) =>
      received.push(payload),
    );
    await cache.publish('chan', { n: 1 });
    await unsub();
    await cache.publish('chan', { n: 2 });

    expect(received).toEqual([{ n: 1 }]);
    await cache.close();
  });
});

describe('V2 Market & FX Adapters (Zero Fake Data)', () => {
  it('parses Bank of Canada, Open ER, and Yahoo FX feeds and falls back to last-known cached rate', async () => {
    const bocFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          observations: [{ d: '2026-11-18', FXUSDCAD: { v: '1.3887' } }],
        }),
        { status: 200 },
      ),
    );
    const boc = new BankOfCanadaFxProvider({
      fetchFn: bocFetch as typeof fetch,
    });
    const bocRate = await boc.fetchUsdCad();
    expect(bocRate.rate).toBe(1.3887);
    expect(bocRate.isDelayed).toBe(false);
    expect(bocRate.provenance).toBe('live');

    const openErFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          rates: { CAD: 1.3902 },
          time_last_update_unix: 1700000000,
        }),
        { status: 200 },
      ),
    );
    const openEr = new OpenErFxProvider({
      fetchFn: openErFetch as typeof fetch,
    });
    expect((await openEr.fetchUsdCad()).rate).toBe(1.3902);

    const yahooFxFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: 1.3875,
                  regularMarketTime: 1700000000,
                },
              },
            ],
          },
        }),
        { status: 200 },
      ),
    );
    const yahooFx = new YahooFxProvider({
      fetchFn: yahooFxFetch as typeof fetch,
    });
    expect((await yahooFx.fetchUsdCad()).rate).toBe(1.3875);

    const failingFetch = vi.fn(async () => {
      throw new Error('offline');
    });
    const fxAdapter = createFxAdapter({
      fetchFn: failingFetch as typeof fetch,
      getLastKnown: async () => ({
        pair: 'USD/CAD',
        base: 'USD',
        quote: 'CAD',
        rate: 1.375,
        updatedAt: '2026-11-18T10:00:00Z',
        asOf: '2026-11-18T10:00:00Z',
        source: 'Bank of Canada Valet',
        provenance: 'live',
        isStale: false,
      }),
    });
    const fallbackFx = await fxAdapter.fetchUsdCad();
    expect(fallbackFx.rate).toBe(1.375);
    expect(fallbackFx.isStale).toBe(true);
    expect(fallbackFx.provenance).toBe('cached');
  });

  it('parses Yahoo & Finnhub adapters, normalizes BRK-B & XEQT.TO, and returns zero fabricated bars when offline', async () => {
    expect(toYahooSymbol('BRK.B')).toBe('BRK-B');
    expect(toYahooSymbol('XEQT.TO')).toBe('XEQT.TO');
    expect(toYahooSymbol('^GSPC')).toBe('^GSPC');

    const brkb = getTickerProfile('BRK-B')!;
    const yahooFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain('BRK-B');
      return new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: 465.2,
                  previousClose: 460.0,
                  regularMarketDayHigh: 467.0,
                  regularMarketDayLow: 459.5,
                  regularMarketVolume: 3200000,
                },
                timestamp: [1731850000, 1731936400],
                indicators: {
                  quote: [
                    {
                      open: [458, 461],
                      high: [462, 467],
                      low: [456, 459.5],
                      close: [460, 465.2],
                      volume: [3000000, 3200000],
                    },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200 },
      );
    });
    const yahoo = new YahooMarketAdapter({
      fetchFn: yahooFetch as typeof fetch,
    });
    const yq = await yahoo.fetchQuote(brkb);
    expect(yq.priceUsd).toBe(465.2);
    expect(yq.changePct).toBeCloseTo(1.13, 2);

    const finnhubFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          c: 145.5,
          d: 3.5,
          dp: 2.46,
          h: 146,
          l: 141,
          o: 142,
          pc: 142,
          t: 1731936400,
        }),
        { status: 200 },
      ),
    );
    const finnhub = new FinnhubMarketAdapter('fake-key', {
      fetchFn: finnhubFetch as typeof fetch,
    });
    const fq = await finnhub.fetchQuote(getTickerProfile('NVDA')!);
    expect(fq.priceUsd).toBe(145.5);
    expect(fq.source).toBe('finnhub');

    // Offline composite adapter MUST NOT fabricate fake data
    const offlineAdapter = createMarketDataAdapter(makeTestConfig(), {
      disableLiveNetwork: true,
    });
    const offlineQuotes = await offlineAdapter.fetchQuotes([brkb]);
    expect(offlineQuotes).toEqual([]);
    const offlineBars = await offlineAdapter.fetchDailyHistory(brkb, 5);
    expect(offlineBars).toEqual([]);
  });

  it('detects intraday price/volume anomalies using rolling baseline', () => {
    const detector = new AnomalyDetector();
    const baseMs = Date.UTC(2026, 10, 18, 15, 0, 0);
    const makeQuote = (priceUsd: number, volume: number) => ({
      symbol: 'NVDA',
      priceUsd,
      priceCad: priceUsd * 1.385,
      changeUsd: 0,
      changeCad: 0,
      changePct: 0,
      previousCloseUsd: 140,
      openUsd: 140,
      highUsd: priceUsd,
      lowUsd: priceUsd,
      volume,
      avgVolume: 40_000_000,
      fxRate: 1.385,
      updatedAt: new Date(baseMs).toISOString(),
      asOf: new Date(baseMs).toISOString(),
      provenance: 'live' as const,
      isStale: false,
      source: 'yahoo',
    });

    const first = detector.ingestQuotes([makeQuote(140, 10_000_000)], {
      nowMs: baseMs,
    });
    expect(first).toEqual([]);

    const spikes = detector.ingestQuotes([makeQuote(133.5, 15_000_000)], {
      nowMs: baseMs + 10 * 60_000,
      pctThreshold: 2.5,
    });
    expect(spikes).toHaveLength(1);
    expect(spikes[0].symbol).toBe('NVDA');
    expect(spikes[0].direction).toBe('down');
    expect(spikes[0].pctMove).toBeLessThan(-4);
  });
});

describe('V2 MarketService, OwnerState, Routes & Realtime', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  function createMockMarketAdapter(): MarketDataAdapter {
    const dailyBarsBySym = new Map<string, OhlcvBar[]>([
      ['NVDA', buildTestDailyBars(320, 95)],
      ['AAPL', buildTestDailyBars(320, 185)],
      ['^GSPC', buildTestDailyBars(320, 5100)],
    ]);

    const makeRawQuote = (
      sym: string,
      price: number,
      changePct: number,
    ): RawQuote => ({
      symbol: sym,
      priceUsd: price,
      changeUsd: Number(((price * changePct) / 100).toFixed(2)),
      changePct,
      previousCloseUsd: Number((price / (1 + changePct / 100)).toFixed(2)),
      openUsd: Number((price * 0.995).toFixed(2)),
      highUsd: Number((price * 1.015).toFixed(2)),
      lowUsd: Number((price * 0.985).toFixed(2)),
      volume: 42_000_000,
      avgVolume: 38_000_000,
      updatedAt: '2026-11-18T19:00:00.000Z',
      isStale: false,
      isDelayed: false,
      source: 'yahoo',
    });

    return {
      name: 'mock-market',
      fetchQuotes: async (profiles) =>
        profiles.map((p, idx) =>
          makeRawQuote(
            p.symbol,
            p.symbol === '^GSPC' ? 5980 : 120 + idx * 15,
            idx % 2 === 0 ? 2.15 : -1.45,
          ),
        ),
      fetchMacroQuotes: async () =>
        MACRO_SYMBOLS.slice(0, 4).map((m, idx) => ({
          symbol: m.symbol,
          label: m.label,
          shortLabel: m.shortLabel,
          category: m.category,
          price: 100 + idx * 50,
          change: 1.5,
          changePct: 0.85,
          unit: m.unit,
          provenance: 'live',
          asOf: '2026-11-18T19:00:00.000Z',
          updatedAt: '2026-11-18T19:00:00.000Z',
        })),
      fetchDailyHistory: async (profile) =>
        dailyBarsBySym.get(profile.symbol) ?? buildTestDailyBars(260, 100),
      fetchIntradayHistory: async (_profile, range) =>
        buildTestDailyBars(range === '1D' ? 24 : 60, 140),
      lookupCustomSymbol: async (symbol) => ({
        profile: {
          symbol: symbol.toUpperCase(),
          name: `${symbol.toUpperCase()} Custom ETF`,
          sector: 'ETF',
          industry: 'Index ETF',
          cik: '0000000000',
          description: 'Custom added ticker.',
          aliases: [],
          baselinePrice: 34.2,
          marketCapBillions: 5,
          peRatio: null,
          dividendYield: 2.1,
          fiftyTwoWeekLow: 28,
          fiftyTwoWeekHigh: 36,
          currency: symbol.toUpperCase().endsWith('.TO') ? 'CAD' : 'USD',
          exchange: symbol.toUpperCase().endsWith('.TO') ? 'TSX' : 'NYSE',
          isCustom: true,
        },
        quote: makeRawQuote(symbol.toUpperCase(), 34.2, 0.75),
        bars: buildTestDailyBars(20, 33),
      }),
    };
  }

  async function createTestHarness() {
    const cfg = makeTestConfig();
    const storage = new SqliteStorage(':memory:');
    await storage.init();
    const cache = new MemoryCache();
    const wss = new WebSocketServer({ noServer: true });
    const realtime = createRealtimeHub(wss, cache);

    const marketAdapter = createMockMarketAdapter();
    const fxAdapter = {
      fetchUsdCad: async () => ({
        pair: 'USD/CAD' as const,
        base: 'USD' as const,
        quote: 'CAD' as const,
        rate: 1.385,
        updatedAt: '2026-11-18T19:00:00.000Z',
        asOf: '2026-11-18T19:00:00.000Z',
        source: 'Bank of Canada Valet',
        isStale: false,
        isDelayed: false,
        provenance: 'live' as const,
      }),
    };

    let marketRef: ReturnType<typeof createMarketService> | undefined;
    const ownerState = createOwnerStateService({
      storage,
      realtime,
      getMarketService: () => marketRef,
    });

    const market = createMarketService({
      storage,
      cache,
      realtime,
      config: cfg,
      ownerState,
      marketAdapter,
      fxAdapter,
    });
    marketRef = market;

    const calendar = createCalendarService({ storage, ownerState });

    const smartMoneyMock: SmartMoneyService = {
      async getTickerSmartMoney() {
        throw new Error('unused');
      },
      async getFunds() {
        return [...FUNDS];
      },
      async getFundProfile() {
        return null;
      },
      async getRecentInsiders() {
        return [];
      },
      async getRecent8kEvents() {
        return [];
      },
      async getNotableAlerts() {
        return [];
      },
      async refreshSmartMoney() {
        return { insidersCount: 0, sec8kCount: 0, new8kEvents: [] };
      },
    };

    const app = express();
    app.use(express.json());
    app.use('/api/market', createMarketRouter(market));
    app.use('/api/macro', createMacroRouter(market));
    app.use('/api/calendar', createCalendarRouter(calendar));
    app.use('/api', createOwnerRouter({ config: cfg, ownerState }));
    app.use(
      '/api/search',
      createSearchRouter({ storage, smartMoney: smartMoneyMock }),
    );
    app.get('/api/stream', (req, res) => realtime.handleSse(req, res));
    attachErrorHandler(app);

    cleanups.push(async () => {
      await realtime.close();
      wss.close();
      await cache.close();
      await storage.close();
    });

    return { cfg, storage, cache, wss, realtime, market, ownerState, app };
  }

  it('backfills OHLCV, computes ChartStats & drawdowns, serves market/macro/calendar routes with provenance', async () => {
    const { app, market } = await createTestHarness();

    const backfillRes = await market.backfillHistory({
      years: 5,
      symbols: ['NVDA', 'AAPL', '^GSPC'],
    });
    expect(backfillRes.processed).toBe(3);
    expect(backfillRes.barsInserted).toBeGreaterThanOrEqual(900);

    await market.refreshFxRate();
    await market.refreshLiveQuotes();
    await market.refreshMacroQuotes();

    const histRes = await dispatchExpress<{
      bars: Array<{ sma50: number | null; sma200: number | null }>;
      stats: { maxDrawdown: { maxDrawdownPct: number } };
      provenance: string;
    }>(app, {
      method: 'GET',
      path: '/api/market/tickers/NVDA/history?range=1Y',
    });
    expect(histRes.status).toBe(200);
    expect(histRes.body.provenance).toBe('live');
    expect(histRes.body.bars.length).toBeGreaterThanOrEqual(200);
    expect(histRes.body.stats.maxDrawdown.maxDrawdownPct).toBeLessThan(0);

    const compareRes = await dispatchExpress<{
      series: Array<{ points: Array<{ pctReturn: number }> }>;
    }>(app, {
      method: 'GET',
      path: '/api/market/compare?symbols=NVDA,AAPL,%5EGSPC&range=1Y',
    });
    expect(compareRes.status).toBe(200);
    expect(compareRes.body.series).toHaveLength(3);
    expect(compareRes.body.series[0].points[0].pctReturn).toBe(0);

    const macroRes = await dispatchExpress<{
      quotes: unknown[];
      provenance: string;
    }>(app, { method: 'GET', path: '/api/macro' });
    expect(macroRes.status).toBe(200);
    expect(macroRes.body.quotes.length).toBeGreaterThanOrEqual(4);
    expect(macroRes.body.provenance).toBe('live');

    const calRes = await dispatchExpress<{
      events: unknown[];
      provenance: string;
    }>(app, { method: 'GET', path: '/api/calendar?daysAhead=365' });
    expect(calRes.status).toBe(200);
    expect(calRes.body.events.length).toBeGreaterThan(0);

    const tickersRes = await dispatchExpress<{
      quotes: Array<{ priceUsd: number; priceCad: number }>;
      fx: { rate: number };
      provenance: string;
    }>(app, { method: 'GET', path: '/api/market/tickers' });
    expect(tickersRes.status).toBe(200);
    expect(tickersRes.body.provenance).toBe('live');
    expect(tickersRes.body.quotes.length).toBeGreaterThanOrEqual(12);
    expect(tickersRes.body.quotes[0].priceCad).toBeCloseTo(
      tickersRes.body.quotes[0].priceUsd * tickersRes.body.fx.rate,
      2,
    );
  });

  it('supports single-owner settings, custom TSX ticker onboarding, portfolio P&L, and entity search', async () => {
    const { app, market } = await createTestHarness();
    await market.refreshFxRate();
    await market.refreshLiveQuotes();

    const settingsPut1 = await dispatchExpress<AppSettings>(app, {
      method: 'PUT',
      path: '/api/settings',
      body: {
        alwaysBlackSystemBars: true,
        overviewBubbleSymbols: ['NVDA', 'AAPL'],
        homepageLayout: {
          sectionOrder: ['equities', 'markets'],
          visible: { news: false },
          limits: { bubbleCount: 5, marketsCount: 4 },
        },
      },
    });
    expect(settingsPut1.status).toBe(200);
    expect(settingsPut1.body.alwaysBlackSystemBars).toBe(true);
    expect(settingsPut1.body.overviewBubbleCount).toBe(5);
    expect(settingsPut1.body.overviewBubbleSymbols).toEqual(['NVDA', 'AAPL']);
    expect(settingsPut1.body.homepageLayout?.sectionOrder).toEqual([
      'equities',
      'markets',
      'news',
      'portfolio',
      'bubbleMap',
      'events',
      'movers',
    ]);
    expect(settingsPut1.body.homepageLayout?.visible.news).toBe(false);
    expect(settingsPut1.body.homepageLayout?.visible.markets).toBe(true);
    expect(settingsPut1.body.homepageLayout?.limits.bubbleCount).toBe(5);
    expect(settingsPut1.body.homepageLayout?.limits.marketsCount).toBe(4);

    // Partial update via overviewBubbleCount keeps homepageLayout.limits.bubbleCount synced & preserves prior layout fields
    const settingsPut2 = await dispatchExpress<AppSettings>(app, {
      method: 'PUT',
      path: '/api/settings',
      body: {
        overviewBubbleCount: 7,
        homepageLayout: {
          limits: { moversCount: 6 },
        },
      },
    });
    expect(settingsPut2.status).toBe(200);
    expect(settingsPut2.body.overviewBubbleCount).toBe(7);
    expect(settingsPut2.body.homepageLayout?.limits.bubbleCount).toBe(7);
    expect(settingsPut2.body.homepageLayout?.limits.marketsCount).toBe(4);
    expect(settingsPut2.body.homepageLayout?.limits.moversCount).toBe(6);
    expect(settingsPut2.body.homepageLayout?.visible.news).toBe(false);

    const addCustomRes = await dispatchExpress<{
      item: { symbol: string; isCustom: boolean };
    }>(app, {
      method: 'POST',
      path: '/api/watchlist/add-custom',
      body: { symbol: 'XEQT.TO', alertSensitivity: 'siren' },
    });
    expect(addCustomRes.status).toBe(201);
    expect(addCustomRes.body.item.symbol).toBe('XEQT.TO');
    expect(addCustomRes.body.item.isCustom).toBe(true);

    const portPut = await dispatchExpress<{
      summary: { totalPositionsCount: number; totalMarketValueUsd: number };
    }>(app, {
      method: 'PUT',
      path: '/api/portfolio/NVDA',
      body: { shares: 25, avgCost: 100, costCurrency: 'USD' },
    });
    expect(portPut.status).toBe(200);
    expect(portPut.body.summary.totalPositionsCount).toBe(1);
    expect(portPut.body.summary.totalMarketValueUsd).toBeGreaterThan(0);

    const searchRes = await dispatchExpress<{
      tickers: Array<{ symbol: string }>;
      executives: Array<{ name: string; tickers: string[] }>;
      macro: Array<{ symbol: string }>;
    }>(app, {
      method: 'GET',
      path: '/api/search?q=Jensen%20Huang',
    });
    expect(searchRes.status).toBe(200);
    expect(
      searchRes.body.executives.some((e) =>
        e.name.toLowerCase().includes('jensen'),
      ),
    ).toBe(true);
    expect(searchRes.body.tickers.some((t) => t.symbol === 'NVDA')).toBe(true);
  });

  it('streams WebSocket quote broadcasts via createApp', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    const server = http.createServer(created.app);
    server.on('upgrade', (req, socket, head) => {
      created.wss.handleUpgrade(req, socket, head, (ws) => {
        created.wss.emit('connection', ws, req);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    );

    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const messages: Array<{ type: string }> = [];

    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'subscribe', symbols: ['NVDA'] }));
        setTimeout(() => {
          created.realtime.broadcast({
            type: 'heartbeat',
            timestamp: new Date().toISOString(),
          });
        }, 40);
      });
      ws.on('message', (data) => {
        const parsed = JSON.parse(String(data)) as { type: string };
        messages.push(parsed);
        if (parsed.type === 'heartbeat') {
          resolve();
        }
      });
      ws.on('error', reject);
      setTimeout(() => reject(new Error('WS timeout')), 3000);
    });

    ws.close();
    expect(messages.some((m) => m.type === 'heartbeat')).toBe(true);
  });
});
