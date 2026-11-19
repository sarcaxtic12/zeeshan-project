import { getTickerProfile, type NewsArticle } from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import {
  clampScore,
  normalizeBreakdownPcts,
  round4,
  scoreFinancialSentiment,
  scoreToLabel,
} from '../../pipelines/news/sentiment.js';
import type {
  SocialSentimentAdapter,
  SocialSentimentSourceData,
} from './types.js';

interface StockTwitsMessage {
  body?: string;
  entities?: {
    sentiment?: {
      basic?: string;
    } | null;
  };
}

interface StockTwitsPayload {
  messages?: StockTwitsMessage[];
}

interface RedditListingChild {
  data?: {
    title?: string;
    selftext?: string;
    score?: number;
    num_comments?: number;
    created_utc?: number;
  };
}

interface RedditSearchPayload {
  data?: {
    children?: RedditListingChild[];
  };
}

export function parseStockTwitsPayload(
  payload: unknown,
  now: Date = new Date(),
): SocialSentimentSourceData | null {
  if (!payload || typeof payload !== 'object') return null;
  const messages = (payload as StockTwitsPayload).messages;
  if (!Array.isArray(messages) || messages.length === 0) return null;

  let bullish = 0;
  let bearish = 0;
  let neutral = 0;
  let scoreSum = 0;

  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const tag = msg.entities?.sentiment?.basic;
    if (tag === 'Bullish') {
      bullish += 1;
      scoreSum += 0.72;
    } else if (tag === 'Bearish') {
      bearish += 1;
      scoreSum -= 0.72;
    } else if (typeof msg.body === 'string' && msg.body.trim().length > 0) {
      const scored = scoreFinancialSentiment(msg.body);
      scoreSum += scored.sentimentScore;
      if (scored.sentiment === 'bullish') bullish += 1;
      else if (scored.sentiment === 'bearish') bearish += 1;
      else neutral += 1;
    } else {
      neutral += 1;
    }
  }

  const total = bullish + bearish + neutral;
  if (total === 0) return null;

  const avgScore = round4(clampScore(scoreSum / total));
  const bullishPct = Math.round((bullish / total) * 100);
  const bearishPct = Math.round((bearish / total) * 100);
  const neutralPct = Math.max(0, 100 - bullishPct - bearishPct);

  return {
    source: 'StockTwits',
    score: avgScore,
    label: scoreToLabel(avgScore),
    bullishPct,
    neutralPct,
    bearishPct,
    mentionCount: total,
    updatedAt: now.toISOString(),
    isFallback: false,
  };
}

export function parseRedditSearchPayload(
  payload: unknown,
  now: Date = new Date(),
): SocialSentimentSourceData | null {
  if (!payload || typeof payload !== 'object') return null;
  const children = (payload as RedditSearchPayload).data?.children;
  if (!Array.isArray(children) || children.length === 0) return null;

  let bullish = 0;
  let bearish = 0;
  let neutral = 0;
  let weightedSum = 0;
  let totalWeight = 0;

  for (const child of children) {
    const post = child?.data;
    if (!post) continue;
    const text = `${post.title ?? ''} ${(post.selftext ?? '').slice(0, 320)}`.trim();
    if (!text) continue;

    const scored = scoreFinancialSentiment(text);
    const engagementWeight = 1 + Math.log1p(Math.max(0, post.score ?? 1)) * 0.25;
    weightedSum += scored.sentimentScore * engagementWeight;
    totalWeight += engagementWeight;

    if (scored.sentiment === 'bullish') bullish += 1;
    else if (scored.sentiment === 'bearish') bearish += 1;
    else neutral += 1;
  }

  const total = bullish + bearish + neutral;
  if (total === 0) return null;

  const avgScore = round4(clampScore(totalWeight > 0 ? weightedSum / totalWeight : 0));
  const bullishPct = Math.round((bullish / total) * 100);
  const bearishPct = Math.round((bearish / total) * 100);
  const neutralPct = Math.max(0, 100 - bullishPct - bearishPct);

  return {
    source: 'Reddit',
    score: avgScore,
    label: scoreToLabel(avgScore),
    bullishPct,
    neutralPct,
    bearishPct,
    mentionCount: total,
    updatedAt: now.toISOString(),
    isFallback: false,
  };
}

function deterministicHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function buildFallbackSocialBreakdowns(
  symbol: string,
  newsArticles: readonly NewsArticle[] = [],
  now: Date = new Date(),
): SocialSentimentSourceData[] {
  const upper = symbol.toUpperCase();
  const profile = getTickerProfile(upper);
  const seed = deterministicHash(upper);

  const avgNewsScore =
    newsArticles.length > 0
      ? newsArticles.reduce((acc, a) => acc + a.sentimentScore, 0) /
        newsArticles.length
      : (((seed % 100) - 42) / 120);

  const redditJitter = ((seed % 21) - 10) / 100;
  const stJitter = (((seed >> 4) % 21) - 10) / 100;

  const redditScore = round4(clampScore(avgNewsScore * 0.8 + redditJitter));
  const stocktwitsScore = round4(clampScore(avgNewsScore * 0.85 + stJitter));

  const capScale = Math.min(
    450,
    Math.max(18, Math.round((profile?.marketCapBillions ?? 100) * 0.22)),
  );
  const redditMentions = capScale + (seed % 45);
  const stMentions = Math.round(capScale * 1.4) + ((seed >> 3) % 60);

  return [
    {
      source: 'Reddit',
      score: redditScore,
      label: scoreToLabel(redditScore),
      ...normalizeBreakdownPcts(redditScore),
      mentionCount: redditMentions,
      updatedAt: now.toISOString(),
      isFallback: true,
    },
    {
      source: 'StockTwits',
      score: stocktwitsScore,
      label: scoreToLabel(stocktwitsScore),
      ...normalizeBreakdownPcts(stocktwitsScore),
      mentionCount: stMentions,
      updatedAt: now.toISOString(),
      isFallback: true,
    },
  ];
}

export interface LiveSocialAdapterOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  userAgent?: string;
}

export class LiveSocialSentimentAdapter implements SocialSentimentAdapter {
  readonly name = 'social';
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;

  constructor(config: AppConfig, options: LiveSocialAdapterOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.userAgent =
      options.userAgent ??
      `${config.providers.secEdgarUserAgent} (MeridianSocialSentiment/1.0)`;
  }

  async fetchSocialSentiment(
    symbol: string,
    companyName?: string,
    signal?: AbortSignal,
  ): Promise<SocialSentimentSourceData[]> {
    const upper = symbol.trim().toUpperCase();
    const stSymbol = upper === '^GSPC' ? 'SPY' : upper;
    const redditQuery =
      upper === '^GSPC'
        ? '"S&P 500" OR SPY'
        : companyName
          ? `${upper} OR "${companyName.replace(/,?\s+(?:Inc\.?|Corporation|Corp\.?|plc).*$/i, '').trim()}"`
          : upper;

    const [stResult, redditResult] = await Promise.allSettled([
      this.fetchStockTwits(stSymbol, signal),
      this.fetchReddit(redditQuery, signal),
    ]);

    const out: SocialSentimentSourceData[] = [];
    if (redditResult.status === 'fulfilled' && redditResult.value) {
      out.push(redditResult.value);
    }
    if (stResult.status === 'fulfilled' && stResult.value) {
      out.push(stResult.value);
    }
    return out;
  }

  private async fetchStockTwits(
    symbol: string,
    parentSignal?: AbortSignal,
  ): Promise<SocialSentimentSourceData | null> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeoutSignal])
      : timeoutSignal;

    try {
      const url = `https://api.stocktwits.com/api/2/streams/symbol/${encodeURIComponent(symbol)}.json`;
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          'User-Agent': this.userAgent,
          Accept: 'application/json',
        },
        signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as unknown;
      return parseStockTwitsPayload(json);
    } catch {
      return null;
    }
  }

  private async fetchReddit(
    query: string,
    parentSignal?: AbortSignal,
  ): Promise<SocialSentimentSourceData | null> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeoutSignal])
      : timeoutSignal;

    try {
      const url = new URL('https://www.reddit.com/r/stocks/search.json');
      url.searchParams.set('q', query);
      url.searchParams.set('restrict_sr', '1');
      url.searchParams.set('sort', 'new');
      url.searchParams.set('t', 'week');
      url.searchParams.set('limit', '25');

      const res = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': this.userAgent,
          Accept: 'application/json',
        },
        signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as unknown;
      return parseRedditSearchPayload(json);
    } catch {
      return null;
    }
  }
}
