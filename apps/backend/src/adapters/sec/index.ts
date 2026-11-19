import {
  FUNDS,
  getTickerProfile,
  type CongressTrade,
  type FundProfile,
  type InsiderTrade,
  type InstitutionalHolding,
  type NewsArticle,
} from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import { analyzeSmartMoneyNotable } from '../../pipelines/smart-money/notable.js';
import { CongressAdapter, createCongressAdapter } from './congress.js';
import {
  EdgarAdapter,
  SEC_13F_LAG_NOTICE,
  createEdgarAdapter,
} from './edgar.js';
import {
  generateFallbackInvestorNews,
  generateFallbackSmartMoneyData,
} from './fallback.js';
import {
  SEC_MAX_REQUESTS_PER_SECOND,
  TokenBucketRateLimiter,
} from './rateLimiter.js';

export * from './rateLimiter.js';
export * from './edgar.js';
export * from './congress.js';
export * from './fallback.js';

export interface SmartMoneySnapshot {
  funds: FundProfile[];
  institutional: InstitutionalHolding[];
  insiders: InsiderTrade[];
  congress: CongressTrade[];
  investorNews: NewsArticle[];
  lagNotice: string;
  sources: {
    edgarLiveCount: number;
    congressLiveCount: number;
    usedFallback: boolean;
  };
}

export interface SmartMoneyOrchestratorOptions {
  config: AppConfig;
  edgarAdapter?: EdgarAdapter;
  congressAdapter?: CongressAdapter;
  enableLiveFetch?: boolean;
  fetchImpl?: typeof fetch;
  priorityEdgarSymbols?: string[];
  priorityEdgarFundIds?: string[];
  liveBudgetMs?: number;
}

const DEFAULT_PRIORITY_SYMBOLS = ['NVDA', 'AAPL', 'MSFT', 'AMZN', 'META'];
const DEFAULT_PRIORITY_FUND_IDS = ['berkshire-hathaway', 'pershing-square', 'coatue'];

function mergeInstitutionalHoldings(
  live: InstitutionalHolding[],
  fallback: InstitutionalHolding[],
): InstitutionalHolding[] {
  if (live.length === 0) {
    return fallback;
  }
  const map = new Map<string, InstitutionalHolding>();
  for (const item of fallback) {
    map.set(`${item.fundId}:${item.symbol}:${item.filingType}`, item);
  }
  for (const item of live) {
    map.set(`${item.fundId}:${item.symbol}:${item.filingType}`, item);
  }
  return Array.from(map.values()).sort((a, b) => b.valueUsd - a.valueUsd);
}

function mergeInsiderTrades(
  live: InsiderTrade[],
  fallback: InsiderTrade[],
): InsiderTrade[] {
  if (live.length === 0) {
    return fallback;
  }
  const map = new Map<string, InsiderTrade>();
  for (const item of fallback) {
    const key = `${item.symbol}:${item.insiderName.toLowerCase()}:${item.transactionDate}:${item.transactionType}`;
    map.set(key, item);
  }
  for (const item of live) {
    const key = `${item.symbol}:${item.insiderName.toLowerCase()}:${item.transactionDate}:${item.transactionType}`;
    map.set(key, item);
  }
  return Array.from(map.values()).sort((a, b) =>
    b.transactionDate.localeCompare(a.transactionDate),
  );
}

function mergeCongressTrades(
  live: CongressTrade[],
  fallback: CongressTrade[],
): CongressTrade[] {
  if (live.length === 0) {
    return fallback;
  }
  const map = new Map<string, CongressTrade>();
  for (const item of fallback) {
    const key = `${item.chamber}:${item.politician.toLowerCase()}:${item.symbol}:${item.tradeDate}:${item.transactionType}`;
    map.set(key, item);
  }
  for (const item of live) {
    const key = `${item.chamber}:${item.politician.toLowerCase()}:${item.symbol}:${item.tradeDate}:${item.transactionType}`;
    map.set(key, item);
  }
  return Array.from(map.values()).sort((a, b) =>
    b.disclosureDate.localeCompare(a.disclosureDate),
  );
}

export interface SmartMoneyOrchestrator {
  loadSnapshot(): Promise<SmartMoneySnapshot>;
  fetchTickerLive(symbol: string): Promise<{
    institutional: InstitutionalHolding[];
    insiders: InsiderTrade[];
    congress: CongressTrade[];
  }>;
  getInvestorNewsFallback(symbol?: string): NewsArticle[];
}

export function createSecSmartMoneyOrchestrator(
  options: SmartMoneyOrchestratorOptions,
): SmartMoneyOrchestrator {
  const rateLimiter = new TokenBucketRateLimiter({
    maxRequestsPerSecond: SEC_MAX_REQUESTS_PER_SECOND,
  });

  const edgar =
    options.edgarAdapter ??
    createEdgarAdapter({
      userAgent: options.config.providers.secEdgarUserAgent,
      rateLimiter,
      fetchImpl: options.fetchImpl,
      timeoutMs: 8000,
    });

  const congress =
    options.congressAdapter ??
    createCongressAdapter({
      quiverApiKey: options.config.providers.quiverApiKey,
      fmpApiKey: options.config.providers.fmpApiKey,
      fetchImpl: options.fetchImpl,
      timeoutMs: 6000,
    });

  const liveEnabled =
    options.enableLiveFetch ?? options.config.nodeEnv !== 'test';
  const liveBudgetMs = options.liveBudgetMs ?? 12_000;
  const prioritySymbols =
    options.priorityEdgarSymbols ?? DEFAULT_PRIORITY_SYMBOLS;
  const priorityFundIds =
    options.priorityEdgarFundIds ?? DEFAULT_PRIORITY_FUND_IDS;

  async function loadSnapshot(): Promise<SmartMoneySnapshot> {
    const fallbackBundle = generateFallbackSmartMoneyData();

    if (!liveEnabled) {
      return {
        ...fallbackBundle,
        sources: {
          edgarLiveCount: 0,
          congressLiveCount: 0,
          usedFallback: true,
        },
      };
    }

    const deadline = Date.now() + liveBudgetMs;
    const liveInstitutional: InstitutionalHolding[] = [];
    const liveInsiders: InsiderTrade[] = [];
    let liveCongress: CongressTrade[] = [];

    // Fetch Congressional STOCK Act trades in parallel with EDGAR
    const congressPromise = congress
      .fetchTrades({ limit: 150 })
      .then((res) => res.trades)
      .catch(() => [] as CongressTrade[]);

    // Fetch priority Form 4 & 13D/13G + marquee 13F filings sequentially through rate limiter
    const edgarPromise = (async () => {
      for (const fundId of priorityFundIds) {
        if (Date.now() >= deadline) {
          break;
        }
        const fund = FUNDS.find((f) => f.id === fundId);
        if (!fund) {
          continue;
        }
        try {
          const holdings = await edgar.fetchFund13FHoldings(fund);
          liveInstitutional.push(...holdings);
        } catch {
          // Graceful fallback per fund
        }
      }

      for (const symbol of prioritySymbols) {
        if (Date.now() >= deadline) {
          break;
        }
        const profile = getTickerProfile(symbol);
        if (!profile) {
          continue;
        }
        try {
          const form4s = await edgar.fetchForm4TradesForTicker(profile, 3);
          liveInsiders.push(...form4s);
        } catch {
          // Graceful fallback per ticker
        }
        if (Date.now() >= deadline) {
          break;
        }
        try {
          const sc13dg = await edgar.fetch13DGFilingsForTicker(profile, 2);
          liveInstitutional.push(...sc13dg);
        } catch {
          // Graceful fallback per ticker
        }
      }
    })();

    const [fetchedCongress] = await Promise.all([congressPromise, edgarPromise]);
    liveCongress = fetchedCongress;

    const mergedInstitutional = mergeInstitutionalHoldings(
      liveInstitutional,
      fallbackBundle.institutional,
    );
    const mergedInsiders = mergeInsiderTrades(
      liveInsiders,
      fallbackBundle.insiders,
    );
    const mergedCongress = mergeCongressTrades(
      liveCongress,
      fallbackBundle.congress,
    );

    const analyzed = analyzeSmartMoneyNotable({
      institutional: mergedInstitutional,
      insiders: mergedInsiders,
      congress: mergedCongress,
    });

    return {
      funds: fallbackBundle.funds,
      institutional: mergedInstitutional,
      insiders: analyzed.annotatedInsiders,
      congress: analyzed.annotatedCongress,
      investorNews: fallbackBundle.investorNews,
      lagNotice: SEC_13F_LAG_NOTICE,
      sources: {
        edgarLiveCount: liveInstitutional.length + liveInsiders.length,
        congressLiveCount: liveCongress.length,
        usedFallback: true,
      },
    };
  }

  async function fetchTickerLive(symbol: string): Promise<{
    institutional: InstitutionalHolding[];
    insiders: InsiderTrade[];
    congress: CongressTrade[];
  }> {
    if (!liveEnabled) {
      return { institutional: [], insiders: [], congress: [] };
    }
    const profile = getTickerProfile(symbol);
    if (!profile) {
      return { institutional: [], insiders: [], congress: [] };
    }

    const [insidersRes, sc13Res, congressRes] = await Promise.allSettled([
      edgar.fetchForm4TradesForTicker(profile, 5),
      edgar.fetch13DGFilingsForTicker(profile, 3),
      congress.fetchTrades({ symbol: profile.symbol, limit: 30 }),
    ]);

    return {
      institutional: sc13Res.status === 'fulfilled' ? sc13Res.value : [],
      insiders: insidersRes.status === 'fulfilled' ? insidersRes.value : [],
      congress: congressRes.status === 'fulfilled' ? congressRes.value.trades : [],
    };
  }

  return {
    loadSnapshot,
    fetchTickerLive,
    getInvestorNewsFallback(symbol?: string) {
      return generateFallbackInvestorNews(symbol);
    },
  };
}
