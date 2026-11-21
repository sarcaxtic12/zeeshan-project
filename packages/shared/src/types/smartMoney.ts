import type { DataProvenance } from './market.js';
import type { NewsArticle } from './news.js';

export type HoldingAction = 'NEW' | 'INCREASED' | 'HELD' | 'REDUCED' | 'EXITED';

export interface InstitutionalHolding {
  id: string;
  fundId: string;
  fundName: string;
  fundCik: string;
  symbol: string;
  companyName?: string;
  action: HoldingAction;
  shares: number;
  sharesChange: number;
  sharesChangePct: number;
  valueUsdThousands: number;
  valueUsd: number;
  portfolioPct: number;
  reportPeriod: string;
  filingDate: string;
  filingType: '13F-HR' | '13D' | '13G';
  edgarUrl?: string;
  provenance?: DataProvenance;
  asOf?: string;
}

export interface FundProfile {
  id: string;
  name: string;
  cik: string;
  manager: string;
  aumBillions: number;
  strategy: string;
  description: string;
  latestReportPeriod?: string;
  latestFilingDate?: string;
  holdings?: InstitutionalHolding[];
  topSectors?: Array<{ sector: string; pct: number }>;
  lagNotice?: string;
  provenance?: DataProvenance;
  asOf?: string;
}

export interface InsiderTrade {
  id: string;
  symbol: string;
  insiderName: string;
  role: string;
  transactionType: 'BUY' | 'SELL' | 'GRANT' | 'OPTION_EXERCISE';
  shares: number;
  priceUsd: number;
  totalValueUsd: number;
  sharesOwnedAfter?: number;
  transactionDate: string;
  filingDate: string;
  formType: 'Form 4';
  isNotable?: boolean;
  notableReason?: string;
  isClusterBuy?: boolean;
  edgarUrl?: string;
  provenance?: DataProvenance;
  asOf?: string;
}

export interface Sec8kFilingEvent {
  id: string; // SEC accession number
  symbol: string;
  cik: string;
  companyName: string;
  itemCodes: string[]; // e.g., ["5.02", "2.02"]
  itemLabels: string[]; // e.g., ["Departure/Election of Officers", "Results of Operations"]
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  filingDate: string;
  acceptedAt: string;
  edgarUrl: string;
  summary: string | null;
  provenance?: DataProvenance;
  asOf?: string;
}

export interface NotableSmartMoneyAlert {
  id: string;
  kind:
    | 'cluster_insider_buy'
    | 'large_insider_trade'
    | 'activist_13d'
    | 'fund_new_stake'
    | 'sec_8k_material';
  symbol: string;
  title: string;
  description: string;
  severity: 'critical' | 'high' | 'medium';
  date: string;
}

export interface SmartMoneyTickerResponse {
  symbol: string;
  lagNotice: string;
  sec8k: Sec8kFilingEvent[];
  institutional: InstitutionalHolding[];
  insiders: InsiderTrade[];
  notableAlerts: NotableSmartMoneyAlert[];
  investorNews: NewsArticle[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface Sec8kFeedResponse {
  events: Sec8kFilingEvent[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface InsiderFeedResponse {
  trades: InsiderTrade[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface FundsListResponse {
  funds: FundProfile[];
  lagNotice: string;
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}
