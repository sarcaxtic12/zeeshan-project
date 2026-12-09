import { describe, expect, it } from 'vitest';
import {
  ALL_SYMBOLS,
  BENCHMARK_TICKER,
  DEFAULT_APP_SETTINGS,
  ENTITY_GRAPH,
  FUNDS,
  MACRO_CALENDAR_EVENTS,
  MACRO_SYMBOLS,
  TICKERS,
  TOP_12_BELLWETHERS,
  TOP_12_PROFILES,
  calcCagr,
  calcMaxDrawdown,
  calcPctMove,
  calcRelativeVolume,
  calcRollingZScore,
  calcSma,
  calcTopDrawdowns,
  calcTotalReturn,
  calcVolatility,
  computePortfolioPositionMetrics,
  computePortfolioSummary,
  convertCadToUsd,
  convertUsdToCad,
  easternWallClockToDate,
  evaluatePriceAnomaly,
  getEntitiesForTicker,
  getFundProfileById,
  getMacroSymbol,
  getMarketStatus,
  getTickerProfile,
  getUsMarketHolidayName,
  isTop12Symbol,
  isTradingDay,
  normalizeCompareSeries,
  normalizeTickerSymbol,
  tryConvertCadToUsd,
  tryConvertUsdToCad,
} from '../index.js';
import type { EarningsCalendarItem } from '../types/calendar.js';
import type { FxRate } from '../types/market.js';
import type { PortfolioPosition } from '../types/user.js';
import type { StateSyncDomain } from '../types/ws.js';

describe('Universe, Top 12 Bellwethers, Entity Graph & Macro Registry', () => {
  it('contains exactly 100 U.S. equity tickers plus ^GSPC benchmark and resolves Top 12 bellwethers', () => {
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

    expect(TOP_12_BELLWETHERS).toEqual([
      'NVDA',
      'AAPL',
      'MSFT',
      'AMZN',
      'GOOGL',
      'META',
      'TSLA',
      'AVGO',
      'BRK-B',
      'JPM',
      'LLY',
      'AMD',
    ]);
    expect(TOP_12_PROFILES).toHaveLength(12);
    for (const sym of TOP_12_BELLWETHERS) {
      expect(isTop12Symbol(sym)).toBe(true);
      expect(getTickerProfile(sym)?.symbol).toBe(sym);
      expect(getTickerProfile(sym)?.isTop12).toBe(true);
    }

    // Both BRK-B and BRK.B resolve to Berkshire Hathaway
    expect(getTickerProfile('BRK-B')?.name).toBe('Berkshire Hathaway Inc.');
    expect(getTickerProfile('BRK.B')?.symbol).toBe('BRK-B');
    // Canadian TSX tickers preserve .TO suffix
    expect(normalizeTickerSymbol('xeqt.to')).toBe('XEQT.TO');
    expect(normalizeTickerSymbol('vfv.to')).toBe('VFV.TO');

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

  it('loads rich entity-graph.json covering Top 12 executives, supply chain, products, and regulatory nodes', () => {
    expect(ENTITY_GRAPH.executives.length).toBeGreaterThanOrEqual(20);
    expect(ENTITY_GRAPH.supplyChain.length).toBeGreaterThanOrEqual(10);
    expect(ENTITY_GRAPH.products.length).toBeGreaterThanOrEqual(12);
    expect(ENTITY_GRAPH.regulatoryMacro.length).toBeGreaterThanOrEqual(8);

    const nvdaEntities = getEntitiesForTicker('NVDA');
    expect(
      nvdaEntities.executives.some((e) => e.name === 'Jensen Huang'),
    ).toBe(true);
    expect(nvdaEntities.supplyChain.some((s) => s.entity === 'TSMC')).toBe(
      true,
    );
    expect(nvdaEntities.supplyChain.some((s) => s.entity === 'ASML')).toBe(
      true,
    );
    expect(nvdaEntities.supplyChain.some((s) => s.entity === 'SK Hynix')).toBe(
      true,
    );
    expect(nvdaEntities.products.some((p) => p.name === 'Blackwell')).toBe(
      true,
    );

    // Every Top 12 bellwether has at least 1 mapped C-suite executive and 1 product
    for (const sym of TOP_12_BELLWETHERS) {
      const matches = getEntitiesForTicker(sym);
      expect(matches.executives.length).toBeGreaterThan(0);
      expect(matches.products.length).toBeGreaterThan(0);
    }
  });

  it('loads 10 macro pulse strip symbols and 2026-2027 macro calendar events', () => {
    const expectedMacroSymbols = [
      '^GSPC',
      '^IXIC',
      '^DJI',
      '^GSPTSE',
      '^TNX',
      '^VIX',
      'GC=F',
      'CL=F',
      'DX-Y.NYB',
      'BTC-USD',
    ];
    expect(MACRO_SYMBOLS.map((m) => m.symbol)).toEqual(expectedMacroSymbols);
    expect(getMacroSymbol('^vix')?.shortLabel).toBe('VIX');
    expect(getMacroSymbol('^tnx')?.unit).toBe('%');

    expect(MACRO_CALENDAR_EVENTS.length).toBeGreaterThanOrEqual(60);
    const kinds = new Set(MACRO_CALENDAR_EVENTS.map((e) => e.kind));
    expect(kinds.has('fomc')).toBe(true);
    expect(kinds.has('cpi')).toBe(true);
    expect(kinds.has('jobs')).toBe(true);
    expect(kinds.has('boc_rate')).toBe(true);

    for (const ev of MACRO_CALENDAR_EVENTS) {
      expect(ev.eventDate).toMatch(/^202[67]-\d{2}-\d{2}$/);
    }

    expect(DEFAULT_APP_SETTINGS.theme).toBe('daylight');
    expect(DEFAULT_APP_SETTINGS.glassQuality).toBe('reduced');
    expect(DEFAULT_APP_SETTINGS.contrastLevel).toBe('standard');
    expect(DEFAULT_APP_SETTINGS.colorblindPalette).toBe('default');
    expect(DEFAULT_APP_SETTINGS.density).toBe('comfortable');
    expect(DEFAULT_APP_SETTINGS.reducedMotionOverride).toBe(false);
    expect(DEFAULT_APP_SETTINGS.discordAlertProfile).toBe('high_signal');
  });
});

describe('Financial Math Helpers', () => {
  it('converts USD to CAD and CAD to USD accurately and handles edge cases', () => {
    expect(convertUsdToCad(100, 1.3842)).toBeCloseTo(138.42, 6);
    expect(convertUsdToCad(-5.5, 1.4)).toBeCloseTo(-7.7, 6);
    expect(convertUsdToCad(0, 1.38)).toBe(0);
    expect(convertUsdToCad(100, 0)).toBe(0);
    expect(convertUsdToCad(100, -1.2)).toBe(0);
    expect(convertUsdToCad(Number.NaN, 1.38)).toBe(0);
    expect(convertUsdToCad(100, null)).toBe(0);
    expect(convertUsdToCad(100, undefined)).toBe(0);

    expect(convertCadToUsd(138.42, 1.3842)).toBeCloseTo(100, 6);
    expect(convertCadToUsd(0, 1.38)).toBe(0);
    expect(convertCadToUsd(100, 0)).toBe(0);
    expect(convertCadToUsd(100, -1.38)).toBe(0);
    expect(convertCadToUsd(100, null)).toBe(0);

    expect(tryConvertUsdToCad(100, 1.3842)).toBeCloseTo(138.42, 6);
    expect(tryConvertUsdToCad(100, null)).toBeNull();
    expect(tryConvertUsdToCad(100, 0)).toBeNull();
    expect(tryConvertUsdToCad(null, 1.3842)).toBeNull();
    expect(tryConvertCadToUsd(138.42, 1.3842)).toBeCloseTo(100, 6);
    expect(tryConvertCadToUsd(138.42, null)).toBeNull();
    expect(tryConvertCadToUsd(138.42, -1)).toBeNull();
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

  it('computes dual-currency USD/CAD portfolio position metrics and portfolio summary without fake fallback prices', () => {
    const fxRate = 1.4; // 1 USD = 1.40 CAD
    const nvdaPos: PortfolioPosition = {
      id: 'pos-nvda',
      symbol: 'NVDA',
      shares: 10,
      avgCost: 100,
      costCurrency: 'USD',
      updatedAt: '2026-11-20T15:00:00.000Z',
    };
    const xeqtPos: PortfolioPosition = {
      id: 'pos-xeqt',
      symbol: 'XEQT.TO',
      shares: 100,
      avgCost: 30,
      costCurrency: 'CAD',
      updatedAt: '2026-11-20T15:00:00.000Z',
    };
    const unpricedPos: PortfolioPosition = {
      id: 'pos-unpriced',
      symbol: 'UNKNOWN.TO',
      shares: 50,
      avgCost: 20,
      costCurrency: 'CAD',
      updatedAt: '2026-11-20T15:00:00.000Z',
    };

    const nvdaMetrics = computePortfolioPositionMetrics(
      nvdaPos,
      {
        priceUsd: 140,
        previousCloseUsd: 135,
        changeUsd: 5,
        changePct: 3.703704,
        provenance: 'live',
      },
      fxRate,
    );
    expect(nvdaMetrics.costBasisUsd).toBe(1000);
    expect(nvdaMetrics.costBasisCad).toBe(1400);
    expect(nvdaMetrics.marketValueUsd).toBe(1400);
    expect(nvdaMetrics.marketValueCad).toBe(1960);
    expect(nvdaMetrics.unrealizedGainUsd).toBe(400);
    expect(nvdaMetrics.unrealizedGainCad).toBe(560);
    expect(nvdaMetrics.unrealizedGainPct).toBeCloseTo(40, 5);
    expect(nvdaMetrics.dayChangeUsd).toBe(50);
    expect(nvdaMetrics.dayChangeCad).toBe(70);
    expect(nvdaMetrics.provenance).toBe('live');

    const unpricedMetrics = computePortfolioPositionMetrics(
      unpricedPos,
      null,
      fxRate,
    );
    expect(unpricedMetrics.marketValueUsd).toBeNull();
    expect(unpricedMetrics.unrealizedGainUsd).toBeNull();
    expect(unpricedMetrics.provenance).toBe('unavailable');

    const summary = computePortfolioSummary(
      [nvdaPos, xeqtPos, unpricedPos],
      {
        NVDA: {
          priceUsd: 140,
          changeUsd: 5,
          changePct: 3.703704,
          provenance: 'live',
        },
        'XEQT.TO': {
          priceUsd: 25, // 35 CAD at 1.40 FX
          priceCad: 35,
          changeUsd: 0.5,
          changeCad: 0.7,
          changePct: 2.040816,
          provenance: 'live',
        },
      },
      fxRate,
      '2026-11-20T15:30:00.000Z',
    );

    expect(summary.pricedPositionsCount).toBe(2);
    expect(summary.totalPositionsCount).toBe(3);
    // NVDA market value = $1,400 USD (C$1,960), XEQT market value = $2,500 USD (C$3,500)
    expect(summary.totalMarketValueUsd).toBe(3900);
    expect(summary.totalMarketValueCad).toBe(5460);
    // Priced cost basis: NVDA $1,000 USD (C$1,400) + XEQT $2,142.857143 USD (C$3,000)
    expect(summary.totalUnrealizedGainCad).toBe(1060); // (1960 - 1400) + (3500 - 3000)
    expect(summary.totalDayChangeUsd).toBe(100); // $50 NVDA + $50 XEQT
    expect(summary.totalDayChangeCad).toBe(140);
    // Weights across priced positions sum to 100%
    const weightSum = summary.positions.reduce(
      (acc, p) => acc + p.weightPct,
      0,
    );
    expect(weightSum).toBeCloseTo(100, 4);
    expect(summary.provenance).toBe('cached');
  });

  it('handles unavailable (null) FX cleanly without NaN or fabricated CAD values', () => {
    const nvdaPos: PortfolioPosition = {
      id: 'pos-nvda-null-fx',
      symbol: 'NVDA',
      shares: 10,
      avgCost: 100,
      costCurrency: 'USD',
      updatedAt: '2026-11-20T15:00:00.000Z',
    };

    const metrics = computePortfolioPositionMetrics(
      nvdaPos,
      {
        priceUsd: 140,
        priceCad: null,
        changeUsd: 5,
        changeCad: null,
        changePct: 3.703704,
        provenance: 'live',
      },
      null,
    );
    expect(metrics.currentPriceUsd).toBe(140);
    expect(metrics.currentPriceCad).toBeNull();
    expect(metrics.marketValueUsd).toBe(1400);
    expect(metrics.marketValueCad).toBeNull();
    expect(metrics.unrealizedGainUsd).toBe(400);
    expect(metrics.unrealizedGainCad).toBeNull();
    expect(metrics.dayChangeUsd).toBe(50);
    expect(metrics.dayChangeCad).toBeNull();

    const summary = computePortfolioSummary(
      [nvdaPos],
      {
        NVDA: {
          priceUsd: 140,
          priceCad: null,
          changeUsd: 5,
          changeCad: null,
          changePct: 3.703704,
          provenance: 'live',
        },
      },
      null,
      '2026-11-20T15:30:00.000Z',
    );
    expect(summary.fxRate).toBeNull();
    expect(summary.pricedPositionsCount).toBe(1);
    expect(summary.totalMarketValueUsd).toBe(1400);
    expect(summary.totalUnrealizedGainUsd).toBe(400);
    expect(summary.positions[0].weightPct).toBeCloseTo(100, 4);
    expect(Number.isNaN(summary.totalMarketValueCad)).toBe(false);

    // Contract assertions for ARCH-18 & ARCH-22
    const unavailableFx: FxRate = {
      pair: 'USD/CAD',
      base: 'USD',
      quote: 'CAD',
      rate: null,
      updatedAt: '2026-11-20T15:30:00.000Z',
      asOf: '2026-11-20T15:30:00.000Z',
      provenance: 'unavailable',
      source: 'unavailable',
      isStale: true,
    };
    expect(unavailableFx.rate).toBeNull();

    const earningsItem: EarningsCalendarItem = {
      symbol: 'NVDA',
      name: 'NVIDIA Corporation',
      sector: 'Technology',
      reportDate: '2026-11-25',
      timing: null,
    };
    expect(earningsItem.timing).toBeNull();

    const alertsDomain: StateSyncDomain = 'alerts';
    expect(alertsDomain).toBe('alerts');
  });

  it('evaluates intraday price, relative volume, and rolling Z-score anomalies accurately', () => {
    expect(calcPctMove(100, 103.5)).toBeCloseTo(3.5, 6);
    expect(calcPctMove(100, 96.2)).toBeCloseTo(-3.8, 6);
    expect(calcPctMove(0, 100)).toBe(0);

    expect(calcRelativeVolume(3400000, 1000000)).toBeCloseTo(3.4, 6);
    expect(calcRelativeVolume(100, 0)).toBe(0);

    const z = calcRollingZScore([0.1, -0.2, 0.15, -0.05, 0.2, -0.1], -3.8);
    expect(z).not.toBeNull();
    expect(z!).toBeLessThan(-10);
    expect(calcRollingZScore([1, 1, 1])).toBeNull();

    const bothAnomaly = evaluatePriceAnomaly({
      priceStartUsd: 140,
      priceCurrentUsd: 134.4, // -4.0%
      currentVolume: 3500000,
      averageVolume: 1000000, // 3.5x
      recentPctMoves: [0.1, -0.1, 0.2, -0.15],
      pctThreshold: 2.5,
      relVolThreshold: 3.0,
    });
    expect(bothAnomaly.isAnomaly).toBe(true);
    expect(bothAnomaly.direction).toBe('down');
    expect(bothAnomaly.triggeredBy).toBe('both');
    expect(bothAnomaly.pctMove).toBeCloseTo(-4, 5);
    expect(bothAnomaly.relativeVolume).toBeCloseTo(3.5, 5);

    const quiet = evaluatePriceAnomaly({
      priceStartUsd: 140,
      priceCurrentUsd: 140.7, // +0.5%
      currentVolume: 900000,
      averageVolume: 1000000, // 0.9x
    });
    expect(quiet.isAnomaly).toBe(false);
    expect(quiet.triggeredBy).toBeNull();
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
