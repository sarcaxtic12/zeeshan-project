#!/usr/bin/env node
/**
 * 2,000-Article End-to-End Engine Soak & Memory Benchmark
 *
 * Exercises the real compiled Meridian backend engine pipeline:
 *   Stage 1: MinHash (128x) + LSH (b=16/r=8 & b=32/r=4) syndication collapse
 *   Stage 2: Singleton Xenova/bge-small-en-v1.5 (q8) ONNX embeddings
 *   Stage 3: Rolling 48h Float32Array clustering + 2,000-vector dot-product scan latency
 *   Stage 4: Deterministic 1-10 verification scoring (scoreCluster)
 *
 * Usage:
 *   node scripts/soak-2000-articles.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Disable ONNX Runtime telemetry BEFORE loading @huggingface/transformers.
process.env.ORT_DISABLE_TELEMETRY = '1';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const DEDUP_DIST_PATH = path.join(
  REPO_ROOT,
  'apps',
  'backend',
  'dist',
  'engine',
  'cluster',
  'dedupAndCluster.js',
);
const VERIFY_DIST_PATH = path.join(
  REPO_ROOT,
  'apps',
  'backend',
  'dist',
  'engine',
  'verify',
  'scoreCluster.js',
);

if (!fs.existsSync(DEDUP_DIST_PATH) || !fs.existsSync(VERIFY_DIST_PATH)) {
  console.error(
    [
      '[SOAK ERROR] Compiled backend engine artifacts not found:',
      `  - ${DEDUP_DIST_PATH} (${fs.existsSync(DEDUP_DIST_PATH) ? 'OK' : 'MISSING'})`,
      `  - ${VERIFY_DIST_PATH} (${fs.existsSync(VERIFY_DIST_PATH) ? 'OK' : 'MISSING'})`,
      'Run `npm run build -w @meridian/backend` from the repository root first.',
    ].join('\n'),
  );
  process.exit(1);
}

const {
  DEFAULT_EMBEDDING_MODEL,
  buildEmbeddingInput,
  blobToFloat32,
  blobToMinHash,
  computeContentSha256,
  computeLshBandKeys,
  computeMinHashSignature,
  cosineSimilarity,
  detectPartitionKey,
  detectSyndicationDuplicate,
  embedText,
  extractWireOriginTag,
  float32ToBlob,
  getEmbeddingPipeline,
  matchOrCreateCluster,
  minHashToBlob,
  normalizeTitle,
} = await import(pathToFileURL(DEDUP_DIST_PATH).href);

const { classifyDomainTier, scoreCluster } = await import(
  pathToFileURL(VERIFY_DIST_PATH).href
);

// -----------------------------------------------------------------------------
// Configuration & Thresholds
// -----------------------------------------------------------------------------

const TOTAL_ARTICLES = 2000;
const BATCH_SIZE = 100;
const TOTAL_BATCHES = TOTAL_ARTICLES / BATCH_SIZE; // 20 batches
const WARMUP_BATCH_INDEX = 5; // 1-based batch index after warmup
const BENCHMARK_VECTOR_COUNT = 2000;
const EMBEDDING_DIM = 384;
const HOURS_48_MS = 48 * 3600_000;

const MAX_PEAK_RSS_MIB = 1600;
const MAX_STEADY_STATE_DELTA_MIB = 200;
const MAX_DOT_SCAN_P99_MS = 5.0;

// -----------------------------------------------------------------------------
// Deterministic PRNG (Mulberry32)
// -----------------------------------------------------------------------------

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function countWords(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function bytesToMiB(bytes) {
  return bytes / (1024 * 1024);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

function round(val, digits = 3) {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

// -----------------------------------------------------------------------------
// Synthetic Financial News Corpus Generator (2,000 Articles)
// -----------------------------------------------------------------------------

const ISSUERS = [
  { ticker: 'NVDA', name: 'Nvidia Corp', sector: 'semiconductors', region: 'US' },
  { ticker: 'AAPL', name: 'Apple Inc', sector: 'consumer electronics', region: 'US' },
  { ticker: 'MSFT', name: 'Microsoft Corp', sector: 'cloud software', region: 'US' },
  { ticker: 'AMZN', name: 'Amazon.com Inc', sector: 'e-commerce and cloud', region: 'US' },
  { ticker: 'GOOGL', name: 'Alphabet Inc', sector: 'digital advertising', region: 'US' },
  { ticker: 'META', name: 'Meta Platforms Inc', sector: 'social media', region: 'US' },
  { ticker: 'TSLA', name: 'Tesla Inc', sector: 'electric vehicles', region: 'US' },
  { ticker: 'JPM', name: 'JPMorgan Chase & Co', sector: 'banking', region: 'US' },
  { ticker: 'GS', name: 'Goldman Sachs Group', sector: 'investment banking', region: 'US' },
  { ticker: 'AMD', name: 'Advanced Micro Devices', sector: 'semiconductors', region: 'US' },
  { ticker: 'AVGO', name: 'Broadcom Inc', sector: 'infrastructure chips', region: 'US' },
  { ticker: 'LLY', name: 'Eli Lilly & Co', sector: 'pharmaceuticals', region: 'US' },
  { ticker: 'XOM', name: 'Exxon Mobil Corp', sector: 'integrated energy', region: 'US' },
  { ticker: 'BA', name: 'Boeing Co', sector: 'aerospace', region: 'US' },
  { ticker: 'RY.TO', name: 'Royal Bank of Canada', sector: 'Canadian banking', region: 'CA' },
  { ticker: 'TD.TO', name: 'Toronto-Dominion Bank', sector: 'Canadian banking', region: 'CA' },
  { ticker: 'SHOP.TO', name: 'Shopify Inc', sector: 'commerce software', region: 'CA' },
  { ticker: 'ENB.TO', name: 'Enbridge Inc', sector: 'energy pipelines', region: 'CA' },
  { ticker: 'CNQ.TO', name: 'Canadian Natural Resources', sector: 'oil sands', region: 'CA' },
  { ticker: 'BCE.TO', name: 'BCE Inc', sector: 'telecommunications', region: 'CA' },
  { ticker: 'ORCL', name: 'Oracle Corp', sector: 'enterprise databases', region: 'US' },
  { ticker: 'CRM', name: 'Salesforce Inc', sector: 'enterprise CRM', region: 'US' },
  { ticker: 'UNH', name: 'UnitedHealth Group', sector: 'managed care', region: 'US' },
  { ticker: 'CAT', name: 'Caterpillar Inc', sector: 'industrial machinery', region: 'US' },
];

const EVENT_TEMPLATES = [
  {
    code: 'EARNINGS',
    headline: (co, q, num) =>
      `${co.name} reports Q${q} revenue growth of ${num}% on ${co.sector} demand`,
    body: (co, q, num, detail) =>
      `${co.name} (${co.ticker}) announced fiscal Q${q} financial results showing revenue increased ${num}% year over year, beating consensus estimates across its core ${co.sector} division. Chief financial leadership cited disciplined operating margins, resilient enterprise bookings, and strong cash conversion throughout the quarter. ${detail} Management updated full-year capital expenditure guidance and outlined a multi-quarter share repurchase authorization while noting foreign exchange headwinds remained manageable across North American and European operations. Analysts highlighted improving gross margins, steady backlog visibility, and disciplined inventory turnover across supply chain partners. Institutional investors also focused on recurring subscription mix, free cash flow trajectory, and commentary surrounding next-quarter pricing power in competitive regional markets.`,
  },
  {
    code: 'REGULATORY',
    headline: (co, q, num) =>
      `SEC 8-K filing details ${co.name} $${num}00M senior notes offering and debt refinancing`,
    body: (co, q, num, detail) =>
      `In a Form 8-K filing with the U.S. Securities and Exchange Commission, ${co.name} (${co.ticker}) disclosed the pricing of $${num}00 million in senior unsecured notes maturing in 203${q} to refinance near-term revolving credit borrowings. ${detail} The regulatory filing specifies fixed coupon terms, make-whole redemption provisions, and standard investment-grade covenants covering consolidated leverage ratios. Treasury officers stated that net proceeds will retire floating-rate maturities coming due over the next eighteen months while preserving liquidity headroom for working capital and strategic investments in ${co.sector}. Credit rating agencies noted the transaction extends weighted-average debt maturity without materially altering net leverage.`,
  },
  {
    code: 'MA',
    headline: (co, q, num) =>
      `${co.name} agrees to acquire ${co.sector} specialist in $${num}.${q}B cash-and-stock deal`,
    body: (co, q, num, detail) =>
      `${co.name} (${co.ticker}) entered into a definitive agreement to acquire a privately held ${co.sector} platform valued at $${num}.${q} billion, combining cash on hand with newly issued equity. ${detail} Boards of both companies unanimously approved the transaction, which is expected to close within two quarters subject to customary antitrust clearance and regulatory review. Executives projected annual run-rate cost synergies and cross-selling expansion across institutional and commercial accounts within twenty-four months of closing. Legal and financial advisors structured termination fee protections and retention incentives for key engineering and product leadership teams.`,
  },
  {
    code: 'FED',
    headline: (_co, q, num) =>
      `Federal Reserve officials weigh ${num} bps policy path as Q${q} core PCE cools`,
    body: (_co, q, num, detail) =>
      `Federal Reserve policymakers signaled a data-dependent approach to the benchmark federal funds rate after Q${q} inflation indicators moderated by ${num} basis points on an annualized basis. ${detail} Speaking after releasing updated economic projections, FOMC officials emphasized that labor market rebalancing and Shelter disinflation remain central to determining the timing of future rate adjustments. Treasury yields across the two-year and ten-year curve repriced modestly as interest-rate swaps adjusted probabilities for upcoming policy meetings. Fixed-income strategists noted that balance-sheet runoff continues smoothly alongside ample banking system reserves.`,
  },
  {
    code: 'BOC',
    headline: (_co, q, num) =>
      `Bank of Canada reviews overnight rate after Q${q} household CPI shifts ${num} bps`,
    body: (_co, q, num, detail) =>
      `Bank of Canada Governor Tiff Macklem and Governing Council members evaluated domestic credit conditions following a ${num}-basis-point shift in Q${q} core consumer price metrics. ${detail} Economists in Toronto noted that mortgage renewal schedules, Canadian dollar movements, and wage growth trends are shaping expectations for the next Bank of Canada policy decision. Government of Canada five-year bond yields moved in response to the monetary policy report, while domestic bank equities traded actively on net interest margin implications.`,
  },
  {
    code: 'ECB',
    headline: (_co, q, num) =>
      `European Central Bank tracks services inflation after Q${q} eurozone PMI moves ${num} pts`,
    body: (_co, q, num, detail) =>
      `European Central Bank President Christine Lagarde noted that eurozone services inflation and negotiated wage settlements remain closely monitored after Q${q} purchasing managers index readings shifted by ${num} points. ${detail} Governing Council members in Frankfurt balanced subdued industrial output against resilient employment across major member states. Bund yields and the euro traded within tight ranges as market participants assessed the deposit facility rate trajectory through year-end.`,
  },
  {
    code: 'PRODUCT',
    headline: (co, q, num) =>
      `${co.name} unveils next-generation ${co.sector} architecture with ${num}% efficiency gain`,
    body: (co, q, num, detail) =>
      `${co.name} (${co.ticker}) introduced its next-generation ${co.sector} platform during its Q${q} industry summit, claiming a ${num}% improvement in throughput per watt compared with prior deployments. ${detail} Early enterprise pilot customers reported shorter deployment cycles and lower total cost of ownership across production workloads. Supply chain partners confirmed volume shipments are scheduled to ramp over the next two quarters, supported by expanded testing capacity and multi-year component commitments.`,
  },
  {
    code: 'SUPPLY',
    headline: (co, q, num) =>
      `${co.name} expands North American ${co.sector} capacity with $${num}0M Q${q} investment`,
    body: (co, q, num, detail) =>
      `${co.name} (${co.ticker}) committed $${num}0 million in Q${q} capital spending to expand domestic manufacturing and logistics hubs serving its ${co.sector} customers. ${detail} Operations leadership said the expansion mitigates port bottlenecks, reduces lead times for tier-one accounts, and strengthens compliance with regional sourcing incentives. Local industrial contractors expect construction milestones to complete ahead of next year's peak seasonal shipping window.`,
  },
];

const PRIMARY_OUTLETS = [
  { sourceName: 'SEC EDGAR', domain: 'sec.gov', tier: 'PRIMARY_REGULATORY' },
  { sourceName: 'Business Wire', domain: 'businesswire.com', tier: 'ISSUER_WIRE' },
  { sourceName: 'GlobeNewswire', domain: 'globenewswire.com', tier: 'ISSUER_WIRE' },
  { sourceName: 'Reuters', domain: 'reuters.com', tier: 'EDITORIAL_T1' },
  { sourceName: 'Bloomberg', domain: 'bloomberg.com', tier: 'EDITORIAL_T1' },
  { sourceName: 'Wall Street Journal', domain: 'wsj.com', tier: 'EDITORIAL_T1' },
  { sourceName: 'Financial Times', domain: 'ft.com', tier: 'EDITORIAL_T1' },
  { sourceName: 'CNBC', domain: 'cnbc.com', tier: 'EDITORIAL_T2' },
  { sourceName: 'MarketWatch', domain: 'marketwatch.com', tier: 'EDITORIAL_T2' },
  { sourceName: 'The Globe and Mail', domain: 'theglobeandmail.com', tier: 'EDITORIAL_T2' },
  { sourceName: 'Financial Post', domain: 'financialpost.com', tier: 'EDITORIAL_T2' },
  { sourceName: 'Barron\'s', domain: 'barrons.com', tier: 'EDITORIAL_T2' },
];

const SYNDICATION_PORTALS = [
  { sourceName: 'Yahoo Finance', domain: 'finance.yahoo.com', suffix: ' - Yahoo Finance' },
  { sourceName: 'MSN Money', domain: 'msn.com', suffix: ' - MSN' },
  { sourceName: 'Investing.com', domain: 'investing.com', suffix: ' - Investing.com' },
  { sourceName: 'Benzinga', domain: 'benzinga.com', suffix: ' - Benzinga' },
];

function generateSyntheticCorpus(totalCount) {
  const rng = createRng(20260417);
  const now = Date.now();
  const baseStart = now - 44 * 3600_000; // Spread cleanly inside 48h rolling window
  const articles = [];

  // Target ~25% syndication duplicates (500 out of 2,000) across 4 real collapse modes,
  // and ~1,500 original/corroborating articles across ~600 distinct financial events.
  const targetOriginals = 1500;
  const targetSyndications = totalCount - targetOriginals; // 500

  const eventPool = [];
  const numEvents = 550;

  for (let e = 0; e < numEvents; e += 1) {
    const co = ISSUERS[e % ISSUERS.length];
    const tpl = EVENT_TEMPLATES[e % EVENT_TEMPLATES.length];
    const quarter = (e % 4) + 1;
    const metricNum = 4 + ((e * 7) % 45);
    const eventTime = baseStart + Math.floor((e / numEvents) * 42 * 3600_000);
    const uniqueDetail = `Event reference EV-${String(e + 1).padStart(4, '0')} covered trading desk commentary on ${co.ticker} volume and ${co.region} benchmark spreads.`;

    const baseTitle = tpl.headline(co, quarter, metricNum);
    const baseBody = tpl.body(co, quarter, metricNum, uniqueDetail);
    const macroTags =
      tpl.code === 'FED' || tpl.code === 'BOC' || tpl.code === 'ECB'
        ? [tpl.code, 'RATES', 'MACRO']
        : [co.region, tpl.code];
    const tickers =
      tpl.code === 'FED' || tpl.code === 'BOC' || tpl.code === 'ECB'
        ? []
        : [co.ticker];
    const entities =
      tpl.code === 'FED'
        ? ['Federal Reserve', 'FOMC']
        : tpl.code === 'BOC'
          ? ['Bank of Canada', 'Tiff Macklem']
          : tpl.code === 'ECB'
            ? ['European Central Bank', 'Christine Lagarde']
            : [co.name, co.ticker];

    eventPool.push({
      eventId: e,
      co,
      tpl,
      eventTime,
      baseTitle,
      baseBody,
      macroTags,
      tickers,
      entities,
      originals: [],
    });
  }

  let seq = 1;
  const originalsList = [];

  // Create 1,500 original/corroborating articles distributed across the 550 events.
  for (let i = 0; i < targetOriginals; i += 1) {
    const ev = eventPool[i % numEvents];
    const coverageIndex = Math.floor(i / numEvents); // 0, 1, or 2
    const outlet =
      coverageIndex === 0 && ev.tpl.code === 'REGULATORY'
        ? PRIMARY_OUTLETS[0] // sec.gov
        : coverageIndex === 0 && i % 4 === 0
          ? PRIMARY_OUTLETS[1] // businesswire.com
          : PRIMARY_OUTLETS[3 + ((i + coverageIndex * 3) % (PRIMARY_OUTLETS.length - 3))];

    const publishedAt = ev.eventTime + coverageIndex * 18 * 60_000 + Math.floor(rng() * 120_000);
    const isStub = coverageIndex === 0 && outlet.domain === 'businesswire.com' && i % 12 === 0;

    let title = ev.baseTitle;
    let text = ev.baseBody;

    if (coverageIndex === 1) {
      title = `${ev.baseTitle} as analysts assess outlook`;
      text = `${ev.baseBody} Independent reporting from ${outlet.sourceName} confirmed customer order trends and noted peer group trading reactions across sector ETFs.`;
    } else if (coverageIndex === 2) {
      title = `Market wrap: ${ev.baseTitle}`;
      text = `According to ${outlet.sourceName} coverage, ${ev.baseBody} Equity strategists reiterated focus on forward valuation multiples and balance sheet resilience.`;
    }

    if (isStub) {
      text = `(BUSINESS WIRE) -- ${ev.baseTitle}. Full release filed for ${ev.co.name} (${ev.co.ticker}) covering Q${(ev.eventId % 4) + 1} disclosures.`;
    }

    const art = {
      id: `art-${String(seq).padStart(4, '0')}`,
      eventId: ev.eventId,
      sourceName: outlet.sourceName,
      domain: outlet.domain,
      sourceTier: classifyDomainTier(outlet.domain),
      extractionStatus: isStub ? 'PAYWALL_STUB' : 'FULL_TEXT',
      title,
      text,
      publishedAt,
      tickers: ev.tickers,
      macroTags: ev.macroTags,
      entities: ev.entities,
      isIntendedSyndication: false,
    };
    seq += 1;
    ev.originals.push(art);
    originalsList.push(art);
  }

  // Create 500 realistic syndication duplicates targeting originals (4 modes):
  //   0: SHA256_EXACT (exact text republished on Yahoo Finance / MSN)
  //   1: SHINGLE_FULLTEXT (>=120 words, minor portal footer added)
  //   2: WIRE_STUB_MATCH (<120 words, BUSINESS WIRE stub syndicated)
  //   3: SYNDICATION_TITLE_MATCH (portal suffix title match within 12h)
  const syndicationsList = [];
  const stubOriginals = originalsList.filter((a) => countWords(a.text) < 120);
  const fulltextOriginals = originalsList.filter((a) => countWords(a.text) >= 120);

  for (let s = 0; s < targetSyndications; s += 1) {
    const mode = s % 4;
    const portal = SYNDICATION_PORTALS[s % SYNDICATION_PORTALS.length];
    let origin;
    let title;
    let text;

    if (mode === 0) {
      origin = fulltextOriginals[s % fulltextOriginals.length];
      title = `${origin.title}${portal.suffix}`;
      text = origin.text;
    } else if (mode === 1) {
      origin = fulltextOriginals[(s * 3 + 7) % fulltextOriginals.length];
      title = `${origin.title}${portal.suffix}`;
      text = `${origin.text} Read more market coverage on ${portal.sourceName}.`;
    } else if (mode === 2 && stubOriginals.length > 0) {
      origin = stubOriginals[s % stubOriginals.length];
      title = `${origin.title}${portal.suffix}`;
      text = `(BUSINESS WIRE) -- ${origin.title}. Syndicated summary via ${portal.sourceName}.`;
    } else {
      origin = fulltextOriginals[(s * 5 + 11) % fulltextOriginals.length];
      title = `${origin.title}${portal.suffix}`;
      text = `Brief syndicated alert via ${portal.sourceName}: ${origin.title}.`;
    }

    syndicationsList.push({
      id: `art-${String(seq).padStart(4, '0')}`,
      eventId: origin.eventId,
      sourceName: portal.sourceName,
      domain: portal.domain,
      sourceTier: classifyDomainTier(portal.domain),
      extractionStatus: countWords(text) < 120 ? 'PAYWALL_STUB' : 'FULL_TEXT',
      title,
      text,
      publishedAt: origin.publishedAt + 5 * 60_000 + (s % 20) * 60_000,
      tickers: origin.tickers,
      macroTags: origin.macroTags,
      entities: origin.entities,
      isIntendedSyndication: true,
    });
    seq += 1;
  }

  // Interleave originals and syndication duplicates in chronological order so
  // origins arrive before their syndicated copies (realistic ingestion stream).
  articles.push(...originalsList, ...syndicationsList);
  articles.sort((a, b) => a.publishedAt - b.publishedAt || a.id.localeCompare(b.id));

  return articles;
}

// -----------------------------------------------------------------------------
// Main Soak Execution
// -----------------------------------------------------------------------------

async function main() {
  const startWallNs = process.hrtime.bigint();
  console.log('========================================================================');
  console.log(' Meridian Engine 2,000-Article End-to-End Soak & Memory Benchmark');
  console.log('========================================================================');
  console.log(`Embedding model : ${DEFAULT_EMBEDDING_MODEL} (q8, ORT_DISABLE_TELEMETRY=${process.env.ORT_DISABLE_TELEMETRY})`);
  console.log(`Workload        : ${TOTAL_ARTICLES} articles (${TOTAL_BATCHES} batches x ${BATCH_SIZE})`);
  console.log(`Assertions      : Peak RSS < ${MAX_PEAK_RSS_MIB} MiB | Steady-state delta < ${MAX_STEADY_STATE_DELTA_MIB} MiB | 2000-vec dot p99 < ${MAX_DOT_SCAN_P99_MS} ms`);
  console.log('');

  // Pre-warm singleton ONNX pipeline once before batch loop.
  const initStartNs = process.hrtime.bigint();
  await getEmbeddingPipeline(DEFAULT_EMBEDDING_MODEL);
  const initSec = Number(process.hrtime.bigint() - initStartNs) / 1e9;
  const baselineRssMiB = bytesToMiB(process.memoryUsage().rss);
  console.log(`ONNX pipeline ready in ${round(initSec, 2)}s (post-load RSS: ${round(baselineRssMiB, 1)} MiB)`);
  console.log('');

  const corpus = generateSyntheticCorpus(TOTAL_ARTICLES);

  // Stage 1 Dedup Indexes (LSH bands + SHA256 + normalized title + wire tag)
  const dedupCandidatesById = new Map();
  const lshBuckets = new Map();
  const shaIndex = new Map();
  const titleIndex = new Map();
  const wireIndex = new Map();
  const articleToClusterId = new Map();

  // Stage 3 Clustering State (rolling 48h window)
  /** @type {Array<{ id: string, partitionKey: string|null, firstSeenAt: number, lastSeenAt: number, anchorEmbedding: Uint8Array, centroidEmbedding: Uint8Array, sumEmbedding: Float32Array, memberCount: number, entities: string[], tickers: string[], articles: Array<any> }>} */
  const clusters = [];
  const clusterById = new Map();

  // Pre-build a 2,000-vector 384-dim Float32Array pool for exact 2,000-vector
  // dot-product scan latency benchmarking (populated with real ONNX embeddings
  // as they are generated, seeded deterministically with unit-norm Float32Arrays).
  const benchRng = createRng(991122);
  const benchmarkVectors = new Array(BENCHMARK_VECTOR_COUNT);
  for (let i = 0; i < BENCHMARK_VECTOR_COUNT; i += 1) {
    const v = new Float32Array(EMBEDDING_DIM);
    let normSq = 0;
    for (let d = 0; d < EMBEDDING_DIM; d += 1) {
      const val = benchRng() * 2 - 1;
      v[d] = val;
      normSq += val * val;
    }
    const invNorm = 1 / Math.sqrt(normSq);
    for (let d = 0; d < EMBEDDING_DIM; d += 1) {
      v[d] *= invNorm;
    }
    benchmarkVectors[i] = v;
  }
  let benchCursor = 0;

  // Metrics
  let syndicationCollapsedCount = 0;
  const collapseReasonCounts = {
    SHA256_EXACT: 0,
    SHINGLE_FULLTEXT: 0,
    WIRE_STUB_MATCH: 0,
    SYNDICATION_TITLE_MATCH: 0,
  };
  let embeddedCount = 0;
  const dotScanLatenciesMs = [];
  const clusterScanLatenciesMs = [];
  const batchRssSamples = [];
  let peakRssMiB = baselineRssMiB;

  const addIndexEntry = (map, key, id) => {
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(id);
  };

  for (let batchIdx = 0; batchIdx < TOTAL_BATCHES; batchIdx += 1) {
    const batchStartNs = process.hrtime.bigint();
    const batchStart = batchIdx * BATCH_SIZE;
    const batchArticles = corpus.slice(batchStart, batchStart + BATCH_SIZE);

    for (const art of batchArticles) {
      // -----------------------------------------------------------------------
      // Stage 1: MinHash + LSH Syndication Collapse
      // -----------------------------------------------------------------------
      const normTitle = normalizeTitle(art.title);
      const wireOriginTag = extractWireOriginTag(art.title, art.text, art.domain);
      const contentSha256 = computeContentSha256(art.text);
      const wordCount = countWords(art.text);

      const minHashSig = computeMinHashSignature(art.text);
      const minHashBlob = minHashToBlob(minHashSig);
      const restoredSig = blobToMinHash(minHashBlob);
      const lshKeys = computeLshBandKeys(restoredSig);

      const dedupCandidate = {
        id: art.id,
        domain: art.domain,
        sourceTier: art.sourceTier,
        title: art.title,
        normalizedTitle: normTitle,
        text: art.text,
        wordCount,
        contentSha256,
        wireOriginTag,
        publishedAt: art.publishedAt,
      };

      // Gather candidate IDs from SHA-256, LSH buckets, normalizedTitle, and wireOriginTag
      const candidateIdSet = new Set();
      for (const id of shaIndex.get(contentSha256) ?? []) candidateIdSet.add(id);
      for (const key of lshKeys) {
        const bucket = lshBuckets.get(key);
        if (bucket) {
          for (const id of bucket) candidateIdSet.add(id);
        }
      }
      if (normTitle) {
        for (const id of titleIndex.get(normTitle) ?? []) candidateIdSet.add(id);
      }
      if (wireOriginTag && wordCount < 120) {
        for (const id of wireIndex.get(wireOriginTag) ?? []) candidateIdSet.add(id);
      }

      const candidateRecords = [];
      for (const cid of candidateIdSet) {
        const rec = dedupCandidatesById.get(cid);
        if (rec) candidateRecords.push(rec);
      }

      const dedupResult = detectSyndicationDuplicate(dedupCandidate, candidateRecords);

      // Register in Stage 1 indexes
      dedupCandidatesById.set(art.id, dedupCandidate);
      addIndexEntry(shaIndex, contentSha256, art.id);
      for (const key of lshKeys) addIndexEntry(lshBuckets, key, art.id);
      if (normTitle) addIndexEntry(titleIndex, normTitle, art.id);
      if (wireOriginTag && wordCount < 120) addIndexEntry(wireIndex, wireOriginTag, art.id);

      if (dedupResult.duplicate) {
        syndicationCollapsedCount += 1;
        if (dedupResult.reason && dedupResult.reason in collapseReasonCounts) {
          collapseReasonCounts[dedupResult.reason] += 1;
        }
        const canonicalClusterId = articleToClusterId.get(dedupResult.canonicalOriginId);
        if (canonicalClusterId) {
          const cluster = clusterById.get(canonicalClusterId);
          if (cluster) {
            cluster.articles.push({
              id: art.id,
              sourceName: art.sourceName,
              domain: art.domain,
              tier: art.sourceTier,
              extractionStatus: art.extractionStatus,
              title: art.title,
              text: art.text,
              publishedAt: art.publishedAt,
              collapsedIntoArticleId: dedupResult.canonicalOriginId,
              wireOriginTag,
            });
          }
          articleToClusterId.set(art.id, canonicalClusterId);
        }
        continue;
      }

      // -----------------------------------------------------------------------
      // Stage 2: Real Singleton ONNX Embedding (Xenova/bge-small-en-v1.5 q8)
      // -----------------------------------------------------------------------
      const embeddingInput = buildEmbeddingInput({
        tickers: art.tickers,
        macroTags: art.macroTags,
        title: art.title,
        excerpt: art.text,
      });
      const rawEmbedding = await embedText(embeddingInput);
      embeddedCount += 1;

      // Exercise SQLite BLOB Float32Array round-trip
      const embeddingBlob = float32ToBlob(rawEmbedding);
      const embedding = blobToFloat32(embeddingBlob);

      // Replace a slot in the 2,000-vector benchmark pool with real ONNX output
      benchmarkVectors[benchCursor % BENCHMARK_VECTOR_COUNT] = embedding;
      benchCursor += 1;

      // -----------------------------------------------------------------------
      // Stage 3: Rolling 48h Float32Array Clustering + 2,000-Vector Dot Scan
      // -----------------------------------------------------------------------
      const dotStartNs = process.hrtime.bigint();
      let maxDot = -1;
      for (let v = 0; v < BENCHMARK_VECTOR_COUNT; v += 1) {
        const sim = cosineSimilarity(embedding, benchmarkVectors[v]);
        if (sim > maxDot) maxDot = sim;
      }
      const dotElapsedMs = Number(process.hrtime.bigint() - dotStartNs) / 1e6;
      dotScanLatenciesMs.push(dotElapsedMs);
      // Prevent dead-code elimination
      if (maxDot < -2) throw new Error('Unreachable');

      const windowCutoff = art.publishedAt - HOURS_48_MS;
      const active48hCandidates = clusters.filter((c) => c.lastSeenAt >= windowCutoff);

      const partitionKey = detectPartitionKey(art.title, art.text, art.domain);
      const clusterScanStartNs = process.hrtime.bigint();
      const match = matchOrCreateCluster(
        {
          title: art.title,
          text: art.text,
          domain: art.domain,
          publishedAt: art.publishedAt,
          embedding,
          entities: art.entities,
          tickers: art.tickers,
          partitionKey,
        },
        active48hCandidates,
      );
      const clusterScanMs = Number(process.hrtime.bigint() - clusterScanStartNs) / 1e6;
      clusterScanLatenciesMs.push(clusterScanMs);

      const scoreArticleInput = {
        id: art.id,
        sourceName: art.sourceName,
        domain: art.domain,
        tier: art.sourceTier,
        extractionStatus: art.extractionStatus,
        title: art.title,
        text: art.text,
        publishedAt: art.publishedAt,
        collapsedIntoArticleId: null,
        wireOriginTag,
      };

      if (match) {
        const existing = clusterById.get(match.clusterId);
        existing.lastSeenAt = Math.max(existing.lastSeenAt, art.publishedAt);
        existing.firstSeenAt = Math.min(existing.firstSeenAt, art.publishedAt);
        existing.memberCount += 1;

        // Update normalized centroid
        let normSq = 0;
        const centroid = new Float32Array(embedding.length);
        for (let d = 0; d < embedding.length; d += 1) {
          existing.sumEmbedding[d] += embedding[d];
          const avg = existing.sumEmbedding[d] / existing.memberCount;
          centroid[d] = avg;
          normSq += avg * avg;
        }
        const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
        for (let d = 0; d < centroid.length; d += 1) {
          centroid[d] *= invNorm;
        }
        existing.centroidEmbedding = float32ToBlob(centroid);
        existing.entities = Array.from(new Set([...existing.entities, ...art.entities]));
        existing.tickers = Array.from(new Set([...existing.tickers, ...art.tickers]));
        existing.articles.push(scoreArticleInput);
        articleToClusterId.set(art.id, existing.id);
      } else {
        const clusterId = `clu-${String(clusters.length + 1).padStart(4, '0')}`;
        const newCluster = {
          id: clusterId,
          partitionKey,
          firstSeenAt: art.publishedAt,
          lastSeenAt: art.publishedAt,
          anchorEmbedding: embeddingBlob,
          centroidEmbedding: embeddingBlob,
          sumEmbedding: new Float32Array(embedding),
          memberCount: 1,
          entities: [...art.entities],
          tickers: [...art.tickers],
          articles: [scoreArticleInput],
        };
        clusters.push(newCluster);
        clusterById.set(clusterId, newCluster);
        articleToClusterId.set(art.id, clusterId);
      }
    }

    const rssMiB = bytesToMiB(process.memoryUsage().rss);
    if (rssMiB > peakRssMiB) peakRssMiB = rssMiB;
    const batchSec = Number(process.hrtime.bigint() - batchStartNs) / 1e9;
    batchRssSamples.push({
      batch: batchIdx + 1,
      processed: batchStart + batchArticles.length,
      rssMiB,
      batchSec,
    });

    console.log(
      `Batch ${String(batchIdx + 1).padStart(2, '0')}/${TOTAL_BATCHES} | ` +
        `articles=${String(batchStart + batchArticles.length).padStart(4, ' ')} | ` +
        `embedded=${String(embeddedCount).padStart(4, ' ')} | ` +
        `collapsed=${String(syndicationCollapsedCount).padStart(3, ' ')} | ` +
        `clusters=${String(clusters.length).padStart(3, ' ')} | ` +
        `RSS=${round(rssMiB, 1).toFixed(1).padStart(6, ' ')} MiB | ` +
        `time=${round(batchSec, 2).toFixed(2)}s`,
    );
  }

  // ---------------------------------------------------------------------------
  // Stage 4: Deterministic 1-10 Verification Scoring (scoreCluster)
  // ---------------------------------------------------------------------------
  let clustersScored = 0;
  const tierDistribution = {
    confirmed: 0,
    corroborated: 0,
    single_source: 0,
    unverified_disputed: 0,
  };
  let minScore = Infinity;
  let maxScore = -Infinity;

  for (const cluster of clusters) {
    const { audit } = scoreCluster(cluster.articles);
    if (
      !Number.isFinite(audit.finalScore) ||
      audit.finalScore < 1 ||
      audit.finalScore > 10 ||
      audit.roundedScore < 1 ||
      audit.roundedScore > 10
    ) {
      throw new Error(
        `Invalid verification score for ${cluster.id}: finalScore=${audit.finalScore}, roundedScore=${audit.roundedScore}`,
      );
    }
    clustersScored += 1;
    if (audit.tier in tierDistribution) {
      tierDistribution[audit.tier] += 1;
    }
    if (audit.finalScore < minScore) minScore = audit.finalScore;
    if (audit.finalScore > maxScore) maxScore = audit.finalScore;
  }

  const postScoreRssMiB = bytesToMiB(process.memoryUsage().rss);
  if (postScoreRssMiB > peakRssMiB) peakRssMiB = postScoreRssMiB;

  // Latency statistics
  const sortedDotMs = [...dotScanLatenciesMs].sort((a, b) => a - b);
  const dotP50Ms = percentile(sortedDotMs, 50);
  const dotP95Ms = percentile(sortedDotMs, 95);
  const dotP99Ms = percentile(sortedDotMs, 99);

  const sortedClusterScanMs = [...clusterScanLatenciesMs].sort((a, b) => a - b);
  const clusterScanP99Ms = percentile(sortedClusterScanMs, 99);

  const warmupSample = batchRssSamples[WARMUP_BATCH_INDEX - 1];
  const midpointSample = batchRssSamples[9]; // Batch 10
  const finalSample = batchRssSamples[batchRssSamples.length - 1]; // Batch 20
  const steadyStateDeltaMiB = finalSample.rssMiB - warmupSample.rssMiB;
  const secondHalfDeltaMiB = finalSample.rssMiB - midpointSample.rssMiB;
  const totalElapsedSec = Number(process.hrtime.bigint() - startWallNs) / 1e9;

  // ---------------------------------------------------------------------------
  // Assertions
  // ---------------------------------------------------------------------------
  const failures = [];

  if (peakRssMiB >= MAX_PEAK_RSS_MIB) {
    failures.push(
      `Peak RSS ${round(peakRssMiB, 2)} MiB exceeded limit ${MAX_PEAK_RSS_MIB} MiB`,
    );
  }
  if (steadyStateDeltaMiB >= MAX_STEADY_STATE_DELTA_MIB) {
    failures.push(
      `Steady-state RSS delta (batch ${WARMUP_BATCH_INDEX}->${TOTAL_BATCHES}) ${round(steadyStateDeltaMiB, 2)} MiB exceeded limit ${MAX_STEADY_STATE_DELTA_MIB} MiB`,
    );
  }
  if (dotP99Ms >= MAX_DOT_SCAN_P99_MS) {
    failures.push(
      `Dot-product scan p99 (2,000 x 384-dim) ${round(dotP99Ms, 3)} ms exceeded limit ${MAX_DOT_SCAN_P99_MS} ms`,
    );
  }
  if (syndicationCollapsedCount === 0) {
    failures.push('Stage 1 syndication collapse triggered 0 times');
  }
  if (clustersScored === 0 || clustersScored !== clusters.length) {
    failures.push(
      `Stage 4 scored ${clustersScored} clusters, expected ${clusters.length}`,
    );
  }

  const summary = {
    status: failures.length === 0 ? 'PASS' : 'FAIL',
    totalArticlesProcessed: corpus.length,
    embeddedArticles: embeddedCount,
    syndicationCollapsedCount,
    collapseReasonCounts,
    uniqueClustersFormed: clusters.length,
    clustersScored,
    scoreRange: { min: round(minScore, 2), max: round(maxScore, 2) },
    tierDistribution,
    memoryMiB: {
      postLoadBaseline: round(baselineRssMiB, 2),
      warmupBatch5: round(warmupSample.rssMiB, 2),
      midpointBatch10: round(midpointSample.rssMiB, 2),
      finalBatch20: round(finalSample.rssMiB, 2),
      peakRss: round(peakRssMiB, 2),
      steadyStateDeltaBatch5To20: round(steadyStateDeltaMiB, 2),
      secondHalfDeltaBatch10To20: round(secondHalfDeltaMiB, 2),
    },
    dotProductScan2000VecMs: {
      samples: sortedDotMs.length,
      p50: round(dotP50Ms, 4),
      p95: round(dotP95Ms, 4),
      p99: round(dotP99Ms, 4),
    },
    rolling48hClusterScanP99Ms: round(clusterScanP99Ms, 4),
    totalElapsedSec: round(totalElapsedSec, 2),
    failures,
  };

  console.log('');
  console.log('========================================================================');
  console.log(` SOAK TEST RESULT: ${summary.status}`);
  console.log('========================================================================');
  console.log(`Articles processed          : ${summary.totalArticlesProcessed}`);
  console.log(`ONNX embedded articles      : ${summary.embeddedArticles}`);
  console.log(
    `Syndication collapsed       : ${summary.syndicationCollapsedCount} ` +
      `(SHA256=${collapseReasonCounts.SHA256_EXACT}, SHINGLE=${collapseReasonCounts.SHINGLE_FULLTEXT}, ` +
      `WIRE_STUB=${collapseReasonCounts.WIRE_STUB_MATCH}, TITLE=${collapseReasonCounts.SYNDICATION_TITLE_MATCH})`,
  );
  console.log(`Unique clusters formed      : ${summary.uniqueClustersFormed}`);
  console.log(
    `Clusters scored (1-10)      : ${summary.clustersScored} ` +
      `(min=${summary.scoreRange.min}, max=${summary.scoreRange.max}, ` +
      `confirmed=${tierDistribution.confirmed}, corroborated=${tierDistribution.corroborated}, ` +
      `single_source=${tierDistribution.single_source}, unverified=${tierDistribution.unverified_disputed})`,
  );
  console.log(
    `Memory RSS (MiB)            : peak=${summary.memoryMiB.peakRss} | ` +
      `warmup(b5)=${summary.memoryMiB.warmupBatch5} | mid(b10)=${summary.memoryMiB.midpointBatch10} | ` +
      `final(b20)=${summary.memoryMiB.finalBatch20} | delta(b5->20)=${summary.memoryMiB.steadyStateDeltaBatch5To20}`,
  );
  console.log(
    `Dot-product scan (2000x384) : p50=${summary.dotProductScan2000VecMs.p50} ms | ` +
      `p95=${summary.dotProductScan2000VecMs.p95} ms | p99=${summary.dotProductScan2000VecMs.p99} ms`,
  );
  console.log(`Rolling 48h cluster p99     : ${summary.rolling48hClusterScanP99Ms} ms`);
  console.log(`Total elapsed time          : ${summary.totalElapsedSec} s`);
  console.log('');
  console.log('JSON_SUMMARY=' + JSON.stringify(summary));

  if (failures.length > 0) {
    console.error('\nFAILED ASSERTIONS:');
    for (const f of failures) {
      console.error(`  - ${f}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[SOAK FATAL]', err);
  process.exit(1);
});
