import http from 'node:http';
import { PassThrough } from 'node:stream';
import type { Socket } from 'node:net';
import express from 'express';
import { describe, expect, it, vi } from 'vitest';
import type {
  CalendarResponse,
  ChatStreamEvent,
  CompareResponse,
  HistoryResponse,
  MacroPulseResponse,
  MarketOverview,
  NewsArticle,
  NewsCluster,
  PortfolioSummary,
  Quote,
  ScreenContextSnapshot,
  Sec8kFilingEvent,
  SentimentResponse,
  SmartMoneyTickerResponse,
  TriageFeedResponse,
} from '@meridian/shared';
import { loadConfig, type AppConfig } from '../config.js';
import type {
  CalendarService,
  MarketService,
  NewsService,
  OwnerStateService,
  SmartMoneyService,
  TriageService,
} from '../types/container.js';
import { createChatService } from '../ai/service.js';
import { createGeminiQuotaGovernor } from '../ai/quotaGovernor.js';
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
      chatModel: 'gemini-2.5-flash',
      triageModel: 'gemini-2.5-flash-lite',
      modelFast: 'gemini-2.5-flash',
      modelDeep: 'gemini-2.5-pro',
      ...overrides,
    },
  };
}

function createMockServices() {
  const nowIso = '2026-11-18T20:00:00.000Z';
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
    updatedAt: nowIso,
    asOf: nowIso,
    provenance: 'live',
    isStale: false,
    source: 'yahoo',
  };

  const nvdaArticle: NewsArticle = {
    id: 'art-nvda-1',
    title: 'Nvidia Faces Short-Term Supply Constraints Ahead of Blackwell Ramp',
    snippet:
      'Modest near-term margin pressure while hyperscaler demand stays elevated.',
    url: 'https://example.com/news/nvda-blackwell',
    source: 'CNBC',
    publishedAt: '2026-11-18T18:30:00.000Z',
    tickers: ['NVDA'],
    sentiment: 'bearish',
    sentimentScore: -0.35,
    sentimentConfidence: 0.82,
    impactTag: 'Supply Chain',
    clusterId: 'cluster-nvda-1',
  };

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
    impactTag: 'Supply Chain',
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
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const compareResponse: CompareResponse = {
    range: '1Y',
    symbols: ['NVDA', 'AMD'],
    series: [
      {
        symbol: 'NVDA',
        name: 'NVIDIA Corporation',
        points: [
          {
            date: '2026-11-18',
            timestamp: 1763424000000,
            pctReturn: 42.1,
            closeUsd: 138.5,
          },
        ],
        totalReturnPct: 42.1,
      },
      {
        symbol: 'AMD',
        name: 'Advanced Micro Devices, Inc.',
        points: [
          {
            date: '2026-11-18',
            timestamp: 1763424000000,
            pctReturn: 18.4,
            closeUsd: 156.2,
          },
        ],
        totalReturnPct: 18.4,
      },
    ],
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const fxRate = {
    pair: 'USD/CAD' as const,
    base: 'USD' as const,
    quote: 'CAD' as const,
    rate: 1.384,
    updatedAt: nowIso,
    asOf: nowIso,
    source: 'Bank of Canada',
    provenance: 'live' as const,
    isStale: false,
  };

  const marketStatus = {
    session: 'open' as const,
    label: 'Market Open',
    timezone: 'America/New_York' as const,
    nowIso,
    nextTransitionIso: '2026-11-18T21:00:00.000Z',
    nextTransitionLabel: 'Closes at 4:00 PM ET',
    countdownSec: 3600,
    isTradingDay: true,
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
    marketStatus,
    fx: fxRate,
    gainers: [{ ...quoteNvda, symbol: 'MSFT', changePct: 2.4, priceUsd: 420 }],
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
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const macroPulseResponse: MacroPulseResponse = {
    quotes: [
      {
        symbol: '^GSPC',
        label: 'S&P 500',
        shortLabel: 'SPX',
        category: 'equity_index',
        price: 5980.25,
        change: 25.1,
        changePct: 0.42,
        unit: 'points',
        provenance: 'live',
        asOf: nowIso,
        updatedAt: nowIso,
      },
    ],
    fx: fxRate,
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const sentimentResponse: SentimentResponse = {
    symbol: 'NVDA',
    overallScore: 0.28,
    overallLabel: 'bullish',
    confidence: 0.78,
    mentionCount24h: 24,
    breakdown: [
      {
        source: 'News',
        score: -0.15,
        label: 'neutral',
        bullishPct: 35,
        neutralPct: 30,
        bearishPct: 35,
        mentionCount: 24,
        updatedAt: nowIso,
      },
    ],
    timeline: [],
    eventReactions: [],
    disclaimer: 'News sentiment is informational only, not financial advice.',
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const sec8kEvents: Sec8kFilingEvent[] = [
    {
      id: '8k-nvda-502',
      symbol: 'NVDA',
      cik: '0001045810',
      companyName: 'NVIDIA Corporation',
      itemCodes: ['5.02'],
      itemLabels: ['Departure/Election of Officers'],
      severity: 'CRITICAL',
      filingDate: '2026-11-18',
      acceptedAt: nowIso,
      edgarUrl: 'https://www.sec.gov/edgar/nvda-8k',
      summary: 'Officer appointment disclosed under Item 5.02',
      provenance: 'live',
      asOf: nowIso,
    },
  ];

  const smartMoneyResponse: SmartMoneyTickerResponse = {
    symbol: 'NVDA',
    lagNotice: 'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
    sec8k: sec8kEvents,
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
    notableAlerts: [],
    investorNews: [],
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const triageFeed: TriageFeedResponse = {
    items: [
      {
        id: 'tr-nvda-1',
        clusterKey: 'nvda-supply-1',
        articleId: 'art-nvda-1',
        headline: 'TSMC packaging bottleneck slows Blackwell ramp',
        source: 'Reuters',
        url: 'https://example.com/tsmc-nvda',
        analysisStatus: 'complete',
        stageReached: 2,
        localScore: 78,
        severity: 'CRITICAL',
        relevancyScore: 92,
        surpriseFactor: 'genuine_surprise',
        timeHorizon: 'multi_day',
        sourceCount: 3,
        catalystType: 'supply_chain',
        impactDirection: 'bearish',
        confidence: 0.9,
        affectedTickers: ['NVDA'],
        matchedEntities: ['TSMC', 'Blackwell'],
        whyItMatters: 'Near-term Blackwell rack shipments could slip 4 weeks.',
        priceContext: null,
        modelUsed: 'gemini-2.5-flash-lite',
        dispatchedToDiscord: true,
        userFeedback: null,
        createdAt: nowIso,
      },
    ],
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const portfolioSummary: PortfolioSummary = {
    positions: [
      {
        position: {
          id: 'pos-nvda',
          symbol: 'NVDA',
          shares: 50,
          avgCost: 110,
          costCurrency: 'USD',
          updatedAt: nowIso,
        },
        currentPriceUsd: 138.5,
        currentPriceCad: 191.68,
        costBasisUsd: 5500,
        costBasisCad: 7612,
        marketValueUsd: 6925,
        marketValueCad: 9584.2,
        unrealizedGainUsd: 1425,
        unrealizedGainCad: 1972.2,
        unrealizedGainPct: 25.91,
        dayChangeUsd: -160,
        dayChangeCad: -221.44,
        dayChangePct: -2.26,
        weightPct: 100,
        provenance: 'live',
      },
    ],
    totalCostBasisUsd: 5500,
    totalCostBasisCad: 7612,
    totalMarketValueUsd: 6925,
    totalMarketValueCad: 9584.2,
    totalUnrealizedGainUsd: 1425,
    totalUnrealizedGainCad: 1972.2,
    totalUnrealizedGainPct: 25.91,
    totalDayChangeUsd: -160,
    totalDayChangeCad: -221.44,
    totalDayChangePct: -2.26,
    fxRate: 1.384,
    pricedPositionsCount: 1,
    totalPositionsCount: 1,
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const calendarResponse: CalendarResponse = {
    events: [
      {
        id: 'fomc-2026-12-09',
        kind: 'fomc',
        symbol: null,
        title: 'FOMC Rate Decision',
        eventDate: '2026-12-09',
        eventTimeEt: '14:00 ET',
        importance: 'CRITICAL',
        source: 'static_fed_schedule',
        daysUntil: 21,
        updatedAt: nowIso,
      },
    ],
    provenance: 'live',
    asOf: nowIso,
    updatedAt: nowIso,
  };

  const market: MarketService = {
    getAllQuotes: vi.fn(async () => ({
      quotes: [quoteNvda],
      fx: fxRate,
      marketStatus,
      provenance: 'live' as const,
      asOf: nowIso,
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
              peRatio: 48,
              dividendYield: 0.03,
              fiftyTwoWeekLow: 92,
              fiftyTwoWeekHigh: 152,
            },
            quote: quoteNvda,
            fx: fxRate,
            marketStatus,
            entities: {
              executives: [],
              supplyChain: [],
              products: [],
              regulatoryMacro: [],
            },
            position: portfolioSummary.positions[0],
            provenance: 'live' as const,
            asOf: nowIso,
          }
        : null,
    ),
    getHistory: vi.fn(async () => historyResponse),
    compareTickers: vi.fn(async () => compareResponse),
    getFxRate: vi.fn(async () => fxRate),
    getMacroPulse: vi.fn(async () => macroPulseResponse),
    getMarketStatus: vi.fn(() => marketStatus),
    getMarketOverview: vi.fn(async () => overviewResponse),
    getEarningsCalendar: vi.fn(async () => []),
    onboardCustomSymbol: vi.fn(async () => {
      throw new Error('unused');
    }),
    refreshLiveQuotes: vi.fn(async () => [quoteNvda]),
    refreshMacroQuotes: vi.fn(async () => macroPulseResponse.quotes),
    refreshFxRate: vi.fn(async () => fxRate),
    backfillHistory: vi.fn(async () => ({ processed: 0, barsInserted: 0 })),
  };

  const news: NewsService = {
    getGlobalFeed: vi.fn(async () => ({
      clusters: [nvdaCluster],
      total: 1,
      provenance: 'live' as const,
      asOf: nowIso,
      updatedAt: nowIso,
    })),
    getTickerNews: vi.fn(async () => ({
      clusters: [nvdaCluster],
      provenance: 'live' as const,
      asOf: nowIso,
      updatedAt: nowIso,
    })),
    getInvestorNews: vi.fn(async () => []),
    getSentiment: vi.fn(async () => sentimentResponse),
    pollNewsSources: vi.fn(async () => ({
      fetched: 0,
      inserted: 0,
      newClusters: [],
    })),
  };

  const smartMoney: SmartMoneyService = {
    getTickerSmartMoney: vi.fn(async () => smartMoneyResponse),
    getFunds: vi.fn(async () => []),
    getFundProfile: vi.fn(async () => null),
    getRecentInsiders: vi.fn(async () => smartMoneyResponse.insiders),
    getRecent8kEvents: vi.fn(async () => sec8kEvents),
    getNotableAlerts: vi.fn(async () => []),
    refreshSmartMoney: vi.fn(async () => ({
      insidersCount: 0,
      sec8kCount: 0,
      new8kEvents: [],
    })),
  };

  const triage: TriageService = {
    getFeed: vi.fn(async () => triageFeed),
    ingestArticles: vi.fn(async () => []),
    submitFeedback: vi.fn(async () => ({ record: null })),
  };

  const calendar: CalendarService = {
    getUpcomingCalendar: vi.fn(async () => calendarResponse),
    syncEarningsCalendar: vi.fn(async () => 0),
  };

  const ownerState = {
    getPortfolio: vi.fn(async () => portfolioSummary),
  } as unknown as OwnerStateService;

  return { market, news, smartMoney, triage, calendar, ownerState };
}

async function dispatchExpress(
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
  json: () => unknown;
}> {
  return await new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket & PassThrough;
    Object.assign(socket, { remoteAddress: '127.0.0.1', encrypted: false });
    const req = new http.IncomingMessage(socket);
    req.method = opts.method;
    req.url = opts.path;

    const payload = opts.body !== undefined ? JSON.stringify(opts.body) : '';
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
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    res.assignSocket(socket);

    const record = (c: unknown): void => {
      if (c === undefined || c === null) return;
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
    };

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      record(chunk);
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk !== 'function') record(chunk);
      const out = (origEnd as (...args: unknown[]) => http.ServerResponse)(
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
        json: () => JSON.parse(bodyText),
      });
      return out;
    }) as typeof res.end;

    res.on('error', reject);
    app(req, res);
    queueMicrotask(() => {
      if (payload.length > 0) req.push(payload);
      req.push(null);
    });
  });
}

function parseSseBody(text: string): ChatStreamEvent[] {
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data:'))
    .map((block) => JSON.parse(block.slice(5).trim()) as ChatStreamEvent);
}

describe('V2 AI Research Assistant (Context, Tools, Quota Protection & Routes)', () => {
  it('formats V2 screen context with portfolio, macro, critical alerts, and zero projections/congress', () => {
    const ctx: ScreenContextSnapshot = {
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
        provenance: 'live',
      },
      portfolioSummary: {
        totalMarketValueUsd: 6925,
        totalMarketValueCad: 9584.2,
        totalUnrealizedGainPct: 25.91,
        totalDayChangePct: -2.26,
        positionsCount: 1,
        activeSymbolShares: 50,
        activeSymbolUnrealizedPct: 25.91,
      },
      smartMoneySummary: {
        sec8kCount: 1,
        institutionalCount: 5,
        insiderCount: 2,
      },
    };

    expect(formatContextChipLabel(ctx)).toBe('Viewing: NVDA · 5Y chart');
    const serialized = serializeScreenContext(ctx);
    expect(serialized).toContain('Holding 50 shares of NVDA');
    expect(serialized).toContain('1 SEC 8-K material events');
    expect(serialized).not.toContain('congress');

    const system = buildSystemInstruction(ctx);
    expect(system).toContain('getCriticalTriageFeed');
    expect(system).toContain('getSec8kEvents');
    expect(system).toContain('getPortfolioSummary');
    expect(system).not.toContain('getProjections');
    expect(system).not.toContain('getCongressTrades');

    const suggestions = generateSuggestedQuestions(ctx);
    expect(suggestions).toHaveLength(4);
    expect(suggestions[0]).toBe('Why did NVDA dip today?');
  });

  it('executes all V2 tools and resolves news/triage/8k/13f/form4/portfolio/calendar citations', async () => {
    const deps = createMockServices();
    const executor = createToolExecutor(deps, {
      route: '/stock/NVDA',
      activeSymbol: 'NVDA',
    });

    const events: ChatStreamEvent[] = [];
    await executor.execute('getQuote', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getHistory', { symbol: 'NVDA', range: '5Y' }, (e) => events.push(e));
    await executor.execute('getNews', { symbol: 'NVDA', limit: 3 }, (e) => events.push(e));
    await executor.execute('getSentiment', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getCriticalTriageFeed', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getSec8kEvents', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('get13F', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getInsiderTrades', { symbol: 'NVDA' }, (e) => events.push(e));
    await executor.execute('getPortfolioSummary', {}, (e) => events.push(e));
    await executor.execute('getMacroPulse', {}, (e) => events.push(e));
    await executor.execute('getUpcomingCalendar', {}, (e) => events.push(e));
    await executor.execute('compareTickers', { symbols: ['NVDA', 'AMD'], range: '1Y' }, (e) => events.push(e));
    await executor.execute('getMarketOverview', {}, (e) => events.push(e));

    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(13);
    expect(events.filter((e) => e.type === 'tool_result')).toHaveLength(13);

    const refs = executor.extractReferencedCitations(
      'News [[news:art-nvda-1]], triage [[triage:tr-nvda-1]], 8k [[8k:8k-nvda-502]], fund [[filing:13f-nvda-blackrock]], insider [[insider:form4-nvda-1]], portfolio [[portfolio:summary]], calendar [[calendar:fomc-2026-12-09]].',
    );
    expect(refs.map((c) => c.kind)).toEqual([
      'news',
      'triage',
      'sec_8k',
      'filing_13f',
      'form4',
      'portfolio',
      'calendar',
    ]);
  });

  it('pauses interactive chat cleanly via 70/30 Quota Governor protection and serves grounded fallback', async () => {
    const deps = createMockServices();
    const governor = createGeminiQuotaGovernor({
      config: { dailyCapTriage: 100, dailyCapChat: 2, maxRpm: 10 },
    });
    await governor.recordUsage({ bucket: 'chat', requests: 2 });

    const generateContentStream = vi.fn();
    const service = createChatService({
      config: makeTestConfig({ apiKey: 'test-key' }),
      ...deps,
      quotaGovernor: governor,
      createClient: () => ({ models: { generateContentStream } }),
    });

    const events: ChatStreamEvent[] = [];
    await service.streamChat(
      {
        messages: [
          { role: 'user', content: 'Summarize my portfolio and NVDA alerts.' },
        ],
        context: { route: '/portfolio' },
      },
      (e) => events.push(e),
    );

    // Gemini MUST NOT be called when chat quota is paused for triage protection!
    expect(generateContentStream).not.toHaveBeenCalled();
    const text = events
      .filter(
        (e): e is Extract<ChatStreamEvent, { type: 'token' }> =>
          e.type === 'token',
      )
      .map((e) => e.delta)
      .join('');
    expect(text).toContain('Chat budget paused to preserve critical alert monitoring');
    expect(text).toContain('$6925.00 USD');
  });

  it('runs multi-turn Gemini function calling, Discord /why + /digest helpers, and SSE chat endpoints', async () => {
    const deps = createMockServices();
    const generateContentStream = vi
      .fn()
      .mockResolvedValueOnce(
        (async function* () {
          yield {
            functionCalls: [
              { id: 'call_1', name: 'getQuote', args: { symbol: 'NVDA' } },
              {
                id: 'call_2',
                name: 'getCriticalTriageFeed',
                args: { symbol: 'NVDA' },
              },
            ],
          };
        })(),
      )
      .mockResolvedValueOnce(
        (async function* () {
          yield {
            text: 'NVDA dipped -2.26% to $138.50 USD / C$191.68 CAD following supply-chain alert [[triage:tr-nvda-1]].',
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
      },
      (e) => events.push(e),
    );

    expect(generateContentStream).toHaveBeenCalledTimes(2);
    const fullText = events
      .filter(
        (e): e is Extract<ChatStreamEvent, { type: 'token' }> =>
          e.type === 'token',
      )
      .map((e) => e.delta)
      .join('');
    expect(fullText).toContain('NVDA dipped -2.26%');

    // Grounded fallback /why & /digest helpers (when key is absent)
    const fallbackService = createChatService({
      config: makeTestConfig({ apiKey: undefined }),
      ...deps,
    });
    const why = await fallbackService.explainSymbolCatalyst!('NVDA');
    expect(why.symbol).toBe('NVDA');
    expect(why.summary).toContain('$138.50 USD');

    const digest = await fallbackService.generateDigest!(24);
    expect(digest.summary).toContain('Macro');

    // Express router (suggestions + SSE stream)
    const app = express();
    app.use(express.json());
    app.use(
      '/api/chat',
      createChatRouter(
        {
          chat: fallbackService,
          market: deps.market,
          news: deps.news,
          smartMoney: deps.smartMoney,
        },
        { rateLimitPerMinute: 5 },
      ),
    );

    const sugRes = await dispatchExpress(app, {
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
    expect(sugRes.status).toBe(200);
    const sugBody = sugRes.json() as {
      questions: string[];
      suggestions: string[];
    };
    expect(sugBody.questions).toHaveLength(4);
    expect(sugBody.suggestions[0]).toContain('Why did NVDA dip today?');

    const streamRes = await dispatchExpress(app, {
      method: 'POST',
      path: '/api/chat/stream',
      body: {
        messages: [{ role: 'user', content: 'Summarize NVDA news today.' }],
        context: { route: '/stock/NVDA', activeSymbol: 'NVDA' },
      },
    });
    expect(streamRes.status).toBe(200);
    const parsed = parseSseBody(streamRes.text);
    expect(parsed.some((e) => e.type === 'tool_call')).toBe(true);
    expect(parsed.some((e) => e.type === 'done')).toBe(true);
  });
});
