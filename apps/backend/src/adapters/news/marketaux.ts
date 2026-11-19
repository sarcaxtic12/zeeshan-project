import { ALL_SYMBOLS } from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import { stripHtmlAndEntities } from './rss.js';
import type { NewsFetchOptions, NewsSourceAdapter, RawNewsItem } from './types.js';

const KNOWN_SYMBOLS = new Set(ALL_SYMBOLS.map((item) => item.symbol.toUpperCase()));

interface MarketauxEntity {
  symbol?: string;
  sentiment_score?: number;
}

interface MarketauxArticle {
  title?: string;
  description?: string;
  snippet?: string;
  url?: string;
  image_url?: string;
  published_at?: string;
  source?: string;
  entities?: MarketauxEntity[];
}

interface MarketauxPayload {
  data?: MarketauxArticle[];
}

export function parseMarketauxItems(payload: unknown): RawNewsItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const rows = (payload as MarketauxPayload).data;
  if (!Array.isArray(rows)) return [];

  const results: RawNewsItem[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const title = stripHtmlAndEntities(row.title ?? '', 220);
    const url = typeof row.url === 'string' ? row.url.trim() : '';
    if (!title || !/^https?:\/\//i.test(url)) continue;

    const snippet =
      stripHtmlAndEntities(row.description ?? row.snippet ?? '', 280) || title;
    const source = stripHtmlAndEntities(row.source ?? 'Marketaux', 64) || 'Marketaux';

    const parsedDate = row.published_at ? new Date(row.published_at) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    const entities = Array.isArray(row.entities) ? row.entities : [];
    const hintedTickers: string[] = [];
    const sentimentValues: number[] = [];

    for (const entity of entities) {
      if (!entity || typeof entity !== 'object') continue;
      const sym = typeof entity.symbol === 'string' ? entity.symbol.trim().toUpperCase() : '';
      if (sym && KNOWN_SYMBOLS.has(sym) && !hintedTickers.includes(sym)) {
        hintedTickers.push(sym);
      }
      if (typeof entity.sentiment_score === 'number' && Number.isFinite(entity.sentiment_score)) {
        sentimentValues.push(Math.max(-1, Math.min(1, entity.sentiment_score)));
      }
    }

    const hintedSentiment =
      sentimentValues.length > 0
        ? sentimentValues.reduce((acc, v) => acc + v, 0) / sentimentValues.length
        : undefined;

    const imageUrl =
      typeof row.image_url === 'string' && /^https?:\/\//i.test(row.image_url.trim())
        ? row.image_url.trim()
        : null;

    results.push({
      title,
      snippet,
      url,
      source,
      publishedAt,
      hintedTickers: hintedTickers.length > 0 ? hintedTickers : undefined,
      hintedSentiment,
      imageUrl,
    });
  }

  return results;
}

export interface MarketauxAdapterOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class MarketauxNewsAdapter implements NewsSourceAdapter {
  readonly name = 'marketaux';
  private readonly config: AppConfig;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: AppConfig, options: MarketauxAdapterOptions = {}) {
    this.config = config;
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isEnabled(config: AppConfig = this.config): boolean {
    return Boolean(config.providers.marketauxApiKey);
  }

  async fetchNews(options: NewsFetchOptions = {}): Promise<RawNewsItem[]> {
    const apiKey = this.config.providers.marketauxApiKey;
    if (!apiKey) return [];

    const url = new URL('https://api.marketaux.com/v1/news/all');
    url.searchParams.set('language', 'en');
    url.searchParams.set('filter_entities', 'true');
    url.searchParams.set('limit', '50');
    url.searchParams.set('api_token', apiKey);

    const symbols = (options.symbols ?? [])
      .map((s) => s.trim().toUpperCase())
      .filter((s) => KNOWN_SYMBOLS.has(s) && !s.startsWith('^'))
      .slice(0, 10);

    if (symbols.length > 0) {
      url.searchParams.set('symbols', symbols.join(','));
    }

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    try {
      const response = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });
      if (!response.ok) return [];
      const data = (await response.json()) as unknown;
      return parseMarketauxItems(data);
    } catch {
      return [];
    }
  }
}
