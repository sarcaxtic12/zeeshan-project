import {
  normalizeTickerSymbol,
  type AnalystConsensusSummary,
} from '@meridian/shared';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DAILY_REQUEST_CAP = 180; // Safely under FMP 250/day free tier
const REQUEST_TIMEOUT_MS = 8000;
const MAX_CONSENSUS_CACHE_ENTRIES = 200;

interface CacheEntry {
  data: AnalystConsensusSummary;
  expiresAt: number;
}

const consensusCache = new Map<string, CacheEntry>();

function setConsensusCache(symbol: string, entry: CacheEntry): void {
  if (consensusCache.has(symbol)) {
    consensusCache.delete(symbol);
  } else if (consensusCache.size >= MAX_CONSENSUS_CACHE_ENTRIES) {
    const oldestKey = consensusCache.keys().next().value;
    if (oldestKey !== undefined) {
      consensusCache.delete(oldestKey);
    }
  }
  consensusCache.set(symbol, entry);
}

let dailyBudgetState = {
  utcDate: new Date().toISOString().slice(0, 10),
  count: 0,
};

function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function tryConsumeDailyBudget(requests: number): boolean {
  const today = getUtcDateKey();
  if (dailyBudgetState.utcDate !== today) {
    dailyBudgetState = { utcDate: today, count: 0 };
  }
  if (dailyBudgetState.count + requests > DAILY_REQUEST_CAP) {
    return false;
  }
  dailyBudgetState.count += requests;
  return true;
}

function buildUnavailable(symbol: string): AnalystConsensusSummary {
  return {
    symbol,
    strongBuy: 0,
    buy: 0,
    hold: 0,
    sell: 0,
    strongSell: 0,
    totalAnalysts: 0,
    ratingLabel: null,
    targetPriceUsd: null,
    targetHighUsd: null,
    targetLowUsd: null,
    source: 'FMP',
    provenance: 'unavailable',
    asOf: new Date().toISOString(),
  };
}

function toNonNegativeInt(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function toNullablePositiveNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function extractFirstRecord(payload: unknown): Record<string, unknown> | null {
  if (Array.isArray(payload)) {
    const first = payload[0];
    return first && typeof first === 'object'
      ? (first as Record<string, unknown>)
      : null;
  }
  if (payload && typeof payload === 'object') {
    return payload as Record<string, unknown>;
  }
  return null;
}

async function fetchFmpJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`FMP HTTP ${response.status}`);
  }
  return response.json();
}

export async function fetchFmpAnalystConsensus(
  symbol: string,
  apiKey?: string,
): Promise<AnalystConsensusSummary> {
  const canonical = normalizeTickerSymbol(symbol);
  const trimmedKey = apiKey?.trim();

  if (!trimmedKey) {
    return buildUnavailable(canonical);
  }

  const now = Date.now();
  const cached = consensusCache.get(canonical);
  if (cached && now < cached.expiresAt) {
    setConsensusCache(canonical, cached);
    return {
      ...cached.data,
      provenance: 'cached',
    };
  }

  if (!tryConsumeDailyBudget(2)) {
    console.warn(
      `[fmpAnalyst] Daily request cap (${DAILY_REQUEST_CAP}) reached; skipping live fetch for ${canonical}`,
    );
    if (cached) {
      return { ...cached.data, provenance: 'cached' };
    }
    return buildUnavailable(canonical);
  }

  const encodedSymbol = encodeURIComponent(canonical);
  const encodedKey = encodeURIComponent(trimmedKey);

  const gradesUrl = `https://financialmodelingprep.com/stable/grades-consensus?symbol=${encodedSymbol}&apikey=${encodedKey}`;
  const targetUrl = `https://financialmodelingprep.com/stable/price-target-consensus?symbol=${encodedSymbol}&apikey=${encodedKey}`;

  const [gradesRes, targetRes] = await Promise.allSettled([
    fetchFmpJson(gradesUrl),
    fetchFmpJson(targetUrl),
  ]);

  if (gradesRes.status === 'rejected') {
    console.warn(
      `[fmpAnalyst] grades-consensus failed for ${canonical}:`,
      gradesRes.reason instanceof Error
        ? gradesRes.reason.message
        : gradesRes.reason,
    );
  }
  if (targetRes.status === 'rejected') {
    console.warn(
      `[fmpAnalyst] price-target-consensus failed for ${canonical}:`,
      targetRes.reason instanceof Error
        ? targetRes.reason.message
        : targetRes.reason,
    );
  }

  const gradesRec =
    gradesRes.status === 'fulfilled'
      ? extractFirstRecord(gradesRes.value)
      : null;
  const targetRec =
    targetRes.status === 'fulfilled'
      ? extractFirstRecord(targetRes.value)
      : null;

  const strongBuy = toNonNegativeInt(gradesRec?.strongBuy);
  const buy = toNonNegativeInt(gradesRec?.buy);
  const hold = toNonNegativeInt(gradesRec?.hold);
  const sell = toNonNegativeInt(gradesRec?.sell);
  const strongSell = toNonNegativeInt(gradesRec?.strongSell);
  const totalAnalysts = strongBuy + buy + hold + sell + strongSell;

  const rawConsensus =
    typeof gradesRec?.consensus === 'string' && gradesRec.consensus.trim()
      ? gradesRec.consensus.trim()
      : null;

  const targetPriceUsd =
    toNullablePositiveNumber(targetRec?.targetConsensus) ??
    toNullablePositiveNumber(targetRec?.targetMedian);
  const targetHighUsd = toNullablePositiveNumber(targetRec?.targetHigh);
  const targetLowUsd = toNullablePositiveNumber(targetRec?.targetLow);

  const hasData =
    totalAnalysts > 0 || rawConsensus !== null || targetPriceUsd !== null;

  if (!hasData) {
    if (cached) {
      return { ...cached.data, provenance: 'cached' };
    }
    return buildUnavailable(canonical);
  }

  const summary: AnalystConsensusSummary = {
    symbol: canonical,
    strongBuy,
    buy,
    hold,
    sell,
    strongSell,
    totalAnalysts,
    ratingLabel: rawConsensus,
    targetPriceUsd,
    targetHighUsd,
    targetLowUsd,
    source: 'FMP',
    provenance: 'live',
    asOf: new Date().toISOString(),
  };

  setConsensusCache(canonical, {
    data: summary,
    expiresAt: now + CACHE_TTL_MS,
  });

  return summary;
}
