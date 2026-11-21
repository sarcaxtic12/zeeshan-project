import type { CustomWatchTopic, SentimentLabel } from '@meridian/shared';

export interface NewsAdapterConfigLike {
  secUserAgent?: string;
  finnhubApiKey?: string;
  providers?: {
    secEdgarUserAgent?: string;
    finnhubApiKey?: string;
  };
}

export interface FeedEtagRecord {
  feedUrl: string;
  etag?: string | null;
  lastModified?: string | null;
  lastCheckedAt: string;
  consecutiveErrors: number;
}

export interface FeedEtagCacheProvider {
  getFeedEtag(
    feedUrl: string,
  ): Promise<FeedEtagRecord | null> | FeedEtagRecord | null;
  upsertFeedEtag(record: FeedEtagRecord): Promise<void> | void;
}

export interface RawNewsItem {
  title: string;
  snippet: string;
  url: string;
  source: string;
  publishedAt: string;
  hintedTickers?: string[];
  hintedSentiment?: number;
  imageUrl?: string | null;
  isFiling?: boolean;
  cik?: string;
  secItemCodes?: string[];
  feedTier?: 'tier1_tracked' | 'tier2_broad';
}

export interface NewsFetchOptions {
  symbols?: string[];
  customTopics?: readonly CustomWatchTopic[];
  tier?: 'tier1_tracked' | 'tier2_broad' | 'all';
  signal?: AbortSignal;
}

export interface NewsSourceAdapter {
  readonly name: string;
  isEnabled(config: NewsAdapterConfigLike): boolean;
  fetchNews(options?: NewsFetchOptions): Promise<RawNewsItem[]>;
}

export interface SocialSentimentSourceData {
  source: string;
  score: number;
  label: SentimentLabel;
  bullishPct: number;
  neutralPct: number;
  bearishPct: number;
  mentionCount: number;
  updatedAt: string;
}

export interface SocialSentimentAdapter {
  readonly name: string;
  fetchSocialSentiment(
    symbol: string,
    companyName?: string,
    signal?: AbortSignal,
  ): Promise<SocialSentimentSourceData[]>;
}
