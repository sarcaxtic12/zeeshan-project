import type {
  AnomalyTriggerReason,
  CompareSeries,
  DataProvenance,
  DrawdownSegment,
} from '../types/market.js';
import type {
  PortfolioPosition,
  PortfolioPositionMetrics,
  PortfolioSummary,
} from '../types/user.js';

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Convert a USD amount to CAD using a spot USD/CAD FX rate.
 * Returns null if inputs are missing, non-finite, or fxRate is non-positive.
 */
export function tryConvertUsdToCad(
  usdAmount: number | null | undefined,
  fxRate: number | null | undefined,
): number | null {
  if (
    usdAmount === null ||
    usdAmount === undefined ||
    fxRate === null ||
    fxRate === undefined ||
    !Number.isFinite(usdAmount) ||
    !Number.isFinite(fxRate) ||
    fxRate <= 0
  ) {
    return null;
  }
  return round6(usdAmount * fxRate);
}

/**
 * Convert a CAD amount to USD using a spot USD/CAD FX rate.
 * Returns null if inputs are missing, non-finite, or fxRate is non-positive.
 */
export function tryConvertCadToUsd(
  cadAmount: number | null | undefined,
  fxRate: number | null | undefined,
): number | null {
  if (
    cadAmount === null ||
    cadAmount === undefined ||
    fxRate === null ||
    fxRate === undefined ||
    !Number.isFinite(cadAmount) ||
    !Number.isFinite(fxRate) ||
    fxRate <= 0
  ) {
    return null;
  }
  return round6(cadAmount / fxRate);
}

/**
 * Convert a USD amount to CAD using a spot USD/CAD FX rate.
 * Returns 0 if inputs are missing, non-finite, or fxRate is non-positive.
 */
export function convertUsdToCad(
  usdAmount: number,
  fxRate: number | null | undefined,
): number {
  return tryConvertUsdToCad(usdAmount, fxRate) ?? 0;
}

/**
 * Convert a CAD amount to USD using a spot USD/CAD FX rate.
 * Returns 0 if inputs are missing, non-finite, or fxRate is non-positive.
 */
export function convertCadToUsd(
  cadAmount: number,
  fxRate: number | null | undefined,
): number {
  return tryConvertCadToUsd(cadAmount, fxRate) ?? 0;
}

/**
 * Calculate percentage total return from startPrice to endPrice.
 * Returns 0 if startPrice is non-positive or inputs are non-finite.
 */
export function calcTotalReturn(startPrice: number, endPrice: number): number {
  if (
    !Number.isFinite(startPrice) ||
    !Number.isFinite(endPrice) ||
    startPrice <= 0
  ) {
    return 0;
  }
  return ((endPrice - startPrice) / startPrice) * 100;
}

/**
 * Calculate Compound Annual Growth Rate (CAGR) as a percentage.
 * Returns null if startPrice, endPrice, or years are non-positive or non-finite.
 */
export function calcCagr(
  startPrice: number,
  endPrice: number,
  years: number,
): number | null {
  if (
    !Number.isFinite(startPrice) ||
    !Number.isFinite(endPrice) ||
    !Number.isFinite(years) ||
    startPrice <= 0 ||
    endPrice <= 0 ||
    years <= 0
  ) {
    return null;
  }
  return (Math.pow(endPrice / startPrice, 1 / years) - 1) * 100;
}

/**
 * Compute the largest peak-to-trough percentage drawdown across ordered bars.
 * `maxDrawdownPct` is <= 0 (e.g. -25 means a 25% drop from peak to trough).
 */
export function calcMaxDrawdown(
  bars: ReadonlyArray<{ date: string; close: number }>,
): DrawdownSegment | null {
  if (!bars || bars.length === 0) {
    return null;
  }

  let firstValidIdx = -1;
  for (let i = 0; i < bars.length; i++) {
    const close = bars[i].close;
    if (Number.isFinite(close) && close > 0) {
      firstValidIdx = i;
      break;
    }
  }
  if (firstValidIdx === -1) {
    return null;
  }

  let runningPeakPrice = bars[firstValidIdx].close;
  let runningPeakDate = bars[firstValidIdx].date;
  let runningPeakIndex = firstValidIdx;

  let best: DrawdownSegment = {
    maxDrawdownPct: 0,
    peakDate: runningPeakDate,
    peakPrice: runningPeakPrice,
    troughDate: runningPeakDate,
    troughPrice: runningPeakPrice,
    peakIndex: runningPeakIndex,
    troughIndex: runningPeakIndex,
  };

  for (let i = firstValidIdx + 1; i < bars.length; i++) {
    const { date, close } = bars[i];
    if (!Number.isFinite(close) || close <= 0) {
      continue;
    }

    if (close > runningPeakPrice) {
      runningPeakPrice = close;
      runningPeakDate = date;
      runningPeakIndex = i;
    } else {
      const drawdownPct = ((close - runningPeakPrice) / runningPeakPrice) * 100;
      if (drawdownPct < best.maxDrawdownPct) {
        best = {
          maxDrawdownPct: drawdownPct,
          peakDate: runningPeakDate,
          peakPrice: runningPeakPrice,
          troughDate: date,
          troughPrice: close,
          peakIndex: runningPeakIndex,
          troughIndex: i,
        };
      }
    }
  }

  return best;
}

/**
 * Identify up to `maxCount` non-overlapping peak-to-trough drawdowns sorted by severity.
 */
export function calcTopDrawdowns(
  bars: ReadonlyArray<{ date: string; close: number }>,
  maxCount = 3,
): DrawdownSegment[] {
  if (!bars || bars.length < 2 || maxCount <= 0) {
    return [];
  }

  const results: DrawdownSegment[] = [];

  function collect(startIdx: number, endIdx: number): void {
    if (endIdx - startIdx < 1) {
      return;
    }
    const slice = bars.slice(startIdx, endIdx + 1);
    const segment = calcMaxDrawdown(slice);
    if (!segment || segment.maxDrawdownPct >= -0.01) {
      return;
    }

    const absPeak = startIdx + segment.peakIndex;
    const absTrough = startIdx + segment.troughIndex;
    results.push({
      ...segment,
      peakIndex: absPeak,
      troughIndex: absTrough,
    });

    if (absPeak > startIdx) {
      collect(startIdx, absPeak - 1);
    }
    if (absTrough < endIdx) {
      collect(absTrough + 1, endIdx);
    }
  }

  collect(0, bars.length - 1);
  results.sort((a, b) => a.maxDrawdownPct - b.maxDrawdownPct);
  return results.slice(0, maxCount);
}

/**
 * Calculate annualized percentage volatility from a series of closing prices
 * using log returns and sample standard deviation (N - 1).
 */
export function calcVolatility(
  closes: ReadonlyArray<number>,
  tradingDaysPerYear = 252,
): number {
  if (!closes || closes.length < 2 || tradingDaysPerYear <= 0) {
    return 0;
  }

  const logReturns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (
      Number.isFinite(prev) &&
      Number.isFinite(curr) &&
      prev > 0 &&
      curr > 0
    ) {
      logReturns.push(Math.log(curr / prev));
    }
  }

  if (logReturns.length < 2) {
    return 0;
  }

  let sum = 0;
  for (const r of logReturns) {
    sum += r;
  }
  const mean = sum / logReturns.length;

  let sqDiffSum = 0;
  for (const r of logReturns) {
    const diff = r - mean;
    sqDiffSum += diff * diff;
  }

  const variance = sqDiffSum / (logReturns.length - 1);
  return Math.sqrt(variance) * Math.sqrt(tradingDaysPerYear) * 100;
}

/**
 * Compute Simple Moving Average (SMA) over `period` bars.
 * Positions prior to `period - 1` (or with non-finite values in window) return null.
 */
export function calcSma(
  closes: ReadonlyArray<number>,
  period: number,
): Array<number | null> {
  if (!closes || closes.length === 0) {
    return [];
  }
  if (!Number.isInteger(period) || period <= 0) {
    return closes.map(() => null);
  }

  const result: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length < period) {
    return result;
  }

  let windowSum = 0;
  let invalidCount = 0;

  for (let i = 0; i < closes.length; i++) {
    const val = closes[i];
    if (Number.isFinite(val)) {
      windowSum += val;
    } else {
      invalidCount += 1;
    }

    if (i >= period) {
      const leaving = closes[i - period];
      if (Number.isFinite(leaving)) {
        windowSum -= leaving;
      } else {
        invalidCount -= 1;
      }
    }

    if (i >= period - 1 && invalidCount === 0) {
      result[i] = windowSum / period;
    }
  }

  return result;
}

/**
 * Normalize multiple price series to percentage return (0% at each series' first valid bar)
 * for multi-ticker & benchmark comparison charts.
 */
export function normalizeCompareSeries(
  seriesList: ReadonlyArray<{
    symbol: string;
    name?: string;
    isBenchmark?: boolean;
    bars: ReadonlyArray<{ date: string; timestamp?: number; close: number }>;
  }>,
): CompareSeries[] {
  return seriesList.map((entry) => {
    const validBars = entry.bars.filter(
      (b) => Number.isFinite(b.close) && b.close > 0,
    );

    if (validBars.length === 0) {
      return {
        symbol: entry.symbol,
        name: entry.name ?? entry.symbol,
        isBenchmark: entry.isBenchmark,
        points: [],
        totalReturnPct: 0,
      };
    }

    const baseClose = validBars[0].close;
    const points = validBars.map((bar) => {
      const parsedTs =
        typeof bar.timestamp === 'number' && Number.isFinite(bar.timestamp)
          ? bar.timestamp
          : Date.parse(bar.date);
      return {
        date: bar.date,
        timestamp: Number.isFinite(parsedTs) ? parsedTs : 0,
        pctReturn: ((bar.close - baseClose) / baseClose) * 100,
        closeUsd: bar.close,
      };
    });

    return {
      symbol: entry.symbol,
      name: entry.name ?? entry.symbol,
      isBenchmark: entry.isBenchmark,
      points,
      totalReturnPct: points[points.length - 1].pctReturn,
    };
  });
}

// ============================================================================
// Portfolio Dual-Currency (USD / CAD) P&L Calculations
// ============================================================================

export interface PortfolioPositionQuoteInput {
  priceUsd: number;
  priceCad?: number | null;
  previousCloseUsd?: number;
  changeUsd?: number;
  changeCad?: number | null;
  changePct?: number;
  provenance?: DataProvenance;
}

/**
 * Compute dual-currency (USD + CAD) cost basis, market value, unrealized gain/loss,
 * and day P&L for a single portfolio position. Never fabricates prices or FX conversions
 * when quote or FX rate is missing.
 */
export function computePortfolioPositionMetrics(
  position: PortfolioPosition,
  quote: PortfolioPositionQuoteInput | null | undefined,
  fxRate: number | null,
  totalPortfolioMarketValueUsd = 0,
): PortfolioPositionMetrics {
  const safeShares =
    Number.isFinite(position.shares) && position.shares > 0
      ? position.shares
      : 0;
  const safeAvgCost =
    Number.isFinite(position.avgCost) && position.avgCost > 0
      ? position.avgCost
      : 0;
  const safeFx =
    fxRate !== null && Number.isFinite(fxRate) && fxRate > 0 ? fxRate : null;

  let costBasisUsd = 0;
  let costBasisCad = 0;

  if (position.costCurrency === 'CAD') {
    costBasisCad = round6(safeShares * safeAvgCost);
    costBasisUsd = safeFx !== null ? convertCadToUsd(costBasisCad, safeFx) : 0;
  } else {
    costBasisUsd = round6(safeShares * safeAvgCost);
    costBasisCad = safeFx !== null ? convertUsdToCad(costBasisUsd, safeFx) : 0;
  }

  if (!quote || !Number.isFinite(quote.priceUsd) || quote.priceUsd <= 0) {
    return {
      position,
      currentPriceUsd: null,
      currentPriceCad: null,
      costBasisUsd,
      costBasisCad,
      marketValueUsd: null,
      marketValueCad: null,
      unrealizedGainUsd: null,
      unrealizedGainCad: null,
      unrealizedGainPct: null,
      dayChangeUsd: null,
      dayChangeCad: null,
      dayChangePct: null,
      weightPct: 0,
      provenance: quote?.provenance ?? 'unavailable',
    };
  }

  const currentPriceUsd = quote.priceUsd;
  const currentPriceCad =
    quote.priceCad !== undefined &&
    quote.priceCad !== null &&
    Number.isFinite(quote.priceCad) &&
    quote.priceCad > 0
      ? quote.priceCad
      : tryConvertUsdToCad(currentPriceUsd, safeFx);

  const marketValueUsd = round6(safeShares * currentPriceUsd);
  const marketValueCad =
    currentPriceCad !== null ? round6(safeShares * currentPriceCad) : null;

  const unrealizedGainUsd =
    position.costCurrency === 'USD' || safeFx !== null
      ? round6(marketValueUsd - costBasisUsd)
      : null;
  const unrealizedGainCad =
    marketValueCad !== null &&
    (position.costCurrency === 'CAD' || safeFx !== null)
      ? round6(marketValueCad - costBasisCad)
      : null;

  let unrealizedGainPct: number | null = 0;
  if (position.costCurrency === 'CAD' && costBasisCad > 0) {
    unrealizedGainPct =
      marketValueCad !== null
        ? round6(((marketValueCad - costBasisCad) / costBasisCad) * 100)
        : null;
  } else if (costBasisUsd > 0) {
    unrealizedGainPct = round6(
      ((marketValueUsd - costBasisUsd) / costBasisUsd) * 100,
    );
  }

  let unitChangeUsd = 0;
  if (quote.changeUsd !== undefined && Number.isFinite(quote.changeUsd)) {
    unitChangeUsd = quote.changeUsd;
  } else if (
    quote.previousCloseUsd !== undefined &&
    Number.isFinite(quote.previousCloseUsd) &&
    quote.previousCloseUsd > 0
  ) {
    unitChangeUsd = currentPriceUsd - quote.previousCloseUsd;
  }

  const unitChangeCad =
    quote.changeCad !== undefined &&
    quote.changeCad !== null &&
    Number.isFinite(quote.changeCad)
      ? quote.changeCad
      : tryConvertUsdToCad(unitChangeUsd, safeFx);

  const dayChangeUsd = round6(safeShares * unitChangeUsd);
  const dayChangeCad =
    unitChangeCad !== null ? round6(safeShares * unitChangeCad) : null;

  let dayChangePct = 0;
  if (quote.changePct !== undefined && Number.isFinite(quote.changePct)) {
    dayChangePct = quote.changePct;
  } else if (
    quote.previousCloseUsd !== undefined &&
    Number.isFinite(quote.previousCloseUsd) &&
    quote.previousCloseUsd > 0
  ) {
    dayChangePct =
      ((currentPriceUsd - quote.previousCloseUsd) / quote.previousCloseUsd) *
      100;
  }

  const weightPct =
    Number.isFinite(totalPortfolioMarketValueUsd) &&
    totalPortfolioMarketValueUsd > 0
      ? round6((marketValueUsd / totalPortfolioMarketValueUsd) * 100)
      : 0;

  return {
    position,
    currentPriceUsd,
    currentPriceCad,
    costBasisUsd,
    costBasisCad,
    marketValueUsd,
    marketValueCad,
    unrealizedGainUsd,
    unrealizedGainCad,
    unrealizedGainPct,
    dayChangeUsd,
    dayChangeCad,
    dayChangePct,
    weightPct,
    provenance: quote.provenance ?? 'live',
  };
}

/**
 * Aggregate an entire portfolio of positions with real-time quotes and FX rate
 * into dual-currency (USD + CAD) summary totals and portfolio weights.
 */
export function computePortfolioSummary(
  positions: ReadonlyArray<PortfolioPosition>,
  quotesBySymbol:
    | ReadonlyMap<string, PortfolioPositionQuoteInput>
    | Record<string, PortfolioPositionQuoteInput | undefined>,
  fxRate: number | null,
  asOf: string = new Date().toISOString(),
): PortfolioSummary {
  const safeFx =
    fxRate !== null && Number.isFinite(fxRate) && fxRate > 0 ? fxRate : null;

  const lookupQuote = (
    symbol: string,
  ): PortfolioPositionQuoteInput | undefined => {
    const upper = symbol.trim().toUpperCase();
    if (quotesBySymbol instanceof Map) {
      return (
        (quotesBySymbol as ReadonlyMap<string, PortfolioPositionQuoteInput>).get(
          upper,
        ) ??
        (quotesBySymbol as ReadonlyMap<string, PortfolioPositionQuoteInput>).get(
          symbol,
        )
      );
    }
    const record = quotesBySymbol as Record<
      string,
      PortfolioPositionQuoteInput | undefined
    >;
    return record[upper] ?? record[symbol];
  };

  const firstPass = positions.map((pos) =>
    computePortfolioPositionMetrics(pos, lookupQuote(pos.symbol), safeFx, 0),
  );

  let totalCostBasisUsd = 0;
  let totalCostBasisCad = 0;
  let pricedCostBasisUsd = 0;
  let pricedCostBasisCad = 0;
  let totalMarketValueUsd = 0;
  let totalMarketValueCad = 0;
  let totalDayChangeUsd = 0;
  let totalDayChangeCad = 0;
  let pricedPositionsCount = 0;
  let allLive = true;

  for (const item of firstPass) {
    totalCostBasisUsd += item.costBasisUsd;
    totalCostBasisCad += item.costBasisCad;

    if (item.marketValueUsd !== null) {
      pricedPositionsCount += 1;
      pricedCostBasisUsd += item.costBasisUsd;
      totalMarketValueUsd += item.marketValueUsd;
      totalDayChangeUsd += item.dayChangeUsd ?? 0;

      if (item.marketValueCad !== null) {
        pricedCostBasisCad += item.costBasisCad;
        totalMarketValueCad += item.marketValueCad;
        totalDayChangeCad += item.dayChangeCad ?? 0;
      }

      if (item.provenance !== 'live') {
        allLive = false;
      }
    } else {
      allLive = false;
    }
  }

  totalCostBasisUsd = round6(totalCostBasisUsd);
  totalCostBasisCad = round6(totalCostBasisCad);
  totalMarketValueUsd = round6(totalMarketValueUsd);
  totalMarketValueCad = round6(totalMarketValueCad);
  totalDayChangeUsd = round6(totalDayChangeUsd);
  totalDayChangeCad = round6(totalDayChangeCad);

  const enrichedPositions: PortfolioPositionMetrics[] = firstPass.map((item) => {
    if (item.marketValueUsd === null || totalMarketValueUsd <= 0) {
      return item;
    }
    return {
      ...item,
      weightPct: round6((item.marketValueUsd / totalMarketValueUsd) * 100),
    };
  });

  const totalUnrealizedGainUsd = round6(
    totalMarketValueUsd - pricedCostBasisUsd,
  );
  const totalUnrealizedGainCad = round6(
    totalMarketValueCad - pricedCostBasisCad,
  );
  const totalUnrealizedGainPct =
    pricedCostBasisUsd > 0
      ? round6((totalUnrealizedGainUsd / pricedCostBasisUsd) * 100)
      : 0;

  const previousTotalMarketValueUsd = totalMarketValueUsd - totalDayChangeUsd;
  const totalDayChangePct =
    previousTotalMarketValueUsd > 0
      ? round6((totalDayChangeUsd / previousTotalMarketValueUsd) * 100)
      : 0;

  let provenance: DataProvenance = 'live';
  if (positions.length > 0 && pricedPositionsCount === 0) {
    provenance = 'unavailable';
  } else if (!allLive && positions.length > 0) {
    provenance = 'cached';
  }

  return {
    positions: enrichedPositions,
    totalCostBasisUsd,
    totalCostBasisCad,
    totalMarketValueUsd,
    totalMarketValueCad,
    totalUnrealizedGainUsd,
    totalUnrealizedGainCad,
    totalUnrealizedGainPct,
    totalDayChangeUsd,
    totalDayChangeCad,
    totalDayChangePct,
    fxRate: safeFx,
    pricedPositionsCount,
    totalPositionsCount: positions.length,
    provenance,
    asOf,
    updatedAt: asOf,
  };
}

// ============================================================================
// Intraday Price, Relative Volume & Z-Score Anomaly Detection Math
// ============================================================================

/**
 * Compute signed percentage move from startPrice to currentPrice.
 * Returns 0 if inputs are non-finite or startPrice <= 0.
 */
export function calcPctMove(startPrice: number, currentPrice: number): number {
  if (
    !Number.isFinite(startPrice) ||
    !Number.isFinite(currentPrice) ||
    startPrice <= 0
  ) {
    return 0;
  }
  return round6(((currentPrice - startPrice) / startPrice) * 100);
}

/**
 * Compute relative volume ratio (`currentVolume / averageVolume`).
 * Returns 0 if inputs are non-finite or averageVolume <= 0.
 */
export function calcRelativeVolume(
  currentVolume: number,
  averageVolume: number,
): number {
  if (
    !Number.isFinite(currentVolume) ||
    !Number.isFinite(averageVolume) ||
    currentVolume < 0 ||
    averageVolume <= 0
  ) {
    return 0;
  }
  return round6(currentVolume / averageVolume);
}

/**
 * Compute the sample Z-score of `currentValue` against a baseline window of observations.
 * If `currentValue` is omitted, the last element of `series` is evaluated against the preceding elements.
 * Returns null if fewer than 2 valid baseline observations exist or sample standard deviation is 0.
 */
export function calcRollingZScore(
  series: ReadonlyArray<number>,
  currentValue?: number,
): number | null {
  if (!series || series.length === 0) {
    return null;
  }

  const target =
    currentValue !== undefined ? currentValue : series[series.length - 1];
  if (!Number.isFinite(target)) {
    return null;
  }

  const rawBaseline =
    currentValue !== undefined ? series : series.slice(0, series.length - 1);
  const baseline = rawBaseline.filter((v) => Number.isFinite(v));

  if (baseline.length < 2) {
    return null;
  }

  let sum = 0;
  for (const val of baseline) {
    sum += val;
  }
  const mean = sum / baseline.length;

  let sqDiffSum = 0;
  for (const val of baseline) {
    const diff = val - mean;
    sqDiffSum += diff * diff;
  }

  const variance = sqDiffSum / (baseline.length - 1);
  const stdDev = Math.sqrt(variance);
  if (!Number.isFinite(stdDev) || stdDev <= 1e-12) {
    return null;
  }

  return round6((target - mean) / stdDev);
}

export interface PriceAnomalyEvalInput {
  priceStartUsd: number;
  priceCurrentUsd: number;
  currentVolume?: number;
  averageVolume?: number;
  recentPctMoves?: ReadonlyArray<number>;
  pctThreshold?: number;
  relVolThreshold?: number;
}

export interface PriceAnomalyEvalResult {
  isAnomaly: boolean;
  pctMove: number;
  relativeVolume: number;
  zScore: number | null;
  direction: 'up' | 'down';
  triggeredBy: AnomalyTriggerReason | null;
}

/**
 * Evaluate whether a rolling price/volume window breaches the owner's configured
 * anomaly thresholds (default: >= ±2.5% move or >= 3.0x relative volume accompanied by a move).
 */
export function evaluatePriceAnomaly(
  input: PriceAnomalyEvalInput,
): PriceAnomalyEvalResult {
  const pctThreshold =
    input.pctThreshold !== undefined &&
    Number.isFinite(input.pctThreshold) &&
    input.pctThreshold > 0
      ? input.pctThreshold
      : 2.5;
  const relVolThreshold =
    input.relVolThreshold !== undefined &&
    Number.isFinite(input.relVolThreshold) &&
    input.relVolThreshold > 0
      ? input.relVolThreshold
      : 3.0;

  const pctMove = calcPctMove(input.priceStartUsd, input.priceCurrentUsd);
  const relativeVolume =
    input.currentVolume !== undefined && input.averageVolume !== undefined
      ? calcRelativeVolume(input.currentVolume, input.averageVolume)
      : 0;
  const zScore =
    input.recentPctMoves && input.recentPctMoves.length >= 2
      ? calcRollingZScore(input.recentPctMoves, pctMove)
      : null;

  const pctBreached = Math.abs(pctMove) >= pctThreshold;
  const volBreached = relativeVolume >= relVolThreshold;

  let triggeredBy: AnomalyTriggerReason | null = null;
  if (pctBreached && volBreached) {
    triggeredBy = 'both';
  } else if (pctBreached) {
    triggeredBy = 'pct_move';
  } else if (volBreached) {
    triggeredBy = 'relative_volume';
  }

  return {
    isAnomaly: triggeredBy !== null,
    pctMove,
    relativeVolume,
    zScore,
    direction: pctMove < 0 ? 'down' : 'up',
    triggeredBy,
  };
}
