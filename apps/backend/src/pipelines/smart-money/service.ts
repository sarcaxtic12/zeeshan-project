import {
  getFundProfileById,
  getTickerProfile,
  type CongressTrade,
  type FundProfile,
  type InsiderTrade,
  type InstitutionalHolding,
  type NewsArticle,
  type NotableSmartMoneyAlert,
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
  RealtimeHub,
  SmartMoneyService,
  StorageAdapter,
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
  config: AppConfig;
  orchestrator?: SmartMoneyOrchestrator;
}

export interface ExtendedSmartMoneyService extends SmartMoneyService {
  getNotableAlerts(symbol?: string): Promise<NotableSmartMoneyAlert[]>;
}

const CACHE_TTL_SECONDS = 300;
const FUNDS_CACHE_KEY = 'smartmoney:funds';
const ALERTS_ALL_CACHE_KEY = 'smartmoney:alerts:ALL';

function computeTopSectors(
  holdings: readonly InstitutionalHolding[],
): Array<{ sector: string; pct: number }> {
  const active = holdings.filter((h) => h.action !== 'EXITED' && h.valueUsd > 0);
  if (active.length === 0) {
    return [];
  }

  const sectorTotals = new Map<string, number>();
  let totalValue = 0;

  for (const holding of active) {
    const sector = getTickerProfile(holding.symbol)?.sector ?? 'Other';
    sectorTotals.set(sector, (sectorTotals.get(sector) ?? 0) + holding.valueUsd);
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

/**
 * Deduplicates institutional holdings by the specified key, keeping the entry
 * with the newest `reportPeriod`, then newest `filingDate` (tie-breaking on
 * higher `valueUsd`), and returns holdings sorted descending by `valueUsd`.
 */
export function dedupeHoldingsByLatestFiling(
  holdings: readonly InstitutionalHolding[],
  keyBy: HoldingDedupeKey = 'fundSymbol',
): InstitutionalHolding[] {
  const deduped = new Map<string, InstitutionalHolding>();

  for (const holding of holdings) {
    const symbolKey = holding.symbol.trim().toUpperCase();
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
  const { storage, cache, newsService, config } = deps;
  const orchestrator =
    deps.orchestrator ??
    createSecSmartMoneyOrchestrator({
      config,
    });

  let seedInFlight: Promise<void> | null = null;
  let refreshInFlight: Promise<void> | null = null;

  async function refreshSmartMoney(): Promise<void> {
    if (refreshInFlight) {
      return refreshInFlight;
    }

    refreshInFlight = (async () => {
      const snapshot = await orchestrator.loadSnapshot();
      await storage.upsertFunds(snapshot.funds);
      await storage.upsertInstitutionalHoldings(snapshot.institutional);
      await storage.upsertInsiderTrades(snapshot.insiders);
      await storage.upsertCongressTrades(snapshot.congress);

      await Promise.all([
        cache.del(FUNDS_CACHE_KEY),
        cache.del(ALERTS_ALL_CACHE_KEY),
        ...snapshot.funds.map((f) => cache.del(`smartmoney:fund:${f.id}`)),
      ]);

      await cache.publish('smartmoney:refreshed', {
        updatedAt: new Date().toISOString(),
        institutionalCount: snapshot.institutional.length,
        insidersCount: snapshot.insiders.length,
        congressCount: snapshot.congress.length,
      });
    })().finally(() => {
      refreshInFlight = null;
    });

    return refreshInFlight;
  }

  async function ensureSeeded(): Promise<void> {
    const existingFunds = await storage.getFunds();
    if (existingFunds.length > 0) {
      return;
    }
    if (!seedInFlight) {
      seedInFlight = refreshSmartMoney().finally(() => {
        seedInFlight = null;
      });
    }
    await seedInFlight;
  }

  async function getTickerSmartMoney(
    symbol: string,
  ): Promise<SmartMoneyTickerResponse> {
    const upperSymbol = symbol.trim().toUpperCase();
    await ensureSeeded();

    const [institutional, rawInsiders, rawCongress, investorNews] =
      await Promise.all([
        storage.getInstitutionalHoldingsBySymbol(upperSymbol),
        storage.getInsiderTrades({ symbol: upperSymbol, limit: 100 }),
        storage.getCongressTrades({ symbol: upperSymbol, limit: 100 }),
        newsService
          ? newsService
              .getInvestorNews(upperSymbol, 20)
              .catch(() => orchestrator.getInvestorNewsFallback(upperSymbol))
          : Promise.resolve(orchestrator.getInvestorNewsFallback(upperSymbol)),
      ]);

    const sortedInstitutional = dedupeHoldingsByLatestFiling(
      institutional,
      'fundId',
    );

    const analyzed = analyzeSmartMoneyNotable({
      institutional: sortedInstitutional,
      insiders: rawInsiders,
      congress: rawCongress,
      symbol: upperSymbol,
    });

    const sortedInsiders = analyzed.annotatedInsiders.sort((a, b) =>
      b.transactionDate.localeCompare(a.transactionDate),
    );
    const sortedCongress = analyzed.annotatedCongress.sort((a, b) =>
      b.disclosureDate.localeCompare(a.disclosureDate),
    );

    return {
      symbol: upperSymbol,
      lagNotice: SEC_13F_LAG_NOTICE,
      institutional: sortedInstitutional,
      insiders: sortedInsiders,
      congress: sortedCongress,
      notableAlerts: analyzed.alerts,
      investorNews: investorNews as NewsArticle[],
      updatedAt: new Date().toISOString(),
    };
  }

  async function getFunds(): Promise<FundProfile[]> {
    await ensureSeeded();

    const cached = await cache.get<FundProfile[]>(FUNDS_CACHE_KEY);
    if (cached && cached.length > 0) {
      return cached;
    }

    const funds = await storage.getFunds();
    const defaultQuarter = getLatest13FQuarter();

    const enriched = await Promise.all(
      funds.map(async (fund) => {
        const holdings = await storage.getInstitutionalHoldingsByFund(fund.id);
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
          topSectors:
            fund.topSectors ?? computeTopSectors(sortedHoldings),
          lagNotice: SEC_13F_LAG_NOTICE,
        };
      }),
    );

    await cache.set(FUNDS_CACHE_KEY, enriched, CACHE_TTL_SECONDS);
    return enriched;
  }

  async function getFundProfile(fundId: string): Promise<FundProfile | null> {
    const cleanId = fundId.trim().toLowerCase();
    if (!cleanId) {
      return null;
    }
    await ensureSeeded();

    const cacheKey = `smartmoney:fund:${cleanId}`;
    const cached = await cache.get<FundProfile>(cacheKey);
    if (cached) {
      return cached;
    }

    const funds = await storage.getFunds();
    const matchedFund =
      funds.find((f) => f.id.toLowerCase() === cleanId) ??
      (funds.length === 0 ? getFundProfileById(cleanId) : undefined);

    if (!matchedFund) {
      return null;
    }

    const holdings = await storage.getInstitutionalHoldingsByFund(
      matchedFund.id,
    );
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
    };

    await cache.set(cacheKey, profile, CACHE_TTL_SECONDS);
    return profile;
  }

  async function getRecentInsiders(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]> {
    await ensureSeeded();
    const symbol = filters?.symbol?.trim().toUpperCase() || undefined;
    const limit = Math.min(250, Math.max(1, filters?.limit ?? 50));

    const trades = await storage.getInsiderTrades({
      symbol,
      notableOnly: filters?.notableOnly,
      limit: filters?.notableOnly ? 250 : limit,
    });

    const analyzed = analyzeSmartMoneyNotable({
      insiders: trades,
      symbol,
    });

    const result = filters?.notableOnly
      ? analyzed.annotatedInsiders.filter((t) => t.isNotable)
      : analyzed.annotatedInsiders;

    return result
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate))
      .slice(0, limit);
  }

  async function getRecentCongress(filters?: {
    symbol?: string;
    chamber?: 'House' | 'Senate';
    politician?: string;
    limit?: number;
  }): Promise<CongressTrade[]> {
    await ensureSeeded();
    const symbol = filters?.symbol?.trim().toUpperCase() || undefined;
    const limit = Math.min(250, Math.max(1, filters?.limit ?? 50));

    const trades = await storage.getCongressTrades({
      symbol,
      chamber: filters?.chamber,
      politician: filters?.politician?.trim() || undefined,
      limit,
    });

    const analyzed = analyzeSmartMoneyNotable({
      congress: trades,
      symbol,
    });

    return analyzed.annotatedCongress
      .sort((a, b) => b.disclosureDate.localeCompare(a.disclosureDate))
      .slice(0, limit);
  }

  async function getNotableAlerts(
    symbol?: string,
  ): Promise<NotableSmartMoneyAlert[]> {
    const cleanSymbol = symbol?.trim().toUpperCase() || undefined;
    await ensureSeeded();

    if (cleanSymbol) {
      const [institutional, insiders, congress] = await Promise.all([
        storage.getInstitutionalHoldingsBySymbol(cleanSymbol),
        storage.getInsiderTrades({ symbol: cleanSymbol, limit: 150 }),
        storage.getCongressTrades({ symbol: cleanSymbol, limit: 150 }),
      ]);
      return detectNotableAlerts({
        institutional: dedupeHoldingsByLatestFiling(institutional, 'fundId'),
        insiders,
        congress,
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
    const [fundHoldingsLists, insiders, congress] = await Promise.all([
      Promise.all(
        funds.map((f) => storage.getInstitutionalHoldingsByFund(f.id)),
      ),
      storage.getInsiderTrades({ limit: 500 }),
      storage.getCongressTrades({ limit: 500 }),
    ]);

    const institutional = dedupeHoldingsByLatestFiling(fundHoldingsLists.flat());
    const alerts = detectNotableAlerts({
      institutional,
      insiders,
      congress,
    });

    await cache.set(ALERTS_ALL_CACHE_KEY, alerts, 180);
    return alerts;
  }

  return {
    getTickerSmartMoney,
    getFunds,
    getFundProfile,
    getRecentInsiders,
    getRecentCongress,
    getNotableAlerts,
    refreshSmartMoney,
  };
}
