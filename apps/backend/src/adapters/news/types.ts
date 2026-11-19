import type { SentimentLabel } from '@meridian/shared';
import type { AppConfig } from '../../config.js';

export interface RawNewsItem {
  title: string;
  snippet: string;
  url: string;
  source: string;
  publishedAt: string;
  hintedTickers?: string[];
  hintedSentiment?: number;
  imageUrl?: string | null;
  isFallback?: boolean;
  isFiling?: boolean;
  cik?: string;
}

export interface NewsFetchOptions {
  symbols?: string[];
  signal?: AbortSignal;
}

export interface NewsSourceAdapter {
  readonly name: string;
  isEnabled(config: AppConfig): boolean;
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
  isFallback?: boolean;
}

export interface SocialSentimentAdapter {
  readonly name: string;
  fetchSocialSentiment(
    symbol: string,
    companyName?: string,
    signal?: AbortSignal,
  ): Promise<SocialSentimentSourceData[]>;
}
