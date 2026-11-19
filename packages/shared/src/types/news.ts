export type SentimentLabel = 'bullish' | 'neutral' | 'bearish';

export type ImpactTag =
  | 'Earnings'
  | 'Product'
  | 'Legal'
  | 'M&A'
  | 'Macro'
  | 'Analyst Rating'
  | 'Smart Money'
  | 'Guidance';

export interface NewsArticle {
  id: string;
  title: string;
  snippet: string;
  url: string;
  source: string;
  publishedAt: string;
  tickers: string[];
  sentiment: SentimentLabel;
  sentimentScore: number;
  sentimentConfidence: number;
  impactTag: ImpactTag;
  clusterId?: string;
  isInvestorNews?: boolean;
  imageUrl?: string | null;
}

export interface NewsCluster {
  clusterId: string;
  representativeArticle: NewsArticle;
  sourcesCount: number;
  sources: string[];
  articles: NewsArticle[];
  tickers: string[];
  sentiment: SentimentLabel;
  sentimentScore: number;
  sentimentConfidence: number;
  impactTag: ImpactTag;
  latestPublishedAt: string;
}

export interface SocialSentimentBreakdown {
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
  socialScore?: number;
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
  breakdown: SocialSentimentBreakdown[];
  timeline: SentimentTimelinePoint[];
  eventReactions: EventReaction[];
  disclaimer: string;
  updatedAt: string;
}
