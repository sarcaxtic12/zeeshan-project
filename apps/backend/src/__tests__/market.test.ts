import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import express, { type NextFunction, type Request, type Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALL_SYMBOLS,
  FUNDS,
  getTickerProfile,
} from '@meridian/shared';
import {
  BankOfCanadaFxProvider,
  OpenErFxProvider,
  YahooFxProvider,
  createFxAdapter,
} from '../adapters/fx/index.js';
import {
  FinnhubMarketAdapter,
  PolygonMarketAdapter,
  YahooMarketAdapter,
  createMarketDataAdapter,
  generateHistoricalDailyBars,
  toYahooSymbol,
} from '../adapters/market/index.js';
import { createApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config.js';
import { createMarketService, HttpError } from '../pipelines/market/service.js';
import { createRealtimeHub } from '../realtime/hub.js';
import { createMarketRouter } from '../routes/market.js';
import { createSearchRouter } from '../routes/search.js';
import { createUserRouter } from '../routes/user.js';
import { createUserService, verifyAuthToken } from '../services/userService.js';
import { MemoryCache, SqliteStorage } from '../storage/index.js';
import type { SmartMoneyService } from '../types/container.js';

function makeTestConfig(overrides?: Partial<AppConfig>): AppConfig {
  const base = loadConfig();
  return {
    ...base,
    nodeEnv: 'test',
    sqlitePath: ':memory:',
    auth: {
      jwtSecret: 'test-only-secret-do-not-use-in-prod-12345',
    },
    ...overrides,
  };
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
      return (originalWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk !== 'function') {
        recordChunk(chunk);
      }
      const result = (originalEnd as (...args: unknown[]) => http.ServerResponse)(
        chunk,
        ...rest,
      );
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

describe('Storage & Cache', () => {
  it('initializes SQLite with WAL/tables and persists tickers, OHLCV, quotes, FX, news, and user data', async () => {
    const storage = new SqliteStorage(':memory:');
    await storage.init();

    const health = await storage.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.engine).toBe('sqlite');

    await storage.upsertTickers(ALL_SYMBOLS.slice(0, 5));
    const tickers = await storage.getTickers();
    expect(tickers).toHaveLength(5);

    const nvda = getTickerProfile('NVDA')!;
    const bars = generateHistoricalDailyBars(nvda, 5);
    expect(bars.length).toBeGreaterThanOrEqual(1300);

    await storage.upsertOhlcvBars('NVDA', bars);
    const loaded = await storage.getOhlcvBars('NVDA');
    expect(loaded).toHaveLength(bars.length);
    expect(loaded[0].date <= loaded[loaded.length - 1].date).toBe(true);

    const filtered = await storage.getOhlcvBars(
      'NVDA',
      bars[bars.length - 10].date,
      bars[bars.length - 1].date,
    );
    expect(filtered).toHaveLength(10);

    await storage.upsertFxRate({
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: 1.3915,
      updatedAt: '2026-11-18T15:00:00.000Z',
      source: 'Bank of Canada Valet',
      isStale: false,
    });
    const latestFx = await storage.getLatestFxRate();
    expect(latestFx?.rate).toBeCloseTo(1.3915, 4);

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

    const guest = await storage.getOrCreateGuestUser('guest-abc');
    expect(guest.isGuest).toBe(true);
    await storage.replaceWatchlist(guest.id, [
      { symbol: 'NVDA', sortOrder: 0, addedAt: '2026-11-18T00:00:00Z' },
      { symbol: 'AAPL', sortOrder: 1, addedAt: '2026-11-18T00:00:00Z' },
    ]);
    const wl = await storage.getWatchlist(guest.id);
    expect(wl.map((w) => w.symbol)).toEqual(['NVDA', 'AAPL']);

    await storage.close();
  });

  it('supports TTL expiry and pub/sub in MemoryCache', async () => {
    const cache = new MemoryCache();
    await cache.set('k1', { hello: 'world' }, 60);
    expect(await cache.get<{ hello: string }>('k1')).toEqual({ hello: 'world' });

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

describe('Market & FX Adapters (Mocked)', () => {
  it('parses Bank of Canada, Open ER, and Yahoo FX feeds and falls back with isDelayed=true', async () => {
    const bocFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          observations: [{ d: '2026-11-18', FXUSDCAD: { v: '1.3887' } }],
        }),
        { status: 200 },
      ),
    );
    const boc = new BankOfCanadaFxProvider({ fetchFn: bocFetch as typeof fetch });
    const bocRate = await boc.fetchUsdCad();
    expect(bocRate.rate).toBe(1.3887);
    expect(bocRate.isDelayed).toBe(false);

    const openErFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ rates: { CAD: 1.3902 }, time_last_update_unix: 1700000000 }),
        { status: 200 },
      ),
    );
    const openEr = new OpenErFxProvider({ fetchFn: openErFetch as typeof fetch });
    expect((await openEr.fetchUsdCad()).rate).toBe(1.3902);

    const yahooFxFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          chart: {
            result: [{ meta: { regularMarketPrice: 1.3875, regularMarketTime: 1700000000 } }],
          },
        }),
        { status: 200 },
      ),
    );
    const yahooFx = new YahooFxProvider({ fetchFn: yahooFxFetch as typeof fetch });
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
        source: 'Bank of Canada Valet',
        isStale: false,
      }),
    });
    const fallbackFx = await fxAdapter.fetchUsdCad();
    expect(fallbackFx.rate).toBe(1.375);
    expect(fallbackFx.isStale).toBe(true);
    expect(fallbackFx.isDelayed).toBe(true);
  });

  it('parses Yahoo, Finnhub, and Polygon market adapters and maps BRK.B cleanly', async () => {
    expect(toYahooSymbol('BRK.B')).toBe('BRK-B');
    expect(toYahooSymbol('^GSPC')).toBe('^GSPC');

    const brkb = getTickerProfile('BRK.B')!;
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
    const yahoo = new YahooMarketAdapter({ fetchFn: yahooFetch as typeof fetch });
    const yq = await yahoo.fetchQuote(brkb);
    expect(yq.priceUsd).toBe(465.2);
    expect(yq.changePct).toBeCloseTo(1.13, 2);

    const finnhubFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ c: 145.5, d: 3.5, dp: 2.46, h: 146, l: 141, o: 142, pc: 142, t: 1731936400 }),
        { status: 200 },
      ),
    );
    const finnhub = new FinnhubMarketAdapter('fake-key', {
      fetchFn: finnhubFetch as typeof fetch,
    });
    const fq = await finnhub.fetchQuote(getTickerProfile('NVDA')!);
    expect(fq.priceUsd).toBe(145.5);
    expect(fq.source).toBe('finnhub');

    const polygonFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [{ t: 1731936400000, o: 225, h: 230, l: 224, c: 229, v: 42000000 }],
        }),
        { status: 200 },
      ),
    );
    const polygon = new PolygonMarketAdapter('fake-key', {
      fetchFn: polygonFetch as typeof fetch,
    });
    const pq = await polygon.fetchQuote(getTickerProfile('AAPL')!);
    expect(pq.priceUsd).toBe(229);
    expect(pq.source).toBe('polygon');
  });
});

describe('MarketService, UserService, Routes & Realtime', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function createTestHarness() {
    const cfg = makeTestConfig();
    const storage = new SqliteStorage(':memory:');
    await storage.init();
    const cache = new MemoryCache();
    const wss = new WebSocketServer({ noServer: true });
    const realtime = createRealtimeHub(wss, cache);

    const marketAdapter = createMarketDataAdapter(cfg, {
      disableLiveNetwork: true,
    });
    const fxAdapter = createFxAdapter({ disableLiveNetwork: true });

    const market = createMarketService({
      storage,
      cache,
      realtime,
      config: cfg,
      marketAdapter,
      fxAdapter,
    });

    const user = createUserService({
      storage,
      cache,
      realtime,
      market,
      config: cfg,
    });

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
      async getRecentCongress() {
        return [
          {
            id: 'cong-1',
            politician: 'Nancy Pelosi',
            chamber: 'House',
            party: 'D',
            state: 'CA',
            symbol: 'NVDA',
            transactionType: 'PURCHASE',
            amountRange: '$1,000,001 - $5,000,000',
            amountMinUsd: 1000001,
            amountMaxUsd: 5000000,
            tradeDate: '2026-11-10',
            disclosureDate: '2026-11-14',
            isNotable: true,
          },
        ];
      },
      async refreshSmartMoney() {},
    };

    const app = express();
    app.use(express.json());
    app.use('/api/market', createMarketRouter(market));
    app.use('/api/user', createUserRouter(user, cfg));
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

    return { cfg, storage, cache, wss, realtime, market, user, app };
  }

  it('backfills 5+ years of OHLCV, computes ChartStats & drawdowns, and serves market endpoints', async () => {
    const { app, market } = await createTestHarness();

    const backfillRes = await market.backfillHistory({
      years: 5,
      symbols: ['NVDA', 'AAPL', '^GSPC'],
    });
    expect(backfillRes.processed).toBe(3);
    expect(backfillRes.barsInserted).toBeGreaterThanOrEqual(3900);

    await market.refreshFxRate();
    await market.refreshLiveQuotes();

    const histRes = await dispatchExpress<{
      bars: Array<{ sma50: number | null; sma200: number | null }>;
      stats: { cagrPct: number | null; maxDrawdown: { maxDrawdownPct: number } };
      drawdowns: unknown[];
      interval: string;
    }>(app, { method: 'GET', path: '/api/market/tickers/NVDA/history?range=5Y' });
    expect(histRes.status).toBe(200);
    expect(histRes.body.bars.length).toBeGreaterThanOrEqual(1250);
    expect(histRes.body.stats.cagrPct).not.toBeNull();
    expect(histRes.body.stats.maxDrawdown.maxDrawdownPct).toBeLessThan(0);
    expect(histRes.body.drawdowns.length).toBeGreaterThan(0);
    expect(histRes.body.bars[250].sma50).not.toBeNull();
    expect(histRes.body.bars[250].sma200).not.toBeNull();

    const intradayRes = await dispatchExpress<{ interval: string; bars: unknown[] }>(
      app,
      { method: 'GET', path: '/api/market/tickers/NVDA/history?range=1D' },
    );
    expect(intradayRes.status).toBe(200);
    expect(intradayRes.body.interval).toBe('5m');
    expect(intradayRes.body.bars.length).toBe(78);

    const compareRes = await dispatchExpress<{
      series: Array<{ points: Array<{ pctReturn: number }> }>;
    }>(app, {
      method: 'GET',
      path: '/api/market/compare?symbols=NVDA,AAPL,%5EGSPC&range=1Y',
    });
    expect(compareRes.status).toBe(200);
    expect(compareRes.body.series).toHaveLength(3);
    expect(compareRes.body.series[0].points[0].pctReturn).toBe(0);

    const overviewRes = await dispatchExpress<{
      benchmark: { symbol: string };
      sectors: unknown[];
      gainers: unknown[];
    }>(app, { method: 'GET', path: '/api/market/overview' });
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.benchmark.symbol).toBe('^GSPC');
    expect(overviewRes.body.sectors.length).toBeGreaterThan(5);
    expect(overviewRes.body.gainers.length).toBe(8);

    const tickersRes = await dispatchExpress<{
      quotes: Array<{ priceUsd: number; priceCad: number }>;
      fx: { rate: number };
    }>(app, { method: 'GET', path: '/api/market/tickers' });
    expect(tickersRes.status).toBe(200);
    expect(tickersRes.body.quotes).toHaveLength(101);
    expect(tickersRes.body.quotes[0].priceCad).toBeCloseTo(
      tickersRes.body.quotes[0].priceUsd * tickersRes.body.fx.rate,
      2,
    );

    const earningsRes = await dispatchExpress<{ items: unknown[] }>(app, {
      method: 'GET',
      path: '/api/market/earnings',
    });
    expect(earningsRes.status).toBe(200);
    expect(earningsRes.body.items.length).toBeGreaterThan(50);

    const notFoundRes = await dispatchExpress(app, {
      method: 'GET',
      path: '/api/market/tickers/INVALID99',
    });
    expect(notFoundRes.status).toBe(404);
  });

  it('handles guest X-Client-Id, JWT register/login, watchlist reorder, alerts evaluation, and search', async () => {
    const { app, cfg, storage, market, user } = await createTestHarness();
    await market.refreshFxRate();
    await market.refreshLiveQuotes();

    const guestMe = await dispatchExpress<{
      user: { id: string; isGuest: boolean };
    }>(app, {
      method: 'GET',
      path: '/api/user/me',
      headers: { 'X-Client-Id': 'guest-device-001' },
    });
    expect(guestMe.status).toBe(200);
    expect(guestMe.body.user.id).toBe('guest-device-001');
    expect(guestMe.body.user.isGuest).toBe(true);

    const regRes = await dispatchExpress<{
      user: { id: string };
      token: string;
    }>(app, {
      method: 'POST',
      path: '/api/user/register',
      body: {
        email: 'trader@meridian.test',
        password: 'strongpassword123',
        displayName: 'Alex Trader',
      },
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.token).toBeTruthy();
    expect(verifyAuthToken(regRes.body.token, cfg.auth.jwtSecret)?.userId).toBe(
      regRes.body.user.id,
    );

    const loginRes = await dispatchExpress<{ token: string }>(app, {
      method: 'POST',
      path: '/api/user/login',
      body: { email: 'trader@meridian.test', password: 'strongpassword123' },
    });
    expect(loginRes.status).toBe(200);
    const jwt = loginRes.body.token;

    const wlPut = await dispatchExpress<{ items: Array<{ symbol: string }> }>(
      app,
      {
        method: 'PUT',
        path: '/api/user/watchlist',
        headers: { Authorization: `Bearer ${jwt}` },
        body: {
          items: [{ symbol: 'MSFT' }, { symbol: 'NVDA' }, { symbol: 'AAPL' }],
        },
      },
    );
    expect(wlPut.status).toBe(200);
    expect(wlPut.body.items.map((i) => i.symbol)).toEqual([
      'MSFT',
      'NVDA',
      'AAPL',
    ]);

    const alertCreate = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/user/alerts',
      headers: { Authorization: `Bearer ${jwt}` },
      body: {
        symbol: 'NVDA',
        type: 'price_above',
        threshold: 1,
        channels: ['in_app'],
      },
    });
    expect(alertCreate.status).toBe(201);

    const triggered = await user.evaluateAlerts();
    expect(triggered.length).toBe(1);
    expect(triggered[0].symbol).toBe('NVDA');

    const alertsList = await dispatchExpress<{ events: unknown[] }>(app, {
      method: 'GET',
      path: '/api/user/alerts',
      headers: { Authorization: `Bearer ${jwt}` },
    });
    expect(alertsList.status).toBe(200);
    expect(alertsList.body.events).toHaveLength(1);

    const vapidRes = await dispatchExpress(app, {
      method: 'GET',
      path: '/api/user/push/vapid-key',
    });
    expect(vapidRes.status).toBe(200);
    expect(JSON.stringify(vapidRes.body)).not.toContain('private');

    await storage.upsertTickers(ALL_SYMBOLS);
    const searchNvda = await dispatchExpress<{
      tickers: Array<{ symbol: string }>;
      politicians: Array<{ name: string }>;
    }>(app, { method: 'GET', path: '/api/search?q=NVDA' });
    expect(searchNvda.status).toBe(200);
    expect(searchNvda.body.tickers[0].symbol).toBe('NVDA');
    expect(searchNvda.body.politicians[0].name).toBe('Nancy Pelosi');

    const searchFund = await dispatchExpress<{ funds: Array<{ id: string }> }>(
      app,
      { method: 'GET', path: '/api/search?q=Berkshire' },
    );
    expect(searchFund.status).toBe(200);
    expect(searchFund.body.funds[0].id).toBe('berkshire-hathaway');
  });

  it('delivers filtered symbol updates over WebSocket and SSE', async () => {
    const { wss, realtime } = await createTestHarness();

    class MockWs extends EventEmitter {
      readyState = WebSocket.OPEN;
      sent: string[] = [];
      send(data: string) {
        this.sent.push(data);
      }
      ping() {}
      terminate() {
        this.readyState = WebSocket.CLOSED;
      }
      close() {
        this.readyState = WebSocket.CLOSED;
        this.emit('close');
      }
    }

    const mockWs = new MockWs();
    wss.emit('connection', mockWs as unknown as WebSocket, {
      url: '/ws?userId=user-42',
    } as http.IncomingMessage);

    expect(realtime.getClientCount()).toBe(1);
    mockWs.emit(
      'message',
      Buffer.from(JSON.stringify({ type: 'subscribe', symbols: ['NVDA'] })),
    );

    realtime.broadcast({
      type: 'quote_update',
      timestamp: '2026-11-18T20:00:00.000Z',
      quotes: [
        {
          symbol: 'NVDA',
          priceUsd: 142,
          priceCad: 196,
          changeUsd: 1,
          changeCad: 1.38,
          changePct: 0.71,
          previousCloseUsd: 141,
          openUsd: 141,
          highUsd: 143,
          lowUsd: 140,
          volume: 1000,
          fxRate: 1.38,
          updatedAt: '2026-11-18T20:00:00.000Z',
          isStale: false,
          source: 'test',
        },
        {
          symbol: 'AAPL',
          priceUsd: 228,
          priceCad: 315,
          changeUsd: 1,
          changeCad: 1.38,
          changePct: 0.44,
          previousCloseUsd: 227,
          openUsd: 227,
          highUsd: 229,
          lowUsd: 226,
          volume: 1000,
          fxRate: 1.38,
          updatedAt: '2026-11-18T20:00:00.000Z',
          isStale: false,
          source: 'test',
        },
      ],
    });

    const parsedMessages = mockWs.sent.map((s) => JSON.parse(s));
    const quoteMsg = parsedMessages.find((m) => m.type === 'quote_update');
    expect(quoteMsg.quotes).toHaveLength(1);
    expect(quoteMsg.quotes[0].symbol).toBe('NVDA');

    // Verify SSE stream delivery
    const sseReq = new EventEmitter() as unknown as Request;
    Object.assign(sseReq, {
      query: { userId: 'user-42', symbols: 'NVDA' },
      headers: {},
    });
    const sseChunks: string[] = [];
    const sseRes = {
      writableEnded: false,
      setHeader: vi.fn(),
      flushHeaders: vi.fn(),
      write(chunk: string) {
        sseChunks.push(chunk);
        return true;
      },
      end() {
        this.writableEnded = true;
      },
    } as unknown as Response;

    realtime.handleSse(sseReq, sseRes);
    expect(realtime.getClientCount()).toBe(2);
    realtime.sendToUser('user-42', {
      type: 'fx_update',
      timestamp: '2026-11-18T20:01:00.000Z',
      fx: {
        pair: 'USD/CAD',
        base: 'USD',
        quote: 'CAD',
        rate: 1.385,
        updatedAt: '2026-11-18T20:01:00.000Z',
        source: 'test',
        isStale: false,
      },
    });
    expect(sseChunks.some((c) => c.includes('"fx_update"'))).toBe(true);
    (sseReq as unknown as EventEmitter).emit('close');
    expect(realtime.getClientCount()).toBe(1);
  });

  it('wires all 7 routers, /api/health, and /api/stream inside createApp()', async () => {
    const cfg = makeTestConfig();
    const created = await createApp({
      config: cfg,
      disableLiveNetwork: true,
    });
    cleanups.push(async () => {
      await created.close();
    });

    await created.services.market.backfillHistory({
      years: 5,
      symbols: ['NVDA', 'AAPL', '^GSPC'],
    });
    await created.services.market.refreshFxRate();
    await created.services.market.refreshLiveQuotes();

    const healthRes = await dispatchExpress<{
      ok: boolean;
      db: { ok: boolean; engine: string };
      cache: { ok: boolean };
    }>(created.app, {
      method: 'GET',
      path: '/api/health',
      headers: { Origin: 'https://localhost' },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['access-control-allow-origin']).toBe(
      'https://localhost',
    );
    expect(healthRes.body.ok).toBe(true);
    expect(healthRes.body.db.engine).toBe('sqlite');

    const newsRes = await dispatchExpress<{ clusters: unknown[] }>(
      created.app,
      { method: 'GET', path: '/api/news?limit=5' },
    );
    expect(newsRes.status).toBe(200);
    expect(newsRes.body.clusters.length).toBeGreaterThan(0);

    const sentimentRes = await dispatchExpress<{
      symbol: string;
      disclaimer: string;
    }>(created.app, { method: 'GET', path: '/api/sentiment/NVDA' });
    expect(sentimentRes.status).toBe(200);
    expect(sentimentRes.body.symbol).toBe('NVDA');
    expect(sentimentRes.body.disclaimer).toContain('not financial advice');

    const smRes = await dispatchExpress<{
      symbol: string;
      lagNotice: string;
    }>(created.app, { method: 'GET', path: '/api/smart-money/tickers/NVDA' });
    expect(smRes.status).toBe(200);
    expect(smRes.body.symbol).toBe('NVDA');
    expect(smRes.body.lagNotice).toContain('45 days');

    const projRes = await dispatchExpress<{
      symbol: string;
      disclaimer: string;
    }>(created.app, { method: 'GET', path: '/api/projections/NVDA' });
    expect(projRes.status).toBe(200);
    expect(projRes.body.symbol).toBe('NVDA');
    expect(projRes.body.disclaimer).toBe(
      'Projections are estimates, not financial advice.',
    );

    const chatSugRes = await dispatchExpress<{ suggestions: string[] }>(
      created.app,
      {
        method: 'POST',
        path: '/api/chat/suggestions',
        body: { screenContext: { route: '/stock/NVDA', activeSymbol: 'NVDA' } },
      },
    );
    expect(chatSugRes.status).toBe(200);
    expect(chatSugRes.body.suggestions.length).toBeGreaterThan(0);

    const searchRes = await dispatchExpress<{
      tickers: Array<{ symbol: string }>;
      funds: unknown[];
    }>(created.app, { method: 'GET', path: '/api/search?q=NVDA' });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.tickers[0].symbol).toBe('NVDA');
  });
});
