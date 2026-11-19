import { describe, expect, it } from 'vitest';
import {
  ALL_SYMBOLS,
  BENCHMARK_TICKER,
  FUNDS,
  TICKERS,
  calcCagr,
  calcMaxDrawdown,
  calcSma,
  calcTopDrawdowns,
  calcTotalReturn,
  calcVolatility,
  convertUsdToCad,
  easternWallClockToDate,
  getFundProfileById,
  getMarketStatus,
  getTickerProfile,
  getUsMarketHolidayName,
  isTradingDay,
  normalizeCompareSeries,
} from '../index.js';

describe('Universe & Fund Registry', () => {
  it('contains exactly 100 U.S. equity tickers plus ^GSPC benchmark', () => {
    expect(TICKERS).toHaveLength(100);
    expect(BENCHMARK_TICKER.symbol).toBe('^GSPC');
    expect(BENCHMARK_TICKER.isBenchmark).toBe(true);
    expect(ALL_SYMBOLS).toHaveLength(101);

    const uniqueSymbols = new Set(ALL_SYMBOLS.map((t) => t.symbol));
    expect(uniqueSymbols.size).toBe(101);

    for (const ticker of TICKERS) {
      expect(ticker.cik).toMatch(/^\d{10}$/);
      expect(ticker.aliases.length).toBeGreaterThan(0);
      expect(ticker.baselinePrice).toBeGreaterThan(0);
      expect(ticker.marketCapBillions).toBeGreaterThan(0);
    }

    expect(getTickerProfile('nvda')?.name).toBe('NVIDIA Corporation');
    expect(getTickerProfile('^GSPC')?.isBenchmark).toBe(true);
  });

  it('contains 12 marquee 13F institutional funds', () => {
    expect(FUNDS).toHaveLength(12);
    for (const fund of FUNDS) {
      expect(fund.cik).toMatch(/^\d{10}$/);
      expect(fund.aumBillions).toBeGreaterThan(0);
    }
    expect(getFundProfileById('berkshire-hathaway')?.cik).toBe('0001067983');
  });
});

describe('Financial Math Helpers', () => {
  it('converts USD to CAD accurately and handles edge cases', () => {
    expect(convertUsdToCad(100, 1.3842)).toBeCloseTo(138.42, 6);
    expect(convertUsdToCad(-5.5, 1.4)).toBeCloseTo(-7.7, 6);
    expect(convertUsdToCad(0, 1.38)).toBe(0);
    expect(convertUsdToCad(100, 0)).toBe(0);
    expect(convertUsdToCad(100, -1.2)).toBe(0);
    expect(convertUsdToCad(Number.NaN, 1.38)).toBe(0);
  });

  it('calculates total return percentages and guards invalid starts', () => {
    expect(calcTotalReturn(100, 125)).toBeCloseTo(25, 6);
    expect(calcTotalReturn(200, 150)).toBeCloseTo(-25, 6);
    expect(calcTotalReturn(100, 100)).toBe(0);
    expect(calcTotalReturn(0, 100)).toBe(0);
    expect(calcTotalReturn(-10, 50)).toBe(0);
  });

  it('calculates CAGR and returns null for invalid inputs', () => {
    expect(calcCagr(100, 121, 2)).toBeCloseTo(10, 6);
    expect(calcCagr(100, 200, 5)).toBeCloseTo(14.869835, 5);
    expect(calcCagr(0, 100, 5)).toBeNull();
    expect(calcCagr(100, 0, 5)).toBeNull();
    expect(calcCagr(100, 150, 0)).toBeNull();
    expect(calcCagr(100, 150, -1)).toBeNull();
  });

  it('calculates max drawdown and top drawdowns accurately', () => {
    expect(calcMaxDrawdown([])).toBeNull();

    const single = calcMaxDrawdown([{ date: '2026-01-02', close: 100 }]);
    expect(single).toEqual({
      maxDrawdownPct: 0,
      peakDate: '2026-01-02',
      peakPrice: 100,
      troughDate: '2026-01-02',
      troughPrice: 100,
      peakIndex: 0,
      troughIndex: 0,
    });

    const rising = calcMaxDrawdown([
      { date: '2026-01-02', close: 100 },
      { date: '2026-01-03', close: 105 },
      { date: '2026-01-04', close: 112 },
    ]);
    expect(rising?.maxDrawdownPct).toBe(0);

    const bars = [
      { date: '2026-01-01', close: 100 },
      { date: '2026-01-02', close: 120 }, // Peak 1
      { date: '2026-01-03', close: 90 }, // -25% drawdown
      { date: '2026-01-04', close: 130 }, // Peak 2
      { date: '2026-01-05', close: 117 }, // -10% drawdown
      { date: '2026-01-06', close: 140 },
    ];
    const maxDd = calcMaxDrawdown(bars);
    expect(maxDd).toEqual({
      maxDrawdownPct: -25,
      peakDate: '2026-01-02',
      peakPrice: 120,
      troughDate: '2026-01-03',
      troughPrice: 90,
      peakIndex: 1,
      troughIndex: 2,
    });

    const top2 = calcTopDrawdowns(bars, 2);
    expect(top2).toHaveLength(2);
    expect(top2[0].maxDrawdownPct).toBeCloseTo(-25, 6);
    expect(top2[1].maxDrawdownPct).toBeCloseTo(-10, 6);
  });

  it('calculates annualized volatility correctly', () => {
    expect(calcVolatility([])).toBe(0);
    expect(calcVolatility([100])).toBe(0);
    expect(calcVolatility([100, 105])).toBe(0);
    expect(calcVolatility([100, 100, 100, 100])).toBe(0);

    const prices = [100, 102, 99, 103, 101, 105];
    const vol = calcVolatility(prices, 252);
    expect(vol).toBeGreaterThan(20);
    expect(vol).toBeLessThan(80);
  });

  it('calculates Simple Moving Average (SMA) with sliding window', () => {
    expect(calcSma([], 5)).toEqual([]);
    expect(calcSma([10, 20], 3)).toEqual([null, null]);
    expect(calcSma([10, 20, 30, 40, 50], 3)).toEqual([
      null,
      null,
      20,
      30,
      40,
    ]);
    expect(calcSma([10, 20, 30], 0)).toEqual([null, null, null]);
  });

  it('normalizes comparison series to 0% at range start', () => {
    const normalized = normalizeCompareSeries([
      {
        symbol: 'NVDA',
        name: 'NVIDIA Corporation',
        bars: [
          { date: '2026-01-02', close: 100 },
          { date: '2026-01-03', close: 115 },
        ],
      },
      {
        symbol: '^GSPC',
        name: 'S&P 500 Index',
        isBenchmark: true,
        bars: [
          { date: '2026-01-02', close: 5000 },
          { date: '2026-01-03', close: 5050 },
        ],
      },
    ]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0].points[0].pctReturn).toBe(0);
    expect(normalized[0].points[1].pctReturn).toBeCloseTo(15, 6);
    expect(normalized[0].totalReturnPct).toBeCloseTo(15, 6);
    expect(normalized[1].isBenchmark).toBe(true);
    expect(normalized[1].totalReturnPct).toBeCloseTo(1, 6);
  });
});

describe('NYSE/NASDAQ Market Hours & Holidays', () => {
  it('identifies pre-market, open, after-hours, and closed sessions in EST', () => {
    // Thursday Nov 19, 2026 (EST, UTC-5)
    const pre = easternWallClockToDate(2026, 11, 19, 7, 15, 0);
    const preStatus = getMarketStatus(pre);
    expect(preStatus.session).toBe('pre');
    expect(preStatus.isTradingDay).toBe(true);
    expect(preStatus.countdownSec).toBe(2 * 3600 + 15 * 60);

    const open = easternWallClockToDate(2026, 11, 19, 10, 0, 0);
    const openStatus = getMarketStatus(open);
    expect(openStatus.session).toBe('open');
    expect(openStatus.isTradingDay).toBe(true);
    expect(openStatus.countdownSec).toBe(6 * 3600);

    const after = easternWallClockToDate(2026, 11, 19, 17, 30, 0);
    const afterStatus = getMarketStatus(after);
    expect(afterStatus.session).toBe('after');
    expect(afterStatus.isTradingDay).toBe(true);
    expect(afterStatus.countdownSec).toBe(2 * 3600 + 30 * 60);

    const earlyClosed = easternWallClockToDate(2026, 11, 19, 2, 0, 0);
    const earlyStatus = getMarketStatus(earlyClosed);
    expect(earlyStatus.session).toBe('closed');
    expect(earlyStatus.isTradingDay).toBe(true);
    expect(earlyStatus.countdownSec).toBe(2 * 3600);
  });

  it('handles EDT summer daylight saving time transitions accurately', () => {
    // Wednesday July 15, 2026 at 09:30:00 EDT == 13:30:00 UTC
    const openBoundary = new Date('2026-07-15T13:30:00.000Z');
    const status = getMarketStatus(openBoundary);
    expect(status.session).toBe('open');
    expect(status.isTradingDay).toBe(true);
    expect(status.countdownSec).toBe(6.5 * 3600);
  });

  it('handles weekends and official US market holidays', () => {
    // Saturday Nov 21, 2026
    const saturday = easternWallClockToDate(2026, 11, 21, 12, 0, 0);
    const satStatus = getMarketStatus(saturday);
    expect(satStatus.session).toBe('closed');
    expect(satStatus.isTradingDay).toBe(false);
    expect(satStatus.nextTransitionIso).toBe(
      easternWallClockToDate(2026, 11, 23, 4, 0, 0).toISOString(),
    );

    // Holidays in 2026
    expect(getUsMarketHolidayName(2026, 1, 1)).toBe("New Year's Day");
    expect(getUsMarketHolidayName(2026, 1, 19)).toBe(
      'Martin Luther King Jr. Day',
    );
    expect(getUsMarketHolidayName(2026, 2, 16)).toBe("Presidents' Day");
    expect(getUsMarketHolidayName(2026, 4, 3)).toBe('Good Friday');
    expect(getUsMarketHolidayName(2026, 5, 25)).toBe('Memorial Day');
    expect(getUsMarketHolidayName(2026, 6, 19)).toBe(
      'Juneteenth National Independence Day',
    );
    // July 4, 2026 is Saturday -> observed Friday July 3
    expect(getUsMarketHolidayName(2026, 7, 3)).toBe('Independence Day');
    expect(getUsMarketHolidayName(2026, 9, 7)).toBe('Labor Day');
    expect(getUsMarketHolidayName(2026, 11, 26)).toBe('Thanksgiving Day');
    expect(getUsMarketHolidayName(2026, 12, 25)).toBe('Christmas Day');

    expect(isTradingDay(2026, 11, 26)).toBe(false);
    const thanksgiving = easternWallClockToDate(2026, 11, 26, 11, 0, 0);
    const thxStatus = getMarketStatus(thanksgiving);
    expect(thxStatus.session).toBe('closed');
    expect(thxStatus.holidayName).toBe('Thanksgiving Day');
    expect(thxStatus.nextTransitionIso).toBe(
      easternWallClockToDate(2026, 11, 27, 4, 0, 0).toISOString(),
    );

    // Dec 24, 2026 21:00 ET -> skips Fri Dec 25 (Christmas), Sat Dec 26, Sun Dec 27 -> Mon Dec 28 04:00 ET
    const xmasEveNight = easternWallClockToDate(2026, 12, 24, 21, 0, 0);
    const xmasEveStatus = getMarketStatus(xmasEveNight);
    expect(xmasEveStatus.session).toBe('closed');
    expect(xmasEveStatus.nextTransitionIso).toBe(
      easternWallClockToDate(2026, 12, 28, 4, 0, 0).toISOString(),
    );
  });
});
