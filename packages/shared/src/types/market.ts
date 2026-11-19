export type ChartRange = '1D' | '5D' | '1M' | '6M' | 'YTD' | '1Y' | '5Y' | 'MAX';

export type MarketSession = 'pre' | 'open' | 'after' | 'closed';

export interface CompanyProfile {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  cik: string;
  description: string;
  aliases: string[];
  baselinePrice: number;
  marketCapBillions: number;
  peRatio: number | null;
  dividendYield: number;
  fiftyTwoWeekLow: number;
  fiftyTwoWeekHigh: number;
  nextEarningsDate: string | null;
  logoUrl?: string;
  isBenchmark?: boolean;
}

export interface Quote {
  symbol: string;
  name?: string;
  priceUsd: number;
  priceCad: number;
  changeUsd: number;
  changeCad: number;
  changePct: number;
  previousCloseUsd: number;
  openUsd: number;
  highUsd: number;
  lowUsd: number;
  volume: number;
  avgVolume?: number;
  marketCapBillions?: number;
  fxRate: number;
  updatedAt: string;
  isStale: boolean;
  source: string;
  sparkline?: number[];
}

export interface FxRate {
  pair: string;
  base: 'USD';
  quote: 'CAD';
  rate: number;
  updatedAt: string;
  source: string;
  isStale: boolean;
}

export interface OhlcvBar {
  date: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  sma50?: number | null;
  sma200?: number | null;
}

export interface DrawdownSegment {
  maxDrawdownPct: number;
  peakDate: string;
  peakPrice: number;
  troughDate: string;
  troughPrice: number;
  peakIndex: number;
  troughIndex: number;
}

export interface ChartStats {
  range: ChartRange;
  totalReturnPct: number;
  cagrPct: number | null;
  maxDrawdown: DrawdownSegment | null;
  volatilityAnnualizedPct: number;
  periodHigh: number;
  periodLow: number;
  startPrice: number;
  endPrice: number;
}

export interface HistoryResponse {
  symbol: string;
  range: ChartRange;
  interval: '5m' | '15m' | '1h' | '1d';
  currency: 'USD';
  fxRate: number;
  bars: OhlcvBar[];
  stats: ChartStats;
  drawdowns: DrawdownSegment[];
  updatedAt: string;
  isStale?: boolean;
}

export interface CompareSeriesPoint {
  date: string;
  timestamp: number;
  pctReturn: number;
  closeUsd: number;
}

export interface CompareSeries {
  symbol: string;
  name: string;
  isBenchmark?: boolean;
  points: CompareSeriesPoint[];
  totalReturnPct: number;
}

export interface CompareResponse {
  range: ChartRange;
  symbols: string[];
  series: CompareSeries[];
  updatedAt: string;
}

export interface MarketStatusInfo {
  session: MarketSession;
  label: string;
  timezone: 'America/New_York';
  nowIso: string;
  nextTransitionIso: string;
  nextTransitionLabel: string;
  countdownSec: number;
  isTradingDay: boolean;
  holidayName?: string | null;
}

export interface HeatmapStock {
  symbol: string;
  name: string;
  sector: string;
  priceUsd: number;
  priceCad: number;
  changePct: number;
  marketCapBillions: number;
}

export interface HeatmapSector {
  sector: string;
  totalMarketCapBillions: number;
  avgChangePct: number;
  stocks: HeatmapStock[];
}

export interface SentimentMover {
  symbol: string;
  name: string;
  sentimentScore: number;
  sentimentDelta: number;
  mentionCount: number;
  priceChangePct: number;
}

export interface MarketOverview {
  benchmark: Quote;
  marketStatus: MarketStatusInfo;
  fx: FxRate;
  gainers: Quote[];
  losers: Quote[];
  mostMentioned: Array<{
    symbol: string;
    name: string;
    articleCount: number;
    sentimentScore: number;
    changePct: number;
  }>;
  sentimentMovers: SentimentMover[];
  sectors: HeatmapSector[];
  updatedAt: string;
}

export interface EarningsCalendarItem {
  symbol: string;
  name: string;
  sector: string;
  reportDate: string;
  fiscalQuarter?: string;
  timing?: 'BMO' | 'AMC' | 'TBA';
  epsEstimate?: number | null;
  revenueEstimateBillions?: number | null;
  priceUsd?: number;
  changePct?: number;
}
