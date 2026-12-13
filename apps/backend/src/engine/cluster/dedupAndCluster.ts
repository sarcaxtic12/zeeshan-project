import { createHash } from 'node:crypto';
import os from 'node:os';
import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import type { SourceTier } from '@meridian/shared';

export const DEFAULT_EMBEDDING_MODEL = 'Xenova/bge-small-en-v1.5';

export const KNOWN_SYNDICATION_PORTALS = new Set<string>([
  'finance.yahoo.com',
  'yahoo.com',
  'msn.com',
  'investing.com',
  'benzinga.com',
  'morningstar.com',
  'markets.businessinsider.com',
]);

const TRACKING_EXACT_PARAMS = new Set<string>([
  'guccounter',
  'oc',
  'ncid',
  'sref',
  'fbclid',
  'gclid',
  'ref',
]);

const PORTAL_SUFFIX_RE =
  /\s*[-–—|]\s*(?:yahoo\s+finance|reuters|marketwatch|bloomberg|cnbc|seeking\s+alpha|benzinga|investing\.com|msn)\s*$/i;
const NON_ALNUM_RE = /[^a-z0-9]+/g;
const WHITESPACE_RE = /\s+/g;
const TRAILING_SLASHES_RE = /\/+$/;

const WIRE_BUSINESS_WIRE_RE = /\bBUSINESS\s+WIRE\b/i;
const WIRE_GLOBENEWSWIRE_RE = /\bGLOBE\s*NEWSWIRE\b/i;
const WIRE_PRN_RE = /\bPR\s*NEWSWIRE\b|\(PRN\)/i;
const WIRE_NEWSFILE_RE = /\bNEWSFILE\s+CORP\.?\b|\(NEWSFILE\)/i;
const WIRE_CNW_RE = /\(CNW\)|\bCNW\s+GROUP\b|\bCANADA\s+NEWSWIRE\b/i;
const WIRE_REUTERS_RE = /\(REUTERS\)|\bREUTERS\b\s*[-–—:]/i;
const WIRE_AP_RE = /\(AP\)|\bASSOCIATED\s+PRESS\b/i;

const PARTITION_FED_RE =
  /\b(?:federal\s+reserve|fomc|fed\s+(?:rate|chair|policy|cuts?|hikes?|holds?|minutes|decision|officials?)|jerome\s+powell)\b/i;
const PARTITION_BOC_RE =
  /\b(?:bank\s+of\s+canada|boc\s+(?:rate|policy|cuts?|hikes?|holds?|decision|governor)|tiff\s+macklem)\b/i;
const PARTITION_ECB_RE =
  /\b(?:european\s+central\s+bank|ecb\s+(?:rate|policy|cuts?|hikes?|holds?|decision|president)|christine\s+lagarde)\b/i;

const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+/;

const MINHASH_SIZE = 128;
const MAX_UINT32 = 0xffffffff;
const HOURS_12_MS = 12 * 3600_000;
const HOURS_24_MS = 24 * 3600_000;
const HOURS_48_MS = 48 * 3600_000;
const HOURS_72_MS = 72 * 3600_000;

// Deterministic 128 permutation coefficients (a_k odd, b_k arbitrary uint32)
const MINHASH_COEFF_A = new Uint32Array(MINHASH_SIZE);
const MINHASH_COEFF_B = new Uint32Array(MINHASH_SIZE);
{
  let state = 0x9e3779b9;
  const nextU32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  for (let i = 0; i < MINHASH_SIZE; i += 1) {
    MINHASH_COEFF_A[i] = (nextU32() | 1) >>> 0;
    MINHASH_COEFF_B[i] = nextU32();
  }
}

export type CentralBankPartitionKey = 'FED' | 'BOC' | 'ECB' | null;

export interface DedupArticleCandidate {
  id: string;
  domain: string;
  sourceTier: SourceTier;
  title: string;
  normalizedTitle: string;
  text: string;
  wordCount: number;
  contentSha256: string | null;
  wireOriginTag: string | null;
  publishedAt: number;
}

export interface SyndicationCollapseResult {
  duplicate: boolean;
  reason:
    | 'SHA256_EXACT'
    | 'SHINGLE_FULLTEXT'
    | 'WIRE_STUB_MATCH'
    | 'SYNDICATION_TITLE_MATCH'
    | null;
  matchedArticleId: string | null;
  canonicalOriginId: string | null;
  collapsedArticleId: string | null;
}

export interface ClusterCandidate {
  id: string;
  partitionKey: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  anchorEmbedding: Float32Array | Uint8Array | null;
  centroidEmbedding?: Float32Array | Uint8Array | null;
  entities?: string[];
  tickers?: string[];
}

export interface IncomingClusterArticle {
  title: string;
  text: string;
  domain: string;
  publishedAt: number;
  embedding: Float32Array;
  entities?: string[];
  tickers?: string[];
  partitionKey?: CentralBankPartitionKey;
}

export interface ClusterMatchResult {
  clusterId: string;
  similarity: number;
  anchorSimilarity: number;
  entityJaccard: number;
}

function normalizeDomain(domain: string): string {
  const lower = domain.trim().toLowerCase();
  return lower.startsWith('www.') ? lower.slice(4) : lower;
}

export function isSyndicationPortal(domain: string): boolean {
  const clean = normalizeDomain(domain);
  if (!clean) return false;
  if (KNOWN_SYNDICATION_PORTALS.has(clean)) return true;
  for (const portal of KNOWN_SYNDICATION_PORTALS) {
    if (clean.endsWith(`.${portal}`)) return true;
  }
  return false;
}

function parseHttpUrl(input: string, base?: string): URL | null {
  try {
    const parsed = base ? new URL(input, base) : new URL(input);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function canonicalizeUrl(
  rawUrl: string,
  htmlCanonicalUrl?: string | null,
): string {
  const trimmedRaw = rawUrl.trim();
  const parsedRaw = parseHttpUrl(trimmedRaw);
  let target = parsedRaw;

  if (htmlCanonicalUrl && htmlCanonicalUrl.trim().length > 0) {
    const trimmedCanonical = htmlCanonicalUrl.trim();
    const parsedCanonical = parsedRaw
      ? parseHttpUrl(trimmedCanonical, parsedRaw.toString())
      : parseHttpUrl(trimmedCanonical);
    if (parsedCanonical) {
      target = parsedCanonical;
    }
  }

  if (!target) {
    return trimmedRaw;
  }

  target.hostname = target.hostname.toLowerCase();
  target.hash = '';

  const keysToDelete: string[] = [];
  target.searchParams.forEach((_value, key) => {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_EXACT_PARAMS.has(lowerKey)) {
      keysToDelete.push(key);
    }
  });
  for (const key of keysToDelete) {
    target.searchParams.delete(key);
  }

  if (target.pathname.length > 1 && target.pathname.endsWith('/')) {
    target.pathname = target.pathname.replace(TRAILING_SLASHES_RE, '') || '/';
  }

  return target.toString();
}

export function normalizeTitle(title: string): string {
  let cleaned = title.trim();
  let previous = '';
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned.replace(PORTAL_SUFFIX_RE, '').trim();
  }
  return cleaned
    .toLowerCase()
    .replace(NON_ALNUM_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();
}

export function extractWireOriginTag(
  title: string,
  text: string,
  domain: string,
): string | null {
  const cleanDomain = normalizeDomain(domain);
  if (cleanDomain === 'businesswire.com' || cleanDomain.endsWith('.businesswire.com')) {
    return 'BUSINESS_WIRE';
  }
  if (cleanDomain === 'globenewswire.com' || cleanDomain.endsWith('.globenewswire.com')) {
    return 'GLOBENEWSWIRE';
  }
  if (
    cleanDomain === 'prnewswire.com' ||
    cleanDomain.endsWith('.prnewswire.com') ||
    cleanDomain === 'prnewswire.ca' ||
    cleanDomain.endsWith('.prnewswire.ca')
  ) {
    return 'PRN';
  }
  if (cleanDomain === 'newsfilecorp.com' || cleanDomain.endsWith('.newsfilecorp.com')) {
    return 'NEWSFILE';
  }
  if (
    cleanDomain === 'newswire.ca' ||
    cleanDomain.endsWith('.newswire.ca') ||
    cleanDomain === 'cnw.ca' ||
    cleanDomain.endsWith('.cnw.ca')
  ) {
    return 'CNW';
  }
  if (cleanDomain === 'reuters.com' || cleanDomain.endsWith('.reuters.com')) {
    return 'REUTERS';
  }
  if (cleanDomain === 'apnews.com' || cleanDomain.endsWith('.apnews.com')) {
    return 'AP';
  }

  const probe = `${title} ${text.slice(0, 320)}`;
  if (WIRE_BUSINESS_WIRE_RE.test(probe)) return 'BUSINESS_WIRE';
  if (WIRE_GLOBENEWSWIRE_RE.test(probe)) return 'GLOBENEWSWIRE';
  if (WIRE_PRN_RE.test(probe)) return 'PRN';
  if (WIRE_NEWSFILE_RE.test(probe)) return 'NEWSFILE';
  if (WIRE_CNW_RE.test(probe)) return 'CNW';
  if (WIRE_REUTERS_RE.test(probe)) return 'REUTERS';
  if (WIRE_AP_RE.test(probe)) return 'AP';
  return null;
}

function normalizeAlnumText(text: string): string {
  return text
    .toLowerCase()
    .replace(NON_ALNUM_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();
}

export function computeContentSha256(text: string): string {
  const normalized = normalizeAlnumText(text);
  return createHash('sha256').update(normalized).digest('hex');
}

function tokenizeWords(text: string): string[] {
  const normalized = normalizeAlnumText(text);
  if (!normalized) return [];
  return normalized.split(' ');
}

function buildWordShingles(words: string[], k: number): Set<string> {
  const shingles = new Set<string>();
  if (words.length === 0) return shingles;
  if (words.length < k) {
    shingles.add(words.join(' '));
    return shingles;
  }
  for (let i = 0; i <= words.length - k; i += 1) {
    shingles.add(words.slice(i, i + k).join(' '));
  }
  return shingles;
}

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function computeMinHashSignature(text: string): Uint32Array {
  const sig = new Uint32Array(MINHASH_SIZE);
  sig.fill(MAX_UINT32);

  const words = tokenizeWords(text);
  if (words.length === 0) {
    return sig;
  }

  const shingles = buildWordShingles(words, 5);
  for (const shingle of shingles) {
    const baseHash = fnv1a32(shingle);
    for (let k = 0; k < MINHASH_SIZE; k += 1) {
      const permuted =
        (Math.imul(MINHASH_COEFF_A[k]!, baseHash) + MINHASH_COEFF_B[k]!) >>> 0;
      if (permuted < sig[k]!) {
        sig[k] = permuted;
      }
    }
  }

  return sig;
}

export function minHashToBlob(sig: Uint32Array): Uint8Array {
  const copy = sig.buffer.slice(sig.byteOffset, sig.byteOffset + sig.byteLength);
  return new Uint8Array(copy);
}

export function blobToMinHash(u8: Uint8Array): Uint32Array {
  const count = Math.floor(u8.byteLength / 4);
  if (u8.byteOffset % 4 === 0) {
    return new Uint32Array(u8.buffer, u8.byteOffset, count);
  }
  const aligned = new Uint8Array(count * 4);
  aligned.set(u8.subarray(0, count * 4));
  return new Uint32Array(aligned.buffer, 0, count);
}

function hashBandSlice(sig: Uint32Array, start: number, rows: number): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < rows; i += 1) {
    const val = sig[start + i] ?? 0;
    hash ^= val & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (val >>> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (val >>> 16) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (val >>> 24) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function computeLshBandKeys(sig: Uint32Array): string[] {
  const keys: string[] = [];
  if (sig.length < MINHASH_SIZE) {
    return keys;
  }

  // Scheme 1: b=16, r=8
  for (let band = 0; band < 16; band += 1) {
    keys.push(`b16:${band}:${hashBandSlice(sig, band * 8, 8)}`);
  }

  // Scheme 2: b=32, r=4
  for (let band = 0; band < 32; band += 1) {
    keys.push(`b32:${band}:${hashBandSlice(sig, band * 4, 4)}`);
  }

  return keys;
}

export function jaccard5Shingles(
  a: string,
  b: string,
): { jaccard: number; containment: number } {
  const setA = buildWordShingles(tokenizeWords(a), 5);
  const setB = buildWordShingles(tokenizeWords(b), 5);
  if (setA.size === 0 || setB.size === 0) {
    return { jaccard: 0, containment: 0 };
  }

  const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  let intersection = 0;
  for (const item of smaller) {
    if (larger.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return {
    jaccard: union > 0 ? intersection / union : 0,
    containment: smaller.size > 0 ? intersection / smaller.size : 0,
  };
}

export function headline3ShingleJaccard(a: string, b: string): number {
  const wordsA = tokenizeWords(normalizeTitle(a));
  const wordsB = tokenizeWords(normalizeTitle(b));
  const setA = buildWordShingles(wordsA, 3);
  const setB = buildWordShingles(wordsB, 3);
  if (setA.size === 0 || setB.size === 0) {
    return 0;
  }

  const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  let intersection = 0;
  for (const item of smaller) {
    if (larger.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function originPriority(article: DedupArticleCandidate): number {
  if (isSyndicationPortal(article.domain)) {
    return 0;
  }
  switch (article.sourceTier) {
    case 'PRIMARY_REGULATORY':
      return 6;
    case 'ISSUER_WIRE':
      return 5;
    case 'EDITORIAL_T1':
      return 4;
    case 'EDITORIAL_T2':
      return 3;
    case 'SECONDARY_TRADE':
      return 2;
    case 'UNVERIFIED_SOCIAL':
      return 1;
  }
}

function chooseCanonicalOrigin(
  incoming: DedupArticleCandidate,
  candidate: DedupArticleCandidate,
): { canonicalOriginId: string; collapsedArticleId: string } {
  const incomingRank = originPriority(incoming);
  const candidateRank = originPriority(candidate);

  if (incomingRank !== candidateRank) {
    return incomingRank > candidateRank
      ? { canonicalOriginId: incoming.id, collapsedArticleId: candidate.id }
      : { canonicalOriginId: candidate.id, collapsedArticleId: incoming.id };
  }

  if (incoming.publishedAt !== candidate.publishedAt) {
    return incoming.publishedAt < candidate.publishedAt
      ? { canonicalOriginId: incoming.id, collapsedArticleId: candidate.id }
      : { canonicalOriginId: candidate.id, collapsedArticleId: incoming.id };
  }

  if (incoming.wordCount !== candidate.wordCount) {
    return incoming.wordCount > candidate.wordCount
      ? { canonicalOriginId: incoming.id, collapsedArticleId: candidate.id }
      : { canonicalOriginId: candidate.id, collapsedArticleId: incoming.id };
  }

  return { canonicalOriginId: candidate.id, collapsedArticleId: incoming.id };
}

export function detectSyndicationDuplicate(
  incoming: DedupArticleCandidate,
  candidates: readonly DedupArticleCandidate[],
): SyndicationCollapseResult {
  const incomingIsPortal = isSyndicationPortal(incoming.domain);

  for (const cand of candidates) {
    if (cand.id === incoming.id) continue;

    // (a) Exact content SHA-256 match
    if (
      incoming.contentSha256 &&
      cand.contentSha256 &&
      incoming.contentSha256 === cand.contentSha256
    ) {
      const { canonicalOriginId, collapsedArticleId } = chooseCanonicalOrigin(
        incoming,
        cand,
      );
      return {
        duplicate: true,
        reason: 'SHA256_EXACT',
        matchedArticleId: cand.id,
        canonicalOriginId,
        collapsedArticleId,
      };
    }

    // (b) Both full-text (>= 120 words) and J_5 >= 0.65 or C_5 >= 0.80
    if (incoming.wordCount >= 120 && cand.wordCount >= 120) {
      const { jaccard, containment } = jaccard5Shingles(incoming.text, cand.text);
      if (jaccard >= 0.65 || containment >= 0.8) {
        const { canonicalOriginId, collapsedArticleId } = chooseCanonicalOrigin(
          incoming,
          cand,
        );
        return {
          duplicate: true,
          reason: 'SHINGLE_FULLTEXT',
          matchedArticleId: cand.id,
          canonicalOriginId,
          collapsedArticleId,
        };
      }
    }

    // (c) Both stubs (< 120 words) share non-null wireOriginTag within 24h AND headline 3-shingle >= 0.85
    if (
      incoming.wordCount < 120 &&
      cand.wordCount < 120 &&
      incoming.wireOriginTag !== null &&
      incoming.wireOriginTag === cand.wireOriginTag &&
      Math.abs(incoming.publishedAt - cand.publishedAt) <= HOURS_24_MS
    ) {
      const hSim = headline3ShingleJaccard(incoming.title, cand.title);
      if (hSim >= 0.85) {
        const { canonicalOriginId, collapsedArticleId } = chooseCanonicalOrigin(
          incoming,
          cand,
        );
        return {
          duplicate: true,
          reason: 'WIRE_STUB_MATCH',
          matchedArticleId: cand.id,
          canonicalOriginId,
          collapsedArticleId,
        };
      }
    }

    // (d) Exact normalizedTitle within 12h AND at least one is from KNOWN_SYNDICATION_PORTALS
    if (
      incoming.normalizedTitle.length > 0 &&
      incoming.normalizedTitle === cand.normalizedTitle &&
      Math.abs(incoming.publishedAt - cand.publishedAt) <= HOURS_12_MS &&
      (incomingIsPortal || isSyndicationPortal(cand.domain))
    ) {
      const { canonicalOriginId, collapsedArticleId } = chooseCanonicalOrigin(
        incoming,
        cand,
      );
      return {
        duplicate: true,
        reason: 'SYNDICATION_TITLE_MATCH',
        matchedArticleId: cand.id,
        canonicalOriginId,
        collapsedArticleId,
      };
    }
  }

  return {
    duplicate: false,
    reason: null,
    matchedArticleId: null,
    canonicalOriginId: null,
    collapsedArticleId: null,
  };
}

// -----------------------------------------------------------------------------
// Stage 2: Local ONNX Embeddings (Singleton Pipeline + Serial Queue)
// -----------------------------------------------------------------------------

export function buildEmbeddingInput(input: {
  tickers: string[];
  macroTags?: string[];
  title: string;
  excerpt: string;
}): string {
  const tagSet = new Set<string>();
  for (const ticker of input.tickers) {
    const clean = ticker.trim().toUpperCase();
    if (clean) tagSet.add(clean);
  }
  for (const tag of input.macroTags ?? []) {
    const clean = tag.trim().toUpperCase();
    if (clean) tagSet.add(clean);
  }

  const tagHeader =
    tagSet.size > 0 ? Array.from(tagSet).slice(0, 6).join(', ') : 'MARKET';
  const cleanTitle = input.title.trim().replace(/[.]+$/, '');
  const cleanExcerpt = input.excerpt.replace(WHITESPACE_RE, ' ').trim();

  const sentences = cleanExcerpt
    ? cleanExcerpt.split(SENTENCE_SPLIT_RE).filter((s) => s.length > 0)
    : [];
  let summary = sentences.slice(0, 3).join(' ');
  if (summary.length > 500) {
    summary = summary.slice(0, 500).trimEnd();
  }

  return summary
    ? `[${tagHeader}] ${cleanTitle}. ${summary}`
    : `[${tagHeader}] ${cleanTitle}.`;
}

export function float32ToBlob(vec: Float32Array): Uint8Array {
  const copy = vec.buffer.slice(vec.byteOffset, vec.byteOffset + vec.byteLength);
  return new Uint8Array(copy);
}

export function blobToFloat32(u8: Uint8Array): Float32Array {
  const count = Math.floor(u8.byteLength / 4);
  if (u8.byteOffset % 4 === 0) {
    return new Float32Array(u8.buffer, u8.byteOffset, count);
  }
  const aligned = new Uint8Array(count * 4);
  aligned.set(u8.subarray(0, count * 4));
  return new Float32Array(aligned.buffer, 0, count);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  if (normA <= 0 || normB <= 0) return 0;
  const denom = Math.sqrt(normA * normB);
  const cos = dot / denom;
  if (cos > 1) return 1;
  if (cos < -1) return -1;
  return cos;
}

const pipelineCache = new Map<string, Promise<FeatureExtractionPipeline>>();

export function getEmbeddingPipeline(
  modelId: string = DEFAULT_EMBEDDING_MODEL,
): Promise<FeatureExtractionPipeline> {
  const existing = pipelineCache.get(modelId);
  if (existing) {
    return existing;
  }

  const intraThreads = Math.max(1, Math.floor(os.cpus().length * 0.35));
  const created = pipeline('feature-extraction', modelId, {
    dtype: 'q8',
    session_options: {
      enableCpuMemArena: false,
      enableMemPattern: false,
      executionMode: 'sequential',
      interOpNumThreads: 1,
      intraOpNumThreads: intraThreads,
    },
  });

  pipelineCache.set(modelId, created);
  created.catch(() => {
    if (pipelineCache.get(modelId) === created) {
      pipelineCache.delete(modelId);
    }
  });
  return created;
}

let embedQueue: Promise<unknown> = Promise.resolve();

export function embedText(
  text: string,
  options?: {
    modelId?: string;
    customEmbedder?: (text: string) => Promise<Float32Array>;
  },
): Promise<Float32Array> {
  const task = embedQueue.then(async (): Promise<Float32Array> => {
    if (options?.customEmbedder) {
      return options.customEmbedder(text);
    }

    const extractor = await getEmbeddingPipeline(
      options?.modelId ?? DEFAULT_EMBEDDING_MODEL,
    );
    const output = await extractor(text, {
      pooling: 'cls',
      normalize: true,
    });
    const raw = output.data;
    if (raw instanceof Float32Array) {
      return new Float32Array(raw);
    }
    return Float32Array.from(raw as ArrayLike<number>);
  });

  embedQueue = task.catch(() => {
    // Keep serial embedding queue alive even if a single call fails.
  });

  return task;
}

// -----------------------------------------------------------------------------
// Cluster Merge Guards
// -----------------------------------------------------------------------------

function matchCentralBankInText(scope: string): CentralBankPartitionKey {
  const fedMatch = PARTITION_FED_RE.exec(scope);
  const bocMatch = PARTITION_BOC_RE.exec(scope);
  const ecbMatch = PARTITION_ECB_RE.exec(scope);

  const hits: Array<{ key: 'FED' | 'BOC' | 'ECB'; index: number }> = [];
  if (fedMatch) hits.push({ key: 'FED', index: fedMatch.index });
  if (bocMatch) hits.push({ key: 'BOC', index: bocMatch.index });
  if (ecbMatch) hits.push({ key: 'ECB', index: ecbMatch.index });

  if (hits.length === 0) return null;
  hits.sort((a, b) => a.index - b.index);
  return hits[0]!.key;
}

export function detectPartitionKey(
  title: string,
  text: string,
  domain: string,
): CentralBankPartitionKey {
  const cleanDomain = normalizeDomain(domain);
  if (
    cleanDomain === 'federalreserve.gov' ||
    cleanDomain.endsWith('.federalreserve.gov')
  ) {
    return 'FED';
  }
  if (
    cleanDomain === 'bankofcanada.ca' ||
    cleanDomain.endsWith('.bankofcanada.ca')
  ) {
    return 'BOC';
  }
  if (
    cleanDomain === 'ecb.europa.eu' ||
    cleanDomain.endsWith('.ecb.europa.eu')
  ) {
    return 'ECB';
  }

  const titleHit = matchCentralBankInText(title);
  if (titleHit) return titleHit;

  return matchCentralBankInText(text.slice(0, 400));
}

function toFloat32Vector(
  raw: Float32Array | Uint8Array | null | undefined,
): Float32Array | null {
  if (!raw) return null;
  if (raw instanceof Float32Array) return raw;
  return blobToFloat32(raw);
}

function computeEntityJaccard(
  incomingEntities: readonly string[] | undefined,
  incomingTickers: readonly string[] | undefined,
  candEntities: readonly string[] | undefined,
  candTickers: readonly string[] | undefined,
): number {
  const setA = new Set<string>();
  for (const e of incomingEntities ?? []) {
    const clean = e.trim().toLowerCase();
    if (clean) setA.add(clean);
  }
  for (const t of incomingTickers ?? []) {
    const clean = t.trim().toLowerCase();
    if (clean) setA.add(clean);
  }

  const setB = new Set<string>();
  for (const e of candEntities ?? []) {
    const clean = e.trim().toLowerCase();
    if (clean) setB.add(clean);
  }
  for (const t of candTickers ?? []) {
    const clean = t.trim().toLowerCase();
    if (clean) setB.add(clean);
  }

  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function matchOrCreateCluster(
  incoming: IncomingClusterArticle,
  candidates: readonly ClusterCandidate[],
): ClusterMatchResult | null {
  const incomingPartitionKey =
    incoming.partitionKey !== undefined
      ? incoming.partitionKey
      : detectPartitionKey(incoming.title, incoming.text, incoming.domain);

  let best: ClusterMatchResult | null = null;

  for (const cand of candidates) {
    // Guard 1: Partition isolation
    if ((cand.partitionKey ?? null) !== incomingPartitionKey) {
      continue;
    }

    // Guard 2: Time Gate (<= 48h from lastSeenAt AND <= 72h from firstSeenAt)
    if (
      Math.abs(incoming.publishedAt - cand.lastSeenAt) > HOURS_48_MS ||
      Math.abs(incoming.publishedAt - cand.firstSeenAt) > HOURS_72_MS
    ) {
      continue;
    }

    const anchorVec = toFloat32Vector(cand.anchorEmbedding);
    if (!anchorVec || anchorVec.length === 0) {
      continue;
    }

    const compareVec = toFloat32Vector(cand.centroidEmbedding) ?? anchorVec;
    const cos = cosineSimilarity(incoming.embedding, compareVec);
    const anchorCos =
      compareVec === anchorVec
        ? cos
        : cosineSimilarity(incoming.embedding, anchorVec);

    // Guard 4: Anchor Medoid Guard
    if (anchorCos < 0.81) {
      continue;
    }

    const entityJaccard = computeEntityJaccard(
      incoming.entities,
      incoming.tickers,
      cand.entities,
      cand.tickers,
    );

    // Guard 3: Similarity + Entity Gate
    const passesSimilarityGate =
      cos >= 0.86 || (cos >= 0.81 && entityJaccard >= 0.25);
    if (!passesSimilarityGate) {
      continue;
    }

    if (!best || cos > best.similarity) {
      best = {
        clusterId: cand.id,
        similarity: cos,
        anchorSimilarity: anchorCos,
        entityJaccard,
      };
    }
  }

  return best;
}
