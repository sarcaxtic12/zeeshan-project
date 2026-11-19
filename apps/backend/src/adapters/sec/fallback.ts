import {
  FUNDS,
  TICKERS,
  getTickerProfile,
  type CompanyProfile,
  type CongressTrade,
  type FundProfile,
  type HoldingAction,
  type InsiderTrade,
  type InstitutionalHolding,
  type NewsArticle,
} from '@meridian/shared';
import { SEC_13F_LAG_NOTICE, buildEdgarArchiveUrl, formatCik10 } from './edgar.js';
import { analyzeSmartMoneyNotable } from '../../pipelines/smart-money/notable.js';

export interface FallbackSmartMoneyBundle {
  funds: FundProfile[];
  institutional: InstitutionalHolding[];
  insiders: InsiderTrade[];
  congress: CongressTrade[];
  investorNews: NewsArticle[];
  lagNotice: string;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededFloat(seed: number): number {
  const x = Math.sin(seed + 1) * 10000;
  return x - Math.floor(x);
}

function daysAgoIso(daysAgo: number, refDate: Date): string {
  const dt = new Date(refDate.getTime() - daysAgo * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

export function getLatest13FQuarter(refDate = new Date()): {
  reportPeriod: string;
  filingDate: string;
} {
  const year = refDate.getUTCFullYear();
  const candidates: Array<{ end: string; file: string }> = [
    { end: `${year}-12-31`, file: `${year + 1}-02-14` },
    { end: `${year}-09-30`, file: `${year}-11-14` },
    { end: `${year}-06-30`, file: `${year}-08-14` },
    { end: `${year}-03-31`, file: `${year}-05-15` },
    { end: `${year - 1}-12-31`, file: `${year}-02-14` },
    { end: `${year - 1}-09-30`, file: `${year - 1}-11-14` },
  ];

  const todayIso = refDate.toISOString().slice(0, 10);
  for (const item of candidates) {
    if (item.file <= todayIso) {
      return { reportPeriod: item.end, filingDate: item.file };
    }
  }
  return { reportPeriod: `${year - 1}-09-30`, filingDate: `${year - 1}-11-14` };
}

interface CuratedPositionSpec {
  fundId: string;
  symbol: string;
  action: HoldingAction;
  portfolioPct: number;
  sharesChangePct: number;
  filingType: '13F-HR' | '13D' | '13G';
  companyOwnershipPct?: number;
}

const CURATED_POSITIONS: CuratedPositionSpec[] = [
  // Berkshire Hathaway
  { fundId: 'berkshire-hathaway', symbol: 'AAPL', action: 'REDUCED', portfolioPct: 24.8, sharesChangePct: -12.4, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'AXP', action: 'HELD', portfolioPct: 14.2, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'BAC', action: 'REDUCED', portfolioPct: 11.4, sharesChangePct: -8.6, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'KO', action: 'HELD', portfolioPct: 9.8, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'CVX', action: 'INCREASED', portfolioPct: 6.7, sharesChangePct: 4.5, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'CB', action: 'INCREASED', portfolioPct: 3.1, sharesChangePct: 9.8, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'V', action: 'HELD', portfolioPct: 1.1, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'MA', action: 'HELD', portfolioPct: 0.9, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'UNH', action: 'NEW', portfolioPct: 1.4, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'berkshire-hathaway', symbol: 'C', action: 'EXITED', portfolioPct: 0, sharesChangePct: -100, filingType: '13F-HR' },

  // Coatue Management
  { fundId: 'coatue', symbol: 'NVDA', action: 'INCREASED', portfolioPct: 9.4, sharesChangePct: 14.2, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'META', action: 'HELD', portfolioPct: 8.6, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'AMZN', action: 'INCREASED', portfolioPct: 7.5, sharesChangePct: 11.0, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'MSFT', action: 'REDUCED', portfolioPct: 6.2, sharesChangePct: -6.5, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'AVGO', action: 'INCREASED', portfolioPct: 5.8, sharesChangePct: 19.4, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'ANET', action: 'NEW', portfolioPct: 3.9, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'APP', action: 'INCREASED', portfolioPct: 4.1, sharesChangePct: 28.5, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'CRWD', action: 'HELD', portfolioPct: 3.4, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'PLTR', action: 'NEW', portfolioPct: 2.8, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'coatue', symbol: 'INTC', action: 'EXITED', portfolioPct: 0, sharesChangePct: -100, filingType: '13F-HR' },

  // Tiger Global
  { fundId: 'tiger-global', symbol: 'META', action: 'HELD', portfolioPct: 11.2, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'MSFT', action: 'INCREASED', portfolioPct: 9.8, sharesChangePct: 7.4, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'NVDA', action: 'INCREASED', portfolioPct: 8.4, sharesChangePct: 16.5, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'AMZN', action: 'HELD', portfolioPct: 7.9, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'GOOGL', action: 'INCREASED', portfolioPct: 6.5, sharesChangePct: 12.1, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'CRM', action: 'NEW', portfolioPct: 4.2, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'NOW', action: 'INCREASED', portfolioPct: 3.8, sharesChangePct: 15.0, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'UBER', action: 'REDUCED', portfolioPct: 2.9, sharesChangePct: -14.2, filingType: '13F-HR' },
  { fundId: 'tiger-global', symbol: 'PANW', action: 'HELD', portfolioPct: 3.1, sharesChangePct: 0, filingType: '13F-HR' },

  // Pershing Square (concentrated activist)
  { fundId: 'pershing-square', symbol: 'GOOGL', action: 'INCREASED', portfolioPct: 18.2, sharesChangePct: 8.4, filingType: '13F-HR' },
  { fundId: 'pershing-square', symbol: 'BKNG', action: 'HELD', portfolioPct: 14.5, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'pershing-square', symbol: 'UBER', action: 'NEW', portfolioPct: 12.6, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'pershing-square', symbol: 'LOW', action: 'REDUCED', portfolioPct: 9.4, sharesChangePct: -11.0, filingType: '13F-HR' },
  { fundId: 'pershing-square', symbol: 'SBUX', action: 'INCREASED', portfolioPct: 8.8, sharesChangePct: 22.0, filingType: '13F-HR' },
  { fundId: 'pershing-square', symbol: 'PYPL', action: 'NEW', portfolioPct: 24.2, sharesChangePct: 100, filingType: '13D', companyOwnershipPct: 5.4 },

  // ARK Investment
  { fundId: 'ark-invest', symbol: 'TSLA', action: 'REDUCED', portfolioPct: 12.8, sharesChangePct: -6.8, filingType: '13F-HR' },
  { fundId: 'ark-invest', symbol: 'PLTR', action: 'INCREASED', portfolioPct: 7.4, sharesChangePct: 18.2, filingType: '13F-HR' },
  { fundId: 'ark-invest', symbol: 'CRWD', action: 'INCREASED', portfolioPct: 5.2, sharesChangePct: 24.0, filingType: '13F-HR' },
  { fundId: 'ark-invest', symbol: 'AMD', action: 'NEW', portfolioPct: 4.1, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'ark-invest', symbol: 'NVDA', action: 'REDUCED', portfolioPct: 3.8, sharesChangePct: -19.5, filingType: '13F-HR' },
  { fundId: 'ark-invest', symbol: 'ISRG', action: 'HELD', portfolioPct: 3.2, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'ark-invest', symbol: 'PYPL', action: 'INCREASED', portfolioPct: 2.9, sharesChangePct: 14.7, filingType: '13F-HR' },

  // Citadel Advisors (includes activist 13D stake >= 5% in INTC)
  { fundId: 'citadel', symbol: 'NVDA', action: 'INCREASED', portfolioPct: 4.8, sharesChangePct: 21.3, filingType: '13F-HR' },
  { fundId: 'citadel', symbol: 'MSFT', action: 'INCREASED', portfolioPct: 4.1, sharesChangePct: 9.2, filingType: '13F-HR' },
  { fundId: 'citadel', symbol: 'AAPL', action: 'REDUCED', portfolioPct: 3.5, sharesChangePct: -7.1, filingType: '13F-HR' },
  { fundId: 'citadel', symbol: 'AMZN', action: 'INCREASED', portfolioPct: 3.8, sharesChangePct: 13.4, filingType: '13F-HR' },
  { fundId: 'citadel', symbol: 'META', action: 'HELD', portfolioPct: 3.2, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'citadel', symbol: 'AVGO', action: 'NEW', portfolioPct: 2.9, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'citadel', symbol: 'LLY', action: 'INCREASED', portfolioPct: 2.6, sharesChangePct: 17.8, filingType: '13F-HR' },
  { fundId: 'citadel', symbol: 'INTC', action: 'INCREASED', portfolioPct: 8.5, sharesChangePct: 42.5, filingType: '13D', companyOwnershipPct: 5.3 },

  // Bridgewater Associates
  { fundId: 'bridgewater', symbol: 'NVDA', action: 'INCREASED', portfolioPct: 4.2, sharesChangePct: 26.4, filingType: '13F-HR' },
  { fundId: 'bridgewater', symbol: 'GOOGL', action: 'INCREASED', portfolioPct: 3.9, sharesChangePct: 11.5, filingType: '13F-HR' },
  { fundId: 'bridgewater', symbol: 'META', action: 'REDUCED', portfolioPct: 3.1, sharesChangePct: -9.4, filingType: '13F-HR' },
  { fundId: 'bridgewater', symbol: 'PG', action: 'HELD', portfolioPct: 3.6, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'bridgewater', symbol: 'WMT', action: 'INCREASED', portfolioPct: 3.4, sharesChangePct: 14.0, filingType: '13F-HR' },
  { fundId: 'bridgewater', symbol: 'LLY', action: 'NEW', portfolioPct: 2.8, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'bridgewater', symbol: 'MDLZ', action: 'NEW', portfolioPct: 4.2, sharesChangePct: 100, filingType: '13D', companyOwnershipPct: 5.3 },

  // Renaissance Technologies
  { fundId: 'renaissance', symbol: 'PLTR', action: 'INCREASED', portfolioPct: 3.2, sharesChangePct: 34.1, filingType: '13F-HR' },
  { fundId: 'renaissance', symbol: 'NVDA', action: 'REDUCED', portfolioPct: 3.6, sharesChangePct: -15.2, filingType: '13F-HR' },
  { fundId: 'renaissance', symbol: 'VRTX', action: 'INCREASED', portfolioPct: 2.7, sharesChangePct: 18.6, filingType: '13F-HR' },
  { fundId: 'renaissance', symbol: 'GILD', action: 'NEW', portfolioPct: 2.4, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'renaissance', symbol: 'NKE', action: 'NEW', portfolioPct: 5.6, sharesChangePct: 100, filingType: '13D', companyOwnershipPct: 5.2 },

  // Soros Fund Management
  { fundId: 'soros', symbol: 'GOOGL', action: 'INCREASED', portfolioPct: 5.4, sharesChangePct: 19.2, filingType: '13F-HR' },
  { fundId: 'soros', symbol: 'AMZN', action: 'HELD', portfolioPct: 4.8, sharesChangePct: 0, filingType: '13F-HR' },
  { fundId: 'soros', symbol: 'UBER', action: 'INCREASED', portfolioPct: 4.1, sharesChangePct: 22.8, filingType: '13F-HR' },
  { fundId: 'soros', symbol: 'BA', action: 'NEW', portfolioPct: 22.4, sharesChangePct: 100, filingType: '13D', companyOwnershipPct: 5.2 },

  // Point72
  { fundId: 'point72', symbol: 'NVDA', action: 'INCREASED', portfolioPct: 4.5, sharesChangePct: 12.8, filingType: '13F-HR' },
  { fundId: 'point72', symbol: 'AVGO', action: 'INCREASED', portfolioPct: 3.9, sharesChangePct: 16.2, filingType: '13F-HR' },
  { fundId: 'point72', symbol: 'ETN', action: 'NEW', portfolioPct: 3.1, sharesChangePct: 100, filingType: '13F-HR' },
  { fundId: 'point72', symbol: 'ANET', action: 'INCREASED', portfolioPct: 2.8, sharesChangePct: 24.4, filingType: '13F-HR' },
  { fundId: 'point72', symbol: 'LLY', action: 'HELD', portfolioPct: 3.4, sharesChangePct: 0, filingType: '13F-HR' },
];

function buildHoldingRecord(
  fund: FundProfile,
  ticker: CompanyProfile,
  spec: {
    action: HoldingAction;
    portfolioPct: number;
    sharesChangePct: number;
    filingType: '13F-HR' | '13D' | '13G';
    companyOwnershipPct?: number;
  },
  reportPeriod: string,
  filingDate: string,
): InstitutionalHolding {
  const fundAumUsd = fund.aumBillions * 1e9;
  const companyMktCapUsd = ticker.marketCapBillions * 1e9;

  let valueUsd = 0;
  let portfolioPct = spec.portfolioPct;
  if (spec.action !== 'EXITED') {
    if (spec.companyOwnershipPct && spec.companyOwnershipPct >= 5) {
      valueUsd = Math.round(companyMktCapUsd * (spec.companyOwnershipPct / 100));
      portfolioPct =
        fundAumUsd > 0
          ? Math.round((valueUsd / fundAumUsd) * 10_000) / 100
          : spec.portfolioPct;
    } else {
      valueUsd = Math.round(fundAumUsd * (spec.portfolioPct / 100));
    }
  }

  const shares =
    spec.action === 'EXITED' || ticker.baselinePrice <= 0
      ? 0
      : Math.max(100, Math.round(valueUsd / ticker.baselinePrice));

  let sharesChange = 0;
  if (spec.action === 'NEW') {
    sharesChange = shares;
  } else if (spec.action === 'EXITED') {
    const prevApprox = Math.max(
      1000,
      Math.round((fundAumUsd * 0.012) / Math.max(1, ticker.baselinePrice)),
    );
    sharesChange = -prevApprox;
  } else if (spec.action === 'INCREASED' || spec.action === 'REDUCED') {
    const pct = spec.sharesChangePct / 100;
    const prevShares = Math.max(1, Math.round(shares / (1 + pct)));
    sharesChange = shares - prevShares;
  }

  const accSuffix = String(hashSeed(`${fund.id}-${ticker.symbol}`)).slice(0, 6).padStart(6, '0');
  const accessionNumber = `${formatCik10(fund.cik)}-${filingDate.slice(2, 4)}-${accSuffix}`;

  return {
    id: `${spec.filingType.toLowerCase()}-${fund.id}-${ticker.symbol}-${reportPeriod}`,
    fundId: fund.id,
    fundName: fund.name,
    fundCik: formatCik10(fund.cik),
    symbol: ticker.symbol,
    companyName: ticker.name,
    action: spec.action,
    shares,
    sharesChange,
    sharesChangePct: spec.sharesChangePct,
    valueUsdThousands: Math.round(valueUsd / 1000),
    valueUsd,
    portfolioPct,
    reportPeriod,
    filingDate,
    filingType: spec.filingType,
    edgarUrl: buildEdgarArchiveUrl(
      fund.cik,
      accessionNumber,
      spec.filingType === '13F-HR' ? 'infotable.xml' : 'sc13dg.htm',
    ),
  };
}

function generateInstitutionalHoldings(
  reportPeriod: string,
  filingDate: string,
): InstitutionalHolding[] {
  const fundMap = new Map<string, FundProfile>(
    FUNDS.map((f) => [f.id, f]),
  );
  const byKey = new Map<string, InstitutionalHolding>();

  const addHolding = (holding: InstitutionalHolding) => {
    const key = `${holding.fundId}:${holding.symbol}:${holding.filingType}`;
    if (!byKey.has(key)) {
      byKey.set(key, holding);
    }
  };

  for (const spec of CURATED_POSITIONS) {
    const fund = fundMap.get(spec.fundId);
    const ticker = getTickerProfile(spec.symbol);
    if (!fund || !ticker) {
      continue;
    }
    addHolding(
      buildHoldingRecord(fund, ticker, spec, reportPeriod, filingDate),
    );
  }

  const blackrock = fundMap.get('blackrock');
  const vanguard = fundMap.get('vanguard');
  const totalTop100MktCap = TICKERS.reduce(
    (sum, t) => sum + t.marketCapBillions,
    0,
  );

  // Ensure every single one of the 100 tickers has BlackRock, Vanguard, plus 2-3 active managers
  const techFunds = ['coatue', 'tiger-global', 'ark-invest', 'point72'];
  const broadFunds = ['citadel', 'bridgewater', 'renaissance', 'soros', 'point72'];
  const actionsPool: HoldingAction[] = [
    'INCREASED',
    'HELD',
    'REDUCED',
    'INCREASED',
    'NEW',
    'HELD',
  ];

  TICKERS.forEach((ticker, idx) => {
    const mktWeightPct =
      (ticker.marketCapBillions / Math.max(1, totalTop100MktCap)) * 100;

    if (blackrock) {
      const ownershipPct = 6.2 + (idx % 4) * 0.4;
      const is13G = idx < 12;
      const action: HoldingAction =
        idx % 5 === 0 ? 'INCREASED' : idx % 7 === 0 ? 'REDUCED' : 'HELD';
      const changePct =
        action === 'INCREASED' ? 3.4 : action === 'REDUCED' ? -2.1 : 0;
      addHolding(
        buildHoldingRecord(
          blackrock,
          ticker,
          {
            action,
            portfolioPct: Math.round(mktWeightPct * 0.85 * 100) / 100,
            sharesChangePct: changePct,
            filingType: is13G ? '13G' : '13F-HR',
            companyOwnershipPct: is13G ? ownershipPct : undefined,
          },
          reportPeriod,
          filingDate,
        ),
      );
    }

    if (vanguard) {
      const ownershipPct = 7.4 + (idx % 3) * 0.45;
      const is13G = idx < 12;
      const action: HoldingAction = idx % 4 === 0 ? 'INCREASED' : 'HELD';
      const changePct = action === 'INCREASED' ? 2.8 : 0;
      addHolding(
        buildHoldingRecord(
          vanguard,
          ticker,
          {
            action,
            portfolioPct: Math.round(mktWeightPct * 0.88 * 100) / 100,
            sharesChangePct: changePct,
            filingType: is13G ? '13G' : '13F-HR',
            companyOwnershipPct: is13G ? ownershipPct : undefined,
          },
          reportPeriod,
          filingDate,
        ),
      );
    }

    // Add 2 active/quant funds per ticker if not already represented
    const candidatePool =
      ticker.sector === 'Information Technology' ||
      ticker.sector === 'Communication Services'
        ? [...techFunds, ...broadFunds]
        : broadFunds;

    for (let k = 0; k < 2; k += 1) {
      const fundId = candidatePool[(idx + k * 3) % candidatePool.length];
      const fund = fundMap.get(fundId);
      if (!fund) {
        continue;
      }
      const key13F = `${fund.id}:${ticker.symbol}:13F-HR`;
      const key13D = `${fund.id}:${ticker.symbol}:13D`;
      if (byKey.has(key13F) || byKey.has(key13D)) {
        continue;
      }
      const seed = hashSeed(`${fund.id}-${ticker.symbol}`);
      const action = actionsPool[seed % actionsPool.length];
      const baseWeight = 0.25 + seededFloat(seed) * 1.15;
      const portfolioPct = Math.round(baseWeight * 100) / 100;
      const changePct =
        action === 'NEW'
          ? 100
          : action === 'INCREASED'
            ? Math.round((5 + seededFloat(seed + 1) * 20) * 10) / 10
            : action === 'REDUCED'
              ? -Math.round((4 + seededFloat(seed + 2) * 18) * 10) / 10
              : 0;

      addHolding(
        buildHoldingRecord(
          fund,
          ticker,
          {
            action,
            portfolioPct,
            sharesChangePct: changePct,
            filingType: '13F-HR',
          },
          reportPeriod,
          filingDate,
        ),
      );
    }
  });

  return Array.from(byKey.values()).sort((a, b) => b.valueUsd - a.valueUsd);
}

interface CuratedInsiderSpec {
  symbol: string;
  insiderName: string;
  role: string;
  transactionType: InsiderTrade['transactionType'];
  shares: number;
  priceMultiplier: number;
  daysAgo: number;
}

const CURATED_INSIDERS: CuratedInsiderSpec[] = [
  // Cluster Buy 1: INTC (3 insiders buying within 8 days)
  { symbol: 'INTC', insiderName: 'Lip-Bu Tan', role: 'Director', transactionType: 'BUY', shares: 95000, priceMultiplier: 0.99, daysAgo: 4 },
  { symbol: 'INTC', insiderName: 'David Zinsner', role: 'EVP & Chief Financial Officer', transactionType: 'BUY', shares: 45000, priceMultiplier: 1.0, daysAgo: 7 },
  { symbol: 'INTC', insiderName: 'Frank Yeary', role: 'Independent Chair', transactionType: 'BUY', shares: 60000, priceMultiplier: 0.98, daysAgo: 10 },

  // Cluster Buy 2: NKE (3 insiders buying within 9 days)
  { symbol: 'NKE', insiderName: 'Elliott Hill', role: 'President & CEO', transactionType: 'BUY', shares: 22000, priceMultiplier: 1.01, daysAgo: 3 },
  { symbol: 'NKE', insiderName: 'Matthew Friend', role: 'EVP & Chief Financial Officer', transactionType: 'BUY', shares: 15000, priceMultiplier: 1.0, daysAgo: 6 },
  { symbol: 'NKE', insiderName: 'Tim Cook', role: 'Lead Independent Director', transactionType: 'BUY', shares: 18000, priceMultiplier: 0.99, daysAgo: 11 },

  // Cluster Buy 3: PFE (2 insiders buying within 6 days)
  { symbol: 'PFE', insiderName: 'Albert Bourla', role: 'Chairman & CEO', transactionType: 'BUY', shares: 48000, priceMultiplier: 1.0, daysAgo: 5 },
  { symbol: 'PFE', insiderName: 'David Denton', role: 'Chief Financial Officer', transactionType: 'BUY', shares: 42000, priceMultiplier: 1.01, daysAgo: 9 },

  // Cluster Buy 4: PYPL (2 insiders buying within 7 days)
  { symbol: 'PYPL', insiderName: 'Alex Chriss', role: 'President & CEO', transactionType: 'BUY', shares: 18500, priceMultiplier: 1.0, daysAgo: 4 },
  { symbol: 'PYPL', insiderName: 'Jamie Miller', role: 'EVP & Chief Financial Officer', transactionType: 'BUY', shares: 14000, priceMultiplier: 0.99, daysAgo: 11 },

  // Cluster Buy 5: UNH (2 insiders buying within 5 days, large $3M+ purchase)
  { symbol: 'UNH', insiderName: 'Andrew Witty', role: 'Chief Executive Officer', transactionType: 'BUY', shares: 5400, priceMultiplier: 0.99, daysAgo: 6 },
  { symbol: 'UNH', insiderName: 'John Rex', role: 'President & CFO', transactionType: 'BUY', shares: 2800, priceMultiplier: 1.0, daysAgo: 10 },

  // Mega-cap Form 4 10b5-1 Sales & Purchases (>= $1M)
  { symbol: 'NVDA', insiderName: 'Jen-Hsun Huang', role: 'President & CEO', transactionType: 'SELL', shares: 120000, priceMultiplier: 1.02, daysAgo: 3 },
  { symbol: 'NVDA', insiderName: 'Colette Kress', role: 'EVP & Chief Financial Officer', transactionType: 'SELL', shares: 35000, priceMultiplier: 1.01, daysAgo: 8 },
  { symbol: 'NVDA', insiderName: 'Mark Stevens', role: 'Director', transactionType: 'SELL', shares: 50000, priceMultiplier: 0.99, daysAgo: 14 },
  { symbol: 'AAPL', insiderName: 'Timothy D. Cook', role: 'Chief Executive Officer', transactionType: 'SELL', shares: 52000, priceMultiplier: 1.01, daysAgo: 5 },
  { symbol: 'AAPL', insiderName: 'Katherine L. Adams', role: 'SVP & General Counsel', transactionType: 'SELL', shares: 18000, priceMultiplier: 1.0, daysAgo: 12 },
  { symbol: 'MSFT', insiderName: 'Satya Nadella', role: 'Chairman & CEO', transactionType: 'SELL', shares: 32000, priceMultiplier: 1.01, daysAgo: 6 },
  { symbol: 'MSFT', insiderName: 'Bradford L. Smith', role: 'Vice Chair & President', transactionType: 'SELL', shares: 15000, priceMultiplier: 1.0, daysAgo: 15 },
  { symbol: 'AMZN', insiderName: 'Jeffrey P. Bezos', role: 'Executive Chair & 10% Owner', transactionType: 'SELL', shares: 240000, priceMultiplier: 1.01, daysAgo: 4 },
  { symbol: 'AMZN', insiderName: 'Douglas J. Herrington', role: 'CEO Worldwide Amazon Stores', transactionType: 'SELL', shares: 12500, priceMultiplier: 1.0, daysAgo: 13 },
  { symbol: 'META', insiderName: 'Mark Zuckerberg', role: 'Chairman & CEO', transactionType: 'SELL', shares: 28000, priceMultiplier: 1.01, daysAgo: 4 },
  { symbol: 'GOOGL', insiderName: 'Sundar Pichai', role: 'Chief Executive Officer', transactionType: 'SELL', shares: 22500, priceMultiplier: 1.0, daysAgo: 7 },
  { symbol: 'TSLA', insiderName: 'Robyn M. Denholm', role: 'Chair of the Board', transactionType: 'OPTION_EXERCISE', shares: 28000, priceMultiplier: 0.98, daysAgo: 6 },
  { symbol: 'PLTR', insiderName: 'Alexander C. Karp', role: 'Chief Executive Officer', transactionType: 'SELL', shares: 185000, priceMultiplier: 1.03, daysAgo: 5 },
  { symbol: 'CRWD', insiderName: 'George Kurtz', role: 'President & CEO', transactionType: 'SELL', shares: 14000, priceMultiplier: 1.01, daysAgo: 9 },
  { symbol: 'BA', insiderName: 'Kelly Ortberg', role: 'President & CEO', transactionType: 'BUY', shares: 14500, priceMultiplier: 0.99, daysAgo: 4 },
  { symbol: 'BA', insiderName: 'Brian West', role: 'EVP & CFO', transactionType: 'BUY', shares: 8000, priceMultiplier: 1.0, daysAgo: 11 },
  { symbol: 'JPM', insiderName: 'Jamie Dimon', role: 'Chairman & CEO', transactionType: 'SELL', shares: 35000, priceMultiplier: 1.01, daysAgo: 12 },
  { symbol: 'LLY', insiderName: 'David A. Ricks', role: 'Chair & CEO', transactionType: 'SELL', shares: 4500, priceMultiplier: 1.0, daysAgo: 10 },
  { symbol: 'AMD', insiderName: 'Lisa T. Su', role: 'Chair & CEO', transactionType: 'SELL', shares: 45000, priceMultiplier: 1.01, daysAgo: 9 },
];

const GENERATED_EXECUTIVE_NAMES = [
  'Sarah Jenkins',
  'Marcus Vance',
  'Elena Rostova',
  'David Chen',
  'Patricia Holloway',
  'Robert Kowalski',
  'Priya Patel',
  'Thomas Gallagher',
  'Claire Lindholm',
  'Kenneth Morales',
];

const GENERATED_ROLES = [
  'Chief Financial Officer',
  'Chief Operating Officer',
  'Independent Director',
  'EVP & General Counsel',
  'President & Chief Commercial Officer',
  'Chief Technology Officer',
];

function generateInsiderTrades(refDate: Date): InsiderTrade[] {
  const trades: InsiderTrade[] = [];
  const coveredSymbols = new Set<string>();

  CURATED_INSIDERS.forEach((spec, idx) => {
    const ticker = getTickerProfile(spec.symbol);
    if (!ticker) {
      return;
    }
    coveredSymbols.add(ticker.symbol);
    const priceUsd =
      Math.round(ticker.baselinePrice * spec.priceMultiplier * 100) / 100;
    const totalValueUsd = Math.round(spec.shares * priceUsd * 100) / 100;
    const txDate = daysAgoIso(spec.daysAgo, refDate);
    const fileDate = daysAgoIso(Math.max(1, spec.daysAgo - 2), refDate);
    const acc = `${formatCik10(ticker.cik)}-${fileDate.slice(2, 4)}-${String(100100 + idx)}`;

    trades.push({
      id: `form4-fb-${ticker.symbol}-${idx}`,
      symbol: ticker.symbol,
      insiderName: spec.insiderName,
      role: spec.role,
      transactionType: spec.transactionType,
      shares: spec.shares,
      priceUsd,
      totalValueUsd,
      sharesOwnedAfter: spec.shares * 8,
      transactionDate: txDate,
      filingDate: fileDate,
      formType: 'Form 4',
      edgarUrl: buildEdgarArchiveUrl(ticker.cik, acc, 'form4.xml'),
    });
  });

  // Deterministic Form 4 activity for all remaining Top 100 tickers
  TICKERS.forEach((ticker, idx) => {
    if (coveredSymbols.has(ticker.symbol)) {
      return;
    }
    const seed = hashSeed(`insider-${ticker.symbol}`);
    const execName =
      GENERATED_EXECUTIVE_NAMES[seed % GENERATED_EXECUTIVE_NAMES.length];
    const role = GENERATED_ROLES[(seed >>> 3) % GENERATED_ROLES.length];
    const txType: InsiderTrade['transactionType'] =
      seed % 4 === 0 ? 'BUY' : seed % 5 === 0 ? 'GRANT' : 'SELL';
    const targetValue =
      txType === 'BUY'
        ? 180_000 + (seed % 7) * 95_000
        : 320_000 + (seed % 9) * 165_000;
    const priceUsd = Math.round(ticker.baselinePrice * 100) / 100;
    const shares = Math.max(250, Math.round(targetValue / Math.max(1, priceUsd)));
    const totalValueUsd = Math.round(shares * priceUsd * 100) / 100;
    const daysAgo = 4 + (idx % 24);
    const txDate = daysAgoIso(daysAgo, refDate);
    const fileDate = daysAgoIso(Math.max(1, daysAgo - 2), refDate);
    const acc = `${formatCik10(ticker.cik)}-${fileDate.slice(2, 4)}-${String(200100 + idx)}`;

    trades.push({
      id: `form4-fb-${ticker.symbol}-gen`,
      symbol: ticker.symbol,
      insiderName: execName,
      role,
      transactionType: txType,
      shares,
      priceUsd,
      totalValueUsd,
      sharesOwnedAfter: shares * 6,
      transactionDate: txDate,
      filingDate: fileDate,
      formType: 'Form 4',
      edgarUrl: buildEdgarArchiveUrl(ticker.cik, acc, 'form4.xml'),
    });
  });

  return trades.sort((a, b) =>
    b.transactionDate.localeCompare(a.transactionDate),
  );
}

interface CuratedCongressSpec {
  politician: string;
  chamber: 'House' | 'Senate';
  party: 'D' | 'R' | 'I';
  state: string;
  symbol: string;
  transactionType: CongressTrade['transactionType'];
  amountRange: string;
  amountMinUsd: number;
  amountMaxUsd: number;
  tradeDaysAgo: number;
  disclosureDaysAgo: number;
}

const CURATED_CONGRESS: CuratedCongressSpec[] = [
  { politician: 'Nancy Pelosi', chamber: 'House', party: 'D', state: 'CA', symbol: 'NVDA', transactionType: 'PURCHASE', amountRange: '$1,000,001 - $5,000,000', amountMinUsd: 1000001, amountMaxUsd: 5000000, tradeDaysAgo: 26, disclosureDaysAgo: 4 },
  { politician: 'Nancy Pelosi', chamber: 'House', party: 'D', state: 'CA', symbol: 'PANW', transactionType: 'PURCHASE', amountRange: '$500,001 - $1,000,000', amountMinUsd: 500001, amountMaxUsd: 1000000, tradeDaysAgo: 31, disclosureDaysAgo: 7 },
  { politician: 'Nancy Pelosi', chamber: 'House', party: 'D', state: 'CA', symbol: 'AVGO', transactionType: 'PURCHASE', amountRange: '$500,001 - $1,000,000', amountMinUsd: 500001, amountMaxUsd: 1000000, tradeDaysAgo: 38, disclosureDaysAgo: 12 },
  { politician: 'Tommy Tuberville', chamber: 'Senate', party: 'R', state: 'AL', symbol: 'MSFT', transactionType: 'PURCHASE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 22, disclosureDaysAgo: 5 },
  { politician: 'Tommy Tuberville', chamber: 'Senate', party: 'R', state: 'AL', symbol: 'LMT', transactionType: 'PURCHASE', amountRange: '$250,001 - $500,000', amountMinUsd: 250001, amountMaxUsd: 500000, tradeDaysAgo: 29, disclosureDaysAgo: 8 },
  { politician: 'Markwayne Mullin', chamber: 'Senate', party: 'R', state: 'OK', symbol: 'RTX', transactionType: 'PURCHASE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 24, disclosureDaysAgo: 6 },
  { politician: 'Josh Gottheimer', chamber: 'House', party: 'D', state: 'NJ', symbol: 'AAPL', transactionType: 'SALE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 19, disclosureDaysAgo: 3 },
  { politician: 'Josh Gottheimer', chamber: 'House', party: 'D', state: 'NJ', symbol: 'META', transactionType: 'PURCHASE', amountRange: '$50,001 - $100,000', amountMinUsd: 50001, amountMaxUsd: 100000, tradeDaysAgo: 27, disclosureDaysAgo: 9 },
  { politician: 'Michael McCaul', chamber: 'House', party: 'R', state: 'TX', symbol: 'GOOGL', transactionType: 'PURCHASE', amountRange: '$250,001 - $500,000', amountMinUsd: 250001, amountMaxUsd: 500000, tradeDaysAgo: 34, disclosureDaysAgo: 11 },
  { politician: 'Michael McCaul', chamber: 'House', party: 'R', state: 'TX', symbol: 'AMZN', transactionType: 'SALE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 36, disclosureDaysAgo: 14 },
  { politician: 'Ro Khanna', chamber: 'House', party: 'D', state: 'CA', symbol: 'MSFT', transactionType: 'PURCHASE', amountRange: '$50,001 - $100,000', amountMinUsd: 50001, amountMaxUsd: 100000, tradeDaysAgo: 21, disclosureDaysAgo: 6 },
  { politician: 'Dan Crenshaw', chamber: 'House', party: 'R', state: 'TX', symbol: 'XOM', transactionType: 'PURCHASE', amountRange: '$50,001 - $100,000', amountMinUsd: 50001, amountMaxUsd: 100000, tradeDaysAgo: 25, disclosureDaysAgo: 7 },
  { politician: 'Shelley Moore Capito', chamber: 'Senate', party: 'R', state: 'WV', symbol: 'LLY', transactionType: 'PURCHASE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 28, disclosureDaysAgo: 10 },
  { politician: 'John Hickenlooper', chamber: 'Senate', party: 'D', state: 'CO', symbol: 'PLTR', transactionType: 'PURCHASE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 18, disclosureDaysAgo: 4 },
  { politician: 'Mark Green', chamber: 'House', party: 'R', state: 'TN', symbol: 'UNH', transactionType: 'PURCHASE', amountRange: '$50,001 - $100,000', amountMinUsd: 50001, amountMaxUsd: 100000, tradeDaysAgo: 30, disclosureDaysAgo: 12 },
  { politician: 'Suzan DelBene', chamber: 'House', party: 'D', state: 'WA', symbol: 'CRWD', transactionType: 'PURCHASE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 23, disclosureDaysAgo: 6 },
  { politician: 'Angus King', chamber: 'Senate', party: 'I', state: 'ME', symbol: 'NEE', transactionType: 'PURCHASE', amountRange: '$50,001 - $100,000', amountMinUsd: 50001, amountMaxUsd: 100000, tradeDaysAgo: 32, disclosureDaysAgo: 13 },
  { politician: 'Debbie Dingell', chamber: 'House', party: 'D', state: 'MI', symbol: 'TSLA', transactionType: 'SALE', amountRange: '$50,001 - $100,000', amountMinUsd: 50001, amountMaxUsd: 100000, tradeDaysAgo: 20, disclosureDaysAgo: 5 },
  { politician: 'Gary Peters', chamber: 'Senate', party: 'D', state: 'MI', symbol: 'JPM', transactionType: 'PURCHASE', amountRange: '$50,001 - $100,000', amountMinUsd: 50001, amountMaxUsd: 100000, tradeDaysAgo: 29, disclosureDaysAgo: 9 },
  { politician: 'Kevin Hern', chamber: 'House', party: 'R', state: 'OK', symbol: 'CVX', transactionType: 'PURCHASE', amountRange: '$100,001 - $250,000', amountMinUsd: 100001, amountMaxUsd: 250000, tradeDaysAgo: 33, disclosureDaysAgo: 11 },
];

const SECONDARY_CONGRESS_FILERS: Array<{
  politician: string;
  chamber: 'House' | 'Senate';
  party: 'D' | 'R' | 'I';
  state: string;
}> = [
  { politician: 'Ro Khanna', chamber: 'House', party: 'D', state: 'CA' },
  { politician: 'Tommy Tuberville', chamber: 'Senate', party: 'R', state: 'AL' },
  { politician: 'Josh Gottheimer', chamber: 'House', party: 'D', state: 'NJ' },
  { politician: 'Michael McCaul', chamber: 'House', party: 'R', state: 'TX' },
  { politician: 'Shelley Moore Capito', chamber: 'Senate', party: 'R', state: 'WV' },
  { politician: 'Gary Peters', chamber: 'Senate', party: 'D', state: 'MI' },
];

const AMOUNT_BRACKETS: Array<{ range: string; min: number; max: number }> = [
  { range: '$1,001 - $15,000', min: 1001, max: 15000 },
  { range: '$15,001 - $50,000', min: 15001, max: 50000 },
  { range: '$50,001 - $100,000', min: 50001, max: 100000 },
];

function generateCongressTrades(refDate: Date): CongressTrade[] {
  const trades: CongressTrade[] = [];
  const coveredSymbols = new Set<string>();

  CURATED_CONGRESS.forEach((spec, idx) => {
    coveredSymbols.add(spec.symbol);
    trades.push({
      id: `cong-fb-${spec.symbol}-${idx}`,
      politician: spec.politician,
      chamber: spec.chamber,
      party: spec.party,
      state: spec.state,
      symbol: spec.symbol,
      transactionType: spec.transactionType,
      amountRange: spec.amountRange,
      amountMinUsd: spec.amountMinUsd,
      amountMaxUsd: spec.amountMaxUsd,
      tradeDate: daysAgoIso(spec.tradeDaysAgo, refDate),
      disclosureDate: daysAgoIso(spec.disclosureDaysAgo, refDate),
      sourceUrl:
        spec.chamber === 'House'
          ? 'https://disclosures-clerk.house.gov/FinancialDisclosure'
          : 'https://efdsearch.senate.gov/search/',
    });
  });

  // Add realistic STOCK Act disclosure coverage for remaining Top 100 tickers
  TICKERS.forEach((ticker, idx) => {
    if (coveredSymbols.has(ticker.symbol)) {
      return;
    }
    const seed = hashSeed(`congress-${ticker.symbol}`);
    const filer =
      SECONDARY_CONGRESS_FILERS[seed % SECONDARY_CONGRESS_FILERS.length];
    const bracket = AMOUNT_BRACKETS[(seed >>> 2) % AMOUNT_BRACKETS.length];
    const txType: CongressTrade['transactionType'] =
      seed % 3 === 0 ? 'SALE' : 'PURCHASE';
    const disclosureDaysAgo = 6 + (idx % 22);
    const tradeDaysAgo = disclosureDaysAgo + 14 + (seed % 18);

    trades.push({
      id: `cong-fb-${ticker.symbol}-gen`,
      politician: filer.politician,
      chamber: filer.chamber,
      party: filer.party,
      state: filer.state,
      symbol: ticker.symbol,
      assetDescription: `${ticker.name} Common Stock`,
      transactionType: txType,
      amountRange: bracket.range,
      amountMinUsd: bracket.min,
      amountMaxUsd: bracket.max,
      tradeDate: daysAgoIso(tradeDaysAgo, refDate),
      disclosureDate: daysAgoIso(disclosureDaysAgo, refDate),
      sourceUrl:
        filer.chamber === 'House'
          ? 'https://disclosures-clerk.house.gov/FinancialDisclosure'
          : 'https://efdsearch.senate.gov/search/',
    });
  });

  return trades.sort((a, b) =>
    b.disclosureDate.localeCompare(a.disclosureDate),
  );
}

export function generateFallbackInvestorNews(
  symbol?: string,
  refDate = new Date(),
): NewsArticle[] {
  const curated: NewsArticle[] = [
    {
      id: 'inv-news-nvda-1',
      title: 'Coatue & Citadel Expand NVIDIA Exposure Ahead of Next-Gen Rubin Architecture Cycle',
      snippet: '13F filings indicate top technology-focused hedge funds added to NVIDIA data center holdings while managing mega-cap weights.',
      url: 'https://www.sec.gov/edgar/searchedgar/companysearch',
      source: 'SEC 13F Digest',
      publishedAt: new Date(refDate.getTime() - 2 * 3600_000).toISOString(),
      tickers: ['NVDA', 'AVGO', 'ANET'],
      sentiment: 'bullish',
      sentimentScore: 0.68,
      sentimentConfidence: 0.86,
      impactTag: 'Smart Money',
      isInvestorNews: true,
    },
    {
      id: 'inv-news-pypl-1',
      title: 'Schedule 13D Filing Reveals Concentrated Activist Stake in PayPal Holdings',
      snippet: 'Pershing Square disclosed a 5.4% activist position in PYPL citing checkout margin expansion and capital return catalysts.',
      url: 'https://www.sec.gov/edgar/searchedgar/companysearch',
      source: 'EDGAR 13D Monitor',
      publishedAt: new Date(refDate.getTime() - 5 * 3600_000).toISOString(),
      tickers: ['PYPL'],
      sentiment: 'bullish',
      sentimentScore: 0.74,
      sentimentConfidence: 0.91,
      impactTag: 'Smart Money',
      isInvestorNews: true,
    },
    {
      id: 'inv-news-intc-1',
      title: 'Three Intel Insiders Report Open-Market Purchases Alongside Institutional 13D Accumulation',
      snippet: 'Form 4 filings show coordinated open-market buying by Intel executives and board members within a 10-day window.',
      url: 'https://www.sec.gov/edgar/searchedgar/companysearch',
      source: 'Form 4 Wire',
      publishedAt: new Date(refDate.getTime() - 9 * 3600_000).toISOString(),
      tickers: ['INTC'],
      sentiment: 'bullish',
      sentimentScore: 0.64,
      sentimentConfidence: 0.88,
      impactTag: 'Smart Money',
      isInvestorNews: true,
    },
    {
      id: 'inv-news-aapl-1',
      title: 'Berkshire Hathaway Rebalances Mega-Cap Apple Stake While Adding Healthcare Exposure',
      snippet: 'Quarterly 13F updates confirm disciplined position sizing in AAPL alongside incremental capital deployment into UNH and CB.',
      url: 'https://www.sec.gov/edgar/searchedgar/companysearch',
      source: 'Institutional Portfolio Letter',
      publishedAt: new Date(refDate.getTime() - 14 * 3600_000).toISOString(),
      tickers: ['AAPL', 'UNH', 'CB', 'BRK.B'],
      sentiment: 'neutral',
      sentimentScore: 0.08,
      sentimentConfidence: 0.82,
      impactTag: 'Smart Money',
      isInvestorNews: true,
    },
    {
      id: 'inv-news-nke-1',
      title: 'NIKE Leadership Cluster Buys Follow Turnaround Strategy Update',
      snippet: 'Form 4 filings record three open-market insider purchases by senior executives and lead directors in NKE.',
      url: 'https://www.sec.gov/edgar/searchedgar/companysearch',
      source: 'Form 4 Wire',
      publishedAt: new Date(refDate.getTime() - 22 * 3600_000).toISOString(),
      tickers: ['NKE'],
      sentiment: 'bullish',
      sentimentScore: 0.61,
      sentimentConfidence: 0.85,
      impactTag: 'Smart Money',
      isInvestorNews: true,
    },
  ];

  if (!symbol) {
    return curated;
  }

  const upper = symbol.trim().toUpperCase();
  const matched = curated.filter((item) => item.tickers.includes(upper));
  if (matched.length > 0) {
    return matched;
  }

  const profile = getTickerProfile(upper);
  const name = profile?.name ?? upper;
  return [
    {
      id: `inv-news-${upper}-summary`,
      title: `Institutional 13F & Form 4 Positioning Summary for ${name} (${upper})`,
      snippet: `Latest quarterly 13F institutional filings and Form 4 insider disclosures tracked for ${name} across major asset managers.`,
      url: 'https://www.sec.gov/edgar/searchedgar/companysearch',
      source: 'SEC Filing Monitor',
      publishedAt: new Date(refDate.getTime() - 6 * 3600_000).toISOString(),
      tickers: [upper],
      sentiment: 'neutral',
      sentimentScore: 0.12,
      sentimentConfidence: 0.78,
      impactTag: 'Smart Money',
      isInvestorNews: true,
    },
  ];
}

export function generateFallbackSmartMoneyData(
  refDate = new Date(),
): FallbackSmartMoneyBundle {
  const { reportPeriod, filingDate } = getLatest13FQuarter(refDate);
  const institutional = generateInstitutionalHoldings(reportPeriod, filingDate);
  const rawInsiders = generateInsiderTrades(refDate);
  const rawCongress = generateCongressTrades(refDate);

  const analyzed = analyzeSmartMoneyNotable({
    institutional,
    insiders: rawInsiders,
    congress: rawCongress,
  });

  const funds: FundProfile[] = FUNDS.map((fund) => ({
    ...fund,
    latestReportPeriod: reportPeriod,
    latestFilingDate: filingDate,
    lagNotice: SEC_13F_LAG_NOTICE,
  }));

  return {
    funds,
    institutional,
    insiders: analyzed.annotatedInsiders,
    congress: analyzed.annotatedCongress,
    investorNews: generateFallbackInvestorNews(undefined, refDate),
    lagNotice: SEC_13F_LAG_NOTICE,
  };
}
