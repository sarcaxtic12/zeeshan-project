import { EventEmitter } from 'node:events';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import {
  FUNDS,
  TICKERS,
  type CongressTrade,
  type FundProfile,
  type InsiderTrade,
  type InstitutionalHolding,
  type NewsArticle,
} from '@meridian/shared';
import express, { type Express } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  CongressAdapter,
  EdgarAdapter,
  HttpStatusError,
  SEC_13F_LAG_NOTICE,
  TokenBucketRateLimiter,
  createSecSmartMoneyOrchestrator,
  diff13FHoldings,
  generateFallbackSmartMoneyData,
  parse13FInfoTableXml,
  parseForm4Xml,
  parseStockActAmountRange,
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
  let congress: CongressTrade[] = [];

  const stub = {
    async init() {},
    async close() {},
    async healthCheck() {
      return { ok: true, engine: 'sqlite' as const, latencyMs: 1 };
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
    async upsertCongressTrades(items: readonly CongressTrade[]) {
      const byId = new Map(congress.map((t) => [t.id, t]));
      for (const item of items) {
        byId.set(item.id, { ...item });
      }
      congress = Array.from(byId.values());
    },
    async getCongressTrades(filters?: {
      symbol?: string;
      chamber?: 'House' | 'Senate';
      politician?: string;
      limit?: number;
    }) {
      let list = congress.slice();
      if (filters?.symbol) {
        const upper = filters.symbol.toUpperCase();
        list = list.filter((t) => t.symbol.toUpperCase() === upper);
      }
      if (filters?.chamber) {
        list = list.filter((t) => t.chamber === filters.chamber);
      }
      if (filters?.politician) {
        const query = filters.politician.toLowerCase();
        list = list.filter((t) =>
          t.politician.toLowerCase().includes(query),
        );
      }
      list.sort((a, b) => b.disclosureDate.localeCompare(a.disclosureDate));
      return list.slice(0, filters?.limit ?? 100).map((t) => ({ ...t }));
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
    async healthCheck() {
      return { ok: true, engine: 'memory' as const };
    },
    async close() {},
  };
}

function createMockRealtime(): RealtimeHub {
  return {
    broadcast() {},
    broadcastToSymbol() {},
    sendToUser() {},
    getClientCount() {
      return 0;
    },
  };
}

describe('SEC Rate Limiter & Backoff Retry', () => {
  it('enforces <= 8 requests per second with steady token pacing', async () => {
    let virtualNow = 0;
    const grants: number[] = [];

    const limiter = new TokenBucketRateLimiter({
      maxRequestsPerSecond: 12, // Should clamp to 8 req/s
      now: () => virtualNow,
      sleep: async (ms: number) => {
        virtualNow += ms;
      },
    });

    expect(limiter.maxRequestsPerSecond).toBe(8);

    await Promise.all(
      Array.from({ length: 10 }, async () => {
        await limiter.acquire();
        grants.push(virtualNow);
      }),
    );

    expect(grants).toHaveLength(10);
    // 10 requests at 8 req/s (125ms interval) must take at least 9 * 125 = 1125ms
    expect(grants[9] - grants[0]).toBeGreaterThanOrEqual(1125);
    // Check rolling 1000ms window never has > 8 requests
    for (let i = 0; i < grants.length; i += 1) {
      const inWindow = grants.filter(
        (ts) => ts >= grants[i] && ts < grants[i] + 1000,
      );
      expect(inWindow.length).toBeLessThanOrEqual(8);
    }
  });

  it('retries 429 responses with exponential backoff and succeeds', async () => {
    const delays: number[] = [];
    let attempts = 0;

    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          const { HttpStatusError } = await import(
            '../adapters/sec/rateLimiter.js'
          );
          throw new HttpStatusError(429, 'https://data.sec.gov/test', 250);
        }
        return 'ok';
      },
      {
        maxRetries: 3,
        baseDelayMs: 50,
        jitterFactor: 0,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
    expect(delays).toEqual([250, 250]);
  });
});

describe('SEC EDGAR Form 4 & 13F/13D/13G Parsing', () => {
  it('parses SEC Form 4 XML transactions accurately via fast-xml-parser', () => {
    const form4Xml = `<?xml version="1.0"?>
    <ownershipDocument>
      <schemaVersion>X0508</schemaVersion>
      <documentType>4</documentType>
      <periodOfReport>2026-11-10</periodOfReport>
      <issuer>
        <issuerCik>0001045810</issuerCik>
        <issuerName>NVIDIA CORP</issuerName>
        <issuerTradingSymbol>NVDA</issuerTradingSymbol>
      </issuer>
      <reportingOwner>
        <reportingOwnerId>
          <rptOwnerCik>0001197649</rptOwnerCik>
          <rptOwnerName>Huang Jen Hsun</rptOwnerName>
        </reportingOwnerId>
        <reportingOwnerRelationship>
          <isDirector>1</isDirector>
          <isOfficer>1</isOfficer>
          <isTenPercentOwner>0</isTenPercentOwner>
          <officerTitle>President and CEO</officerTitle>
        </reportingOwnerRelationship>
      </reportingOwner>
      <nonDerivativeTable>
        <nonDerivativeTransaction>
          <securityTitle><value>Common Stock</value></securityTitle>
          <transactionDate><value>2026-11-08</value></transactionDate>
          <transactionCoding>
            <transactionFormType>4</transactionFormType>
            <transactionCode>P</transactionCode>
            <equitySwapInvolved>0</equitySwapInvolved>
          </transactionCoding>
          <transactionAmounts>
            <transactionShares><value>15000</value></transactionShares>
            <transactionPricePerShare><value>140.50<footnoteId id="F1"/></value></transactionPricePerShare>
            <transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode>
          </transactionAmounts>
          <postTransactionAmounts>
            <sharesOwnedFollowingTransaction><value>850000</value></sharesOwnedFollowingTransaction>
          </postTransactionAmounts>
        </nonDerivativeTransaction>
        <nonDerivativeTransaction>
          <securityTitle><value>Common Stock</value></securityTitle>
          <transactionDate><value>2026-11-09</value></transactionDate>
          <transactionCoding>
            <transactionFormType>4</transactionFormType>
            <transactionCode>S</transactionCode>
            <equitySwapInvolved>0</equitySwapInvolved>
          </transactionCoding>
          <transactionAmounts>
            <transactionShares><value>2000</value></transactionShares>
            <transactionPricePerShare><value>142.00</value></transactionPricePerShare>
            <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode>
          </transactionAmounts>
          <postTransactionAmounts>
            <sharesOwnedFollowingTransaction><value>848000</value></sharesOwnedFollowingTransaction>
          </postTransactionAmounts>
        </nonDerivativeTransaction>
        <nonDerivativeTransaction>
          <securityTitle><value>Common Stock</value></securityTitle>
          <transactionDate><value>2026-11-09</value></transactionDate>
          <transactionCoding>
            <transactionFormType>4</transactionFormType>
            <transactionCode>G</transactionCode>
          </transactionCoding>
          <transactionAmounts>
            <transactionShares><value>500</value></transactionShares>
            <transactionPricePerShare><value>0</value></transactionPricePerShare>
            <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode>
          </transactionAmounts>
        </nonDerivativeTransaction>
      </nonDerivativeTable>
    </ownershipDocument>`;

    const trades = parseForm4Xml(form4Xml, {
      accessionNumber: '0001045810-26-000199',
      filingDate: '2026-11-10',
      edgarUrl: 'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000199/form4.xml',
    });

    expect(trades).toHaveLength(2);
    expect(trades[0]).toMatchObject({
      symbol: 'NVDA',
      insiderName: 'Huang Jen Hsun',
      role: 'President and CEO',
      transactionType: 'BUY',
      shares: 15000,
      priceUsd: 140.5,
      totalValueUsd: 2107500,
      sharesOwnedAfter: 850000,
      transactionDate: '2026-11-08',
      filingDate: '2026-11-10',
      formType: 'Form 4',
    });
    expect(trades[1]).toMatchObject({
      transactionType: 'SELL',
      shares: 2000,
      priceUsd: 142,
      totalValueUsd: 284000,
    });
  });

  it('parses 13F-HR XML holdings, aggregates duplicate rows, and computes QoQ diffs', () => {
    const q3Xml = `<?xml version="1.0" encoding="UTF-8"?>
    <ns1:informationTable xmlns:ns1="http://www.sec.gov/edgar/document/thirteenf/informationtable">
      <ns1:infoTable>
        <ns1:nameOfIssuer>NVIDIA CORP</ns1:nameOfIssuer>
        <ns1:titleOfClass>COM</ns1:titleOfClass>
        <ns1:cusip>67066G104</ns1:cusip>
        <ns1:value>280000000</ns1:value>
        <ns1:shrsOrPrnAmt>
          <ns1:sshPrnamt>2000000</ns1:sshPrnamt>
          <ns1:sshPrnamtType>SH</ns1:sshPrnamtType>
        </ns1:shrsOrPrnAmt>
      </ns1:infoTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>APPLE INC</ns1:nameOfIssuer>
        <ns1:titleOfClass>COM</ns1:titleOfClass>
        <ns1:cusip>037833100</ns1:cusip>
        <ns1:value>114000000</ns1:value>
        <ns1:shrsOrPrnAmt>
          <ns1:sshPrnamt>500000</ns1:sshPrnamt>
          <ns1:sshPrnamtType>SH</ns1:sshPrnamtType>
        </ns1:shrsOrPrnAmt>
      </ns1:infoTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>APPLE INC</ns1:nameOfIssuer>
        <ns1:titleOfClass>COM</ns1:titleOfClass>
        <ns1:cusip>037833100</ns1:cusip>
        <ns1:value>114000000</ns1:value>
        <ns1:shrsOrPrnAmt>
          <ns1:sshPrnamt>500000</ns1:sshPrnamt>
          <ns1:sshPrnamtType>SH</ns1:sshPrnamtType>
        </ns1:shrsOrPrnAmt>
      </ns1:infoTable>
      <ns1:infoTable>
        <ns1:nameOfIssuer>MICROSOFT CORP</ns1:nameOfIssuer>
        <ns1:titleOfClass>COM</ns1:titleOfClass>
        <ns1:cusip>594918104</ns1:cusip>
        <ns1:value>85000000</ns1:value>
        <ns1:shrsOrPrnAmt>
          <ns1:sshPrnamt>200000</ns1:sshPrnamt>
          <ns1:sshPrnamtType>SH</ns1:sshPrnamtType>
        </ns1:shrsOrPrnAmt>
      </ns1:infoTable>
    </ns1:informationTable>`;

    const q2Xml = `<?xml version="1.0" encoding="UTF-8"?>
    <informationTable>
      <infoTable>
        <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
        <cusip>67066G104</cusip>
        <value>140000000</value>
        <shrsOrPrnAmt><sshPrnamt>1000000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>APPLE INC</nameOfIssuer>
        <cusip>037833100</cusip>
        <value>228000000</value>
        <shrsOrPrnAmt><sshPrnamt>1000000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
      </infoTable>
      <infoTable>
        <nameOfIssuer>INTEL CORP</nameOfIssuer>
        <cusip>458140100</cusip>
        <value>25000000</value>
        <shrsOrPrnAmt><sshPrnamt>1000000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
      </infoTable>
    </informationTable>`;

    const q3 = parse13FInfoTableXml(q3Xml, {
      fundId: 'coatue',
      fundName: 'Coatue Management',
      fundCik: '0001135730',
      reportPeriod: '2026-09-30',
      filingDate: '2026-11-14',
    });

    const q2 = parse13FInfoTableXml(q2Xml, {
      fundId: 'coatue',
      fundName: 'Coatue Management',
      fundCik: '0001135730',
      reportPeriod: '2026-06-30',
      filingDate: '2026-08-14',
    });

    const diffed = diff13FHoldings(q3, q2);
    const bySymbol = new Map(diffed.map((h) => [h.symbol, h]));

    expect(bySymbol.get('NVDA')?.action).toBe('INCREASED');
    expect(bySymbol.get('NVDA')?.sharesChange).toBe(1000000);
    expect(bySymbol.get('AAPL')?.action).toBe('HELD');
    expect(bySymbol.get('AAPL')?.shares).toBe(1000000);
    expect(bySymbol.get('MSFT')?.action).toBe('NEW');
    expect(bySymbol.get('INTC')?.action).toBe('EXITED');
    expect(bySymbol.get('INTC')?.shares).toBe(0);
    expect(bySymbol.get('INTC')?.sharesChange).toBe(-1000000);
  });

  it('sends descriptive User-Agent header to SEC EDGAR submissions & XML endpoints', async () => {
    const capturedUserAgents: string[] = [];
    const form4Xml = `<?xml version="1.0"?>
    <ownershipDocument>
      <issuer><issuerTradingSymbol>AAPL</issuerTradingSymbol></issuer>
      <reportingOwner>
        <reportingOwnerId><rptOwnerName>Timothy D. Cook</rptOwnerName></reportingOwnerId>
        <reportingOwnerRelationship><isOfficer>1</isOfficer><officerTitle>CEO</officerTitle></reportingOwnerRelationship>
      </reportingOwner>
      <nonDerivativeTable>
        <nonDerivativeTransaction>
          <transactionDate><value>2026-11-12</value></transactionDate>
          <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
          <transactionAmounts>
            <transactionShares><value>5000</value></transactionShares>
            <transactionPricePerShare><value>225.00</value></transactionPricePerShare>
          </transactionAmounts>
        </nonDerivativeTransaction>
      </nonDerivativeTable>
    </ownershipDocument>`;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      capturedUserAgents.push(headers['User-Agent']);
      const url = String(input);
      if (url.includes('submissions/CIK0000320193.json')) {
        return new Response(
          JSON.stringify({
            cik: '0000320193',
            name: 'Apple Inc.',
            filings: {
              recent: {
                accessionNumber: ['0000320193-26-000055'],
                filingDate: ['2026-11-13'],
                reportDate: ['2026-11-12'],
                form: ['4'],
                primaryDocument: ['xslF345X05/wk-form4.xml'],
                primaryDocDescription: ['FORM 4'],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('wk-form4.xml')) {
        return new Response(form4Xml, { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });

    const userAgent = 'MeridianTestAgent/1.0 (verify@meridian-research.example)';
    const edgar = new EdgarAdapter({
      userAgent,
      fetchImpl: mockFetch as unknown as typeof fetch,
      rateLimiter: new TokenBucketRateLimiter({
        maxRequestsPerSecond: 8,
        sleep: async () => {},
      }),
    });

    const apple = TICKERS.find((t) => t.symbol === 'AAPL')!;
    const trades = await edgar.fetchForm4TradesForTicker(apple, 2);

    expect(trades).toHaveLength(1);
    expect(trades[0].symbol).toBe('AAPL');
    expect(trades[0].totalValueUsd).toBe(1125000);
    expect(capturedUserAgents.length).toBeGreaterThanOrEqual(2);
    expect(capturedUserAgents.every((ua) => ua === userAgent)).toBe(true);
  });
});

describe('Congressional STOCK Act Adapter', () => {
  it('parses Quiver Quantitative trades and STOCK Act amount ranges', async () => {
    expect(parseStockActAmountRange('$15,001 - $50,000')).toEqual({
      amountRange: '$15,001 - $50,000',
      amountMinUsd: 15001,
      amountMaxUsd: 50000,
    });
    expect(parseStockActAmountRange('Over $5,000,000')).toEqual({
      amountRange: '$5,000,000+',
      amountMinUsd: 5000000,
      amountMaxUsd: 10000000,
    });

    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify([
          {
            Representative: 'Nancy Pelosi',
            House: 'Representatives',
            Party: 'D',
            State: 'CA',
            Ticker: 'NVDA',
            Transaction: 'Purchase',
            Range: '$500,001 - $1,000,000',
            TransactionDate: '2026-10-25',
            ReportDate: '2026-11-12',
          },
        ]),
        { status: 200 },
      ),
    );

    const adapter = new CongressAdapter({
      quiverApiKey: 'test-quiver-key',
      fetchImpl: mockFetch as unknown as typeof fetch,
      enablePublicFallback: false,
    });

    const res = await adapter.fetchTrades();
    expect(res.source).toBe('quiver');
    expect(res.trades).toHaveLength(1);
    expect(res.trades[0]).toMatchObject({
      politician: 'Nancy Pelosi',
      chamber: 'House',
      party: 'D',
      symbol: 'NVDA',
      transactionType: 'PURCHASE',
      amountMinUsd: 500001,
      amountMaxUsd: 1000000,
    });
  });

  it('strips API key query parameters from HttpStatusError and handles FMP errors safely', async () => {
    const secretKey = 'super-secret-fmp-key-123';
    const rawUrl = `https://financialmodelingprep.com/api/v4/senate-trading?symbol=NVDA&apikey=${secretKey}`;
    expect(sanitizeSecUrl(rawUrl)).toBe(
      'https://financialmodelingprep.com/api/v4/senate-trading',
    );
    const err = new HttpStatusError(500, rawUrl);
    expect(err.url).not.toContain(secretKey);
    expect(err.message).not.toContain(secretKey);

    const mockFailFetch = vi.fn(async () => new Response('Bad', { status: 401 }));
    const fmpAdapter = new CongressAdapter({
      fmpApiKey: secretKey,
      fetchImpl: mockFailFetch as unknown as typeof fetch,
      enablePublicFallback: false,
    });
    const res = await fmpAdapter.fetchTrades({ symbol: 'NVDA' });
    expect(res).toEqual({ source: 'none', trades: [] });
  });
});

describe('Fallback Coverage & Notable Activity Detection', () => {
  it('covers all 12 marquee funds and all 100 Top 100 tickers with all 5 holding actions', () => {
    const bundle = generateFallbackSmartMoneyData(new Date('2026-11-19T12:00:00Z'));

    expect(bundle.lagNotice).toBe(
      'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
    );
    expect(bundle.funds).toHaveLength(FUNDS.length);

    const fundIdsWithHoldings = new Set(bundle.institutional.map((h) => h.fundId));
    for (const fund of FUNDS) {
      expect(fundIdsWithHoldings.has(fund.id)).toBe(true);
    }

    const instSymbols = new Set(bundle.institutional.map((h) => h.symbol));
    const insiderSymbols = new Set(bundle.insiders.map((t) => t.symbol));
    const congressSymbols = new Set(bundle.congress.map((t) => t.symbol));

    for (const ticker of TICKERS) {
      expect(instSymbols.has(ticker.symbol)).toBe(true);
      expect(insiderSymbols.has(ticker.symbol)).toBe(true);
      expect(congressSymbols.has(ticker.symbol)).toBe(true);
    }

    const actions = new Set(bundle.institutional.map((h) => h.action));
    expect(actions.has('NEW')).toBe(true);
    expect(actions.has('INCREASED')).toBe(true);
    expect(actions.has('HELD')).toBe(true);
    expect(actions.has('REDUCED')).toBe(true);
    expect(actions.has('EXITED')).toBe(true);
  });

  it('detects insider cluster buying (>= 2 distinct insiders within 14d), large trades, congress trades, and 13D stakes', () => {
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
      // Same insider buying twice should NOT trigger cluster buy on TSLA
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
      // 15 days apart (> 14d window) should NOT trigger cluster buy on AMD
      {
        id: 't5',
        symbol: 'AMD',
        insiderName: 'Insider One',
        role: 'Director',
        transactionType: 'BUY',
        shares: 1000,
        priceUsd: 140,
        totalValueUsd: 140000,
        transactionDate: '2026-10-20',
        filingDate: '2026-10-21',
        formType: 'Form 4',
      },
      {
        id: 't6',
        symbol: 'AMD',
        insiderName: 'Insider Two',
        role: 'CFO',
        transactionType: 'BUY',
        shares: 1000,
        priceUsd: 140,
        totalValueUsd: 140000,
        transactionDate: '2026-11-04',
        filingDate: '2026-11-05',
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

    const congress: CongressTrade[] = [
      {
        id: 'c-1',
        politician: 'Nancy Pelosi',
        chamber: 'House',
        party: 'D',
        state: 'CA',
        symbol: 'NVDA',
        transactionType: 'PURCHASE',
        amountRange: '$1,000,001 - $5,000,000',
        amountMinUsd: 1000001,
        amountMaxUsd: 5000000,
        tradeDate: '2026-10-28',
        disclosureDate: '2026-11-14',
      },
    ];

    const analysis = analyzeSmartMoneyNotable({
      institutional,
      insiders,
      congress,
    });

    const kinds = new Set(analysis.alerts.map((a) => a.kind));
    expect(kinds.has('cluster_insider_buy')).toBe(true);
    expect(kinds.has('large_insider_trade')).toBe(true);
    expect(kinds.has('activist_13d')).toBe(true);
    expect(kinds.has('large_congress_trade')).toBe(true);

    // Ensure cluster buy did NOT fire for TSLA or AMD
    const clusterSymbols = analysis.alerts
      .filter((a) => a.kind === 'cluster_insider_buy')
      .map((a) => a.symbol);
    expect(clusterSymbols).toEqual(['INTC']);

    // Ensure insider trades inside cluster and >= $1M are flagged
    const intcTrades = analysis.annotatedInsiders.filter(
      (t) => t.symbol === 'INTC',
    );
    expect(intcTrades.every((t) => t.isNotable)).toBe(true);
    expect(detectNotableAlerts({ institutional, insiders, congress })).toHaveLength(
      analysis.alerts.length,
    );
  });
});

describe('SmartMoneyService & Express Router', () => {
  function setupApp() {
    const config = loadConfig();
    const storage = createMockStorage();
    const cache = createMockCache();
    const realtime = createMockRealtime();

    const mockInvestorNews: NewsArticle[] = [
      {
        id: 'news-nvda-13f',
        title: 'Hedge Funds Increase NVDA Stakes Ahead of AI Infrastructure Cycle',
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
        if (!symbol) {
          return mockInvestorNews;
        }
        return mockInvestorNews.filter((n) => n.tickers.includes(symbol));
      },
    } as unknown as NewsService;

    const service = createSmartMoneyService({
      storage,
      cache,
      realtime,
      newsService: mockNewsService,
      config,
    });

    const app = express();
    app.use('/api/smart-money', createSmartMoneyRouter(service));

    return { app, service, storage };
  }

  async function invokeExpressGet(
    app: Express,
    url: string,
  ): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const socket = new EventEmitter() as unknown as Socket;
      Object.assign(socket, {
        writable: true,
        readable: true,
        remoteAddress: '127.0.0.1',
        destroy() {},
        cork() {},
        uncork() {},
        write() {
          return true;
        },
        end() {},
      });

      const req = new IncomingMessage(socket);
      req.method = 'GET';
      req.url = url;
      req.headers = { host: 'localhost' };

      const res = new ServerResponse(req);
      const chunks: Buffer[] = [];
      const originalWrite = res.write.bind(res);
      const originalEnd = res.end.bind(res);

      res.write = ((chunk: any, ...args: any[]) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        return originalWrite(chunk, ...args);
      }) as typeof res.write;

      res.end = ((chunk?: any, ...args: any[]) => {
        if (chunk && typeof chunk !== 'function') {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const rawText = Buffer.concat(chunks).toString('utf8');
        let body: unknown = rawText;
        try {
          body = rawText ? JSON.parse(rawText) : {};
        } catch {
          // keep raw string
        }
        resolve({ status: res.statusCode, body });
        return originalEnd(chunk, ...args);
      }) as typeof res.end;

      app(req, res, (err?: unknown) => {
        if (err) {
          reject(err);
        } else if (!res.writableEnded) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: 'Not found' }));
        }
      });
    });
  }

  it('serves GET /tickers/:symbol with lagNotice, institutional, insiders, congress, notableAlerts, and investorNews', async () => {
    const { app } = setupApp();

    const res = await invokeExpressGet(app, '/api/smart-money/tickers/nvda');
    expect(res.status).toBe(200);
    expect(res.body.symbol).toBe('NVDA');
    expect(res.body.lagNotice).toBe(SEC_13F_LAG_NOTICE);
    expect(res.body.institutional.length).toBeGreaterThan(0);
    expect(res.body.insiders.length).toBeGreaterThan(0);
    expect(res.body.congress.length).toBeGreaterThan(0);
    expect(res.body.notableAlerts.length).toBeGreaterThan(0);
    expect(res.body.investorNews).toHaveLength(1);
    expect(res.body.investorNews[0].id).toBe('news-nvda-13f');
  });

  it('serves GET /funds and GET /funds/:fundId with top holdings, sector concentration, and 404 on unknown fund', async () => {
    const { app } = setupApp();

    const listRes = await invokeExpressGet(app, '/api/smart-money/funds');
    expect(listRes.status).toBe(200);
    expect(listRes.body.funds).toHaveLength(12);
    expect(listRes.body.lagNotice).toBe(SEC_13F_LAG_NOTICE);

    const detailRes = await invokeExpressGet(
      app,
      '/api/smart-money/funds/berkshire-hathaway',
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.id).toBe('berkshire-hathaway');
    expect(detailRes.body.lagNotice).toBe(SEC_13F_LAG_NOTICE);
    expect(detailRes.body.holdings.length).toBeGreaterThan(0);
    expect(detailRes.body.topSectors.length).toBeGreaterThan(0);

    const notFoundRes = await invokeExpressGet(
      app,
      '/api/smart-money/funds/does-not-exist',
    );
    expect(notFoundRes.status).toBe(404);
  });

  it('serves filtered GET /insiders, GET /congress, and GET /alerts endpoints with query validation', async () => {
    const { app } = setupApp();

    const insidersRes = await invokeExpressGet(
      app,
      '/api/smart-money/insiders?symbol=INTC&notableOnly=true&limit=10',
    );
    expect(insidersRes.status).toBe(200);
    expect(insidersRes.body.trades.length).toBeGreaterThanOrEqual(3);
    expect(
      insidersRes.body.trades.every(
        (t: InsiderTrade) => t.symbol === 'INTC' && t.isNotable === true,
      ),
    ).toBe(true);

    const congressRes = await invokeExpressGet(
      app,
      '/api/smart-money/congress?chamber=Senate&limit=10',
    );
    expect(congressRes.status).toBe(200);
    expect(congressRes.body.trades.length).toBeGreaterThan(0);
    expect(
      congressRes.body.trades.every(
        (t: CongressTrade) => t.chamber === 'Senate',
      ),
    ).toBe(true);

    const badCongressRes = await invokeExpressGet(
      app,
      '/api/smart-money/congress?chamber=Parliament',
    );
    expect(badCongressRes.status).toBe(400);

    const alertsRes = await invokeExpressGet(
      app,
      '/api/smart-money/alerts?symbol=INTC',
    );
    expect(alertsRes.status).toBe(200);
    expect(
      alertsRes.body.alerts.some(
        (a: { kind: string }) => a.kind === 'cluster_insider_buy',
      ),
    ).toBe(true);
    expect(
      alertsRes.body.alerts.some(
        (a: { kind: string }) => a.kind === 'activist_13d',
      ),
    ).toBe(true);

    const allAlertsRes = await invokeExpressGet(app, '/api/smart-money/alerts');
    expect(allAlertsRes.status).toBe(200);
    expect(allAlertsRes.body.alerts.length).toBeGreaterThan(0);

    const brkRes = await invokeExpressGet(
      app,
      '/api/smart-money/tickers/BRK.B',
    );
    expect(brkRes.status).toBe(200);
    expect(brkRes.body.symbol).toBe('BRK.B');
  });

  it('fetches mocked 13F-HR infotable + 13D filings and orchestrates live merge with graceful fallback', async () => {
    const infoTableThousandsXml = `<?xml version="1.0"?>
    <informationTable>
      <infoTable>
        <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
        <cusip>67066G104</cusip>
        <value>283000</value>
        <shrsOrPrnAmt><sshPrnamt>2000000</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
      </infoTable>
    </informationTable>`;

    const sc13dDoc = `
      <html><body>
      NAMES OF REPORTING PERSONS: Pershing Square Capital Management
      PERCENT OF CLASS REPRESENTED BY AMOUNT IN ROW (11): 6.2%
      </body></html>`;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('CIK0001067983.json')) {
        return new Response(
          JSON.stringify({
            name: 'BERKSHIRE HATHAWAY INC',
            filings: {
              recent: {
                accessionNumber: ['0001067983-26-000011'],
                filingDate: ['2026-11-14'],
                reportDate: ['2026-09-30'],
                form: ['13F-HR'],
                primaryDocument: ['primary_doc.xml'],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('000106798326000011/index.json')) {
        return new Response(
          JSON.stringify({
            directory: { item: [{ name: 'infotable.xml', size: 1200 }] },
          }),
          { status: 200 },
        );
      }
      if (url.includes('000106798326000011/infotable.xml')) {
        return new Response(infoTableThousandsXml, { status: 200 });
      }
      if (url.includes('CIK0001045810.json')) {
        return new Response(
          JSON.stringify({
            name: 'NVIDIA CORP',
            filings: {
              recent: {
                accessionNumber: ['0001045810-26-000222'],
                filingDate: ['2026-11-15'],
                reportDate: ['2026-11-15'],
                form: ['SC 13D'],
                primaryDocument: ['sc13d.htm'],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('sc13d.htm')) {
        return new Response(sc13dDoc, { status: 200 });
      }
      return new Response('Upstream unavailable', { status: 503 });
    });

    const edgar = new EdgarAdapter({
      fetchImpl: mockFetch as unknown as typeof fetch,
      rateLimiter: new TokenBucketRateLimiter({
        maxRequestsPerSecond: 8,
        sleep: async () => {},
      }),
    });

    const berkshire = FUNDS.find((f) => f.id === 'berkshire-hathaway')!;
    const live13F = await edgar.fetchFund13FHoldings(berkshire);
    expect(live13F).toHaveLength(1);
    expect(live13F[0].symbol).toBe('NVDA');
    // Auto-detected thousands: 283000 * 1000 = $283,000,000
    expect(live13F[0].valueUsd).toBe(283_000_000);

    const nvda = TICKERS.find((t) => t.symbol === 'NVDA')!;
    const live13D = await edgar.fetch13DGFilingsForTicker(nvda, 2);
    expect(live13D).toHaveLength(1);
    expect(live13D[0].filingType).toBe('13D');
    expect(live13D[0].ownershipPct).toBe(6.2);

    const orchestrator = createSecSmartMoneyOrchestrator({
      config: loadConfig(),
      edgarAdapter: edgar,
      congressAdapter: new CongressAdapter({
        fetchImpl: mockFetch as unknown as typeof fetch,
        enablePublicFallback: true,
      }),
      enableLiveFetch: true,
      priorityEdgarFundIds: ['berkshire-hathaway'],
      priorityEdgarSymbols: ['NVDA'],
    });

    const snapshot = await orchestrator.loadSnapshot();
    expect(snapshot.sources.edgarLiveCount).toBeGreaterThanOrEqual(2);
    expect(snapshot.funds).toHaveLength(12);
    expect(snapshot.congress.length).toBeGreaterThanOrEqual(100);
    expect(
      snapshot.congress.every((c) => c.tradeDate <= c.disclosureDate),
    ).toBe(true);

    // Verify service works with fallback investorNews when newsService is omitted
    const standaloneService = createSmartMoneyService({
      storage: createMockStorage(),
      cache: createMockCache(),
      realtime: createMockRealtime(),
      config: loadConfig(),
      orchestrator,
    });
    const nvdaData = await standaloneService.getTickerSmartMoney('NVDA');
    expect(nvdaData.investorNews.length).toBeGreaterThan(0);
    expect(nvdaData.lagNotice).toBe(SEC_13F_LAG_NOTICE);
  });

  it('deduplicates holdings by latest reportPeriod then filingDate (tie-breaking on valueUsd) across fund profiles, fund list, and ticker smart money', async () => {
    const { service, storage } = setupApp();

    const berkshire = FUNDS.find((f) => f.id === 'berkshire-hathaway')!;
    const coatue = FUNDS.find((f) => f.id === 'coatue')!;
    await storage.upsertFunds([
      { ...berkshire },
      { ...coatue },
    ]);

    const duplicateHoldings: InstitutionalHolding[] = [
      // Same reportPeriod ('2026-09-30'), two filing dates ('2026-11-13' vs '2026-11-15').
      // Older filing deliberately has larger valueUsd to verify filingDate takes precedence.
      {
        id: '13f-hr-berkshire-hathaway-AAPL-2026-09-30',
        fundId: 'berkshire-hathaway',
        fundName: berkshire.name,
        fundCik: berkshire.cik,
        symbol: 'AAPL',
        companyName: 'Apple Inc.',
        action: 'REDUCED',
        shares: 350_000_000,
        sharesChange: -40_000_000,
        sharesChangePct: -10.2,
        valueUsdThousands: 80_000_000,
        valueUsd: 80_000_000_000,
        portfolioPct: 40.0,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-13',
        filingType: '13F-HR',
      },
      {
        id: '13f-berkshire-hathaway-AAPL-2026-09-30',
        fundId: 'berkshire-hathaway',
        fundName: berkshire.name,
        fundCik: berkshire.cik,
        symbol: 'AAPL',
        companyName: 'Apple Inc.',
        action: 'HELD',
        shares: 300_000_000,
        sharesChange: 0,
        sharesChangePct: 0,
        valueUsdThousands: 70_000_000,
        valueUsd: 70_000_000_000,
        portfolioPct: 35.0,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-15',
        filingType: '13F-HR',
      },
      // Earlier reportPeriod ('2026-06-30') with later filingDate string must lose to newer reportPeriod ('2026-09-30').
      {
        id: '13f-berkshire-hathaway-AXP-2026-06-30',
        fundId: 'berkshire-hathaway',
        fundName: berkshire.name,
        fundCik: berkshire.cik,
        symbol: 'AXP',
        companyName: 'American Express Company',
        action: 'HELD',
        shares: 200_000_000,
        sharesChange: 0,
        sharesChangePct: 0,
        valueUsdThousands: 50_000_000,
        valueUsd: 50_000_000_000,
        portfolioPct: 25.0,
        reportPeriod: '2026-06-30',
        filingDate: '2026-11-16',
        filingType: '13F-HR',
      },
      {
        id: '13f-berkshire-hathaway-AXP-2026-09-30',
        fundId: 'berkshire-hathaway',
        fundName: berkshire.name,
        fundCik: berkshire.cik,
        symbol: 'AXP',
        companyName: 'American Express Company',
        action: 'HELD',
        shares: 120_000_000,
        sharesChange: 0,
        sharesChangePct: 0,
        valueUsdThousands: 30_000_000,
        valueUsd: 30_000_000_000,
        portfolioPct: 15.0,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-15',
        filingType: '13F-HR',
      },
      // Exact tie on reportPeriod and filingDate: higher valueUsd must win.
      {
        id: '13f-hr-berkshire-hathaway-KO-2026-09-30',
        fundId: 'berkshire-hathaway',
        fundName: berkshire.name,
        fundCik: berkshire.cik,
        symbol: 'KO',
        companyName: 'The Coca-Cola Company',
        action: 'HELD',
        shares: 150_000_000,
        sharesChange: 0,
        sharesChangePct: 0,
        valueUsdThousands: 10_000_000,
        valueUsd: 10_000_000_000,
        portfolioPct: 5.0,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-15',
        filingType: '13F-HR',
      },
      {
        id: '13f-berkshire-hathaway-KO-2026-09-30',
        fundId: 'berkshire-hathaway',
        fundName: berkshire.name,
        fundCik: berkshire.cik,
        symbol: 'KO',
        companyName: 'The Coca-Cola Company',
        action: 'INCREASED',
        shares: 300_000_000,
        sharesChange: 25_000_000,
        sharesChangePct: 9.1,
        valueUsdThousands: 20_000_000,
        valueUsd: 20_000_000_000,
        portfolioPct: 10.0,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-15',
        filingType: '13F-HR',
      },
      // Second fund with duplicate filings on AAPL to test getTickerSmartMoney deduplication by fundId.
      {
        id: '13f-hr-coatue-AAPL-2026-09-30',
        fundId: 'coatue',
        fundName: coatue.name,
        fundCik: coatue.cik,
        symbol: 'AAPL',
        companyName: 'Apple Inc.',
        action: 'HELD',
        shares: 10_000_000,
        sharesChange: 0,
        sharesChangePct: 0,
        valueUsdThousands: 2_300_000,
        valueUsd: 2_300_000_000,
        portfolioPct: 4.8,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-13',
        filingType: '13F-HR',
      },
      {
        id: '13f-coatue-AAPL-2026-09-30',
        fundId: 'coatue',
        fundName: coatue.name,
        fundCik: coatue.cik,
        symbol: 'AAPL',
        companyName: 'Apple Inc.',
        action: 'INCREASED',
        shares: 8_000_000,
        sharesChange: 1_000_000,
        sharesChangePct: 14.3,
        valueUsdThousands: 1_800_000,
        valueUsd: 1_800_000_000,
        portfolioPct: 3.7,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-15',
        filingType: '13F-HR',
      },
    ];

    await storage.upsertInstitutionalHoldings(duplicateHoldings);

    // Direct helper check
    const directDeduped = dedupeHoldingsByLatestFiling(
      duplicateHoldings.filter((h) => h.fundId === 'berkshire-hathaway'),
      'symbol',
    );
    expect(directDeduped.map((h) => h.id)).toEqual([
      '13f-berkshire-hathaway-AAPL-2026-09-30',
      '13f-berkshire-hathaway-AXP-2026-09-30',
      '13f-berkshire-hathaway-KO-2026-09-30',
    ]);

    // Fund profile reflects deduplicated holdings, portfolioPct sum, and topSectors
    const profile = await service.getFundProfile('berkshire-hathaway');
    expect(profile).not.toBeNull();
    expect(profile!.latestReportPeriod).toBe('2026-09-30');
    expect(profile!.latestFilingDate).toBe('2026-11-15');
    expect(profile!.holdings).toHaveLength(3);
    expect(profile!.holdings!.map((h) => h.symbol)).toEqual(['AAPL', 'AXP', 'KO']);
    expect(profile!.holdings!.map((h) => h.id)).toEqual([
      '13f-berkshire-hathaway-AAPL-2026-09-30',
      '13f-berkshire-hathaway-AXP-2026-09-30',
      '13f-berkshire-hathaway-KO-2026-09-30',
    ]);

    const totalPortfolioPct = profile!.holdings!.reduce(
      (sum, h) => sum + h.portfolioPct,
      0,
    );
    expect(totalPortfolioPct).toBe(60);
    expect(profile!.topSectors).toEqual([
      { sector: 'Information Technology', pct: 58.3 },
      { sector: 'Financials', pct: 25 },
      { sector: 'Consumer Staples', pct: 16.7 },
    ]);

    // getFunds() uses deduplicated holdings for topSectors & latest dates
    const funds = await service.getFunds();
    const berkshireSummary = funds.find((f) => f.id === 'berkshire-hathaway');
    expect(berkshireSummary).toBeDefined();
    expect(berkshireSummary!.latestReportPeriod).toBe('2026-09-30');
    expect(berkshireSummary!.latestFilingDate).toBe('2026-11-15');
    expect(berkshireSummary!.topSectors).toEqual([
      { sector: 'Information Technology', pct: 58.3 },
      { sector: 'Financials', pct: 25 },
      { sector: 'Consumer Staples', pct: 16.7 },
    ]);

    // getTickerSmartMoney() deduplicates institutional holders by fundId keeping latest filing
    const aaplSmartMoney = await service.getTickerSmartMoney('AAPL');
    expect(aaplSmartMoney.institutional).toHaveLength(2);
    expect(aaplSmartMoney.institutional.map((h) => h.fundId)).toEqual([
      'berkshire-hathaway',
      'coatue',
    ]);
    expect(aaplSmartMoney.institutional.map((h) => h.id)).toEqual([
      '13f-berkshire-hathaway-AAPL-2026-09-30',
      '13f-coatue-AAPL-2026-09-30',
    ]);
    expect(aaplSmartMoney.institutional[0].portfolioPct).toBe(35);
    expect(aaplSmartMoney.institutional[1].portfolioPct).toBe(3.7);
  });
});
