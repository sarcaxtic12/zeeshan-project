import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  normalizeTickerSymbol,
  type ClusterSourceChip,
  type ExposureImpactCard,
  type FeedCircuitStatus,
  type VerificationTier,
  type VerifiedStoryCluster,
  type VerifyCheckResponse,
} from '@meridian/shared';
import {
  blobToFloat32,
  canonicalizeUrl,
  cosineSimilarity,
  embedText,
  normalizeTitle,
} from '../engine/cluster/dedupAndCluster.js';
import {
  extractArticleSafe,
  type SafeExtractOptions,
} from '../engine/extract/safeExtractor.js';
import {
  CALM_FRAMING_TEMPLATES,
  type ClusterSynthesis,
} from '../engine/llm/synthesizeCluster.js';
import { mapClusterExposure } from '../engine/market/exposureMapper.js';
import {
  classifyTimingState,
  getMarketSession,
} from '../engine/market/timingClassifier.js';
import {
  classifyDomainTier,
  detectArticleFlags,
  scoreCluster,
} from '../engine/verify/scoreCluster.js';
import type {
  EngineArticleRow,
  EventClusterRow,
  NewsEngineRepo,
} from '../storage/repos/newsEngineRepo.js';
import type { StorageAdapter } from '../types/container.js';

const VERIFY_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_RATE_LIMIT_MAX = 15;
const CLUSTER_MATCH_COSINE_THRESHOLD = 0.78;
const ROLLING_48H_MS = 48 * 60 * 60 * 1000;
const VALID_VERIFICATION_TIERS = new Set<VerificationTier>([
  'confirmed',
  'corroborated',
  'single_source',
  'unverified_disputed',
]);

const VerifyCheckBodySchema = z.object({
  input: z.string().trim().min(3).max(1500),
  title: z.string().trim().max(300).optional(),
});

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

function isHttpUrlInput(input: string): boolean {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed) || /\s/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractCandidateTickers(text: string): string[] {
  const matches = text.match(/\$[A-Z]{1,5}(?:\.TO)?\b|\b[A-Z]{2,5}\.TO\b/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = normalizeTickerSymbol(raw.replace(/^\$/, ''));
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function tokenizeForOverlap(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 4);
  return new Set(tokens);
}

function tokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter += 1;
  }
  return inter / (a.size + b.size - inter);
}

function parseSynthesis(raw: string | null): {
  synthesis: ClusterSynthesis | null;
  aiDisclosure: 'ai_synthesized' | 'deterministic_extractive';
} {
  if (!raw) {
    return { synthesis: null, aiDisclosure: 'deterministic_extractive' };
  }
  try {
    const parsed = JSON.parse(raw) as {
      synthesis?: ClusterSynthesis;
      aiDisclosure?: 'ai_synthesized' | 'deterministic_extractive';
      headline?: string;
    };
    if (parsed && typeof parsed === 'object' && parsed.synthesis) {
      return {
        synthesis: parsed.synthesis,
        aiDisclosure:
          parsed.aiDisclosure === 'ai_synthesized'
            ? 'ai_synthesized'
            : 'deterministic_extractive',
      };
    }
    if (parsed && typeof parsed.headline === 'string') {
      return {
        synthesis: parsed as unknown as ClusterSynthesis,
        aiDisclosure: 'deterministic_extractive',
      };
    }
  } catch {
    // Malformed synthesis JSON falls back to deterministic extraction
  }
  return { synthesis: null, aiDisclosure: 'deterministic_extractive' };
}

export function hydrateVerifiedCluster(
  cluster: EventClusterRow,
  repo: NewsEngineRepo,
  fxRateCadPerUsd: number | null,
): VerifiedStoryCluster {
  const articles = repo.getEngineArticlesByCluster(cluster.id);
  const sources: ClusterSourceChip[] = articles.map((a, idx) => ({
    sourceId: `S${idx + 1}`,
    articleId: a.id,
    sourceName: a.sourceName,
    domain: a.domain,
    tier: a.sourceTier,
    url: a.canonicalUrl,
    publishedAt: new Date(a.publishedAt).toISOString(),
    extractionStatus: a.extractionStatus,
    verbatimPassage: a.verbatimPassage ?? (a.excerpt ? a.excerpt.slice(0, 320) : null),
  }));

  const impactRows = repo.getClusterMarketImpacts(cluster.id);
  const { synthesis, aiDisclosure } = parseSynthesis(cluster.synthesisJson);

  const mechanismBySymbol = new Map<string, string>();
  if (synthesis?.impactMechanisms) {
    for (const m of synthesis.impactMechanisms) {
      mechanismBySymbol.set(normalizeTickerSymbol(m.symbol), m.mechanism);
    }
  }

  const impacts: ExposureImpactCard[] = impactRows.map((row) => {
    const priceNative = row.quotePrice;
    const priceCurrency = row.quoteCurrency;
    const priceCad =
      priceNative == null
        ? null
        : priceCurrency === 'CAD'
          ? priceNative
          : fxRateCadPerUsd != null
            ? Number((priceNative * fxRateCadPerUsd).toFixed(4))
            : null;
    return {
      symbol: row.symbol,
      hopCount: row.hopCount,
      exposureScore: row.exposureScore,
      pathLabels: row.exposurePath,
      mechanismSummary:
        mechanismBySymbol.get(row.symbol) ??
        row.exposurePath.join(' -> '),
      marketSession: row.marketSession,
      timingState: row.timingState,
      priceNative,
      priceCurrency,
      priceCad,
      deltaSinceWirePct: row.deltaSinceWirePct,
      intradayZScore: row.intradayZScore,
      relativeVolume: row.relativeVolume,
      quoteLagSec: row.quoteLagSec,
      quoteDelayWarning: row.quoteDelayWarning,
      peadWatch: row.peadWatch,
    };
  });

  const primaryTiming =
    impacts[0]?.timingState ?? 'NO_MATERIAL_REACTION_OR_PRICED_PRIOR';

  const confirmedFacts =
    synthesis?.confirmedFacts ??
    (sources.length > 0 && cluster.verificationScore >= 5.5
      ? [
          {
            statement: cluster.canonicalTitle,
            sourceIds: [sources[0].sourceId],
          },
        ]
      : []);

  const unverifiedOrSpeculativeClaims =
    synthesis?.unverifiedOrSpeculativeClaims ??
    (sources.length > 0 && cluster.verificationScore < 5.5
      ? [
          {
            statement: cluster.canonicalTitle,
            sourceIds: [sources[0].sourceId],
            forceDemotedReason: null,
          },
        ]
      : []);

  return {
    clusterId: cluster.id,
    headline: synthesis?.headline ?? cluster.canonicalTitle,
    verificationTier: cluster.verificationTier,
    verificationScore: cluster.verificationScore,
    roundedScore: cluster.verificationAudit.roundedScore,
    paywallLimited: cluster.paywallLimited,
    firstSeenAt: new Date(cluster.firstSeenAt).toISOString(),
    lastSeenAt: new Date(cluster.lastSeenAt).toISOString(),
    wireAnchorAt: cluster.wireAnchorAt
      ? new Date(cluster.wireAnchorAt).toISOString()
      : null,
    sources,
    audit: cluster.verificationAudit,
    confirmedFacts,
    unverifiedOrSpeculativeClaims,
    calmActionFraming:
      synthesis?.calmActionFraming ?? CALM_FRAMING_TEMPLATES[primaryTiming],
    impacts,
    aiDisclosure,
  };
}

export interface VerifyRouterDeps {
  repo: NewsEngineRepo;
  storage: StorageAdapter;
  getFeedCircuits: () => FeedCircuitStatus[];
  embedModel?: string;
  customEmbedder?: (text: string) => Promise<Float32Array>;
  extractOptions?: SafeExtractOptions;
  disableLiveNetwork?: boolean;
}

export function createVerifyRouter(deps: VerifyRouterDeps): Router {
  const router = Router();
  const rateLimitBuckets = new Map<string, number[]>();

  function checkVerifyRateLimit(key: string, nowMs: number): boolean {
    const cutoff = nowMs - VERIFY_RATE_LIMIT_WINDOW_MS;
    const timestamps = (rateLimitBuckets.get(key) ?? []).filter((t) => t > cutoff);
    if (timestamps.length >= VERIFY_RATE_LIMIT_MAX) {
      rateLimitBuckets.set(key, timestamps);
      return false;
    }
    timestamps.push(nowMs);
    rateLimitBuckets.set(key, timestamps);
    return true;
  }

  async function findBestMatchingCluster(
    queryText: string,
    canonicalUrl?: string | null,
  ): Promise<EventClusterRow | null> {
    if (canonicalUrl) {
      const existing = deps.repo.getEngineArticleByUrl(canonicalUrl);
      if (existing?.clusterId) {
        const byArticle = deps.repo.getEventClusterById(existing.clusterId);
        if (byArticle) return byArticle;
      }
    }

    const sinceMs = Date.now() - ROLLING_48H_MS;
    const recentClusters = deps.repo.listRecentClustersWithEmbeddings(sinceMs, 2000);
    if (recentClusters.length === 0) return null;

    const clustersWithVec = recentClusters.filter((c) => c.anchorEmbedding != null);
    if (clustersWithVec.length > 0 && (deps.customEmbedder || !deps.disableLiveNetwork)) {
      try {
        const queryVec = await embedText(queryText, {
          modelId: deps.embedModel,
          customEmbedder: deps.customEmbedder,
        });
        let best: EventClusterRow | null = null;
        let bestSim = 0;
        for (const c of clustersWithVec) {
          if (!c.anchorEmbedding) continue;
          const sim = cosineSimilarity(queryVec, blobToFloat32(c.anchorEmbedding));
          if (sim >= CLUSTER_MATCH_COSINE_THRESHOLD && sim > bestSim) {
            bestSim = sim;
            best = c;
          }
        }
        if (best) return best;
      } catch {
        // Fall through to lexical overlap match if embedder unavailable
      }
    }

    const queryTokens = tokenizeForOverlap(queryText);
    const normQuery = normalizeTitle(queryText);
    let bestLex: EventClusterRow | null = null;
    let bestOverlap = 0;
    for (const c of recentClusters) {
      if (normQuery.length >= 12 && normalizeTitle(c.canonicalTitle) === normQuery) {
        return c;
      }
      const overlap = tokenJaccard(queryTokens, tokenizeForOverlap(c.canonicalTitle));
      if (overlap >= 0.45 && overlap > bestOverlap) {
        bestOverlap = overlap;
        bestLex = c;
      }
    }
    return bestLex;
  }

  function buildExposureCardsForQuery(
    title: string,
    text: string,
    verificationScore: number,
    now: Date,
  ): ExposureImpactCard[] {
    const candidates = mapClusterExposure({
      directTickers: extractCandidateTickers(`${title} ${text}`),
      title,
      text,
      macroFactors: deps.repo.listMacroFactors(),
      profiles: deps.repo.listTickerProfiles(),
      edges: deps.repo.listAllExposureEdges(),
    }).slice(0, 6);

    return candidates.map((c) => {
      const session = getMarketSession(c.symbol, now);
      const halt = deps.repo.getActiveHalt(c.symbol);
      const timing = classifyTimingState({
        isHalted: Boolean(halt),
        marketSession: session,
        verificationScore,
        hopCount: c.hopCount,
        dtMinutes: 0,
        dtMarketMinutes: 0,
        intradayZScore: null,
        relativeVolume: null,
        quoteLagSec: null,
      });
      return {
        symbol: c.symbol,
        hopCount: c.hopCount,
        exposureScore: c.exposureScore,
        pathLabels: c.pathLabels,
        mechanismSummary: c.mechanismSummary,
        marketSession: session,
        timingState: timing.timingState,
        priceNative: null,
        priceCurrency: c.symbol.endsWith('.TO') ? 'CAD' : 'USD',
        priceCad: null,
        deltaSinceWirePct: null,
        intradayZScore: null,
        relativeVolume: null,
        quoteLagSec: null,
        quoteDelayWarning: timing.quoteDelayWarning,
        peadWatch: timing.peadWatch,
      };
    });
  }

  // POST /api/verify/check
  router.post(
    '/verify/check',
    asyncHandler(async (req, res) => {
      const rateKey = req.user?.id ?? req.ip ?? 'anonymous';
      if (!checkVerifyRateLimit(rateKey, Date.now())) {
        res.status(429).json({
          error: 'rate_limited',
          message: 'Too many verification requests. Please wait a few minutes.',
        });
        return;
      }

      const parsed = VerifyCheckBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'invalid_verify_request',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const { input, title: optionalTitle } = parsed.data;
      const now = new Date();
      const fx = await deps.storage.getLatestFxRate();
      const fxRate = fx?.rate ?? null;

      if (isHttpUrlInput(input)) {
        const extracted = await extractArticleSafe(input, {
          ...deps.extractOptions,
          robotsCache: deps.extractOptions?.robotsCache ?? {
            get: (origin) => deps.repo.getRobotsCache(origin),
            set: (row) => deps.repo.upsertRobotsCache(row),
          },
        });

        const canonicalUrl = canonicalizeUrl(
          extracted.canonicalUrl || input,
          extracted.canonicalUrl,
        );
        const domain = extracted.domain;
        const sourceTier = classifyDomainTier(domain);
        const inspectedTitle = extracted.title ?? optionalTitle ?? null;
        const inspectedExcerpt = extracted.excerpt ?? null;
        const queryText = [inspectedTitle, inspectedExcerpt].filter(Boolean).join('. ');

        const matchedRow =
          !extracted.ssrfBlockedReason && queryText.length > 0
            ? await findBestMatchingCluster(queryText, canonicalUrl)
            : await findBestMatchingCluster(canonicalUrl, canonicalUrl);

        if (matchedRow) {
          const hydrated = hydrateVerifiedCluster(matchedRow, deps.repo, fxRate);
          const payload: VerifyCheckResponse = {
            mode: 'url_inspected',
            matchedCluster: hydrated,
            inspectedUrl: {
              canonicalUrl,
              domain,
              sourceTier,
              extractionStatus: extracted.extractionStatus,
              title: inspectedTitle,
              excerpt: inspectedExcerpt,
              robotsAllowed: extracted.robotsAllowed,
              ssrfBlockedReason: extracted.ssrfBlockedReason,
            },
            verificationTier: hydrated.verificationTier,
            verificationScore: hydrated.verificationScore,
            roundedScore: hydrated.roundedScore,
            audit: hydrated.audit,
            relatedSources: hydrated.sources,
            impacts: hydrated.impacts,
            checkedAt: now.toISOString(),
          };
          res.json(payload);
          return;
        }

        const articleId = `check_${crypto.createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 16)}`;
        const flags = detectArticleFlags(
          inspectedTitle ?? '',
          extracted.textContent ?? inspectedExcerpt ?? '',
          domain,
          sourceTier,
        );
        const scored = extracted.ssrfBlockedReason
          ? scoreCluster([])
          : scoreCluster([
              {
                id: articleId,
                sourceName: domain || 'Submitted URL',
                domain,
                tier: sourceTier,
                extractionStatus: extracted.extractionStatus,
                title: inspectedTitle ?? canonicalUrl,
                text: extracted.textContent ?? inspectedExcerpt ?? '',
                publishedAt: now.getTime(),
                outboundLinks: extracted.outboundLinks,
                flags,
              },
            ]);

        const impacts = extracted.ssrfBlockedReason
          ? []
          : buildExposureCardsForQuery(
              inspectedTitle ?? '',
              extracted.textContent ?? inspectedExcerpt ?? '',
              scored.audit.finalScore,
              now,
            );

        const relatedSources: ClusterSourceChip[] = extracted.ssrfBlockedReason
          ? []
          : [
              {
                sourceId: 'S1',
                articleId,
                sourceName: domain || 'Submitted URL',
                domain,
                tier: sourceTier,
                url: canonicalUrl,
                publishedAt: now.toISOString(),
                extractionStatus: extracted.extractionStatus,
                verbatimPassage: extracted.verbatimPassage,
              },
            ];

        const payload: VerifyCheckResponse = {
          mode: 'url_inspected',
          matchedCluster: null,
          inspectedUrl: {
            canonicalUrl,
            domain,
            sourceTier,
            extractionStatus: extracted.extractionStatus,
            title: inspectedTitle,
            excerpt: inspectedExcerpt,
            robotsAllowed: extracted.robotsAllowed,
            ssrfBlockedReason: extracted.ssrfBlockedReason,
          },
          verificationTier: scored.audit.tier,
          verificationScore: scored.audit.finalScore,
          roundedScore: scored.audit.roundedScore,
          audit: scored.audit,
          relatedSources,
          impacts,
          checkedAt: now.toISOString(),
        };
        res.json(payload);
        return;
      }

      // Plain-text rumor / headline verification
      const queryText = optionalTitle ? `${optionalTitle}. ${input}` : input;
      const matchedRow = await findBestMatchingCluster(queryText);

      if (matchedRow) {
        const hydrated = hydrateVerifiedCluster(matchedRow, deps.repo, fxRate);
        const payload: VerifyCheckResponse = {
          mode: 'claim_matched',
          matchedCluster: hydrated,
          verificationTier: hydrated.verificationTier,
          verificationScore: hydrated.verificationScore,
          roundedScore: hydrated.roundedScore,
          audit: hydrated.audit,
          relatedSources: hydrated.sources,
          impacts: hydrated.impacts,
          checkedAt: now.toISOString(),
        };
        res.json(payload);
        return;
      }

      // Zero fabricated sources for uncorroborated claims
      const emptyScored = scoreCluster([]);
      const payload: VerifyCheckResponse = {
        mode: 'uncorroborated_claim',
        matchedCluster: null,
        verificationTier: 'unverified_disputed',
        verificationScore: 1.0,
        roundedScore: 1,
        audit: emptyScored.audit,
        relatedSources: [],
        impacts: buildExposureCardsForQuery(optionalTitle ?? input, input, 1.0, now),
        checkedAt: now.toISOString(),
      };
      res.json(payload);
    }),
  );

  // GET /api/feed/verified
  router.get(
    '/feed/verified',
    asyncHandler(async (req, res) => {
      const rawTier =
        typeof req.query.tier === 'string' ? req.query.tier.trim() : undefined;
      const tier =
        rawTier && VALID_VERIFICATION_TIERS.has(rawTier as VerificationTier)
          ? (rawTier as VerificationTier)
          : undefined;
      const symbol =
        typeof req.query.symbol === 'string' && req.query.symbol.trim().length > 0
          ? normalizeTickerSymbol(req.query.symbol)
          : undefined;
      const rawLimit =
        typeof req.query.limit === 'string'
          ? Number.parseInt(req.query.limit, 10)
          : 50;
      const limit = Number.isInteger(rawLimit)
        ? Math.max(1, Math.min(rawLimit, 200))
        : 50;

      const fx = await deps.storage.getLatestFxRate();
      const fxRate = fx?.rate ?? null;
      const rows = deps.repo.listEventClusters({ tier, symbol, limit });
      const items = rows.map((row) => hydrateVerifiedCluster(row, deps.repo, fxRate));

      res.json({
        items,
        total: items.length,
        circuits: deps.getFeedCircuits(),
        asOf: new Date().toISOString(),
      });
    }),
  );

  // GET /api/feed/verified/:clusterId
  router.get(
    '/feed/verified/:clusterId',
    asyncHandler(async (req, res) => {
      const clusterId = req.params.clusterId?.trim();
      if (!clusterId) {
        res.status(400).json({ error: 'invalid_cluster_id' });
        return;
      }
      const row = deps.repo.getEventClusterById(clusterId);
      if (!row) {
        res.status(404).json({ error: 'cluster_not_found' });
        return;
      }
      const fx = await deps.storage.getLatestFxRate();
      const cluster = hydrateVerifiedCluster(row, deps.repo, fx?.rate ?? null);
      res.json({ cluster });
    }),
  );

  // GET /api/feed/circuits
  router.get('/feed/circuits', (_req, res) => {
    res.json({
      circuits: deps.getFeedCircuits(),
      checkedAt: new Date().toISOString(),
    });
  });

  return router;
}

export type { EngineArticleRow };
