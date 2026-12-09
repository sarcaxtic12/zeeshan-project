import {
  FUNDS,
  TOP_12_BELLWETHERS,
  getFundProfileById,
  getTickerProfile,
  normalizeTickerSymbol,
  type DataProvenance,
  type FundProfile,
  type InsiderTrade,
  type InstitutionalHolding,
  type NewsArticle,
  type NotableSmartMoneyAlert,
  type Sec8kFilingEvent,
  type SmartMoneyTickerResponse,
} from '@meridian/shared';
import {
  SEC_13F_LAG_NOTICE,
  createSecSmartMoneyOrchestrator,
  getLatest13FQuarter,
  type SmartMoneyOrchestrator,
} from '../../adapters/sec/index.js';
import type { AppConfig } from '../../config.js';
import type {
  CacheAdapter,
  NewsService,
  OwnerStateService,
  RealtimeHub,
  SmartMoneyService,
  StorageAdapter,
  TriageService,
} from '../../types/container.js';
import {
  analyzeSmartMoneyNotable,
  detectNotableAlerts,
} from './notable.js';

export { SEC_13F_LAG_NOTICE };

export interface SmartMoneyServiceDeps {
  storage: StorageAdapter;
  cache: CacheAdapter;
  realtime: RealtimeHub;
  newsService?: NewsService;
  ownerState?: OwnerStateService;
  triageService?: TriageService;
  config: AppConfig;
  orchestrator?: SmartMoneyOrchestrator;
}

export interface ExtendedSmartMoneyService extends SmartMoneyService {
  getNotableAlerts(symbol?: string): Promise<NotableSmartMoneyAlert[]>;
}

const CACHE_TTL_24H_SECONDS = 86_400;
const CACHE_TTL_SHORT_SECONDS = 300;
const FUNDS_CACHE_KEY = 'smartmoney:funds';
const ALERTS_ALL_CACHE_KEY = 'smartmoney:alerts:ALL';

function computeTopSectors(
  holdings: readonly InstitutionalHolding[],
): Array<{ sector: string; pct: number }> {
  const active = holdings.filter(
    (h) => h.action !== 'EXITED' && h.valueUsd > 0,
  );
  if (active.length === 0) {
    return [];
  }

  const sectorTotals = new Map<string, number>();
  let totalValue = 0;

  for (const holding of active) {
    const sector = getTickerProfile(holding.symbol)?.sector ?? 'Other';
    sectorTotals.set(
      sector,
      (sectorTotals.get(sector) ?? 0) + holding.valueUsd,
    );
    totalValue += holding.valueUsd;
  }

  if (totalValue <= 0) {
    return [];
  }

  return Array.from(sectorTotals.entries())
    .map(([sector, value]) => ({
      sector,
      pct: Math.round((value / totalValue) * 1000) / 10,
    }))
    .sort((a, b) => b.pct - a.pct);
}

export type HoldingDedupeKey = 'symbol' | 'fundId' | 'fundSymbol';

function isNewerHoldingFiling(
  candidate: InstitutionalHolding,
  existing: InstitutionalHolding,
): boolean {
  const candidateReport = candidate.reportPeriod ?? '';
  const existingReport = existing.reportPeriod ?? '';
  if (candidateReport !== existingReport) {
    return candidateReport > existingReport;
  }

  const candidateFiling = candidate.filingDate ?? '';
  const existingFiling = existing.filingDate ?? '';
  if (candidateFiling !== existingFiling) {
    return candidateFiling > existingFiling;
  }

  return candidate.valueUsd > existing.valueUsd;
}

export function dedupeHoldingsByLatestFiling(
  holdings: readonly InstitutionalHolding[],
  keyBy: HoldingDedupeKey = 'fundSymbol',
): InstitutionalHolding[] {
  const deduped = new Map<string, InstitutionalHolding>();

  for (const holding of holdings) {
    const symbolKey = normalizeTickerSymbol(holding.symbol);
    const fundKey = holding.fundId.trim().toLowerCase();
    const key =
      keyBy === 'symbol'
        ? symbolKey
        : keyBy === 'fundId'
          ? fundKey
          : `${fundKey}:${symbolKey}`;

    const existing = deduped.get(key);
    if (!existing || isNewerHoldingFiling(holding, existing)) {
      deduped.set(key, holding);
    }
  }

  return Array.from(deduped.values()).sort((a, b) => b.valueUsd - a.valueUsd);
}

function getLatestFilingMeta(
  holdings: readonly InstitutionalHolding[],
): { reportPeriod: string; filingDate: string } | null {
  let latest: InstitutionalHolding | null = null;
  for (const holding of holdings) {
    if (!latest || isNewerHoldingFiling(holding, latest)) {
      latest = holding;
    }
  }
  return latest
    ? { reportPeriod: latest.reportPeriod, filingDate: latest.filingDate }
    : null;
}

export function createSmartMoneyService(
  deps: SmartMoneyServiceDeps,
): ExtendedSmartMoneyService {
  const { storage, cache, newsService, ownerState, triageService, config } =
    deps;
  const orchestrator =
    deps.orchestrator ??
    createSecSmartMoneyOrchestrator({
      config,
    });

  let fundsSeeded = false;
  let refreshInFlight: Promise<{
    insidersCount: number;
    sec8kCount: number;
    new8kEvents: Sec8kFilingEvent[];
  }> | null = null;

  async function ensureFundsMetadataSeeded(): Promise<void> {
    if (fundsSeeded) return;
    const existing = await storage.getFunds();
    if (existing.length === 0) {
      await storage.upsertFunds(FUNDS);
    }
    fundsSeeded = true;
  }

  async function refreshSmartMoney(symbols?: string[]): Promise<{
    insidersCount: number;
    sec8kCount: number;
    new8kEvents: Sec8kFilingEvent[];
  }> {
    if (refreshInFlight) {
      return refreshInFlight;
    }

    refreshInFlight = (async () => {
      await ensureFundsMetadataSeeded();
      const tracked =
        symbols ??
        (ownerState
          ? await ownerState.getActiveTrackedSymbols()
          : [...TOP_12_BELLWETHERS]);

      const snapshot = await orchestrator.loadSnapshot(tracked);
      await storage.upsertFunds(snapshot.funds);
      if (snapshot.institutional.length > 0) {
        await storage.upsertInstitutionalHoldings(snapshot.institutional);
      }
      if (snapshot.insiders.length > 0) {
        await storage.upsertInsiderTrades(snapshot.insiders);
      }
      let new8kCount = 0;
      if (snapshot.sec8k.length > 0) {
        new8kCount = await storage.upsertSec8kEvents(snapshot.sec8k);
      }

      if (new8kCount > 0 && triageService?.ingestSec8kEvents) {
        await triageService
          .ingestSec8kEvents(snapshot.sec8k)
          .catch(() => undefined);
      }

      await Promise.all([
        cache.del(FUNDS_CACHE_KEY),
        cache.del(ALERTS_ALL_CACHE_KEY),
      ]);

      return {
        insidersCount: snapshot.insiders.length,
        sec8kCount: snapshot.sec8k.length,
        new8kEvents: snapshot.sec8k,
      };
    })().finally(() => {
      refreshInFlight = null;
    });

    return refreshInFlight;
  }

  async function getTickerSmartMoney(
    symbol: string,
  ): Promise<SmartMoneyTickerResponse> {
    const upperSymbol = normalizeTickerSymbol(symbol);
    await ensureFundsMetadataSeeded();

    let [institutional, rawInsiders, sec8k, investorNews] = await Promise.all([
      storage.getInstitutionalHoldingsBySymbol(upperSymbol),
      storage.getInsiderTrades({ symbol: upperSymbol, limit: 100 }),
      storage.getSec8kEvents({ symbol: upperSymbol, limit: 50 }),
      newsService
        ? newsService.getInvestorNews(upperSymbol, 20).catch(() => [])
        : Promise.resolve([] as NewsArticle[]),
    ]);

    // Lazy on-demand live SEC EDGAR fetch when SQLite has no filings cached yet for this ticker
    const fetchCacheKey = `smartmoney:ticker:fetched:${upperSymbol}`;
    const recentlyFetched = await cache.get<boolean>(fetchCacheKey);
    if (
      !recentlyFetched &&
      rawInsiders.length === 0 &&
      sec8k.length === 0
    ) {
      await cache.set(fetchCacheKey, true, CACHE_TTL_24H_SECONDS);
      const live = await orchestrator
        .fetchTickerLive(upperSymbol)
        .catch(() => ({ institutional: [], insiders: [], sec8k: [] }));
      if (live.institutional.length > 0) {
        await storage.upsertInstitutionalHoldings(live.institutional);
        institutional = await storage.getInstitutionalHoldingsBySymbol(
          upperSymbol,
        );
      }
      if (live.insiders.length > 0) {
        await storage.upsertInsiderTrades(live.insiders);
        rawInsiders = await storage.getInsiderTrades({
          symbol: upperSymbol,
          limit: 100,
        });
      }
      if (live.sec8k.length > 0) {
        await storage.upsertSec8kEvents(live.sec8k);
        sec8k = await storage.getSec8kEvents({
          symbol: upperSymbol,
          limit: 50,
        });
      }
    }

    const sortedInstitutional = dedupeHoldingsByLatestFiling(
      institutional,
      'fundId',
    );

    const analyzed = analyzeSmartMoneyNotable({
      institutional: sortedInstitutional,
      insiders: rawInsiders,
      sec8k,
      symbol: upperSymbol,
    });

    const sortedInsiders = analyzed.annotatedInsiders.sort((a, b) =>
      b.transactionDate.localeCompare(a.transactionDate),
    );

    const nowIso = new Date().toISOString();
    const hasData =
      sortedInstitutional.length > 0 ||
      sortedInsiders.length > 0 ||
      sec8k.length > 0;
    const provenance: DataProvenance = hasData
      ? recentlyFetched
        ? 'cached'
        : 'live'
      : 'unavailable';

    return {
      symbol: upperSymbol,
      lagNotice: SEC_13F_LAG_NOTICE,
      sec8k,
      institutional: sortedInstitutional,
      insiders: sortedInsiders,
      notableAlerts: analyzed.alerts,
      investorNews,
      provenance,
      asOf:
        sec8k[0]?.acceptedAt ??
        sortedInsiders[0]?.filingDate ??
        sortedInstitutional[0]?.filingDate ??
        nowIso,
      updatedAt: nowIso,
    };
  }

  async function getFunds(): Promise<FundProfile[]> {
    await ensureFundsMetadataSeeded();

    const cached = await cache.get<FundProfile[]>(FUNDS_CACHE_KEY);
    if (cached && cached.length > 0) {
      return cached;
    }

    const funds = await storage.getFunds();
    const defaultQuarter = getLatest13FQuarter();
    const fundIds = funds.map((f) => f.id);
    const holdingsByFund = new Map<string, InstitutionalHolding[]>();

    if (storage.getInstitutionalHoldingsByFunds && fundIds.length > 0) {
      const allHoldings = await storage.getInstitutionalHoldingsByFunds(
        fundIds,
        2500,
      );
      for (const h of allHoldings) {
        const list = holdingsByFund.get(h.fundId) ?? [];
        list.push(h);
        holdingsByFund.set(h.fundId, list);
      }
    } else {
      const lists = await Promise.all(
        funds.map((f) => storage.getInstitutionalHoldingsByFund(f.id)),
      );
      for (let i = 0; i < funds.length; i += 1) {
        holdingsByFund.set(funds[i]!.id, lists[i] ?? []);
      }
    }

    const enriched = funds.map((fund) => {
      const holdings = holdingsByFund.get(fund.id) ?? [];
      const sortedHoldings = dedupeHoldingsByLatestFiling(holdings, 'symbol');
      const latestFiling = getLatestFilingMeta(sortedHoldings);
      return {
        ...fund,
        latestReportPeriod:
          fund.latestReportPeriod ??
          latestFiling?.reportPeriod ??
          defaultQuarter.reportPeriod,
        latestFilingDate:
          fund.latestFilingDate ??
          latestFiling?.filingDate ??
          defaultQuarter.filingDate,
        topSectors: fund.topSectors ?? computeTopSectors(sortedHoldings),
        lagNotice: SEC_13F_LAG_NOTICE,
        provenance: (sortedHoldings.length > 0
          ? 'cached'
          : 'unavailable') as DataProvenance,
        asOf: latestFiling?.filingDate ?? new Date().toISOString(),
      };
    });

    await cache.set(FUNDS_CACHE_KEY, enriched, CACHE_TTL_SHORT_SECONDS);
    return enriched;
  }

  async function getFundProfile(fundId: string): Promise<FundProfile | null> {
    const cleanId = fundId.trim().toLowerCase();
    if (!cleanId) {
      return null;
    }
    await ensureFundsMetadataSeeded();

    const cacheKey = `smartmoney:fund:${cleanId}`;
    const cached = await cache.get<FundProfile>(cacheKey);
    if (cached && cached.holdings && cached.holdings.length > 0) {
      return cached;
    }

    const funds = await storage.getFunds();
    const matchedFund =
      funds.find((f) => f.id.toLowerCase() === cleanId) ??
      getFundProfileById(cleanId);

    if (!matchedFund) {
      return null;
    }

    let holdings = await storage.getInstitutionalHoldingsByFund(matchedFund.id);
    let provenance: DataProvenance = holdings.length > 0 ? 'cached' : 'unavailable';

    // Lazy on-demand 13F fetch from SEC EDGAR (cached 24h in SQLite)
    const lazyFetchKey = `smartmoney:13f:fetched:${matchedFund.id}`;
    const alreadyAttempted = await cache.get<boolean>(lazyFetchKey);
    if (holdings.length === 0 && !alreadyAttempted) {
      await cache.set(lazyFetchKey, true, CACHE_TTL_24H_SECONDS);
      const liveHoldings = await orchestrator.fetchFund13FLive(matchedFund);
      if (liveHoldings.length > 0) {
        await storage.upsertInstitutionalHoldings(liveHoldings);
        holdings = await storage.getInstitutionalHoldingsByFund(matchedFund.id);
        provenance = 'live';
      }
    }

    const sortedHoldings = dedupeHoldingsByLatestFiling(holdings, 'symbol');
    const defaultQuarter = getLatest13FQuarter();
    const latestFiling = getLatestFilingMeta(sortedHoldings);

    const profile: FundProfile = {
      ...matchedFund,
      latestReportPeriod:
        matchedFund.latestReportPeriod ??
        latestFiling?.reportPeriod ??
        defaultQuarter.reportPeriod,
      latestFilingDate:
        matchedFund.latestFilingDate ??
        latestFiling?.filingDate ??
        defaultQuarter.filingDate,
      holdings: sortedHoldings,
      topSectors: computeTopSectors(sortedHoldings),
      lagNotice: SEC_13F_LAG_NOTICE,
      provenance,
      asOf: latestFiling?.filingDate ?? new Date().toISOString(),
    };

    if (sortedHoldings.length > 0) {
      await cache.set(cacheKey, profile, CACHE_TTL_24H_SECONDS);
    }
    return profile;
  }

  async function getRecentInsiders(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    clusterOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]> {
    await ensureFundsMetadataSeeded();
    const symbol = filters?.symbol
      ? normalizeTickerSymbol(filters.symbol)
      : undefined;
    const limit = Math.min(250, Math.max(1, filters?.limit ?? 50));

    let trades = await storage.getInsiderTrades({
      symbol,
      notableOnly: filters?.notableOnly,
      limit: filters?.notableOnly || filters?.clusterOnly ? 250 : limit,
    });

    if (trades.length === 0 && symbol) {
      const live = await orchestrator
        .fetchTickerLive(symbol)
        .catch(() => ({ institutional: [], insiders: [], sec8k: [] }));
      if (live.insiders.length > 0) {
        await storage.upsertInsiderTrades(live.insiders);
        trades = await storage.getInsiderTrades({
          symbol,
          notableOnly: filters?.notableOnly,
          limit: 250,
        });
      }
    }

    const analyzed = analyzeSmartMoneyNotable({
      insiders: trades,
      symbol,
    });

    let result = analyzed.annotatedInsiders;
    if (filters?.clusterOnly) {
      result = result.filter((t) => Boolean(t.isClusterBuy));
    } else if (filters?.notableOnly) {
      result = result.filter((t) => Boolean(t.isNotable));
    }

    return result
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))
      .slice(0, limit);
  }

  async function getRecent8kEvents(filters?: {
    symbol?: string;
    severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM';
    limit?: number;
  }): Promise<Sec8kFilingEvent[]> {
    const symbol = filters?.symbol
      ? normalizeTickerSymbol(filters.symbol)
      : undefined;
    const limit = Math.min(250, Math.max(1, filters?.limit ?? 50));

    let events = await storage.getSec8kEvents({
      symbol,
      severity: filters?.severity,
      limit,
    });

    if (events.length === 0) {
      const fetchKey = `smartmoney:8k:fetched:${symbol ?? 'ALL'}`;
      const recentlyAttempted = await cache.get<boolean>(fetchKey);
      if (!recentlyAttempted) {
        await cache.set(fetchKey, true, CACHE_TTL_SHORT_SECONDS);
        const live = symbol
          ? (await orchestrator.fetchTickerLive(symbol)).sec8k
          : await orchestrator.fetchRecent8kLive();
        if (live.length > 0) {
          await storage.upsertSec8kEvents(live);
          events = await storage.getSec8kEvents({
            symbol,
            severity: filters?.severity,
            limit,
          });
        }
      }
    }

    return events;
  }

  async function getNotableAlerts(
    symbol?: string,
  ): Promise<NotableSmartMoneyAlert[]> {
    const cleanSymbol = symbol ? normalizeTickerSymbol(symbol) : undefined;
    await ensureFundsMetadataSeeded();

    if (cleanSymbol) {
      const [institutional, insiders, sec8k] = await Promise.all([
        storage.getInstitutionalHoldingsBySymbol(cleanSymbol),
        storage.getInsiderTrades({ symbol: cleanSymbol, limit: 150 }),
        storage.getSec8kEvents({ symbol: cleanSymbol, limit: 50 }),
      ]);
      return detectNotableAlerts({
        institutional: dedupeHoldingsByLatestFiling(institutional, 'fundId'),
        insiders,
        sec8k,
        symbol: cleanSymbol,
      });
    }

    const cached = await cache.get<NotableSmartMoneyAlert[]>(
      ALERTS_ALL_CACHE_KEY,
    );
    if (cached) {
      return cached;
    }

    const funds = await storage.getFunds();
    const fundIds = funds.map((f) => f.id);
    const [batchedHoldings, insiders, sec8k] = await Promise.all([
      storage.getInstitutionalHoldingsByFunds && fundIds.length > 0
        ? storage.getInstitutionalHoldingsByFunds(fundIds, 2500)
        : Promise.all(
            funds.map((f) => storage.getInstitutionalHoldingsByFund(f.id)),
          ).then((lists) => lists.flat()),
      storage.getInsiderTrades({ limit: 500 }),
      storage.getSec8kEvents({ limit: 100 }),
    ]);

    const institutional = dedupeHoldingsByLatestFiling(batchedHoldings);
    const alerts = detectNotableAlerts({
      institutional,
      insiders,
      sec8k,
    });

    await cache.set(ALERTS_ALL_CACHE_KEY, alerts, 180);
    return alerts;
  }

  return {
    getTickerSmartMoney,
    getFunds,
    getFundProfile,
    getRecentInsiders,
    getRecent8kEvents,
    getNotableAlerts,
    refreshSmartMoney,
  };
}
