export type DataProvenance = 'live' | 'cached' | 'unavailable';

export type ChartRange = '1D' | '5D' | '1M' | '6M' | 'YTD' | '1Y' | '5Y' | 'MAX';

export type MarketSession = 'pre' | 'open' | 'after' | 'closed';

export type MacroCategory =
  | 'index'
  | 'yield'
  | 'volatility'
  | 'commodity'
  | 'fx'
  | 'crypto';

export type MacroUnit = 'pts' | '%' | 'USD';

export interface CompanyProfile {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  cik: string;
  description: string;
  aliases: string[];
  /**
   * Static reference metadata only; NEVER used to fabricate quotes or chart bars.
   */
  baselinePrice?: number;
  marketCapBillions: number | null;
  peRatio: number | null;
  dividendYield: number;
  fiftyTwoWeekLow: number;
  fiftyTwoWeekHigh: number;
  nextEarningsDate: string | null;
  exchange?: string;
  currency?: 'USD' | 'CAD';
  isCustom?: boolean;
  isTop12?: boolean;
  logoUrl?: string;
  isBenchmark?: boolean;
}

export interface Quote {
  symbol: string;
  name?: string;
  priceUsd: number;
  priceCad: number | null;
  changeUsd: number;
  changeCad: number | null;
  changePct: number;
  previousCloseUsd: number;
  openUsd: number;
  highUsd: number;
  lowUsd: number;
  volume: number;
  avgVolume?: number;
  marketCapBillions?: number | null;
  fxRate: number | null;
  currency?: 'USD' | 'CAD';
  nativePrice?: number;
  updatedAt: string;
  asOf: string;
  provenance: DataProvenance;
  isStale: boolean;
  source: string;
  sparkline?: number[];
}

export interface FxRate {
  pair: string;
  base: 'USD';
  quote: 'CAD';
  rate: number | null;
  updatedAt: string;
  asOf: string;
  provenance: DataProvenance;
  source: string;
  isStale: boolean;
}

export interface MacroSymbolDefinition {
  symbol: string;
  label: string;
  shortLabel: string;
  category: MacroCategory;
  unit: MacroUnit;
  description: string;
}

export interface MacroQuote {
  symbol: string;
  label: string;
  shortLabel?: string;
  category: MacroCategory;
  price: number;
  change: number;
  changePct: number;
  unit: MacroUnit;
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface MacroPulseResponse {
  quotes: MacroQuote[];
  fx: FxRate;
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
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
  dataSource?: string;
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

export type ChartCatalystKind =
  | 'sec_8k'
  | 'insider_buy'
  | 'critical_news'
  | 'high_news'
  | 'price_anomaly';

export interface ChartCatalystMarker {
  id: string;
  date: string;
  timestamp?: number;
  symbol: string;
  kind: ChartCatalystKind;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  title: string;
  summary?: string | null;
  impactDirection?: 'bullish' | 'bearish' | 'mixed' | 'uncertain';
  url?: string | null;
  triageId?: string | null;
  filingId?: string | null;
}

/**
 * Alias for compatibility with components referencing CatalystMarker.
 */
export type CatalystMarker = ChartCatalystMarker;

export interface HistoryResponse {
  symbol: string;
  range: ChartRange;
  interval: '5m' | '15m' | '1h' | '1d';
  currency: 'USD' | 'CAD';
  fxRate: number | null;
  bars: OhlcvBar[];
  stats: ChartStats;
  drawdowns: DrawdownSegment[];
  catalysts?: ChartCatalystMarker[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
  isStale?: boolean;
  dataSource?: string;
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
  provenance: DataProvenance;
  asOf: string;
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

export interface BubbleMarketStock {
  symbol: string;
  name: string;
  sector: string;
  priceUsd: number;
  priceCad: number | null;
  changePct: number;
  marketCapBillions: number | null;
  isTop12?: boolean;
  isWatchlist?: boolean;
  isPortfolio?: boolean;
  isCustom?: boolean;
  provenance: DataProvenance;
}

export interface MarketSectorAggregate {
  sector: string;
  totalMarketCapBillions: number;
  avgChangePct: number;
  stocks: BubbleMarketStock[];
}

export type AnomalyTriggerReason = 'pct_move' | 'relative_volume' | 'both';

export interface PriceAnomalyEvent {
  id: string;
  symbol: string;
  windowMinutes: number;
  priceStartUsd: number;
  priceCurrentUsd: number;
  pctMove: number;
  relativeVolume: number;
  zScore: number | null;
  direction: 'up' | 'down';
  triggeredBy: AnomalyTriggerReason;
  detectedAt: string;
  asOf: string;
  provenance: DataProvenance;
  triageId?: string | null;
  explanation?: string | null;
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
  benchmark: Quote | null;
  marketStatus: MarketStatusInfo;
  fx: FxRate;
  macro?: MacroQuote[];
  gainers: Quote[];
  losers: Quote[];
  trackedQuotes?: Quote[];
  mostMentioned: Array<{
    symbol: string;
    name: string;
    articleCount: number;
    sentimentScore: number;
    changePct: number;
  }>;
  sentimentMovers?: SentimentMover[];
  sectors: MarketSectorAggregate[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface ExecutiveEntity {
  name: string;
  aliases: string[];
  role: string;
  tickers: string[];
  sensitivity: number;
}

export interface SupplyChainEntity {
  entity: string;
  aliases: string[];
  category: string;
  tickers: string[];
  sensitivity: number;
}

export interface ProductEntity {
  name: string;
  aliases: string[];
  tickers: string[];
  sensitivity: number;
}

export type RegulatoryMacroCategory =
  | 'regulatory'
  | 'legal'
  | 'macro'
  | 'geopolitical'
  | 'trade';

export interface RegulatoryMacroEntity {
  phrase: string;
  aliases: string[];
  category: RegulatoryMacroCategory;
  tickers: string[];
  sensitivity: number;
}

export interface EntityGraphData {
  executives: ExecutiveEntity[];
  supplyChain: SupplyChainEntity[];
  products: ProductEntity[];
  regulatoryMacro: RegulatoryMacroEntity[];
}

export interface TickerEntityMatches {
  executives: ExecutiveEntity[];
  supplyChain: SupplyChainEntity[];
  products: ProductEntity[];
  regulatoryMacro: RegulatoryMacroEntity[];
}
