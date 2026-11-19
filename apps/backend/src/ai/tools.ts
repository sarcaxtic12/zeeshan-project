import { Type, type FunctionDeclaration } from '@google/genai';
import {
  TICKERS,
  getTickerProfile,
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
  MarketService,
  NewsService,
  ProjectionsService,
  SmartMoneyService,
} from '../types/container.js';

export interface ToolDeps {
  market: MarketService;
  news: NewsService;
  smartMoney: SmartMoneyService;
  projections: ProjectionsService;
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
      'Fetch live stock quote (USD and CAD prices, daily change, high/low, volume, FX rate) and company profile fundamentals for a U.S. ticker symbol or ^GSPC.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Stock ticker symbol, e.g. NVDA, AAPL, MSFT, BRK.B, or ^GSPC.',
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
      'Fetch latest deduplicated financial news clusters with headlines, sources, sentiment scores, impact tags, and article IDs for citation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol to filter news. Omit for global feed.',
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
      'Fetch combined news + social (Reddit, StockTwits, Analysts) sentiment score, breakdown by source, sentiment timeline, and post-event reactions for a ticker.',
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
    name: 'getProjections',
    description:
      'Fetch short-term momentum trajectory with catalyst markers, 3M/6M/12M P10/P50/P90 projection cones, and Wall Street analyst consensus targets & rating changes.',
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
    name: 'get13F',
    description:
      'Fetch SEC Form 13F/13D/13G institutional fund holdings and QoQ position changes for a ticker or a specific fund ID, or list tracked marquee funds.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol to view institutional holders.',
        },
        fundId: {
          type: Type.STRING,
          description: 'Optional fund identifier (e.g. berkshire-hathaway) to view fund holdings.',
        },
      },
    },
  },
  {
    name: 'getInsiderTrades',
    description:
      'Fetch SEC Form 4 corporate insider transactions (buys, sells, cluster buys) optionally filtered by ticker or notable activity.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol.',
        },
        notableOnly: {
          type: Type.BOOLEAN,
          description: 'Set true to filter to notable/large/cluster insider trades.',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum number of trades to return (default 10).',
        },
      },
    },
  },
  {
    name: 'getCongressTrades',
    description:
      'Fetch U.S. House and Senate STOCK Act congressional stock disclosures filtered by ticker, chamber, or politician.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional stock ticker symbol.',
        },
        chamber: {
          type: Type.STRING,
          enum: ['House', 'Senate'],
          description: 'Optional congressional chamber filter.',
        },
        politician: {
          type: Type.STRING,
          description: 'Optional politician name filter.',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum number of trades to return (default 10).',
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
          description: 'Array of 2 to 4 ticker symbols to compare, e.g. ["NVDA", "AMD", "^GSPC"].',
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
      'Fetch broad market overview: S&P 500 (^GSPC) benchmark quote, NYSE/NASDAQ market status, USD/CAD FX rate, top gainers/losers, most mentioned stocks, sentiment movers, and sector performance.',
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
  const cleaned = raw.trim().replace(/^\$/, '').toUpperCase();
  if (!cleaned) {
    return '';
  }
  const direct = getTickerProfile(cleaned);
  if (direct) {
    return direct.symbol;
  }
  const lower = cleaned.toLowerCase();
  const byNameOrAlias = TICKERS.find(
    (t) =>
      t.name.toLowerCase() === lower ||
      t.aliases.some((alias) => alias.toLowerCase() === lower),
  );
  return byNameOrAlias ? byNameOrAlias.symbol : cleaned;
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

function clampLimit(raw: unknown, defaultLimit: number, maxLimit: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(1, Math.min(maxLimit, Math.round(raw)));
  }
  return defaultLimit;
}

function sampleBars(bars: OhlcvBar[], maxPoints = 20): Array<{ date: string; close: number; volume: number }> {
  if (bars.length <= maxPoints) {
    return bars.map((b) => ({ date: b.date, close: b.close, volume: b.volume }));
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

function tokenKindToCitationKind(tokenKind: string): ChatCitation['kind'] | null {
  switch (tokenKind.toLowerCase()) {
    case 'news':
      return 'news';
    case 'filing':
    case 'filing_13f':
    case '13f':
      return 'filing_13f';
    case 'insider':
    case 'form4':
      return 'form4';
    case 'congress':
      return 'congress';
    case 'chart':
      return 'chart';
    case 'projection':
      return 'projection';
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
  resolveCitationToken(tokenKind: string, id: string): ChatCitation | undefined;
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

  // Pre-seed visible context news citations so references to screen context items resolve directly.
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
      if (!addedCitations.some((c) => c.kind === citation.kind && c.id === citation.id)) {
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
            const { profile, quote, fx, marketStatus } = detail;
            addCitation({
              id: `quote:${symbol}`,
              kind: 'chart',
              label: `${symbol} Live Quote`,
              symbol,
              route: `/stock/${symbol}`,
            });
            summary = `${symbol} $${quote.priceUsd.toFixed(2)} USD / C$${quote.priceCad.toFixed(2)} CAD (${quote.changePct >= 0 ? '+' : ''}${quote.changePct.toFixed(2)}%)`;
            result = {
              symbol: quote.symbol,
              name: profile.name,
              sector: profile.sector,
              industry: profile.industry,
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
            };
          } else {
            const quote = await deps.market.getQuote(symbol);
            if (!quote) {
              throw new Error(`No quote found for symbol ${symbol}.`);
            }
            addCitation({
              id: `quote:${symbol}`,
              kind: 'chart',
              label: `${symbol} Live Quote`,
              symbol,
              route: `/stock/${symbol}`,
            });
            summary = `${symbol} $${quote.priceUsd.toFixed(2)} USD / C$${quote.priceCad.toFixed(2)} CAD`;
            result = { ...quote };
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
            barCount: history.bars.length,
            stats: history.stats,
            topDrawdowns: history.drawdowns.slice(0, 3),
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
            result = { symbol, count: items.length, updatedAt: feed.updatedAt, articles: items };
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
          summary = `${symbol} sentiment: ${sentiment.overallLabel} (${sentiment.overallScore.toFixed(2)}, ${sentiment.mentionCount24h} mentions/24h)`;
          result = {
            symbol: sentiment.symbol,
            overallScore: sentiment.overallScore,
            overallLabel: sentiment.overallLabel,
            confidence: sentiment.confidence,
            mentionCount24h: sentiment.mentionCount24h,
            breakdown: sentiment.breakdown,
            recentTimeline: sentiment.timeline.slice(-10),
            eventReactions: sentiment.eventReactions.slice(0, 5),
            disclaimer: sentiment.disclaimer,
            updatedAt: sentiment.updatedAt,
          };
          break;
        }

        case 'getProjections': {
          const symbol = normalizeTickerInput(args.symbol);
          if (!symbol) {
            throw new Error('getProjections requires a valid ticker symbol.');
          }
          const proj = await deps.projections.getProjections(symbol);
          addCitation({
            id: `projection:${symbol}`,
            kind: 'projection',
            label: `${symbol} Projections & Analyst Targets`,
            symbol,
            route: `/stock/${symbol}?tab=projections`,
          });
          summary = `${symbol} consensus ${proj.analystConsensus.consensusLabel}, mean target $${proj.analystConsensus.targetMeanUsd.toFixed(2)}`;
          result = {
            symbol: proj.symbol,
            currentPriceUsd: proj.currentPriceUsd,
            currentPriceCad: proj.currentPriceCad,
            fxRate: proj.fxRate,
            shortTerm: {
              horizonDays: proj.shortTerm.horizonDays,
              direction: proj.shortTerm.direction,
              momentumScore: proj.shortTerm.momentumScore,
              expectedMovePct: proj.shortTerm.expectedMovePct,
              driversSummary: proj.shortTerm.driversSummary,
              catalysts: proj.shortTerm.catalysts.slice(0, 6),
              endpoints: proj.shortTerm.points.slice(-3),
            },
            longTermBands: proj.longTermBands,
            analystConsensus: {
              ...proj.analystConsensus,
              recentChanges: proj.analystConsensus.recentChanges.slice(0, 6),
            },
            methodologyNote: proj.methodologyNote,
            disclaimer: proj.disclaimer,
            updatedAt: proj.updatedAt,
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

        case 'getCongressTrades': {
          const symbol = normalizeTickerInput(args.symbol);
          const chamber =
            args.chamber === 'House' || args.chamber === 'Senate'
              ? args.chamber
              : undefined;
          const politician =
            typeof args.politician === 'string' && args.politician.trim()
              ? args.politician.trim()
              : undefined;
          const limit = clampLimit(args.limit, 10, 25);
          const trades = await deps.smartMoney.getRecentCongress({
            symbol: symbol || undefined,
            chamber,
            politician,
            limit,
          });
          for (const t of trades) {
            addCitation({
              id: t.id,
              kind: 'congress',
              label: `${t.politician} (${t.transactionType} ${t.symbol})`,
              symbol: t.symbol,
              targetId: t.id,
              route: `/stock/${t.symbol}?tab=smart-money`,
              url: t.sourceUrl,
            });
          }
          summary = `Found ${trades.length} congressional STOCK Act disclosure(s)${symbol ? ` for ${symbol}` : ''}`;
          result = {
            symbol: symbol || null,
            count: trades.length,
            trades: trades.map((t) => ({
              ...t,
              citationToken: `[[congress:${t.id}]]`,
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
            throw new Error('compareTickers requires at least 2 valid ticker symbols.');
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
          summary = `S&P 500 ${overview.benchmark.changePct >= 0 ? '+' : ''}${overview.benchmark.changePct.toFixed(2)}% · USD/CAD ${overview.fx.rate.toFixed(4)}`;
          result = {
            benchmark: overview.benchmark,
            marketStatus: overview.marketStatus,
            fx: overview.fx,
            topGainers: overview.gainers.slice(0, 5),
            topLosers: overview.losers.slice(0, 5),
            mostMentioned: overview.mostMentioned.slice(0, 5),
            sentimentMovers: overview.sentimentMovers.slice(0, 5),
            sectors: overview.sectors.map((s) => ({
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
    const tokenRegex = /\[\[(news|filing|filing_13f|13f|insider|form4|congress|chart|projection|web):([^\]]+)\]\]/gi;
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
