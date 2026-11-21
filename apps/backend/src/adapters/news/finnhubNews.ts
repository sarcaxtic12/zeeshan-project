import { ALL_SYMBOLS, normalizeTickerSymbol } from '@meridian/shared';
import { stripHtmlAndEntities } from './rss.js';
import type {
  NewsAdapterConfigLike,
  NewsFetchOptions,
  NewsSourceAdapter,
  RawNewsItem,
} from './types.js';

const KNOWN_SYMBOLS = new Set(
  ALL_SYMBOLS.map((item) => normalizeTickerSymbol(item.symbol)),
);

interface FinnhubNewsRecord {
  category?: string;
  datetime?: number;
  headline?: string;
  id?: number;
  image?: string;
  related?: string;
  source?: string;
  summary?: string;
  url?: string;
}

function getFinnhubKey(config: NewsAdapterConfigLike): string | undefined {
  const key =
    config.finnhubApiKey?.trim() || config.providers?.finnhubApiKey?.trim();
  return key && key.length > 0 ? key : undefined;
}

export function parseFinnhubNewsItems(
  payload: unknown,
  fallbackSymbol?: string,
): RawNewsItem[] {
  if (!Array.isArray(payload)) return [];

  const results: RawNewsItem[] = [];
  for (const row of payload) {
    if (!row || typeof row !== 'object') continue;
    const item = row as FinnhubNewsRecord;
    const title = stripHtmlAndEntities(item.headline ?? '', 220);
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!title || !/^https?:\/\//i.test(url)) continue;

    const snippet = stripHtmlAndEntities(item.summary ?? '', 280) || title;
    const source =
      stripHtmlAndEntities(item.source ?? 'Finnhub', 64) || 'Finnhub';
    const timestampMs =
      typeof item.datetime === 'number' && Number.isFinite(item.datetime)
        ? item.datetime * 1000
        : Date.now();
    const publishedAt = new Date(timestampMs).toISOString();

    const relatedList =
      typeof item.related === 'string'
        ? item.related
            .split(',')
            .map((s) => normalizeTickerSymbol(s))
            .filter((sym) => sym.length > 0)
        : [];

    if (fallbackSymbol) {
      const cleanFallback = normalizeTickerSymbol(fallbackSymbol);
      if (cleanFallback && !relatedList.includes(cleanFallback)) {
        relatedList.push(cleanFallback);
      }
    }

    const imageUrl =
      typeof item.image === 'string' && /^https?:\/\//i.test(item.image.trim())
        ? item.image.trim()
        : null;

    results.push({
      title,
      snippet,
      url,
      source,
      publishedAt,
      hintedTickers: relatedList.length > 0 ? relatedList : undefined,
      imageUrl,
    });
  }

  return results;
}

export interface FinnhubNewsAdapterOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  companySymbolsLimit?: number;
}

export class FinnhubNewsAdapter implements NewsSourceAdapter {
  readonly name = 'finnhub';
  private readonly config: NewsAdapterConfigLike;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly companySymbolsLimit: number;

  constructor(
    config: NewsAdapterConfigLike,
    options: FinnhubNewsAdapterOptions = {},
  ) {
    this.config = config;
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.companySymbolsLimit = options.companySymbolsLimit ?? 5;
  }

  isEnabled(config: NewsAdapterConfigLike = this.config): boolean {
    return Boolean(getFinnhubKey(config));
  }

  async fetchNews(options: NewsFetchOptions = {}): Promise<RawNewsItem[]> {
    const apiKey = getFinnhubKey(this.config);
    if (!apiKey) return [];

    const tasks: Array<Promise<RawNewsItem[]>> = [
      this.fetchMarketNews(apiKey, options.signal),
    ];

    const targetSymbols = (options.symbols ?? [])
      .map((s) => normalizeTickerSymbol(s))
      .filter(
        (s) =>
          s.length > 0 &&
          !s.startsWith('^') &&
          (KNOWN_SYMBOLS.has(s) || /^[A-Z0-9.\-]{1,10}$/.test(s)),
      )
      .slice(0, this.companySymbolsLimit);

    if (targetSymbols.length > 0) {
      const now = new Date();
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const toStr = now.toISOString().slice(0, 10);
      const fromStr = from.toISOString().slice(0, 10);

      for (const symbol of targetSymbols) {
        tasks.push(
          this.fetchCompanyNews(symbol, fromStr, toStr, apiKey, options.signal),
        );
      }
    }

    const settled = await Promise.allSettled(tasks);
    const items: RawNewsItem[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        items.push(...outcome.value);
      }
    }
    return items;
  }

  private async fetchMarketNews(
    apiKey: string,
    parentSignal?: AbortSignal,
  ): Promise<RawNewsItem[]> {
    const url = new URL('https://finnhub.io/api/v1/news');
    url.searchParams.set('category', 'general');
    url.searchParams.set('token', apiKey);
    return this.requestJson(url.toString(), undefined, parentSignal);
  }

  private async fetchCompanyNews(
    symbol: string,
    from: string,
    to: string,
    apiKey: string,
    parentSignal?: AbortSignal,
  ): Promise<RawNewsItem[]> {
    const url = new URL('https://finnhub.io/api/v1/company-news');
    url.searchParams.set('symbol', symbol);
    url.searchParams.set('from', from);
    url.searchParams.set('to', to);
    url.searchParams.set('token', apiKey);
    return this.requestJson(url.toString(), symbol, parentSignal);
  }

  private async requestJson(
    url: string,
    fallbackSymbol?: string,
    parentSignal?: AbortSignal,
  ): Promise<RawNewsItem[]> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeoutSignal])
      : timeoutSignal;

    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });
      if (!response.ok) return [];
      const data = (await response.json()) as unknown;
      return parseFinnhubNewsItems(data, fallbackSymbol);
    } catch {
      return [];
    }
  }
}
