import type { ImpactTag, SentimentLabel } from './news.js';

export interface CatalystMarker {
  id: string;
  date: string;
  label: string;
  impactTag: ImpactTag;
  sentiment: SentimentLabel;
  sentimentScore: number;
  articleId?: string;
  articleTitle?: string;
  articleUrl?: string;
}

export interface ShortTermPoint {
  timestamp: string;
  label: string;
  isHistorical?: boolean;
  projectedPriceUsd: number;
  projectedPriceCad: number;
  lowerBandUsd: number;
  upperBandUsd: number;
  lowerBandCad: number;
  upperBandCad: number;
  confidence: number;
}

export interface ShortTermTrajectory {
  symbol: string;
  horizonDays: number;
  direction: SentimentLabel;
  momentumScore: number;
  expectedMovePct: number;
  driversSummary: string;
  points: ShortTermPoint[];
  catalysts: CatalystMarker[];
}

export interface LongTermBandPoint {
  date: string;
  monthsAhead: number;
  p10Usd: number;
  p50Usd: number;
  p90Usd: number;
  p10Cad: number;
  p50Cad: number;
  p90Cad: number;
  analystTargetAvgUsd?: number;
}

export interface AnalystRatingChange {
  id: string;
  firm: string;
  analyst?: string;
  action:
    | 'Initiated'
    | 'Upgraded'
    | 'Downgraded'
    | 'Reiterated'
    | 'Target Raised'
    | 'Target Lowered';
  ratingFrom?: string;
  ratingTo: string;
  priceTargetUsd: number | null;
  previousTargetUsd?: number | null;
  date: string;
}

export interface AnalystConsensus {
  symbol: string;
  targetMeanUsd: number;
  targetHighUsd: number;
  targetLowUsd: number;
  targetMedianUsd?: number;
  impliedUpsidePct: number;
  buyCount: number;
  holdCount: number;
  sellCount: number;
  totalAnalysts: number;
  consensusLabel: 'Strong Buy' | 'Buy' | 'Hold' | 'Underperform' | 'Sell';
  recentChanges: AnalystRatingChange[];
  updatedAt: string;
}

export interface ProjectionsResponse {
  symbol: string;
  currentPriceUsd: number;
  currentPriceCad: number;
  fxRate: number;
  shortTerm: ShortTermTrajectory;
  longTermBands: LongTermBandPoint[];
  analystConsensus: AnalystConsensus;
  methodologyNote: string;
  disclaimer: string;
  updatedAt: string;
}
