import crypto from 'node:crypto';
import type { ImpactTag, NewsArticle, NewsCluster } from '@meridian/shared';
import { clampScore, round4, scoreToLabel } from './sentiment.js';

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'for',
  'of',
  'in',
  'on',
  'at',
  'to',
  'with',
  'by',
  'as',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'from',
  'amid',
  'after',
  'before',
  'over',
  'under',
  'into',
  'onto',
  'its',
  'their',
  'his',
  'her',
  'than',
  'that',
  'this',
  'these',
  'those',
  'reports',
  'report',
  'reported',
  'says',
  'said',
  'say',
  'will',
  'would',
  'could',
  'may',
  'might',
]);

const SYNONYM_MAP = new Map<string, string>([
  ['tops', 'beat'],
  ['top', 'beat'],
  ['topped', 'beat'],
  ['beats', 'beat'],
  ['beating', 'beat'],
  ['exceeds', 'beat'],
  ['exceeded', 'beat'],
  ['expectations', 'estimate'],
  ['expectation', 'estimate'],
  ['estimates', 'estimate'],
  ['consensus', 'estimate'],
  ['forecasts', 'guidance'],
  ['forecast', 'guidance'],
  ['outlook', 'guidance'],
  ['profit', 'earning'],
  ['profits', 'earning'],
  ['earnings', 'earning'],
  ['sales', 'revenue'],
  ['revenues', 'revenue'],
  ['surges', 'surge'],
  ['surging', 'surge'],
  ['surged', 'surge'],
  ['jumps', 'surge'],
  ['jumping', 'surge'],
  ['jumped', 'surge'],
  ['soars', 'surge'],
  ['soaring', 'surge'],
  ['soared', 'surge'],
  ['rallies', 'surge'],
  ['rally', 'surge'],
  ['rallied', 'surge'],
  ['climbs', 'surge'],
  ['climbed', 'surge'],
  ['drops', 'drop'],
  ['dropping', 'drop'],
  ['dropped', 'drop'],
  ['falls', 'drop'],
  ['falling', 'drop'],
  ['fell', 'drop'],
  ['slumps', 'drop'],
  ['slumped', 'drop'],
  ['plunges', 'drop'],
  ['plunged', 'drop'],
  ['tumbles', 'drop'],
  ['tumbled', 'drop'],
  ['slides', 'drop'],
  ['slid', 'drop'],
  ['shares', 'stock'],
  ['equities', 'stock'],
  ['cuts', 'cut'],
  ['cutting', 'cut'],
  ['lowers', 'cut'],
  ['lowered', 'cut'],
  ['slashes', 'cut'],
  ['slashed', 'cut'],
  ['trims', 'cut'],
  ['trimmed', 'cut'],
  ['raises', 'raise'],
  ['raised', 'raise'],
  ['boosts', 'raise'],
  ['boosted', 'raise'],
  ['hikes', 'raise'],
  ['hiked', 'raise'],
  ['lifted', 'raise'],
  ['lifts', 'raise'],
  ['chips', 'gpu'],
  ['chip', 'gpu'],
  ['gpus', 'gpu'],
  ['processors', 'gpu'],
  ['unveils', 'launch'],
  ['unveiled', 'launch'],
  ['launches', 'launch'],
  ['launched', 'launch'],
  ['introduces', 'launch'],
  ['introduced', 'launch'],
  ['announces', 'launch'],
  ['announced', 'launch'],
  ['expands', 'expand'],
  ['expanded', 'expand'],
  ['expanding', 'expand'],
  ['inquiry', 'probe'],
  ['investigation', 'probe'],
  ['investigating', 'probe'],
  ['review', 'probe'],
]);

export function lightStem(token: string): string {
  const mapped = SYNONYM_MAP.get(token);
  if (mapped) return mapped;
  if (token.length >= 6 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length >= 5 && token.endsWith('ed')) return token.slice(0, -2);
  if (token.length >= 5 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length >= 4 && token.endsWith('s') && !token.endsWith('ss')) {
    return token.slice(0, -1);
  }
  return token;
}

export function normalizeHeadlineForCluster(title: string): {
  cleanedTitle: string;
  tokens: Set<string>;
} {
  const cleanedTitle = title
    .replace(
      /\s+[-–—|]\s+(?:CNBC|Reuters|Bloomberg|Yahoo Finance|MarketWatch|WSJ|Financial Times|PR Newswire|GlobeNewswire|Seeking Alpha|Barron's|Investor's Business Daily|The Information|TechCrunch|AP|Associated Press|NYT|New York Times)\s*$/i,
      '',
    )
    .replace(/^(?:BREAKING|EXCLUSIVE|REPORT|UPDATE\s*\d*|ALERT)\s*:\s*/i, '')
    .trim();

  const rawTokens = cleanedTitle
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

  const tokens = new Set<string>();
  for (const tok of rawTokens) {
    const stemmed = lightStem(tok);
    if (stemmed.length >= 2 && !STOPWORDS.has(stemmed)) {
      tokens.add(stemmed);
    }
  }

  return { cleanedTitle, tokens };
}

/**
 * Compute a 64-bit SimHash hex digest of normalized headline tokens.
 */
export function computeHeadlineSimHash(title: string): string {
  const { tokens } = normalizeHeadlineForCluster(title);
  if (tokens.size === 0) {
    return '0000000000000000';
  }
  const bitCounts = new Int32Array(64);
  for (const token of tokens) {
    const digest = crypto.createHash('md5').update(token).digest();
    const hi = digest.readUInt32BE(0);
    const lo = digest.readUInt32BE(4);
    for (let b = 0; b < 32; b++) {
      bitCounts[b] += (hi >>> b) & 1 ? 1 : -1;
      bitCounts[b + 32] += (lo >>> b) & 1 ? 1 : -1;
    }
  }
  let hiOut = 0;
  let loOut = 0;
  for (let b = 0; b < 32; b++) {
    if (bitCounts[b]! > 0) hiOut |= (1 << b) >>> 0;
    if (bitCounts[b + 32]! > 0) loOut |= (1 << b) >>> 0;
  }
  return (
    (hiOut >>> 0).toString(16).padStart(8, '0') +
    (loOut >>> 0).toString(16).padStart(8, '0')
  );
}

/**
 * Compute maximum similarity (0..1) between two headlines using token Jaccard and overlap coefficient.
 */
export function computeHeadlineSimilarity(
  titleA: string,
  titleB: string,
): number {
  const { tokens: tokensA } = normalizeHeadlineForCluster(titleA);
  const { tokens: tokensB } = normalizeHeadlineForCluster(titleB);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let shared = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) shared += 1;
  }
  const union = tokensA.size + tokensB.size - shared;
  const jaccard = union > 0 ? shared / union : 0;
  const minSize = Math.min(tokensA.size, tokensB.size);
  const overlap = minSize > 0 ? shared / minSize : 0;
  return Math.max(jaccard, overlap * 0.9);
}

function areTickersCompatible(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length === 0 || b.length === 0) return true;
  const setB = new Set(b);
  return a.some((sym) => setB.has(sym));
}

function areHeadlinesSimilar(
  tokensA: ReadonlySet<string>,
  tokensB: ReadonlySet<string>,
  tickersA: readonly string[],
  tickersB: readonly string[],
): boolean {
  if (tokensA.size === 0 || tokensB.size === 0) return false;

  let shared = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) shared += 1;
  }

  const union = tokensA.size + tokensB.size - shared;
  const jaccard = union > 0 ? shared / union : 0;
  const minSize = Math.min(tokensA.size, tokensB.size);
  const overlapCoeff = minSize > 0 ? shared / minSize : 0;

  if (!areTickersCompatible(tickersA, tickersB)) {
    return shared >= 4 && jaccard >= 0.55;
  }

  if (shared < 3 && !(shared >= 2 && minSize <= 4 && overlapCoeff >= 0.65)) {
    return false;
  }

  return jaccard >= 0.36 || overlapCoeff >= 0.6;
}

const MAX_CLUSTER_WINDOW_MS = 48 * 60 * 60 * 1000;

function pickRepresentativeArticle(
  articles: readonly NewsArticle[],
): NewsArticle {
  return [...articles].sort((a, b) => {
    const aSnippetScore = (a.snippet?.length ?? 0) + (a.imageUrl ? 40 : 0);
    const bSnippetScore = (b.snippet?.length ?? 0) + (b.imageUrl ? 40 : 0);
    if (bSnippetScore !== aSnippetScore) return bSnippetScore - aSnippetScore;
    return b.publishedAt.localeCompare(a.publishedAt);
  })[0]!;
}

function computeClusterId(repTitle: string, dayBucket: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${repTitle.toLowerCase()}|${dayBucket}`)
    .digest('hex')
    .slice(0, 16);
  return `clu_${digest}`;
}

function pickClusterImpactTag(articles: readonly NewsArticle[]): ImpactTag {
  const counts = new Map<ImpactTag, number>();
  for (const article of articles) {
    counts.set(article.impactTag, (counts.get(article.impactTag) ?? 0) + 1);
  }
  let bestTag = articles[0]!.impactTag;
  let bestCount = -1;
  for (const [tag, count] of counts.entries()) {
    if (count > bestCount) {
      bestTag = tag;
      bestCount = count;
    }
  }
  return bestTag;
}

/**
 * Clusters near-duplicate headlines across outlets into NewsCluster cards
 * supporting "Reported by N sources" (`sourcesCount`, `sources[]`, and `matchedEntities[]`).
 */
export function clusterArticles(
  articles: readonly NewsArticle[],
): NewsCluster[] {
  if (articles.length === 0) return [];

  const sorted = [...articles].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt),
  );

  interface WorkingGroup {
    articles: NewsArticle[];
    tokenSets: Array<Set<string>>;
    cleanedRepTitle: string;
    latestMs: number;
    tickersSet: Set<string>;
  }

  const groups: WorkingGroup[] = [];

  for (const article of sorted) {
    const { cleanedTitle, tokens } = normalizeHeadlineForCluster(article.title);
    const publishedMs = new Date(article.publishedAt).getTime();
    const validMs = Number.isFinite(publishedMs) ? publishedMs : Date.now();

    let matchedGroup: WorkingGroup | null = null;
    for (const group of groups) {
      if (Math.abs(group.latestMs - validMs) > MAX_CLUSTER_WINDOW_MS) {
        continue;
      }
      const groupTickers = Array.from(group.tickersSet);
      const matchesAnyMember = group.tokenSets.some((memberTokens) =>
        areHeadlinesSimilar(tokens, memberTokens, article.tickers, groupTickers),
      );
      if (matchesAnyMember) {
        matchedGroup = group;
        break;
      }
    }

    if (matchedGroup) {
      matchedGroup.articles.push({ ...article });
      matchedGroup.tokenSets.push(tokens);
      matchedGroup.latestMs = Math.max(matchedGroup.latestMs, validMs);
      for (const t of article.tickers) matchedGroup.tickersSet.add(t);
    } else {
      groups.push({
        articles: [{ ...article }],
        tokenSets: [tokens],
        cleanedRepTitle: cleanedTitle,
        latestMs: validMs,
        tickersSet: new Set(article.tickers),
      });
    }
  }

  const clusters: NewsCluster[] = groups.map((group) => {
    const representativeBase = pickRepresentativeArticle(group.articles);
    const repCleaned = normalizeHeadlineForCluster(
      representativeBase.title,
    ).cleanedTitle;
    const latestPublishedAt = group.articles.reduce(
      (latest, a) => (a.publishedAt > latest ? a.publishedAt : latest),
      group.articles[0]!.publishedAt,
    );
    const clusterId = computeClusterId(
      repCleaned,
      latestPublishedAt.slice(0, 10),
    );

    const clusteredArticles = group.articles.map((a) => ({
      ...a,
      clusterId,
    }));

    const representativeArticle =
      clusteredArticles.find((a) => a.id === representativeBase.id) ??
      clusteredArticles[0]!;

    const uniqueSources: string[] = [representativeArticle.source];
    const matchedEntitiesSet = new Set<string>();
    for (const a of clusteredArticles) {
      if (!uniqueSources.includes(a.source)) {
        uniqueSources.push(a.source);
      }
      for (const ent of a.matchedEntities ?? []) {
        matchedEntitiesSet.add(ent);
      }
    }

    const tickerFreq = new Map<string, number>();
    for (const a of clusteredArticles) {
      for (const sym of a.tickers) {
        tickerFreq.set(sym, (tickerFreq.get(sym) ?? 0) + 1);
      }
    }
    const tickers = Array.from(tickerFreq.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([sym]) => sym);

    let weightedSentiment = 0;
    let totalWeight = 0;
    let maxConfidence = 0;
    for (const a of clusteredArticles) {
      const w = Math.max(0.25, a.sentimentConfidence || 0.5);
      weightedSentiment += a.sentimentScore * w;
      totalWeight += w;
      if (a.sentimentConfidence > maxConfidence) {
        maxConfidence = a.sentimentConfidence;
      }
    }
    const sentimentScore = round4(
      clampScore(totalWeight > 0 ? weightedSentiment / totalWeight : 0),
    );
    const sentiment = scoreToLabel(sentimentScore);
    const multiSourceBoost = Math.min(0.08, (uniqueSources.length - 1) * 0.03);
    const sentimentConfidence = round4(
      Math.min(0.98, Math.max(0.38, maxConfidence + multiSourceBoost)),
    );

    const matchedEntities = Array.from(matchedEntitiesSet);

    return {
      clusterId,
      representativeArticle,
      sourcesCount: uniqueSources.length,
      sources: uniqueSources,
      articles: clusteredArticles,
      tickers,
      matchedEntities: matchedEntities.length > 0 ? matchedEntities : undefined,
      sentiment,
      sentimentScore,
      sentimentConfidence,
      impactTag: pickClusterImpactTag(clusteredArticles),
      latestPublishedAt,
    };
  });

  return clusters.sort((a, b) =>
    b.latestPublishedAt.localeCompare(a.latestPublishedAt),
  );
}
