import { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import {
  FUNDS,
  getTickerProfile,
  type FundProfile,
  type InsiderTrade,
  type InstitutionalHolding,
  type NewsArticle,
  type Sec8kFilingEvent,
} from '@meridian/shared';
import express, { type Express } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  EdgarAdapter,
  HttpStatusError,
  SEC_13F_LAG_NOTICE,
  TokenBucketRateLimiter,
  decodeSec8kItems,
  diff13FHoldings,
  parse13FInfoTableXml,
  parseForm4Xml,
  parseSec8kAtomFeed,
  sanitizeSecUrl,
  withRetry,
} from '../adapters/sec/index.js';
import { loadConfig } from '../config.js';
import {
  analyzeSmartMoneyNotable,
  detectNotableAlerts,
} from '../pipelines/smart-money/notable.js';
import {
  createSmartMoneyService,
  dedupeHoldingsByLatestFiling,
} from '../pipelines/smart-money/service.js';
import { createSmartMoneyRouter } from '../routes/smartMoney.js';
import type {
  CacheAdapter,
  NewsService,
  RealtimeHub,
  StorageAdapter,
} from '../types/container.js';

function createMockStorage(): StorageAdapter {
  let funds: FundProfile[] = [];
  let holdings: InstitutionalHolding[] = [];
  let insiders: InsiderTrade[] = [];
  let sec8k: Sec8kFilingEvent[] = [];

  const stub = {
    async init() {},
    async close() {},
    async healthCheck() {
      return {
        ok: true,
        engine: 'sqlite' as const,
        latencyMs: 1,
        dbSizeBytes: 0,
        lastBackupAt: null,
        lastBackupFile: null,
      };
    },
    async upsertFunds(items: readonly FundProfile[]) {
      funds = items.map((f) => ({ ...f }));
    },
    async getFunds() {
      return funds.map((f) => ({ ...f }));
    },
    async upsertInstitutionalHoldings(items: readonly InstitutionalHolding[]) {
      const byId = new Map(holdings.map((h) => [h.id, h]));
      for (const item of items) {
        byId.set(item.id, { ...item });
      }
      holdings = Array.from(byId.values());
    },
    async getInstitutionalHoldingsBySymbol(symbol: string) {
      const upper = symbol.toUpperCase();
      return holdings
        .filter((h) => h.symbol.toUpperCase() === upper)
        .map((h) => ({ ...h }));
    },
    async getInstitutionalHoldingsByFund(fundId: string) {
      const lower = fundId.toLowerCase();
      return holdings
        .filter((h) => h.fundId.toLowerCase() === lower)
        .map((h) => ({ ...h }));
    },
    async upsertInsiderTrades(items: readonly InsiderTrade[]) {
      const byId = new Map(insiders.map((t) => [t.id, t]));
      for (const item of items) {
        byId.set(item.id, { ...item });
      }
      insiders = Array.from(byId.values());
    },
    async getInsiderTrades(filters?: {
      symbol?: string;
      notableOnly?: boolean;
      limit?: number;
    }) {
      let list = insiders.slice();
      if (filters?.symbol) {
        const upper = filters.symbol.toUpperCase();
        list = list.filter((t) => t.symbol.toUpperCase() === upper);
      }
      if (filters?.notableOnly) {
        list = list.filter((t) => Boolean(t.isNotable));
      }
      list.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
      return list.slice(0, filters?.limit ?? 100).map((t) => ({ ...t }));
    },
    async upsertSec8kEvents(items: readonly Sec8kFilingEvent[]) {
      let inserted = 0;
      const byId = new Map(sec8k.map((e) => [e.id, e]));
      for (const item of items) {
        if (!byId.has(item.id)) inserted += 1;
        byId.set(item.id, { ...item });
      }
      sec8k = Array.from(byId.values());
      return inserted;
    },
    async getSec8kEvents(filters?: {
      symbol?: string;
      severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM';
      limit?: number;
    }) {
      let list = sec8k.slice();
      if (filters?.symbol) {
        const upper = filters.symbol.toUpperCase();
        list = list.filter((e) => e.symbol.toUpperCase() === upper);
      }
      if (filters?.severity) {
        list = list.filter((e) => e.severity === filters.severity);
      }
      list.sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));
      return list.slice(0, filters?.limit ?? 50).map((e) => ({ ...e }));
    },
  };

  return stub as unknown as StorageAdapter;
}

function createMockCache(): CacheAdapter {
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
    async publish() {},
    async subscribe() {
      return async () => {};
    },
    size() {
      return store.size;
    },
    async healthCheck() {
      return { ok: true, engine: 'memory' as const, entries: store.size };
    },
    async close() {
      store.clear();
    },
  };
}

function createMockRealtime(): RealtimeHub {
  return {
    broadcast() {},
    broadcastToSymbol() {},
    getClientCount() {
      return 0;
    },
  };
}

async function invokeExpressGet(
  app: Express,
  url: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket & PassThrough;
    Object.assign(socket, {
      remoteAddress: '127.0.0.1',
      encrypted: false,
    });

    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = url;
    req.headers = { host: 'localhost' };

    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.assignSocket(socket);

    const record = (chunk: unknown): void => {
      if (chunk === undefined || chunk === null) return;
      chunks.push(
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'),
      );
    };

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      record(chunk);
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk !== 'function') record(chunk);
      const out = (origEnd as (...args: unknown[]) => typeof res)(
        chunk,
        ...rest,
      );
      const rawText = Buffer.concat(chunks).toString('utf8');
      const headerEnd = rawText.indexOf('\r\n\r\n');
      const bodyText =
        rawText.startsWith('HTTP/1.1 ') && headerEnd >= 0
          ? rawText.slice(headerEnd + 4)
          : rawText;
      let parsed: Record<string, unknown> = {};
      if (bodyText.trim().startsWith('{') || bodyText.trim().startsWith('[')) {
        try {
          parsed = JSON.parse(bodyText) as Record<string, unknown>;
        } catch {
          parsed = { raw: bodyText };
        }
      }
      resolve({ status: res.statusCode, body: parsed });
      return out;
    }) as typeof res.end;

    res.on('error', reject);
    app(req, res);
    queueMicrotask(() => {
      req.push(null);
    });
  });
}

describe('SEC Rate Limiter & Backoff Retry', () => {
  it('enforces <= 8 requests per second with steady token pacing', async () => {
    let now = 1_000;
    const sleeps: number[] = [];
    const limiter = new TokenBucketRateLimiter({
      maxRequestsPerSecond: 8,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });

    for (let i = 0; i < 4; i++) {
      await limiter.acquire();
    }
    expect(sleeps.length).toBeGreaterThanOrEqual(3);
    expect(sleeps.every((ms) => ms >= 125)).toBe(true);
  });

  it('retries 429 responses with exponential backoff and succeeds', async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new HttpStatusError(429, 'https://data.sec.gov/test');
        }
        return 'ok';
      },
      {
        maxRetries: 3,
        baseDelayMs: 10,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
    expect(sleeps).toHaveLength(2);
    expect(
      sanitizeSecUrl('https://data.sec.gov/test?apikey=secret123&x=1'),
    ).not.toContain('secret123');
  });
});

describe('SEC EDGAR Form 4, 13F-HR & Form 8-K Decoding', () => {
  it('parses SEC Form 4 XML transactions accurately via fast-xml-parser', () => {
    const form4Xml = `<?xml version="1.0"?>
      <ownershipDocument>
        <issuer><issuerCik>0001045810</issuerCik><issuerTradingSymbol>NVDA</issuerTradingSymbol></issuer>
        <reportingOwner>
          <reportingOwnerId><rptOwnerName>Jensen Huang</rptOwnerName></reportingOwnerId>
          <reportingOwnerRelationship><isOfficer>1</isOfficer><officerTitle>President and CEO</officerTitle></reportingOwnerRelationship>
        </reportingOwner>
        <nonDerivativeTable>
          <nonDerivativeTransaction>
            <transactionDate><value>2026-11-10</value></transactionDate>
            <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
            <transactionAmounts>
              <transactionShares><value>15000</value></transactionShares>
              <transactionPricePerShare><value>140.00</value></transactionPricePerShare>
            </transactionAmounts>
            <postTransactionAmounts>
              <sharesOwnedFollowingTransaction><value>75000000</value></sharesOwnedFollowingTransaction>
            </postTransactionAmounts>
          </nonDerivativeTransaction>
        </nonDerivativeTable>
      </ownershipDocument>`;

    const trades = parseForm4Xml(form4Xml, {
      symbol: 'NVDA',
      filingDate: '2026-11-12',
      accessionNumber: '0001045810-26-000101',
      edgarUrl: 'https://www.sec.gov/Archives/edgar/data/1045810/test.xml',
    });

    expect(trades).toHaveLength(1);
    expect(trades[0].symbol).toBe('NVDA');
    expect(trades[0].insiderName).toBe('Jensen Huang');
    expect(trades[0].transactionType).toBe('BUY');
    expect(trades[0].totalValueUsd).toBe(2_100_000);
  });

  it('parses 13F-HR XML holdings, aggregates duplicate rows, and computes QoQ diffs', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <informationTable>
        <infoTable>
          <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
          <titleOfClass>COM</titleOfClass>
          <cusip>67066G104</cusip>
          <value>1200000</value>
          <shrsOrPrnAmt><sshPrnamt>8000000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
        </infoTable>
        <infoTable>
          <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
          <titleOfClass>COM</titleOfClass>
          <cusip>67066G104</cusip>
          <value>300000</value>
          <shrsOrPrnAmt><sshPrnamt>2000000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
        </infoTable>
      </informationTable>`;

    const fund = FUNDS[0]!;
    const currentRows = parse13FInfoTableXml(xml, {
      fundId: fund.id,
      fundName: fund.name,
      fundCik: fund.cik,
      reportPeriod: '2026-09-30',
      filingDate: '2026-11-14',
      edgarUrl: 'https://www.sec.gov/edgar/test',
    });
    expect(currentRows).toHaveLength(1);
    expect(currentRows[0].shares).toBe(10_000_000);

    const diffed = diff13FHoldings(currentRows, [
      {
        ...currentRows[0],
        id: 'prev-nvda',
        shares: 8_000_000,
        reportPeriod: '2026-06-30',
        filingDate: '2026-08-14',
      },
    ]);

    expect(diffed).toHaveLength(1);
    expect(diffed[0].action).toBe('INCREASED');
    expect(diffed[0].sharesChange).toBe(2_000_000);
  });

  it('decodes SEC Form 8-K item codes (5.02, 4.02, 1.05, 2.02) and parses Atom feed', () => {
    const decodedCrit = decodeSec8kItems(['5.02', '4.02']);
    expect(decodedCrit.severity).toBe('CRITICAL');
    expect(decodedCrit.itemLabels.length).toBe(2);

    const decodedHigh = decodeSec8kItems(['2.02']);
    expect(decodedHigh.severity).toBe('HIGH');

    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>8-K - NVIDIA CORP (0001045810) (Filer)</title>
          <link rel="alternate" href="https://www.sec.gov/Archives/edgar/data/1045810/000104581026000555/nvda8k.htm" />
          <summary>Current report — Item 5.02 Departure of Directors or Certain Officers; Item 4.02 Non-Reliance on Previously Issued Financial Statements</summary>
          <updated>2026-11-18T16:15:00-05:00</updated>
        </entry>
      </feed>`;

    const parsed = parseSec8kAtomFeed(atomXml);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].symbol).toBe('NVDA');
    expect(parsed[0].itemCodes).toContain('5.02');
    expect(parsed[0].itemCodes).toContain('4.02');
    expect(parsed[0].severity).toBe('CRITICAL');
  });

  it('sends descriptive User-Agent header to SEC EDGAR submissions endpoint', async () => {
    const headersSeen: string[] = [];
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const h = init?.headers as Record<string, string> | undefined;
      if (h?.['User-Agent']) headersSeen.push(h['User-Agent']);
      return new Response(
        JSON.stringify({
          cik: '0001045810',
          name: 'NVIDIA CORP',
          filings: {
            recent: {
              accessionNumber: [],
              filingDate: [],
              reportDate: [],
              form: [],
              primaryDocument: [],
              items: [],
            },
          },
        }),
        { status: 200 },
      );
    });

    const edgar = new EdgarAdapter({
      userAgent: 'MeridianResearch/2.0 (owner@meridian.local)',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    await edgar.fetchForm4TradesForTicker(getTickerProfile('NVDA')!);
    expect(headersSeen[0]).toContain('MeridianResearch');
  });
});

describe('V2 Notable Activity Detection (Zero Congress)', () => {
  it('detects insider cluster buying (>= 2 distinct insiders within 14d), large trades, 13D stakes, and SEC 8-K events', () => {
    const insiders: InsiderTrade[] = [
      {
        id: 't1',
        symbol: 'INTC',
        insiderName: 'Alice CEO',
        role: 'CEO',
        transactionType: 'BUY',
        shares: 10000,
        priceUsd: 25,
        totalValueUsd: 250000,
        transactionDate: '2026-11-05',
        filingDate: '2026-11-06',
        formType: 'Form 4',
      },
      {
        id: 't2',
        symbol: 'INTC',
        insiderName: 'Bob CFO',
        role: 'CFO',
        transactionType: 'BUY',
        shares: 50000,
        priceUsd: 25,
        totalValueUsd: 1250000,
        transactionDate: '2026-11-12',
        filingDate: '2026-11-13',
        formType: 'Form 4',
      },
      {
        id: 't3',
        symbol: 'TSLA',
        insiderName: 'Same Insider',
        role: 'Director',
        transactionType: 'BUY',
        shares: 500,
        priceUsd: 300,
        totalValueUsd: 150000,
        transactionDate: '2026-11-02',
        filingDate: '2026-11-03',
        formType: 'Form 4',
      },
      {
        id: 't4',
        symbol: 'TSLA',
        insiderName: 'Same Insider',
        role: 'Director',
        transactionType: 'BUY',
        shares: 500,
        priceUsd: 300,
        totalValueUsd: 150000,
        transactionDate: '2026-11-06',
        filingDate: '2026-11-07',
        formType: 'Form 4',
      },
    ];

    const institutional: InstitutionalHolding[] = [
      {
        id: 'h-13d',
        fundId: 'pershing-square',
        fundName: 'Pershing Square',
        fundCik: '0001336528',
        symbol: 'PYPL',
        action: 'NEW',
        shares: 54000000,
        sharesChange: 54000000,
        sharesChangePct: 100,
        valueUsdThousands: 4600000,
        valueUsd: 4600000000,
        portfolioPct: 24.5,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-12',
        filingType: '13D',
      },
    ];

    const sec8k: Sec8kFilingEvent[] = [
      {
        id: '0001045810-26-000555',
        symbol: 'NVDA',
        cik: '0001045810',
        companyName: 'NVIDIA Corporation',
        itemCodes: ['5.02'],
        itemLabels: ['Departure/Election of Directors or Officers'],
        severity: 'CRITICAL',
        filingDate: '2026-11-18',
        acceptedAt: '2026-11-18T21:00:00Z',
        edgarUrl: 'https://www.sec.gov/edgar/nvda-8k',
        summary: 'Executive transition disclosed under Item 5.02',
        provenance: 'live',
        asOf: '2026-11-18T21:00:00Z',
      },
    ];

    const analysis = analyzeSmartMoneyNotable({
      institutional,
      insiders,
      sec8k,
    });

    const kinds = new Set(analysis.alerts.map((a) => a.kind));
    expect(kinds.has('cluster_insider_buy')).toBe(true);
    expect(kinds.has('large_insider_trade')).toBe(true);
    expect(kinds.has('activist_13d')).toBe(true);
    expect(kinds.has('sec_8k_material')).toBe(true);

    const clusterSymbols = analysis.alerts
      .filter((a) => a.kind === 'cluster_insider_buy')
      .map((a) => a.symbol);
    expect(clusterSymbols).toEqual(['INTC']);
    expect(
      detectNotableAlerts({ institutional, insiders, sec8k }),
    ).toHaveLength(analysis.alerts.length);
  });
});

describe('V2 SmartMoneyService & Express Router (SEC 8-K, Form 4, Lazy 13F — Zero Congress)', () => {
  function setupApp() {
    const config = loadConfig();
    const storage = createMockStorage();
    const cache = createMockCache();
    const realtime = createMockRealtime();

    const mockInvestorNews: NewsArticle[] = [
      {
        id: 'news-nvda-13f',
        title:
          'Hedge Funds Increase NVDA Stakes Ahead of AI Infrastructure Cycle',
        snippet: 'Quarterly 13F filings show increased institutional ownership.',
        url: 'https://example.com/nvda-13f',
        source: 'SEC Digest',
        publishedAt: '2026-11-15T12:00:00Z',
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.72,
        sentimentConfidence: 0.9,
        impactTag: 'Smart Money',
        isInvestorNews: true,
      },
    ];

    const mockNewsService = {
      async getInvestorNews(symbol?: string) {
        if (!symbol) return mockInvestorNews;
        return mockInvestorNews.filter((n) => n.tickers.includes(symbol));
      },
    } as unknown as NewsService;

    const service = createSmartMoneyService({
      storage,
      cache,
      realtime,
      newsService: mockNewsService,
      config,
      orchestrator: {
        loadSnapshot: async () => ({
          funds: [...FUNDS],
          institutional: [],
          insiders: [],
          sec8k: [],
          lagNotice: SEC_13F_LAG_NOTICE,
          sources: {
            edgarLiveCount: 0,
            sec8kLiveCount: 0,
            usedFallback: false,
          },
        }),
        fetchTickerLive: async () => ({
          institutional: [],
          insiders: [],
          sec8k: [],
        }),
        fetchFund13FLive: async () => [],
        fetchRecent8kLive: async () => [],
      },
    });

    const app = express();
    app.use('/api/smart-money', createSmartMoneyRouter(service));

    return { app, service, storage };
  }

  it('serves GET /tickers/:symbol, GET /8k, GET /insiders, GET /funds, and returns 404 on removed /congress', async () => {
    const { app, storage } = setupApp();

    await storage.upsertSec8kEvents([
      {
        id: 'acc-nvda-8k-1',
        symbol: 'NVDA',
        cik: '0001045810',
        companyName: 'NVIDIA Corporation',
        itemCodes: ['5.02'],
        itemLabels: ['Departure/Election of Officers'],
        severity: 'CRITICAL',
        filingDate: '2026-11-18',
        acceptedAt: '2026-11-18T21:00:00Z',
        edgarUrl: 'https://www.sec.gov/nvda-8k',
        summary: 'Form 8-K Item 5.02 filing',
        provenance: 'live',
        asOf: '2026-11-18T21:00:00Z',
      },
    ]);

    await storage.upsertInsiderTrades([
      {
        id: 'f4-nvda-1',
        symbol: 'NVDA',
        insiderName: 'Director A',
        role: 'Director',
        transactionType: 'BUY',
        shares: 5000,
        priceUsd: 140,
        totalValueUsd: 700000,
        transactionDate: '2026-11-15',
        filingDate: '2026-11-16',
        formType: 'Form 4',
        isNotable: true,
        isClusterBuy: true,
      },
      {
        id: 'f4-nvda-2',
        symbol: 'NVDA',
        insiderName: 'Director B',
        role: 'CFO',
        transactionType: 'BUY',
        shares: 10000,
        priceUsd: 140,
        totalValueUsd: 1400000,
        transactionDate: '2026-11-16',
        filingDate: '2026-11-17',
        formType: 'Form 4',
        isNotable: true,
        isClusterBuy: true,
      },
    ]);

    const tickerRes = await invokeExpressGet(
      app,
      '/api/smart-money/tickers/NVDA',
    );
    expect(tickerRes.status).toBe(200);
    expect(tickerRes.body.lagNotice).toBe(SEC_13F_LAG_NOTICE);
    expect((tickerRes.body.sec8k as unknown[]).length).toBe(1);
    expect((tickerRes.body.insiders as unknown[]).length).toBe(2);
    expect('congress' in tickerRes.body).toBe(false);

    const sec8kRes = await invokeExpressGet(
      app,
      '/api/smart-money/8k?symbol=NVDA',
    );
    expect(sec8kRes.status).toBe(200);
    expect((sec8kRes.body.events as unknown[]).length).toBe(1);

    const insidersRes = await invokeExpressGet(
      app,
      '/api/smart-money/insiders?symbol=NVDA&clusterOnly=true',
    );
    expect(insidersRes.status).toBe(200);
    expect((insidersRes.body.trades as unknown[]).length).toBe(2);

    const fundsRes = await invokeExpressGet(app, '/api/smart-money/funds');
    expect(fundsRes.status).toBe(410);
    expect(fundsRes.body.error).toBe('endpoint_retired');

    const fundDetailRes = await invokeExpressGet(
      app,
      '/api/smart-money/funds/berkshire-hathaway',
    );
    expect(fundDetailRes.status).toBe(410);
    expect(fundDetailRes.body.error).toBe('endpoint_retired');

    const removedCongress = await invokeExpressGet(
      app,
      '/api/smart-money/congress',
    );
    expect(removedCongress.status).toBe(404);
  });

  it('deduplicates holdings by latest reportPeriod then filingDate', () => {
    const deduped = dedupeHoldingsByLatestFiling([
      {
        id: 'old',
        fundId: 'berkshire-hathaway',
        fundName: 'Berkshire Hathaway',
        fundCik: '0001067983',
        symbol: 'AAPL',
        action: 'HELD',
        shares: 400_000_000,
        sharesChange: 0,
        sharesChangePct: 0,
        valueUsdThousands: 80_000_000,
        valueUsd: 80_000_000_000,
        portfolioPct: 30,
        reportPeriod: '2026-06-30',
        filingDate: '2026-08-14',
        filingType: '13F-HR',
      },
      {
        id: 'new',
        fundId: 'berkshire-hathaway',
        fundName: 'Berkshire Hathaway',
        fundCik: '0001067983',
        symbol: 'AAPL',
        action: 'REDUCED',
        shares: 300_000_000,
        sharesChange: -100_000_000,
        sharesChangePct: -25,
        valueUsdThousands: 65_000_000,
        valueUsd: 65_000_000_000,
        portfolioPct: 24,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-14',
        filingType: '13F-HR',
      },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].id).toBe('new');
  });
});
