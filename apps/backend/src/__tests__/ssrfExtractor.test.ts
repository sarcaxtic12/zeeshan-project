import { describe, expect, it, vi } from 'vitest';
import type { FeedCircuitStatus } from '@meridian/shared';
import type {
  FeedSourceRow,
  RobotsCacheRow,
} from '../storage/repos/newsEngineRepo.js';
import {
  createSafeLookup,
  extractArticleSafe,
  extractFromHtml,
  isBlockedIpAddress,
  isHardPaywallDomain,
  MAX_BODY_BYTES,
  stripSrcsetAttributes,
  validateOutboundUrl,
  type FetchLikeResponse,
  type SafeFetchImpl,
} from '../engine/extract/safeExtractor.js';
import {
  canDecodeGoogleNewsUrl,
  consumeGoogleNewsDecodeQuota,
  createVerificationPoller,
  GDELT_SOURCE_ID,
  GNEWS_DECODE_HOURLY_CAP,
  parseFeedSafe,
  stripXmlDoctype,
} from '../engine/ingest/poller.js';

function makeHeaders(record: Record<string, string> = {}): {
  get(name: string): string | null;
} {
  const lower = new Map<string, string>();
  for (const [k, v] of Object.entries(record)) {
    lower.set(k.toLowerCase(), v);
  }
  return {
    get: (name: string) => lower.get(name.toLowerCase()) ?? null,
  };
}

function makeMockResponse(input: {
  status: number;
  headers?: Record<string, string>;
  bodyText?: string;
  bodyStream?: ReadableStream<Uint8Array>;
}): FetchLikeResponse {
  return {
    status: input.status,
    headers: makeHeaders(input.headers),
    body: input.bodyStream ?? null,
    text: async () => input.bodyText ?? '',
  };
}

type TestCircuitStatus = FeedCircuitStatus & {
  sourceId: string;
  state: FeedSourceRow['circuitState'];
  fallbackActive: boolean;
};

function createInMemoryPollerRepo(initialSources: FeedSourceRow[]) {
  const sources = new Map<string, FeedSourceRow>(
    initialSources.map((s) => [s.id, { ...s }]),
  );
  const quota = new Map<string, number>();

  return {
    upsertFeedSource(source: FeedSourceRow) {
      sources.set(source.id, { ...source });
    },
    listFeedSources(enabledOnly = false): FeedSourceRow[] {
      const list = [...sources.values()];
      return enabledOnly ? list.filter((s) => s.enabled) : list;
    },
    updateFeedCircuitState(input: {
      id: string;
      circuitState: FeedSourceRow['circuitState'];
      consecutiveFailures: number;
      circuitOpenUntil: number | null;
      lastPolledAt: number;
      lastSuccessAt?: number | null;
      etag?: string | null;
      lastModified?: string | null;
    }) {
      const existing = sources.get(input.id);
      if (!existing) return;
      existing.circuitState = input.circuitState;
      existing.consecutiveFailures = input.consecutiveFailures;
      existing.circuitOpenUntil = input.circuitOpenUntil;
      existing.lastPolledAt = input.lastPolledAt;
      if (input.lastSuccessAt !== undefined && input.lastSuccessAt !== null) {
        existing.lastSuccessAt = input.lastSuccessAt;
      }
      if (input.etag !== undefined) existing.etag = input.etag;
      if (input.lastModified !== undefined) {
        existing.lastModified = input.lastModified;
      }
    },
    getFeedCircuits(): TestCircuitStatus[] {
      return [...sources.values()].map((s) => ({
        id: s.id,
        sourceId: s.id,
        name: s.name,
        domain: s.domain,
        tier: s.tier,
        circuitState: s.circuitState,
        state: s.circuitState,
        consecutiveFailures: s.consecutiveFailures,
        circuitOpenUntil: s.circuitOpenUntil
          ? new Date(s.circuitOpenUntil).toISOString()
          : null,
        lastSuccessAt: s.lastSuccessAt
          ? new Date(s.lastSuccessAt).toISOString()
          : null,
        lastErrorAt: null,
        fallbackActive: s.id === GDELT_SOURCE_ID && s.circuitState === 'OPEN',
      }));
    },
    getQuotaCount(provider: string, windowKey: string): number {
      return quota.get(`${provider}:${windowKey}`) ?? 0;
    },
    incrementQuotaLedger(provider: string, windowKey: string): number {
      const key = `${provider}:${windowKey}`;
      const next = (quota.get(key) ?? 0) + 1;
      quota.set(key, next);
      return next;
    },
  };
}

// ---------------------------------------------------------------------------
// 1. URL Validation
// ---------------------------------------------------------------------------

describe('validateOutboundUrl', () => {
  it('rejects disallowed schemes, userinfo, and non-standard ports', () => {
    expect(validateOutboundUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateOutboundUrl('ftp://ftp.example.com/file.xml').ok).toBe(false);
    expect(validateOutboundUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateOutboundUrl('https://user:pass@example.com/news').ok).toBe(false);
    expect(validateOutboundUrl('https://example.com:8080/article').ok).toBe(false);
    expect(validateOutboundUrl('http://example.com:22/').ok).toBe(false);
    expect(validateOutboundUrl('not-a-url').ok).toBe(false);
  });

  it('accepts http/https on default ports, :80, and :443', () => {
    expect(validateOutboundUrl('https://example.com/news').ok).toBe(true);
    expect(validateOutboundUrl('http://example.com:80/news').ok).toBe(true);
    expect(validateOutboundUrl('https://example.com:443/news').ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. IP Blocklist (IPv4, IPv6, IPv4-mapped IPv6, non-2000::/3)
// ---------------------------------------------------------------------------

describe('isBlockedIpAddress', () => {
  it('blocks RFC1918, loopback, link-local, CGNAT, ULA, IPv4-mapped, doc/Teredo, and non-2000::/3', () => {
    const blocked = [
      '0.0.0.0',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '127.0.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '224.0.0.1',
      '240.0.0.1',
      '::',
      '::1',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.5',
      '::ffff:7f00:0001',
      '2001:db8::1',
      '2002::1',
      '3fff::1',
      '1000::1',
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip), `expected ${ip} to be blocked`).toBe(true);
    }
  });

  it('allows public global unicast IPv4 and IPv6 addresses', () => {
    expect(isBlockedIpAddress('1.1.1.1')).toBe(false);
    expect(isBlockedIpAddress('8.8.8.8')).toBe(false);
    expect(isBlockedIpAddress('2606:4700:4700::1111')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. Socket-pinned DNS Lookup (DNS rebinding guard)
// ---------------------------------------------------------------------------

describe('createSafeLookup', () => {
  it('rejects DNS responses containing any private IP', async () => {
    const lookup = createSafeLookup(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);

    const err = await new Promise<Error | null>((resolve) => {
      lookup('rebind.example.com', { all: true }, (cbErr) => {
        resolve(cbErr);
      });
    });

    expect(err).not.toBeNull();
    expect(err?.message).toContain('SSRF_BLOCKED_IP');
  });

  it('permits DNS responses when every resolved address is public', async () => {
    const lookup = createSafeLookup(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);

    const result = await new Promise<{ err: Error | null; address: unknown }>(
      (resolve) => {
        lookup('public.example.com', { all: true }, (cbErr, address) => {
          resolve({ err: cbErr, address });
        });
      },
    );

    expect(result.err).toBeNull();
    expect(Array.isArray(result.address)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. extractArticleSafe: Redirects, Streaming Cap, Robots, Paywall, Defuddle
// ---------------------------------------------------------------------------

describe('extractArticleSafe & extractFromHtml', () => {
  it('blocks https -> http redirect downgrade', async () => {
    const fetchImpl: SafeFetchImpl = async (url) => {
      if (url.endsWith('/robots.txt')) {
        return makeMockResponse({ status: 404 });
      }
      return makeMockResponse({
        status: 302,
        headers: { location: 'http://example.com/downgraded' },
      });
    };

    const res = await extractArticleSafe('https://example.com/article', {
      fetchImpl,
      skipCrawlDelay: true,
    });

    expect(res.extractionStatus).toBe('FETCH_ERROR');
    expect(res.ssrfBlockedReason).toContain('SSRF_HTTPS_DOWNGRADE');
  });

  it('enforces max 5 redirects and strips Cookie/Authorization across origins', async () => {
    const seenHeaders: Array<Record<string, string>> = [];
    let hop = 0;

    const fetchImpl: SafeFetchImpl = async (url, init) => {
      if (url.endsWith('/robots.txt')) {
        return makeMockResponse({ status: 404 });
      }
      seenHeaders.push({ ...init.headers });
      hop += 1;
      return makeMockResponse({
        status: 302,
        headers: { location: `https://hop${hop}.example.com/page` },
      });
    };

    const res = await extractArticleSafe('https://start.example.com/page', {
      fetchImpl,
      skipCrawlDelay: true,
      headers: {
        Cookie: 'session=secret',
        Authorization: 'Bearer secret',
      },
    });

    expect(res.extractionStatus).toBe('FETCH_ERROR');
    expect(res.ssrfBlockedReason).toContain('SSRF_TOO_MANY_REDIRECTS');
    expect(seenHeaders.length).toBe(6); // initial + 5 redirects
    expect(seenHeaders[0].Cookie).toBe('session=secret');
    expect(seenHeaders[1].Cookie).toBeUndefined();
    expect(seenHeaders[1].Authorization).toBeUndefined();
  });

  it('truncates response bodies exceeding 3 MiB gracefully', async () => {
    const chunkSize = 512 * 1024; // 512 KiB
    const totalChunks = 8; // 4 MiB > 3 MiB
    let emitted = 0;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emitted === 0) {
          const prefix = new TextEncoder().encode(
            '<html><head><title>Large Filing</title></head><body><article><p>',
          );
          const chunk = new Uint8Array(chunkSize);
          chunk.fill(65); // 'A'
          chunk.set(prefix, 0);
          controller.enqueue(chunk);
          emitted += 1;
          return;
        }
        if (emitted < totalChunks) {
          const chunk = new Uint8Array(chunkSize);
          chunk.fill(65);
          controller.enqueue(chunk);
          emitted += 1;
          return;
        }
        controller.close();
      },
    });

    const fetchImpl: SafeFetchImpl = async (url) => {
      if (url.endsWith('/robots.txt')) {
        return makeMockResponse({ status: 404 });
      }
      return makeMockResponse({
        status: 200,
        bodyStream: stream,
      });
    };

    const res = await extractArticleSafe('https://example.com/huge-filing', {
      fetchImpl,
      skipCrawlDelay: true,
    });

    expect(res.truncated).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.textContent.length).toBeLessThanOrEqual(MAX_BODY_BYTES);
  });

  it('respects robots.txt Disallow and returns BLOCKED_ROBOTS', async () => {
    const cache = new Map<string, RobotsCacheRow>();
    const fetchSpy = vi.fn<SafeFetchImpl>(async (url) => {
      if (url.endsWith('/robots.txt')) {
        return makeMockResponse({
          status: 200,
          bodyText: 'User-agent: *\nDisallow: /private/\n',
        });
      }
      return makeMockResponse({
        status: 200,
        bodyText: '<html><body>Should never be fetched</body></html>',
      });
    });

    const res = await extractArticleSafe('https://example.com/private/report', {
      fetchImpl: fetchSpy,
      skipCrawlDelay: true,
      robotsCache: {
        get: (origin) => cache.get(origin) ?? null,
        set: (row) => cache.set(row.origin, row),
      },
    });

    expect(res.extractionStatus).toBe('BLOCKED_ROBOTS');
    expect(res.robotsAllowed).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1); // Only robots.txt fetched
    expect(cache.has('https://example.com')).toBe(true);
  });

  it('skips hard-paywall domains immediately without network fetch', async () => {
    expect(isHardPaywallDomain('wsj.com')).toBe(true);
    expect(isHardPaywallDomain('www.ft.com')).toBe(true);
    expect(isHardPaywallDomain('markets.bloomberg.com')).toBe(true);
    expect(isHardPaywallDomain('reuters.com')).toBe(false);

    const fetchSpy = vi.fn<SafeFetchImpl>();
    const res = await extractArticleSafe('https://www.wsj.com/articles/test-123', {
      fetchImpl: fetchSpy,
      skipCrawlDelay: true,
    });

    expect(res.extractionStatus).toBe('PAYWALL_STUB');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('strips srcset attributes and triggers Defuddle fallback on earnings <table> HTML', async () => {
    const htmlWithTable = `
      <!doctype html>
      <html>
        <head>
          <title>Acme Corp Q4 Earnings Release</title>
          <link rel="canonical" href="https://ir.acme.example/releases/q4-2026" />
        </head>
        <body>
          <article>
            <h1>Acme Corp Reports Record Q4 2026 Revenue</h1>
            <img src="chart.png" srcset="chart-1x.png 1x, chart-2x.png 2x" alt="Revenue Chart" />
            <p>Acme Corp announced quarterly revenue of $4.2 billion, beating consensus estimates. See <a href="https://sec.gov/Archives/edgar/8k.htm">Form 8-K</a>.</p>
            <table>
              <thead>
                <tr><th>Metric</th><th>Q4 2026</th><th>Q4 2025</th></tr>
              </thead>
              <tbody>
                <tr><td>Revenue</td><td>$4.2B</td><td>$3.5B</td></tr>
                <tr><td>Diluted EPS</td><td>$2.15</td><td>$1.72</td></tr>
              </tbody>
            </table>
          </article>
        </body>
      </html>
    `;

    expect(stripSrcsetAttributes(htmlWithTable)).not.toContain('srcset=');

    const extracted = await extractFromHtml(
      htmlWithTable,
      'https://ir.acme.example/releases/q4-2026?utm=1',
      200,
    );

    expect(extracted.usedDefuddle).toBe(true);
    expect(extracted.canonicalUrl).toBe('https://ir.acme.example/releases/q4-2026');
    expect(extracted.extractionStatus).toBe('FULL_TEXT');
    expect(extracted.textContent).toContain('4.2B');
    expect(extracted.outboundLinks).toContain(
      'https://sec.gov/Archives/edgar/8k.htm',
    );
  });

  it('detects JSON-LD isAccessibleForFree: false as PAYWALL_STUB', async () => {
    const paywalledHtml = `
      <html>
        <head>
          <title>Subscriber Exclusive</title>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "NewsArticle",
              "headline": "Subscriber Exclusive",
              "isAccessibleForFree": false,
              "wordCount": 950
            }
          </script>
        </head>
        <body>
          <article>
            <p>This is a brief teaser paragraph for subscribers only.</p>
          </article>
        </body>
      </html>
    `;

    const extracted = await extractFromHtml(
      paywalledHtml,
      'https://news.example.com/exclusive',
      200,
    );

    expect(extracted.extractionStatus).toBe('PAYWALL_STUB');
    expect(extracted.jsonLdAccessibleForFree).toBe(false);
    expect(extracted.jsonLdWordCount).toBe(950);
  });
});

// ---------------------------------------------------------------------------
// 5. XML DOCTYPE Stripping & Feedsmith Safe Parsing
// ---------------------------------------------------------------------------

describe('stripXmlDoctype & parseFeedSafe', () => {
  it('strips malicious DOCTYPE entity expansion before feedsmith parsing', () => {
    const xxeRss = `<?xml version="1.0" encoding="UTF-8"?>
      <!DOCTYPE lolz [
        <!ENTITY lol "lol">
        <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;">
      ]>
      <rss version="2.0">
        <channel>
          <title>Wire Feed</title>
          <link>https://wire.example.com</link>
          <description>Issuer releases</description>
          <item>
            <title>Acme Corp Announces Acquisition</title>
            <link>https://wire.example.com/releases/1</link>
            <description>TMX Newsfile release detailing definitive agreement.</description>
            <pubDate>Thu, 10 Dec 2026 14:30:00 GMT</pubDate>
          </item>
        </channel>
      </rss>`;

    const stripped = stripXmlDoctype(xxeRss);
    expect(stripped).not.toContain('<!DOCTYPE');
    expect(stripped).not.toContain('<!ENTITY');

    const items = parseFeedSafe(xxeRss, {
      sourceId: 'newsfile-latest',
      sourceName: 'TMX Newsfile Canada',
      domain: 'newsfilecorp.com',
      tier: 'ISSUER_WIRE',
    });

    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Acme Corp Announces Acquisition');
    expect(items[0].url).toBe('https://wire.example.com/releases/1');
    expect(items[0].wireOriginTag).toBe('NEWSFILE');
    expect(items[0].tier).toBe('ISSUER_WIRE');
  });

  it('parses valid Atom feeds cleanly', () => {
    const atomXml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>SEC EDGAR 8-K</title>
        <id>urn:sec:8k</id>
        <updated>2026-12-10T15:00:00Z</updated>
        <entry>
          <title>8-K - NVIDIA CORP (0001045810)</title>
          <id>urn:sec:filing:1</id>
          <link rel="alternate" href="https://www.sec.gov/Archives/edgar/data/1045810/8k.htm" />
          <updated>2026-12-10T15:00:00Z</updated>
          <summary>Current report Item 2.02 Results of Operations.</summary>
        </entry>
      </feed>`;

    const items = parseFeedSafe(atomXml, {
      sourceId: 'sec-edgar-8k',
      sourceName: 'SEC EDGAR 8-K Atom Firehose',
      domain: 'sec.gov',
      tier: 'PRIMARY_REGULATORY',
    });

    expect(items).toHaveLength(1);
    expect(items[0].wireOriginTag).toBe('SEC_EDGAR');
    expect(items[0].url).toBe(
      'https://www.sec.gov/Archives/edgar/data/1045810/8k.htm',
    );
  });
});

// ---------------------------------------------------------------------------
// 6. Circuit Breaker FSM & Google News Quota Cap
// ---------------------------------------------------------------------------

describe('createVerificationPoller circuit breaker FSM & quotas', () => {
  it('transitions standard source CLOSED -> OPEN (after 3 failures) -> HALF_OPEN -> CLOSED', async () => {
    let now = 1_700_000_000_000;
    const feed: FeedSourceRow = {
      id: 'bbc-business',
      name: 'BBC Business',
      url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
      tier: 'EDITORIAL_T1',
      domain: 'bbc.co.uk',
      pollIntervalSec: 60,
      etag: null,
      lastModified: null,
      lastPolledAt: null,
      lastSuccessAt: null,
      circuitState: 'CLOSED',
      consecutiveFailures: 0,
      circuitOpenUntil: null,
      enabled: true,
    };

    const repo = createInMemoryPollerRepo([feed]);
    const healthEvents: FeedCircuitStatus[][] = [];
    let shouldSucceed = false;

    const poller = createVerificationPoller({
      repo,
      nowFn: () => now,
      onFeedHealthChange: (circuits) => healthEvents.push(circuits),
      fetchImpl: async () => {
        if (!shouldSucceed) {
          return makeMockResponse({ status: 503, bodyText: 'Service Unavailable' });
        }
        return makeMockResponse({
          status: 200,
          bodyText: `<?xml version="1.0"?><rss version="2.0"><channel><title>BBC</title><item><title>Market Update</title><link>https://bbc.co.uk/1</link></item></channel></rss>`,
        });
      },
    });

    // Failure 1 -> CLOSED
    await poller.pollDueSources();
    expect(poller.getCircuits()[0].circuitState).toBe('CLOSED');
    expect(poller.getCircuits()[0].consecutiveFailures).toBe(1);

    // Failure 2 -> CLOSED
    now += 61_000;
    await poller.pollDueSources();
    expect(poller.getCircuits()[0].circuitState).toBe('CLOSED');
    expect(poller.getCircuits()[0].consecutiveFailures).toBe(2);

    // Failure 3 -> OPEN (15m cooldown)
    now += 61_000;
    await poller.pollDueSources();
    expect(poller.getCircuits()[0].circuitState).toBe('OPEN');
    expect(poller.getCircuits()[0].consecutiveFailures).toBe(3);
    expect(healthEvents.length).toBe(1);

    // Still inside 15m cooldown -> skipped
    now += 5 * 60_000;
    shouldSucceed = true;
    const skippedItems = await poller.pollDueSources();
    expect(skippedItems).toHaveLength(0);
    expect(poller.getCircuits()[0].circuitState).toBe('OPEN');

    // Cooldown elapsed -> HALF_OPEN probe succeeds -> CLOSED
    now += 11 * 60_000;
    const recoveredItems = await poller.pollDueSources();
    expect(recoveredItems).toHaveLength(1);
    expect(poller.getCircuits()[0].circuitState).toBe('CLOSED');
    expect(poller.getCircuits()[0].consecutiveFailures).toBe(0);
    expect(healthEvents.length).toBe(2);
  });

  it('trips GDELT circuit to OPEN with 60m cooldown and fallbackActive=true after 2 non-JSON responses', async () => {
    let now = 1_700_000_000_000;
    const gdeltFeed: FeedSourceRow = {
      id: GDELT_SOURCE_ID,
      name: 'GDELT DOC 2.0',
      url: 'https://api.gdeltproject.org/api/v2/doc/doc?query=earnings&format=json',
      tier: 'SECONDARY_TRADE',
      domain: 'gdeltproject.org',
      pollIntervalSec: 900,
      etag: null,
      lastModified: null,
      lastPolledAt: null,
      lastSuccessAt: null,
      circuitState: 'CLOSED',
      consecutiveFailures: 0,
      circuitOpenUntil: null,
      enabled: true,
    };

    const repo = createInMemoryPollerRepo([gdeltFeed]);
    const poller = createVerificationPoller({
      repo,
      nowFn: () => now,
      fetchImpl: async () =>
        makeMockResponse({
          status: 200,
          headers: { 'content-type': 'text/html' },
          bodyText: '<html>Rate limit exceeded</html>',
        }),
    });

    // Non-JSON #1 -> CLOSED
    await poller.pollDueSources();
    expect(poller.getCircuits()[0].circuitState).toBe('CLOSED');
    expect((poller.getCircuits()[0] as TestCircuitStatus).fallbackActive).toBe(
      false,
    );

    // Non-JSON #2 -> OPEN (60m cooldown) + fallbackActive: true
    now += 901_000;
    await poller.pollDueSources();
    const circuit = poller.getCircuits()[0] as TestCircuitStatus;
    expect(circuit.circuitState).toBe('OPEN');
    expect(circuit.fallbackActive).toBe(true);
    expect(circuit.circuitOpenUntil).toBe(
      new Date(now + 60 * 60 * 1000).toISOString(),
    );
  });

  it('enforces hard 20/hour Google News decode cap in api_quota_ledger', () => {
    const repo = createInMemoryPollerRepo([]);
    const now = Date.UTC(2026, 11, 10, 14, 15, 0);

    for (let i = 0; i < GNEWS_DECODE_HOURLY_CAP; i += 1) {
      expect(canDecodeGoogleNewsUrl(repo, now)).toBe(true);
      expect(consumeGoogleNewsDecodeQuota(repo, now)).toBe(true);
    }

    expect(canDecodeGoogleNewsUrl(repo, now)).toBe(false);
    expect(consumeGoogleNewsDecodeQuota(repo, now)).toBe(false);

    // Next hour resets window
    const nextHour = Date.UTC(2026, 11, 10, 15, 0, 0);
    expect(canDecodeGoogleNewsUrl(repo, nextHour)).toBe(true);
  });
});
