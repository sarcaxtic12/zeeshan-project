import http from 'node:http';
import { Duplex } from 'node:stream';
import express, { type Express } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type {
  NewsArticle,
  OhlcvBar,
  SentimentResponse,
  WsServerMessage,
} from '@meridian/shared';
import { loadConfig } from '../config.js';
import type {
  CacheAdapter,
  RealtimeHub,
  StorageAdapter,
} from '../types/container.js';
import {
  FallbackNewsAdapter,
  FinnhubNewsAdapter,
  LiveSocialSentimentAdapter,
  MarketauxNewsAdapter,
  NewsSourceAggregator,
  RssNewsAdapter,
  parseFeedXml,
  parseFinnhubNewsItems,
  parseMarketauxItems,
  parseRedditSearchPayload,
  parseStockTwitsPayload,
} from '../adapters/news/index.js';
import { tagArticle, tagArticleDeterministic } from '../pipelines/news/tagger.js';
import { clusterArticles } from '../pipelines/news/dedup.js';
import {
  SENTIMENT_DISCLAIMER,
  buildSentimentResponse,
  classifyImpactTag,
  computeEventReactions,
  scoreFinancialSentiment,
} from '../pipelines/news/sentiment.js';
import { createNewsService } from '../pipelines/news/service.js';
import { createNewsRouter } from '../routes/news.js';

function createMockCache(): CacheAdapter {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      map.set(key, value);
    },
    async del(key: string) {
      map.delete(key);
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

function createMockRealtime() {
  const broadcasts: WsServerMessage[] = [];
  const hub: RealtimeHub = {
    broadcast(message) {
      broadcasts.push(message);
    },
    broadcastToSymbol() {},
    sendToUser() {},
    getClientCount() {
      return 1;
    },
  };
  return { hub, broadcasts };
}

function createInMemoryNewsStorage(
  initialBars: Record<string, OhlcvBar[]> = {},
): StorageAdapter {
  const articles = new Map<string, NewsArticle>();
  const snapshots = new Map<string, SentimentResponse>();

  const stub = {
    async upsertNewsArticles(batch: readonly NewsArticle[]) {
      let inserted = 0;
      for (const art of batch) {
        if (!articles.has(art.id)) {
          inserted += 1;
        }
        articles.set(art.id, art);
      }
      return inserted;
    },
    async getNewsArticles(filters?: {
      symbol?: string;
      source?: string;
      sentiment?: string;
      impactTag?: string;
      isInvestorNews?: boolean;
      sinceIso?: string;
      limit?: number;
      offset?: number;
    }) {
      let list = Array.from(articles.values()).sort((a, b) =>
        b.publishedAt.localeCompare(a.publishedAt),
      );
      if (filters?.symbol) {
        const sym = filters.symbol.toUpperCase();
        list = list.filter((a) => a.tickers.includes(sym));
      }
      if (filters?.source) {
        const src = filters.source.toLowerCase();
        list = list.filter((a) => a.source.toLowerCase() === src);
      }
      if (filters?.sentiment) {
        list = list.filter((a) => a.sentiment === filters.sentiment);
      }
      if (filters?.impactTag) {
        list = list.filter((a) => a.impactTag === filters.impactTag);
      }
      if (filters?.isInvestorNews !== undefined) {
        list = list.filter((a) => Boolean(a.isInvestorNews) === filters.isInvestorNews);
      }
      if (filters?.sinceIso) {
        const sinceMs = new Date(filters.sinceIso).getTime();
        list = list.filter((a) => new Date(a.publishedAt).getTime() >= sinceMs);
      }
      const total = list.length;
      const offset = filters?.offset ?? 0;
      const limit = filters?.limit ?? 100;
      return {
        articles: list.slice(offset, offset + limit),
        total,
      };
    },
    async getOhlcvBars(symbol: string, fromDate?: string, toDate?: string) {
      let bars = initialBars[symbol.toUpperCase()] ?? [];
      if (fromDate) bars = bars.filter((b) => b.date >= fromDate);
      if (toDate) bars = bars.filter((b) => b.date <= toDate);
      return bars;
    },
    async getAnalystConsensus() {
      return null;
    },
    async saveSentimentSnapshot(snapshot: SentimentResponse) {
      snapshots.set(snapshot.symbol, snapshot);
    },
    async getSentimentSnapshot(symbol: string) {
      return snapshots.get(symbol.toUpperCase()) ?? null;
    },
  };

  return stub as unknown as StorageAdapter;
}

describe('Ticker Tagger & Short-Symbol Disambiguation', () => {
  it('rejects ambiguous short symbols in everyday prose', () => {
    const cases = [
      'Download the new mobile app now at low cost before midnight',
      'So many cat videos and sci-fi trailers go viral online',
      'T-Mobile expands wireless coverage while Vitamin C demand rises',
      'U.S. H-1B visa processing fees rise amid travel backlog',
      'Digital clock displays 4 PM after ice storm hits Midwest',
    ];

    for (const headline of cases) {
      const result = tagArticleDeterministic({
        title: headline,
        snippet: headline,
      });
      expect(result.tickers).toEqual([]);
    }
  });

  it('accurately tags short ambiguous symbols when explicit market context is present', () => {
    const tests: Array<{ text: string; expected: string }> = [
      { text: 'AT&T ($T) lifts fiber broadband outlook', expected: 'T' },
      { text: 'Citigroup (NYSE: C) beats quarterly profit estimates', expected: 'C' },
      { text: 'Visa ($V) cross-border payment volume jumps 13%', expected: 'V' },
      { text: 'Southern Company (SO) expands Vogtle nuclear capacity', expected: 'SO' },
      { text: 'ServiceNow ($NOW) launches enterprise AI workflow agents', expected: 'NOW' },
      { text: 'AppLovin (NASDAQ: APP) surges on Axon ad platform growth', expected: 'APP' },
      { text: 'Fiserv ($FI) Clover merchant volume expands 16%', expected: 'FI' },
      { text: 'Caterpillar ($CAT) backlog climbs on data center power demand', expected: 'CAT' },
      { text: 'GE Aerospace (GE) wins multibillion-dollar LEAP engine order', expected: 'GE' },
      { text: "Lowe's ($LOW) contractor sales stabilize ahead of spring", expected: 'LOW' },
      { text: 'Walt Disney ($DIS) streaming division turns profitable', expected: 'DIS' },
      { text: 'S&P 500 (^GSPC) rallies on cooler inflation reading', expected: '^GSPC' },
    ];

    for (const tc of tests) {
      const res = tagArticleDeterministic({ title: tc.text, snippet: '' });
      expect(res.tickers).toContain(tc.expected);
    }
  });

  it('invokes optional Gemini disambiguation hook when ambiguous candidates exist without deterministic match', async () => {
    const geminiMock = vi.fn(async ({ candidates }) => {
      return candidates.includes('C') ? ['C'] : [];
    });

    const res = await tagArticle(
      {
        title: 'C jumps 4% after capital plan approval',
        snippet: 'Investors cheered the bank stress-test capital return update.',
      },
      { geminiDisambiguator: geminiMock },
    );

    expect(geminiMock).toHaveBeenCalledTimes(1);
    expect(res.usedGemini).toBe(true);
    expect(res.tickers).toEqual(['C']);
  });

  it('detects investor-related news (activist stakes, 13F, fund letters)', () => {
    const activist = tagArticleDeterministic({
      title: 'Pershing Square discloses new activist stake in Nike ($NKE)',
      snippet: 'Bill Ackman urged operational improvements in the latest 13F filing.',
    });
    expect(activist.isInvestorNews).toBe(true);
    expect(activist.tickers).toContain('NKE');

    const normal = tagArticleDeterministic({
      title: 'Nike ($NKE) launches new running shoe lineup for marathon season',
      snippet: 'Direct-to-consumer footwear demand improved in North America.',
    });
    expect(normal.isInvestorNews).toBe(false);
  });
});

describe('Headline Deduplication & Multi-Source Clustering', () => {
  it('clusters near-duplicate headlines across outlets into "Reported by N sources"', () => {
    const now = '2026-11-18T20:00:00.000Z';
    const articles: NewsArticle[] = [
      {
        id: 'art-1',
        title: 'Nvidia beats Q3 earnings expectations on surging Blackwell AI GPU demand',
        snippet: 'NVIDIA topped consensus revenue and profit estimates with strong Blackwell bookings.',
        url: 'https://cnbc.com/nvda-1',
        source: 'CNBC',
        publishedAt: now,
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.78,
        sentimentConfidence: 0.9,
        impactTag: 'Earnings',
      },
      {
        id: 'art-2',
        title: 'Nvidia tops Q3 earnings estimates as Blackwell AI chip demand surges',
        snippet: 'Blackwell GPU demand propelled quarterly results higher.',
        url: 'https://reuters.com/nvda-2',
        source: 'Reuters',
        publishedAt: '2026-11-18T19:40:00.000Z',
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.74,
        sentimentConfidence: 0.86,
        impactTag: 'Earnings',
      },
      {
        id: 'art-3',
        title: 'Nvidia Q3 profit beats estimates amid strong Blackwell AI GPU sales - Yahoo Finance',
        snippet: 'Data center revenue surged again.',
        url: 'https://finance.yahoo.com/nvda-3',
        source: 'Yahoo Finance',
        publishedAt: '2026-11-18T19:20:00.000Z',
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.71,
        sentimentConfidence: 0.84,
        impactTag: 'Earnings',
      },
      {
        id: 'art-4',
        title: 'Nvidia unveils Isaac robotics developer kit at industrial summit',
        snippet: 'New simulation SDK targets autonomous warehouse robotics.',
        url: 'https://marketwatch.com/nvda-robotics',
        source: 'MarketWatch',
        publishedAt: '2026-11-18T18:00:00.000Z',
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.45,
        sentimentConfidence: 0.72,
        impactTag: 'Product',
      },
    ];

    const clusters = clusterArticles(articles);
    expect(clusters).toHaveLength(2);

    const earningsCluster = clusters.find((c) => c.impactTag === 'Earnings')!;
    expect(earningsCluster).toBeDefined();
    expect(earningsCluster.sourcesCount).toBe(3);
    expect(earningsCluster.sources).toEqual(['CNBC', 'Reuters', 'Yahoo Finance']);
    expect(earningsCluster.articles).toHaveLength(3);
    expect(earningsCluster.representativeArticle.id).toBe('art-1');

    const productCluster = clusters.find((c) => c.impactTag === 'Product')!;
    expect(productCluster.sourcesCount).toBe(1);
    expect(productCluster.sources).toEqual(['MarketWatch']);
  });
});

describe('Financial Sentiment Scoring, Impact Tags & Event Reactions', () => {
  it('scores bullish, bearish, negated, and intensified headlines accurately', () => {
    const bull = scoreFinancialSentiment(
      'Nvidia beats Q3 earnings estimates and raises full-year guidance on surging demand',
    );
    expect(bull.sentiment).toBe('bullish');
    expect(bull.sentimentScore).toBeGreaterThan(0.5);
    expect(bull.sentimentConfidence).toBeGreaterThan(0.6);

    const bear = scoreFinancialSentiment(
      'Boeing misses revenue expectations and cuts guidance amid FAA probe and delays',
    );
    expect(bear.sentiment).toBe('bearish');
    expect(bear.sentimentScore).toBeLessThan(-0.5);

    const negated = scoreFinancialSentiment(
      'Company fails to beat quarterly profit estimates',
    );
    expect(negated.sentiment).toBe('bearish');
    expect(negated.sentimentScore).toBeLessThan(0);

    const intense = scoreFinancialSentiment('Shares surge sharply after blowout quarter');
    const mild = scoreFinancialSentiment('Shares gain slightly after quarter');
    expect(intense.sentimentScore).toBeGreaterThan(mild.sentimentScore);
  });

  it('classifies all required ImpactTag categories', () => {
    expect(
      classifyImpactTag({ title: 'NVDA Q3 earnings beat EPS estimates', snippet: '' }),
    ).toBe('Earnings');
    expect(
      classifyImpactTag({ title: 'Apple unveils new MacBook Pro silicon', snippet: '' }),
    ).toBe('Product');
    expect(
      classifyImpactTag({ title: 'DOJ files antitrust lawsuit against search giant', snippet: '' }),
    ).toBe('Legal');
    expect(
      classifyImpactTag({ title: 'Firm agrees to $12B acquisition and merger deal', snippet: '' }),
    ).toBe('M&A');
    expect(
      classifyImpactTag({ title: 'Federal Reserve holds interest rates steady after CPI', snippet: '' }),
    ).toBe('Macro');
    expect(
      classifyImpactTag({ title: 'Goldman Sachs upgrades stock to Buy, raises price target', snippet: '' }),
    ).toBe('Analyst Rating');
    expect(
      classifyImpactTag({
        title: 'Pershing Square reveals new activist stake in 13F',
        snippet: '',
        isInvestorNews: true,
      }),
    ).toBe('Smart Money');
    expect(
      classifyImpactTag({ title: 'Management raises full-year revenue guidance', snippet: '' }),
    ).toBe('Guidance');
  });

  it('computes event reactions with pre/post sentiment swing and OHLCV price move', () => {
    const bars: OhlcvBar[] = [
      { date: '2026-11-10', timestamp: 1, open: 131, high: 133, low: 130, close: 132.0, volume: 40000000 },
      { date: '2026-11-11', timestamp: 2, open: 132, high: 135, low: 131, close: 134.0, volume: 42000000 },
      { date: '2026-11-12', timestamp: 3, open: 138, high: 145, low: 137, close: 144.72, volume: 85000000 },
      { date: '2026-11-13', timestamp: 4, open: 144, high: 147, low: 142, close: 145.5, volume: 65000000 },
    ];

    const articles: NewsArticle[] = [
      {
        id: 'pre-1',
        title: 'NVDA traders cautious ahead of earnings release',
        snippet: 'Mixed expectations.',
        url: 'https://example.com/pre',
        source: 'MarketWatch',
        publishedAt: '2026-11-10T14:00:00.000Z',
        tickers: ['NVDA'],
        sentiment: 'neutral',
        sentimentScore: 0.05,
        sentimentConfidence: 0.65,
        impactTag: 'Macro',
      },
      {
        id: 'earn-1',
        title: 'NVIDIA beats Q3 earnings estimates on surging Blackwell AI demand',
        snippet: 'Raised guidance sharply.',
        url: 'https://example.com/earn',
        source: 'CNBC',
        publishedAt: '2026-11-12T21:15:00.000Z',
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.85,
        sentimentConfidence: 0.92,
        impactTag: 'Earnings',
      },
    ];

    const reactions = computeEventReactions({
      symbol: 'NVDA',
      articles,
      bars,
      baselinePrice: 141.5,
      now: new Date('2026-11-18T12:00:00.000Z'),
    });

    expect(reactions.length).toBeGreaterThanOrEqual(1);
    const earnReaction = reactions[0]!;
    expect(earnReaction.eventType).toBe('Earnings');
    expect(earnReaction.preSentimentScore).toBeCloseTo(0.05, 4);
    expect(earnReaction.postSentimentScore).toBeCloseTo(0.85, 4);
    expect(earnReaction.sentimentSwing).toBeCloseTo(0.8, 4);
    expect(earnReaction.priceBeforeUsd).toBe(134.0);
    expect(earnReaction.priceAfterUsd).toBe(144.72);
    expect(earnReaction.priceReactionPct).toBeCloseTo(8.0, 2);

    const sentimentResp = buildSentimentResponse({
      symbol: 'NVDA',
      articles,
      socialSources: [
        {
          source: 'Reddit',
          score: 0.62,
          label: 'bullish',
          bullishPct: 70,
          neutralPct: 20,
          bearishPct: 10,
          mentionCount: 120,
          updatedAt: '2026-11-18T12:00:00.000Z',
        },
        {
          source: 'StockTwits',
          score: 0.58,
          label: 'bullish',
          bullishPct: 68,
          neutralPct: 20,
          bearishPct: 12,
          mentionCount: 210,
          updatedAt: '2026-11-18T12:00:00.000Z',
        },
      ],
      bars,
      baselinePrice: 141.5,
      now: new Date('2026-11-18T12:00:00.000Z'),
    });

    expect(sentimentResp.symbol).toBe('NVDA');
    expect(sentimentResp.overallLabel).toBe('bullish');
    expect(sentimentResp.breakdown.map((b) => b.source)).toEqual([
      'News',
      'Reddit',
      'StockTwits',
      'Analyst',
    ]);
    expect(sentimentResp.timeline.length).toBeGreaterThanOrEqual(4);
    expect(sentimentResp.disclaimer).toBe(SENTIMENT_DISCLAIMER);
  });
});

describe('News Adapters (RSS, Atom/EDGAR, Finnhub, Marketaux, Social, Fallback)', () => {
  it('parses RSS 2.0 and SEC EDGAR Atom XML using headlines + snippets + canonical links only', () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <title>CNBC Top News</title>
          <item>
            <title>Microsoft (&lt;b&gt;$MSFT&lt;/b&gt;) Azure AI sales climb &amp; margins expand</title>
            <link>https://www.cnbc.com/2026/11/18/msft-azure.html</link>
            <description>&lt;p&gt;Enterprise cloud bookings rose sharply in the quarter.&lt;/p&gt;</description>
            <pubDate>Wed, 18 Nov 2026 14:30:00 GMT</pubDate>
          </item>
        </channel>
      </rss>`;

    const rssItems = parseFeedXml(rssXml, 'CNBC');
    expect(rssItems).toHaveLength(1);
    expect(rssItems[0]!.title).toBe('Microsoft ($MSFT) Azure AI sales climb & margins expand');
    expect(rssItems[0]!.snippet).toBe('Enterprise cloud bookings rose sharply in the quarter.');
    expect(rssItems[0]!.url).toBe('https://www.cnbc.com/2026/11/18/msft-azure.html');
    expect(rssItems[0]!.source).toBe('CNBC');

    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>8-K - NVIDIA CORP (0001045810) (Filer)</title>
          <link rel="alternate" href="https://www.sec.gov/Archives/edgar/data/1045810/000104581026000123/nvda8k.htm" />
          <summary>Current report item 2.02 financial results</summary>
          <updated>2026-11-18T16:05:00-05:00</updated>
        </entry>
      </feed>`;

    const secItems = parseFeedXml(atomXml, 'SEC EDGAR 8-K', { isFiling: true });
    expect(secItems).toHaveLength(1);
    expect(secItems[0]!.isFiling).toBe(true);
    expect(secItems[0]!.cik).toBe('0001045810');
    expect(secItems[0]!.hintedTickers).toEqual(['NVDA']);
  });

  it('handles RSS feed HTTP errors and timeouts gracefully without failing sibling feeds', async () => {
    const cfg = loadConfig();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('fail')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (url.includes('throw')) {
        throw new Error('Network timeout');
      }
      return new Response(
        `<rss><channel><item><title>Apple ($AAPL) record services</title><link>https://example.com/aapl</link><description>Strong quarter</description></item></channel></rss>`,
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const adapter = new RssNewsAdapter(cfg, {
      feeds: [
        { source: 'Broken', url: 'https://fail.example/rss' },
        { source: 'Timeout', url: 'https://throw.example/rss' },
        { source: 'Healthy', url: 'https://ok.example/rss' },
      ],
      fetchImpl: fetchMock,
    });

    const items = await adapter.fetchNews();
    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe('Healthy');
  });

  it('parses Finnhub, Marketaux, StockTwits, and Reddit payloads cleanly', () => {
    const finnhub = parseFinnhubNewsItems([
      {
        headline: 'AMD ($AMD) unveils Instinct MI350 AI accelerators',
        summary: 'Data center GPU momentum builds.',
        url: 'https://finnhub.io/article/1',
        source: 'Reuters',
        datetime: 1795000000,
        related: 'AMD,NVDA',
      },
    ]);
    expect(finnhub).toHaveLength(1);
    expect(finnhub[0]!.hintedTickers).toEqual(['AMD', 'NVDA']);

    const marketaux = parseMarketauxItems({
      data: [
        {
          title: 'Tesla Megapack installations jump',
          description: 'Energy storage segment surges.',
          url: 'https://marketaux.com/tsla-1',
          source: 'Bloomberg',
          published_at: '2026-11-18T12:00:00.000Z',
          entities: [{ symbol: 'TSLA', sentiment_score: 0.72 }],
        },
      ],
    });
    expect(marketaux).toHaveLength(1);
    expect(marketaux[0]!.hintedTickers).toEqual(['TSLA']);
    expect(marketaux[0]!.hintedSentiment).toBeCloseTo(0.72, 4);

    const st = parseStockTwitsPayload({
      messages: [
        { body: '$NVDA breakout!', entities: { sentiment: { basic: 'Bullish' } } },
        { body: '$NVDA valuation high', entities: { sentiment: { basic: 'Bearish' } } },
        { body: '$NVDA beats earnings expectations sharply', entities: { sentiment: null } },
      ],
    });
    expect(st?.source).toBe('StockTwits');
    expect(st?.mentionCount).toBe(3);
    expect(st?.bullishPct).toBeGreaterThan(50);

    const reddit = parseRedditSearchPayload({
      data: {
        children: [
          { data: { title: 'NVDA beats estimates and raises guidance', selftext: '', score: 250 } },
          { data: { title: 'NVDA Blackwell demand booming', selftext: '', score: 120 } },
        ],
      },
    });
    expect(reddit?.source).toBe('Reddit');
    expect(reddit?.label).toBe('bullish');
    expect(reddit?.mentionCount).toBe(2);
  });

  it('activates Finnhub & Marketaux only when keys are set and falls back cleanly offline', async () => {
    const baseCfg = loadConfig();
    const noKeyCfg = {
      ...baseCfg,
      providers: {
        ...baseCfg.providers,
        finnhubApiKey: undefined,
        marketauxApiKey: undefined,
      },
    };
    expect(new FinnhubNewsAdapter(noKeyCfg).isEnabled(noKeyCfg)).toBe(false);
    expect(new MarketauxNewsAdapter(noKeyCfg).isEnabled(noKeyCfg)).toBe(false);

    const emptyLive = {
      name: 'empty-live',
      isEnabled: () => true,
      fetchNews: async () => [],
    };
    const agg = new NewsSourceAggregator(noKeyCfg, {
      adapters: [emptyLive],
      fallbackAdapter: new FallbackNewsAdapter(),
      supplementWithFallback: true,
    });
    const res = await agg.fetchAll();
    expect(res.usedFallback).toBe(true);
    expect(res.items.length).toBeGreaterThanOrEqual(100);
    expect(res.items.every((i) => i.isFallback === true)).toBe(true);

    const failingSocialFetch = (async () => {
      throw new Error('Blocked');
    }) as unknown as typeof fetch;
    const socialAdapter = new LiveSocialSentimentAdapter(noKeyCfg, {
      fetchImpl: failingSocialFetch,
    });
    const liveSocial = await socialAdapter.fetchSocialSentiment('NVDA', 'NVIDIA');
    expect(liveSocial).toEqual([]);
  });
});

function invokeGet(
  app: Express,
  urlPath: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const socket = new Duplex({
      read() {},
      write(_chunk, _encoding, cb) {
        cb();
      },
    }) as unknown as import('node:net').Socket;

    const req = new http.IncomingMessage(socket);
    req.method = 'GET';
    req.url = urlPath;
    req.headers = { host: 'localhost' };
    req.push(null);

    const res = new http.ServerResponse(req);
    res.assignSocket(socket);

    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return (origEnd as (...args: unknown[]) => typeof res)(chunk, ...rest);
    }) as typeof res.end;

    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        resolve({ status: res.statusCode, body: parsed });
      } catch (err) {
        reject(err);
      }
    });

    (app as unknown as (r: http.IncomingMessage, s: http.ServerResponse) => void)(
      req,
      res,
    );
  });
}

describe('News Service & Express Router (/api/news, /api/news/counts, /api/news/:id, /api/sentiment/:symbol)', () => {
  it('polls sources, broadcasts WebSocket updates, and serves filtered feeds, counts, article lookup, and sentiment', async () => {
    const cfg = loadConfig();
    const storage = createInMemoryNewsStorage({
      NVDA: [
        { date: '2026-11-17', timestamp: 1, open: 135, high: 137, low: 134, close: 136.0, volume: 45000000 },
        { date: '2026-11-18', timestamp: 2, open: 138, high: 143, low: 137, close: 141.5, volume: 78000000 },
      ],
    });
    const cache = createMockCache();
    const { hub, broadcasts } = createMockRealtime();
    const onNewArticles = vi.fn(async () => {});

    const mockAdapter = {
      name: 'mock-rss',
      isEnabled: () => true,
      fetchNews: async () => [
        {
          title: 'Nvidia ($NVDA) beats Q3 earnings estimates on surging Blackwell AI demand',
          snippet: 'Data center revenue beat forecasts.',
          url: 'https://cnbc.com/mock-nvda-1',
          source: 'CNBC',
          publishedAt: '2026-11-18T18:00:00.000Z',
        },
        {
          title: 'Nvidia tops Q3 earnings estimates as Blackwell AI GPU demand surges',
          snippet: 'Blackwell chips accelerated quarterly profit.',
          url: 'https://reuters.com/mock-nvda-2',
          source: 'Reuters',
          publishedAt: '2026-11-18T17:45:00.000Z',
        },
        {
          title: 'Boeing ($BA) warns of delivery delays amid FAA inspections',
          snippet: 'Commercial output slowed in Q4.',
          url: 'https://marketwatch.com/mock-ba-1',
          source: 'MarketWatch',
          publishedAt: '2026-11-18T15:00:00.000Z',
        },
        {
          title: 'Pershing Square reveals activist stake in Nike ($NKE) in 13F filing',
          snippet: 'Bill Ackman urged brand turnaround.',
          url: 'https://ft.com/mock-nke-1',
          source: 'Financial Times',
          publishedAt: '2026-11-18T12:00:00.000Z',
        },
      ],
    };

    const aggregator = new NewsSourceAggregator(cfg, {
      adapters: [mockAdapter],
      supplementWithFallback: false,
    });
    const socialAdapter = new LiveSocialSentimentAdapter(cfg, {
      fetchImpl: (async () => new Response('', { status: 429 })) as unknown as typeof fetch,
    });

    const newsService = createNewsService({
      storage,
      cache,
      realtime: hub,
      config: cfg,
      onNewArticles,
      aggregator,
      socialAdapter,
      geminiDisambiguator: null,
      autoSeed: false,
    });

    const pollResult = await newsService.pollNewsSources();
    expect(pollResult.fetched).toBe(4);
    expect(pollResult.inserted).toBe(4);
    expect(onNewArticles).toHaveBeenCalledTimes(1);
    expect(broadcasts.some((b) => b.type === 'news_available')).toBe(true);

    // Re-polling identical items inserts 0 new rows
    const secondPoll = await newsService.pollNewsSources();
    expect(secondPoll.inserted).toBe(0);

    // Express router mounted at /api
    const app = express();
    app.use('/api', createNewsRouter(newsService));

    // 1. Global feed -> 3 clusters (the 2 NVDA headlines clustered together)
    const feedRes = await invokeGet(app, '/api/news');
    expect(feedRes.status).toBe(200);
    expect(feedRes.body.total).toBe(3);
    expect(feedRes.body.clusters).toHaveLength(3);
    expect(feedRes.body.updatedAt).toBeTruthy();

    // 2. Filter by ticker=NVDA -> 1 cluster with sourcesCount=2
    const nvdaFeed = await invokeGet(app, '/api/news?ticker=NVDA');
    expect(nvdaFeed.status).toBe(200);
    expect(nvdaFeed.body.total).toBe(1);
    const nvdaClusters = nvdaFeed.body.clusters as Array<Record<string, unknown>>;
    expect(nvdaClusters[0]!.sourcesCount).toBe(2);
    expect(nvdaClusters[0]!.sources).toEqual(
      expect.arrayContaining(['CNBC', 'Reuters']),
    );

    // 2b. Pagination check (limit=1&offset=1)
    const pagedFeed = await invokeGet(app, '/api/news?limit=1&offset=1');
    expect(pagedFeed.status).toBe(200);
    expect(pagedFeed.body.total).toBe(3);
    expect(pagedFeed.body.clusters).toHaveLength(1);

    // 3. Filter by sentiment=bearish & impactTag=Smart Money
    const bearishFeed = await invokeGet(app, '/api/news?sentiment=bearish');
    expect(bearishFeed.status).toBe(200);
    expect(bearishFeed.body.total).toBe(1);
    const bearishClusters = bearishFeed.body.clusters as Array<{ tickers: string[] }>;
    expect(bearishClusters[0]!.tickers).toContain('BA');

    const smartMoneyFeed = await invokeGet(
      app,
      '/api/news?impactTag=Smart%20Money',
    );
    expect(smartMoneyFeed.status).toBe(200);
    expect(smartMoneyFeed.body.total).toBe(1);
    const smartMoneyClusters = smartMoneyFeed.body.clusters as Array<{ tickers: string[] }>;
    expect(smartMoneyClusters[0]!.tickers).toContain('NKE');

    // 4. GET /api/news/counts
    const countsRes = await invokeGet(
      app,
      '/api/news/counts?since=2026-11-18T16:00:00.000Z',
    );
    expect(countsRes.status).toBe(200);
    expect(countsRes.body.newCount).toBe(1); // the clustered NVDA story

    // 5. GET /api/news/:id
    const repArticle = nvdaClusters[0]!.representativeArticle as { id: string };
    const articleId = repArticle.id;
    const detailRes = await invokeGet(app, `/api/news/${articleId}`);
    expect(detailRes.status).toBe(200);
    expect((detailRes.body.article as { id: string }).id).toBe(articleId);
    expect((detailRes.body.cluster as { sourcesCount: number }).sourcesCount).toBe(2);

    const missingRes = await invokeGet(app, '/api/news/does-not-exist');
    expect(missingRes.status).toBe(404);

    // 6. GET /api/sentiment/:symbol
    const sentRes = await invokeGet(app, '/api/sentiment/nvda');
    expect(sentRes.status).toBe(200);
    expect(sentRes.body.symbol).toBe('NVDA');
    expect(sentRes.body.overallLabel).toBe('bullish');
    expect(sentRes.body.breakdown).toHaveLength(4);
    expect((sentRes.body.timeline as unknown[]).length).toBeGreaterThanOrEqual(2);
    expect((sentRes.body.eventReactions as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect(sentRes.body.disclaimer).toBe(SENTIMENT_DISCLAIMER);

    // 7. Validation & unknown ticker errors
    const badQuery = await invokeGet(app, '/api/news?sentiment=euphoric');
    expect(badQuery.status).toBe(400);

    const unknownTicker = await invokeGet(app, '/api/sentiment/UNKNOWNXYZ');
    expect(unknownTicker.status).toBe(404);
  });

  it('auto-seeds rich fallback clusters out-of-the-box when live feeds are offline', async () => {
    const cfg = loadConfig();
    const storage = createInMemoryNewsStorage();
    const cache = createMockCache();
    const { hub } = createMockRealtime();

    const offlineAggregator = new NewsSourceAggregator(cfg, {
      adapters: [
        {
          name: 'offline-rss',
          isEnabled: () => true,
          fetchNews: async () => [],
        },
      ],
      fallbackAdapter: new FallbackNewsAdapter(),
      supplementWithFallback: true,
    });

    const service = createNewsService({
      storage,
      cache,
      realtime: hub,
      config: cfg,
      aggregator: offlineAggregator,
      socialAdapter: {
        name: 'offline-social',
        fetchSocialSentiment: async () => [],
      },
      geminiDisambiguator: null,
      autoSeed: true,
    });

    const feed = await service.getGlobalFeed({ ticker: 'NVDA' });
    expect(feed.total).toBeGreaterThanOrEqual(1);
    expect(feed.clusters.some((c) => c.sourcesCount >= 3)).toBe(true);

    const investor = await service.getInvestorNews();
    expect(investor.length).toBeGreaterThanOrEqual(2);
    expect(investor.every((a) => a.isInvestorNews === true)).toBe(true);

    const sentiment = await service.getSentiment('AAPL');
    expect(sentiment.symbol).toBe('AAPL');
    expect(sentiment.breakdown.map((b) => b.source)).toEqual([
      'News',
      'Reddit',
      'StockTwits',
      'Analyst',
    ]);
    expect(sentiment.disclaimer).toBe(SENTIMENT_DISCLAIMER);
  });
});
