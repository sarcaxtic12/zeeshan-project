import { XMLParser } from 'fast-xml-parser';
import { ALL_SYMBOLS } from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import type { NewsFetchOptions, NewsSourceAdapter, RawNewsItem } from './types.js';

export interface RssFeedDefinition {
  source: string;
  url: string;
  isFiling?: boolean;
  requiresSecUserAgent?: boolean;
}

export const DEFAULT_RSS_FEEDS: readonly RssFeedDefinition[] = [
  {
    source: 'CNBC',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114',
  },
  {
    source: 'CNBC Markets',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
  },
  {
    source: 'Yahoo Finance',
    url: 'https://finance.yahoo.com/news/rssindex',
  },
  {
    source: 'MarketWatch',
    url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories',
  },
  {
    source: 'SEC EDGAR 8-K',
    url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=40&output=atom',
    isFiling: true,
    requiresSecUserAgent: true,
  },
  {
    source: 'GlobeNewswire',
    url: 'https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20about%20Public%20Companies',
  },
];

const CIK_TO_SYMBOL = new Map<string, string>(
  ALL_SYMBOLS.filter((item) => !item.isBenchmark && item.cik !== '0000000000').map(
    (item) => [item.cik.padStart(10, '0'), item.symbol],
  ),
);

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
});

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&mdash;': '—',
  '&ndash;': '–',
  '&rsquo;': "'",
  '&lsquo;': "'",
  '&rdquo;': '"',
  '&ldquo;': '"',
  '&hellip;': '...',
};

export function stripHtmlAndEntities(input: string, maxLength = 280): string {
  if (!input) return '';
  const decodeEntities = (str: string): string =>
    str
      .replace(/&(amp|lt|gt|quot|#39|apos|nbsp|mdash|ndash|rsquo|lsquo|rdquo|ldquo|hellip);/gi, (m) => {
        return HTML_ENTITY_MAP[m.toLowerCase()] ?? m;
      })
      .replace(/&#(\d+);/g, (_m, dec: string) => {
        const code = Number(dec);
        return Number.isFinite(code) && code > 0 && code < 0x10ffff
          ? String.fromCodePoint(code)
          : ' ';
      })
      .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code < 0x10ffff
          ? String.fromCodePoint(code)
          : ' ';
      });

  const withoutCdata = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const decodedFirst = decodeEntities(withoutCdata);
  let cleaned = decodedFirst
    .replace(/<\/?(?:b|strong|i|em|u|span|a|small|mark|code)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ');
  cleaned = decodeEntities(cleaned).replace(/\s+/g, ' ').trim();

  if (maxLength > 0 && cleaned.length > maxLength) {
    const sliced = cleaned.slice(0, maxLength - 3);
    const lastSpace = sliced.lastIndexOf(' ');
    cleaned = `${lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced}...`;
  }
  return cleaned;
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function extractText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (typeof rec['#text'] === 'string') return rec['#text'];
    if (typeof rec['#cdata'] === 'string') return rec['#cdata'];
  }
  return '';
}

function extractAtomLink(linkNode: unknown): string {
  for (const candidate of asArray(linkNode)) {
    if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
      return candidate.trim();
    }
    if (candidate && typeof candidate === 'object') {
      const rec = candidate as Record<string, unknown>;
      const rel = typeof rec['@_rel'] === 'string' ? rec['@_rel'] : 'alternate';
      const href = typeof rec['@_href'] === 'string' ? rec['@_href'].trim() : '';
      if (href && /^https?:\/\//i.test(href) && (rel === 'alternate' || !rel)) {
        return href;
      }
    }
  }
  for (const candidate of asArray(linkNode)) {
    if (candidate && typeof candidate === 'object') {
      const href = (candidate as Record<string, unknown>)['@_href'];
      if (typeof href === 'string' && /^https?:\/\//i.test(href.trim())) {
        return href.trim();
      }
    }
  }
  return '';
}

function extractImageUrl(item: Record<string, unknown>): string | null {
  const mediaContent = item['media:content'] ?? item['media:thumbnail'] ?? item.enclosure;
  for (const entry of asArray(mediaContent)) {
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      const url = rec['@_url'] ?? rec['@_href'];
      const type = typeof rec['@_type'] === 'string' ? rec['@_type'] : '';
      if (
        typeof url === 'string' &&
        /^https?:\/\//i.test(url) &&
        (!type || type.startsWith('image/'))
      ) {
        return url;
      }
    }
  }
  return null;
}

function normalizePublishedAt(rawDate: string | undefined): string {
  if (!rawDate) return new Date().toISOString();
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }
  return parsed.toISOString();
}

function extractSecCikAndTickers(text: string, url: string): {
  cik?: string;
  hintedTickers?: string[];
} {
  const combined = `${text} ${url}`;
  const cikMatch = combined.match(/\b(\d{10})\b/) ?? combined.match(/CIK[=:/]?(\d{6,10})/i);
  if (!cikMatch?.[1]) return {};
  const padded = cikMatch[1].padStart(10, '0');
  const symbol = CIK_TO_SYMBOL.get(padded);
  return {
    cik: padded,
    hintedTickers: symbol ? [symbol] : undefined,
  };
}

/**
 * Parse RSS 2.0 or Atom XML into normalized RawNewsItem entries using ONLY
 * headlines, short snippets, and canonical source links (never scraping bodies).
 */
export function parseFeedXml(
  xml: string,
  sourceName: string,
  options: { isFiling?: boolean } = {},
): RawNewsItem[] {
  if (!xml || xml.trim().length === 0) return [];
  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(xml) as Record<string, unknown>;
  } catch {
    return [];
  }

  const results: RawNewsItem[] = [];

  // RSS 2.0 format: <rss><channel><item>...
  const rss = parsed.rss as Record<string, unknown> | undefined;
  const channel = rss?.channel as Record<string, unknown> | undefined;
  const rssItems = asArray(channel?.item as Record<string, unknown> | Record<string, unknown>[]);
  for (const item of rssItems) {
    if (!item || typeof item !== 'object') continue;
    const title = stripHtmlAndEntities(extractText(item.title), 220);
    const link = extractText(item.link).trim() || extractText(item.guid).trim();
    if (!title || !/^https?:\/\//i.test(link)) continue;

    const rawSnippet =
      extractText(item.description) ||
      extractText(item.summary) ||
      extractText(item['content:encoded']);
    const snippet = stripHtmlAndEntities(rawSnippet, 280) || title;
    const publishedAt = normalizePublishedAt(
      extractText(item.pubDate) || extractText(item['dc:date']),
    );
    const secInfo = options.isFiling
      ? extractSecCikAndTickers(`${title} ${snippet}`, link)
      : {};

    results.push({
      title,
      snippet,
      url: link,
      source: sourceName,
      publishedAt,
      imageUrl: extractImageUrl(item),
      isFiling: options.isFiling,
      ...secInfo,
    });
  }

  // Atom format: <feed><entry>... (e.g., SEC EDGAR 8-K Atom feed)
  const feed = parsed.feed as Record<string, unknown> | undefined;
  const entries = asArray(feed?.entry as Record<string, unknown> | Record<string, unknown>[]);
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const title = stripHtmlAndEntities(extractText(entry.title), 220);
    const link = extractAtomLink(entry.link);
    if (!title || !/^https?:\/\//i.test(link)) continue;

    const rawSnippet = extractText(entry.summary) || extractText(entry.content);
    const snippet = stripHtmlAndEntities(rawSnippet, 280) || title;
    const publishedAt = normalizePublishedAt(
      extractText(entry.updated) || extractText(entry.published),
    );
    const secInfo = options.isFiling
      ? extractSecCikAndTickers(`${title} ${snippet}`, link)
      : {};

    results.push({
      title,
      snippet,
      url: link,
      source: sourceName,
      publishedAt,
      imageUrl: extractImageUrl(entry),
      isFiling: options.isFiling,
      ...secInfo,
    });
  }

  return results;
}

export interface RssAdapterOptions {
  feeds?: readonly RssFeedDefinition[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class RssNewsAdapter implements NewsSourceAdapter {
  readonly name = 'rss';
  private readonly config: AppConfig;
  private readonly feeds: readonly RssFeedDefinition[];
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: AppConfig, options: RssAdapterOptions = {}) {
    this.config = config;
    this.feeds = options.feeds ?? DEFAULT_RSS_FEEDS;
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isEnabled(): boolean {
    return this.feeds.length > 0;
  }

  async fetchNews(options: NewsFetchOptions = {}): Promise<RawNewsItem[]> {
    const settled = await Promise.allSettled(
      this.feeds.map((feed) => this.fetchSingleFeed(feed, options.signal)),
    );

    const items: RawNewsItem[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        items.push(...outcome.value);
      }
    }
    return items;
  }

  private async fetchSingleFeed(
    feed: RssFeedDefinition,
    parentSignal?: AbortSignal,
  ): Promise<RawNewsItem[]> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeoutSignal])
      : timeoutSignal;

    const userAgent = feed.requiresSecUserAgent
      ? this.config.providers.secEdgarUserAgent
      : 'Mozilla/5.0 (compatible; MeridianResearchBot/1.0; +https://meridian-research.example)';

    try {
      const response = await this.fetchImpl(feed.url, {
        method: 'GET',
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9',
        },
        signal,
      });

      if (!response.ok) {
        return [];
      }

      const xml = await response.text();
      return parseFeedXml(xml, feed.source, { isFiling: feed.isFiling });
    } catch {
      return [];
    }
  }
}
