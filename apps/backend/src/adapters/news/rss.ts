import { XMLParser } from 'fast-xml-parser';
import {
  ALL_SYMBOLS,
  ENTITY_GRAPH,
  TOP_12_BELLWETHERS,
  getTickerProfile,
  normalizeTickerSymbol,
  type CustomWatchTopic,
} from '@meridian/shared';
import type {
  FeedEtagCacheProvider,
  FeedEtagRecord,
  NewsAdapterConfigLike,
  NewsFetchOptions,
  NewsSourceAdapter,
  RawNewsItem,
} from './types.js';

export interface RssFeedDefinition {
  source: string;
  url: string;
  isFiling?: boolean;
  requiresSecUserAgent?: boolean;
  hintedTickers?: string[];
  tier?: 'tier1_tracked' | 'tier2_broad';
}

export const DEFAULT_RSS_FEEDS: readonly RssFeedDefinition[] = [
  {
    source: 'SEC EDGAR 8-K',
    url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=40&output=atom',
    isFiling: true,
    requiresSecUserAgent: true,
    tier: 'tier1_tracked',
  },
  {
    source: 'CNBC',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114',
    tier: 'tier2_broad',
  },
  {
    source: 'CNBC Markets',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
    tier: 'tier2_broad',
  },
  {
    source: 'Yahoo Finance',
    url: 'https://finance.yahoo.com/news/rssindex',
    tier: 'tier2_broad',
  },
  {
    source: 'MarketWatch',
    url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories',
    tier: 'tier2_broad',
  },
  {
    source: 'GlobeNewswire',
    url: 'https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20about%20Public%20Companies',
    tier: 'tier2_broad',
  },
  {
    source: 'PR Newswire',
    url: 'https://www.prnewswire.com/rss/news-releases-list.rss',
    tier: 'tier2_broad',
  },
];

const CIK_TO_SYMBOL = new Map<string, string>(
  ALL_SYMBOLS.filter(
    (item) => !item.isBenchmark && item.cik !== '0000000000',
  ).map((item) => [item.cik.padStart(10, '0'), normalizeTickerSymbol(item.symbol)]),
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
      .replace(
        /&(amp|lt|gt|quot|#39|apos|nbsp|mdash|ndash|rsquo|lsquo|rdquo|ldquo|hellip);/gi,
        (m) => {
          return HTML_ENTITY_MAP[m.toLowerCase()] ?? m;
        },
      )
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
    if (
      typeof candidate === 'string' &&
      /^https?:\/\//i.test(candidate.trim())
    ) {
      return candidate.trim();
    }
    if (candidate && typeof candidate === 'object') {
      const rec = candidate as Record<string, unknown>;
      const rel = typeof rec['@_rel'] === 'string' ? rec['@_rel'] : 'alternate';
      const href =
        typeof rec['@_href'] === 'string' ? rec['@_href'].trim() : '';
      if (
        href &&
        /^https?:\/\//i.test(href) &&
        (rel === 'alternate' || !rel)
      ) {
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
  const mediaContent =
    item['media:content'] ?? item['media:thumbnail'] ?? item.enclosure;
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

/**
 * Extract official SEC Form 8-K Item numbers (e.g., 1.01, 1.05, 2.02, 4.02, 5.02, 7.01, 8.01)
 * from an 8-K Atom title/summary string.
 */
export function extractSec8kItemCodes(text: string): string[] {
  if (!text) return [];
  const codes = new Set<string>();
  const itemMatches = text.matchAll(/\b(?:Items?|ITEM)\s+(\d\.\d{2})\b/gi);
  for (const m of itemMatches) {
    if (m[1]) codes.add(m[1]);
  }
  // Also scan comma-separated lists following "Item" or "Items:" e.g. "Items 2.02, 5.02 and 9.01"
  const listMatches = text.matchAll(
    /\b(?:Items?)\s*[:\-]?\s*(\d\.\d{2}(?:\s*(?:,|and|&)\s*\d\.\d{2})+)/gi,
  );
  for (const m of listMatches) {
    const inner = m[1] ?? '';
    for (const c of inner.matchAll(/\b(\d\.\d{2})\b/g)) {
      if (c[1]) codes.add(c[1]);
    }
  }
  return Array.from(codes);
}

function extractSecCikAndTickers(
  text: string,
  url: string,
): {
  cik?: string;
  hintedTickers?: string[];
  secItemCodes?: string[];
} {
  const combined = `${text} ${url}`;
  const secItemCodes = extractSec8kItemCodes(text);
  const cikMatch =
    combined.match(/\b(\d{10})\b/) ??
    combined.match(/CIK[=:/]?(\d{6,10})/i) ??
    url.match(/\/data\/(\d{6,10})\//i);
  if (!cikMatch?.[1]) {
    return secItemCodes.length > 0 ? { secItemCodes } : {};
  }
  const padded = cikMatch[1].padStart(10, '0');
  const symbol = CIK_TO_SYMBOL.get(padded);
  return {
    cik: padded,
    hintedTickers: symbol ? [symbol] : undefined,
    secItemCodes: secItemCodes.length > 0 ? secItemCodes : undefined,
  };
}

/**
 * Dynamically generate compact batched Google News RSS feeds (3-4 tickers + their
 * primary C-suite executives from `ENTITY_GRAPH` per URL) for the owner's active universe.
 */
export function buildGoogleNewsRssFeeds(
  symbols: readonly string[] = TOP_12_BELLWETHERS,
  customTopics: readonly CustomWatchTopic[] = [],
  options: { windowHours?: number; groupSize?: number } = {},
): RssFeedDefinition[] {
  const windowHours = options.windowHours ?? 6;
  const groupSize = Math.max(1, Math.min(4, options.groupSize ?? 3));

  const uniqueSymbols = Array.from(
    new Set(
      (symbols.length > 0 ? symbols : TOP_12_BELLWETHERS)
        .map((s) => normalizeTickerSymbol(s))
        .filter((s) => s.length > 0 && !s.startsWith('^')),
    ),
  );

  const feeds: RssFeedDefinition[] = [];

  for (let i = 0; i < uniqueSymbols.length; i += groupSize) {
    const batch = uniqueSymbols.slice(i, i + groupSize);
    const clauses: string[] = [];

    for (const sym of batch) {
      const terms = new Set<string>([sym]);
      const profile = getTickerProfile(sym);
      if (profile) {
        const cleanName = profile.name
          .replace(
            /,?\s+(?:Inc\.?|Corporation|Corp\.?|Company|Co\.?|plc|Limited|Group|Incorporated)\s*$/i,
            '',
          )
          .trim();
        if (cleanName) {
          terms.add(`"${cleanName}"`);
        }
      }
      // Include primary C-suite executive(s) for this ticker from ENTITY_GRAPH
      const execs = ENTITY_GRAPH.executives.filter((e) =>
        e.tickers.some((t) => normalizeTickerSymbol(t) === sym),
      );
      for (const exec of execs.slice(0, 2)) {
        terms.add(`"${exec.name}"`);
      }
      clauses.push(...terms);
    }

    const query = `(${clauses.join(' OR ')}) when:${windowHours}h`;
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;

    feeds.push({
      source: 'Google News',
      url,
      hintedTickers: batch,
      tier: 'tier1_tracked',
    });
  }

  // Also include enabled custom watch topics (grouped up to 3 topics per query)
  const enabledTopics = customTopics.filter(
    (t) => t.enabled && t.query.trim().length > 0,
  );
  for (let i = 0; i < enabledTopics.length; i += 3) {
    const batch = enabledTopics.slice(i, i + 3);
    const clauses = batch.map((t) => `"${t.query.trim().replace(/"/g, '')}"`);
    const hinted = Array.from(
      new Set(
        batch.flatMap((t) =>
          t.linkedTickers.map((sym) => normalizeTickerSymbol(sym)),
        ),
      ),
    );
    const query = `(${clauses.join(' OR ')}) when:${windowHours}h`;
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;

    feeds.push({
      source: 'Google News',
      url,
      hintedTickers: hinted.length > 0 ? hinted : undefined,
      tier: 'tier1_tracked',
    });
  }

  return feeds;
}

/**
 * Build a targeted single-ticker Google News RSS feed for out-of-band intraday anomaly sweeps.
 */
export function buildTargetedTickerGoogleNewsFeed(
  symbol: string,
  windowHours = 2,
): RssFeedDefinition {
  const cleanSym = normalizeTickerSymbol(symbol);
  const feedList = buildGoogleNewsRssFeeds([cleanSym], [], {
    windowHours,
    groupSize: 1,
  });
  return (
    feedList[0] ?? {
      source: 'Google News',
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(`${cleanSym} when:${windowHours}h`)}&hl=en-US&gl=US&ceid=US:en`,
      hintedTickers: [cleanSym],
      tier: 'tier1_tracked',
    }
  );
}

/**
 * Build Yahoo Finance per-ticker headline RSS feeds (batches up to 20 symbols per HTTP request).
 */
export function buildYahooTickerRssFeeds(
  symbols: readonly string[] = TOP_12_BELLWETHERS,
): RssFeedDefinition[] {
  const uniqueSymbols = Array.from(
    new Set(
      (symbols.length > 0 ? symbols : TOP_12_BELLWETHERS)
        .map((s) => normalizeTickerSymbol(s))
        .filter((s) => s.length > 0 && !s.startsWith('^')),
    ),
  );

  const feeds: RssFeedDefinition[] = [];
  const batchSize = 20;

  for (let i = 0; i < uniqueSymbols.length; i += batchSize) {
    const batch = uniqueSymbols.slice(i, i + batchSize);
    const url = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(batch.join(','))}&region=US&lang=en-US`;
    feeds.push({
      source: 'Yahoo Finance',
      url,
      hintedTickers: batch,
      tier: 'tier1_tracked',
    });
  }

  return feeds;
}

/**
 * Parse RSS 2.0 or Atom XML into normalized RawNewsItem entries using ONLY
 * headlines, short snippets, and canonical source links (never scraping bodies).
 */
export function parseFeedXml(
  xml: string,
  sourceName: string,
  options: {
    isFiling?: boolean;
    hintedTickers?: string[];
    feedTier?: 'tier1_tracked' | 'tier2_broad';
  } = {},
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
  const rssItems = asArray(
    channel?.item as Record<string, unknown> | Record<string, unknown>[],
  );
  for (const item of rssItems) {
    if (!item || typeof item !== 'object') continue;
    let title = stripHtmlAndEntities(extractText(item.title), 220);
    const link =
      extractText(item.link).trim() || extractText(item.guid).trim();
    if (!title || !/^https?:\/\//i.test(link)) continue;

    // Extract publisher attribution on Google News RSS items (<source>Reuters</source> or " - Reuters")
    let effectiveSource = sourceName;
    const itemSourceText = stripHtmlAndEntities(extractText(item.source), 64);
    if (itemSourceText) {
      effectiveSource = itemSourceText;
      const suffix = ` - ${itemSourceText}`;
      if (title.endsWith(suffix)) {
        title = title.slice(0, title.length - suffix.length).trim();
      }
    }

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

    const mergedHints = Array.from(
      new Set([
        ...(secInfo.hintedTickers ?? []),
        ...(options.hintedTickers && options.hintedTickers.length === 1
          ? options.hintedTickers
          : []),
      ]),
    );

    results.push({
      title,
      snippet,
      url: link,
      source: effectiveSource,
      publishedAt,
      imageUrl: extractImageUrl(item),
      isFiling: options.isFiling,
      cik: secInfo.cik,
      secItemCodes: secInfo.secItemCodes,
      hintedTickers: mergedHints.length > 0 ? mergedHints : undefined,
      feedTier: options.feedTier,
    });
  }

  // Atom format: <feed><entry>... (e.g., SEC EDGAR 8-K Atom feed)
  const feed = parsed.feed as Record<string, unknown> | undefined;
  const entries = asArray(
    feed?.entry as Record<string, unknown> | Record<string, unknown>[],
  );
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const title = stripHtmlAndEntities(extractText(entry.title), 220);
    const link = extractAtomLink(entry.link);
    if (!title || !/^https?:\/\//i.test(link)) continue;

    const rawSnippet =
      extractText(entry.summary) || extractText(entry.content);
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
      feedTier: options.feedTier,
    });
  }

  return results;
}

export interface RssAdapterOptions {
  feeds?: readonly RssFeedDefinition[];
  includeDynamicTrackedFeeds?: boolean;
  etagCache?: FeedEtagCacheProvider;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const MAX_MEMORY_ETAG_ENTRIES = 200;

export class RssNewsAdapter implements NewsSourceAdapter {
  readonly name = 'rss';
  private readonly config: NewsAdapterConfigLike;
  private readonly feeds: readonly RssFeedDefinition[];
  private readonly includeDynamicTrackedFeeds: boolean;
  private readonly etagCache?: FeedEtagCacheProvider;
  private readonly memoryEtagCache = new Map<string, FeedEtagRecord>();
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private notModifiedCount = 0;

  constructor(config: NewsAdapterConfigLike, options: RssAdapterOptions = {}) {
    this.config = config;
    this.feeds = options.feeds ?? DEFAULT_RSS_FEEDS;
    this.includeDynamicTrackedFeeds =
      options.includeDynamicTrackedFeeds ?? options.feeds === undefined;
    this.etagCache = options.etagCache;
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private setMemoryEtag(feedUrl: string, record: FeedEtagRecord): void {
    if (this.memoryEtagCache.has(feedUrl)) {
      this.memoryEtagCache.delete(feedUrl);
    } else if (this.memoryEtagCache.size >= MAX_MEMORY_ETAG_ENTRIES) {
      const oldestKey = this.memoryEtagCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.memoryEtagCache.delete(oldestKey);
      }
    }
    this.memoryEtagCache.set(feedUrl, record);
  }

  isEnabled(): boolean {
    return this.feeds.length > 0 || this.includeDynamicTrackedFeeds;
  }

  getNotModifiedCount(): number {
    return this.notModifiedCount;
  }

  private async getCachedEtag(feedUrl: string): Promise<FeedEtagRecord | null> {
    if (this.etagCache) {
      try {
        const stored = await this.etagCache.getFeedEtag(feedUrl);
        if (stored) {
          this.setMemoryEtag(feedUrl, stored);
          return stored;
        }
      } catch {
        // Fallback to in-memory map
      }
    }
    const existing = this.memoryEtagCache.get(feedUrl);
    if (existing) {
      this.setMemoryEtag(feedUrl, existing);
      return existing;
    }
    return null;
  }

  private async saveCachedEtag(record: FeedEtagRecord): Promise<void> {
    this.setMemoryEtag(record.feedUrl, record);
    if (this.etagCache) {
      try {
        await this.etagCache.upsertFeedEtag(record);
      } catch {
        // Ignore storage write errors
      }
    }
  }

  async fetchNews(options: NewsFetchOptions = {}): Promise<RawNewsItem[]> {
    const activeFeeds: RssFeedDefinition[] = [...this.feeds];

    if (this.includeDynamicTrackedFeeds) {
      const trackedSymbols =
        options.symbols && options.symbols.length > 0
          ? options.symbols
          : TOP_12_BELLWETHERS;
      activeFeeds.push(
        ...buildGoogleNewsRssFeeds(trackedSymbols, options.customTopics ?? []),
        ...buildYahooTickerRssFeeds(trackedSymbols),
      );
    }

    const filteredFeeds =
      options.tier && options.tier !== 'all'
        ? activeFeeds.filter((f) => (f.tier ?? 'tier2_broad') === options.tier)
        : activeFeeds;

    const settled = await Promise.allSettled(
      filteredFeeds.map((feed) => this.fetchSingleFeed(feed, options.signal)),
    );

    const items: RawNewsItem[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        items.push(...outcome.value);
      }
    }
    return items;
  }

  async fetchSingleFeed(
    feed: RssFeedDefinition,
    parentSignal?: AbortSignal,
  ): Promise<RawNewsItem[]> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, timeoutSignal])
      : timeoutSignal;

    const secUserAgent =
      this.config.secUserAgent ??
      this.config.providers?.secEdgarUserAgent ??
      'MeridianPersonalServer/2.0 (contact@meridian-research.example)';

    const userAgent = feed.requiresSecUserAgent
      ? secUserAgent
      : 'Mozilla/5.0 (compatible; MeridianPersonalServer/2.0)';

    const cachedEtag = await this.getCachedEtag(feed.url);
    const headers: Record<string, string> = {
      'User-Agent': userAgent,
      Accept:
        'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9',
    };

    if (cachedEtag?.etag) {
      headers['If-None-Match'] = cachedEtag.etag;
    }
    if (cachedEtag?.lastModified) {
      headers['If-Modified-Since'] = cachedEtag.lastModified;
    }

    const nowIso = new Date().toISOString();

    try {
      const response = await this.fetchImpl(feed.url, {
        method: 'GET',
        headers,
        signal,
      });

      // HTTP 304 Not Modified -> 0 bytes XML parsed!
      if (response.status === 304) {
        this.notModifiedCount += 1;
        await this.saveCachedEtag({
          feedUrl: feed.url,
          etag: cachedEtag?.etag ?? null,
          lastModified: cachedEtag?.lastModified ?? null,
          lastCheckedAt: nowIso,
          consecutiveErrors: 0,
        });
        return [];
      }

      if (!response.ok) {
        await this.saveCachedEtag({
          feedUrl: feed.url,
          etag: cachedEtag?.etag ?? null,
          lastModified: cachedEtag?.lastModified ?? null,
          lastCheckedAt: nowIso,
          consecutiveErrors: (cachedEtag?.consecutiveErrors ?? 0) + 1,
        });
        return [];
      }

      const newEtag = response.headers?.get?.('etag') ?? cachedEtag?.etag ?? null;
      const newLastModified =
        response.headers?.get?.('last-modified') ??
        cachedEtag?.lastModified ??
        null;

      await this.saveCachedEtag({
        feedUrl: feed.url,
        etag: newEtag,
        lastModified: newLastModified,
        lastCheckedAt: nowIso,
        consecutiveErrors: 0,
      });

      const xml = await response.text();
      return parseFeedXml(xml, feed.source, {
        isFiling: feed.isFiling,
        hintedTickers: feed.hintedTickers,
        feedTier: feed.tier,
      });
    } catch {
      await this.saveCachedEtag({
        feedUrl: feed.url,
        etag: cachedEtag?.etag ?? null,
        lastModified: cachedEtag?.lastModified ?? null,
        lastCheckedAt: nowIso,
        consecutiveErrors: (cachedEtag?.consecutiveErrors ?? 0) + 1,
      });
      return [];
    }
  }
}
