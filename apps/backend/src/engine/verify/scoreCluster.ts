import type {
  ExtractionStatus,
  SourceTier,
  VerificationAuditContribution,
  VerificationAuditJson,
  VerificationTier,
} from '@meridian/shared';

export type AlphaCategory =
  | 'INDEPENDENT_FULLTEXT'
  | 'PAYWALL_STUB_FIRST'
  | 'PAYWALL_STUB_FOLLOWUP'
  | 'SECONDARY_ATTRIBUTION'
  | 'CIRCULAR_OR_RUMOR_ECHO';

export type ProvenanceEdgeType =
  | 'HYPERLINK_CITE'
  | 'LEXICAL_ATTRIBUTION'
  | 'WIRE_SYNDICATION'
  | 'SOCIAL_ECHO';

export interface ProvenanceEdge {
  fromArticleId: string;
  toArticleId: string | null;
  toDomain: string | null;
  edgeType: ProvenanceEdgeType;
}

export interface ArticleFlags {
  anonSourcesOnly: boolean;
  promoOrLawfirmWire: boolean;
  officialDenial: boolean;
}

export interface ScoreClusterArticleInput {
  id: string;
  sourceName: string;
  domain: string;
  tier: SourceTier;
  extractionStatus: ExtractionStatus;
  title: string;
  text: string;
  publishedAt: number;
  outboundLinks?: string[];
  collapsedIntoArticleId?: string | null;
  wireOriginTag?: string | null;
  flags?: {
    anonSourcesOnly?: boolean;
    promoOrLawfirmWire?: boolean;
    officialDenial?: boolean;
  };
  explicitAlphaOverride?: AlphaCategory;
}

export interface ProvenanceGraphResult {
  edges: ProvenanceEdge[];
  circularLoop: boolean;
  alphaByArticleId: Map<
    string,
    {
      alpha: number;
      independenceNote: VerificationAuditContribution['independenceNote'];
    }
  >;
}

const PRIMARY_REGULATORY_DOMAINS: readonly string[] = [
  'sec.gov',
  'federalreserve.gov',
  'bankofcanada.ca',
  'ecb.europa.eu',
  'nasdaqtrader.com',
  'ciro.ca',
  'osfi-bsif.gc.ca',
  'finra.org',
  'cftc.gov',
  'justice.gov',
  'ftc.gov',
];

const ISSUER_WIRE_DOMAINS: readonly string[] = [
  'businesswire.com',
  'globenewswire.com',
  'prnewswire.com',
  'newsfilecorp.com',
  'newswire.ca',
  'accesswire.com',
];

const EDITORIAL_T1_DOMAINS: readonly string[] = [
  'reuters.com',
  'bloomberg.com',
  'wsj.com',
  'ft.com',
  'apnews.com',
  'bbc.com',
  'bbc.co.uk',
  'nytimes.com',
  'washingtonpost.com',
];

const EDITORIAL_T2_DOMAINS: readonly string[] = [
  'cnbc.com',
  'marketwatch.com',
  'theglobeandmail.com',
  'financialpost.com',
  'barrons.com',
  'economist.com',
  'bnnbloomberg.ca',
  'thestar.com',
  'forbes.com',
  'businessinsider.com',
  'axios.com',
];

const UNVERIFIED_SOCIAL_DOMAINS: readonly string[] = [
  'x.com',
  'twitter.com',
  'reddit.com',
  'stocktwits.com',
  'truthsocial.com',
  't.me',
  'threads.net',
  'bsky.app',
  'youtube.com',
  'tiktok.com',
];

export const EDITORIAL_TIER_WEIGHT: Record<SourceTier, number> = {
  PRIMARY_REGULATORY: 0,
  ISSUER_WIRE: 0,
  EDITORIAL_T1: 3.2,
  EDITORIAL_T2: 1.8,
  SECONDARY_TRADE: 0.65,
  UNVERIFIED_SOCIAL: 0.2,
};

export const PROVENANCE_ALPHA: Record<AlphaCategory, number> = {
  INDEPENDENT_FULLTEXT: 1.0,
  PAYWALL_STUB_FIRST: 0.85,
  PAYWALL_STUB_FOLLOWUP: 0.6,
  SECONDARY_ATTRIBUTION: 0.15,
  CIRCULAR_OR_RUMOR_ECHO: 0.0,
};

const RANK_DECAY: readonly number[] = [1.0, 0.78, 0.55, 0.3, 0.15];
const RANK_DECAY_TAIL = 0.05;
const PAYWALL_FIRST_WINDOW_MS = 5 * 60 * 1000;

const ANON_SOURCE_RE =
  /\b(?:people familiar|sources familiar|sources say|person familiar|according to sources|anonymous source|declined to be named|speaking on condition of anonymity)\b/i;

const NAMED_OFFICIAL_OR_FILING_RE =
  /\b(?:filing|press release|spokesperson|CEO|CFO|SEC|8-K|announced)\b/i;

const PROMO_LAWFIRM_RE =
  /\b(?:class action|shareholder alert|rosen law|pomerantz|glancy prongay|schall law|kessler topaz|investor reminder|lead plaintiff deadline|reminds investors|paid advertisement)\b/i;

const OFFICIAL_DENIAL_RE =
  /\b(?:officially denied|categorically denies|false rumor|no merit to|company denied|retracted|fabricated report|hoax|unfounded rumor|confirms reports are false)\b/i;

const ATTRIBUTION_CUE_RE =
  /\b(?:first reported by|according to|reported by|citing|via|per|told)\b/gi;

const SOCIAL_RUMOR_TOKENS: ReadonlyArray<{ token: string; domain: string }> = [
  { token: '@deitaone', domain: 'x.com' },
  { token: 'walter bloomberg', domain: 'x.com' },
  { token: 'unusual_whales', domain: 'x.com' },
  { token: 'zerohedge', domain: 'zerohedge.com' },
  { token: 'x.com', domain: 'x.com' },
  { token: 'twitter', domain: 'twitter.com' },
];

const KNOWN_SHORT_OUTLET_TOKENS = new Set(['ft', 'ap', 'wsj', 'bbc', 'cnbc', 'nyt']);

function normalizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return '';

  let host = trimmed;
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      // Fallback to string extraction when input is a malformed URL
      const afterProto = host.slice(host.indexOf('://') + 3);
      host = afterProto.split('/')[0] ?? '';
    }
  } else {
    host = host.split('/')[0] ?? '';
  }

  const colonIdx = host.indexOf(':');
  if (colonIdx >= 0) {
    host = host.slice(0, colonIdx);
  }

  return host.replace(/\.+$/, '');
}

function matchesDomainSet(
  domain: string,
  candidates: readonly string[],
): boolean {
  if (!domain) return false;
  for (const candidate of candidates) {
    if (domain === candidate || domain.endsWith(`.${candidate}`)) {
      return true;
    }
  }
  return false;
}

function domainsOverlap(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

export function classifyDomainTier(domain: string): SourceTier {
  const normalized = normalizeDomain(domain);
  if (matchesDomainSet(normalized, PRIMARY_REGULATORY_DOMAINS)) {
    return 'PRIMARY_REGULATORY';
  }
  if (matchesDomainSet(normalized, ISSUER_WIRE_DOMAINS)) {
    return 'ISSUER_WIRE';
  }
  if (matchesDomainSet(normalized, EDITORIAL_T1_DOMAINS)) {
    return 'EDITORIAL_T1';
  }
  if (matchesDomainSet(normalized, EDITORIAL_T2_DOMAINS)) {
    return 'EDITORIAL_T2';
  }
  if (matchesDomainSet(normalized, UNVERIFIED_SOCIAL_DOMAINS)) {
    return 'UNVERIFIED_SOCIAL';
  }
  return 'SECONDARY_TRADE';
}

export function detectArticleFlags(
  title: string,
  text: string,
  _domain: string,
  _tier: SourceTier,
): ArticleFlags {
  const combined = `${title}\n${text}`;
  const anonSourcesOnly =
    ANON_SOURCE_RE.test(combined) &&
    !NAMED_OFFICIAL_OR_FILING_RE.test(combined);
  const promoOrLawfirmWire = PROMO_LAWFIRM_RE.test(combined);
  const officialDenial = OFFICIAL_DENIAL_RE.test(combined);

  return {
    anonSourcesOnly,
    promoOrLawfirmWire,
    officialDenial,
  };
}

function extractFirstNWords(text: string, maxWords: number): string {
  const words = text.trim().split(/\s+/);
  if (words.length <= maxWords) return text;
  return words.slice(0, maxWords).join(' ');
}

function isWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === '_'
  );
}

function containsBoundedToken(haystack: string, needle: string): boolean {
  if (!needle) return false;
  let fromIndex = 0;
  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) return false;
    const before = idx > 0 ? haystack[idx - 1] : undefined;
    const after =
      idx + needle.length < haystack.length
        ? haystack[idx + needle.length]
        : undefined;
    const startOk = !isWordChar(needle[0]) || !isWordChar(before);
    const endOk =
      !isWordChar(needle[needle.length - 1]) || !isWordChar(after);
    if (startOk && endOk) return true;
    fromIndex = idx + 1;
  }
  return false;
}

function buildOutletTokens(sourceName: string, domain: string): string[] {
  const tokens = new Set<string>();
  const cleanName = sourceName.trim().toLowerCase();
  if (cleanName.length >= 3 || KNOWN_SHORT_OUTLET_TOKENS.has(cleanName)) {
    tokens.add(cleanName);
  }
  const cleanDomain = normalizeDomain(domain);
  if (cleanDomain) {
    tokens.add(cleanDomain);
    const stripped = cleanDomain.startsWith('www.')
      ? cleanDomain.slice(4)
      : cleanDomain;
    tokens.add(stripped);
    const rootLabel = stripped.split('.')[0] ?? '';
    if (rootLabel.length >= 4 || KNOWN_SHORT_OUTLET_TOKENS.has(rootLabel)) {
      tokens.add(rootLabel);
    }
  }
  return Array.from(tokens);
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function buildProvenanceGraph(
  articles: readonly ScoreClusterArticleInput[],
): ProvenanceGraphResult {
  const edges: ProvenanceEdge[] = [];
  const edgeKeys = new Set<string>();

  const addEdge = (edge: ProvenanceEdge): void => {
    const key = `${edge.fromArticleId}|${edge.toArticleId ?? ''}|${edge.toDomain ?? ''}|${edge.edgeType}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push(edge);
  };

  const articleById = new Map<string, ScoreClusterArticleInput>();
  const domainById = new Map<string, string>();
  const activeArticles: ScoreClusterArticleInput[] = [];

  for (const article of articles) {
    articleById.set(article.id, article);
    domainById.set(article.id, normalizeDomain(article.domain));
    if (article.collapsedIntoArticleId == null) {
      activeArticles.push(article);
    }
  }

  for (const article of articles) {
    if (article.collapsedIntoArticleId != null) {
      const target = articleById.get(article.collapsedIntoArticleId);
      addEdge({
        fromArticleId: article.id,
        toArticleId: article.collapsedIntoArticleId,
        toDomain: target ? (domainById.get(target.id) ?? null) : null,
        edgeType: 'WIRE_SYNDICATION',
      });
    }
  }

  const outletTokensById = new Map<string, string[]>();
  for (const article of activeArticles) {
    outletTokensById.set(
      article.id,
      buildOutletTokens(article.sourceName, article.domain),
    );
  }

  for (const article of activeArticles) {
    const ownDomain = domainById.get(article.id) ?? '';

    if (article.outboundLinks && article.outboundLinks.length > 0) {
      for (const link of article.outboundLinks) {
        const linkDomain = normalizeDomain(link);
        if (!linkDomain || domainsOverlap(linkDomain, ownDomain)) continue;

        let matchedClusterArticle = false;
        for (const candidate of activeArticles) {
          if (candidate.id === article.id) continue;
          const candidateDomain = domainById.get(candidate.id) ?? '';
          if (domainsOverlap(linkDomain, candidateDomain)) {
            matchedClusterArticle = true;
            addEdge({
              fromArticleId: article.id,
              toArticleId: candidate.id,
              toDomain: candidateDomain,
              edgeType:
                candidate.tier === 'UNVERIFIED_SOCIAL'
                  ? 'SOCIAL_ECHO'
                  : 'HYPERLINK_CITE',
            });
          }
        }

        if (
          !matchedClusterArticle &&
          classifyDomainTier(linkDomain) === 'UNVERIFIED_SOCIAL'
        ) {
          addEdge({
            fromArticleId: article.id,
            toArticleId: null,
            toDomain: linkDomain,
            edgeType: 'SOCIAL_ECHO',
          });
        }
      }
    }

    const leadLower =
      `${article.title} ${extractFirstNWords(article.text, 400)}`.toLowerCase();

    ATTRIBUTION_CUE_RE.lastIndex = 0;
    let cueMatch: RegExpExecArray | null;
    while ((cueMatch = ATTRIBUTION_CUE_RE.exec(leadLower)) !== null) {
      const windowStart = cueMatch.index + cueMatch[0].length;
      const windowText = leadLower.slice(windowStart, windowStart + 90);

      for (const social of SOCIAL_RUMOR_TOKENS) {
        if (containsBoundedToken(windowText, social.token)) {
          const matchingSocialArticle = activeArticles.find(
            (candidate) =>
              candidate.id !== article.id &&
              candidate.tier === 'UNVERIFIED_SOCIAL' &&
              domainsOverlap(
                domainById.get(candidate.id) ?? '',
                social.domain,
              ),
          );
          addEdge({
            fromArticleId: article.id,
            toArticleId: matchingSocialArticle?.id ?? null,
            toDomain: social.domain,
            edgeType: 'SOCIAL_ECHO',
          });
        }
      }

      for (const candidate of activeArticles) {
        if (candidate.id === article.id) continue;
        const tokens = outletTokensById.get(candidate.id) ?? [];
        const matched = tokens.some((token) =>
          containsBoundedToken(windowText, token),
        );
        if (matched) {
          addEdge({
            fromArticleId: article.id,
            toArticleId: candidate.id,
            toDomain: domainById.get(candidate.id) ?? null,
            edgeType:
              candidate.tier === 'UNVERIFIED_SOCIAL'
                ? 'SOCIAL_ECHO'
                : 'LEXICAL_ATTRIBUTION',
          });
        }
      }
    }
  }

  // DFS directed cycle detection over active articles
  const adjacency = new Map<string, string[]>();
  for (const article of activeArticles) {
    adjacency.set(article.id, []);
  }
  for (const edge of edges) {
    if (
      edge.edgeType !== 'WIRE_SYNDICATION' &&
      edge.toArticleId !== null &&
      adjacency.has(edge.fromArticleId) &&
      adjacency.has(edge.toArticleId)
    ) {
      adjacency.get(edge.fromArticleId)!.push(edge.toArticleId);
    }
  }

  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const inCycleNodes = new Set<string>();
  let hasDirectedCycle = false;

  const dfs = (nodeId: string): void => {
    color.set(nodeId, 1);
    stack.push(nodeId);
    const neighbors = adjacency.get(nodeId) ?? [];
    for (const nextId of neighbors) {
      const nextColor = color.get(nextId) ?? 0;
      if (nextColor === 1) {
        hasDirectedCycle = true;
        const cycleStart = stack.indexOf(nextId);
        if (cycleStart >= 0) {
          for (let i = cycleStart; i < stack.length; i += 1) {
            inCycleNodes.add(stack[i]!);
          }
        }
      } else if (nextColor === 0) {
        dfs(nextId);
      }
    }
    stack.pop();
    color.set(nodeId, 2);
  };

  for (const article of activeArticles) {
    if ((color.get(article.id) ?? 0) === 0) {
      dfs(article.id);
    }
  }

  // Social-echo propagation: direct SOCIAL_ECHO edges or citing an article in a social-echo chain
  const socialEchoNodes = new Set<string>();
  for (const edge of edges) {
    if (edge.edgeType === 'SOCIAL_ECHO') {
      socialEchoNodes.add(edge.fromArticleId);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      if (
        (edge.edgeType === 'HYPERLINK_CITE' ||
          edge.edgeType === 'LEXICAL_ATTRIBUTION') &&
        edge.toArticleId !== null &&
        !socialEchoNodes.has(edge.fromArticleId)
      ) {
        const target = articleById.get(edge.toArticleId);
        if (
          socialEchoNodes.has(edge.toArticleId) ||
          target?.tier === 'UNVERIFIED_SOCIAL'
        ) {
          socialEchoNodes.add(edge.fromArticleId);
          changed = true;
        }
      }
    }
  }

  const citingNodes = new Set<string>();
  for (const edge of edges) {
    if (
      edge.edgeType === 'HYPERLINK_CITE' ||
      edge.edgeType === 'LEXICAL_ATTRIBUTION'
    ) {
      citingNodes.add(edge.fromArticleId);
    }
  }

  const authoritativeArticles = activeArticles.filter(
    (a) =>
      a.tier === 'PRIMARY_REGULATORY' ||
      a.tier === 'ISSUER_WIRE' ||
      a.tier === 'EDITORIAL_T1' ||
      a.tier === 'EDITORIAL_T2',
  );
  const timingReferencePool =
    authoritativeArticles.length > 0 ? authoritativeArticles : activeArticles;
  const earliestReferenceMs =
    timingReferencePool.length > 0
      ? Math.min(...timingReferencePool.map((a) => a.publishedAt))
      : 0;

  let explicitCircularOverride = false;
  const alphaByArticleId = new Map<
    string,
    {
      alpha: number;
      independenceNote: VerificationAuditContribution['independenceNote'];
    }
  >();

  for (const article of articles) {
    if (article.collapsedIntoArticleId != null) {
      alphaByArticleId.set(article.id, {
        alpha: 0,
        independenceNote: 'SYNDICATION_COLLAPSED',
      });
      continue;
    }

    if (article.explicitAlphaOverride) {
      if (article.explicitAlphaOverride === 'CIRCULAR_OR_RUMOR_ECHO') {
        explicitCircularOverride = true;
      }
      alphaByArticleId.set(article.id, {
        alpha: PROVENANCE_ALPHA[article.explicitAlphaOverride],
        independenceNote: article.explicitAlphaOverride,
      });
      continue;
    }

    if (inCycleNodes.has(article.id) || socialEchoNodes.has(article.id)) {
      alphaByArticleId.set(article.id, {
        alpha: PROVENANCE_ALPHA.CIRCULAR_OR_RUMOR_ECHO,
        independenceNote: 'CIRCULAR_OR_RUMOR_ECHO',
      });
      continue;
    }

    if (citingNodes.has(article.id)) {
      alphaByArticleId.set(article.id, {
        alpha: PROVENANCE_ALPHA.SECONDARY_ATTRIBUTION,
        independenceNote: 'SECONDARY_ATTRIBUTION',
      });
      continue;
    }

    if (article.extractionStatus === 'PAYWALL_STUB') {
      const isFirst =
        article.publishedAt <= earliestReferenceMs + PAYWALL_FIRST_WINDOW_MS;
      const note: AlphaCategory = isFirst
        ? 'PAYWALL_STUB_FIRST'
        : 'PAYWALL_STUB_FOLLOWUP';
      alphaByArticleId.set(article.id, {
        alpha: PROVENANCE_ALPHA[note],
        independenceNote: note,
      });
      continue;
    }

    alphaByArticleId.set(article.id, {
      alpha: PROVENANCE_ALPHA.INDEPENDENT_FULLTEXT,
      independenceNote: 'INDEPENDENT_FULLTEXT',
    });
  }

  const circularLoop =
    hasDirectedCycle || socialEchoNodes.size > 0 || explicitCircularOverride;

  return {
    edges,
    circularLoop,
    alphaByArticleId,
  };
}

export function scoreCluster(
  articles: readonly ScoreClusterArticleInput[],
): {
  audit: VerificationAuditJson;
  edges: ProvenanceEdge[];
} {
  const { edges, circularLoop, alphaByArticleId } =
    buildProvenanceGraph(articles);

  const resolvedFlagsById = new Map<string, ArticleFlags>();
  for (const article of articles) {
    const detected = detectArticleFlags(
      article.title,
      article.text,
      article.domain,
      article.tier,
    );
    resolvedFlagsById.set(article.id, {
      anonSourcesOnly:
        article.flags?.anonSourcesOnly ?? detected.anonSourcesOnly,
      promoOrLawfirmWire:
        article.flags?.promoOrLawfirmWire ?? detected.promoOrLawfirmWire,
      officialDenial: article.flags?.officialDenial ?? detected.officialDenial,
    });
  }

  const active = articles.filter((a) => a.collapsedIntoArticleId == null);
  const syndicationCollapsedCount = articles.length - active.length;

  const primaryRegArticles = active.filter(
    (a) => a.tier === 'PRIMARY_REGULATORY',
  );
  const wireOrigins = active.filter((a) => a.tier === 'ISSUER_WIRE');
  const hasPrimaryReg = primaryRegArticles.length > 0;
  const hasIssuerWire = wireOrigins.length > 0;

  const sBase = 1.0 as const;
  const sReg = hasPrimaryReg ? 5.5 : 0.0;
  const sWire = hasIssuerWire ? (hasPrimaryReg ? 0.5 : 4.0) : 0.0;

  const indepPool = active
    .filter((a) => {
      if (a.tier === 'PRIMARY_REGULATORY' || a.tier === 'ISSUER_WIRE') {
        return false;
      }
      const alpha = alphaByArticleId.get(a.id)?.alpha ?? 0;
      return alpha >= 0.55;
    })
    .sort((a, b) => {
      const wa =
        EDITORIAL_TIER_WEIGHT[a.tier] *
        (alphaByArticleId.get(a.id)?.alpha ?? 0);
      const wb =
        EDITORIAL_TIER_WEIGHT[b.tier] *
        (alphaByArticleId.get(b.id)?.alpha ?? 0);
      if (wb !== wa) return wb - wa;
      return a.publishedAt - b.publishedAt;
    });

  const secPool = active.filter((a) => {
    if (a.tier === 'PRIMARY_REGULATORY' || a.tier === 'ISSUER_WIRE') {
      return false;
    }
    const alpha = alphaByArticleId.get(a.id)?.alpha ?? 0;
    return alpha > 0 && alpha < 0.55;
  });

  const indepPointsById = new Map<
    string,
    { rankDecay: number; pointsAdded: number }
  >();
  let sEd = 0;
  let paywallPoints = 0;

  for (let i = 0; i < indepPool.length; i += 1) {
    const article = indepPool[i]!;
    const meta = alphaByArticleId.get(article.id)!;
    const weight = EDITORIAL_TIER_WEIGHT[article.tier];
    const decay = RANK_DECAY[i] ?? RANK_DECAY_TAIL;
    const pts = weight * meta.alpha * decay;
    sEd += pts;
    if (
      meta.independenceNote === 'PAYWALL_STUB_FIRST' ||
      meta.independenceNote === 'PAYWALL_STUB_FOLLOWUP'
    ) {
      paywallPoints += pts;
    }
    indepPointsById.set(article.id, {
      rankDecay: decay,
      pointsAdded: roundTo(pts, 4),
    });
  }

  const secPointsById = new Map<string, number>();
  let secUncappedSum = 0;
  for (const article of secPool) {
    const weight = EDITORIAL_TIER_WEIGHT[article.tier];
    const rawSecPts = 0.15 * Math.min(weight, 1.8);
    const remainingBudget = Math.max(0, 0.45 - secUncappedSum);
    const awarded = Math.min(rawSecPts, remainingBudget);
    secUncappedSum += rawSecPts;
    secPointsById.set(article.id, roundTo(awarded, 4));
  }
  const sSec = Math.min(0.45, secUncappedSum);

  const nIndepT12 = indepPool.filter(
    (a) => a.tier === 'EDITORIAL_T1' || a.tier === 'EDITORIAL_T2',
  ).length;

  const officialDenial = active.some(
    (a) => resolvedFlagsById.get(a.id)?.officialDenial === true,
  );

  const pCirc = circularLoop ? 1.5 : 0;
  const pAnon =
    !hasPrimaryReg &&
    !hasIssuerWire &&
    indepPool.length > 0 &&
    indepPool.every(
      (a) => resolvedFlagsById.get(a.id)?.anonSourcesOnly === true,
    )
      ? 0.6
      : 0;
  const pPromo =
    hasIssuerWire &&
    wireOrigins.every(
      (a) => resolvedFlagsById.get(a.id)?.promoOrLawfirmWire === true,
    )
      ? 1.5
      : 0;

  const rawScore = sBase + sReg + sWire + sEd + sSec - pCirc - pAnon - pPromo;

  let capped = rawScore;
  const appliedCaps: string[] = [];

  if (officialDenial && capped > 2.0) {
    capped = 2.0;
    appliedCaps.push('OFFICIAL_DENIAL_CAP_2_0');
  }
  if (!hasPrimaryReg && !hasIssuerWire && nIndepT12 === 0 && capped > 2.5) {
    capped = 2.5;
    appliedCaps.push('NO_T12_EDITORIAL_CAP_2_5');
  }
  if (!hasPrimaryReg && !hasIssuerWire && nIndepT12 < 2 && capped > 5.5) {
    capped = 5.5;
    appliedCaps.push('SINGLE_EDITORIAL_CAP_5_5');
  }
  if (!hasPrimaryReg && capped > 8.5) {
    capped = 8.5;
    appliedCaps.push('NO_REGULATORY_FILING_CAP_8_5');
  }
  if (hasPrimaryReg && nIndepT12 < 2 && capped > 9.0) {
    capped = 9.0;
    appliedCaps.push('REGULATORY_LT2_EDITORIAL_CAP_9_0');
  }

  const finalScore = roundTo(Math.min(10, Math.max(1, capped)), 2);
  const roundedScore = Math.max(1, Math.min(10, Math.round(finalScore)));

  let tier: VerificationTier;
  if (finalScore < 3.0 || officialDenial || circularLoop) {
    tier = 'unverified_disputed';
  } else if (finalScore >= 8.0) {
    tier = 'confirmed';
  } else if (finalScore >= 5.5) {
    tier = 'corroborated';
  } else {
    tier = 'single_source';
  }

  const positiveMass = sReg + sWire + sEd + sSec;
  const paywallLimited = positiveMass > 0 && paywallPoints > 0.5 * positiveMass;

  const firstPrimaryRegId = primaryRegArticles[0]?.id ?? null;
  const firstWireOriginId = wireOrigins[0]?.id ?? null;

  const contributions: VerificationAuditContribution[] = articles.map(
    (article) => {
      const meta = alphaByArticleId.get(article.id) ?? {
        alpha: 0,
        independenceNote: 'SYNDICATION_COLLAPSED' as const,
      };
      const baseWeight = EDITORIAL_TIER_WEIGHT[article.tier];

      if (article.collapsedIntoArticleId != null) {
        return {
          articleId: article.id,
          sourceName: article.sourceName,
          domain: normalizeDomain(article.domain),
          tier: article.tier,
          alpha: 0,
          baseWeight,
          rankDecay: 0,
          pointsAdded: 0,
          independenceNote: 'SYNDICATION_COLLAPSED',
        };
      }

      if (article.tier === 'PRIMARY_REGULATORY') {
        return {
          articleId: article.id,
          sourceName: article.sourceName,
          domain: normalizeDomain(article.domain),
          tier: article.tier,
          alpha: meta.alpha,
          baseWeight,
          rankDecay: 1,
          pointsAdded: article.id === firstPrimaryRegId ? sReg : 0,
          independenceNote: meta.independenceNote,
        };
      }

      if (article.tier === 'ISSUER_WIRE') {
        return {
          articleId: article.id,
          sourceName: article.sourceName,
          domain: normalizeDomain(article.domain),
          tier: article.tier,
          alpha: meta.alpha,
          baseWeight,
          rankDecay: 1,
          pointsAdded: article.id === firstWireOriginId ? sWire : 0,
          independenceNote: meta.independenceNote,
        };
      }

      const indepEntry = indepPointsById.get(article.id);
      if (indepEntry) {
        return {
          articleId: article.id,
          sourceName: article.sourceName,
          domain: normalizeDomain(article.domain),
          tier: article.tier,
          alpha: meta.alpha,
          baseWeight,
          rankDecay: indepEntry.rankDecay,
          pointsAdded: indepEntry.pointsAdded,
          independenceNote: meta.independenceNote,
        };
      }

      const secPts = secPointsById.get(article.id);
      if (secPts !== undefined) {
        return {
          articleId: article.id,
          sourceName: article.sourceName,
          domain: normalizeDomain(article.domain),
          tier: article.tier,
          alpha: meta.alpha,
          baseWeight,
          rankDecay: 1,
          pointsAdded: secPts,
          independenceNote: meta.independenceNote,
        };
      }

      return {
        articleId: article.id,
        sourceName: article.sourceName,
        domain: normalizeDomain(article.domain),
        tier: article.tier,
        alpha: meta.alpha,
        baseWeight,
        rankDecay: 0,
        pointsAdded: 0,
        independenceNote: meta.independenceNote,
      };
    },
  );

  const independentCount =
    primaryRegArticles.length + wireOrigins.length + indepPool.length;

  const audit: VerificationAuditJson = {
    rawScore: roundTo(rawScore, 4),
    finalScore,
    roundedScore,
    tier,
    basePoints: sBase,
    regulatoryPoints: roundTo(sReg, 4),
    wirePoints: roundTo(sWire, 4),
    independentEditorialPoints: roundTo(sEd, 4),
    secondaryPoints: roundTo(sSec, 4),
    penalties: {
      circularLoop: pCirc,
      anonymousOnly: pAnon,
      promoOrLawfirmWire: pPromo,
    },
    appliedCaps,
    paywallLimited,
    independentCount,
    syndicationCollapsedCount,
    contributions,
  };

  return { audit, edges };
}
