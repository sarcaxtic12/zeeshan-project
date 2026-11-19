import http from 'node:http';
import { PassThrough } from 'node:stream';
import type { Socket } from 'node:net';
import express from 'express';
import { describe, expect, it, vi } from 'vitest';
import type {
  ChatStreamEvent,
  CompareResponse,
  CongressTrade,
  FundProfile,
  HistoryResponse,
  InsiderTrade,
  MarketOverview,
  NewsArticle,
  NewsCluster,
  ProjectionsResponse,
  Quote,
  ScreenContextSnapshot,
  SentimentResponse,
  SmartMoneyTickerResponse,
} from '@meridian/shared';
import { loadConfig, type AppConfig } from '../config.js';
import type {
  MarketService,
  NewsService,
  ProjectionsService,
  SmartMoneyService,
} from '../types/container.js';
import { createChatService } from '../ai/service.js';
import {
  buildSystemInstruction,
  formatContextChipLabel,
  generateSuggestedQuestions,
  serializeScreenContext,
} from '../ai/prompt.js';
import { createToolExecutor } from '../ai/tools.js';
import type { GeminiClientLike } from '../ai/gemini.js';
import { createChatRouter } from '../routes/chat.js';

function makeTestConfig(overrides?: Partial<AppConfig['gemini']>): AppConfig {
  const base = loadConfig();
  return {
    ...base,
    nodeEnv: 'test',
    gemini: {
      ...base.gemini,
      apiKey: undefined,
      modelFast: 'gemini-2.5-flash',
      modelDeep: 'gemini-2.5-pro',
      ...overrides,
    },
  };
}

function createMockServices() {
  const quoteNvda: Quote = {
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    priceUsd: 138.5,
    priceCad: 191.68,
    changeUsd: -3.2,
    changeCad: -4.43,
    changePct: -2.26,
    previousCloseUsd: 141.7,
    openUsd: 141.0,
    highUsd: 142.1,
    lowUsd: 137.4,
    volume: 58_400_000,
    avgVolume: 44_000_000,
    marketCapBillions: 3390,
    fxRate: 1.384,
    updatedAt: '2026-11-18T20:00:00.000Z',
    isStale: false,
    source: 'mock',
  };

  const nvdaArticle: NewsArticle = {
    id: 'art-nvda-1',
    title: 'Nvidia Faces Short-Term Supply Constraints Ahead of Blackwell Ramp',
    snippet: 'Analysts noted modest near-term margin pressure while demand stays elevated.',
    url: 'https://example.com/news/nvda-blackwell',
    source: 'CNBC',
    publishedAt: '2026-11-18T18:30:00.000Z',
    tickers: ['NVDA'],
    sentiment: 'bearish',
    sentimentScore: -0.35,
    sentimentConfidence: 0.82,
    impactTag: 'Supply' as unknown as NewsArticle['impactTag'],
    clusterId: 'cluster-nvda-1',
  };
  nvdaArticle.impactTag = 'Product';

  const nvdaCluster: NewsCluster = {
    clusterId: 'cluster-nvda-1',
    representativeArticle: nvdaArticle,
    sourcesCount: 3,
    sources: ['CNBC', 'MarketWatch', 'Yahoo Finance'],
    articles: [nvdaArticle],
    tickers: ['NVDA'],
    sentiment: 'bearish',
    sentimentScore: -0.35,
    sentimentConfidence: 0.82,
    impactTag: 'Product',
    latestPublishedAt: '2026-11-18T18:30:00.000Z',
  };

  const historyResponse: HistoryResponse = {
    symbol: 'NVDA',
    range: '5Y',
    interval: '1d',
    currency: 'USD',
    fxRate: 1.384,
    bars: [
      {
        date: '2021-11-19',
        timestamp: 1637280000000,
        open: 31,
        high: 32,
        low: 30,
        close: 31.5,
        volume: 42_000_000,
      },
      {
        date: '2024-06-18',
        timestamp: 1718668800000,
        open: 135,
        high: 137,
        low: 132,
        close: 135.5,
        volume: 51_000_000,
      },
      {
        date: '2026-11-18',
        timestamp: 1763424000000,
        open: 141,
        high: 142.1,
        low: 137.4,
        close: 138.5,
        volume: 58_400_000,
      },
    ],
    stats: {
      range: '5Y',
      totalReturnPct: 339.68,
      cagrPct: 34.47,
      maxDrawdown: {
        maxDrawdownPct: -62.5,
        peakDate: '2021-11-29',
        peakPrice: 33.0,
        troughDate: '2022-10-14',
        troughPrice: 12.38,
        peakIndex: 0,
        troughIndex: 1,
      },
      volatilityAnnualizedPct: 48.2,
      periodHigh: 152.0,
      periodLow: 12.38,
      startPrice: 31.5,
      endPrice: 138.5,
    },
    drawdowns: [],
    updatedAt: '2026-11-18T20:00:00.000Z',
  };

  const compareResponse: CompareResponse = {
    range: '1Y',
    symbols: ['NVDA', 'AMD'],
    series: [
      {
        symbol: 'NVDA',
        name: 'NVIDIA Corporation',
        points: [{ date: '2026-11-18', timestamp: 1763424000000, pctReturn: 42.1, closeUsd: 138.5 }],
        totalReturnPct: 42.1,
      },
      {
        symbol: 'AMD',
        name: 'Advanced Micro Devices, Inc.',
        points: [{ date: '2026-11-18', timestamp: 1763424000000, pctReturn: 18.4, closeUsd: 156.2 }],
        totalReturnPct: 18.4,
      },
    ],
    updatedAt: '2026-11-18T20:00:00.000Z',
  };

  const overviewResponse: MarketOverview = {
    benchmark: {
      ...quoteNvda,
      symbol: '^GSPC',
      name: 'S&P 500',
      priceUsd: 5980.25,
      priceCad: 8276.67,
      changePct: 0.42,
    },
    marketStatus: {
      session: 'open',
      label: 'Market Open',
      timezone: 'America/New_York',
      nowIso: '2026-11-18T20:00:00.000Z',
      nextTransitionIso: '2026-11-18T21:00:00.000Z',
      nextTransitionLabel: 'Closes at 4:00 PM ET',
      countdownSec: 3600,
      isTradingDay: true,
    },
    fx: {
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: 1.384,
      updatedAt: '2026-11-18T20:00:00.000Z',
      source: 'Bank of Canada',
      isStale: false,
    },
    gainers: [{ ...quoteNvda, symbol: 'PLTR', changePct: 5.4, priceUsd: 62.1 }],
    losers: [quoteNvda],
    mostMentioned: [
      {
        symbol: 'NVDA',
        name: 'NVIDIA Corporation',
        articleCount: 14,
        sentimentScore: -0.15,
        changePct: -2.26,
      },
    ],
    sentimentMovers: [],
    sectors: [
      {
        sector: 'Technology',
        totalMarketCapBillions: 15000,
        avgChangePct: 0.65,
        stocks: [],
      },
    ],
    updatedAt: '2026-11-18T20:00:00.000Z',
  };

  const sentimentResponse: SentimentResponse = {
    symbol: 'NVDA',
    overallScore: 0.28,
    overallLabel: 'bullish',
    confidence: 0.78,
    mentionCount24h: 1450,
    breakdown: [
      {
        source: 'News',
        score: -0.15,
        label: 'neutral',
        bullishPct: 35,
        neutralPct: 30,
        bearishPct: 35,
        mentionCount: 24,
        updatedAt: '2026-11-18T20:00:00.000Z',
      },
      {
        source: 'Reddit',
        score: 0.45,
        label: 'bullish',
        bullishPct: 62,
        neutralPct: 20,
        bearishPct: 18,
        mentionCount: 980,
        updatedAt: '2026-11-18T20:00:00.000Z',
      },
    ],
    timeline: [],
    eventReactions: [],
    disclaimer: 'Projections are estimates, not financial advice.',
    updatedAt: '2026-11-18T20:00:00.000Z',
  };

  const projectionsResponse: ProjectionsResponse = {
    symbol: 'NVDA',
    currentPriceUsd: 138.5,
    currentPriceCad: 191.68,
    fxRate: 1.384,
    shortTerm: {
      symbol: 'NVDA',
      horizonDays: 5,
      direction: 'bullish',
      momentumScore: 0.32,
      expectedMovePct: 2.1,
      driversSummary: 'Strong institutional demand offsetting supply headlines',
      points: [],
      catalysts: [],
    },
    longTermBands: [
      {
        date: '2027-02-18',
        monthsAhead: 3,
        p10Usd: 120,
        p50Usd: 148,
        p90Usd: 175,
        p10Cad: 166.08,
        p50Cad: 204.83,
        p90Cad: 242.2,
      },
    ],
    analystConsensus: {
      symbol: 'NVDA',
      targetMeanUsd: 165.0,
      targetHighUsd: 200.0,
      targetLowUsd: 125.0,
      impliedUpsidePct: 19.13,
      buyCount: 44,
      holdCount: 5,
      sellCount: 1,
      totalAnalysts: 50,
      consensusLabel: 'Strong Buy',
      recentChanges: [],
      updatedAt: '2026-11-18T20:00:00.000Z',
    },
    methodologyNote: 'GBM Monte Carlo + analyst consensus',
    disclaimer: 'Projections are estimates, not financial advice.',
    updatedAt: '2026-11-18T20:00:00.000Z',
  };

  const smartMoneyResponse: SmartMoneyTickerResponse = {
    symbol: 'NVDA',
    lagNotice: 'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
    institutional: [
      {
        id: '13f-nvda-blackrock',
        fundId: 'blackrock',
        fundName: 'BlackRock',
        fundCik: '0001364742',
        symbol: 'NVDA',
        action: 'INCREASED',
        shares: 185000000,
        sharesChange: 4200000,
        sharesChangePct: 2.32,
        valueUsdThousands: 25622500,
        valueUsd: 25622500000,
        portfolioPct: 4.85,
        reportPeriod: '2026-09-30',
        filingDate: '2026-11-14',
        filingType: '13F-HR',
        edgarUrl: 'https://www.sec.gov/edgar/browse/?CIK=0001364742',
      },
    ],
    insiders: [
      {
        id: 'form4-nvda-1',
        symbol: 'NVDA',
        insiderName: 'Colette Kress',
        role: 'EVP & CFO',
        transactionType: 'SELL',
        shares: 25000,
        priceUsd: 140.2,
        totalValueUsd: 3505000,
        transactionDate: '2026-11-10',
        filingDate: '2026-11-12',
        formType: 'Form 4',
        isNotable: true,
        edgarUrl: 'https://www.sec.gov/edgar/browse/?CIK=0001045810',
      },
    ],
    congress: [
      {
        id: 'cong-nvda-1',
        politician: 'Rep. Nancy Pelosi',
        chamber: 'House',
        party: 'D',
        state: 'CA',
        symbol: 'NVDA',
        transactionType: 'PURCHASE',
        amountRange: '$250,001 - $500,000',
        amountMinUsd: 250001,
        amountMaxUsd: 500000,
        tradeDate: '2026-10-28',
        disclosureDate: '2026-11-08',
        isNotable: true,
        sourceUrl: 'https://disclosures-clerk.house.gov/',
      },
    ],
    notableAlerts: [],
    investorNews: [],
    updatedAt: '2026-11-18T20:00:00.000Z',
  };

  const market: MarketService = {
    getAllQuotes: vi.fn(async () => ({
      quotes: [quoteNvda],
      fx: overviewResponse.fx,
      marketStatus: overviewResponse.marketStatus,
    })),
    getQuote: vi.fn(async (symbol: string) =>
      symbol.toUpperCase() === 'NVDA' ? quoteNvda : null,
    ),
    getTickerDetail: vi.fn(async (symbol: string) =>
      symbol.toUpperCase() === 'NVDA'
        ? {
            profile: {
              symbol: 'NVDA',
              name: 'NVIDIA Corporation',
              sector: 'Technology',
              industry: 'Semiconductors',
              cik: '0001045810',
              description: 'GPU and AI compute leader.',
              aliases: ['Nvidia'],
              baselinePrice: 138.5,
              marketCapBillions: 3390,
              peRatio: 52.4,
              dividendYield: 0.03,
              fiftyTwoWeekLow: 75.6,
              fiftyTwoWeekHigh: 152.0,
              nextEarningsDate: '2027-02-24',
            },
            quote: quoteNvda,
            fx: overviewResponse.fx,
            marketStatus: overviewResponse.marketStatus,
          }
        : null,
    ),
    getHistory: vi.fn(async () => historyResponse),
    compareTickers: vi.fn(async () => compareResponse),
    getFxRate: vi.fn(async () => overviewResponse.fx),
    getMarketStatus: vi.fn(() => overviewResponse.marketStatus),
    getMarketOverview: vi.fn(async () => overviewResponse),
    getEarningsCalendar: vi.fn(async () => []),
    refreshLiveQuotes: vi.fn(async () => undefined),
    refreshFxRate: vi.fn(async () => undefined),
    backfillHistory: vi.fn(async () => ({ processed: 1, barsInserted: 3 })),
  };

  const news: NewsService = {
    getGlobalFeed: vi.fn(async () => ({
      clusters: [nvdaCluster],
      total: 1,
      updatedAt: '2026-11-18T20:00:00.000Z',
    })),
    getTickerNews: vi.fn(async () => ({
      clusters: [nvdaCluster],
      updatedAt: '2026-11-18T20:00:00.000Z',
    })),
    getInvestorNews: vi.fn(async () => []),
    getSentiment: vi.fn(async () => sentimentResponse),
    pollNewsSources: vi.fn(async () => ({
      fetched: 1,
      inserted: 1,
      newClusters: [nvdaCluster],
    })),
  };

  const fundProfile: FundProfile = {
    id: 'blackrock',
    name: 'BlackRock',
    cik: '0001364742',
    manager: 'Larry Fink',
    aumBillions: 10500,
    strategy: 'Index & Active Institutional',
    description: 'Global asset manager.',
    holdings: smartMoneyResponse.institutional,
    lagNotice: smartMoneyResponse.lagNotice,
  };

  const smartMoney: SmartMoneyService = {
    getTickerSmartMoney: vi.fn(async () => smartMoneyResponse),
    getFunds: vi.fn(async () => [fundProfile]),
    getFundProfile: vi.fn(async (id: string) =>
      id === 'blackrock' ? fundProfile : null,
    ),
    getRecentInsiders: vi.fn(async (): Promise<InsiderTrade[]> => smartMoneyResponse.insiders),
    getRecentCongress: vi.fn(async (): Promise<CongressTrade[]> => smartMoneyResponse.congress),
    refreshSmartMoney: vi.fn(async () => undefined),
  };

  const projections: ProjectionsService = {
    getProjections: vi.fn(async () => projectionsResponse),
  };

  return { market, news, smartMoney, projections };
}

function parseSseBody(text: string): ChatStreamEvent[] {
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data:'))
    .map((block) => JSON.parse(block.slice(5).trim()) as ChatStreamEvent);
}

async function dispatchExpress(
  app: express.Express,
  opts: {
    method: 'POST' | 'GET';
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  },
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  json: () => Record<string, unknown>;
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
      // http.ServerResponse prepends HTTP headers when assignSocket is used; strip header block if present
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
        json: () => JSON.parse(bodyText) as Record<string, unknown>,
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

describe('AI Chatbot backend', () => {
  it('serializes ScreenContextSnapshot, generates chip labels, and adapts suggested questions', () => {
    const context: ScreenContextSnapshot = {
      route: '/stock/NVDA',
      activeSymbol: 'NVDA',
      chartRange: '5Y',
      primaryCurrency: 'CAD',
      quote: {
        symbol: 'NVDA',
        priceUsd: 138.5,
        priceCad: 191.68,
        changePct: -2.26,
        fxRate: 1.384,
        isStale: false,
      },
      chartSummary: {
        totalReturnPct: 339.68,
        maxDrawdownPct: -62.5,
        volatilityAnnualizedPct: 48.2,
      },
      visibleNews: [
        {
          id: 'art-nvda-1',
          title: 'Nvidia Faces Short-Term Supply Constraints',
          source: 'CNBC',
          sentiment: 'bearish',
          impactTag: 'Product',
          publishedAt: '2026-11-18T18:30:00.000Z',
        },
      ],
      smartMoneySummary: {
        institutionalCount: 8,
        insiderCount: 3,
        congressCount: 2,
      },
    };

    expect(formatContextChipLabel(context)).toBe('Viewing: NVDA · 5Y chart · 1 news item');

    const serialized = serializeScreenContext(context);
    expect(serialized).toContain('Active Ticker: NVDA');
    expect(serialized).toContain('$138.50 USD / C$191.68 CAD');
    expect(serialized).toContain('[[news:art-nvda-1]]');

    const instruction = buildSystemInstruction(context);
    expect(instruction).toContain('NEVER issue personalized buy, sell, or hold commands');
    expect(instruction).toContain('45 days');

    const suggestions = generateSuggestedQuestions(context);
    expect(suggestions).toHaveLength(4);
    expect(suggestions[0]).toContain('Why did NVDA dip today?');

    const overviewSuggestions = generateSuggestedQuestions({ route: '/' });
    expect(overviewSuggestions[0]).toContain('market overview');
  });

  it('executes all 10 tools and resolves structured citation tokens', async () => {
    const deps = createMockServices();
    const executor = createToolExecutor(deps, {
      route: '/stock/NVDA',
      activeSymbol: 'NVDA',
    });
    const events: ChatStreamEvent[] = [];

    await executor.execute('getQuote', { symbol: '$nvidia' }, (e) => events.push(e));
    await executor.execute('getHistory', { symbol: 'NVDA', range: '5Y' }, (e) => events.push(e));
    await executor.execute('getNews', { symbol: 'NVDA', limit: 5 }, (e) => events.push(e));
    await executor.execute('getSentiment', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getProjections', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('get13F', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getInsiderTrades', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getCongressTrades', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('compareTickers', { symbols: ['NVDA', 'AMD'], range: '1Y' }, (e) =>
      events.push(e),
    );
    await executor.execute('getMarketOverview', {}, (e) => events.push(e));

    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(10);
    expect(events.filter((e) => e.type === 'tool_result')).toHaveLength(10);

    const refs = executor.extractReferencedCitations(
      'News [[news:art-nvda-1]], fund [[filing:13f-nvda-blackrock]], insider [[insider:form4-nvda-1]], congress [[congress:cong-nvda-1]].',
    );
    expect(refs.map((c) => c.kind)).toEqual([
      'news',
      'filing_13f',
      'form4',
      'congress',
    ]);

    const errorOutcome = await executor.execute('unknownTool', {}, (e) => events.push(e));
    expect(errorOutcome.toolCall.status).toBe('error');
    expect(errorOutcome.result.error).toContain('Unknown tool');
  });

  it('provides grounded live-data fallback with guardrails when GEMINI_API_KEY is missing', async () => {
    const deps = createMockServices();
    const service = createChatService({
      config: makeTestConfig({ apiKey: undefined }),
      ...deps,
    });

    const events: ChatStreamEvent[] = [];
    await service.streamChat(
      {
        messages: [
          {
            role: 'user',
            content:
              'Should I buy NVDA right now? Summarize news, 13F moves, insiders, and congress trades.',
          },
        ],
        context: {
          route: '/stock/NVDA',
          activeSymbol: 'NVDA',
          chartRange: '5Y',
        },
      },
      (event) => events.push(event),
    );

    const fullText = events
      .filter((e): e is Extract<ChatStreamEvent, { type: 'token' }> => e.type === 'token')
      .map((e) => e.delta)
      .join('');

    expect(fullText).toContain('GEMINI_API_KEY');
    expect(fullText).toContain('cannot issue personalized buy or sell commands');
    expect(fullText).toContain('138.50 USD');
    expect(fullText).toContain('C$191.68 CAD');
    expect(fullText).toContain('45 days');
    expect(fullText).toContain('Not financial advice');

    const citationsEvent = events.find(
      (e): e is Extract<ChatStreamEvent, { type: 'citations' }> => e.type === 'citations',
    );
    expect(citationsEvent?.citations.length).toBeGreaterThanOrEqual(3);

    const doneEvent = events.find(
      (e): e is Extract<ChatStreamEvent, { type: 'done' }> => e.type === 'done',
    );
    expect(doneEvent?.disclaimer).toContain('Not financial advice');
  });

  it('runs multi-turn Gemini function calling + Google Search grounding and falls back on 429 rate limits', async () => {
    const deps = createMockServices();
    const generateContentStream = vi
      .fn()
      // Round 1: Gemini requests getQuote and getNews
      .mockResolvedValueOnce(
        (async function* () {
          yield {
            functionCalls: [
              { id: 'call_1', name: 'getQuote', args: { symbol: 'NVDA' } },
              { id: 'call_2', name: 'getNews', args: { symbol: 'NVDA', limit: 3 } },
            ],
            candidates: [
              {
                content: {
                  parts: [
                    { functionCall: { id: 'call_1', name: 'getQuote', args: { symbol: 'NVDA' } } },
                    { functionCall: { id: 'call_2', name: 'getNews', args: { symbol: 'NVDA', limit: 3 } } },
                  ],
                },
              },
            ],
          };
        })(),
      )
      // Round 2: Gemini streams final answer + web grounding metadata
      .mockResolvedValueOnce(
        (async function* () {
          yield {
            text: 'NVDA dipped -2.26% today to $138.50 USD / C$191.68 CAD following supply headlines [[news:art-nvda-1]]. ',
            candidates: [
              {
                groundingMetadata: {
                  groundingChunks: [
                    {
                      web: {
                        uri: 'https://investor.nvidia.com/',
                        title: 'NVIDIA Investor Relations',
                      },
                    },
                  ],
                },
              },
            ],
          };
          yield {
            text: 'Analysts maintain a Strong Buy consensus target of $165.00 USD.',
          };
        })(),
      );

    const mockClient: GeminiClientLike = {
      models: { generateContentStream },
    };

    const service = createChatService({
      config: makeTestConfig({ apiKey: 'server-test-key' }),
      ...deps,
      createClient: () => mockClient,
    });

    const events: ChatStreamEvent[] = [];
    await service.streamChat(
      {
        messages: [{ role: 'user', content: 'Why did Nvidia dip today?' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA' },
        deepAnalysis: true,
        enableGoogleSearch: true,
      },
      (event) => events.push(event),
    );

    expect(generateContentStream).toHaveBeenCalledTimes(2);
    const firstCallParams = generateContentStream.mock.calls[0][0];
    expect(firstCallParams.model).toBe('gemini-2.5-pro');
    expect(firstCallParams.config?.tools).toHaveLength(2);

    const fullText = events
      .filter((e): e is Extract<ChatStreamEvent, { type: 'token' }> => e.type === 'token')
      .map((e) => e.delta)
      .join('');
    expect(fullText).toContain('NVDA dipped -2.26%');
    // Guardrail auto-appends non-financial-advice note when targets/outlook are mentioned without one
    expect(fullText).toContain('Not financial advice');

    const citations = events.find(
      (e): e is Extract<ChatStreamEvent, { type: 'citations' }> => e.type === 'citations',
    )?.citations;
    expect(citations?.some((c) => c.kind === 'news' && c.id === 'art-nvda-1')).toBe(true);
    expect(citations?.some((c) => c.kind === 'web')).toBe(true);

    // Rate-limit fallback test
    const rateLimitedClient: GeminiClientLike = {
      models: {
        generateContentStream: vi.fn().mockRejectedValue(new Error('429 RESOURCE_EXHAUSTED')),
      },
    };
    const rateLimitService = createChatService({
      config: makeTestConfig({ apiKey: 'server-test-key' }),
      ...deps,
      createClient: () => rateLimitedClient,
    });

    const rlEvents: ChatStreamEvent[] = [];
    await rateLimitService.streamChat(
      {
        messages: [{ role: 'user', content: 'Why did NVDA move?' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA' },
      },
      (e) => rlEvents.push(e),
    );
    const rlText = rlEvents
      .filter((e): e is Extract<ChatStreamEvent, { type: 'token' }> => e.type === 'token')
      .map((e) => e.delta)
      .join('');
    expect(rlText).toContain('Rate-Limit Fallback');
    expect(rlEvents.some((e) => e.type === 'done')).toBe(true);

    // AbortSignal cancellation mid-stream stops cleanly without emitting error/done
    const abortController = new AbortController();
    const abortableClient: GeminiClientLike = {
      models: {
        generateContentStream: vi.fn().mockResolvedValueOnce(
          (async function* () {
            yield { text: 'First chunk ' };
            abortController.abort();
            yield { text: 'Should not arrive' };
          })(),
        ),
      },
    };
    const abortService = createChatService({
      config: makeTestConfig({ apiKey: 'server-test-key' }),
      ...deps,
      createClient: () => abortableClient,
    });
    const abortedEvents: ChatStreamEvent[] = [];
    await abortService.streamChat(
      {
        messages: [{ role: 'user', content: 'Explain NVDA' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA' },
      },
      (e) => abortedEvents.push(e),
      abortController.signal,
    );
    expect(abortedEvents.some((e) => e.type === 'error')).toBe(false);
    expect(abortedEvents.some((e) => e.type === 'done')).toBe(false);
    expect(
      abortedEvents
        .filter((e): e is Extract<ChatStreamEvent, { type: 'token' }> => e.type === 'token')
        .map((e) => e.delta)
        .join(''),
    ).toBe('First chunk ');

    // Upstream error with secret URL key never leaks into client-visible fallback markdown
    const secretErrorClient: GeminiClientLike = {
      models: {
        generateContentStream: vi
          .fn()
          .mockRejectedValue(
            new Error(
              'Fetch failed for https://generativelanguage.googleapis.com/v1beta?key=AIzaSecretLeak999',
            ),
          ),
      },
    };
    const secretLeakService = createChatService({
      config: makeTestConfig({ apiKey: 'AIzaSecretLeak999' }),
      ...deps,
      createClient: () => secretErrorClient,
    });
    const secretEvents: ChatStreamEvent[] = [];
    await secretLeakService.streamChat(
      {
        messages: [{ role: 'user', content: 'Why did NVDA move?' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA' },
      },
      (e) => secretEvents.push(e),
    );
    const serializedEvents = JSON.stringify(secretEvents);
    expect(serializedEvents).not.toContain('AIzaSecretLeak999');
    expect(serializedEvents).not.toContain('?key=');
    expect(serializedEvents).toContain('Live Data Fallback');
  });

  it('serves /api/chat/suggestions, SSE /api/chat/stream, validation, and rate limit', async () => {
    const deps = createMockServices();
    const chat = createChatService({
      config: makeTestConfig({ apiKey: undefined }),
      ...deps,
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/api/chat',
      createChatRouter({ chat, ...deps }, { rateLimitPerMinute: 2 }),
    );

    // Suggestions endpoint
    const badSug = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/chat/suggestions',
      body: {},
    });
    expect(badSug.status).toBe(400);

    const goodSug = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/chat/suggestions',
      body: {
        screenContext: {
          route: '/stock/NVDA',
          activeSymbol: 'NVDA',
          chartRange: '5Y',
        },
      },
    });
    expect(goodSug.status).toBe(200);
    const goodSugBody = goodSug.json() as { suggestions: string[] };
    expect(goodSugBody.suggestions).toHaveLength(4);
    expect(goodSugBody.suggestions[0]).toContain('Why did NVDA dip today?');

    // Stream validation error
    const badStream = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/chat/stream',
      body: { messages: [], context: { route: '/' } },
    });
    expect(badStream.status).toBe(400);

    // Stream SSE response
    const streamRes = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/chat/stream',
      headers: { 'X-Client-Id': 'test-client-1' },
      body: {
        messages: [{ role: 'user', content: 'Summarize NVDA news today.' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA', chartRange: '5Y' },
      },
    });

    expect(streamRes.status).toBe(200);
    expect(String(streamRes.headers['content-type'])).toContain('text/event-stream');
    const parsedEvents = parseSseBody(streamRes.text);
    expect(parsedEvents.some((e) => e.type === 'tool_call')).toBe(true);
    expect(parsedEvents.some((e) => e.type === 'token')).toBe(true);
    expect(parsedEvents.some((e) => e.type === 'done')).toBe(true);

    // Second request allowed, third hits 429 rate limit
    const secondRes = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/chat/stream',
      headers: { 'X-Client-Id': 'test-client-1' },
      body: {
        messages: [{ role: 'user', content: 'Check 13F moves for NVDA' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA' },
      },
    });
    expect(secondRes.status).toBe(200);

    const thirdRes = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/chat/stream',
      headers: { 'X-Client-Id': 'test-client-1' },
      body: {
        messages: [{ role: 'user', content: 'Check insiders for NVDA' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA' },
      },
    });
    expect(thirdRes.status).toBe(429);

    // Unexpected thrown errors from chat.streamChat emit safe generic error without leaking secrets
    const throwingApp = express();
    throwingApp.use(express.json());
    throwingApp.use(
      '/api/chat',
      createChatRouter({
        chat: {
          streamChat: vi
            .fn()
            .mockRejectedValue(
              new Error('Upstream error https://example.com?key=TopSecretKey777'),
            ),
        },
        ...deps,
      }),
    );
    const errRes = await dispatchExpress(throwingApp, {
      method: 'POST',
      path: '/api/chat/stream',
      headers: { 'X-Client-Id': 'test-client-err' },
      body: {
        messages: [{ role: 'user', content: 'Hello' }],
        context: { route: '/' },
      },
    });
    expect(errRes.status).toBe(200);
    expect(errRes.text).not.toContain('TopSecretKey777');
    expect(errRes.text).toContain('STREAM_ERROR');
  });
});
