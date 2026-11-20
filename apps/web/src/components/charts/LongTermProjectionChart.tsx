import React, { useMemo, useRef, useState } from 'react';
import {
  convertUsdToCad,
  type LongTermBandPoint,
  type LongTermProjectionChartProps,
} from '@meridian/shared';
import { AlertCircle, Target, TrendingDown, TrendingUp } from 'lucide-react';
import { formatDualPrice, formatSignedPercent } from '../../lib/format';
import {
  buildBandPath,
  buildPolylinePath,
  ChartSkeleton,
  computeNiceTicks,
  ELEVATED_CARD_STYLE,
  formatAxisMoney,
  formatLongDate,
  scaleLinear,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
  useContainerWidth,
} from './chartUtils';

const DISCLAIMER_FALLBACK = 'Projections are estimates, not financial advice.';

function formatPriceDual(
  usd: number,
  primaryCurrency: 'USD' | 'CAD',
  fxRate: number,
): string {
  const dual = formatDualPrice(usd, fxRate, primaryCurrency);
  return `${dual.primary} (${dual.secondary})`;
}

function actionColor(action: string): string {
  if (
    action === 'Upgraded' ||
    action === 'Target Raised' ||
    action === 'Initiated'
  ) {
    return 'var(--gain)';
  }
  if (action === 'Downgraded' || action === 'Target Lowered') {
    return 'var(--loss)';
  }
  return 'var(--text-secondary)';
}

export const LongTermProjectionChart: React.FC<LongTermProjectionChartProps> = ({
  symbol,
  currentPriceUsd,
  bands,
  analystConsensus,
  primaryCurrency,
  fxRate,
  disclaimer,
  isLoading = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(containerRef, 680);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const safeFx = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1.38;

  // Build ordered timeline starting at Now (0M) + bands sorted by monthsAhead
  const timeline = useMemo(() => {
    const sorted = [...bands].sort((a, b) => a.monthsAhead - b.monthsAhead);
    const anchor: LongTermBandPoint = {
      date: 'Now',
      monthsAhead: 0,
      p10Usd: currentPriceUsd,
      p50Usd: currentPriceUsd,
      p90Usd: currentPriceUsd,
      p10Cad: convertUsdToCad(currentPriceUsd, safeFx),
      p50Cad: convertUsdToCad(currentPriceUsd, safeFx),
      p90Cad: convertUsdToCad(currentPriceUsd, safeFx),
    };
    if (sorted.length > 0 && sorted[0].monthsAhead === 0) {
      return sorted;
    }
    return [anchor, ...sorted];
  }, [bands, currentPriceUsd, safeFx]);

  const milestoneBands = useMemo(() => {
    const targetMonths = [3, 6, 12];
    const picked: LongTermBandPoint[] = [];
    for (const m of targetMonths) {
      const exact = bands.find((b) => b.monthsAhead === m);
      if (exact) {
        picked.push(exact);
      } else if (bands.length > 0) {
        const nearest = [...bands].sort(
          (a, b) => Math.abs(a.monthsAhead - m) - Math.abs(b.monthsAhead - m),
        )[0];
        if (nearest && !picked.some((p) => p.monthsAhead === nearest.monthsAhead)) {
          picked.push(nearest);
        }
      }
    }
    return picked;
  }, [bands]);

  if (isLoading && bands.length === 0) {
    return (
      <ChartSkeleton
        height={340}
        label={`Loading ${symbol} long-term projections`}
      />
    );
  }

  const svgWidth = Math.max(320, width);
  const margin = { top: 22, right: 118, bottom: 28, left: 14 };
  const svgHeight = 270;
  const plotWidth = Math.max(120, svgWidth - margin.left - margin.right);
  const plotBottom = svgHeight - margin.bottom;

  const maxMonth = Math.max(12, ...timeline.map((b) => b.monthsAhead));

  let minUsd = currentPriceUsd > 0 ? currentPriceUsd : Infinity;
  let maxUsd = currentPriceUsd > 0 ? currentPriceUsd : -Infinity;
  for (const pt of timeline) {
    minUsd = Math.min(minUsd, pt.p10Usd, pt.p50Usd, pt.p90Usd);
    maxUsd = Math.max(maxUsd, pt.p10Usd, pt.p50Usd, pt.p90Usd);
  }
  if (analystConsensus) {
    if (analystConsensus.targetLowUsd > 0) {
      minUsd = Math.min(minUsd, analystConsensus.targetLowUsd);
    }
    if (analystConsensus.targetHighUsd > 0) {
      maxUsd = Math.max(maxUsd, analystConsensus.targetHighUsd);
    }
    if (analystConsensus.targetMeanUsd > 0) {
      minUsd = Math.min(minUsd, analystConsensus.targetMeanUsd);
      maxUsd = Math.max(maxUsd, analystConsensus.targetMeanUsd);
    }
  }
  if (!Number.isFinite(minUsd) || !Number.isFinite(maxUsd)) {
    minUsd = 0;
    maxUsd = 100;
  }

  const pad = Math.max(1, (maxUsd - minUsd) * 0.1);
  const yTicks = computeNiceTicks(Math.max(0, minUsd - pad), maxUsd + pad, 5);
  const domainMin = yTicks[0] ?? minUsd;
  const domainMax = yTicks[yTicks.length - 1] ?? maxUsd;

  const xForMonth = (m: number): number =>
    margin.left + (m / maxMonth) * plotWidth;
  const yForUsd = (val: number): number =>
    scaleLinear(val, domainMin, domainMax, plotBottom, margin.top);

  const p90Pts = timeline.map((pt) => ({
    x: xForMonth(pt.monthsAhead),
    y: yForUsd(pt.p90Usd),
  }));
  const p50Pts = timeline.map((pt) => ({
    x: xForMonth(pt.monthsAhead),
    y: yForUsd(pt.p50Usd),
  }));
  const p10Pts = timeline.map((pt) => ({
    x: xForMonth(pt.monthsAhead),
    y: yForUsd(pt.p10Usd),
  }));

  const conePath = buildBandPath(p90Pts, p10Pts);
  const p90Line = buildPolylinePath(p90Pts);
  const p50Line = buildPolylinePath(p50Pts);
  const p10Line = buildPolylinePath(p10Pts);

  const totalRatings = analystConsensus
    ? Math.max(
        1,
        analystConsensus.buyCount +
          analystConsensus.holdCount +
          analystConsensus.sellCount,
      )
    : 1;
  const buyPct = analystConsensus
    ? (analystConsensus.buyCount / totalRatings) * 100
    : 0;
  const holdPct = analystConsensus
    ? (analystConsensus.holdCount / totalRatings) * 100
    : 0;
  const sellPct = analystConsensus
    ? (analystConsensus.sellCount / totalRatings) * 100
    : 0;

  const upsidePct = analystConsensus?.impliedUpsidePct ?? 0;
  const upsidePositive = upsidePct >= 0;
  const analystX = xForMonth(12) + 14;

  const activeBand = hoverIdx != null ? timeline[hoverIdx] : null;

  return (
    <section
      ref={containerRef}
      className="rounded border p-4"
      style={SURFACE_CARD_STYLE}
      aria-label={`${symbol} long-term projections and analyst targets`}
    >
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="rounded-sm border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
                backgroundColor: 'var(--bg-elevated)',
              }}
            >
              3M / 6M / 12M Model &amp; Consensus
            </span>
            <h3 className="text-sm font-semibold">
              Long-Term Percentile Cones (P10 / P50 / P90) vs Analyst Targets
            </h3>
          </div>
          <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
            Model percentile bands plotted directly against Wall Street 12-month Low /
            Avg / High targets on the same scale.
          </p>
        </div>

        {analystConsensus && (
          <div className="flex flex-wrap items-center gap-2" style={TABULAR_STYLE}>
            <span
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold"
              style={{
                ...ELEVATED_CARD_STYLE,
                color:
                  analystConsensus.consensusLabel.includes('Buy')
                    ? 'var(--gain-text, var(--gain))'
                    : analystConsensus.consensusLabel === 'Hold'
                      ? 'var(--warn-text, var(--warn))'
                      : 'var(--loss-text, var(--loss))',
              }}
            >
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              {analystConsensus.consensusLabel} ({analystConsensus.totalAnalysts})
            </span>
            <span
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold"
              style={{
                ...ELEVATED_CARD_STYLE,
                color: upsidePositive
                  ? 'var(--gain-text, var(--gain))'
                  : 'var(--loss-text, var(--loss))',
              }}
            >
              {upsidePositive ? (
                <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {formatSignedPercent(upsidePct, { decimals: 1, withArrow: true })}{' '}
              Implied
            </span>
          </div>
        )}
      </div>

      {/* Unified P10/P50/P90 + Analyst Target SVG */}
      {bands.length === 0 ? (
        <div
          className="flex h-48 items-center justify-center rounded border text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          No long-term projection bands available for {symbol}.
        </div>
      ) : (
        <div className="relative w-full">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="block h-auto w-full select-none"
            role="img"
            aria-label={`${symbol} P10 P50 P90 percentile cone and 12M analyst target comparison chart`}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const relX = ((e.clientX - rect.left) / rect.width) * svgWidth;
              let nearest = 0;
              let bestDist = Infinity;
              timeline.forEach((pt, idx) => {
                const dist = Math.abs(xForMonth(pt.monthsAhead) - relX);
                if (dist < bestDist) {
                  bestDist = dist;
                  nearest = idx;
                }
              });
              setHoverIdx(nearest);
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Horizontal Grid + Price Axis */}
            {yTicks.map((tick) => {
              const y = yForUsd(tick);
              return (
                <g key={tick}>
                  <line
                    x1={margin.left}
                    x2={svgWidth - margin.right + 8}
                    y1={y}
                    y2={y}
                    stroke="var(--border-subtle)"
                    strokeDasharray="2 3"
                    strokeWidth={0.8}
                  />
                  <text
                    x={svgWidth - 4}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10.5"
                    fill="var(--text-secondary)"
                    style={TABULAR_STYLE}
                  >
                    {formatAxisMoney(tick, primaryCurrency, safeFx)}
                  </text>
                </g>
              );
            })}

            {/* Current Price Reference Line */}
            {currentPriceUsd > 0 && (
              <line
                x1={margin.left}
                x2={xForMonth(maxMonth)}
                y1={yForUsd(currentPriceUsd)}
                y2={yForUsd(currentPriceUsd)}
                stroke="var(--text-secondary)"
                strokeOpacity={0.45}
                strokeDasharray="3 3"
                strokeWidth={1}
              />
            )}

            {/* Vertical Horizon Guides (3M, 6M, 12M) */}
            {[0, 3, 6, 12].map((m) => (
              <g key={`horizon-${m}`}>
                <line
                  x1={xForMonth(m)}
                  x2={xForMonth(m)}
                  y1={margin.top}
                  y2={plotBottom}
                  stroke="var(--border-subtle)"
                  strokeWidth={0.8}
                />
                <text
                  x={xForMonth(m)}
                  y={svgHeight - 8}
                  textAnchor={m === 0 ? 'start' : 'middle'}
                  fontSize="10.5"
                  fontWeight="600"
                  fill="var(--text-secondary)"
                  style={TABULAR_STYLE}
                >
                  {m === 0 ? 'Now' : `${m}M`}
                </text>
              </g>
            ))}

            {/* P10-P90 Shaded Percentile Cone */}
            {conePath && (
              <path d={conePath} fill="var(--accent)" fillOpacity={0.14} />
            )}
            {p90Line && (
              <path
                d={p90Line}
                fill="none"
                stroke="var(--gain)"
                strokeWidth={1.6}
                strokeDasharray="4 3"
              />
            )}
            {p10Line && (
              <path
                d={p10Line}
                fill="none"
                stroke="var(--loss)"
                strokeWidth={1.6}
                strokeDasharray="4 3"
              />
            )}
            {p50Line && (
              <path
                d={p50Line}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={2.5}
              />
            )}

            {/* Nodes on P10 / P50 / P90 at milestones */}
            {timeline
              .filter((pt) => pt.monthsAhead > 0)
              .map((pt) => {
                const cx = xForMonth(pt.monthsAhead);
                return (
                  <g key={`pt-${pt.monthsAhead}`}>
                    <circle cx={cx} cy={yForUsd(pt.p90Usd)} r={3} fill="var(--gain)" />
                    <circle cx={cx} cy={yForUsd(pt.p50Usd)} r={3.5} fill="var(--accent)" />
                    <circle cx={cx} cy={yForUsd(pt.p10Usd)} r={3} fill="var(--loss)" />
                  </g>
                );
              })}

            {/* Right-edge P90 / P50 / P10 labels */}
            {timeline.length > 0 && (() => {
              const last = timeline[timeline.length - 1];
              const lx = xForMonth(last.monthsAhead) - 4;
              return (
                <g style={TABULAR_STYLE} fontSize="10" fontWeight="600">
                  <text
                    x={lx}
                    y={yForUsd(last.p90Usd) - 6}
                    textAnchor="end"
                    fill="var(--gain)"
                  >
                    P90
                  </text>
                  <text
                    x={lx}
                    y={yForUsd(last.p50Usd) - 6}
                    textAnchor="end"
                    fill="var(--accent)"
                  >
                    P50
                  </text>
                  <text
                    x={lx}
                    y={yForUsd(last.p10Usd) + 12}
                    textAnchor="end"
                    fill="var(--loss)"
                  >
                    P10
                  </text>
                </g>
              );
            })()}

            {/* Analyst 12M Low / Average / High Target Whisker on SAME Y-Axis */}
            {analystConsensus && (
              <g aria-label="Wall Street 12M analyst target range">
                <line
                  x1={analystX}
                  x2={analystX}
                  y1={yForUsd(analystConsensus.targetHighUsd)}
                  y2={yForUsd(analystConsensus.targetLowUsd)}
                  stroke="var(--warn)"
                  strokeWidth={2.2}
                />
                {/* High */}
                <circle
                  cx={analystX}
                  cy={yForUsd(analystConsensus.targetHighUsd)}
                  r={4}
                  fill="var(--gain)"
                  stroke="var(--bg-surface)"
                  strokeWidth={1.5}
                />
                <text
                  x={analystX + 7}
                  y={yForUsd(analystConsensus.targetHighUsd) + 3}
                  fontSize="10"
                  fill="var(--gain)"
                  style={TABULAR_STYLE}
                >
                  High {formatAxisMoney(analystConsensus.targetHighUsd, primaryCurrency, safeFx)}
                </text>

                {/* Avg / Mean */}
                <polygon
                  points={`${analystX},${yForUsd(analystConsensus.targetMeanUsd) - 5} ${analystX + 5},${yForUsd(analystConsensus.targetMeanUsd)} ${analystX},${yForUsd(analystConsensus.targetMeanUsd) + 5} ${analystX - 5},${yForUsd(analystConsensus.targetMeanUsd)}`}
                  fill="var(--warn)"
                />
                <text
                  x={analystX + 7}
                  y={yForUsd(analystConsensus.targetMeanUsd) + 3}
                  fontSize="10"
                  fontWeight="700"
                  fill="var(--warn)"
                  style={TABULAR_STYLE}
                >
                  Avg {formatAxisMoney(analystConsensus.targetMeanUsd, primaryCurrency, safeFx)}
                </text>

                {/* Low */}
                <circle
                  cx={analystX}
                  cy={yForUsd(analystConsensus.targetLowUsd)}
                  r={4}
                  fill="var(--loss)"
                  stroke="var(--bg-surface)"
                  strokeWidth={1.5}
                />
                <text
                  x={analystX + 7}
                  y={yForUsd(analystConsensus.targetLowUsd) + 3}
                  fontSize="10"
                  fill="var(--loss)"
                  style={TABULAR_STYLE}
                >
                  Low {formatAxisMoney(analystConsensus.targetLowUsd, primaryCurrency, safeFx)}
                </text>
              </g>
            )}

            {/* Hover Guide */}
            {activeBand && (
              <line
                x1={xForMonth(activeBand.monthsAhead)}
                x2={xForMonth(activeBand.monthsAhead)}
                y1={margin.top}
                y2={plotBottom}
                stroke="var(--text-secondary)"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
            )}
          </svg>

          {activeBand && (
            <div
              className="pointer-events-none absolute left-3 top-2 z-10 rounded border px-3 py-2 text-xs"
              style={{
                ...ELEVATED_CARD_STYLE,
                ...TABULAR_STYLE,
                borderColor: 'var(--border-strong)',
                boxShadow: 'var(--shadow-overlay)',
              }}
              role="tooltip"
            >
              <div className="font-semibold">
                {activeBand.monthsAhead === 0
                  ? 'Current Price'
                  : `${activeBand.monthsAhead}M Horizon (${activeBand.date})`}
              </div>
              <div className="mt-1 space-y-0.5">
                <div style={{ color: 'var(--gain-text, var(--gain))' }}>
                  P90: {formatPriceDual(activeBand.p90Usd, primaryCurrency, safeFx)}
                </div>
                <div style={{ color: 'var(--accent)' }}>
                  P50: {formatPriceDual(activeBand.p50Usd, primaryCurrency, safeFx)}
                </div>
                <div style={{ color: 'var(--loss-text, var(--loss))' }}>
                  P10: {formatPriceDual(activeBand.p10Usd, primaryCurrency, safeFx)}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Horizon Milestone Summary Cards (3M / 6M / 12M) */}
      {milestoneBands.length > 0 && (
        <div
          className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3"
          style={TABULAR_STYLE}
        >
          {milestoneBands.map((b) => (
            <div
              key={b.monthsAhead}
              className="rounded border px-3 py-2 text-xs"
              style={ELEVATED_CARD_STYLE}
            >
              <div className="flex items-center justify-between font-semibold">
                <span>{b.monthsAhead}M Model Cone</span>
                <span style={{ color: 'var(--text-secondary)' }}>{b.date}</span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-1 text-[11px]">
                <div>
                  <span style={{ color: 'var(--loss-text, var(--loss))' }}>P10</span>
                  <div className="font-medium">
                    {formatAxisMoney(b.p10Usd, primaryCurrency, safeFx)}
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--accent)' }}>P50</span>
                  <div className="font-semibold">
                    {formatAxisMoney(b.p50Usd, primaryCurrency, safeFx)}
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--gain-text, var(--gain))' }}>P90</span>
                  <div className="font-medium">
                    {formatAxisMoney(b.p90Usd, primaryCurrency, safeFx)}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Buy / Hold / Sell Distribution + Recent Rating Changes */}
      {analystConsensus && (
        <div
          className="mt-4 grid gap-4 border-t pt-3 lg:grid-cols-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Buy / Hold / Sell Stacked Bar */}
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold">
                Analyst Rating Distribution ({analystConsensus.totalAnalysts} Analysts)
              </span>
              <span style={{ color: 'var(--text-secondary)', ...TABULAR_STYLE }}>
                Avg Target: {formatPriceDual(analystConsensus.targetMeanUsd, primaryCurrency, safeFx)}
              </span>
            </div>
            <div
              className="flex h-3 w-full overflow-hidden rounded-sm border"
              style={{ borderColor: 'var(--border-subtle)' }}
              aria-label={`Buy ${analystConsensus.buyCount}, Hold ${analystConsensus.holdCount}, Sell ${analystConsensus.sellCount}`}
            >
              <div
                style={{ width: `${buyPct}%`, backgroundColor: 'var(--gain)' }}
                title={`Buy: ${analystConsensus.buyCount}`}
              />
              <div
                style={{ width: `${holdPct}%`, backgroundColor: 'var(--warn)' }}
                title={`Hold: ${analystConsensus.holdCount}`}
              />
              <div
                style={{ width: `${sellPct}%`, backgroundColor: 'var(--loss)' }}
                title={`Sell: ${analystConsensus.sellCount}`}
              />
            </div>
            <div
              className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              style={TABULAR_STYLE}
            >
              <span style={{ color: 'var(--gain-text, var(--gain))' }}>
                ▲ Buy: {analystConsensus.buyCount} ({buyPct.toFixed(0)}%)
              </span>
              <span style={{ color: 'var(--warn-text, var(--warn))' }}>
                — Hold: {analystConsensus.holdCount} ({holdPct.toFixed(0)}%)
              </span>
              <span style={{ color: 'var(--loss-text, var(--loss))' }}>
                ▼ Sell: {analystConsensus.sellCount} ({sellPct.toFixed(0)}%)
              </span>
            </div>
          </div>

          {/* Recent Analyst Rating Changes */}
          <div>
            <div className="mb-2 text-xs font-semibold">
              Recent Analyst Rating Changes
            </div>
            {analystConsensus.recentChanges.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                No recent rating changes recorded.
              </p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {analystConsensus.recentChanges.slice(0, 5).map((chg) => (
                  <li
                    key={chg.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5"
                    style={ELEVATED_CARD_STYLE}
                  >
                    <div className="min-w-0">
                      <span className="font-semibold">{chg.firm}</span>{' '}
                      <span
                        className="font-medium"
                        style={{ color: actionColor(chg.action) }}
                      >
                        · {chg.action}
                      </span>{' '}
                      <span style={{ color: 'var(--text-secondary)' }}>
                        ({chg.ratingFrom ? `${chg.ratingFrom} → ` : ''}
                        {chg.ratingTo})
                      </span>
                    </div>
                    <div
                      className="flex items-center gap-2"
                      style={TABULAR_STYLE}
                    >
                      {chg.priceTargetUsd != null && (
                        <span className="font-semibold">
                          PT {formatAxisMoney(chg.priceTargetUsd, primaryCurrency, safeFx)}
                        </span>
                      )}
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {formatLongDate(chg.date)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Mandatory Disclaimer */}
      <p
        className="mt-3 flex items-center gap-1.5 border-t pt-2.5 text-[11px]"
        style={{
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{disclaimer || DISCLAIMER_FALLBACK}</span>
      </p>
    </section>
  );
};
