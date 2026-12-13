import { parseFeed } from 'feedsmith';
import { Agent, fetch as undiciFetch, type Response as UndiciResponse } from 'undici';
import type {
  FeedCircuitState,
  FeedCircuitStatus,
  SourceTier,
} from '@meridian/shared';
import type {
  FeedSourceRow,
  NewsEngineRepo,
} from '../../storage/repos/newsEngineRepo.js';
import {
  createSafeLookup,
  validateOutboundUrl,
  type FetchLikeResponse,
} from '../extract/safeExtractor.js';

export const GDELT_SOURCE_ID = 'gdelt-doc';
export const GDELT_FALLBACK_URL =
  'https://data.gdeltproject.org/gdeltv2/lastupdate.txt';
export const GNEWS_DECODE_PROVIDER = 'gnews_decode';
export const GNEWS_DECODE_HOURLY_CAP = 20;

const DEFAULT_FAILURE_THRESHOLD = 3;
const GDELT_FAILURE_THRESHOLD = 2;
const DEFAULT_CIRCUIT_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
const GDELT_CIRCUIT_COOLDOWN_MS = 60 * 60 * 1000; // 60 minutes
const FEED_FETCH_TIMEOUT_MS = 10_000;
const POLLER_TICK_MS = 30_000;

const DOCTYPE_INTERNAL_SUBSET_RE = /<!DOCTYPE\s+[^>[]*\[[\s\S]*?\]\s*>/gi;
const DOCTYPE_SIMPLE_RE = /<!DOCTYPE\s+[^>]*>/gi;
const HTML_TAG_RE = /<[^>]+>/g;
const WHITESPACE_RE = /\s+/g;

const WIRE_PATTERNS: ReadonlyArray<{ tag: string; re: RegExp }> = [
  { tag: 'NEWSFILE', re: /\b(?:newsfile|tmx\s+newsfile)\b/i },
  { tag: 'GLOBENEWSWIRE', re: /\bglobenewswire\b/i },
  { tag: 'PR_NEWSWIRE', re: /\b(?:pr\s*newswire|cnw\s+group|cision)\b/i },
  { tag: 'BUSINESS_WIRE', re: /\bbusiness\s*wire\b/i },
  { tag: 'ACCESSWIRE', re: /\baccesswire\b/i },
];

// Dedicated undici Agent for feed polling (never mutates global dispatcher)
const POLLER_AGENT = new Agent({
  connect: {
    lookup: createSafeLookup(),
    autoSelectFamily: true,
    timeout: FEED_FETCH_TIMEOUT_MS,
  },
  connections: 16,
  pipelining: 1,
});

// ---------------------------------------------------------------------------
// Default US + CA + Macro Feed Registry
// ---------------------------------------------------------------------------

function makeFeedRow(input: {
  id: string;
  name: string;
  url: string;
  tier: SourceTier;
  domain: string;
  pollIntervalSec: number;
  enabled?: boolean;
}): FeedSourceRow {
  return {
    id: input.id,
    name: input.name,
    url: input.url,
    tier: input.tier,
    domain: input.domain,
    pollIntervalSec: input.pollIntervalSec,
    etag: null,
    lastModified: null,
    lastPolledAt: null,
    lastSuccessAt: null,
    circuitState: 'CLOSED',
    consecutiveFailures: 0,
    circuitOpenUntil: null,
    enabled: input.enabled ?? true,
  };
}

export const DEFAULT_ENGINE_FEEDS: readonly FeedSourceRow[] = [
  makeFeedRow({
    id: 'sec-edgar-8k',
    name: 'SEC EDGAR 8-K Atom Firehose',
    url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&CIK=&type=8-K&company=&dateb=&owner=include&start=0&count=40&output=atom',
    tier: 'PRIMARY_REGULATORY',
    domain: 'sec.gov',
    pollIntervalSec: 120,
  }),
  makeFeedRow({
    id: 'nasdaq-halts',
    name: 'Nasdaq Trader Trade Halts',
    url: 'https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts',
    tier: 'PRIMARY_REGULATORY',
    domain: 'nasdaqtrader.com',
    pollIntervalSec: 60,
  }),
  makeFeedRow({
    id: 'newsfile-latest',
    name: 'TMX Newsfile Canada',
    url: 'https://www.newsfilecorp.com/rss/Last25Stories',
    tier: 'ISSUER_WIRE',
    domain: 'newsfilecorp.com',
    pollIntervalSec: 120,
  }),
  makeFeedRow({
    id: 'globenewswire-ca',
    name: 'GlobeNewswire Canada',
    url: 'https://www.globenewswire.com/RssFeed/country/Canada/feedTitle/GlobeNewswire%20-%20News%20from%20Canada',
    tier: 'ISSUER_WIRE',
    domain: 'globenewswire.com',
    pollIntervalSec: 120,
  }),
  makeFeedRow({
    id: 'prn-cnw',
    name: 'PR Newswire / CNW',
    url: 'https://www.prnewswire.com/rss/news-releases-list.rss',
    tier: 'ISSUER_WIRE',
    domain: 'prnewswire.com',
    pollIntervalSec: 120,
  }),
  makeFeedRow({
    id: 'ciro-halts',
    name: 'CIRO Halts & Resumptions',
    url: 'https://www.ciro.ca/newsroom/halts-and-resumptions',
    tier: 'PRIMARY_REGULATORY',
    domain: 'ciro.ca',
    pollIntervalSec: 180,
  }),
  makeFeedRow({
    id: 'fed-press',
    name: 'Federal Reserve Press Releases',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml',
    tier: 'PRIMARY_REGULATORY',
    domain: 'federalreserve.gov',
    pollIntervalSec: 300,
  }),
  makeFeedRow({
    id: 'boc-press',
    name: 'Bank of Canada Press Releases',
    url: 'https://www.bankofcanada.ca/content_type/press-releases/feed/',
    tier: 'PRIMARY_REGULATORY',
    domain: 'bankofcanada.ca',
    pollIntervalSec: 300,
  }),
  makeFeedRow({
    id: 'ecb-press',
    name: 'European Central Bank Press',
    url: 'https://www.ecb.europa.eu/rss/press.html',
    tier: 'PRIMARY_REGULATORY',
    domain: 'ecb.europa.eu',
    pollIntervalSec: 300,
  }),
  makeFeedRow({
    id: 'bbc-business',
    name: 'BBC Business',
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    tier: 'EDITORIAL_T1',
    domain: 'bbc.co.uk',
    pollIntervalSec: 180,
  }),
  makeFeedRow({
    id: 'reuters-ap-syndication',
    name: 'Reuters / AP Business Wire',
    url: 'https://www.reutersagency.com/feed/?best-topics=business-finance&post_type=best',
    tier: 'EDITORIAL_T1',
    domain: 'reuters.com',
    pollIntervalSec: 180,
  }),
  makeFeedRow({
    id: 'wsj-markets',
    name: 'WSJ Markets RSS (Stub-Only)',
    url: 'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain',
    tier: 'EDITORIAL_T1',
    domain: 'wsj.com',
    pollIntervalSec: 300,
  }),
  makeFeedRow({
    id: GDELT_SOURCE_ID,
    name: 'GDELT DOC 2.0',
    url: 'https://api.gdeltproject.org/api/v2/doc/doc?query=(earnings%20OR%20acquisition%20OR%20sec%20OR%20tariff%20OR%20bank)&mode=ArtList&maxrecords=30&format=json',
    tier: 'SECONDARY_TRADE',
    domain: 'gdeltproject.org',
    pollIntervalSec: 900,
  }),
  makeFeedRow({
    id: 'gnews-finance',
    name: 'Google News Business RSS',
    url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en',
    tier: 'SECONDARY_TRADE',
    domain: 'news.google.com',
    pollIntervalSec: 300,
  }),
  makeFeedRow({
    id: 'finnhub-news',
    name: 'Finnhub Market News',
    url: 'https://finnhub.io/api/v1/news?category=general',
    tier: 'SECONDARY_TRADE',
    domain: 'finnhub.io',
    pollIntervalSec: 120,
    enabled: false,
  }),
];

// ---------------------------------------------------------------------------
// Token Bucket Rate Limiter (SEC <= 5 req/s, Finnhub <= 55 req/min)
// ---------------------------------------------------------------------------

class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerMs: number,
  ) {
    this.tokens = capacity;
    this.lastRefillMs = Date.now();
  }

  tryConsume(nowMs = Date.now()): boolean {
    const elapsed = Math.max(0, nowMs - this.lastRefillMs);
    this.tokens = Math.min(
      this.capacity,
      this.tokens + elapsed * this.refillPerMs,
    );
    this.lastRefillMs = nowMs;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// XML DOCTYPE Stripping & Safe Feed Parsing
// ---------------------------------------------------------------------------

export function stripXmlDoctype(xml: string): string {
  return xml
    .replace(DOCTYPE_INTERNAL_SUBSET_RE, '')
    .replace(DOCTYPE_SIMPLE_RE, '');
}

export interface PolledFeedItem {
  title: string;
  url: string;
  publishedAt: string;
  excerpt: string;
  wireOriginTag: string | null;
  sourceId: string;
  sourceName: string;
  domain: string;
  tier: SourceTier;
}

export interface ParseFeedMeta {
  sourceId?: string;
  sourceName?: string;
  domain?: string;
  tier?: SourceTier;
}

function cleanTextSnippet(raw: string | undefined | null, maxLen = 400): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(HTML_TAG_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3).trimEnd()}...`;
}

function normalizeIsoDate(raw: unknown, fallbackNowMs: number): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  return new Date(fallbackNowMs).toISOString();
}

function detectWireOriginTag(
  sourceId: string,
  domain: string,
  title: string,
  excerpt: string,
): string | null {
  if (sourceId === 'sec-edgar-8k' || domain === 'sec.gov') return 'SEC_EDGAR';
  if (sourceId === 'nasdaq-halts') return 'NASDAQ_HALTS';
  if (sourceId === 'ciro-halts') return 'CIRO_HALTS';
  if (sourceId === 'newsfile-latest' || domain.includes('newsfilecorp.com')) {
    return 'NEWSFILE';
  }
  if (sourceId === 'globenewswire-ca' || domain.includes('globenewswire.com')) {
    return 'GLOBENEWSWIRE';
  }
  if (sourceId === 'prn-cnw' || domain.includes('prnewswire.com')) {
    return 'PR_NEWSWIRE';
  }

  const combined = `${title} ${excerpt}`;
  for (const entry of WIRE_PATTERNS) {
    if (entry.re.test(combined)) {
      return entry.tag;
    }
  }
  return null;
}

function extractDomainFromUrl(rawUrl: string, fallback: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return fallback;
  }
}

export function parseFeedSafe(
  rawBody: string,
  meta: ParseFeedMeta = {},
): PolledFeedItem[] {
  const cleaned = stripXmlDoctype(rawBody).trim();
  if (!cleaned) return [];

  const parsed = parseFeed(cleaned);
  const nowMs = Date.now();
  const sourceId = meta.sourceId ?? 'unknown';
  const sourceName = meta.sourceName ?? sourceId;
  const fallbackDomain = meta.domain ?? '';
  const tier: SourceTier = meta.tier ?? 'SECONDARY_TRADE';
  const results: PolledFeedItem[] = [];

  if (parsed.format === 'rss') {
    for (const item of parsed.feed.items ?? []) {
      const title = cleanTextSnippet(item.title, 280);
      const url = (item.link ?? item.guid?.value ?? '').trim();
      if (!title || !url) continue;
      const excerpt = cleanTextSnippet(
        item.description ?? item.content?.encoded ?? '',
      );
      const domain = fallbackDomain || extractDomainFromUrl(url, '');
      results.push({
        title,
        url,
        publishedAt: normalizeIsoDate(
          item.pubDate ?? item.dc?.dates?.[0] ?? item.dcterms?.created,
          nowMs,
        ),
        excerpt,
        wireOriginTag: detectWireOriginTag(sourceId, domain, title, excerpt),
        sourceId,
        sourceName,
        domain,
        tier,
      });
    }
  } else if (parsed.format === 'atom') {
    for (const entry of parsed.feed.entries ?? []) {
      const title = cleanTextSnippet(
        typeof entry.title === 'string' ? entry.title : entry.title?.value,
        280,
      );
      const preferredLink =
        entry.links?.find((l) => l.rel === 'alternate' && l.href) ??
        entry.links?.find((l) => Boolean(l.href));
      const url = (preferredLink?.href ?? entry.id ?? '').trim();
      if (!title || !url) continue;
      const rawSummary =
        typeof entry.summary === 'string'
          ? entry.summary
          : entry.summary?.value;
      const rawContent =
        typeof entry.content === 'string'
          ? entry.content
          : entry.content?.value;
      const excerpt = cleanTextSnippet(rawSummary ?? rawContent ?? '');
      const domain = fallbackDomain || extractDomainFromUrl(url, '');
      results.push({
        title,
        url,
        publishedAt: normalizeIsoDate(
          entry.published ?? entry.updated,
          nowMs,
        ),
        excerpt,
        wireOriginTag: detectWireOriginTag(sourceId, domain, title, excerpt),
        sourceId,
        sourceName,
        domain,
        tier,
      });
    }
  } else if (parsed.format === 'rdf') {
    for (const item of parsed.feed.items ?? []) {
      const title = cleanTextSnippet(item.title, 280);
      const url = (item.link ?? '').trim();
      if (!title || !url) continue;
      const excerpt = cleanTextSnippet(
        item.description ?? item.content?.encoded ?? '',
      );
      const domain = fallbackDomain || extractDomainFromUrl(url, '');
      results.push({
        title,
        url,
        publishedAt: normalizeIsoDate(
          item.dc?.dates?.[0] ?? item.dcterms?.created,
          nowMs,
        ),
        excerpt,
        wireOriginTag: detectWireOriginTag(sourceId, domain, title, excerpt),
        sourceId,
        sourceName,
        domain,
        tier,
      });
    }
  } else if (parsed.format === 'json') {
    for (const item of parsed.feed.items ?? []) {
      const title = cleanTextSnippet(item.title, 280);
      const url = (item.url ?? item.external_url ?? '').trim();
      if (!title || !url) continue;
      const excerpt = cleanTextSnippet(
        item.summary ?? item.content_text ?? item.content_html ?? '',
      );
      const domain = fallbackDomain || extractDomainFromUrl(url, '');
      results.push({
        title,
        url,
        publishedAt: normalizeIsoDate(
          item.date_published ?? item.date_modified,
          nowMs,
        ),
        excerpt,
        wireOriginTag: detectWireOriginTag(sourceId, domain, title, excerpt),
        sourceId,
        sourceName,
        domain,
        tier,
      });
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// GDELT DOC 2.0 & Finnhub JSON Parsers
// ---------------------------------------------------------------------------

function parseGdeltJson(
  rawBody: string,
  source: FeedSourceRow,
  nowMs: number,
): PolledFeedItem[] {
  const parsed = JSON.parse(rawBody) as {
    articles?: Array<{
      title?: string;
      url?: string;
      seendate?: string;
      domain?: string;
    }>;
  };
  const items: PolledFeedItem[] = [];
  for (const art of parsed.articles ?? []) {
    const title = cleanTextSnippet(art.title, 280);
    const url = (art.url ?? '').trim();
    if (!title || !url) continue;
    const domain =
      art.domain?.toLowerCase() || extractDomainFromUrl(url, source.domain);
    items.push({
      title,
      url,
      publishedAt: normalizeIsoDate(art.seendate, nowMs),
      excerpt: title,
      wireOriginTag: detectWireOriginTag(source.id, domain, title, ''),
      sourceId: source.id,
      sourceName: source.name,
      domain,
      tier: source.tier,
    });
  }
  return items;
}

function parseFinnhubJson(
  rawBody: string,
  source: FeedSourceRow,
  nowMs: number,
): PolledFeedItem[] {
  const parsed = JSON.parse(rawBody) as Array<{
    headline?: string;
    url?: string;
    summary?: string;
    datetime?: number;
    source?: string;
  }>;
  if (!Array.isArray(parsed)) return [];
  const items: PolledFeedItem[] = [];
  for (const entry of parsed) {
    const title = cleanTextSnippet(entry.headline, 280);
    const url = (entry.url ?? '').trim();
    if (!title || !url) continue;
    const excerpt = cleanTextSnippet(entry.summary ?? '');
    const domain = extractDomainFromUrl(url, source.domain);
    items.push({
      title,
      url,
      publishedAt: normalizeIsoDate(entry.datetime, nowMs),
      excerpt,
      wireOriginTag: detectWireOriginTag(source.id, domain, title, excerpt),
      sourceId: source.id,
      sourceName: entry.source?.trim() || source.name,
      domain,
      tier: source.tier,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Google News Decode Hourly Cap (20/hour in api_quota_ledger)
// ---------------------------------------------------------------------------

function formatUtcHourWindow(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 13); // YYYY-MM-DDTHH
}

export function canDecodeGoogleNewsUrl(
  repo: Pick<NewsEngineRepo, 'getQuotaCount'>,
  nowMs = Date.now(),
): boolean {
  const windowKey = formatUtcHourWindow(nowMs);
  return repo.getQuotaCount(GNEWS_DECODE_PROVIDER, windowKey) < GNEWS_DECODE_HOURLY_CAP;
}

export function consumeGoogleNewsDecodeQuota(
  repo: Pick<NewsEngineRepo, 'getQuotaCount' | 'incrementQuotaLedger'>,
  nowMs = Date.now(),
): boolean {
  const windowKey = formatUtcHourWindow(nowMs);
  if (repo.getQuotaCount(GNEWS_DECODE_PROVIDER, windowKey) >= GNEWS_DECODE_HOURLY_CAP) {
    return false;
  }
  repo.incrementQuotaLedger(GNEWS_DECODE_PROVIDER, windowKey, false);
  return true;
}

// ---------------------------------------------------------------------------
// Per-source Circuit Breaker FSM (CLOSED -> OPEN -> HALF_OPEN -> CLOSED)
// ---------------------------------------------------------------------------

export interface CircuitTransitionResult {
  circuitState: FeedCircuitState;
  consecutiveFailures: number;
  circuitOpenUntil: number | null;
  transitioned: boolean;
}

export function getCircuitThresholds(sourceId: string): {
  failureThreshold: number;
  cooldownMs: number;
} {
  if (sourceId === GDELT_SOURCE_ID) {
    return {
      failureThreshold: GDELT_FAILURE_THRESHOLD,
      cooldownMs: GDELT_CIRCUIT_COOLDOWN_MS,
    };
  }
  return {
    failureThreshold: DEFAULT_FAILURE_THRESHOLD,
    cooldownMs: DEFAULT_CIRCUIT_COOLDOWN_MS,
  };
}

export function evaluateCircuitBeforePoll(
  source: Pick<FeedSourceRow, 'circuitState' | 'circuitOpenUntil'>,
  nowMs: number,
): { shouldPoll: boolean; effectiveState: FeedCircuitState } {
  if (source.circuitState === 'OPEN') {
    if (source.circuitOpenUntil !== null && nowMs < source.circuitOpenUntil) {
      return { shouldPoll: false, effectiveState: 'OPEN' };
    }
    return { shouldPoll: true, effectiveState: 'HALF_OPEN' };
  }
  return { shouldPoll: true, effectiveState: source.circuitState };
}

export function evaluateCircuitAfterPoll(input: {
  sourceId: string;
  previousState: FeedCircuitState;
  effectiveState: FeedCircuitState;
  consecutiveFailures: number;
  succeeded: boolean;
  nowMs: number;
}): CircuitTransitionResult {
  const { failureThreshold, cooldownMs } = getCircuitThresholds(input.sourceId);

  if (input.succeeded) {
    const nextState: FeedCircuitState = 'CLOSED';
    return {
      circuitState: nextState,
      consecutiveFailures: 0,
      circuitOpenUntil: null,
      transitioned: input.previousState !== nextState,
    };
  }

  const nextFailures = input.consecutiveFailures + 1;
  if (
    input.effectiveState === 'HALF_OPEN' ||
    nextFailures >= failureThreshold
  ) {
    const nextState: FeedCircuitState = 'OPEN';
    return {
      circuitState: nextState,
      consecutiveFailures: nextFailures,
      circuitOpenUntil: input.nowMs + cooldownMs,
      transitioned: input.previousState !== nextState,
    };
  }

  return {
    circuitState: 'CLOSED',
    consecutiveFailures: nextFailures,
    circuitOpenUntil: null,
    transitioned: input.previousState !== 'CLOSED',
  };
}

// ---------------------------------------------------------------------------
// Poller Factory
// ---------------------------------------------------------------------------

export type PollerFetchImpl = (
  url: string,
  init: {
    method: 'GET';
    headers: Record<string, string>;
    signal: AbortSignal;
  },
) => Promise<FetchLikeResponse>;

export interface VerificationPollerOptions {
  repo: Pick<
    NewsEngineRepo,
    | 'upsertFeedSource'
    | 'listFeedSources'
    | 'updateFeedCircuitState'
    | 'getFeedCircuits'
    | 'getQuotaCount'
    | 'incrementQuotaLedger'
  >;
  secUserAgent?: string;
  finnhubApiKey?: string | null;
  disableLiveNetwork?: boolean;
  onFeedHealthChange?: (circuits: FeedCircuitStatus[]) => void;
  onItemsIngested?: (items: PolledFeedItem[], source: FeedSourceRow) => Promise<void> | void;
  fetchImpl?: PollerFetchImpl;
  nowFn?: () => number;
}

export interface VerificationPoller {
  seedSources(): void;
  pollDueSources(): Promise<PolledFeedItem[]>;
  getCircuits(): FeedCircuitStatus[];
  start(): void;
  stop(): void;
}

export function createVerificationPoller(
  options: VerificationPollerOptions,
): VerificationPoller {
  const { repo } = options;
  const nowFn = options.nowFn ?? (() => Date.now());
  const secUserAgent =
    options.secUserAgent?.trim() || 'MeridianResearch/2.0 (contact@meridian.local)';
  const finnhubApiKey = options.finnhubApiKey?.trim() || null;

  // Rate limiters: SEC <= 5 req/s, Finnhub <= 55 req/min
  const secBucket = new TokenBucket(5, 5 / 1000);
  const finnhubBucket = new TokenBucket(55, 55 / 60_000);

  let timer: ReturnType<typeof setInterval> | null = null;
  let polling = false;

  function seedSources(): void {
    for (const feed of DEFAULT_ENGINE_FEEDS) {
      const enabled =
        feed.id === 'finnhub-news' ? Boolean(finnhubApiKey) : feed.enabled;
      repo.upsertFeedSource({
        ...feed,
        enabled,
      });
    }
  }

  function getCircuits(): FeedCircuitStatus[] {
    return repo.getFeedCircuits();
  }

  async function fetchFeedResponse(
    source: FeedSourceRow,
    headers: Record<string, string>,
  ): Promise<FetchLikeResponse> {
    const validated = validateOutboundUrl(source.url);
    if (!validated.ok) {
      throw new Error(validated.reason);
    }

    const signal = AbortSignal.timeout(FEED_FETCH_TIMEOUT_MS);
    if (options.fetchImpl) {
      return options.fetchImpl(validated.url.toString(), {
        method: 'GET',
        headers,
        signal,
      });
    }

    const res: UndiciResponse = await undiciFetch(validated.url.toString(), {
      method: 'GET',
      headers,
      signal,
      dispatcher: POLLER_AGENT,
    });
    return res as unknown as FetchLikeResponse;
  }

  async function readResponseText(res: FetchLikeResponse): Promise<string> {
    if (typeof res.text === 'function') {
      return res.text();
    }
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          chunks.push(value);
          total += value.byteLength;
        }
      } finally {
        reader.releaseLock();
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return new TextDecoder('utf-8', { fatal: false }).decode(merged);
    }
    return '';
  }

  async function pollSingleSource(
    source: FeedSourceRow,
    nowMs: number,
  ): Promise<{ items: PolledFeedItem[]; circuitChanged: boolean }> {
    const preCheck = evaluateCircuitBeforePoll(source, nowMs);
    if (!preCheck.shouldPoll) {
      return { items: [], circuitChanged: false };
    }

    // Enforce provider-specific token buckets
    if (source.id === 'sec-edgar-8k' && !secBucket.tryConsume(nowMs)) {
      return { items: [], circuitChanged: false };
    }
    if (source.id === 'finnhub-news') {
      if (!finnhubApiKey || !finnhubBucket.tryConsume(nowMs)) {
        return { items: [], circuitChanged: false };
      }
    }

    const headers: Record<string, string> = {
      'User-Agent':
        source.id === 'sec-edgar-8k'
          ? secUserAgent
          : 'MeridianNewsPoller/2.0 (+https://meridian.local)',
      Accept:
        source.id === GDELT_SOURCE_ID || source.id === 'finnhub-news'
          ? 'application/json'
          : 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.8',
    };

    if (source.etag) {
      headers['If-None-Match'] = source.etag;
    }
    if (source.lastModified) {
      headers['If-Modified-Since'] = source.lastModified;
    }
    if (source.id === 'finnhub-news' && finnhubApiKey) {
      headers['X-Finnhub-Token'] = finnhubApiKey;
    }

    let succeeded = false;
    let items: PolledFeedItem[] = [];
    let nextEtag: string | null = source.etag;
    let nextLastModified: string | null = source.lastModified;

    try {
      const res = await fetchFeedResponse(source, headers);

      if (res.status === 304) {
        succeeded = true;
      } else if (res.status >= 200 && res.status < 300) {
        nextEtag = res.headers.get('etag') ?? source.etag;
        nextLastModified = res.headers.get('last-modified') ?? source.lastModified;
        const bodyText = await readResponseText(res);

        if (source.id === GDELT_SOURCE_ID) {
          const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
          if (!contentType.includes('application/json')) {
            throw new Error(
              `GDELT_NON_JSON_RESPONSE: Expected application/json, received "${contentType || 'unknown'}"`,
            );
          }
          items = parseGdeltJson(bodyText, source, nowMs);
          succeeded = true;
        } else if (source.id === 'finnhub-news') {
          const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
          if (!contentType.includes('application/json')) {
            throw new Error(
              `FINNHUB_NON_JSON_RESPONSE: Expected application/json, received "${contentType || 'unknown'}"`,
            );
          }
          items = parseFinnhubJson(bodyText, source, nowMs);
          succeeded = true;
        } else {
          items = parseFeedSafe(bodyText, {
            sourceId: source.id,
            sourceName: source.name,
            domain: source.domain,
            tier: source.tier,
          });
          succeeded = true;
        }
      } else {
        if (res.status === 429) {
          const hourWindow = formatUtcHourWindow(nowMs);
          repo.incrementQuotaLedger(source.id, hourWindow, true);
        }
        succeeded = false;
      }
    } catch {
      succeeded = false;
    }

    const transition = evaluateCircuitAfterPoll({
      sourceId: source.id,
      previousState: source.circuitState,
      effectiveState: preCheck.effectiveState,
      consecutiveFailures: source.consecutiveFailures,
      succeeded,
      nowMs,
    });

    repo.updateFeedCircuitState({
      id: source.id,
      circuitState: transition.circuitState,
      consecutiveFailures: transition.consecutiveFailures,
      circuitOpenUntil: transition.circuitOpenUntil,
      lastPolledAt: nowMs,
      lastSuccessAt: succeeded ? nowMs : undefined,
      etag: nextEtag,
      lastModified: nextLastModified,
    });

    if (succeeded && items.length > 0 && options.onItemsIngested) {
      await options.onItemsIngested(items, source);
    }

    return { items, circuitChanged: transition.transitioned };
  }

  async function pollDueSources(): Promise<PolledFeedItem[]> {
    if (options.disableLiveNetwork) {
      return [];
    }
    if (polling) {
      return [];
    }

    polling = true;
    try {
      const nowMs = nowFn();
      const sources = repo.listFeedSources(true);
      const allItems: PolledFeedItem[] = [];
      let anyCircuitChanged = false;

      for (const source of sources) {
        const dueAt =
          source.lastPolledAt === null
            ? 0
            : source.lastPolledAt + source.pollIntervalSec * 1000;
        const isHalfOpenReady =
          source.circuitState === 'OPEN' &&
          (source.circuitOpenUntil === null || nowMs >= source.circuitOpenUntil);

        if (!isHalfOpenReady && nowMs < dueAt) {
          continue;
        }

        const { items, circuitChanged } = await pollSingleSource(source, nowMs);
        if (items.length > 0) {
          allItems.push(...items);
        }
        if (circuitChanged) {
          anyCircuitChanged = true;
        }
      }

      if (anyCircuitChanged && options.onFeedHealthChange) {
        options.onFeedHealthChange(repo.getFeedCircuits());
      }

      return allItems;
    } finally {
      polling = false;
    }
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => {
      void pollDueSources();
    }, POLLER_TICK_MS);
    timer.unref?.();
  }

  function stop(): void {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return {
    seedSources,
    pollDueSources,
    getCircuits,
    start,
    stop,
  };
}
