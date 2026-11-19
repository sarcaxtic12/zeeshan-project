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
  edgarUrl?: string;
}

export interface CongressTrade {
  id: string;
  politician: string;
  chamber: 'House' | 'Senate';
  party: 'D' | 'R' | 'I';
  state?: string;
  symbol: string;
  assetDescription?: string;
  transactionType: 'PURCHASE' | 'SALE' | 'EXCHANGE';
  amountRange: string;
  amountMinUsd: number;
  amountMaxUsd: number;
  tradeDate: string;
  disclosureDate: string;
  isNotable?: boolean;
  sourceUrl?: string;
}

export interface NotableSmartMoneyAlert {
  id: string;
  kind:
    | 'cluster_insider_buy'
    | 'large_insider_trade'
    | 'activist_13d'
    | 'large_congress_trade'
    | 'fund_new_stake';
  symbol: string;
  title: string;
  description: string;
  severity: 'high' | 'medium';
  date: string;
}

export interface SmartMoneyTickerResponse {
  symbol: string;
  lagNotice: string;
  institutional: InstitutionalHolding[];
  insiders: InsiderTrade[];
  congress: CongressTrade[];
  notableAlerts: NotableSmartMoneyAlert[];
  investorNews: NewsArticle[];
  updatedAt: string;
}
