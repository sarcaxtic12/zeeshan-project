import dns from 'node:dns';
import net from 'node:net';
import { Readability } from '@mozilla/readability';
import { Defuddle } from 'defuddle/node';
import { parseHTML } from 'linkedom';
import robotsParser from 'robots-parser';
import { Agent, fetch as undiciFetch, type Response as UndiciResponse } from 'undici';
import type { ExtractionStatus } from '@meridian/shared';
import type { RobotsCacheRow } from '../../storage/repos/newsEngineRepo.js';

export const MAX_BODY_BYTES = 3 * 1024 * 1024; // 3 MiB post-decompression cap
const ROBOTS_MAX_BODY_BYTES = 256 * 1024; // 256 KiB cap for robots.txt
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_CRAWL_DELAY_MS = 2_000;
const MAX_GLOBAL_CONCURRENCY = 4;
const MAX_HOST_CONCURRENCY = 1;
const DEFAULT_USER_AGENT = 'MeridianNewsVerifier/2.0 (+https://meridian.local)';

const PAYWALL_HTTP_STATUSES = new Set([401, 402, 403, 451]);
const REDIRECT_HTTP_STATUSES = new Set([301, 302, 303, 307, 308]);

export const HARD_PAYWALL_DOMAINS: readonly string[] = [
  'wsj.com',
  'ft.com',
  'bloomberg.com',
  'barrons.com',
  'economist.com',
];

const SRCSET_ATTR_RE = /\ssrcset\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const WHITESPACE_RE = /\s+/g;
const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+/;
const PAYWALL_BANNER_RE =
  /\b(?:subscribe to (?:read|continue)|sign in to (?:read|continue)|create a free account|already a subscriber|unlock this article|register to continue reading|subscription required|members[- ]only content|this article is for subscribers)\b/i;
const IPV4_MAPPED_DOTTED_RE = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i;
const IPV4_MAPPED_HEX_RE = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

// ---------------------------------------------------------------------------
// Control 1 & 2: URL validation & IP blocklist
// ---------------------------------------------------------------------------

const IPV4_BLOCKLIST = new net.BlockList();
IPV4_BLOCKLIST.addSubnet('0.0.0.0', 8, 'ipv4');
IPV4_BLOCKLIST.addSubnet('10.0.0.0', 8, 'ipv4');
IPV4_BLOCKLIST.addSubnet('100.64.0.0', 10, 'ipv4');
IPV4_BLOCKLIST.addSubnet('127.0.0.0', 8, 'ipv4');
IPV4_BLOCKLIST.addSubnet('169.254.0.0', 16, 'ipv4');
IPV4_BLOCKLIST.addSubnet('172.16.0.0', 12, 'ipv4');
IPV4_BLOCKLIST.addSubnet('192.0.0.0', 24, 'ipv4');
IPV4_BLOCKLIST.addSubnet('192.168.0.0', 16, 'ipv4');
IPV4_BLOCKLIST.addSubnet('224.0.0.0', 4, 'ipv4');
IPV4_BLOCKLIST.addSubnet('240.0.0.0', 4, 'ipv4');

const IPV6_BLOCKLIST = new net.BlockList();
IPV6_BLOCKLIST.addAddress('::', 'ipv6');
IPV6_BLOCKLIST.addAddress('::1', 'ipv6');
IPV6_BLOCKLIST.addSubnet('fc00::', 7, 'ipv6');
IPV6_BLOCKLIST.addSubnet('fe80::', 10, 'ipv6');
IPV6_BLOCKLIST.addSubnet('ff00::', 8, 'ipv6');
IPV6_BLOCKLIST.addSubnet('::ffff:0:0', 96, 'ipv6');
IPV6_BLOCKLIST.addSubnet('2001::', 23, 'ipv6');
IPV6_BLOCKLIST.addSubnet('2001:db8::', 32, 'ipv6');
IPV6_BLOCKLIST.addSubnet('2002::', 16, 'ipv6');
IPV6_BLOCKLIST.addSubnet('3fff::', 20, 'ipv6');

const IPV6_GLOBAL_UNICAST = new net.BlockList();
IPV6_GLOBAL_UNICAST.addSubnet('2000::', 3, 'ipv6');

export function validateOutboundUrl(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'SSRF_INVALID_URL: Malformed URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: `SSRF_BLOCKED_PROTOCOL: Disallowed scheme ${parsed.protocol}`,
    };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return {
      ok: false,
      reason: 'SSRF_BLOCKED_USERINFO: URL userinfo credentials are not allowed',
    };
  }

  if (parsed.port !== '' && parsed.port !== '80' && parsed.port !== '443') {
    return {
      ok: false,
      reason: `SSRF_BLOCKED_PORT: Disallowed port ${parsed.port}`,
    };
  }

  if (!parsed.hostname) {
    return { ok: false, reason: 'SSRF_INVALID_URL: Missing hostname' };
  }

  return { ok: true, url: parsed };
}

function stripIpBracketsAndZone(raw: string): string {
  let cleaned = raw.trim().toLowerCase();
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    cleaned = cleaned.slice(1, -1);
  }
  const zoneIdx = cleaned.indexOf('%');
  if (zoneIdx !== -1) {
    cleaned = cleaned.slice(0, zoneIdx);
  }
  return cleaned;
}

function extractEmbeddedIpv4FromIpv6(ipv6: string): string | null {
  const dotted = IPV4_MAPPED_DOTTED_RE.exec(ipv6);
  if (dotted?.[1] && net.isIP(dotted[1]) === 4) {
    return dotted[1];
  }
  const hex = IPV4_MAPPED_HEX_RE.exec(ipv6);
  if (hex?.[1] && hex[2]) {
    const hi = Number.parseInt(hex[1], 16);
    const lo = Number.parseInt(hex[2], 16);
    if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      const c = (lo >> 8) & 0xff;
      const d = lo & 0xff;
      return `${a}.${b}.${c}.${d}`;
    }
  }
  return null;
}

export function isBlockedIpAddress(ip: string): boolean {
  const cleaned = stripIpBracketsAndZone(ip);
  const ipVersion = net.isIP(cleaned);

  if (ipVersion === 4) {
    return IPV4_BLOCKLIST.check(cleaned, 'ipv4');
  }

  if (ipVersion === 6) {
    const embeddedV4 = extractEmbeddedIpv4FromIpv6(cleaned);
    if (embeddedV4 && IPV4_BLOCKLIST.check(embeddedV4, 'ipv4')) {
      return true;
    }
    if (IPV6_BLOCKLIST.check(cleaned, 'ipv6')) {
      return true;
    }
    if (!IPV6_GLOBAL_UNICAST.check(cleaned, 'ipv6')) {
      return true;
    }
    return false;
  }

  return false;
}

function checkLiteralIpHost(hostname: string): string | null {
  const cleaned = stripIpBracketsAndZone(hostname);
  if (net.isIP(cleaned) !== 0 && isBlockedIpAddress(cleaned)) {
    return `SSRF_BLOCKED_IP: Literal IP ${cleaned} is blocked`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Control 3: Socket-pinned DNS lookup & dedicated undici.Agent
// ---------------------------------------------------------------------------

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<DnsLookupAddress[]>;

const defaultDnsLookup: DnsLookupFn = async (hostname, options) => {
  return dns.promises.lookup(hostname, options);
};

export function createSafeLookup(
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): net.LookupFunction {
  return (hostname, options, callback) => {
    const normalizedOpts =
      typeof options === 'number' ? { family: options } : options ?? {};

    dnsLookup(hostname, { all: true, verbatim: true })
      .then((addresses) => {
        if (!addresses || addresses.length === 0) {
          callback(
            new Error(`SSRF_DNS_EMPTY: No DNS records for ${hostname}`),
            '',
            4,
          );
          return;
        }

        for (const entry of addresses) {
          if (isBlockedIpAddress(entry.address)) {
            callback(
              new Error(
                `SSRF_BLOCKED_IP: ${hostname} resolved to blocked address ${entry.address}`,
              ),
              '',
              entry.family,
            );
            return;
          }
        }

        if (normalizedOpts.all) {
          callback(null, addresses);
        } else {
          const first = addresses[0];
          callback(null, first.address, first.family);
        }
      })
      .catch((err: unknown) => {
        const error =
          err instanceof Error ? err : new Error(String(err));
        callback(error, '', 4);
      });
  };
}

function createSafeAgent(dnsLookup?: DnsLookupFn): Agent {
  return new Agent({
    connect: {
      lookup: createSafeLookup(dnsLookup),
      autoSelectFamily: true,
      timeout: FETCH_TIMEOUT_MS,
    },
    connections: 16,
    pipelining: 1,
  });
}

// Dedicated module-scoped undici.Agent — NEVER calls setGlobalDispatcher
const DEFAULT_SAFE_AGENT = createSafeAgent();

// ---------------------------------------------------------------------------
// Control 7: Concurrency semaphore (max 4 global, max 1 per host)
// ---------------------------------------------------------------------------

class HostConcurrencySemaphore {
  private globalActive = 0;
  private readonly hostActive = new Map<string, number>();
  private readonly waiters: Array<{
    host: string;
    resolve: () => void;
  }> = [];

  async acquire(host: string): Promise<void> {
    if (this.canAcquire(host)) {
      this.grant(host);
      return;
    }
    return new Promise<void>((resolve) => {
      this.waiters.push({ host, resolve });
    });
  }

  release(host: string): void {
    this.globalActive = Math.max(0, this.globalActive - 1);
    const current = (this.hostActive.get(host) ?? 1) - 1;
    if (current <= 0) {
      this.hostActive.delete(host);
    } else {
      this.hostActive.set(host, current);
    }
    this.drainWaiters();
  }

  private canAcquire(host: string): boolean {
    const hostCount = this.hostActive.get(host) ?? 0;
    return (
      this.globalActive < MAX_GLOBAL_CONCURRENCY &&
      hostCount < MAX_HOST_CONCURRENCY
    );
  }

  private grant(host: string): void {
    this.globalActive += 1;
    this.hostActive.set(host, (this.hostActive.get(host) ?? 0) + 1);
  }

  private drainWaiters(): void {
    for (let i = 0; i < this.waiters.length; i += 1) {
      const waiter = this.waiters[i];
      if (this.canAcquire(waiter.host)) {
        this.waiters.splice(i, 1);
        this.grant(waiter.host);
        waiter.resolve();
        i -= 1;
      }
    }
  }
}

const FETCH_SEMAPHORE = new HostConcurrencySemaphore();
const lastHostFetchMap = new Map<string, number>();

async function enforceHostCrawlDelay(
  host: string,
  delayMs: number,
  skipCrawlDelay: boolean,
): Promise<void> {
  if (skipCrawlDelay) return;
  const effectiveDelay = Math.max(MIN_CRAWL_DELAY_MS, delayMs);
  const lastAt = lastHostFetchMap.get(host);
  const now = Date.now();
  if (lastAt !== undefined) {
    const remaining = effectiveDelay - (now - lastAt);
    if (remaining > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, remaining));
    }
  }
  lastHostFetchMap.set(host, Date.now());
}

// ---------------------------------------------------------------------------
// Hard-paywall skip list & HTML helpers
// ---------------------------------------------------------------------------

export function isHardPaywallDomain(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  for (const domain of HARD_PAYWALL_DOMAINS) {
    if (lower === domain || lower.endsWith(`.${domain}`)) {
      return true;
    }
  }
  return false;
}

export function stripSrcsetAttributes(html: string): string {
  return html.replace(SRCSET_ATTR_RE, '');
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(WHITESPACE_RE).filter(Boolean).length;
}

function buildVerbatimPassage(text: string): string | null {
  const cleaned = text.replace(WHITESPACE_RE, ' ').trim();
  if (!cleaned) return null;
  const sentences = cleaned.split(SENTENCE_SPLIT_RE).filter(Boolean);
  let excerpt = '';
  for (let i = 0; i < Math.min(2, sentences.length); i += 1) {
    const candidate = excerpt ? `${excerpt} ${sentences[i]}` : sentences[i];
    if (candidate.length <= 320) {
      excerpt = candidate;
    } else if (!excerpt) {
      excerpt = `${sentences[i].slice(0, 317).trimEnd()}...`;
      break;
    } else {
      break;
    }
  }
  if (!excerpt) {
    return cleaned.length <= 320
      ? cleaned
      : `${cleaned.slice(0, 317).trimEnd()}...`;
  }
  return excerpt;
}

interface JsonLdSignals {
  isAccessibleForFree: boolean | null;
  wordCount: number | null;
}

function inspectJsonLdNode(node: unknown, signals: JsonLdSignals): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) {
      inspectJsonLdNode(item, signals);
    }
    return;
  }

  const record = node as Record<string, unknown>;
  if ('isAccessibleForFree' in record) {
    const raw = record.isAccessibleForFree;
    if (typeof raw === 'boolean') {
      signals.isAccessibleForFree = raw;
    } else if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'false') signals.isAccessibleForFree = false;
      else if (lower === 'true') signals.isAccessibleForFree = true;
    }
  }

  if ('wordCount' in record) {
    const raw = record.wordCount;
    const parsed =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string'
          ? Number.parseInt(raw, 10)
          : Number.NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      signals.wordCount =
        signals.wordCount === null
          ? parsed
          : Math.max(signals.wordCount, parsed);
    }
  }

  if (Array.isArray(record['@graph'])) {
    inspectJsonLdNode(record['@graph'], signals);
  }
}

export interface HtmlExtractionResult {
  canonicalUrl: string;
  extractionStatus: ExtractionStatus;
  title: string | null;
  textContent: string;
  markdownContent: string | null;
  excerpt: string | null;
  verbatimPassage: string | null;
  wordCount: number;
  outboundLinks: string[];
  usedDefuddle: boolean;
  jsonLdAccessibleForFree: boolean | null;
  jsonLdWordCount: number | null;
}

export async function extractFromHtml(
  html: string,
  url: string,
  statusCode = 200,
): Promise<HtmlExtractionResult> {
  const { document } = parseHTML(html);

  // 1. Canonical URL
  let canonicalUrl = url;
  const canonicalEl = document.querySelector('link[rel="canonical"]');
  const canonicalHref = canonicalEl?.getAttribute('href')?.trim();
  if (canonicalHref) {
    try {
      const resolved = new URL(canonicalHref, url);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        canonicalUrl = resolved.toString();
      }
    } catch {
      // Keep original URL when canonical href is malformed
    }
  }

  // 2. JSON-LD metadata
  const jsonLdSignals: JsonLdSignals = {
    isAccessibleForFree: null,
    wordCount: null,
  };
  const ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of ldScripts) {
    const rawJson = script.textContent?.trim();
    if (!rawJson) continue;
    try {
      const parsed: unknown = JSON.parse(rawJson);
      inspectJsonLdNode(parsed, jsonLdSignals);
    } catch {
      // Ignore malformed JSON-LD script blocks
    }
  }

  // 3. Outbound links from first 5 <p> elements
  const outboundSet = new Set<string>();
  const paragraphs = document.querySelectorAll('p');
  const maxParagraphs = Math.min(5, paragraphs.length);
  for (let i = 0; i < maxParagraphs; i += 1) {
    const anchors = paragraphs[i].querySelectorAll('a[href]');
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href')?.trim();
      if (!href || href.startsWith('#')) continue;
      try {
        const resolved = new URL(href, url);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          outboundSet.add(resolved.toString());
        }
      } catch {
        // Ignore unparseable hrefs
      }
    }
  }
  const outboundLinks = [...outboundSet];

  // 4. Detect <table> presence before Readability mutates the DOM
  const hasTable = document.querySelector('table') !== null;
  const fallbackTitle =
    document.querySelector('title')?.textContent?.trim() || null;

  // 5. Run @mozilla/readability
  let title: string | null = fallbackTitle;
  let textContent = '';
  let excerpt: string | null = null;
  let markdownContent: string | null = null;
  let usedDefuddle = false;

  try {
    const reader = new Readability(
      document as unknown as ConstructorParameters<typeof Readability>[0],
    );
    const parsed = reader.parse();
    if (parsed) {
      title = parsed.title?.trim() || title;
      textContent = parsed.textContent?.trim() ?? '';
      excerpt = parsed.excerpt?.trim() || null;
    }
  } catch {
    // Fall through to Defuddle fallback
  }

  let wordCount = countWords(textContent);
  const isPaywallStatus = PAYWALL_HTTP_STATUSES.has(statusCode);
  const isKnownPaywalled =
    isPaywallStatus || jsonLdSignals.isAccessibleForFree === false;

  // 6. Fallback to defuddle/node if Readability failed, < 100 words on non-paywalled HTML, or <table> present
  const shouldRunDefuddle =
    !textContent ||
    (!isKnownPaywalled && wordCount < 100) ||
    hasTable;

  if (shouldRunDefuddle) {
    try {
      const cleanedHtml = stripSrcsetAttributes(html);
      const defuddled = await Defuddle(cleanedHtml, url, {
        markdown: true,
        useAsync: false,
      });
      const defuddleContent = (defuddled.content ?? '').trim();
      const defuddleWords =
        defuddled.wordCount > 0
          ? defuddled.wordCount
          : countWords(defuddleContent);

      if (defuddleContent && (hasTable || defuddleWords >= wordCount || !textContent)) {
        usedDefuddle = true;
        markdownContent = defuddleContent;
        textContent = defuddleContent;
        wordCount = countWords(defuddleContent);
        title = defuddled.title?.trim() || title;
        excerpt = defuddled.description?.trim() || excerpt;
      }
    } catch {
      // Retain Readability output if Defuddle throws on malformed HTML
    }
  }

  // 7. Classify PAYWALL_STUB vs FULL_TEXT
  const truncatedByJsonLd =
    jsonLdSignals.wordCount !== null &&
    jsonLdSignals.wordCount >= 100 &&
    wordCount < 0.35 * jsonLdSignals.wordCount;
  const matchedPaywallBanner =
    wordCount < 120 && PAYWALL_BANNER_RE.test(textContent);

  const extractionStatus: ExtractionStatus =
    isPaywallStatus ||
    jsonLdSignals.isAccessibleForFree === false ||
    truncatedByJsonLd ||
    matchedPaywallBanner
      ? 'PAYWALL_STUB'
      : 'FULL_TEXT';

  const verbatimPassage = buildVerbatimPassage(textContent);
  if (!excerpt && verbatimPassage) {
    excerpt = verbatimPassage;
  }

  return {
    canonicalUrl,
    extractionStatus,
    title,
    textContent,
    markdownContent,
    excerpt,
    verbatimPassage,
    wordCount,
    outboundLinks,
    usedDefuddle,
    jsonLdAccessibleForFree: jsonLdSignals.isAccessibleForFree,
    jsonLdWordCount: jsonLdSignals.wordCount,
  };
}

// ---------------------------------------------------------------------------
// Streaming body reader with hard byte cap (Control 5)
// ---------------------------------------------------------------------------

export interface FetchLikeResponse {
  status: number;
  headers: { get(name: string): string | null };
  body?: ReadableStream<Uint8Array> | null;
  text?: () => Promise<string>;
}

export type SafeFetchImpl = (
  url: string,
  init: {
    method: 'GET';
    headers: Record<string, string>;
    redirect: 'manual';
    signal: AbortSignal;
    dispatcher?: Agent;
  },
) => Promise<FetchLikeResponse>;

async function readBodyWithCap(
  response: FetchLikeResponse,
  maxBytes: number,
): Promise<{ text: string; bytesRead: number; truncated: boolean }> {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytesRead = 0;
    let truncated = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        const remaining = maxBytes - bytesRead;
        if (value.byteLength > remaining) {
          if (remaining > 0) {
            chunks.push(value.subarray(0, remaining));
            bytesRead += remaining;
          }
          truncated = true;
          await reader.cancel('MAX_BODY_BYTES_EXCEEDED').catch(() => {
            // Stream already closed or aborted
          });
          break;
        }

        chunks.push(value);
        bytesRead += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(bytesRead);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder('utf-8', { fatal: false }).decode(merged);
    return { text, bytesRead, truncated };
  }

  if (typeof response.text === 'function') {
    const raw = await response.text();
    const encoded = new TextEncoder().encode(raw);
    if (encoded.byteLength > maxBytes) {
      const sliced = encoded.subarray(0, maxBytes);
      return {
        text: new TextDecoder('utf-8', { fatal: false }).decode(sliced),
        bytesRead: maxBytes,
        truncated: true,
      };
    }
    return { text: raw, bytesRead: encoded.byteLength, truncated: false };
  }

  return { text: '', bytesRead: 0, truncated: false };
}

async function drainBodyQuietly(response: FetchLikeResponse): Promise<void> {
  if (response.body && typeof response.body.cancel === 'function') {
    await response.body.cancel().catch(() => {
      // Ignore stream cancel errors during redirect handling
    });
  }
}

// ---------------------------------------------------------------------------
// Control 4: Manual redirect loop with SSRF validation on every hop
// ---------------------------------------------------------------------------

interface SafeFetchOutcome {
  ok: true;
  finalUrl: URL;
  statusCode: number;
  bodyText: string;
  truncated: boolean;
}

interface SafeFetchFailure {
  ok: false;
  ssrfBlockedReason?: string;
  error: string;
}

async function performSafeFetch(
  initialUrl: URL,
  options: {
    headers: Record<string, string>;
    maxBytes: number;
    fetchImpl?: SafeFetchImpl;
    dnsLookup?: DnsLookupFn;
    agent?: Agent;
  },
): Promise<SafeFetchOutcome | SafeFetchFailure> {
  let currentUrl = initialUrl;
  const headers: Record<string, string> = { ...options.headers };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const literalErr = checkLiteralIpHost(currentUrl.hostname);
    if (literalErr) {
      return { ok: false, ssrfBlockedReason: literalErr, error: literalErr };
    }

    // When fetchImpl is injected alongside a custom dnsLookup (e.g. unit tests),
    // still enforce DNS rebinding validation before invoking fetchImpl.
    if (options.fetchImpl && options.dnsLookup) {
      const resolved = await options.dnsLookup(currentUrl.hostname, {
        all: true,
        verbatim: true,
      });
      for (const entry of resolved) {
        if (isBlockedIpAddress(entry.address)) {
          const reason = `SSRF_BLOCKED_IP: ${currentUrl.hostname} resolved to blocked address ${entry.address}`;
          return { ok: false, ssrfBlockedReason: reason, error: reason };
        }
      }
    }

    let response: FetchLikeResponse;
    try {
      const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
      if (options.fetchImpl) {
        response = await options.fetchImpl(currentUrl.toString(), {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal,
        });
      } else {
        const undiciRes: UndiciResponse = await undiciFetch(
          currentUrl.toString(),
          {
            method: 'GET',
            headers,
            redirect: 'manual',
            signal,
            dispatcher: options.agent ?? DEFAULT_SAFE_AGENT,
          },
        );
        response = undiciRes as unknown as FetchLikeResponse;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const isSsrf = msg.includes('SSRF_');
      return {
        ok: false,
        ssrfBlockedReason: isSsrf ? msg : undefined,
        error: msg,
      };
    }

    const location = response.headers.get('location');
    if (REDIRECT_HTTP_STATUSES.has(response.status) && location) {
      await drainBodyQuietly(response);

      if (hop >= MAX_REDIRECTS) {
        const reason = `SSRF_TOO_MANY_REDIRECTS: Exceeded ${MAX_REDIRECTS} redirect hops`;
        return { ok: false, ssrfBlockedReason: reason, error: reason };
      }

      let resolvedNext: URL;
      try {
        resolvedNext = new URL(location, currentUrl.toString());
      } catch {
        const reason = 'SSRF_INVALID_REDIRECT: Malformed redirect Location';
        return { ok: false, ssrfBlockedReason: reason, error: reason };
      }

      const validation = validateOutboundUrl(resolvedNext.toString());
      if (!validation.ok) {
        return {
          ok: false,
          ssrfBlockedReason: validation.reason,
          error: validation.reason,
        };
      }

      if (
        currentUrl.protocol === 'https:' &&
        validation.url.protocol === 'http:'
      ) {
        const reason = `SSRF_HTTPS_DOWNGRADE: Blocked redirect downgrade from ${currentUrl.toString()} to ${validation.url.toString()}`;
        return { ok: false, ssrfBlockedReason: reason, error: reason };
      }

      if (validation.url.origin !== currentUrl.origin) {
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase();
          if (lower === 'cookie' || lower === 'authorization') {
            delete headers[key];
          }
        }
      }

      currentUrl = validation.url;
      continue;
    }

    const { text, truncated } = await readBodyWithCap(
      response,
      options.maxBytes,
    );
    return {
      ok: true,
      finalUrl: currentUrl,
      statusCode: response.status,
      bodyText: text,
      truncated,
    };
  }

  const reason = `SSRF_TOO_MANY_REDIRECTS: Exceeded ${MAX_REDIRECTS} redirect hops`;
  return { ok: false, ssrfBlockedReason: reason, error: reason };
}

// ---------------------------------------------------------------------------
// Control 6: robots.txt cache & enforcement
// ---------------------------------------------------------------------------

export interface RobotsCacheStore {
  get(origin: string): RobotsCacheRow | null;
  set(row: RobotsCacheRow): void;
}

async function checkRobotsPolicy(
  targetUrl: URL,
  options: {
    userAgent: string;
    robotsCache?: RobotsCacheStore;
    fetchImpl?: SafeFetchImpl;
    dnsLookup?: DnsLookupFn;
    agent?: Agent;
  },
): Promise<{ allowed: boolean; crawlDelayMs: number }> {
  const origin = targetUrl.origin;
  const robotsUrl = `${origin}/robots.txt`;
  const now = Date.now();

  let robotsTxt: string | null = null;
  let cachedCrawlDelayMs = MIN_CRAWL_DELAY_MS;

  const cached = options.robotsCache?.get(origin);
  if (cached && cached.expiresAt > now) {
    robotsTxt = cached.robotsTxt;
    cachedCrawlDelayMs = Math.max(MIN_CRAWL_DELAY_MS, cached.crawlDelayMs);
  }

  if (robotsTxt === null) {
    const robotsParsedUrl = new URL(robotsUrl);
    const res = await performSafeFetch(robotsParsedUrl, {
      headers: {
        'User-Agent': options.userAgent,
        Accept: 'text/plain,*/*;q=0.8',
      },
      maxBytes: ROBOTS_MAX_BODY_BYTES,
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      agent: options.agent,
    });

    if (res.ok && res.statusCode >= 200 && res.statusCode < 300) {
      robotsTxt = res.bodyText;
    } else {
      robotsTxt = '';
    }

    const robot = robotsParser(robotsUrl, robotsTxt);
    const rawDelaySec = robot.getCrawlDelay(options.userAgent);
    cachedCrawlDelayMs = Math.max(
      MIN_CRAWL_DELAY_MS,
      rawDelaySec && Number.isFinite(rawDelaySec)
        ? Math.round(rawDelaySec * 1000)
        : MIN_CRAWL_DELAY_MS,
    );

    options.robotsCache?.set({
      origin,
      robotsTxt,
      crawlDelayMs: cachedCrawlDelayMs,
      fetchedAt: now,
      expiresAt: now + ROBOTS_TTL_MS,
    });
  }

  const robot = robotsParser(robotsUrl, robotsTxt);
  const allowed = robot.isAllowed(targetUrl.toString(), options.userAgent) !== false;
  return { allowed, crawlDelayMs: cachedCrawlDelayMs };
}

// ---------------------------------------------------------------------------
// Public API: extractArticleSafe
// ---------------------------------------------------------------------------

export interface SafeExtractOptions {
  userAgent?: string;
  robotsCache?: RobotsCacheStore;
  fetchImpl?: SafeFetchImpl;
  dnsLookup?: DnsLookupFn;
  skipCrawlDelay?: boolean;
  headers?: Record<string, string>;
}

export interface SafeExtractResult {
  canonicalUrl: string;
  finalUrl: string;
  domain: string;
  statusCode: number | null;
  extractionStatus: ExtractionStatus;
  title: string | null;
  textContent: string;
  markdownContent: string | null;
  excerpt: string | null;
  verbatimPassage: string | null;
  wordCount: number;
  outboundLinks: string[];
  robotsAllowed: boolean;
  truncated: boolean;
  usedDefuddle: boolean;
  ssrfBlockedReason?: string | null;
  error?: string | null;
}

export async function extractArticleSafe(
  rawUrl: string,
  options: SafeExtractOptions = {},
): Promise<SafeExtractResult> {
  const validated = validateOutboundUrl(rawUrl);
  if (!validated.ok) {
    return {
      canonicalUrl: rawUrl,
      finalUrl: rawUrl,
      domain: '',
      statusCode: null,
      extractionStatus: 'FETCH_ERROR',
      title: null,
      textContent: '',
      markdownContent: null,
      excerpt: null,
      verbatimPassage: null,
      wordCount: 0,
      outboundLinks: [],
      robotsAllowed: false,
      truncated: false,
      usedDefuddle: false,
      ssrfBlockedReason: validated.reason,
      error: validated.reason,
    };
  }

  const targetUrl = validated.url;
  const domain = targetUrl.hostname.toLowerCase();

  // Pre-connect literal IP check
  const literalErr = checkLiteralIpHost(domain);
  if (literalErr) {
    return {
      canonicalUrl: targetUrl.toString(),
      finalUrl: targetUrl.toString(),
      domain,
      statusCode: null,
      extractionStatus: 'FETCH_ERROR',
      title: null,
      textContent: '',
      markdownContent: null,
      excerpt: null,
      verbatimPassage: null,
      wordCount: 0,
      outboundLinks: [],
      robotsAllowed: false,
      truncated: false,
      usedDefuddle: false,
      ssrfBlockedReason: literalErr,
      error: literalErr,
    };
  }

  // Hard-paywall skip list: return PAYWALL_STUB immediately without fetching body
  if (isHardPaywallDomain(domain)) {
    return {
      canonicalUrl: targetUrl.toString(),
      finalUrl: targetUrl.toString(),
      domain,
      statusCode: null,
      extractionStatus: 'PAYWALL_STUB',
      title: null,
      textContent: '',
      markdownContent: null,
      excerpt: null,
      verbatimPassage: null,
      wordCount: 0,
      outboundLinks: [],
      robotsAllowed: true,
      truncated: false,
      usedDefuddle: false,
      ssrfBlockedReason: null,
      error: null,
    };
  }

  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const customAgent =
    !options.fetchImpl && options.dnsLookup
      ? createSafeAgent(options.dnsLookup)
      : undefined;

  await FETCH_SEMAPHORE.acquire(domain);
  try {
    const robots = await checkRobotsPolicy(targetUrl, {
      userAgent,
      robotsCache: options.robotsCache,
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      agent: customAgent,
    });

    if (!robots.allowed) {
      return {
        canonicalUrl: targetUrl.toString(),
        finalUrl: targetUrl.toString(),
        domain,
        statusCode: null,
        extractionStatus: 'BLOCKED_ROBOTS',
        title: null,
        textContent: '',
        markdownContent: null,
        excerpt: null,
        verbatimPassage: null,
        wordCount: 0,
        outboundLinks: [],
        robotsAllowed: false,
        truncated: false,
        usedDefuddle: false,
        ssrfBlockedReason: null,
        error: null,
      };
    }

    await enforceHostCrawlDelay(
      domain,
      robots.crawlDelayMs,
      Boolean(options.skipCrawlDelay),
    );

    const fetchResult = await performSafeFetch(targetUrl, {
      headers: {
        'User-Agent': userAgent,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        ...options.headers,
      },
      maxBytes: MAX_BODY_BYTES,
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      agent: customAgent,
    });

    if (!fetchResult.ok) {
      return {
        canonicalUrl: targetUrl.toString(),
        finalUrl: targetUrl.toString(),
        domain,
        statusCode: null,
        extractionStatus: 'FETCH_ERROR',
        title: null,
        textContent: '',
        markdownContent: null,
        excerpt: null,
        verbatimPassage: null,
        wordCount: 0,
        outboundLinks: [],
        robotsAllowed: true,
        truncated: false,
        usedDefuddle: false,
        ssrfBlockedReason: fetchResult.ssrfBlockedReason ?? null,
        error: fetchResult.error,
      };
    }

    const finalDomain = fetchResult.finalUrl.hostname.toLowerCase();
    if (
      isHardPaywallDomain(finalDomain) ||
      PAYWALL_HTTP_STATUSES.has(fetchResult.statusCode)
    ) {
      return {
        canonicalUrl: fetchResult.finalUrl.toString(),
        finalUrl: fetchResult.finalUrl.toString(),
        domain: finalDomain,
        statusCode: fetchResult.statusCode,
        extractionStatus: 'PAYWALL_STUB',
        title: null,
        textContent: '',
        markdownContent: null,
        excerpt: null,
        verbatimPassage: null,
        wordCount: 0,
        outboundLinks: [],
        robotsAllowed: true,
        truncated: fetchResult.truncated,
        usedDefuddle: false,
        ssrfBlockedReason: null,
        error: null,
      };
    }

    if (fetchResult.statusCode < 200 || fetchResult.statusCode >= 300) {
      return {
        canonicalUrl: fetchResult.finalUrl.toString(),
        finalUrl: fetchResult.finalUrl.toString(),
        domain: finalDomain,
        statusCode: fetchResult.statusCode,
        extractionStatus: 'FETCH_ERROR',
        title: null,
        textContent: '',
        markdownContent: null,
        excerpt: null,
        verbatimPassage: null,
        wordCount: 0,
        outboundLinks: [],
        robotsAllowed: true,
        truncated: fetchResult.truncated,
        usedDefuddle: false,
        ssrfBlockedReason: null,
        error: `HTTP_${fetchResult.statusCode}`,
      };
    }

    const extracted = await extractFromHtml(
      fetchResult.bodyText,
      fetchResult.finalUrl.toString(),
      fetchResult.statusCode,
    );

    return {
      canonicalUrl: extracted.canonicalUrl,
      finalUrl: fetchResult.finalUrl.toString(),
      domain: finalDomain,
      statusCode: fetchResult.statusCode,
      extractionStatus: extracted.extractionStatus,
      title: extracted.title,
      textContent: extracted.textContent,
      markdownContent: extracted.markdownContent,
      excerpt: extracted.excerpt,
      verbatimPassage: extracted.verbatimPassage,
      wordCount: extracted.wordCount,
      outboundLinks: extracted.outboundLinks,
      robotsAllowed: true,
      truncated: fetchResult.truncated,
      usedDefuddle: extracted.usedDefuddle,
      ssrfBlockedReason: null,
      error: null,
    };
  } finally {
    FETCH_SEMAPHORE.release(domain);
    if (customAgent) {
      await customAgent.close().catch(() => {
        // Ignore cleanup errors on scoped undici Agent
      });
    }
  }
}
