import React, { useMemo, useRef, useState } from 'react';
import type {
  CatalystMarker,
  ShortTermTrajectoryChartProps,
} from '@meridian/shared';
import {
  AlertCircle,
  ExternalLink,
  Newspaper,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  formatDualPrice,
  formatSignedPercent,
} from '../../lib/format';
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

function sentimentStyle(sentiment: 'bullish' | 'neutral' | 'bearish'): {
  color: string;
  arrow: string;
  label: string;
} {
  if (sentiment === 'bullish') {
    return { color: 'var(--gain)', arrow: '▲', label: 'Bullish' };
  }
  if (sentiment === 'bearish') {
    return { color: 'var(--loss)', arrow: '▼', label: 'Bearish' };
  }
  return { color: 'var(--warn)', arrow: '—', label: 'Neutral' };
}

export const ShortTermTrajectoryChart: React.FC<ShortTermTrajectoryChartProps> = ({
  symbol,
  trajectory,
  primaryCurrency,
  fxRate,
  disclaimer,
  onSelectCatalyst,
  isLoading = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(containerRef, 620);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [activeCatalystId, setActiveCatalystId] = useState<string | null>(null);

  const safeFx = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1.38;
  const points = trajectory?.points ?? [];
  const catalysts = trajectory?.catalysts ?? [];

  const splitIndex = useMemo(() => {
    let lastHist = -1;
    points.forEach((p, idx) => {
      if (p.isHistorical) lastHist = idx;
    });
    return lastHist;
  }, [points]);

  // Map each catalyst to an index along the timeline
  const catalystPlacements = useMemo(() => {
    if (points.length === 0 || catalysts.length === 0) return [];
    return catalysts.map((cat, idx) => {
      const catDate = Date.parse(cat.date);
      let bestIdx = Math.min(points.length - 1, Math.max(0, idx));
      if (Number.isFinite(catDate)) {
        let minDiff = Infinity;
        points.forEach((pt, pIdx) => {
          const ptDate = Date.parse(pt.timestamp || pt.label);
          if (Number.isFinite(ptDate)) {
            const diff = Math.abs(ptDate - catDate);
            if (diff < minDiff) {
              minDiff = diff;
              bestIdx = pIdx;
            }
          }
        });
      }
      return { catalyst: cat, pointIndex: bestIdx };
    });
  }, [points, catalysts]);

  const svgWidth = Math.max(300, width);
  const margin = { top: 24, right: 62, bottom: 28, left: 12 };
  const svgHeight = 250;
  const plotWidth = Math.max(120, svgWidth - margin.left - margin.right);
  const plotBottom = svgHeight - margin.bottom;

  // Select evenly spaced X-axis labels while guaranteeing minimum horizontal clearance
  // so adjacent/final labels (e.g. "D4 +4h" and "Day 5") never overlap.
  const xTickIndices = useMemo(() => {
    const count = points.length;
    if (count === 0) return [];
    if (count === 1) return [0];

    const lastIdx = count - 1;
    const minLabelGapPx = 62;
    const xAt = (idx: number) =>
      margin.left + (idx / lastIdx) * plotWidth;

    const firstX = xAt(0);
    const lastX = xAt(lastIdx);
    const step = Math.max(1, Math.ceil(count / 6));
    const chosen: number[] = [0];
    let prevX = firstX;

    for (let idx = step; idx < lastIdx; idx += step) {
      const cx = xAt(idx);
      if (cx - prevX >= minLabelGapPx && lastX - cx >= minLabelGapPx) {
        chosen.push(idx);
        prevX = cx;
      }
    }

    if (lastX - firstX >= 28 || chosen.length === 1) {
      chosen.push(lastIdx);
    }
    return chosen;
  }, [points.length, margin.left, plotWidth]);

  if (isLoading && !trajectory) {
    return (
      <ChartSkeleton
        height={290}
        label={`Loading ${symbol} short-term trajectory`}
      />
    );
  }

  let minUsd = Infinity;
  let maxUsd = -Infinity;
  for (const pt of points) {
    minUsd = Math.min(minUsd, pt.lowerBandUsd, pt.projectedPriceUsd);
    maxUsd = Math.max(maxUsd, pt.upperBandUsd, pt.projectedPriceUsd);
  }
  if (!Number.isFinite(minUsd) || !Number.isFinite(maxUsd)) {
    minUsd = 0;
    maxUsd = 100;
  }
  const pad = Math.max(0.5, (maxUsd - minUsd) * 0.12);
  const yTicks = computeNiceTicks(Math.max(0, minUsd - pad), maxUsd + pad, 5);
  const domainMin = yTicks[0] ?? minUsd;
  const domainMax = yTicks[yTicks.length - 1] ?? maxUsd;

  const xForIdx = (idx: number): number => {
    if (points.length <= 1) return margin.left + plotWidth / 2;
    return margin.left + (idx / (points.length - 1)) * plotWidth;
  };
  const yForUsd = (val: number): number =>
    scaleLinear(val, domainMin, domainMax, plotBottom, margin.top);

  const dirStyle = sentimentStyle(trajectory?.direction ?? 'neutral');
  const expectedMove = trajectory?.expectedMovePct ?? 0;

  const historicalPts = points
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => p.isHistorical)
    .map(({ p, idx }) => ({ x: xForIdx(idx), y: yForUsd(p.projectedPriceUsd) }));

  const forwardPointsSlice = points
    .map((p, idx) => ({ p, idx }))
    .filter(({ p, idx }) => !p.isHistorical || idx === splitIndex);

  const forwardLinePts = forwardPointsSlice.map(({ p, idx }) => ({
    x: xForIdx(idx),
    y: yForUsd(p.projectedPriceUsd),
  }));
  const forwardUpperPts = forwardPointsSlice.map(({ p, idx }) => ({
    x: xForIdx(idx),
    y: yForUsd(p.upperBandUsd),
  }));
  const forwardLowerPts = forwardPointsSlice.map(({ p, idx }) => ({
    x: xForIdx(idx),
    y: yForUsd(p.lowerBandUsd),
  }));

  const histPath = buildPolylinePath(historicalPts);
  const forwardPath = buildPolylinePath(forwardLinePts);
  const conePath = buildBandPath(forwardUpperPts, forwardLowerPts);
  const upperEdgePath = buildPolylinePath(forwardUpperPts);
  const lowerEdgePath = buildPolylinePath(forwardLowerPts);

  const handleCatalystActivate = (cat: CatalystMarker) => {
    setActiveCatalystId(cat.id);
    onSelectCatalyst?.(cat);
  };

  const activePoint = hoverIdx != null ? points[hoverIdx] : null;
  const activeMoney = (usd: number) => {
    const dual = formatDualPrice(usd, safeFx, primaryCurrency);
    return { primary: dual.primary, secondary: dual.secondary };
  };

  return (
    <section
      ref={containerRef}
      className="rounded border border-dashed p-4"
      style={{
        ...SURFACE_CARD_STYLE,
        borderColor: 'var(--accent)',
      }}
      aria-label={`${symbol} short-term news and momentum trajectory`}
    >
      {/* Distinct Forward Estimate Header */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="rounded-sm border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
              style={{
                borderColor: 'var(--accent)',
                color: 'var(--accent)',
                backgroundColor: 'var(--bg-elevated)',
              }}
            >
              Forward Estimate
            </span>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Short-Term News &amp; Momentum Trajectory — Forward Estimate
            </h3>
          </div>
          {trajectory?.driversSummary && (
            <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {trajectory.driversSummary}
            </p>
          )}
        </div>

        {trajectory && (
          <div className="flex flex-wrap items-center gap-2" style={TABULAR_STYLE}>
            <span
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold"
              style={{
                ...ELEVATED_CARD_STYLE,
                color: dirStyle.color,
              }}
            >
              {trajectory.direction === 'bullish' ? (
                <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : trajectory.direction === 'bearish' ? (
                <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : null}
              {formatSignedPercent(expectedMove, { withArrow: true })} (
              {trajectory.horizonDays}D)
            </span>
            <span
              className="rounded border px-2.5 py-1 text-xs"
              style={{ ...ELEVATED_CARD_STYLE, color: 'var(--text-secondary)' }}
            >
              Momentum:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {trajectory.momentumScore > 0 ? '+' : ''}
                {trajectory.momentumScore.toFixed(2)}
              </strong>
            </span>
          </div>
        )}
      </div>

      {/* Trajectory SVG */}
      {points.length === 0 ? (
        <div
          className="flex h-48 items-center justify-center rounded border text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          No short-term trajectory points available for {symbol}.
        </div>
      ) : (
        <div className="relative w-full">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="block h-auto w-full select-none"
            role="img"
            aria-label={`${symbol} forward short-term trajectory with confidence cone`}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const relX = ((e.clientX - rect.left) / rect.width) * svgWidth;
              const ratio = (relX - margin.left) / plotWidth;
              const idx = Math.round(
                Math.max(0, Math.min(1, ratio)) * Math.max(0, points.length - 1),
              );
              setHoverIdx(idx);
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Grid + Y Axis */}
            {yTicks.map((tick) => {
              const y = yForUsd(tick);
              return (
                <g key={tick}>
                  <line
                    x1={margin.left}
                    x2={svgWidth - margin.right}
                    y1={y}
                    y2={y}
                    stroke="var(--border-subtle)"
                    strokeDasharray="2 3"
                    strokeWidth={0.8}
                  />
                  <text
                    x={svgWidth - margin.right + 6}
                    y={y + 3.5}
                    fontSize="11"
                    fill="var(--text-secondary)"
                    style={TABULAR_STYLE}
                  >
                    {formatAxisMoney(tick, primaryCurrency, safeFx)}
                  </text>
                </g>
              );
            })}

            {/* Now Divider between historical & forward estimate */}
            {splitIndex >= 0 && splitIndex < points.length - 1 && (
              <g>
                <line
                  x1={xForIdx(splitIndex)}
                  x2={xForIdx(splitIndex)}
                  y1={margin.top}
                  y2={plotBottom}
                  stroke="var(--text-secondary)"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                />
                <text
                  x={xForIdx(splitIndex) + 4}
                  y={margin.top + 10}
                  fontSize="10"
                  fontWeight="600"
                  fill="var(--text-secondary)"
                >
                  NOW
                </text>
              </g>
            )}

            {/* Shaded Confidence Cone */}
            {conePath && (
              <path d={conePath} fill="var(--accent)" fillOpacity={0.14} />
            )}
            {upperEdgePath && (
              <path
                d={upperEdgePath}
                fill="none"
                stroke="var(--accent)"
                strokeOpacity={0.45}
                strokeWidth={1}
                strokeDasharray="2 3"
              />
            )}
            {lowerEdgePath && (
              <path
                d={lowerEdgePath}
                fill="none"
                stroke="var(--accent)"
                strokeOpacity={0.45}
                strokeWidth={1}
                strokeDasharray="2 3"
              />
            )}

            {/* Historical Anchor + Forward Dashed Trajectory */}
            {histPath && (
              <path
                d={histPath}
                fill="none"
                stroke="var(--text-secondary)"
                strokeWidth={2}
              />
            )}
            {forwardPath && (
              <path
                d={forwardPath}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={2.4}
                strokeDasharray="6 3"
                strokeLinecap="round"
              />
            )}

            {/* Point dots */}
            {points.map((pt, idx) => (
              <circle
                key={`${pt.label}-${idx}`}
                cx={xForIdx(idx)}
                cy={yForUsd(pt.projectedPriceUsd)}
                r={hoverIdx === idx ? 4.5 : pt.isHistorical ? 2.5 : 3}
                fill={pt.isHistorical ? 'var(--text-secondary)' : 'var(--accent)'}
              />
            ))}

            {/* Clickable Catalyst Pins on SVG */}
            {catalystPlacements.map(({ catalyst, pointIndex }) => {
              const pt = points[pointIndex];
              if (!pt) return null;
              const cx = xForIdx(pointIndex);
              const cy = yForUsd(pt.projectedPriceUsd);
              const sInfo = sentimentStyle(catalyst.sentiment);
              const selected = activeCatalystId === catalyst.id;
              return (
                <g
                  key={catalyst.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Catalyst: ${catalyst.label} (${catalyst.impactTag})`}
                  onClick={() => handleCatalystActivate(catalyst)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleCatalystActivate(catalyst);
                    }
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <line
                    x1={cx}
                    x2={cx}
                    y1={cy}
                    y2={Math.max(margin.top + 12, cy - 22)}
                    stroke={sInfo.color}
                    strokeWidth={1.4}
                  />
                  <circle
                    cx={cx}
                    cy={Math.max(margin.top + 10, cy - 24)}
                    r={selected ? 8 : 6.5}
                    fill={sInfo.color}
                    stroke="var(--bg-surface)"
                    strokeWidth={2}
                  />
                </g>
              );
            })}

            {/* X-axis labels */}
            {xTickIndices.map((idx) => {
              const pt = points[idx];
              if (!pt) return null;
              return (
                <text
                  key={`stx-${idx}`}
                  x={xForIdx(idx)}
                  y={svgHeight - 8}
                  textAnchor={
                    idx === 0
                      ? 'start'
                      : idx === points.length - 1
                        ? 'end'
                        : 'middle'
                  }
                  fontSize="10.5"
                  fill="var(--text-secondary)"
                  style={TABULAR_STYLE}
                >
                  {pt.label}
                </text>
              );
            })}

            {/* Hover crosshair */}
            {hoverIdx != null && points[hoverIdx] && (
              <line
                x1={xForIdx(hoverIdx)}
                x2={xForIdx(hoverIdx)}
                y1={margin.top}
                y2={plotBottom}
                stroke="var(--text-secondary)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            )}
          </svg>

          {/* Hover Tooltip */}
          {activePoint && hoverIdx != null && (
            <div
              className="pointer-events-none absolute top-2 z-10 rounded border px-3 py-2 text-xs"
              style={{
                ...ELEVATED_CARD_STYLE,
                ...TABULAR_STYLE,
                borderColor: 'var(--border-strong)',
                boxShadow: 'var(--shadow-overlay)',
                left: xForIdx(hoverIdx) > svgWidth * 0.55 ? 12 : undefined,
                right: xForIdx(hoverIdx) <= svgWidth * 0.55 ? 72 : undefined,
              }}
              role="tooltip"
            >
              <div className="font-semibold">
                {activePoint.label}{' '}
                {activePoint.isHistorical ? '(Anchor)' : '(Projected)'}
              </div>
              <div className="mt-1 space-y-0.5">
                <div>
                  Target: <strong>{activeMoney(activePoint.projectedPriceUsd).primary}</strong>{' '}
                  <span style={{ color: 'var(--text-secondary)' }}>
                    ({activeMoney(activePoint.projectedPriceUsd).secondary})
                  </span>
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  Band: {activeMoney(activePoint.lowerBandUsd).primary} –{' '}
                  {activeMoney(activePoint.upperBandUsd).primary}
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  Confidence: {(activePoint.confidence * 100).toFixed(0)}%
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Clickable News Catalyst Marker Strip */}
      {catalysts.length > 0 && (
        <div className="mt-3 space-y-1.5">
          <div
            className="flex items-center gap-1.5 text-xs font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Newspaper className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Catalyst Drivers (tap to open article)</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {catalysts.map((cat) => {
              const sInfo = sentimentStyle(cat.sentiment);
              const selected = activeCatalystId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleCatalystActivate(cat)}
                  className="flex min-h-[48px] items-start justify-between gap-2 rounded border p-2.5 text-left text-xs transition-colors"
                  style={{
                    ...ELEVATED_CARD_STYLE,
                    borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          color: sInfo.color,
                          ...TABULAR_STYLE,
                        }}
                      >
                        {sInfo.arrow} {cat.impactTag}
                      </span>
                      <span style={{ color: 'var(--text-secondary)', ...TABULAR_STYLE }}>
                        {formatLongDate(cat.date)}
                      </span>
                    </div>
                    <div
                      className="mt-1 line-clamp-2 font-medium"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {cat.articleTitle || cat.label}
                    </div>
                  </div>
                  <ExternalLink
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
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
