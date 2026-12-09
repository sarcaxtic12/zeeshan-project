import React, { useRef, useState } from 'react';
import type { SentimentLabel, SentimentPanelProps } from '@meridian/shared';
import { tryConvertUsdToCad } from '@meridian/shared';
import {
  AlertCircle,
  MessageSquare,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  SurfaceTile,
  cn,
  uxRadius,
  uxSurface,
} from '../../design-system';
import { GlassBadge, GlassVessel } from '../glass';
import {
  formatCurrency,
  formatDualPrice,
  formatSignedPercent,
  formatVolume,
} from '../../lib/format';
import {
  buildPolylinePath,
  ChartSkeleton,
  computeNiceTicks,
  formatAxisDate,
  formatAxisMoney,
  formatLongDate,
  scaleLinear,
  TABULAR_STYLE,
  useContainerWidth,
} from './chartUtils';

const DISCLAIMER_FALLBACK = 'Projections are estimates, not financial advice.';

function labelMeta(label: SentimentLabel): {
  color: string;
  arrow: string;
  text: string;
} {
  if (label === 'bullish') {
    return { color: 'var(--gain)', arrow: '▲', text: 'Bullish' };
  }
  if (label === 'bearish') {
    return { color: 'var(--loss)', arrow: '▼', text: 'Bearish' };
  }
  return { color: 'var(--warn)', arrow: '—', text: 'Neutral' };
}

function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  angleDeg: number,
): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy - radius * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  radius: number,
  startAngleDeg: number,
  endAngleDeg: number,
): string {
  const start = polarToCartesian(cx, cy, radius, startAngleDeg);
  const end = polarToCartesian(cx, cy, radius, endAngleDeg);
  const largeArc = Math.abs(endAngleDeg - startAngleDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export type ExtendedSentimentPanelProps = Omit<
  SentimentPanelProps,
  'fxRate'
> & {
  fxRate?: number | null;
};

export const SentimentPanel: React.FC<ExtendedSentimentPanelProps> = ({
  symbol,
  sentiment,
  primaryCurrency = 'USD',
  fxRate = null,
  isLoading = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(containerRef, 680);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const safeFx =
    typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0
      ? fxRate
      : null;

  if (isLoading && !sentiment) {
    return (
      <ChartSkeleton
        height={360}
        label={`Loading ${symbol} sentiment analytics`}
      />
    );
  }

  if (!sentiment) {
    return (
      <GlassVessel as="section" className="text-xs">
        <div ref={containerRef}>
          <p className="text-[var(--text-secondary)]">
            No sentiment data available for {symbol}.
          </p>
          <p className="mt-3 flex items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-xs text-[var(--text-secondary)]">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{DISCLAIMER_FALLBACK}</span>
          </p>
        </div>
      </GlassVessel>
    );
  }

  const clampedScore = Math.max(-1, Math.min(1, sentiment.overallScore));
  const needleAngle = 90 - clampedScore * 90;
  const needleTip = polarToCartesian(110, 108, 66, needleAngle);
  const overallMeta = labelMeta(sentiment.overallLabel);

  const timeline = sentiment.timeline ?? [];
  const chartWidth = Math.max(300, width > 720 ? width * 0.62 : width - 32);
  const chartHeight = 210;
  const margin = { top: 18, right: 56, bottom: 26, left: 44 };
  const plotWidth = Math.max(100, chartWidth - margin.left - margin.right);
  const plotBottom = chartHeight - margin.bottom;

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const pt of timeline) {
    if (pt.priceUsd < minPrice) minPrice = pt.priceUsd;
    if (pt.priceUsd > maxPrice) maxPrice = pt.priceUsd;
  }
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) {
    minPrice = 0;
    maxPrice = 100;
  }
  const pricePad = Math.max(0.5, (maxPrice - minPrice) * 0.12);
  const priceTicks = computeNiceTicks(
    Math.max(0, minPrice - pricePad),
    maxPrice + pricePad,
    4,
  );
  const pMin = priceTicks[0] ?? minPrice;
  const pMax = priceTicks[priceTicks.length - 1] ?? maxPrice;

  const xForIdx = (idx: number): number => {
    if (timeline.length <= 1) return margin.left + plotWidth / 2;
    return margin.left + (idx / (timeline.length - 1)) * plotWidth;
  };
  const yForSent = (score: number): number =>
    scaleLinear(
      Math.max(-1, Math.min(1, score)),
      -1,
      1,
      plotBottom,
      margin.top,
    );
  const yForPrice = (usd: number): number =>
    scaleLinear(usd, pMin, pMax, plotBottom, margin.top);

  const sentPath = buildPolylinePath(
    timeline.map((pt, i) => ({
      x: xForIdx(i),
      y: yForSent(pt.sentimentScore),
    })),
  );
  const pricePath = buildPolylinePath(
    timeline.map((pt, i) => ({ x: xForIdx(i), y: yForPrice(pt.priceUsd) })),
  );

  const activePoint = hoverIdx != null ? timeline[hoverIdx] : null;

  return (
    <GlassVessel
      as="section"
      aria-label={`${symbol} public and market sentiment panel`}
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              News &amp; Market Sentiment
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Measured from verified news articles and major company events
            </p>
          </div>

          <div
            className="flex flex-wrap items-center gap-2 text-xs"
            style={TABULAR_STYLE}
          >
            {sentiment.provenance && (
              <GlassBadge
                variant="provenance"
                value={sentiment.provenance}
                size="xs"
              />
            )}
            <span
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 py-1 font-semibold"
              style={{ color: overallMeta.color }}
            >
              {overallMeta.arrow} {overallMeta.text} (
              {clampedScore >= 0 ? '+' : ''}
              {clampedScore.toFixed(2)})
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 py-1 text-[var(--text-secondary)]">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {sentiment.mentionCount24h.toLocaleString()} mentions (24h)
            </span>
          </div>
        </div>
      }
      footer={
        <p className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{sentiment.disclaimer || DISCLAIMER_FALLBACK}</span>
        </p>
      }
    >
      <div ref={containerRef}>
        {/* Top Grid: Gauge + Dual-Axis Sentiment vs Price Chart */}
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Semicircular Arc Sentiment Gauge */}
          <div
            className={cn(
              'lg-reading-well flex flex-col items-center justify-center p-3.5 lg:col-span-4',
              uxRadius('well'),
            )}
          >
            <svg
              viewBox="0 0 220 130"
              className="h-auto w-full max-w-[230px] select-none"
              role="img"
              aria-label={`Sentiment gauge: ${overallMeta.text} (${clampedScore.toFixed(2)})`}
            >
              <path
                d={describeArc(110, 108, 78, 180, 120)}
                fill="none"
                stroke="var(--loss)"
                strokeWidth={14}
                strokeLinecap="round"
                strokeOpacity={0.85}
              />
              <path
                d={describeArc(110, 108, 78, 120, 60)}
                fill="none"
                stroke="var(--warn)"
                strokeWidth={14}
                strokeLinecap="butt"
                strokeOpacity={0.85}
              />
              <path
                d={describeArc(110, 108, 78, 60, 0)}
                fill="none"
                stroke="var(--gain)"
                strokeWidth={14}
                strokeLinecap="round"
                strokeOpacity={0.85}
              />

              <line
                x1={110}
                y1={108}
                x2={needleTip.x}
                y2={needleTip.y}
                stroke="var(--text-primary)"
                strokeWidth={2.5}
                strokeLinecap="round"
              />
              <circle cx={110} cy={108} r={5} fill="var(--text-primary)" />

              <text
                x={22}
                y={124}
                fontSize="10"
                fontWeight="600"
                fill="var(--loss)"
              >
                ▼ Bearish
              </text>
              <text
                x={110}
                y={18}
                textAnchor="middle"
                fontSize="10"
                fill="var(--text-secondary)"
              >
                Neutral
              </text>
              <text
                x={198}
                y={124}
                textAnchor="end"
                fontSize="10"
                fontWeight="600"
                fill="var(--gain)"
              >
                Bullish ▲
              </text>
            </svg>

            <div className="mt-1 text-center" style={TABULAR_STYLE}>
              <div
                className="text-lg font-bold"
                style={{ color: overallMeta.color }}
              >
                {overallMeta.arrow} {clampedScore >= 0 ? '+' : ''}
                {clampedScore.toFixed(2)}
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                Confidence: {(sentiment.confidence * 100).toFixed(0)}%
              </div>
            </div>
          </div>

          {/* Dual-Axis Sentiment Overlaid on Price SVG */}
          <div
            className={cn(
              'lg-reading-well relative p-3.5 lg:col-span-8',
              uxRadius('well'),
            )}
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold">Sentiment vs. Price</span>
              <div className="flex items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                  <span className="h-0.5 w-3 bg-[var(--accent)]" />
                  Sentiment (-1 to +1)
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--gain-text)]">
                  <span className="h-0.5 w-3 bg-[var(--gain)]" />
                  Price ({primaryCurrency})
                </span>
              </div>
            </div>

            {timeline.length === 0 ? (
              <div className="flex h-40 items-center justify-center text-xs text-[var(--text-secondary)]">
                No sentiment timeline history available.
              </div>
            ) : (
              <div className="relative w-full">
                <svg
                  viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                  className="block h-auto w-full select-none"
                  role="img"
                  aria-label={`${symbol} sentiment score and price dual-axis chart`}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const relX =
                      ((e.clientX - rect.left) / rect.width) * chartWidth;
                    const ratio = (relX - margin.left) / plotWidth;
                    const idx = Math.round(
                      Math.max(0, Math.min(1, ratio)) *
                        Math.max(0, timeline.length - 1),
                    );
                    setHoverIdx(idx);
                  }}
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  {[-1, -0.5, 0, 0.5, 1].map((sTick) => {
                    const y = yForSent(sTick);
                    return (
                      <g key={`sent-${sTick}`}>
                        <line
                          x1={margin.left}
                          x2={chartWidth - margin.right}
                          y1={y}
                          y2={y}
                          stroke="var(--border-subtle)"
                          strokeDasharray={sTick === 0 ? undefined : '2 3'}
                          strokeWidth={sTick === 0 ? 1.1 : 0.7}
                        />
                        <text
                          x={margin.left - 6}
                          y={y + 3.5}
                          textAnchor="end"
                          fontSize="10"
                          fill="var(--text-secondary)"
                          style={TABULAR_STYLE}
                        >
                          {sTick > 0 ? `+${sTick.toFixed(1)}` : sTick.toFixed(1)}
                        </text>
                      </g>
                    );
                  })}

                  {priceTicks.map((pTick) => {
                    const y = yForPrice(pTick);
                    return (
                      <text
                        key={`pr-${pTick}`}
                        x={chartWidth - margin.right + 6}
                        y={y + 3.5}
                        fontSize="10"
                        fill="var(--text-secondary)"
                        style={TABULAR_STYLE}
                      >
                        {formatAxisMoney(pTick, primaryCurrency, safeFx)}
                      </text>
                    );
                  })}

                  {pricePath && (
                    <path
                      d={pricePath}
                      fill="none"
                      stroke="var(--gain)"
                      strokeWidth={1.8}
                      strokeOpacity={0.85}
                    />
                  )}

                  {sentPath && (
                    <path
                      d={sentPath}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={2.2}
                    />
                  )}

                  {timeline.map((pt, idx) => {
                    const step = Math.max(1, Math.ceil(timeline.length / 5));
                    if (
                      idx !== 0 &&
                      idx !== timeline.length - 1 &&
                      idx % step !== 0
                    ) {
                      return null;
                    }
                    return (
                      <text
                        key={`st-${idx}`}
                        x={xForIdx(idx)}
                        y={chartHeight - 6}
                        textAnchor={
                          idx === 0
                            ? 'start'
                            : idx === timeline.length - 1
                              ? 'end'
                              : 'middle'
                        }
                        fontSize="10"
                        fill="var(--text-secondary)"
                        style={TABULAR_STYLE}
                      >
                        {formatAxisDate(pt.date || pt.timestamp)}
                      </text>
                    );
                  })}

                  {hoverIdx != null && timeline[hoverIdx] && (
                    <g pointerEvents="none">
                      <line
                        x1={xForIdx(hoverIdx)}
                        x2={xForIdx(hoverIdx)}
                        y1={margin.top}
                        y2={plotBottom}
                        stroke="var(--text-secondary)"
                        strokeDasharray="3 3"
                        strokeWidth={1}
                      />
                      <circle
                        cx={xForIdx(hoverIdx)}
                        cy={yForSent(timeline[hoverIdx].sentimentScore)}
                        r={4}
                        fill="var(--accent)"
                      />
                      <circle
                        cx={xForIdx(hoverIdx)}
                        cy={yForPrice(timeline[hoverIdx].priceUsd)}
                        r={4}
                        fill="var(--gain)"
                      />
                    </g>
                  )}
                </svg>

                {activePoint && hoverIdx != null && (
                  <div
                    className={cn(
                      'pointer-events-none absolute top-1 z-10 px-3 py-2 text-xs shadow-lg',
                      uxSurface({
                        tier: 'elevated',
                        radius: 'card',
                        border: 'strong',
                      }),
                    )}
                    style={{
                      ...TABULAR_STYLE,
                      left:
                        xForIdx(hoverIdx) > chartWidth * 0.55 ? 46 : undefined,
                      right:
                        xForIdx(hoverIdx) <= chartWidth * 0.55 ? 60 : undefined,
                    }}
                  >
                    <div className="font-semibold">
                      {formatLongDate(activePoint.date || activePoint.timestamp)}
                    </div>
                    <div className="text-[var(--accent)]">
                      Sentiment: {activePoint.sentimentScore >= 0 ? '+' : ''}
                      {activePoint.sentimentScore.toFixed(2)}
                    </div>
                    <div className="text-[var(--gain-text)]">
                      Price:{' '}
                      {
                        formatDualPrice(
                          activePoint.priceUsd,
                          safeFx,
                          primaryCurrency,
                        ).primary
                      }{' '}
                      (
                      {
                        formatDualPrice(
                          activePoint.priceUsd,
                          safeFx,
                          primaryCurrency,
                        ).secondary
                      }
                      )
                    </div>
                    <div className="text-[var(--text-secondary)]">
                      Mentions: {formatVolume(activePoint.mentionVolume)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Breakdown by Source */}
        {sentiment.breakdown.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 text-xs font-semibold">
              Breakdown by Source
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {sentiment.breakdown.map((src) => {
                const meta = labelMeta(src.label);
                return (
                  <SurfaceTile
                    key={src.source}
                    tier="nested"
                    padding="none"
                    className="p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{src.source}</span>
                      <span
                        className="font-semibold"
                        style={{ color: meta.color, ...TABULAR_STYLE }}
                      >
                        {meta.arrow} {src.score >= 0 ? '+' : ''}
                        {src.score.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[var(--glass-fill)]">
                      <div
                        style={{
                          width: `${Math.max(0, src.bullishPct)}%`,
                          backgroundColor: 'var(--gain)',
                        }}
                      />
                      <div
                        style={{
                          width: `${Math.max(0, src.neutralPct)}%`,
                          backgroundColor: 'var(--warn)',
                        }}
                      />
                      <div
                        style={{
                          width: `${Math.max(0, src.bearishPct)}%`,
                          backgroundColor: 'var(--loss)',
                        }}
                      />
                    </div>
                    <div
                      className="mt-1.5 flex items-center justify-between text-xs text-[var(--text-secondary)]"
                      style={TABULAR_STYLE}
                    >
                      <span>
                        {src.bullishPct.toFixed(0)}%▲ /{' '}
                        {src.bearishPct.toFixed(0)}%▼
                      </span>
                      <span>{src.mentionCount} mentions</span>
                    </div>
                  </SurfaceTile>
                );
              })}
            </div>
          </div>
        )}

        {/* Event-Reaction Tracking Cards */}
        {sentiment.eventReactions.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 text-xs font-semibold">
              Event-Reaction Tracking (Pre vs Post Event)
            </div>
            <div className="grid gap-2.5 md:grid-cols-2">
              {sentiment.eventReactions.map((ev) => {
                const swingPos = ev.sentimentSwing >= 0;
                const pricePos = ev.priceReactionPct >= 0;
                return (
                  <SurfaceTile
                    as="article"
                    key={ev.id}
                    tier="nested"
                    padding="sm"
                    className="text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <GlassBadge size="xs" tone="accent">
                        {ev.eventType}
                      </GlassBadge>
                      <span
                        className="text-[var(--text-secondary)]"
                        style={TABULAR_STYLE}
                      >
                        {formatLongDate(ev.eventDate)}
                      </span>
                    </div>
                    <h4 className="mt-1.5 font-semibold">{ev.title}</h4>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      {ev.summary}
                    </p>
                    <div
                      className="mt-2.5 grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-2"
                      style={TABULAR_STYLE}
                    >
                      <div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          Sentiment Change
                        </div>
                        <div
                          className="inline-flex items-center gap-1 font-semibold"
                          style={{
                            color: swingPos ? 'var(--gain-text)' : 'var(--loss-text)',
                          }}
                        >
                          {swingPos ? '▲ +' : '▼ '}
                          {ev.sentimentSwing.toFixed(2)}
                          <span className="font-normal text-[var(--text-secondary)]">
                            ({ev.preSentimentScore.toFixed(2)} →{' '}
                            {ev.postSentimentScore.toFixed(2)})
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          Price Move
                        </div>
                        <div
                          className="inline-flex items-center gap-1 font-semibold"
                          style={{
                            color: pricePos ? 'var(--gain-text)' : 'var(--loss-text)',
                          }}
                        >
                          {pricePos ? (
                            <TrendingUp
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                          ) : (
                            <TrendingDown
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                          )}
                          {formatSignedPercent(ev.priceReactionPct, {
                            withArrow: true,
                          })}
                          <span className="font-normal text-[var(--text-secondary)]">
                            (
                            {formatCurrency(
                              primaryCurrency === 'CAD'
                                ? tryConvertUsdToCad(ev.priceBeforeUsd, safeFx)
                                : ev.priceBeforeUsd,
                              primaryCurrency,
                            )}{' '}
                            →{' '}
                            {formatCurrency(
                              primaryCurrency === 'CAD'
                                ? tryConvertUsdToCad(ev.priceAfterUsd, safeFx)
                                : ev.priceAfterUsd,
                              primaryCurrency,
                            )}
                            )
                          </span>
                        </div>
                      </div>
                    </div>
                  </SurfaceTile>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </GlassVessel>
  );
};
