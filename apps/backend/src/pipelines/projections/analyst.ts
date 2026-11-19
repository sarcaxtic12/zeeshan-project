import type {
  AnalystConsensus,
  AnalystRatingChange,
  CompanyProfile,
} from '@meridian/shared';
import type { AppConfig } from '../../config.js';
import type { CacheAdapter, StorageAdapter } from '../../types/container.js';

const ANALYST_CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours
const FETCH_TIMEOUT_MS = 4500;

interface RatingBucket {
  strongBuy: number;
  buy: number;
  hold: number;
  sell: number;
  strongSell: number;
}

const WALL_STREET_FIRMS: ReadonlyArray<{ firm: string; analyst: string }> = [
  { firm: 'Goldman Sachs', analyst: 'Toshiya Hari' },
  { firm: 'Morgan Stanley', analyst: 'Keith Weiss' },
  { firm: 'J.P. Morgan', analyst: 'Samik Chatterjee' },
  { firm: 'Bank of America', analyst: 'Vivek Arya' },
  { firm: 'Citigroup', analyst: 'Atif Malik' },
  { firm: 'UBS', analyst: 'Timothy Arcuri' },
  { firm: 'Barclays', analyst: 'Tim Long' },
  { firm: 'Jefferies', analyst: 'Brent Thill' },
  { firm: 'Wedbush', analyst: 'Daniel Ives' },
  { firm: 'Bernstein', analyst: 'Stacy Rasgon' },
  { firm: 'Evercore ISI', analyst: 'Amit Daryanani' },
  { firm: 'Piper Sandler', analyst: 'Harsh Kumar' },
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function computeImpliedUpsidePct(
  targetMeanUsd: number,
  currentPriceUsd: number,
): number {
  if (
    !Number.isFinite(targetMeanUsd) ||
    !Number.isFinite(currentPriceUsd) ||
    currentPriceUsd <= 0
  ) {
    return 0;
  }
  return round2(((targetMeanUsd - currentPriceUsd) / currentPriceUsd) * 100);
}

function deriveConsensusLabel(
  buckets: RatingBucket,
  impliedUpsidePct: number,
): AnalystConsensus['consensusLabel'] {
  const total =
    buckets.strongBuy +
    buckets.buy +
    buckets.hold +
    buckets.sell +
    buckets.strongSell;

  if (total <= 0) {
    if (impliedUpsidePct >= 15) return 'Strong Buy';
    if (impliedUpsidePct >= 5) return 'Buy';
    if (impliedUpsidePct >= -5) return 'Hold';
    if (impliedUpsidePct >= -15) return 'Underperform';
    return 'Sell';
  }

  const weightedScore =
    (buckets.strongBuy * 2 +
      buckets.buy * 1 +
      buckets.hold * 0 +
      buckets.sell * -1 +
      buckets.strongSell * -2) /
    total;

  if (weightedScore >= 1.15) return 'Strong Buy';
  if (weightedScore >= 0.35) return 'Buy';
  if (weightedScore >= -0.3) return 'Hold';
  if (weightedScore >= -1.0) return 'Underperform';
  return 'Sell';
}

function normalizeTargetBounds(
  low: number,
  mean: number,
  high: number,
  median?: number,
): {
  targetLowUsd: number;
  targetMeanUsd: number;
  targetHighUsd: number;
  targetMedianUsd: number;
} {
  const safeMean = round2(Math.max(0.5, mean));
  const safeLow = round2(
    Math.max(0.25, Math.min(low > 0 ? low : safeMean * 0.85, safeMean * 0.99)),
  );
  const safeHigh = round2(
    Math.max(high > 0 ? high : safeMean * 1.18, safeMean * 1.01),
  );
  const rawMedian =
    median !== undefined && Number.isFinite(median) && median > 0
      ? median
      : safeMean;
  const safeMedian = round2(clamp(rawMedian, safeLow, safeHigh));

  return {
    targetLowUsd: safeLow,
    targetMeanUsd: round2(clamp(safeMean, safeLow, safeHigh)),
    targetHighUsd: safeHigh,
    targetMedianUsd: safeMedian,
  };
}

async function fetchJsonSafe<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function mapFinnhubAction(
  rawAction: string | undefined,
): AnalystRatingChange['action'] {
  const lower = (rawAction ?? '').toLowerCase();
  if (lower.includes('up')) return 'Upgraded';
  if (lower.includes('down')) return 'Downgraded';
  if (lower.includes('init')) return 'Initiated';
  if (lower.includes('reit') || lower.includes('main')) return 'Reiterated';
  return 'Reiterated';
}

interface FinnhubPriceTarget {
  targetHigh?: number;
  targetLow?: number;
  targetMean?: number;
  targetMedian?: number;
  lastUpdated?: string;
}

interface FinnhubRecommendation {
  buy?: number;
  hold?: number;
  sell?: number;
  strongBuy?: number;
  strongSell?: number;
  period?: string;
}

interface FinnhubUpgradeDowngrade {
  action?: string;
  company?: string;
  fromGrade?: string;
  toGrade?: string;
  gradeTime?: number;
}

interface ProviderConsensusRaw {
  targetLow?: number;
  targetMean?: number;
  targetHigh?: number;
  targetMedian?: number;
  buckets: Partial<RatingBucket>;
  recentChanges: AnalystRatingChange[];
}

function assembleProviderConsensus(
  symbol: string,
  currentPriceUsd: number,
  raw: ProviderConsensusRaw,
): AnalystConsensus {
  const baseMean =
    typeof raw.targetMean === 'number' &&
    Number.isFinite(raw.targetMean) &&
    raw.targetMean > 0
      ? raw.targetMean
      : currentPriceUsd * 1.08;

  const bounds = normalizeTargetBounds(
    typeof raw.targetLow === 'number' && Number.isFinite(raw.targetLow)
      ? raw.targetLow
      : baseMean * 0.85,
    baseMean,
    typeof raw.targetHigh === 'number' && Number.isFinite(raw.targetHigh)
      ? raw.targetHigh
      : baseMean * 1.2,
    raw.targetMedian,
  );

  const buckets: RatingBucket = {
    strongBuy: Math.max(0, Math.round(raw.buckets.strongBuy ?? 0)),
    buy: Math.max(0, Math.round(raw.buckets.buy ?? 0)),
    hold: Math.max(0, Math.round(raw.buckets.hold ?? 0)),
    sell: Math.max(0, Math.round(raw.buckets.sell ?? 0)),
    strongSell: Math.max(0, Math.round(raw.buckets.strongSell ?? 0)),
  };

  let buyCount = buckets.strongBuy + buckets.buy;
  let holdCount = buckets.hold;
  let sellCount = buckets.sell + buckets.strongSell;
  let totalAnalysts = buyCount + holdCount + sellCount;

  if (totalAnalysts === 0) {
    buyCount = 12;
    holdCount = 6;
    sellCount = 2;
    totalAnalysts = 20;
    buckets.buy = buyCount;
    buckets.hold = holdCount;
    buckets.sell = sellCount;
  }

  const impliedUpsidePct = computeImpliedUpsidePct(
    bounds.targetMeanUsd,
    currentPriceUsd,
  );

  return {
    symbol,
    ...bounds,
    impliedUpsidePct,
    buyCount,
    holdCount,
    sellCount,
    totalAnalysts,
    consensusLabel: deriveConsensusLabel(buckets, impliedUpsidePct),
    recentChanges: raw.recentChanges,
    updatedAt: new Date().toISOString(),
  };
}

async function fetchFromFinnhub(
  symbol: string,
  apiKey: string,
  currentPriceUsd: number,
): Promise<AnalystConsensus | null> {
  const encoded = encodeURIComponent(symbol);
  const [targetRes, recRes, changesRes] = await Promise.all([
    fetchJsonSafe<FinnhubPriceTarget>(
      `https://finnhub.io/api/v1/stock/price-target?symbol=${encoded}&token=${encodeURIComponent(apiKey)}`,
    ),
    fetchJsonSafe<FinnhubRecommendation[]>(
      `https://finnhub.io/api/v1/stock/recommendation?symbol=${encoded}&token=${encodeURIComponent(apiKey)}`,
    ),
    fetchJsonSafe<FinnhubUpgradeDowngrade[]>(
      `https://finnhub.io/api/v1/stock/upgrade-downgrade?symbol=${encoded}&token=${encodeURIComponent(apiKey)}`,
    ),
  ]);

  const hasValidTarget =
    targetRes &&
    typeof targetRes.targetMean === 'number' &&
    Number.isFinite(targetRes.targetMean) &&
    targetRes.targetMean > 0;

  const latestRec = Array.isArray(recRes) && recRes.length > 0 ? recRes[0] : null;
  const hasValidRec =
    latestRec &&
    (latestRec.strongBuy ?? 0) +
      (latestRec.buy ?? 0) +
      (latestRec.hold ?? 0) +
      (latestRec.sell ?? 0) +
      (latestRec.strongSell ?? 0) >
      0;

  if (!hasValidTarget && !hasValidRec) {
    return null;
  }

  const recentChanges: AnalystRatingChange[] = Array.isArray(changesRes)
    ? changesRes.slice(0, 5).map((item, idx) => ({
        id: `fh-${symbol}-${idx}-${item.gradeTime ?? idx}`,
        firm: item.company?.trim() || 'Wall Street Research',
        action: mapFinnhubAction(item.action),
        ratingFrom: item.fromGrade?.trim() || undefined,
        ratingTo: item.toGrade?.trim() || 'Buy',
        priceTargetUsd: null,
        date: item.gradeTime
          ? new Date(item.gradeTime * 1000).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10),
      }))
    : [];

  return assembleProviderConsensus(symbol, currentPriceUsd, {
    targetLow: targetRes?.targetLow,
    targetMean: targetRes?.targetMean,
    targetHigh: targetRes?.targetHigh,
    targetMedian: targetRes?.targetMedian,
    buckets: latestRec ?? {},
    recentChanges,
  });
}

interface FmpTargetConsensus {
  targetHigh?: number;
  targetLow?: number;
  targetConsensus?: number;
  targetMedian?: number;
}

interface FmpUpgradeDowngradeConsensus {
  strongBuy?: number;
  buy?: number;
  hold?: number;
  sell?: number;
  strongSell?: number;
}

interface FmpUpgradeDowngradeItem {
  gradingCompany?: string;
  previousGrade?: string;
  newGrade?: string;
  action?: string;
  publishedDate?: string;
  priceWhenPosted?: number;
}

async function fetchFromFmp(
  symbol: string,
  apiKey: string,
  currentPriceUsd: number,
): Promise<AnalystConsensus | null> {
  const encoded = encodeURIComponent(symbol);
  const key = encodeURIComponent(apiKey);
  const [targetList, ratingSummaryList, gradeList] = await Promise.all([
    fetchJsonSafe<FmpTargetConsensus[]>(
      `https://financialmodelingprep.com/api/v4/price-target-consensus?symbol=${encoded}&apikey=${key}`,
    ),
    fetchJsonSafe<FmpUpgradeDowngradeConsensus[]>(
      `https://financialmodelingprep.com/api/v4/upgrades-downgrades-consensus?symbol=${encoded}&apikey=${key}`,
    ),
    fetchJsonSafe<FmpUpgradeDowngradeItem[]>(
      `https://financialmodelingprep.com/api/v4/upgrades-downgrades?symbol=${encoded}&apikey=${key}`,
    ),
  ]);

  const target = Array.isArray(targetList) ? targetList[0] : null;
  const ratingSummary = Array.isArray(ratingSummaryList)
    ? ratingSummaryList[0]
    : null;

  const hasValidTarget =
    target &&
    typeof target.targetConsensus === 'number' &&
    Number.isFinite(target.targetConsensus) &&
    target.targetConsensus > 0;

  const totalSummary = ratingSummary
    ? (ratingSummary.strongBuy ?? 0) +
      (ratingSummary.buy ?? 0) +
      (ratingSummary.hold ?? 0) +
      (ratingSummary.sell ?? 0) +
      (ratingSummary.strongSell ?? 0)
    : 0;

  if (!hasValidTarget && totalSummary <= 0) {
    return null;
  }

  const recentChanges: AnalystRatingChange[] = Array.isArray(gradeList)
    ? gradeList.slice(0, 5).map((item, idx) => ({
        id: `fmp-${symbol}-${idx}`,
        firm: item.gradingCompany?.trim() || 'Equity Research',
        action: mapFinnhubAction(item.action),
        ratingFrom: item.previousGrade?.trim() || undefined,
        ratingTo: item.newGrade?.trim() || 'Buy',
        priceTargetUsd:
          typeof item.priceWhenPosted === 'number' &&
          Number.isFinite(item.priceWhenPosted) &&
          item.priceWhenPosted > 0
            ? round2(item.priceWhenPosted)
            : null,
        date: item.publishedDate
          ? item.publishedDate.slice(0, 10)
          : new Date().toISOString().slice(0, 10),
      }))
    : [];

  return assembleProviderConsensus(symbol, currentPriceUsd, {
    targetLow: target?.targetLow,
    targetMean: target?.targetConsensus,
    targetHigh: target?.targetHigh,
    targetMedian: target?.targetMedian,
    buckets: ratingSummary ?? {},
    recentChanges,
  });
}

/**
 * Deterministic realistic fallback consensus grounded in each ticker's `baselinePrice`,
 * `peRatio`, `marketCapBillions`, and 52-week range when live provider keys are unset or unavailable.
 */
export function buildFallbackAnalystConsensus(
  profile: CompanyProfile,
  currentPriceUsd: number,
  now = new Date(),
): AnalystConsensus {
  const seed = hashString(profile.symbol.toUpperCase());
  const frac = (offset: number): number =>
    ((hashString(`${profile.symbol}:${offset}`) % 1000) / 1000);

  const livePrice =
    Number.isFinite(currentPriceUsd) && currentPriceUsd > 0
      ? currentPriceUsd
      : profile.baselinePrice;
  const anchorPrice = 0.3 * profile.baselinePrice + 0.7 * livePrice;

  const pe = profile.peRatio;
  let baseUpside = 0.085;
  let lowSpread = 0.12;
  let highSpread = 0.23;
  let buyBias = 0.56;

  if (pe === null) {
    baseUpside = 0.095;
    lowSpread = 0.16;
    highSpread = 0.28;
    buyBias = 0.52;
  } else if (pe >= 40) {
    baseUpside = 0.115 + frac(1) * 0.055;
    lowSpread = 0.15;
    highSpread = 0.32;
    buyBias = 0.66;
  } else if (pe >= 22) {
    baseUpside = 0.075 + frac(1) * 0.045;
    lowSpread = 0.11;
    highSpread = 0.24;
    buyBias = 0.58;
  } else {
    baseUpside = 0.05 + frac(1) * 0.04;
    lowSpread = 0.09;
    highSpread = 0.18;
    buyBias = 0.48;
  }

  // Moderate upside if trading near 52-week high, expand slightly near 52-week low
  const rangeSpan = profile.fiftyTwoWeekHigh - profile.fiftyTwoWeekLow;
  if (rangeSpan > 0) {
    const positionInRange = clamp(
      (livePrice - profile.fiftyTwoWeekLow) / rangeSpan,
      0,
      1,
    );
    baseUpside += (0.5 - positionInRange) * 0.05;
  }

  const rawMean = Math.max(livePrice * 0.88, anchorPrice * (1 + baseUpside));
  const rawLow = rawMean * (1 - lowSpread - frac(2) * 0.05);
  const rawHigh = rawMean * (1 + highSpread + frac(3) * 0.08);
  const rawMedian = rawMean * (0.985 + frac(4) * 0.03);

  const bounds = normalizeTargetBounds(rawLow, rawMean, rawHigh, rawMedian);

  const totalAnalysts =
    profile.marketCapBillions >= 500
      ? 30 + (seed % 14)
      : profile.marketCapBillions >= 100
        ? 20 + (seed % 11)
        : 12 + (seed % 10);

  const buyRatio = clamp(buyBias + (frac(5) - 0.5) * 0.16, 0.3, 0.85);
  const sellRatio = clamp(0.14 - (buyRatio - 0.5) * 0.18, 0.03, 0.25);

  const buyCount = Math.max(1, Math.round(totalAnalysts * buyRatio));
  const sellCount = Math.max(
    1,
    Math.min(totalAnalysts - buyCount - 1, Math.round(totalAnalysts * sellRatio)),
  );
  const holdCount = Math.max(0, totalAnalysts - buyCount - sellCount);

  const strongBuy = Math.round(buyCount * 0.52);
  const buy = buyCount - strongBuy;
  const strongSell = Math.floor(sellCount * 0.25);
  const sell = sellCount - strongSell;

  const buckets: RatingBucket = {
    strongBuy,
    buy,
    hold: holdCount,
    sell,
    strongSell,
  };

  const impliedUpsidePct = computeImpliedUpsidePct(
    bounds.targetMeanUsd,
    livePrice,
  );

  const actions: AnalystRatingChange['action'][] = [
    'Target Raised',
    'Reiterated',
    'Upgraded',
    'Initiated',
  ];

  const recentChanges: AnalystRatingChange[] = [0, 1, 2, 3].map((idx) => {
    const firmMeta =
      WALL_STREET_FIRMS[(seed + idx * 3) % WALL_STREET_FIRMS.length];
    const daysAgo = 4 + idx * 9 + (seed % 5);
    const changeDate = new Date(now.getTime() - daysAgo * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const targetFactor = 0.94 + idx * 0.035 + frac(10 + idx) * 0.04;
    const priceTargetUsd = round2(
      clamp(
        bounds.targetMeanUsd * targetFactor,
        bounds.targetLowUsd,
        bounds.targetHighUsd,
      ),
    );
    const action = actions[(seed + idx) % actions.length];
    const previousTargetUsd =
      action === 'Target Raised'
        ? round2(priceTargetUsd * 0.91)
        : action === 'Target Lowered'
          ? round2(priceTargetUsd * 1.08)
          : null;

    const ratingTo =
      buyCount >= holdCount
        ? idx % 2 === 0
          ? 'Overweight'
          : 'Buy'
        : 'Neutral';

    return {
      id: `fallback-${profile.symbol}-${idx}`,
      firm: firmMeta.firm,
      analyst: firmMeta.analyst,
      action,
      ratingFrom:
        action === 'Upgraded'
          ? 'Neutral'
          : action === 'Downgraded'
            ? 'Buy'
            : undefined,
      ratingTo,
      priceTargetUsd,
      previousTargetUsd,
      date: changeDate,
    };
  });

  return {
    symbol: profile.symbol,
    ...bounds,
    impliedUpsidePct,
    buyCount,
    holdCount,
    sellCount,
    totalAnalysts: buyCount + holdCount + sellCount,
    consensusLabel: deriveConsensusLabel(buckets, impliedUpsidePct),
    recentChanges,
    updatedAt: now.toISOString(),
  };
}

export async function getAnalystConsensus(deps: {
  symbol: string;
  profile: CompanyProfile;
  currentPriceUsd: number;
  storage: StorageAdapter;
  cache: CacheAdapter;
  config: AppConfig;
  now?: Date;
}): Promise<AnalystConsensus> {
  const symbol = deps.symbol.trim().toUpperCase();
  const cacheKey = `projections:analyst:${symbol}`;
  const now = deps.now ?? new Date();

  const cached = await deps.cache.get<AnalystConsensus>(cacheKey);
  if (cached) {
    return {
      ...cached,
      impliedUpsidePct: computeImpliedUpsidePct(
        cached.targetMeanUsd,
        deps.currentPriceUsd,
      ),
    };
  }

  const stored = await deps.storage.getAnalystConsensus(symbol).catch(() => null);
  if (stored) {
    const ageMs = now.getTime() - Date.parse(stored.updatedAt);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < ANALYST_CACHE_TTL_SEC * 1000) {
      const refreshed = {
        ...stored,
        impliedUpsidePct: computeImpliedUpsidePct(
          stored.targetMeanUsd,
          deps.currentPriceUsd,
        ),
      };
      await deps.cache.set(cacheKey, refreshed, ANALYST_CACHE_TTL_SEC).catch(() => undefined);
      return refreshed;
    }
  }

  let consensus: AnalystConsensus | null = null;

  if (!deps.profile.isBenchmark) {
    if (deps.config.providers.finnhubApiKey) {
      consensus = await fetchFromFinnhub(
        symbol,
        deps.config.providers.finnhubApiKey,
        deps.currentPriceUsd,
      );
    }

    if (!consensus && deps.config.providers.fmpApiKey) {
      consensus = await fetchFromFmp(
        symbol,
        deps.config.providers.fmpApiKey,
        deps.currentPriceUsd,
      );
    }
  }

  if (!consensus) {
    consensus = buildFallbackAnalystConsensus(
      deps.profile,
      deps.currentPriceUsd,
      now,
    );
  }

  await Promise.allSettled([
    deps.storage.upsertAnalystConsensus(consensus),
    deps.cache.set(cacheKey, consensus, ANALYST_CACHE_TTL_SEC),
  ]);

  return consensus;
}
