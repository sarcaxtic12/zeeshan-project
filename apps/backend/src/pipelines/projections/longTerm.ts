import {
  convertUsdToCad,
  type AnalystConsensus,
  type LongTermBandPoint,
  type OhlcvBar,
} from '@meridian/shared';

export interface LongTermInput {
  symbol: string;
  currentPriceUsd: number;
  fxRate: number;
  bars: readonly OhlcvBar[];
  analystConsensus?: AnalystConsensus | null;
  now?: Date;
}

const LONG_RUN_EQUITY_LOG_DRIFT = 0.075;
const TRADING_DAYS_PER_YEAR = 252;
const STEPS_PER_YEAR = 52;
const ANTITHETIC_HALF_PATHS = 500;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Deterministic 32-bit FNV-1a hash of the ticker symbol for reproducible Monte Carlo seeds.
 */
function hashSymbolSeed(symbol: string): number {
  let hash = 2166136261;
  for (let i = 0; i < symbol.length; i++) {
    hash ^= symbol.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) || 1;
}

/**
 * Mulberry32 deterministic PRNG yielding uniform values in [0, 1).
 */
function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(rng(), 1e-12);
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function quantile(sortedValues: Float64Array, q: number): number {
  if (sortedValues.length === 0) {
    return 0;
  }
  const pos = clamp(q, 0, 1) * (sortedValues.length - 1);
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) {
    return sortedValues[lower];
  }
  const weight = pos - lower;
  return sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight;
}

function addMonthsIsoDate(anchor: Date, monthsAhead: number): string {
  const d = new Date(
    Date.UTC(
      anchor.getUTCFullYear(),
      anchor.getUTCMonth() + monthsAhead,
      anchor.getUTCDate(),
    ),
  );
  return d.toISOString().slice(0, 10);
}

function calibrateGbmParameters(
  bars: readonly OhlcvBar[],
  currentPriceUsd: number,
  analystConsensus?: AnalystConsensus | null,
): { annualLogDrift: number; annualVolatility: number } {
  const ordered = [...bars]
    .filter((b) => Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-1260); // Up to ~5Y daily trading bars

  const logReturns: number[] = [];
  for (let i = 1; i < ordered.length; i++) {
    logReturns.push(Math.log(ordered[i].close / ordered[i - 1].close));
  }

  let rawHistLogDrift = LONG_RUN_EQUITY_LOG_DRIFT;
  let annualVol5Y = 0.26;
  let annualVol1Y = 0.26;

  if (logReturns.length >= 10) {
    const meanDaily =
      logReturns.reduce((sum, r) => sum + r, 0) / logReturns.length;
    rawHistLogDrift = meanDaily * TRADING_DAYS_PER_YEAR;

    const var5Y =
      logReturns.reduce((sum, r) => sum + (r - meanDaily) ** 2, 0) /
      (logReturns.length - 1);
    annualVol5Y = Math.sqrt(var5Y * TRADING_DAYS_PER_YEAR);

    const recent1Y = logReturns.slice(-252);
    if (recent1Y.length >= 10) {
      const mean1Y =
        recent1Y.reduce((sum, r) => sum + r, 0) / recent1Y.length;
      const var1Y =
        recent1Y.reduce((sum, r) => sum + (r - mean1Y) ** 2, 0) /
        (recent1Y.length - 1);
      annualVol1Y = Math.sqrt(var1Y * TRADING_DAYS_PER_YEAR);
    } else {
      annualVol1Y = annualVol5Y;
    }
  }

  const annualVolatility = clamp(
    0.65 * annualVol5Y + 0.35 * annualVol1Y,
    0.12,
    0.85,
  );

  // Apply Bayesian mean-reversion shrinkage toward long-run equity drift
  const boundedHistLogDrift = clamp(rawHistLogDrift, -0.22, 0.28);
  const shrunkHistLogDrift =
    0.55 * boundedHistLogDrift + 0.45 * LONG_RUN_EQUITY_LOG_DRIFT;

  let annualLogDrift = shrunkHistLogDrift;
  const analystTarget = analystConsensus?.targetMeanUsd;
  if (
    analystTarget &&
    Number.isFinite(analystTarget) &&
    analystTarget > 0 &&
    currentPriceUsd > 0
  ) {
    const analystLogReturn = clamp(
      Math.log(analystTarget / currentPriceUsd),
      -0.35,
      0.45,
    );
    // Align historical GBM drift cleanly with Wall Street 12M consensus
    annualLogDrift = 0.62 * shrunkHistLogDrift + 0.38 * analystLogReturn;
  }

  return { annualLogDrift, annualVolatility };
}

/**
 * Generates deterministic seeded Monte Carlo GBM percentile cones (P10/P50/P90)
 * at monthly horizons from 0M through 12M (explicitly covering 3M, 6M, and 12M),
 * guaranteeing `p10 <= p50 <= p90` in both USD and CAD.
 */
export function buildLongTermBands(
  input: LongTermInput,
): LongTermBandPoint[] {
  const now = input.now ?? new Date();
  const fxRate =
    Number.isFinite(input.fxRate) && input.fxRate > 0 ? input.fxRate : 1.385;
  const startPrice =
    Number.isFinite(input.currentPriceUsd) && input.currentPriceUsd > 0
      ? input.currentPriceUsd
      : 100;

  const { annualLogDrift, annualVolatility } = calibrateGbmParameters(
    input.bars,
    startPrice,
    input.analystConsensus,
  );

  const analystTarget12M =
    input.analystConsensus?.targetMeanUsd &&
    Number.isFinite(input.analystConsensus.targetMeanUsd) &&
    input.analystConsensus.targetMeanUsd > 0
      ? input.analystConsensus.targetMeanUsd
      : undefined;

  const totalPaths = ANTITHETIC_HALF_PATHS * 2;
  const paths = new Float64Array(totalPaths).fill(startPrice);
  const rng = createMulberry32(hashSymbolSeed(input.symbol.trim().toUpperCase()));

  const dt = 1 / STEPS_PER_YEAR;
  const driftStep = annualLogDrift * dt;
  const volStep = annualVolatility * Math.sqrt(dt);

  // Map each integer month 1..12 to its nearest weekly simulation step (3M->13, 6M->26, 9M->39, 12M->52)
  const stepToMonth = new Map<number, number>();
  for (let m = 1; m <= 12; m++) {
    stepToMonth.set(Math.round((m / 12) * STEPS_PER_YEAR), m);
  }

  const startRoundedUsd = round2(startPrice);
  const startRoundedCad = round2(convertUsdToCad(startRoundedUsd, fxRate));
  const results: LongTermBandPoint[] = [
    {
      date: addMonthsIsoDate(now, 0),
      monthsAhead: 0,
      p10Usd: startRoundedUsd,
      p50Usd: startRoundedUsd,
      p90Usd: startRoundedUsd,
      p10Cad: startRoundedCad,
      p50Cad: startRoundedCad,
      p90Cad: startRoundedCad,
      ...(analystTarget12M !== undefined
        ? { analystTargetAvgUsd: startRoundedUsd }
        : {}),
    },
  ];

  for (let step = 1; step <= STEPS_PER_YEAR; step++) {
    for (let i = 0; i < ANTITHETIC_HALF_PATHS; i++) {
      const z = sampleStandardNormal(rng);
      const diffusion = volStep * z;
      paths[2 * i] *= Math.exp(driftStep + diffusion);
      paths[2 * i + 1] *= Math.exp(driftStep - diffusion);
    }

    const monthsAhead = stepToMonth.get(step);
    if (monthsAhead !== undefined) {
      const sorted = new Float64Array(paths).sort();
      const rawP10 = Math.max(0.01, quantile(sorted, 0.1));
      const rawP50 = Math.max(rawP10, quantile(sorted, 0.5));
      const rawP90 = Math.max(rawP50, quantile(sorted, 0.9));

      const p10Usd = round2(rawP10);
      const p50Usd = round2(Math.max(p10Usd, rawP50));
      const p90Usd = round2(Math.max(p50Usd, rawP90));

      const p10Cad = round2(convertUsdToCad(p10Usd, fxRate));
      const p50Cad = round2(
        Math.max(p10Cad, convertUsdToCad(p50Usd, fxRate)),
      );
      const p90Cad = round2(
        Math.max(p50Cad, convertUsdToCad(p90Usd, fxRate)),
      );

      const analystTargetAvgUsd =
        analystTarget12M !== undefined
          ? round2(
              startPrice + (analystTarget12M - startPrice) * (monthsAhead / 12),
            )
          : undefined;

      results.push({
        date: addMonthsIsoDate(now, monthsAhead),
        monthsAhead,
        p10Usd,
        p50Usd,
        p90Usd,
        p10Cad,
        p50Cad,
        p90Cad,
        ...(analystTargetAvgUsd !== undefined ? { analystTargetAvgUsd } : {}),
      });
    }
  }

  return results;
}
