import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ALL_SYMBOLS,
  calcMaxDrawdown,
  calcSma,
  calcTopDrawdowns,
  calcTotalReturn,
  calcVolatility,
  type ChartCatalystMarker,
  type ChartRange,
  type CompareSeries,
  type DrawdownSegment,
  type HistoricalChartProps,
  type OhlcvBar,
} from '@meridian/shared';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  GitCompare,
  Plus,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useDropletMorph } from '../../engine/liquidGlass';
import { GlassBadge, GlassVessel } from '../glass';
import {
  formatDualPrice,
  formatProvenanceLabel,
  formatSignedPercent,
  formatVolume,
} from '../../lib/format';
import {
  buildAreaPath,
  buildPolylinePath,
  ChartSkeleton,
  computeNiceTicks,
  formatAxisDate,
  formatAxisMoney,
  formatLongDate,
  scaleLinear,
  TABULAR_STYLE,
  useContainerWidth,
  usePrefersReducedMotion,
} from './chartUtils';

const RANGES: readonly ChartRange[] = [
  '1D',
  '5D',
  '1M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'MAX',
];

const COMPARE_COLORS = [
  'var(--accent)',
  'var(--gain)',
  'var(--warn)',
  'var(--loss)',
];

const QUICK_COMPARE_SUGGESTIONS = [
  '^GSPC',
  'NVDA',
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
];

export interface ExtendedHistoricalChartProps extends HistoricalChartProps {
  /** Alias for `catalysts` so callers can pass either `catalysts` or `markers`. */
  markers?: ChartCatalystMarker[];
}

function formatDualMoney(
  usd: number,
  primaryCurrency: 'USD' | 'CAD',
  fxRate: number,
): { primary: string; secondary: string } {
  const formatted = formatDualPrice(usd, fxRate, primaryCurrency);
  return { primary: formatted.primary, secondary: formatted.secondary };
}

function formatSignedPctLabel(value: number | null | undefined): {
  text: string;
  arrow: string;
  color: string;
} {
  if (value == null || !Number.isFinite(value)) {
    return { text: '—', arrow: '', color: 'var(--text-secondary)' };
  }
  const text = formatSignedPercent(value);
  if (value > 0) {
    return { text, arrow: '▲', color: 'var(--gain-text, var(--gain))' };
  }
  if (value < 0) {
    return { text, arrow: '▼', color: 'var(--loss-text, var(--loss))' };
  }
  return { text, arrow: '•', color: 'var(--text-secondary)' };
}

function getCatalystBubbleStyle(marker: ChartCatalystMarker): {
  fill: string;
  stroke: string;
  shortTag: string;
} {
  if (marker.kind === 'sec_8k') {
    return {
      fill: 'var(--warn)',
      stroke: 'var(--bg-canvas)',
      shortTag: '8-K',
    };
  }
  if (marker.kind === 'insider_buy') {
    return {
      fill: 'var(--gain)',
      stroke: 'var(--bg-canvas)',
      shortTag: 'F4',
    };
  }
  if (marker.severity === 'CRITICAL' || marker.kind === 'price_anomaly') {
    return {
      fill: 'var(--loss)',
      stroke: 'var(--bg-canvas)',
      shortTag: '!',
    };
  }
  return {
    fill: 'var(--accent)',
    stroke: 'var(--bg-canvas)',
    shortTag: 'AI',
  };
}

export const HistoricalChart: React.FC<ExtendedHistoricalChartProps> = ({
  symbol,
  history,
  range,
  onRangeChange,
  mode,
  onModeChange,
  primaryCurrency,
  fxRate,
  showSma50: initialSma50 = false,
  showSma200: initialSma200 = false,
  showDrawdowns: initialDrawdowns = false,
  showCatalystMarkers: initialShowCatalysts = true,
  catalysts,
  markers,
  onSelectCatalyst,
  compareData,
  compareSymbols = [],
  onToggleCompareSymbol,
  isLoading = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rangeGroupRef = useRef<HTMLDivElement>(null);
  const rangeBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const width = useContainerWidth(containerRef, 780);
  const reducedMotion = usePrefersReducedMotion();

  const [localMode, setLocalMode] = useState<'line' | 'candlestick'>(
    mode ?? 'line',
  );
  const [sma50On, setSma50On] = useState<boolean>(initialSma50);
  const [sma200On, setSma200On] = useState<boolean>(initialSma200);
  const [drawdownsOn, setDrawdownsOn] = useState<boolean>(initialDrawdowns);
  const [catalystsOn, setCatalystsOn] =
    useState<boolean>(initialShowCatalysts);
  const [activeCatalyst, setActiveCatalyst] =
    useState<ChartCatalystMarker | null>(null);
  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [compareQuery, setCompareQuery] = useState<string>('');
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const getRangeButton = useCallback((key: string) => {
    return rangeBtnRefs.current.get(key) ?? null;
  }, []);

  const { dropletRef: rangeDropletRef } = useDropletMorph({
    containerRef: rangeGroupRef,
    activeKey: range,
    getItemElement: getRangeButton,
    preset: 'snappy',
  });

  useEffect(() => {
    if (mode) setLocalMode(mode);
  }, [mode]);

  useEffect(() => {
    setSma50On(initialSma50);
  }, [initialSma50]);

  useEffect(() => {
    setSma200On(initialSma200);
  }, [initialSma200]);

  useEffect(() => {
    setDrawdownsOn(initialDrawdowns);
  }, [initialDrawdowns]);

  useEffect(() => {
    setCatalystsOn(initialShowCatalysts);
  }, [initialShowCatalysts]);

  useEffect(() => {
    setHoverIndex(null);
    setActiveCatalyst(null);
  }, [symbol, range]);

  const effectiveMode = mode ?? localMode;
  const handleModeSelect = (next: 'line' | 'candlestick') => {
    setLocalMode(next);
    onModeChange?.(next);
  };

  const bars: OhlcvBar[] = useMemo(() => history?.bars ?? [], [history]);
  const safeFx =
    Number.isFinite(fxRate) && fxRate > 0 ? fxRate : history?.fxRate ?? 1.38;

  const allCatalysts: ChartCatalystMarker[] = useMemo(() => {
    return catalysts ?? markers ?? history?.catalysts ?? [];
  }, [catalysts, markers, history?.catalysts]);

  const computedSma50 = useMemo(() => {
    if (bars.length === 0) return [];
    const hasPrecomputed = bars.some((b) => typeof b.sma50 === 'number');
    if (hasPrecomputed) return bars.map((b) => b.sma50 ?? null);
    return calcSma(
      bars.map((b) => b.close),
      50,
    );
  }, [bars]);

  const computedSma200 = useMemo(() => {
    if (bars.length === 0) return [];
    const hasPrecomputed = bars.some((b) => typeof b.sma200 === 'number');
    if (hasPrecomputed) return bars.map((b) => b.sma200 ?? null);
    return calcSma(
      bars.map((b) => b.close),
      200,
    );
  }, [bars]);

  const drawdowns: DrawdownSegment[] = useMemo(() => {
    if (history?.drawdowns && history.drawdowns.length > 0) {
      return history.drawdowns;
    }
    if (bars.length < 2) return [];
    const top = calcTopDrawdowns(bars, 3);
    if (top.length > 0) return top;
    const maxDd = calcMaxDrawdown(bars);
    return maxDd && maxDd.maxDrawdownPct < -0.01 ? [maxDd] : [];
  }, [history, bars]);

  const stats = useMemo(() => {
    if (history?.stats) return history.stats;
    if (bars.length === 0) return null;
    const startPrice = bars[0].close;
    const endPrice = bars[bars.length - 1].close;
    const totalReturnPct = calcTotalReturn(startPrice, endPrice);
    const maxDrawdown = calcMaxDrawdown(bars);
    const volatilityAnnualizedPct = calcVolatility(bars.map((b) => b.close));
    let periodHigh = -Infinity;
    let periodLow = Infinity;
    for (const b of bars) {
      if (b.high > periodHigh) periodHigh = b.high;
      if (b.low < periodLow) periodLow = b.low;
    }
    return {
      range,
      totalReturnPct,
      cagrPct: null,
      maxDrawdown,
      volatilityAnnualizedPct,
      periodHigh,
      periodLow,
      startPrice,
      endPrice,
    };
  }, [history, bars, range]);

  const compareSeriesList: CompareSeries[] = useMemo(() => {
    if (compareSymbols.length === 0 && !compareData?.series?.length) return [];
    return compareData?.series ?? [];
  }, [compareData, compareSymbols]);

  const isCompareMode = compareSeriesList.length > 0;

  const tickerSuggestions = useMemo(() => {
    const q = compareQuery.trim().toUpperCase();
    const candidates = ALL_SYMBOLS.filter((item) => item.symbol !== symbol);
    if (!q) {
      const quickSet = new Set(QUICK_COMPARE_SUGGESTIONS);
      return candidates
        .filter((item) => quickSet.has(item.symbol))
        .slice(0, 6);
    }
    return candidates
      .filter(
        (item) =>
          item.symbol.toUpperCase().includes(q) ||
          item.name.toUpperCase().includes(q),
      )
      .slice(0, 6);
  }, [compareQuery, symbol]);

  // Map catalyst markers to nearest bar index
  const mappedCatalysts = useMemo(() => {
    if (bars.length === 0 || allCatalysts.length === 0) return [];
    return allCatalysts
      .map((cat) => {
        const catDatePrefix = cat.date.slice(0, 10);
        let bestIdx = bars.findIndex(
          (b) => b.date.slice(0, 10) === catDatePrefix,
        );
        if (bestIdx < 0) {
          const targetTs = cat.timestamp ?? Date.parse(cat.date);
          if (Number.isFinite(targetTs)) {
            let bestDiff = Infinity;
            bars.forEach((b, idx) => {
              const barTs = b.timestamp || Date.parse(b.date);
              const diff = Math.abs(barTs - targetTs);
              if (diff < bestDiff) {
                bestDiff = diff;
                bestIdx = idx;
              }
            });
          }
        }
        if (bestIdx < 0) return null;
        return {
          marker: cat,
          barIndex: bestIdx,
          bar: bars[bestIdx],
        };
      })
      .filter(
        (
          entry,
        ): entry is {
          marker: ChartCatalystMarker;
          barIndex: number;
          bar: OhlcvBar;
        } => entry !== null,
      );
  }, [allCatalysts, bars]);

  // Layout geometry & scales computed unconditionally BEFORE early returns
  const svgWidth = Math.max(320, width);
  const margin = { top: 20, right: 64, bottom: 26, left: 12 };
  const priceHeight = isCompareMode ? 270 : 230;
  const volGap = isCompareMode ? 0 : 12;
  const volHeight = isCompareMode ? 0 : 58;
  const svgHeight =
    margin.top + priceHeight + volGap + volHeight + margin.bottom;
  const plotWidth = Math.max(120, svgWidth - margin.left - margin.right);
  const priceBottom = margin.top + priceHeight;
  const volTop = priceBottom + volGap;
  const volBottom = volTop + volHeight;

  const isIntraday = range === '1D' || range === '5D';

  const maxCompareLength = isCompareMode
    ? Math.max(...compareSeriesList.map((s) => s.points.length), 0)
    : 0;

  let compareMin = -2;
  let compareMax = 2;
  if (isCompareMode && maxCompareLength > 0) {
    let minVal = 0;
    let maxVal = 0;
    for (const s of compareSeriesList) {
      for (const p of s.points) {
        if (p.pctReturn < minVal) minVal = p.pctReturn;
        if (p.pctReturn > maxVal) maxVal = p.pctReturn;
      }
    }
    const pad = Math.max(1, (maxVal - minVal) * 0.08);
    compareMin = minVal - pad;
    compareMax = maxVal + pad;
  }

  let priceMin = 0;
  let priceMax = 100;
  let maxVol = 1;
  if (!isCompareMode && bars.length > 0) {
    let minP = Infinity;
    let maxP = -Infinity;
    let vMax = 1;
    bars.forEach((b, idx) => {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
      if (b.volume > vMax) vMax = b.volume;
      if (sma50On && computedSma50[idx] != null) {
        minP = Math.min(minP, computedSma50[idx]!);
        maxP = Math.max(maxP, computedSma50[idx]!);
      }
      if (sma200On && computedSma200[idx] != null) {
        minP = Math.min(minP, computedSma200[idx]!);
        maxP = Math.max(maxP, computedSma200[idx]!);
      }
    });
    const pad = Math.max(0.5, (maxP - minP) * 0.08);
    priceMin = Math.max(0, minP - pad);
    priceMax = maxP + pad;
    maxVol = vMax;
  }

  const yTicks = isCompareMode
    ? computeNiceTicks(compareMin, compareMax, 5)
    : computeNiceTicks(priceMin, priceMax, 5);
  const domainMin = yTicks[0] ?? (isCompareMode ? compareMin : priceMin);
  const domainMax =
    yTicks[yTicks.length - 1] ?? (isCompareMode ? compareMax : priceMax);

  const countForX = isCompareMode ? maxCompareLength : bars.length;
  const xForIndex = (idx: number): number => {
    if (countForX <= 1) return margin.left + plotWidth / 2;
    return margin.left + (idx / (countForX - 1)) * plotWidth;
  };
  const yForPrice = (val: number): number =>
    scaleLinear(val, domainMin, domainMax, priceBottom, margin.top);

  const sma50Path = useMemo(() => {
    if (!sma50On || isCompareMode) return '';
    const pts: Array<{ x: number; y: number }> = [];
    computedSma50.forEach((v, idx) => {
      if (v != null && Number.isFinite(v)) {
        const px =
          countForX <= 1
            ? margin.left + plotWidth / 2
            : margin.left + (idx / (countForX - 1)) * plotWidth;
        const py = scaleLinear(
          v,
          domainMin,
          domainMax,
          priceBottom,
          margin.top,
        );
        pts.push({ x: px, y: py });
      }
    });
    return buildPolylinePath(pts);
  }, [
    sma50On,
    isCompareMode,
    computedSma50,
    countForX,
    margin.left,
    margin.top,
    plotWidth,
    priceBottom,
    domainMin,
    domainMax,
  ]);

  const sma200Path = useMemo(() => {
    if (!sma200On || isCompareMode) return '';
    const pts: Array<{ x: number; y: number }> = [];
    computedSma200.forEach((v, idx) => {
      if (v != null && Number.isFinite(v)) {
        const px =
          countForX <= 1
            ? margin.left + plotWidth / 2
            : margin.left + (idx / (countForX - 1)) * plotWidth;
        const py = scaleLinear(
          v,
          domainMin,
          domainMax,
          priceBottom,
          margin.top,
        );
        pts.push({ x: px, y: py });
      }
    });
    return buildPolylinePath(pts);
  }, [
    sma200On,
    isCompareMode,
    computedSma200,
    countForX,
    margin.left,
    margin.top,
    plotWidth,
    priceBottom,
    domainMin,
    domainMax,
  ]);

  const xTickIndices = useMemo(() => {
    if (countForX <= 1) return [0];
    const minGapPx = svgWidth < 520 ? 58 : range === '5D' ? 84 : 68;
    const maxTicks = Math.max(2, Math.floor(plotWidth / minGapPx) + 1);
    const desired = Math.min(svgWidth < 520 ? 4 : 6, maxTicks);
    const step = Math.max(1, Math.floor((countForX - 1) / Math.max(1, desired - 1)));
    const raw: number[] = [];
    for (let i = 0; i < countForX; i += step) {
      raw.push(i);
    }
    if (raw[raw.length - 1] !== countForX - 1) {
      raw.push(countForX - 1);
    }

    const xPos = (i: number) =>
      margin.left + (i / Math.max(1, countForX - 1)) * plotWidth;
    const filtered: number[] = [raw[0]];
    const lastIdx = raw[raw.length - 1];
    const lastX = xPos(lastIdx);

    for (let k = 1; k < raw.length - 1; k++) {
      const idx = raw[k];
      const cx = xPos(idx);
      const prevX = xPos(filtered[filtered.length - 1]);
      if (cx - prevX >= minGapPx && lastX - cx >= minGapPx) {
        filtered.push(idx);
      }
    }
    if (lastIdx !== filtered[filtered.length - 1]) {
      filtered.push(lastIdx);
    }
    return filtered;
  }, [countForX, margin.left, plotWidth, range, svgWidth]);

  if (isLoading && bars.length === 0) {
    return (
      <ChartSkeleton
        height={380}
        label={`Loading ${symbol} historical chart`}
      />
    );
  }

  const positivePeriod = (stats?.totalReturnPct ?? 0) >= 0;
  const strokeColor = positivePeriod ? 'var(--gain)' : 'var(--loss)';

  const closePoints = bars.map((b, i) => ({
    x: xForIndex(i),
    y: yForPrice(b.close),
  }));
  const linePath = buildPolylinePath(closePoints);
  const areaPath = buildAreaPath(closePoints, priceBottom);

  const handlePointerMove = (clientX: number, target: SVGSVGElement) => {
    if (countForX <= 0) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((clientX - rect.left) / rect.width) * svgWidth;
    const ratio = (relX - margin.left) / plotWidth;
    const idx = Math.round(
      Math.max(0, Math.min(1, ratio)) * Math.max(0, countForX - 1),
    );
    setHoverIndex(idx);
  };

  const activeBar =
    !isCompareMode && hoverIndex != null && bars[hoverIndex]
      ? bars[hoverIndex]
      : bars[bars.length - 1] ?? null;

  const activeHoverBar =
    !isCompareMode && hoverIndex != null && bars[hoverIndex]
      ? bars[hoverIndex]
      : null;

  const barStepWidth = countForX > 1 ? plotWidth / countForX : 8;
  const candleWidth = Math.max(1.5, Math.min(10, barStepWidth * 0.65));

  const retSummary = formatSignedPctLabel(stats?.totalReturnPct);
  const cagrSummary = formatSignedPctLabel(stats?.cagrPct);
  const maxDdSummary = formatSignedPctLabel(
    stats?.maxDrawdown?.maxDrawdownPct ?? null,
  );

  return (
    <GlassVessel
      as="section"
      readingWell
      aria-label={`${symbol} historical price chart`}
      header={
        <div className="space-y-2.5">
          {/* Top Toolbar */}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            {/* Capsule Range Selector with Liquid Droplet Morph */}
            <div
              ref={rangeGroupRef}
              className="lg-surface lg-surface-subtle no-scrollbar relative inline-flex max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-full p-1"
              role="group"
              aria-label="Chart time range"
            >
              <span
                ref={rangeDropletRef}
                aria-hidden="true"
                className="lg-droplet z-0"
              />
              {RANGES.map((r) => {
                const active = r === range;
                return (
                  <button
                    key={r}
                    ref={(el) => {
                      if (el) rangeBtnRefs.current.set(r, el);
                      else rangeBtnRefs.current.delete(r);
                    }}
                    type="button"
                    onClick={() => onRangeChange(r)}
                    aria-pressed={active}
                    className={`relative z-10 min-h-[30px] shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 font-mono text-xs transition-colors sm:px-3 ${
                      active
                        ? 'font-bold text-[var(--text-primary)]'
                        : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                    style={TABULAR_STYLE}
                  >
                    {r}
                  </button>
                );
              })}
            </div>

            <div className="no-scrollbar flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
              {history?.provenance && (
                <GlassBadge
                  variant="provenance"
                  value={history.provenance}
                  size="xs"
                  title={formatProvenanceLabel(
                    history.provenance,
                    history.asOf,
                  )}
                />
              )}

              {history?.isStale && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--warn-border)] bg-[var(--warn-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--warn-text)]">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  Delayed
                </span>
              )}

              {/* Line / Candlestick Capsule Mode Toggle */}
              <div
                className="lg-surface lg-surface-subtle inline-flex rounded-full p-0.5"
                role="group"
                aria-label="Chart mode"
              >
                <button
                  type="button"
                  onClick={() => handleModeSelect('line')}
                  aria-pressed={effectiveMode === 'line'}
                  className={`inline-flex min-h-[30px] items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    effectiveMode === 'line'
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  Line
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSelect('candlestick')}
                  aria-pressed={effectiveMode === 'candlestick'}
                  className={`inline-flex min-h-[30px] items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    effectiveMode === 'candlestick'
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <BarChart2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Candlestick
                </button>
              </div>

              {/* SMA 50, SMA 200, Drawdowns, Catalysts & Compare Capsule Toggles */}
              <button
                type="button"
                onClick={() => setSma50On((v) => !v)}
                aria-pressed={sma50On}
                className={`min-h-[32px] rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  sma50On
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                style={TABULAR_STYLE}
              >
                SMA 50
              </button>

              <button
                type="button"
                onClick={() => setSma200On((v) => !v)}
                aria-pressed={sma200On}
                className={`min-h-[32px] rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  sma200On
                    ? 'border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--warn-text)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                style={TABULAR_STYLE}
              >
                SMA 200
              </button>

              <button
                type="button"
                onClick={() => setDrawdownsOn((v) => !v)}
                aria-pressed={drawdownsOn}
                className={`min-h-[32px] rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  drawdownsOn
                    ? 'border-[var(--loss-border)] bg-[var(--loss-soft)] text-[var(--loss-text)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Drawdowns
              </button>

              {mappedCatalysts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCatalystsOn((v) => !v)}
                  aria-pressed={catalystsOn}
                  className={`inline-flex min-h-[32px] items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    catalystsOn
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  Catalysts ({mappedCatalysts.length})
                </button>
              )}

              <button
                type="button"
                onClick={() => setCompareOpen((v) => !v)}
                aria-expanded={compareOpen}
                className={`inline-flex min-h-[32px] items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  compareOpen || compareSymbols.length > 0
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                Compare
                {compareSymbols.length > 0 ? ` (${compareSymbols.length})` : ''}
              </button>
            </div>
          </div>

          {/* Compare Picker Strip */}
          {(compareOpen || compareSymbols.length > 0) && (
            <div className="lg-surface lg-surface-subtle rounded-[18px] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-[var(--text-secondary)]">
                    Normalized % Overlay:
                  </span>
                  {compareSeriesList.length > 0 ? (
                    compareSeriesList.map((s, idx) => {
                      const pctInfo = formatSignedPctLabel(s.totalReturnPct);
                      return (
                        <span
                          key={s.symbol}
                          className="inline-flex items-center gap-1.5 rounded-full border bg-[var(--glass-fill-elevated)] px-2.5 py-0.5 font-medium"
                          style={{
                            ...TABULAR_STYLE,
                            borderColor:
                              COMPARE_COLORS[idx % COMPARE_COLORS.length],
                          }}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{
                              backgroundColor:
                                COMPARE_COLORS[idx % COMPARE_COLORS.length],
                            }}
                          />
                          <span>{s.symbol}</span>
                          <span style={{ color: pctInfo.color }}>
                            {pctInfo.arrow} {pctInfo.text}
                          </span>
                          {s.symbol !== symbol && onToggleCompareSymbol && (
                            <button
                              type="button"
                              onClick={() => onToggleCompareSymbol(s.symbol)}
                              aria-label={`Remove ${s.symbol} from comparison`}
                              className="ml-0.5 hover:opacity-80"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      );
                    })
                  ) : compareSymbols.length > 0 ? (
                    compareSymbols.map((sym) => (
                      <span
                        key={sym}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)] bg-[var(--glass-fill-elevated)] px-2.5 py-0.5 font-medium"
                      >
                        <span>{sym}</span>
                        <span className="text-[var(--text-secondary)]">
                          Loading…
                        </span>
                        {onToggleCompareSymbol && (
                          <button
                            type="button"
                            onClick={() => onToggleCompareSymbol(sym)}
                            aria-label={`Remove ${sym} from comparison`}
                            className="ml-0.5 hover:opacity-80"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    ))
                  ) : (
                    <span className="text-[var(--text-secondary)]">
                      Select tickers or ^GSPC to compare normalized % returns
                    </span>
                  )}
                </div>

                {onToggleCompareSymbol && compareOpen && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="text"
                      value={compareQuery}
                      onChange={(e) => setCompareQuery(e.target.value)}
                      placeholder="Compare (e.g. ^GSPC)"
                      aria-label="Search ticker to compare"
                      className="w-40 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1 text-xs text-[var(--text-primary)] outline-none"
                    />
                    {tickerSuggestions.map((t) => {
                      const selected = compareSymbols.includes(t.symbol);
                      return (
                        <button
                          key={t.symbol}
                          type="button"
                          onClick={() => onToggleCompareSymbol(t.symbol)}
                          disabled={!selected && compareSymbols.length >= 3}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium disabled:opacity-40 ${
                            selected
                              ? 'border-[var(--accent)] text-[var(--accent)]'
                              : 'border-[var(--border-subtle)] text-[var(--text-primary)]'
                          }`}
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          {t.symbol}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Live OHLCV + Dual Currency Readout Bar */}
          {activeBar && !isCompareMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--glass-fill-subtle)] px-3.5 py-1.5 text-xs">
              <div
                className="flex flex-wrap items-center gap-3"
                style={TABULAR_STYLE}
              >
                <span className="font-semibold text-[var(--text-primary)]">
                  {isIntraday
                    ? `${formatLongDate(activeBar.date)} ${formatAxisDate(activeBar.date, true)}`
                    : formatLongDate(activeBar.date)}
                </span>
                <span className="text-[var(--text-secondary)]">
                  O:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {
                      formatDualMoney(activeBar.open, primaryCurrency, safeFx)
                        .primary
                    }
                  </strong>
                </span>
                <span className="text-[var(--text-secondary)]">
                  H:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {
                      formatDualMoney(activeBar.high, primaryCurrency, safeFx)
                        .primary
                    }
                  </strong>
                </span>
                <span className="text-[var(--text-secondary)]">
                  L:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {
                      formatDualMoney(activeBar.low, primaryCurrency, safeFx)
                        .primary
                    }
                  </strong>
                </span>
                <span className="text-[var(--text-secondary)]">
                  C:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {
                      formatDualMoney(activeBar.close, primaryCurrency, safeFx)
                        .primary
                    }
                  </strong>{' '}
                  <span className="text-[var(--text-secondary)]">
                    (
                    {
                      formatDualMoney(activeBar.close, primaryCurrency, safeFx)
                        .secondary
                    }
                    )
                  </span>
                </span>
                <span className="text-[var(--text-secondary)]">
                  Vol:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {formatVolume(activeBar.volume)}
                  </strong>
                </span>
              </div>

              <div
                className="flex items-center gap-3 text-xs"
                style={TABULAR_STYLE}
              >
                {sma50On && (
                  <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                    <span className="h-0.5 w-3 bg-[var(--accent)]" />
                    SMA 50
                  </span>
                )}
                {sma200On && (
                  <span className="inline-flex items-center gap-1 text-[var(--warn)]">
                    <span className="h-0.5 w-3 bg-[var(--warn)]" />
                    SMA 200
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      }
      footer={
        <div className="space-y-3">
          {/* Active Catalyst Event Bubble Inspection Pill */}
          {activeCatalyst && (
            <div
              data-testid="active-catalyst-card"
              className="lg-surface lg-surface-elevated flex flex-wrap items-center justify-between gap-2 rounded-[18px] px-3.5 py-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <GlassBadge
                  variant="severity"
                  value={activeCatalyst.severity}
                  size="xs"
                />
                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  {formatLongDate(activeCatalyst.date)}
                </span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {activeCatalyst.title}
                </span>
                {activeCatalyst.summary && (
                  <span className="text-[var(--text-secondary)]">
                    — {activeCatalyst.summary}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveCatalyst(null)}
                aria-label="Dismiss catalyst preview"
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Drawdowns List when toggled on */}
          {drawdownsOn && drawdowns.length > 0 && !isCompareMode && (
            <div className="flex flex-wrap items-center gap-2 rounded-[18px] border border-[var(--border-subtle)] bg-[var(--glass-fill-subtle)] px-3.5 py-2 text-xs">
              <span className="font-semibold text-[var(--loss-text)]">
                Top Peak-to-Trough Drawdowns:
              </span>
              {drawdowns.map((dd, i) => (
                <span
                  key={`${dd.peakDate}-${i}`}
                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--glass-fill-elevated)] px-2.5 py-0.5"
                  style={TABULAR_STYLE}
                >
                  <strong className="text-[var(--loss-text)]">
                    ▼ {dd.maxDrawdownPct.toFixed(1)}%
                  </strong>{' '}
                  ({formatAxisDate(dd.peakDate)} →{' '}
                  {formatAxisDate(dd.troughDate)})
                </span>
              ))}
            </div>
          )}

          {/* Key Stats Footer Bar */}
          {stats && (
            <div
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
              style={TABULAR_STYLE}
            >
              <div className="lg-reading-well rounded-[16px] px-3.5 py-2.5">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Total Return ({range})
                </div>
                <div
                  className="mt-0.5 inline-flex items-center gap-1 text-sm font-semibold"
                  style={{ color: retSummary.color }}
                >
                  {stats.totalReturnPct >= 0 ? (
                    <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {retSummary.arrow} {retSummary.text}
                </div>
              </div>

              <div className="lg-reading-well rounded-[16px] px-3.5 py-2.5">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  CAGR
                </div>
                <div
                  className="mt-0.5 text-sm font-semibold"
                  style={{ color: cagrSummary.color }}
                >
                  {stats.cagrPct != null
                    ? `${cagrSummary.arrow} ${cagrSummary.text}`
                    : '—'}
                </div>
              </div>

              <div className="lg-reading-well rounded-[16px] px-3.5 py-2.5">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Max Drawdown
                </div>
                <div
                  className="mt-0.5 text-sm font-semibold"
                  style={{ color: maxDdSummary.color }}
                >
                  {stats.maxDrawdown
                    ? `${maxDdSummary.arrow} ${maxDdSummary.text}`
                    : '—'}
                </div>
              </div>

              <div className="lg-reading-well rounded-[16px] px-3.5 py-2.5">
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Annualized Volatility
                </div>
                <div className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                  {stats.volatilityAnnualizedPct.toFixed(2)}%
                </div>
              </div>
            </div>
          )}
        </div>
      }
    >
      {/* Calm Reading Well Plot Container (zero optical distortion!) */}
      <div ref={containerRef} className="relative w-full">
        {bars.length === 0 && !isCompareMode ? (
          <div className="flex h-64 items-center justify-center text-sm text-[var(--text-secondary)]">
            No historical bars available for {symbol} ({range}).
          </div>
        ) : (
          <div className="relative w-full overflow-hidden">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="block h-auto w-full select-none touch-pan-y"
              role="img"
              aria-label={`${symbol} ${range} historical price chart`}
              onMouseMove={(e) => handlePointerMove(e.clientX, e.currentTarget)}
              onMouseLeave={() => setHoverIndex(null)}
              onTouchMove={(e) => {
                if (e.touches[0]) {
                  handlePointerMove(e.touches[0].clientX, e.currentTarget);
                }
              }}
              onTouchEnd={() => setHoverIndex(null)}
            >
              {/* Horizontal Grid + Right Y-Axis */}
              {yTicks.map((tick) => {
                const y = yForPrice(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={margin.left}
                      x2={svgWidth - margin.right}
                      y1={y}
                      y2={y}
                      stroke="var(--border-subtle)"
                      strokeDasharray={
                        tick === 0 && isCompareMode ? undefined : '2 3'
                      }
                      strokeWidth={tick === 0 && isCompareMode ? 1.2 : 0.8}
                    />
                    <text
                      x={svgWidth - margin.right + 6}
                      y={y + 3.5}
                      fontSize="11"
                      fill="var(--text-secondary)"
                      style={TABULAR_STYLE}
                    >
                      {isCompareMode
                        ? `${tick > 0 ? '+' : ''}${tick.toFixed(1)}%`
                        : formatAxisMoney(tick, primaryCurrency, safeFx)}
                    </text>
                  </g>
                );
              })}

              {/* Drawdown Shading & Peak-to-Trough Badges */}
              {!isCompareMode &&
                drawdownsOn &&
                drawdowns.map((dd, idx) => {
                  const startIdx = Math.max(
                    0,
                    Math.min(bars.length - 1, dd.peakIndex),
                  );
                  const endIdx = Math.max(
                    startIdx,
                    Math.min(bars.length - 1, dd.troughIndex),
                  );
                  const x1 = xForIndex(startIdx);
                  const x2 = Math.max(x1 + 4, xForIndex(endIdx));
                  const peakY = yForPrice(dd.peakPrice);
                  const troughY = yForPrice(dd.troughPrice);
                  const midX = (x1 + x2) / 2;
                  const badgeY = Math.max(
                    margin.top + 14,
                    Math.min(peakY, troughY) - 6,
                  );
                  const badgeLabel = `▼ ${dd.maxDrawdownPct.toFixed(1)}%`;

                  return (
                    <g key={`${dd.peakDate}-${dd.troughDate}-${idx}`}>
                      <rect
                        x={x1}
                        y={margin.top}
                        width={x2 - x1}
                        height={priceHeight}
                        fill="var(--loss)"
                        fillOpacity={0.11}
                      />
                      <line
                        x1={x1}
                        y1={peakY}
                        x2={x2}
                        y2={troughY}
                        stroke="var(--loss)"
                        strokeWidth={1.4}
                        strokeDasharray="4 3"
                      />
                      <circle cx={x1} cy={peakY} r={3} fill="var(--loss)" />
                      <circle cx={x2} cy={troughY} r={3.5} fill="var(--loss)" />
                      <rect
                        x={Math.max(
                          margin.left,
                          Math.min(svgWidth - margin.right - 68, midX - 32),
                        )}
                        y={badgeY - 12}
                        width={64}
                        height={18}
                        rx={9}
                        fill="var(--bg-canvas)"
                        stroke="var(--loss)"
                        strokeWidth={1}
                      />
                      <text
                        x={Math.max(
                          margin.left + 32,
                          Math.min(svgWidth - margin.right - 36, midX),
                        )}
                        y={badgeY + 0.5}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="600"
                        fill="var(--loss)"
                        style={TABULAR_STYLE}
                      >
                        {badgeLabel}
                      </text>
                    </g>
                  );
                })}

              {/* Price Series (Compare vs Line vs Candlestick) */}
              {isCompareMode ? (
                compareSeriesList.map((series, sIdx) => {
                  const color = COMPARE_COLORS[sIdx % COMPARE_COLORS.length];
                  const pts = series.points.map((pt, i) => ({
                    x: xForIndex(i),
                    y: yForPrice(pt.pctReturn),
                  }));
                  const pathD = buildPolylinePath(pts);
                  return (
                    <path
                      key={series.symbol}
                      d={pathD}
                      fill="none"
                      stroke={color}
                      strokeWidth={series.symbol === symbol ? 2 : 1.75}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      style={
                        reducedMotion
                          ? undefined
                          : { transition: 'opacity 180ms ease' }
                      }
                    />
                  );
                })
              ) : effectiveMode === 'line' ? (
                <>
                  {areaPath && (
                    <path d={areaPath} fill={strokeColor} fillOpacity={0.07} />
                  )}
                  {linePath && (
                    <path
                      d={linePath}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={1.85}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      style={
                        reducedMotion
                          ? undefined
                          : { transition: 'stroke 180ms ease' }
                      }
                    />
                  )}
                </>
              ) : (
                bars.map((bar, i) => {
                  const cx = xForIndex(i);
                  const yHigh = yForPrice(bar.high);
                  const yLow = yForPrice(bar.low);
                  const yOpen = yForPrice(bar.open);
                  const yClose = yForPrice(bar.close);
                  const bullish = bar.close >= bar.open;
                  const color = bullish ? 'var(--gain)' : 'var(--loss)';
                  const bodyTop = Math.min(yOpen, yClose);
                  const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));
                  return (
                    <g key={`${bar.date}-${i}`}>
                      <line
                        x1={cx}
                        x2={cx}
                        y1={yHigh}
                        y2={yLow}
                        stroke={color}
                        strokeWidth={1}
                      />
                      <rect
                        x={cx - candleWidth / 2}
                        y={bodyTop}
                        width={candleWidth}
                        height={bodyHeight}
                        fill={color}
                        rx={1}
                      />
                    </g>
                  );
                })
              )}

              {/* SMA 50 & SMA 200 Overlays */}
              {sma50Path && (
                <path
                  d={sma50Path}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1.5}
                  strokeDasharray="4 2"
                />
              )}
              {sma200Path && (
                <path
                  d={sma200Path}
                  fill="none"
                  stroke="var(--warn)"
                  strokeWidth={1.5}
                  strokeDasharray="6 3"
                />
              )}

              {/* Clickable Circular Catalyst Event Bubbles along Price Curve */}
              {!isCompareMode &&
                catalystsOn &&
                mappedCatalysts.map(({ marker, barIndex, bar }) => {
                  const cx = xForIndex(barIndex);
                  const cy = Math.max(
                    margin.top + 12,
                    yForPrice(bar.high) - 14,
                  );
                  const bubbleStyle = getCatalystBubbleStyle(marker);
                  return (
                    <g
                      key={marker.id}
                      role="button"
                      tabIndex={0}
                      data-testid={`catalyst-marker-${marker.id}`}
                      aria-label={`Catalyst: ${marker.title}`}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveCatalyst(marker);
                        onSelectCatalyst?.(marker);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setActiveCatalyst(marker);
                          onSelectCatalyst?.(marker);
                        }
                      }}
                    >
                      <line
                        x1={cx}
                        x2={cx}
                        y1={cy + 9}
                        y2={yForPrice(bar.close)}
                        stroke={bubbleStyle.fill}
                        strokeWidth={1}
                        strokeDasharray="2 2"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={10}
                        fill={bubbleStyle.fill}
                        stroke={bubbleStyle.stroke}
                        strokeWidth={2}
                      />
                      <text
                        x={cx}
                        y={cy + 3}
                        textAnchor="middle"
                        fontSize="8.5"
                        fontWeight="700"
                        fill="#ffffff"
                        style={TABULAR_STYLE}
                      >
                        {bubbleStyle.shortTag}
                      </text>
                    </g>
                  );
                })}

              {/* Volume Bars Sub-track */}
              {!isCompareMode && (
                <g>
                  <line
                    x1={margin.left}
                    x2={svgWidth - margin.right}
                    y1={volTop}
                    y2={volTop}
                    stroke="var(--border-subtle)"
                    strokeWidth={1}
                  />
                  <text
                    x={svgWidth - margin.right + 6}
                    y={volTop + 12}
                    fontSize="10"
                    fill="var(--text-secondary)"
                    style={TABULAR_STYLE}
                  >
                    {formatVolume(maxVol)}
                  </text>
                  {bars.map((bar, i) => {
                    const cx = xForIndex(i);
                    const barH = Math.max(
                      1,
                      (bar.volume / Math.max(1, maxVol)) * (volHeight - 4),
                    );
                    const bullish = bar.close >= bar.open;
                    const isHovered = hoverIndex === i;
                    return (
                      <rect
                        key={`vol-${bar.date}-${i}`}
                        x={cx - candleWidth / 2}
                        y={volBottom - barH}
                        width={candleWidth}
                        height={barH}
                        rx={1}
                        fill={bullish ? 'var(--gain)' : 'var(--loss)'}
                        fillOpacity={isHovered ? 0.95 : 0.45}
                      />
                    );
                  })}
                </g>
              )}

              {/* X-Axis Labels */}
              {xTickIndices.map((idx) => {
                const labelDate = isCompareMode
                  ? compareSeriesList[0]?.points[idx]?.date
                  : bars[idx]?.date;
                if (!labelDate) return null;
                return (
                  <text
                    key={`xt-${idx}`}
                    x={xForIndex(idx)}
                    y={svgHeight - 6}
                    textAnchor={
                      idx === 0
                        ? 'start'
                        : idx === countForX - 1
                          ? 'end'
                          : 'middle'
                    }
                    fontSize="10.5"
                    fill="var(--text-secondary)"
                    style={TABULAR_STYLE}
                  >
                    {formatAxisDate(labelDate, isIntraday, range === '5D')}
                  </text>
                );
              })}

              {/* Interactive Crosshair */}
              {hoverIndex != null && (
                <g pointerEvents="none">
                  <line
                    x1={xForIndex(hoverIndex)}
                    x2={xForIndex(hoverIndex)}
                    y1={margin.top}
                    y2={isCompareMode ? priceBottom : volBottom}
                    stroke="var(--text-secondary)"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                  {!isCompareMode && bars[hoverIndex] && (
                    <>
                      <line
                        x1={margin.left}
                        x2={svgWidth - margin.right}
                        y1={yForPrice(bars[hoverIndex].close)}
                        y2={yForPrice(bars[hoverIndex].close)}
                        stroke="var(--text-secondary)"
                        strokeWidth={0.8}
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={xForIndex(hoverIndex)}
                        cy={yForPrice(bars[hoverIndex].close)}
                        r={4.5}
                        fill={strokeColor}
                        stroke="var(--bg-canvas)"
                        strokeWidth={2}
                      />
                    </>
                  )}
                </g>
              )}
            </svg>

            {/* Floating Crosshair Tooltip */}
            {hoverIndex != null && (activeHoverBar || isCompareMode) && (
              <div
                className="lg-surface lg-surface-elevated pointer-events-none absolute top-3 z-10 rounded-[18px] px-3.5 py-2.5 text-xs shadow-dock"
                style={{
                  ...TABULAR_STYLE,
                  left:
                    xForIndex(hoverIndex) > svgWidth * 0.55 ? 16 : undefined,
                  right:
                    xForIndex(hoverIndex) <= svgWidth * 0.55 ? 76 : undefined,
                }}
                role="tooltip"
              >
                {!isCompareMode && activeHoverBar ? (
                  <div className="space-y-1">
                    <div className="font-semibold">
                      {formatLongDate(activeHoverBar.date)}
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                      <span className="text-[var(--text-secondary)]">Open</span>
                      <span>
                        {
                          formatDualMoney(
                            activeHoverBar.open,
                            primaryCurrency,
                            safeFx,
                          ).primary
                        }
                      </span>
                      <span className="text-[var(--text-secondary)]">High</span>
                      <span>
                        {
                          formatDualMoney(
                            activeHoverBar.high,
                            primaryCurrency,
                            safeFx,
                          ).primary
                        }
                      </span>
                      <span className="text-[var(--text-secondary)]">Low</span>
                      <span>
                        {
                          formatDualMoney(
                            activeHoverBar.low,
                            primaryCurrency,
                            safeFx,
                          ).primary
                        }
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        Close
                      </span>
                      <span>
                        {
                          formatDualMoney(
                            activeHoverBar.close,
                            primaryCurrency,
                            safeFx,
                          ).primary
                        }{' '}
                        <span className="text-[var(--text-secondary)]">
                          (
                          {
                            formatDualMoney(
                              activeHoverBar.close,
                              primaryCurrency,
                              safeFx,
                            ).secondary
                          }
                          )
                        </span>
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        Volume
                      </span>
                      <span>{formatVolume(activeHoverBar.volume)}</span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="font-semibold">
                      {compareSeriesList[0]?.points[hoverIndex]?.date
                        ? formatLongDate(
                            compareSeriesList[0].points[hoverIndex].date,
                          )
                        : ''}
                    </div>
                    {compareSeriesList.map((s, idx) => {
                      const pt = s.points[hoverIndex];
                      if (!pt) return null;
                      const info = formatSignedPctLabel(pt.pctReturn);
                      return (
                        <div
                          key={s.symbol}
                          className="flex items-center justify-between gap-4"
                        >
                          <span
                            className="font-medium"
                            style={{
                              color:
                                COMPARE_COLORS[idx % COMPARE_COLORS.length],
                            }}
                          >
                            {s.symbol}
                          </span>
                          <span style={{ color: info.color }}>
                            {info.arrow} {info.text}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </GlassVessel>
  );
};
