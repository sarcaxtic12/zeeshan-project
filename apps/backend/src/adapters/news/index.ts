import type { AppConfig } from '../../config.js';
import { FallbackNewsAdapter } from './fallback.js';
import { FinnhubNewsAdapter } from './finnhubNews.js';
import { MarketauxNewsAdapter } from './marketaux.js';
import { RssNewsAdapter } from './rss.js';
import type { NewsFetchOptions, NewsSourceAdapter, RawNewsItem } from './types.js';

export * from './types.js';
export * from './rss.js';
export * from './finnhubNews.js';
export * from './marketaux.js';
export * from './social.js';
export * from './fallback.js';

export interface NewsAggregatorOptions {
  adapters?: NewsSourceAdapter[];
  fallbackAdapter?: NewsSourceAdapter;
  supplementWithFallback?: boolean;
}

export interface AggregatedNewsResult {
  items: RawNewsItem[];
  sourcesUsed: string[];
  usedFallback: boolean;
}

export class NewsSourceAggregator {
  private readonly liveAdapters: NewsSourceAdapter[];
  private readonly fallbackAdapter: NewsSourceAdapter;
  private readonly supplementWithFallback: boolean;

  constructor(config: AppConfig, options: NewsAggregatorOptions = {}) {
    if (options.adapters) {
      this.liveAdapters = options.adapters.filter((a) => a.isEnabled(config));
    } else {
      const candidates: NewsSourceAdapter[] = [
        new RssNewsAdapter(config),
        new FinnhubNewsAdapter(config),
        new MarketauxNewsAdapter(config),
      ];
      this.liveAdapters = candidates.filter((a) => a.isEnabled(config));
    }

    this.fallbackAdapter = options.fallbackAdapter ?? new FallbackNewsAdapter();
    this.supplementWithFallback = options.supplementWithFallback ?? true;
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

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled' && outcome.value.items.length > 0) {
        liveItems.push(...outcome.value.items);
        sourcesUsed.push(outcome.value.name);
      }
    }

    let usedFallback = false;
    const combined = [...liveItems];

    if (liveItems.length === 0 || this.supplementWithFallback) {
      const fallbackItems = await this.fallbackAdapter.fetchNews(options);
      if (fallbackItems.length > 0) {
        usedFallback = liveItems.length === 0;
        const existingUrls = new Set(combined.map((i) => i.url));
        for (const item of fallbackItems) {
          if (!existingUrls.has(item.url)) {
            combined.push(item);
            existingUrls.add(item.url);
          }
        }
        if (usedFallback) {
          sourcesUsed.push(this.fallbackAdapter.name);
        }
      }
    }

    return {
      items: combined,
      sourcesUsed,
      usedFallback,
    };
  }
}

export function createNewsAggregator(
  config: AppConfig,
  options?: NewsAggregatorOptions,
): NewsSourceAggregator {
  return new NewsSourceAggregator(config, options);
}
