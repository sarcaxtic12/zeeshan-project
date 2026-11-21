import {
  FUNDS,
  TOP_12_BELLWETHERS,
  getFundProfileById,
  getTickerProfile,
  type FundProfile,
  type InsiderTrade,
  type InstitutionalHolding,
  type Sec8kFilingEvent,
} from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import { analyzeSmartMoneyNotable } from '../../pipelines/smart-money/notable.js';
import {
  EdgarAdapter,
  SEC_13F_LAG_NOTICE,
  createEdgarAdapter,
} from './edgar.js';
import {
  SEC_MAX_REQUESTS_PER_SECOND,
  TokenBucketRateLimiter,
} from './rateLimiter.js';
import type { SmartMoneyOrchestrator, SmartMoneySnapshot } from './types.js';

export * from './rateLimiter.js';
export * from './edgar.js';
export * from './types.js';

export interface SmartMoneyOrchestratorOptions {
  config: AppConfig;
  edgarAdapter?: EdgarAdapter;
  enableLiveFetch?: boolean;
  fetchImpl?: typeof fetch;
  trackedSymbols?: string[];
  liveBudgetMs?: number;
}

/**
 * Create a strict Zero-Fake-Data SEC EDGAR orchestrator.
 * - Fetches real SEC Form 4 and decoded Form 8-K events for the tracked universe.
 * - Fetches real 13F institutional holdings lazily on-demand (zero fake holdings, zero Congress trades!).
 */
export function createSecSmartMoneyOrchestrator(
  options: SmartMoneyOrchestratorOptions,
): SmartMoneyOrchestrator {
  const rateLimiter = new TokenBucketRateLimiter({
    maxRequestsPerSecond: SEC_MAX_REQUESTS_PER_SECOND,
  });

  const userAgent =
    options.config.secUserAgent ??
    options.config.providers?.secEdgarUserAgent;

  const edgar =
    options.edgarAdapter ??
    createEdgarAdapter({
      userAgent,
      rateLimiter,
      fetchImpl: options.fetchImpl,
      timeoutMs: 8000,
    });

  const liveEnabled =
    options.enableLiveFetch ?? options.config.nodeEnv !== 'test';
  const liveBudgetMs = options.liveBudgetMs ?? 15_000;

  async function loadSnapshot(
    trackedSymbols?: readonly string[],
  ): Promise<SmartMoneySnapshot> {
    if (!liveEnabled) {
      return {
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
      };
    }

    const symbols =
      trackedSymbols && trackedSymbols.length > 0
        ? trackedSymbols
        : (options.trackedSymbols ?? [...TOP_12_BELLWETHERS]);

    const deadline = Date.now() + liveBudgetMs;
    const liveInsiders: InsiderTrade[] = [];
    const liveSec8k: Sec8kFilingEvent[] = [];

    // 1. Check live SEC 8-K Atom feed first
    try {
      const atomEvents = await edgar.fetchRecent8kAtomEvents();
      liveSec8k.push(...atomEvents);
    } catch {
      // Ignore Atom feed error; per-ticker submissions will still run below
    }

    // 2. Poll tracked symbols for Form 4 and Form 8-K
    for (const symbol of symbols) {
      if (Date.now() >= deadline) {
        break;
      }
      const profile = getTickerProfile(symbol);
      if (!profile || !profile.cik) {
        continue;
      }
      try {
        const [form4s, eightKs] = await Promise.all([
          edgar.fetchForm4TradesForTicker(profile, 4),
          edgar.fetch8kEventsForTicker(profile, 3),
        ]);
        liveInsiders.push(...form4s);
        liveSec8k.push(...eightKs);
      } catch {
        // Continue remaining tracked tickers
      }
    }

    const deduped8k = Array.from(
      new Map(liveSec8k.map((e) => [e.id, e])).values(),
    ).sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));

    const analyzed = analyzeSmartMoneyNotable({
      insiders: liveInsiders,
      sec8k: deduped8k,
    });

    return {
      funds: [...FUNDS],
      institutional: [],
      insiders: analyzed.annotatedInsiders,
      sec8k: deduped8k,
      lagNotice: SEC_13F_LAG_NOTICE,
      sources: {
        edgarLiveCount: liveInsiders.length,
        sec8kLiveCount: deduped8k.length,
        usedFallback: false,
      },
    };
  }

  async function fetchTickerLive(symbol: string): Promise<{
    institutional: InstitutionalHolding[];
    insiders: InsiderTrade[];
    sec8k: Sec8kFilingEvent[];
  }> {
    if (!liveEnabled) {
      return { institutional: [], insiders: [], sec8k: [] };
    }
    const profile = getTickerProfile(symbol);
    if (!profile || !profile.cik) {
      return { institutional: [], insiders: [], sec8k: [] };
    }

    const [insidersRes, sc13Res, sec8kRes] = await Promise.allSettled([
      edgar.fetchForm4TradesForTicker(profile, 6),
      edgar.fetch13DGFilingsForTicker(profile, 3),
      edgar.fetch8kEventsForTicker(profile, 5),
    ]);

    return {
      institutional: sc13Res.status === 'fulfilled' ? sc13Res.value : [],
      insiders: insidersRes.status === 'fulfilled' ? insidersRes.value : [],
      sec8k: sec8kRes.status === 'fulfilled' ? sec8kRes.value : [],
    };
  }

  async function fetchFund13FLive(
    fundIdOrProfile: string | FundProfile,
  ): Promise<InstitutionalHolding[]> {
    if (!liveEnabled) {
      return [];
    }
    const fund =
      typeof fundIdOrProfile === 'string'
        ? getFundProfileById(fundIdOrProfile)
        : fundIdOrProfile;
    if (!fund) {
      return [];
    }
    try {
      return await edgar.fetchFund13FHoldings(fund);
    } catch {
      return [];
    }
  }

  async function fetchRecent8kLive(
    trackedSymbols?: readonly string[],
  ): Promise<Sec8kFilingEvent[]> {
    if (!liveEnabled) {
      return [];
    }
    const events: Sec8kFilingEvent[] = [];
    try {
      const atom = await edgar.fetchRecent8kAtomEvents();
      events.push(...atom);
    } catch {
      // Fallback to submissions check
    }
    if (trackedSymbols && trackedSymbols.length > 0) {
      for (const sym of trackedSymbols.slice(0, 12)) {
        const profile = getTickerProfile(sym);
        if (!profile || !profile.cik) continue;
        try {
          const ticker8k = await edgar.fetch8kEventsForTicker(profile, 2);
          events.push(...ticker8k);
        } catch {
          // Ignore individual ticker error
        }
      }
    }
    return Array.from(new Map(events.map((e) => [e.id, e])).values()).sort(
      (a, b) => b.acceptedAt.localeCompare(a.acceptedAt),
    );
  }

  return {
    loadSnapshot,
    fetchTickerLive,
    fetchFund13FLive,
    fetchRecent8kLive,
  };
}
