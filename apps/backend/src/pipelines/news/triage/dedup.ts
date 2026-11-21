import crypto from 'node:crypto';
import type { NoiseBlocklistEntry, NewsTriageRecord } from '@meridian/shared';
import {
  computeHeadlineSimHash,
  computeHeadlineSimilarity,
  normalizeHeadlineForCluster,
} from '../dedup.js';

export const DEFAULT_NOISE_BLOCKLIST: readonly NoiseBlocklistEntry[] = [
  {
    id: 'blk_domain_fool',
    kind: 'domain',
    pattern: 'fool.com',
    reason: 'Motley Fool promotional listicle domain',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_domain_zacks',
    kind: 'domain',
    pattern: 'zacks.com',
    reason: 'Auto-generated Zacks rank filler',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_domain_investorplace',
    kind: 'domain',
    pattern: 'investorplace.com',
    reason: 'Clickbait retail listicles',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_domain_tipranks',
    kind: 'domain',
    pattern: 'tipranks.com',
    reason: 'Automated aggregator listicles',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_domain_benzinga_opinion',
    kind: 'domain',
    pattern: 'benzinga.com/opinion',
    reason: 'Opinion listicles',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_regex_numbered_stocks',
    kind: 'title_regex',
    pattern:
      '^\\d+\\s+(?:ai\\s+|tech\\s+|growth\\s+|dividend\\s+|top\\s+|best\\s+|unstoppable\\s+|no-brainer\\s+|monster\\s+)*(?:stocks?|reasons?|things?|etfs?|ways?)\\b',
    reason: 'Numbered stock listicle clickbait (e.g., "3 Stocks Better Than Nvidia")',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_regex_better_than',
    kind: 'title_regex',
    pattern: '\\b(?:\\d+\\s+)?stocks?\\s+(?:better|smarter|cheaper)\\s+than\\b',
    reason: 'Comparison clickbait listicle',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_regex_should_you_buy',
    kind: 'title_regex',
    pattern: '\\bshould\\s+you\\s+buy\\b|\\bis\\s+.+\\s+stock\\s+a\\s+buy\\b',
    reason: '"Should you buy" retail clickbait',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_regex_if_you_invested',
    kind: 'title_regex',
    pattern: '\\bif\\s+you\\s+invested\\s+\\$?[\\d,]+\\b',
    reason: 'Retrospective "If you invested $1,000" filler',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_regex_cramer',
    kind: 'title_regex',
    pattern: '\\bjim\\s+cramer\\s+says\\b',
    reason: 'TV pundit recap noise',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_regex_price_prediction',
    kind: 'title_regex',
    pattern:
      '\\bprice\\s+prediction\\s+20[23]\\d\\b|\\bwhere\\s+will\\s+.+\\s+be\\s+in\\s+\\d+\\s+years?\\b',
    reason: 'Speculative multi-year price prediction clickbait',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'blk_regex_technical_analysis',
    kind: 'title_regex',
    pattern: '^technical\\s+analysis\\s*:',
    reason: 'Automated chart commentary',
    hitCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export interface BlocklistMatchResult {
  blocked: boolean;
  matchedEntry?: NoiseBlocklistEntry;
  reason?: string;
}

/**
 * Evaluate a headline/URL/source against the default clickbait blocklist plus
 * any owner-trained blocklist entries stored in SQLite.
 */
export function matchesNoiseBlocklist(
  item: { title: string; url: string; source: string },
  customEntries: readonly NoiseBlocklistEntry[] = [],
): BlocklistMatchResult {
  const allEntries: NoiseBlocklistEntry[] = [
    ...DEFAULT_NOISE_BLOCKLIST,
    ...customEntries,
  ];
  const lowerUrl = (item.url ?? '').toLowerCase();
  const lowerSource = (item.source ?? '').toLowerCase();
  const cleanTitle = (item.title ?? '').trim();

  for (const entry of allEntries) {
    const pat = entry.pattern.trim();
    if (!pat) continue;

    if (entry.kind === 'domain') {
      const domainPat = pat.toLowerCase();
      if (lowerUrl.includes(domainPat) || lowerSource.includes(domainPat)) {
        return {
          blocked: true,
          matchedEntry: entry,
          reason: entry.reason ?? `Blocked domain: ${entry.pattern}`,
        };
      }
    } else if (entry.kind === 'source') {
      if (lowerSource === pat.toLowerCase() || lowerSource.includes(pat.toLowerCase())) {
        return {
          blocked: true,
          matchedEntry: entry,
          reason: entry.reason ?? `Blocked source: ${entry.pattern}`,
        };
      }
    } else if (entry.kind === 'title_regex') {
      try {
        const cleanedPattern = pat.replace(/^\/|\/[a-z]*$/gi, '');
        const re = new RegExp(cleanedPattern, 'i');
        if (re.test(cleanTitle)) {
          return {
            blocked: true,
            matchedEntry: entry,
            reason: entry.reason ?? `Blocked title pattern: ${entry.pattern}`,
          };
        }
      } catch {
        if (cleanTitle.toLowerCase().includes(pat.toLowerCase())) {
          return {
            blocked: true,
            matchedEntry: entry,
            reason: entry.reason ?? `Blocked title substring: ${entry.pattern}`,
          };
        }
      }
    }
  }

  return { blocked: false };
}

/**
 * Compute a stable story cluster key from normalized headline tokens + primary ticker.
 */
export function computeStoryClusterKey(
  title: string,
  tickers: readonly string[] = [],
): string {
  const { tokens } = normalizeHeadlineForCluster(title);
  const sortedCore = Array.from(tokens).sort().slice(0, 6);
  const primaryTicker = tickers[0]?.toUpperCase() ?? 'MACRO';
  const basis = `${primaryTicker}|${sortedCore.join('_')}`;
  const hash = crypto
    .createHash('sha256')
    .update(basis)
    .digest('hex')
    .slice(0, 16);
  return `story_${hash}`;
}

/**
 * Extract a reusable `noise_blocklist` rule when the user clicks `[False Alarm — Train Filter]`
 * in Discord or the Web UI.
 */
export function extractBlocklistPatternFromFalseAlarm(
  record: Pick<NewsTriageRecord, 'headline' | 'url' | 'source'>,
): {
  kind: 'domain' | 'title_regex' | 'source';
  pattern: string;
  reason: string;
} {
  const { tokens, cleanedTitle } = normalizeHeadlineForCluster(record.headline);
  const coreTokens = Array.from(tokens).slice(0, 4);
  if (coreTokens.length >= 2) {
    const escapedTokens = coreTokens.map((t) =>
      t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    );
    return {
      kind: 'title_regex',
      pattern: `(?=.*\\b${escapedTokens.join('\\b)(?=.*\\b')})`,
      reason: `User-trained false alarm filter from: "${cleanedTitle.slice(0, 72)}"`,
    };
  }
  return {
    kind: 'title_regex',
    pattern: cleanedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 64),
    reason: `User-trained false alarm filter from: "${cleanedTitle.slice(0, 72)}"`,
  };
}

export interface Stage0CandidateInput {
  articleId?: string;
  title: string;
  snippet?: string;
  url: string;
  source: string;
  publishedAt: string;
  tickers?: string[];
  isFiling?: boolean;
}

export interface Stage0EvalResult {
  passed: boolean;
  dropReason?: 'stale_article' | 'duplicate_url' | 'duplicate_story' | 'noise_blocklist';
  matchedBlocklistEntry?: NoiseBlocklistEntry;
  clusterKey: string;
  simHash: string;
  sourceCount: number;
  sources: string[];
  isCorroboration: boolean;
}

interface TrackedStoryCluster {
  clusterKey: string;
  representativeTitle: string;
  simHash: string;
  tickers: string[];
  urls: Set<string>;
  sources: Set<string>;
  firstSeenMs: number;
  lastSeenMs: number;
}

export interface Stage0FilterOptions {
  maxAgeMs?: number;
  clusterWindowMs?: number;
  similarityThreshold?: number;
  skipFreshnessGate?: boolean;
}

/**
 * Stage 0 — Hard Gate, Deduplication & Clickbait Filter (0ms, 0 Gemini tokens).
 * - Rejects stale articles (> 2 hours old for live alerting unless skipFreshnessGate=true)
 * - Rejects exact URL duplicates
 * - Rejects noise_blocklist matches (default + user-trained SQLite blocklist)
 * - Clusters near-duplicate syndications (Jaccard/overlap >= 0.70 or matching story fingerprint
 *   within 12h), tracking multi-source corroboration counts (`sourceCount` & `sources`).
 */
export class Stage0DedupFilter {
  private readonly maxAgeMs: number;
  private readonly clusterWindowMs: number;
  private readonly similarityThreshold: number;
  private readonly defaultSkipFreshness: boolean;

  private readonly seenUrls = new Map<string, number>();
  private readonly storyClusters = new Map<string, TrackedStoryCluster>();

  constructor(options: Stage0FilterOptions = {}) {
    this.maxAgeMs = options.maxAgeMs ?? 2 * 60 * 60 * 1000; // 2 hours
    this.clusterWindowMs = options.clusterWindowMs ?? 12 * 60 * 60 * 1000; // 12 hours
    this.similarityThreshold = options.similarityThreshold ?? 0.7;
    this.defaultSkipFreshness = options.skipFreshnessGate ?? false;
  }

  private pruneExpired(nowMs: number): void {
    const cutoff = nowMs - this.clusterWindowMs;
    for (const [url, ts] of this.seenUrls.entries()) {
      if (ts < cutoff) this.seenUrls.delete(url);
    }
    for (const [key, cluster] of this.storyClusters.entries()) {
      if (cluster.lastSeenMs < cutoff) this.storyClusters.delete(key);
    }
  }

  evaluate(
    item: Stage0CandidateInput,
    options: {
      customBlocklist?: readonly NoiseBlocklistEntry[];
      now?: Date;
      skipFreshnessGate?: boolean;
    } = {},
  ): Stage0EvalResult {
    const now = options.now ?? new Date();
    const nowMs = now.getTime();
    this.pruneExpired(nowMs);

    const cleanUrl = (item.url ?? '').trim().toLowerCase();
    const cleanSource = (item.source ?? 'Unknown').trim();
    const tickers = (item.tickers ?? []).map((t) => t.toUpperCase());
    const simHash = computeHeadlineSimHash(item.title);
    let clusterKey = computeStoryClusterKey(item.title, tickers);

    // 1. Noise & Clickbait Blocklist Gate (0 tokens)
    const blockCheck = matchesNoiseBlocklist(
      { title: item.title, url: item.url, source: cleanSource },
      options.customBlocklist,
    );
    if (blockCheck.blocked) {
      return {
        passed: false,
        dropReason: 'noise_blocklist',
        matchedBlocklistEntry: blockCheck.matchedEntry,
        clusterKey,
        simHash,
        sourceCount: 1,
        sources: [cleanSource],
        isCorroboration: false,
      };
    }

    // 2. Freshness Gate (2-hour cutoff for live alerting)
    const skipFreshness =
      options.skipFreshnessGate ?? this.defaultSkipFreshness;
    if (!skipFreshness && item.publishedAt) {
      const pubMs = Date.parse(item.publishedAt);
      if (Number.isFinite(pubMs) && nowMs - pubMs > this.maxAgeMs) {
        return {
          passed: false,
          dropReason: 'stale_article',
          clusterKey,
          simHash,
          sourceCount: 1,
          sources: [cleanSource],
          isCorroboration: false,
        };
      }
    }

    // 3. Exact URL Match Gate
    if (cleanUrl && this.seenUrls.has(cleanUrl)) {
      const existingCluster = Array.from(this.storyClusters.values()).find((c) =>
        c.urls.has(cleanUrl),
      );
      return {
        passed: false,
        dropReason: 'duplicate_url',
        clusterKey: existingCluster?.clusterKey ?? clusterKey,
        simHash,
        sourceCount: existingCluster ? existingCluster.sources.size : 1,
        sources: existingCluster
          ? Array.from(existingCluster.sources)
          : [cleanSource],
        isCorroboration: false,
      };
    }

    // 4. Story Cluster & Multi-Outlet Syndication Match (SimHash / Jaccard >= 0.70 within 12h)
    let matchedCluster = this.storyClusters.get(clusterKey) ?? null;

    if (!matchedCluster) {
      for (const candidate of this.storyClusters.values()) {
        const sharesTicker =
          tickers.length === 0 ||
          candidate.tickers.length === 0 ||
          tickers.some((t) => candidate.tickers.includes(t));
        const similarity = computeHeadlineSimilarity(
          item.title,
          candidate.representativeTitle,
        );
        const threshold = sharesTicker
          ? Math.min(this.similarityThreshold, 0.58)
          : this.similarityThreshold;
        if (similarity >= threshold || candidate.simHash === simHash) {
          matchedCluster = candidate;
          clusterKey = candidate.clusterKey;
          break;
        }
      }
    }

    if (cleanUrl) {
      this.seenUrls.set(cleanUrl, nowMs);
    }

    if (matchedCluster) {
      const hadSource = matchedCluster.sources.has(cleanSource);
      matchedCluster.sources.add(cleanSource);
      if (cleanUrl) matchedCluster.urls.add(cleanUrl);
      matchedCluster.lastSeenMs = nowMs;
      for (const t of tickers) {
        if (!matchedCluster.tickers.includes(t)) {
          matchedCluster.tickers.push(t);
        }
      }

      const sourceCount = matchedCluster.sources.size;
      const sources = Array.from(matchedCluster.sources);

      // If the exact same source republished a near-identical headline, drop as duplicate_story.
      // If a NEW independent outlet corroborated the story, mark isCorroboration=true so
      // Stage 1 (+25 corroboration boost) and Stage 3 (cooldown / >=3-source escalation) can evaluate it!
      if (hadSource) {
        return {
          passed: false,
          dropReason: 'duplicate_story',
          clusterKey,
          simHash,
          sourceCount,
          sources,
          isCorroboration: false,
        };
      }

      return {
        passed: true,
        clusterKey,
        simHash,
        sourceCount,
        sources,
        isCorroboration: true,
      };
    }

    // New story cluster
    const newCluster: TrackedStoryCluster = {
      clusterKey,
      representativeTitle: item.title,
      simHash,
      tickers: [...tickers],
      urls: new Set(cleanUrl ? [cleanUrl] : []),
      sources: new Set([cleanSource]),
      firstSeenMs: nowMs,
      lastSeenMs: nowMs,
    };
    this.storyClusters.set(clusterKey, newCluster);

    return {
      passed: true,
      clusterKey,
      simHash,
      sourceCount: 1,
      sources: [cleanSource],
      isCorroboration: false,
    };
  }

  getClusterSourceCount(clusterKey: string): number {
    return this.storyClusters.get(clusterKey)?.sources.size ?? 1;
  }

  getClusterSources(clusterKey: string): string[] {
    const cluster = this.storyClusters.get(clusterKey);
    return cluster ? Array.from(cluster.sources) : [];
  }

  reset(): void {
    this.seenUrls.clear();
    this.storyClusters.clear();
  }
}
