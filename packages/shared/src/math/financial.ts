import type { CompareSeries, DrawdownSegment } from '../types/market.js';

/**
 * Convert a USD amount to CAD using a spot USD/CAD FX rate.
 * Returns 0 if inputs are non-finite or fxRate is non-positive.
 */
export function convertUsdToCad(usdAmount: number, fxRate: number): number {
  if (
    !Number.isFinite(usdAmount) ||
    !Number.isFinite(fxRate) ||
    fxRate <= 0
  ) {
    return 0;
  }
  return Math.round(usdAmount * fxRate * 1e6) / 1e6;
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
