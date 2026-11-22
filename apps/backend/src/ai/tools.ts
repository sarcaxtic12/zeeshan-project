import { Type, type FunctionDeclaration } from '@google/genai';
import {
  TICKERS,
  getTickerProfile,
  normalizeTickerSymbol,
  type ChartRange,
  type ChatCitation,
  type ChatStreamEvent,
  type ChatToolCallRecord,
  type NewsArticle,
  type NewsCluster,
  type OhlcvBar,
  type ScreenContextSnapshot,
} from '@meridian/shared';
import type {
  CalendarService,
  MarketService,
  NewsService,
  OwnerStateService,
  SmartMoneyService,
  TriageService,
} from '../types/container.js';

export interface ToolDeps {
  market: MarketService;
  news: NewsService;
  smartMoney: SmartMoneyService;
  ownerState?: OwnerStateService;
  triage?: TriageService;
  calendar?: CalendarService;
}

const VALID_RANGES: readonly ChartRange[] = [
  '1D',
  '5D',
  '1M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'MAX',
];

export const CHAT_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'getQuote',
    description:
      'Fetch live stock quote (USD and CAD prices, daily change, high/low, volume, FX rate, provenance) and company profile fundamentals for a US/TSX/ETF ticker symbol or ^GSPC.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description:
            'Stock ticker symbol, e.g. NVDA, AAPL, MSFT, BRK-B, XEQT.TO, or ^GSPC.',
        },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'getHistory',
    description:
      'Fetch historical price OHLCV summary, total return %, CAGR, max drawdown %, top drawdowns, volatility, and sampled price points for a chart range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Stock ticker symbol, e.g. NVDA.',
        },
        range: {
          type: Type.STRING,
          enum: [...VALID_RANGES],
          description: 'Historical chart range. Defaults to 1Y.',
        },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'getNews',
    description:
      'Fetch latest deduplicated real financial news clusters with headlines, sources, sentiment scores, impact tags, and article IDs for citation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description:
            'Optional stock ticker symbol to filter news. Omit for global feed.',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum number of clusters to return (default 8, max 15).',
        },
      },
    },
  },
  {
    name: 'getSentiment',
    description:
      'Fetch real news-based sentiment score, breakdown by source, sentiment timeline, and post-event reactions for a ticker.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Stock ticker symbol, e.g. NVDA.',
        },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'getCriticalTriageFeed',
    description:
      'Fetch recent CRITICAL and HIGH AI-triaged market/executive/supply-chain/regulatory/SEC 8-K alerts with relevancy scores, surprise factor, and why-it-matters briefs.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol to filter triage alerts.',
        },
        watchlistOnly: {
          type: Type.BOOLEAN,
          description: 'If true, restrict alerts to tracked watchlist/portfolio tickers.',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum number of triage records to return (default 10, max 25).',
        },
      },
    },
  },
  {
    name: 'getSec8kEvents',
    description:
      'Fetch real SEC EDGAR Form 8-K material current report filings (executive departures Item 5.02, restatements Item 4.02, earnings Item 2.02, M&A Item 1.01/2.01, cyber incidents Item 1.05).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol.',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum number of 8-K filings to return (default 10, max 25).',
        },
      },
    },
  },
  {
    name: 'get13F',
    description:
      'Fetch SEC Form 13F institutional fund holdings and QoQ position changes for a ticker or a specific fund ID, or list tracked marquee funds (delayed up to 45 days after quarter-end).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol to view institutional holders.',
        },
        fundId: {
          type: Type.STRING,
          description:
            'Optional fund identifier (e.g. berkshire-hathaway) to view fund holdings.',
        },
      },
    },
  },
  {
    name: 'getInsiderTrades',
    description:
      'Fetch SEC Form 4 corporate insider transactions (open-market buys, sells, cluster buys) optionally filtered by ticker or notable activity.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol.',
        },
        notableOnly: {
          type: Type.BOOLEAN,
          description:
            'Set true to filter to notable/large/cluster insider trades.',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum number of trades to return (default 10).',
        },
      },
    },
  },
  {
    name: 'getPortfolioSummary',
    description:
      'Fetch the owner’s private portfolio holdings, share counts, cost basis, live dual-currency USD/CAD market value, unrealized P&L, day change, and allocation weights.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getMacroPulse',
    description:
      'Fetch live global macro indicators: S&P 500, Nasdaq, Dow, TSX Composite, US 10Y Treasury Yield, VIX, Gold, WTI Crude, US Dollar Index (DXY), Bitcoin, and USD/CAD FX.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getUpcomingCalendar',
    description:
      'Fetch upcoming macro economic events (FOMC rate decisions, Bank of Canada rate decisions, US CPI, Non-Farm Payrolls) and tracked company earnings dates.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional ticker symbol to filter earnings events.',
        },
        daysAhead: {
          type: Type.INTEGER,
          description: 'Number of days ahead to scan (default 30, max 180).',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum events to return (default 15, max 40).',
        },
      },
    },
  },
  {
    name: 'compareTickers',
    description:
      'Compare normalized % returns across 2 to 4 tickers (including ^GSPC benchmark) over a specified historical range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbols: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'Array of 2 to 4 ticker symbols to compare, e.g. ["NVDA", "AMD", "^GSPC"].',
        },
        range: {
          type: Type.STRING,
          enum: [...VALID_RANGES],
          description: 'Comparison range. Defaults to 1Y.',
        },
      },
      required: ['symbols'],
    },
  },
  {
    name: 'getMarketOverview',
    description:
      'Fetch broad market overview: S&P 500 (^GSPC) benchmark quote, NYSE/NASDAQ market status, USD/CAD FX rate, top gainers/losers, most mentioned stocks, and sector performance.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

function truncateText(text: string, maxLength: number): string {
  const clean = text.trim();
  if (clean.length <= maxLength) {
    return clean;
  }
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function normalizeTickerInput(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const cleaned = raw.trim().replace(/^\$/, '');
  if (!cleaned) {
    return '';
  }
  const normalized = normalizeTickerSymbol(cleaned);
  const direct = getTickerProfile(normalized);
  if (direct) {
    return direct.symbol;
  }
  const lower = cleaned.toLowerCase();
  const byNameOrAlias = TICKERS.find(
    (t) =>
      t.name.toLowerCase() === lower ||
      t.aliases.some((alias) => alias.toLowerCase() === lower),
  );
  return byNameOrAlias ? byNameOrAlias.symbol : normalized;
}

function normalizeRange(raw: unknown, fallback: ChartRange = '1Y'): ChartRange {
  if (typeof raw === 'string') {
    const upper = raw.trim().toUpperCase() as ChartRange;
    if (VALID_RANGES.includes(upper)) {
      return upper;
    }
  }
  return fallback;
}

function clampLimit(
  raw: unknown,
  defaultLimit: number,
  maxLimit: number,
): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(1, Math.min(maxLimit, Math.round(raw)));
  }
  return defaultLimit;
}

function sampleBars(
  bars: OhlcvBar[],
  maxPoints = 20,
): Array<{ date: string; close: number; volume: number }> {
  if (bars.length <= maxPoints) {
    return bars.map((b) => ({
      date: b.date,
      close: b.close,
      volume: b.volume,
    }));
  }
  const sampled: Array<{ date: string; close: number; volume: number }> = [];
  const step = (bars.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.min(bars.length - 1, Math.round(i * step));
    const bar = bars[idx];
    sampled.push({ date: bar.date, close: bar.close, volume: bar.volume });
  }
  return sampled;
}

function tokenKindToCitationKind(
  tokenKind: string,
): ChatCitation['kind'] | null {
  switch (tokenKind.toLowerCase()) {
    case 'news':
      return 'news';
    case 'triage':
    case 'alert':
      return 'triage';
    case '8k':
    case 'sec_8k':
    case 'sec8k':
      return 'sec_8k';
    case 'filing':
    case 'filing_13f':
    case '13f':
      return 'filing_13f';
    case 'insider':
    case 'form4':
      return 'form4';
    case 'chart':
      return 'chart';
    case 'portfolio':
      return 'portfolio';
    case 'calendar':
      return 'calendar';
    case 'web':
      return 'web';
    default:
      return null;
  }
}

export interface ToolExecutionOutcome {
  result: Record<string, unknown>;
  toolCall: ChatToolCallRecord;
  citations: ChatCitation[];
}

export interface ToolExecutor {
  execute(
    name: string,
    args: Record<string, unknown>,
    onEvent?: (event: ChatStreamEvent) => void,
  ): Promise<ToolExecutionOutcome>;
  registerCitation(citation: ChatCitation): void;
  getCitations(): ChatCitation[];
  resolveCitationToken(
    tokenKind: string,
    id: string,
  ): ChatCitation | undefined;
  extractReferencedCitations(text: string): ChatCitation[];
}

export function createToolExecutor(
  deps: ToolDeps,
  context?: ScreenContextSnapshot,
): ToolExecutor {
  const citationByComposite = new Map<string, ChatCitation>();
  const citationById = new Map<string, ChatCitation>();
  let callCounter = 0;

  const registerCitation = (citation: ChatCitation): void => {
    const compositeKey = `${citation.kind}:${citation.id}`;
    if (!citationByComposite.has(compositeKey)) {
      citationByComposite.set(compositeKey, citation);
    }
    if (!citationById.has(citation.id)) {
      citationById.set(citation.id, citation);
    }
    if (citation.targetId && !citationById.has(citation.targetId)) {
      citationById.set(citation.targetId, citation);
    }
  };

  if (context?.visibleNews) {
    for (const item of context.visibleNews) {
      registerCitation({
        id: item.id,
        kind: 'news',
        label: `${item.source}: ${truncateText(item.title, 48)}`,
        symbol: context.activeSymbol,
        targetId: item.id,
        route: context.activeSymbol
          ? `/stock/${context.activeSymbol}?tab=news&article=${encodeURIComponent(item.id)}`
          : `/news?article=${encodeURIComponent(item.id)}`,
      });
    }
  }

  if (context?.criticalAlertsSummary) {
    for (const alert of context.criticalAlertsSummary) {
      registerCitation({
        id: alert.id,
        kind: 'triage',
        label: `[${alert.severity}] ${truncateText(alert.headline, 48)}`,
        symbol: alert.symbol,
        targetId: alert.id,
        route: alert.symbol ? `/stock/${alert.symbol}` : '/alerts',
      });
    }
  }

  const recordClusterCitation = (
    cluster: NewsCluster,
    fallbackSymbol?: string,
  ): ChatCitation => {
    const article: NewsArticle = cluster.representativeArticle;
    const sym = fallbackSymbol || article.tickers[0];
    const citation: ChatCitation = {
      id: article.id,
      kind: 'news',
      label: `${article.source}: ${truncateText(article.title, 52)}`,
      symbol: sym,
      targetId: article.id,
      route: sym
        ? `/stock/${sym}?tab=news&article=${encodeURIComponent(article.id)}`
        : `/news?article=${encodeURIComponent(article.id)}`,
      url: article.url,
    };
    registerCitation(citation);
    return citation;
  };

  const execute = async (
    name: string,
    rawArgs: Record<string, unknown>,
    onEvent?: (event: ChatStreamEvent) => void,
  ): Promise<ToolExecutionOutcome> => {
    const args = rawArgs ?? {};
    const toolCallId = `tc_${++callCounter}_${name}`;
    const runningRecord: ChatToolCallRecord = {
      id: toolCallId,
      name,
      args,
      status: 'running',
    };
    onEvent?.({ type: 'tool_call', toolCall: runningRecord });

    const addedCitations: ChatCitation[] = [];
    const addCitation = (citation: ChatCitation): void => {
      registerCitation(citation);
      if (
        !addedCitations.some(
          (c) => c.kind === citation.kind && c.id === citation.id,
        )
      ) {
        addedCitations.push(citation);
      }
    };

    try {
      let result: Record<string, unknown>;
      let summary = '';

      switch (name) {
        case 'getQuote': {
          const symbol = normalizeTickerInput(args.symbol);
          if (!symbol) {
            throw new Error('getQuote requires a valid ticker symbol.');
          }
          const detail = await deps.market.getTickerDetail(symbol);
          if (detail) {
            const { profile, quote, fx, marketStatus, position } = detail;
            addCitation({
              id: `quote:${symbol}`,
              kind: 'chart',
              label: `${symbol} Live Quote`,
              symbol,
              route: `/stock/${symbol}`,
            });

            if (!quote) {
              summary = `${symbol} live quote currently unavailable`;
              result = {
                symbol: profile.symbol,
                name: profile.name,
                sector: profile.sector,
                industry: profile.industry,
                available: false,
                provenance: detail.provenance,
                asOf: detail.asOf,
                fxRate: fx.rate,
                marketSession: marketStatus.label,
                position,
                message: `No live or cached quote is currently available for ${symbol}.`,
              };
            } else {
              summary = `${symbol} $${quote.priceUsd.toFixed(2)} USD / C$${quote.priceCad.toFixed(2)} CAD (${quote.changePct >= 0 ? '+' : ''}${quote.changePct.toFixed(2)}%)`;
              result = {
                symbol: quote.symbol,
                name: profile.name,
                sector: profile.sector,
                industry: profile.industry,
                available: true,
                provenance: quote.provenance,
                asOf: quote.asOf,
                priceUsd: quote.priceUsd,
                priceCad: quote.priceCad,
                changeUsd: quote.changeUsd,
                changeCad: quote.changeCad,
                changePct: quote.changePct,
                previousCloseUsd: quote.previousCloseUsd,
                openUsd: quote.openUsd,
                highUsd: quote.highUsd,
                lowUsd: quote.lowUsd,
                volume: quote.volume,
                fxRate: quote.fxRate || fx.rate,
                isStale: quote.isStale,
                source: quote.source,
                updatedAt: quote.updatedAt,
                marketSession: marketStatus.label,
                marketCapBillions: profile.marketCapBillions,
                peRatio: profile.peRatio,
                dividendYield: profile.dividendYield,
                fiftyTwoWeekLow: profile.fiftyTwoWeekLow,
                fiftyTwoWeekHigh: profile.fiftyTwoWeekHigh,
                nextEarningsDate: profile.nextEarningsDate,
                position,
              };
            }
          } else {
            const quote = await deps.market.getQuote(symbol);
            if (!quote) {
              summary = `${symbol} quote unavailable`;
              result = {
                symbol,
                available: false,
                provenance: 'unavailable',
                message: `No quote found for symbol ${symbol}.`,
              };
            } else {
              addCitation({
                id: `quote:${symbol}`,
                kind: 'chart',
                label: `${symbol} Live Quote`,
                symbol,
                route: `/stock/${symbol}`,
              });
              summary = `${symbol} $${quote.priceUsd.toFixed(2)} USD / C$${quote.priceCad.toFixed(2)} CAD`;
              result = { available: true, ...quote };
            }
          }
          break;
        }

        case 'getHistory': {
          const symbol = normalizeTickerInput(args.symbol);
          if (!symbol) {
            throw new Error('getHistory requires a valid ticker symbol.');
          }
          const range = normalizeRange(args.range, '1Y');
          const history = await deps.market.getHistory(symbol, range);
          addCitation({
            id: `chart:${symbol}:${range}`,
            kind: 'chart',
            label: `${symbol} ${range} Historical Chart`,
            symbol,
            route: `/stock/${symbol}?range=${range}`,
          });
          summary = `${symbol} ${range}: ${history.stats.totalReturnPct >= 0 ? '+' : ''}${history.stats.totalReturnPct.toFixed(2)}% return, max DD ${history.stats.maxDrawdown?.maxDrawdownPct.toFixed(2) ?? 'N/A'}%`;
          result = {
            symbol: history.symbol,
            range: history.range,
            interval: history.interval,
            fxRate: history.fxRate,
            provenance: history.provenance,
            asOf: history.asOf,
            barCount: history.bars.length,
            stats: history.stats,
            topDrawdowns: history.drawdowns.slice(0, 3),
            catalysts: (history.catalysts ?? []).slice(0, 8),
            sampledPoints: sampleBars(history.bars, 20),
            recentCloses: history.bars.slice(-12).map((b) => b.close),
            isStale: history.isStale ?? false,
            updatedAt: history.updatedAt,
          };
          break;
        }

        case 'getNews': {
          const symbol = normalizeTickerInput(args.symbol);
          const limit = clampLimit(args.limit, 8, 15);
          if (symbol) {
            const feed = await deps.news.getTickerNews(symbol, limit);
            const clusters = feed.clusters.slice(0, limit);
            const items = clusters.map((c) => {
              const citation = recordClusterCitation(c, symbol);
              if (!addedCitations.some((x) => x.id === citation.id)) {
                addedCitations.push(citation);
              }
              return {
                id: c.representativeArticle.id,
                citationToken: `[[news:${c.representativeArticle.id}]]`,
                title: c.representativeArticle.title,
                snippet: c.representativeArticle.snippet,
                source: c.representativeArticle.source,
                sourcesCount: c.sourcesCount,
                sources: c.sources,
                publishedAt: c.latestPublishedAt,
                sentiment: c.sentiment,
                sentimentScore: c.sentimentScore,
                impactTag: c.impactTag,
                tickers: c.tickers,
                url: c.representativeArticle.url,
              };
            });
            summary = `Fetched ${items.length} news clusters for ${symbol}`;
            result = {
              symbol,
              count: items.length,
              provenance: feed.provenance ?? 'live',
              asOf: feed.asOf ?? feed.updatedAt,
              updatedAt: feed.updatedAt,
              articles: items,
            };
          } else {
            const feed = await deps.news.getGlobalFeed({ limit });
            const clusters = feed.clusters.slice(0, limit);
            const items = clusters.map((c) => {
              const citation = recordClusterCitation(c);
              if (!addedCitations.some((x) => x.id === citation.id)) {
                addedCitations.push(citation);
              }
              return {
                id: c.representativeArticle.id,
                citationToken: `[[news:${c.representativeArticle.id}]]`,
                title: c.representativeArticle.title,
                snippet: c.representativeArticle.snippet,
                source: c.representativeArticle.source,
                sourcesCount: c.sourcesCount,
                publishedAt: c.latestPublishedAt,
                sentiment: c.sentiment,
                sentimentScore: c.sentimentScore,
                impactTag: c.impactTag,
                tickers: c.tickers,
                url: c.representativeArticle.url,
              };
            });
            summary = `Fetched ${items.length} global news clusters`;
            result = {
              count: items.length,
              total: feed.total,
              provenance: feed.provenance ?? 'live',
              asOf: feed.asOf ?? feed.updatedAt,
              updatedAt: feed.updatedAt,
              articles: items,
            };
          }
          break;
        }

        case 'getSentiment': {
          const symbol = normalizeTickerInput(args.symbol);
          if (!symbol) {
            throw new Error('getSentiment requires a valid ticker symbol.');
          }
          const sentiment = await deps.news.getSentiment(symbol);
          summary = `${symbol} news sentiment: ${sentiment.overallLabel} (${sentiment.overallScore.toFixed(2)}, ${sentiment.mentionCount24h} mentions/24h)`;
          result = {
            symbol: sentiment.symbol,
            overallScore: sentiment.overallScore,
            overallLabel: sentiment.overallLabel,
            confidence: sentiment.confidence,
            mentionCount24h: sentiment.mentionCount24h,
            breakdown: sentiment.breakdown,
            recentTimeline: sentiment.timeline.slice(-10),
            eventReactions: sentiment.eventReactions.slice(0, 5),
            provenance: sentiment.provenance,
            asOf: sentiment.asOf,
            disclaimer: sentiment.disclaimer,
            updatedAt: sentiment.updatedAt,
          };
          break;
        }

        case 'getCriticalTriageFeed':
        case 'get_critical_triage_feed': {
          if (!deps.triage) {
            summary = 'Triage pipeline not configured';
            result = {
              available: false,
              count: 0,
              items: [],
              message: 'Critical news triage feed is not active.',
            };
            break;
          }
          const symbol = normalizeTickerInput(args.symbol);
          const watchlistOnly =
            typeof args.watchlistOnly === 'boolean'
              ? args.watchlistOnly
              : undefined;
          const limit = clampLimit(args.limit, 10, 25);
          const feed = await deps.triage.getFeed({
            symbol: symbol || undefined,
            watchlistOnly,
            limit,
          });
          for (const item of feed.items) {
            addCitation({
              id: item.id,
              kind: 'triage',
              label: `[${item.severity}] ${truncateText(item.headline, 50)}`,
              symbol: item.affectedTickers[0],
              targetId: item.id,
              route: item.affectedTickers[0]
                ? `/stock/${item.affectedTickers[0]}`
                : '/alerts',
              url: item.url ?? undefined,
            });
          }
          summary = `Fetched ${feed.items.length} AI-triaged alert(s)${symbol ? ` for ${symbol}` : ''}`;
          result = {
            symbol: symbol || null,
            count: feed.items.length,
            provenance: feed.provenance,
            asOf: feed.asOf,
            items: feed.items.map((item) => ({
              id: item.id,
              citationToken: `[[triage:${item.id}]]`,
              severity: item.severity,
              analysisStatus: item.analysisStatus,
              catalystType: item.catalystType,
              impactDirection: item.impactDirection,
              relevancyScore: item.relevancyScore,
              surpriseFactor: item.surpriseFactor,
              timeHorizon: item.timeHorizon,
              affectedTickers: item.affectedTickers,
              matchedEntities: item.matchedEntities,
              headline: item.headline,
              source: item.source,
              whyItMatters: item.whyItMatters,
              createdAt: item.createdAt,
            })),
          };
          break;
        }

        case 'getSec8kEvents':
        case 'get_sec_8k_events': {
          const symbol = normalizeTickerInput(args.symbol);
          const limit = clampLimit(args.limit, 10, 25);
          const events = await deps.smartMoney.getRecent8kEvents({
            symbol: symbol || undefined,
            limit,
          });
          for (const ev of events) {
            const headline =
              ev.summary ||
              `${ev.companyName} (${ev.itemCodes.join(', ')}): ${ev.itemLabels.join('; ')}`;
            addCitation({
              id: ev.id,
              kind: 'sec_8k',
              label: `SEC 8-K ${ev.symbol}: ${truncateText(headline, 48)}`,
              symbol: ev.symbol,
              targetId: ev.id,
              route: `/stock/${ev.symbol}?tab=smart-money`,
              url: ev.edgarUrl,
            });
          }
          summary = `Found ${events.length} SEC Form 8-K filing(s)${symbol ? ` for ${symbol}` : ''}`;
          result = {
            symbol: symbol || null,
            count: events.length,
            events: events.map((ev) => ({
              ...ev,
              headline:
                ev.summary ||
                `${ev.companyName} (${ev.itemCodes.join(', ')}): ${ev.itemLabels.join('; ')}`,
              filedAt: ev.filingDate,
              citationToken: `[[8k:${ev.id}]]`,
            })),
          };
          break;
        }

        case 'get13F': {
          const symbol = normalizeTickerInput(args.symbol);
          const fundId = typeof args.fundId === 'string' ? args.fundId.trim() : '';

          if (fundId) {
            const fund = await deps.smartMoney.getFundProfile(fundId);
            if (!fund) {
              throw new Error(`Fund not found: ${fundId}`);
            }
            const holdings = (fund.holdings ?? []).slice(0, 12);
            for (const h of holdings) {
              addCitation({
                id: h.id,
                kind: 'filing_13f',
                label: `${fund.name}: ${h.action} ${h.symbol}`,
                symbol: h.symbol,
                targetId: h.id,
                route: `/smart-money/funds/${fund.id}`,
                url: h.edgarUrl,
              });
            }
            summary = `${fund.name}: ${holdings.length} holdings returned (13F up to 45-day lag)`;
            result = {
              fundId: fund.id,
              fundName: fund.name,
              manager: fund.manager,
              aumBillions: fund.aumBillions,
              strategy: fund.strategy,
              latestReportPeriod: fund.latestReportPeriod,
              latestFilingDate: fund.latestFilingDate,
              lagNotice:
                fund.lagNotice ??
                'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
              holdings: holdings.map((h) => ({
                ...h,
                citationToken: `[[filing:${h.id}]]`,
              })),
            };
          } else if (symbol) {
            const sm = await deps.smartMoney.getTickerSmartMoney(symbol);
            const holdings = sm.institutional.slice(0, 12);
            for (const h of holdings) {
              addCitation({
                id: h.id,
                kind: 'filing_13f',
                label: `${h.fundName} (${h.action} ${h.symbol})`,
                symbol: h.symbol,
                targetId: h.id,
                route: `/smart-money/funds/${h.fundId}`,
                url: h.edgarUrl,
              });
            }
            summary = `${symbol}: ${holdings.length} institutional 13F holdings`;
            result = {
              symbol,
              lagNotice: sm.lagNotice,
              provenance: sm.provenance,
              asOf: sm.asOf,
              institutionalCount: sm.institutional.length,
              holdings: holdings.map((h) => ({
                ...h,
                citationToken: `[[filing:${h.id}]]`,
              })),
              notableAlerts: sm.notableAlerts,
              updatedAt: sm.updatedAt,
            };
          } else {
            const funds = await deps.smartMoney.getFunds();
            summary = `Listed ${funds.length} marquee 13F funds`;
            result = {
              lagNotice:
                'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
              funds: funds.map((f) => ({
                id: f.id,
                name: f.name,
                manager: f.manager,
                aumBillions: f.aumBillions,
                strategy: f.strategy,
                latestReportPeriod: f.latestReportPeriod,
              })),
            };
          }
          break;
        }

        case 'getInsiderTrades': {
          const symbol = normalizeTickerInput(args.symbol);
          const notableOnly =
            typeof args.notableOnly === 'boolean' ? args.notableOnly : undefined;
          const limit = clampLimit(args.limit, 10, 25);
          const trades = await deps.smartMoney.getRecentInsiders({
            symbol: symbol || undefined,
            notableOnly,
            limit,
          });
          for (const t of trades) {
            addCitation({
              id: t.id,
              kind: 'form4',
              label: `${t.insiderName} (${t.transactionType} ${t.symbol})`,
              symbol: t.symbol,
              targetId: t.id,
              route: `/stock/${t.symbol}?tab=smart-money`,
              url: t.edgarUrl,
            });
          }
          summary = `Found ${trades.length} Form 4 insider trade(s)${symbol ? ` for ${symbol}` : ''}`;
          result = {
            symbol: symbol || null,
            count: trades.length,
            trades: trades.map((t) => ({
              ...t,
              citationToken: `[[insider:${t.id}]]`,
            })),
          };
          break;
        }

        case 'getPortfolioSummary':
        case 'get_portfolio_summary': {
          if (!deps.ownerState) {
            summary = 'Portfolio state service unavailable';
            result = {
              available: false,
              positions: [],
              message: 'Portfolio service is not configured.',
            };
            break;
          }
          const portfolio = await deps.ownerState.getPortfolio();
          addCitation({
            id: 'summary',
            kind: 'portfolio',
            label: `Portfolio (${portfolio.positions.length} positions)`,
            route: '/portfolio',
          });
          summary = `Portfolio: ${portfolio.positions.length} positions · $${portfolio.totalMarketValueUsd.toFixed(2)} USD / C$${portfolio.totalMarketValueCad.toFixed(2)} CAD (${portfolio.totalUnrealizedGainPct >= 0 ? '+' : ''}${portfolio.totalUnrealizedGainPct.toFixed(2)}%)`;
          result = {
            available: true,
            citationToken: '[[portfolio:summary]]',
            ...portfolio,
          };
          break;
        }

        case 'getMacroPulse':
        case 'get_macro_pulse': {
          const macro = await deps.market.getMacroPulse();
          summary = `Macro Pulse (${macro.quotes.length} indicators, USD/CAD ${macro.fx.rate.toFixed(4)})`;
          result = {
            provenance: macro.provenance,
            asOf: macro.asOf,
            fx: macro.fx,
            quotes: macro.quotes,
            items: macro.quotes,
            updatedAt: macro.updatedAt,
          };
          break;
        }

        case 'getUpcomingCalendar':
        case 'get_upcoming_calendar': {
          if (!deps.calendar) {
            summary = 'Calendar service unavailable';
            result = {
              available: false,
              events: [],
            };
            break;
          }
          const symbol = normalizeTickerInput(args.symbol);
          const daysAhead = clampLimit(args.daysAhead, 30, 180);
          const limit = clampLimit(args.limit, 15, 40);
          const cal = await deps.calendar.getUpcomingCalendar({
            symbol: symbol || undefined,
            daysAhead,
            limit,
          });
          for (const ev of cal.events.slice(0, 10)) {
            addCitation({
              id: ev.id,
              kind: 'calendar',
              label: `${ev.eventDate}: ${truncateText(ev.title, 44)}`,
              symbol: ev.symbol ?? undefined,
              targetId: ev.id,
              route: ev.symbol ? `/stock/${ev.symbol}` : '/calendar',
            });
          }
          summary = `Found ${cal.events.length} upcoming calendar event(s) in next ${daysAhead}d`;
          result = {
            provenance: cal.provenance,
            asOf: cal.asOf,
            count: cal.events.length,
            events: cal.events.map((ev) => ({
              ...ev,
              date: ev.eventDate,
              citationToken: `[[calendar:${ev.id}]]`,
            })),
          };
          break;
        }

        case 'compareTickers': {
          const rawSymbols = Array.isArray(args.symbols) ? args.symbols : [];
          const symbols = rawSymbols
            .map((s) => normalizeTickerInput(s))
            .filter(Boolean)
            .slice(0, 4);
          if (symbols.length < 2) {
            throw new Error(
              'compareTickers requires at least 2 valid ticker symbols.',
            );
          }
          const range = normalizeRange(args.range, '1Y');
          const comparison = await deps.market.compareTickers(symbols, range);
          for (const sym of comparison.symbols) {
            addCitation({
              id: `compare:${sym}:${range}`,
              kind: 'chart',
              label: `${sym} ${range} Performance`,
              symbol: sym,
              route: `/stock/${sym}?range=${range}`,
            });
          }
          summary = `Compared ${comparison.symbols.join(' vs ')} (${range})`;
          result = {
            range: comparison.range,
            symbols: comparison.symbols,
            provenance: comparison.provenance,
            asOf: comparison.asOf,
            updatedAt: comparison.updatedAt,
            series: comparison.series.map((s) => ({
              symbol: s.symbol,
              name: s.name,
              isBenchmark: s.isBenchmark ?? false,
              totalReturnPct: s.totalReturnPct,
              sampledPoints: s.points.filter(
                (_, idx) =>
                  idx === 0 ||
                  idx === s.points.length - 1 ||
                  idx % Math.max(1, Math.floor(s.points.length / 10)) === 0,
              ),
            })),
          };
          break;
        }

        case 'getMarketOverview': {
          const overview = await deps.market.getMarketOverview();
          const benchSummary = overview.benchmark
            ? `S&P 500 ${overview.benchmark.changePct >= 0 ? '+' : ''}${overview.benchmark.changePct.toFixed(2)}%`
            : 'S&P 500 unavailable';
          summary = `${benchSummary} · USD/CAD ${overview.fx.rate.toFixed(4)}`;
          result = {
            benchmark: overview.benchmark,
            marketStatus: overview.marketStatus,
            fx: overview.fx,
            provenance: overview.provenance,
            asOf: overview.asOf,
            topGainers: overview.gainers.slice(0, 5),
            topLosers: overview.losers.slice(0, 5),
            mostMentioned: overview.mostMentioned.slice(0, 5),
            sentimentMovers: (overview.sentimentMovers ?? []).slice(0, 5),
            sectors: (overview.sectors ?? []).map((s) => ({
              sector: s.sector,
              totalMarketCapBillions: s.totalMarketCapBillions,
              avgChangePct: s.avgChangePct,
            })),
            updatedAt: overview.updatedAt,
          };
          break;
        }

        default:
          throw new Error(`Unknown tool: ${name}`);
      }

      const completedRecord: ChatToolCallRecord = {
        id: toolCallId,
        name,
        args,
        status: 'completed',
        summary,
      };
      onEvent?.({ type: 'tool_result', toolCall: completedRecord });
      return { result, toolCall: completedRecord, citations: addedCitations };
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const errorMessage = rawMessage.replace(
        /([?&](?:api_?key|key|token|secret)=)[^&\s]+/gi,
        '$1[REDACTED]',
      );
      const errorRecord: ChatToolCallRecord = {
        id: toolCallId,
        name,
        args,
        status: 'error',
        summary: errorMessage,
      };
      onEvent?.({ type: 'tool_result', toolCall: errorRecord });
      return {
        result: { error: errorMessage },
        toolCall: errorRecord,
        citations: addedCitations,
      };
    }
  };

  const resolveCitationToken = (
    tokenKind: string,
    id: string,
  ): ChatCitation | undefined => {
    const mappedKind = tokenKindToCitationKind(tokenKind);
    if (mappedKind) {
      const byComposite = citationByComposite.get(`${mappedKind}:${id}`);
      if (byComposite) {
        return byComposite;
      }
    }
    return citationById.get(id);
  };

  const extractReferencedCitations = (text: string): ChatCitation[] => {
    const found: ChatCitation[] = [];
    const seen = new Set<string>();
    const tokenRegex =
      /\[\[(news|triage|alert|8k|sec_8k|sec8k|filing|filing_13f|13f|insider|form4|chart|portfolio|calendar|web):([^\]]+)\]\]/gi;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(text)) !== null) {
      const rawKind = match[1];
      const rawId = match[2].trim();
      const citation = resolveCitationToken(rawKind, rawId);
      if (citation) {
        const key = `${citation.kind}:${citation.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          found.push(citation);
        }
      }
    }
    return found;
  };

  return {
    execute,
    registerCitation,
    getCitations: () => Array.from(citationByComposite.values()),
    resolveCitationToken,
    extractReferencedCitations,
  };
}
