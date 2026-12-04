import type { DataProvenance } from './market.js';

export type SentimentLabel = 'bullish' | 'neutral' | 'bearish';

export type ImpactDirection = 'bullish' | 'bearish' | 'mixed' | 'uncertain';

export type ImpactTag =
  | 'Earnings'
  | 'Product'
  | 'Legal'
  | 'M&A'
  | 'Macro'
  | 'Smart Money'
  | 'Guidance'
  | 'Executive'
  | 'Supply Chain'
  | 'Regulatory'
  | 'Anomaly';

export type CriticalSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NOISE';

export type CatalystType =
  | 'executive_conduct'
  | 'sec_8k_material'
  | 'earnings_shock'
  | 'regulatory_legal'
  | 'supply_chain'
  | 'ma_deal'
  | 'macro_shock'
  | 'price_anomaly'
  | 'product_launch'
  | 'insider_activity'
  | 'general_news';

export type AnalysisStatus = 'pending' | 'complete' | 'failed';

export type SurpriseFactor =
  | 'genuine_surprise'
  | 'developing'
  | 'priced_in'
  | 'unknown';

export type TimeHorizon = 'intraday' | 'multi_day' | 'structural' | 'unknown';

export type TriageUserFeedback = 'useful' | 'false_alarm' | 'muted';

export type TriageFeedbackAction = 'useful' | 'false_alarm' | 'mute_6h';

export interface TriagePriceContext {
  symbol: string;
  priceUsd: number;
  priceCad: number;
  dayChangePct: number;
  delta15mPct?: number | null;
  relativeVolume?: number | null;
  fxRate: number;
  capturedAt: string;
}

export interface TriageResult {
  id: string;
  severity: CriticalSeverity;
  relevancyScore: number; // 0-100
  surpriseFactor: SurpriseFactor;
  timeHorizon: TimeHorizon;
  catalystType: CatalystType;
  impactDirection: ImpactDirection;
  confidence: number; // 0..1
  affectedTickers: string[];
  matchedEntities: string[];
  whyItMatters: string;
  marketImpactHypothesis?: string;
  modelUsed: string;
}

export interface NewsTriageRecord {
  id: string;
  clusterKey: string;
  articleId: string;
  headline: string;
  source: string;
  url: string;
  analysisStatus: AnalysisStatus;
  stageReached: 0 | 1 | 2 | 3;
  localScore: number; // 0-100
  severity: CriticalSeverity;
  relevancyScore: number; // 0-100
  surpriseFactor: SurpriseFactor;
  timeHorizon: TimeHorizon;
  sourceCount: number;
  catalystType: CatalystType;
  impactDirection: ImpactDirection;
  confidence: number; // 0..1
  affectedTickers: string[];
  matchedEntities: string[];
  whyItMatters: string | null;
  marketImpactHypothesis?: string | null;
  priceContext: TriagePriceContext | null;
  modelUsed: string | null;
  dispatchedToDiscord: boolean;
  userFeedback: TriageUserFeedback | null;
  createdAt: string;
}

export interface PendingTriageCard extends NewsTriageRecord {
  analysisStatus: 'pending';
}

export interface TriageFeedResponse {
  items: NewsTriageRecord[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface NewsArticle {
  id: string;
  title: string;
  snippet: string;
  url: string;
  source: string;
  publishedAt: string;
  tickers: string[];
  matchedEntities?: string[];
  sentiment: SentimentLabel;
  sentimentScore: number;
  sentimentConfidence: number;
  impactTag: ImpactTag;
  clusterId?: string;
  isInvestorNews?: boolean;
  imageUrl?: string | null;
  provenance?: DataProvenance;
  asOf?: string;
}

export interface NewsCluster {
  clusterId: string;
  representativeArticle: NewsArticle;
  sourcesCount: number;
  sources: string[];
  articles: NewsArticle[];
  tickers: string[];
  matchedEntities?: string[];
  sentiment: SentimentLabel;
  sentimentScore: number;
  sentimentConfidence: number;
  impactTag: ImpactTag;
  latestPublishedAt: string;
}

export interface NewsFeedResponse {
  clusters: NewsCluster[];
  articles?: NewsArticle[];
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface NewsSentimentBreakdown {
  source: string;
  score: number;
  label: SentimentLabel;
  bullishPct: number;
  neutralPct: number;
  bearishPct: number;
  mentionCount: number;
  updatedAt: string;
}

export interface SentimentTimelinePoint {
  timestamp: string;
  date: string;
  sentimentScore: number;
  newsScore?: number;
  priceUsd: number;
  mentionVolume: number;
}

export interface EventReaction {
  id: string;
  symbol: string;
  eventType: ImpactTag;
  title: string;
  eventDate: string;
  preSentimentScore: number;
  postSentimentScore: number;
  sentimentSwing: number;
  priceBeforeUsd: number;
  priceAfterUsd: number;
  priceReactionPct: number;
  summary: string;
}

export interface SentimentResponse {
  symbol: string;
  overallScore: number;
  overallLabel: SentimentLabel;
  confidence: number;
  mentionCount24h: number;
  breakdown: NewsSentimentBreakdown[];
  timeline: SentimentTimelinePoint[];
  eventReactions: EventReaction[];
  disclaimer: string;
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}

export interface AnalystConsensusSummary {
  symbol: string;
  strongBuy: number;
  buy: number;
  hold: number;
  sell: number;
  strongSell: number;
  totalAnalysts: number;
  ratingLabel: string | null;
  targetPriceUsd: number | null;
  targetHighUsd: number | null;
  targetLowUsd: number | null;
  source: string;
  provenance: DataProvenance;
  asOf: string;
}

export interface StockNewsFeedResponse {
  symbol: string | null;
  symbols: string[];
  clusters: NewsCluster[];
  sentiment: SentimentResponse | null;
  analystConsensus: AnalystConsensusSummary | null;
  provenance: DataProvenance;
  asOf: string;
  updatedAt: string;
}
