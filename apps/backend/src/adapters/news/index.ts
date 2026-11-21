import { FinnhubNewsAdapter } from './finnhubNews.js';
import { RssNewsAdapter, type RssAdapterOptions } from './rss.js';
import type {
  FeedEtagCacheProvider,
  NewsAdapterConfigLike,
  NewsFetchOptions,
  NewsSourceAdapter,
  RawNewsItem,
} from './types.js';

export * from './types.js';
export * from './rss.js';
export * from './finnhubNews.js';
export * from './social.js';

export interface NewsAggregatorOptions {
  adapters?: NewsSourceAdapter[];
  etagCache?: FeedEtagCacheProvider;
  rssOptions?: RssAdapterOptions;
}

export interface AggregatedNewsResult {
  items: RawNewsItem[];
  sourcesUsed: string[];
  usedFallback: false;
}

/**
 * Aggregates live-only financial news sources (Conditional RSS, Dynamic Google News RSS,
 * Yahoo per-ticker RSS, SEC EDGAR 8-K Atom, and optional free Finnhub News).
 * Strict Zero-Fake-Data Policy: never mixes fabricated fallback headlines into feeds.
 */
export class NewsSourceAggregator {
  private readonly liveAdapters: NewsSourceAdapter[];

  constructor(
    config: NewsAdapterConfigLike,
    options: NewsAggregatorOptions = {},
  ) {
    if (options.adapters) {
      this.liveAdapters = options.adapters.filter((a) => a.isEnabled(config));
    } else {
      const candidates: NewsSourceAdapter[] = [
        new RssNewsAdapter(config, {
          etagCache: options.etagCache,
          ...options.rssOptions,
        }),
        new FinnhubNewsAdapter(config),
      ];
      this.liveAdapters = candidates.filter((a) => a.isEnabled(config));
    }
  }

  async fetchAll(options: NewsFetchOptions = {}): Promise<AggregatedNewsResult> {
    const settled = await Promise.allSettled(
      this.liveAdapters.map(async (adapter) => ({
        name: adapter.name,
        items: await adapter.fetchNews(options),
      })),
    );

    const liveItems: RawNewsItem[] = [];
    const sourcesUsed: string[] = [];
    const seenUrls = new Set<string>();

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled' && outcome.value.items.length > 0) {
        sourcesUsed.push(outcome.value.name);
        for (const item of outcome.value.items) {
          const cleanUrl = item.url.trim();
          if (!seenUrls.has(cleanUrl)) {
            seenUrls.add(cleanUrl);
            liveItems.push(item);
          }
        }
      }
    }

    return {
      items: liveItems,
      sourcesUsed,
      usedFallback: false,
    };
  }
}

export function createNewsAggregator(
  config: NewsAdapterConfigLike,
  options?: NewsAggregatorOptions,
): NewsSourceAggregator {
  return new NewsSourceAggregator(config, options);
}
