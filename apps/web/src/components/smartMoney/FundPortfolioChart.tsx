import React, { useMemo, useRef, useState } from 'react';
import type {
  FundPortfolioChartProps,
  HoldingAction,
  InstitutionalHolding,
} from '@meridian/shared';
import { BarChart3, Grid } from 'lucide-react';
import { formatCurrency, formatSignedPercent } from '../../lib/format';
import {
  ChartSkeleton,
  ELEVATED_CARD_STYLE,
  squarifyTreemap,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
  useContainerWidth,
} from '../charts/chartUtils';

function actionColor(action: HoldingAction): string {
  if (action === 'NEW' || action === 'INCREASED') return 'var(--gain-text, var(--gain))';
  if (action === 'REDUCED' || action === 'EXITED') return 'var(--loss-text, var(--loss))';
  return 'var(--accent)';
}

function actionBarColor(action: HoldingAction): string {
  if (action === 'NEW' || action === 'INCREASED') return 'var(--gain)';
  if (action === 'REDUCED' || action === 'EXITED') return 'var(--loss)';
  return 'var(--accent)';
}

function actionArrow(action: HoldingAction): string {
  if (action === 'NEW' || action === 'INCREASED') return '▲';
  if (action === 'REDUCED' || action === 'EXITED') return '▼';
  return '•';
}

/**
 * Defensively deduplicate holdings per (fundId, symbol) keeping the newest
 * reportPeriod and newest filingDate (tie-breaking on higher valueUsd).
 */
export function dedupeFundHoldings(
  holdings: ReadonlyArray<InstitutionalHolding>,
): InstitutionalHolding[] {
  const byKey = new Map<string, InstitutionalHolding>();
  for (const h of holdings) {
    const key = `${(h.fundId || '').toLowerCase()}::${h.symbol.toUpperCase()}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, h);
      continue;
    }
    const periodCmp = h.reportPeriod.localeCompare(prev.reportPeriod);
    if (periodCmp > 0) {
      byKey.set(key, h);
    } else if (periodCmp === 0) {
      const filingCmp = h.filingDate.localeCompare(prev.filingDate);
      if (
        filingCmp > 0 ||
        (filingCmp === 0 && h.valueUsd > prev.valueUsd)
      ) {
        byKey.set(key, h);
      }
    }
  }
  return Array.from(byKey.values());
}

export const FundPortfolioChart: React.FC<FundPortfolioChartProps> = ({
  fund,
  holdings,
  onSelectTicker,
  isLoading = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(containerRef, 680);
  const [viewMode, setViewMode] = useState<'bars' | 'treemap'>('bars');

  const dedupedHoldings = useMemo(
    () => dedupeFundHoldings(holdings),
    [holdings],
  );

  const topHoldings = useMemo(
    () =>
      [...dedupedHoldings]
        .sort((a, b) => b.portfolioPct - a.portfolioPct || b.valueUsd - a.valueUsd)
        .slice(0, 12),
    [dedupedHoldings],
  );

  const latestChanges = useMemo(
    () =>
      dedupedHoldings
        .filter((h) => h.action !== 'HELD')
        .sort(
          (a, b) =>
            Math.abs(b.sharesChangePct) - Math.abs(a.sharesChangePct) ||
            b.valueUsd - a.valueUsd,
        )
        .slice(0, 6),
    [dedupedHoldings],
  );

  const maxPct = useMemo(
    () => Math.max(1, ...topHoldings.map((h) => h.portfolioPct)),
    [topHoldings],
  );

  const treemapWidth = Math.max(280, width - 32);
  const treemapHeight = 250;
  const treemapRects = useMemo(() => {
    if (viewMode !== 'treemap' || topHoldings.length === 0) return [];
    return squarifyTreemap<InstitutionalHolding>(
      topHoldings.map((h) => ({
        id: h.id,
        value: Math.max(0.1, h.portfolioPct || h.valueUsd),
        data: h,
      })),
      0,
      0,
      treemapWidth,
      treemapHeight,
    );
  }, [viewMode, topHoldings, treemapWidth, treemapHeight]);

  if (isLoading && dedupedHoldings.length === 0) {
    return (
      <ChartSkeleton
        height={280}
        label={`Loading ${fund.name} portfolio concentration`}
      />
    );
  }

  return (
    <section
      ref={containerRef}
      className="rounded border p-4"
      style={SURFACE_CARD_STYLE}
      aria-label={`${fund.name} portfolio concentration and latest changes`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            Portfolio Concentration — {fund.name}
          </h3>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Top positions by portfolio weight &amp; quarter-over-quarter activity
          </p>
        </div>

        <div
          className="inline-flex rounded border p-0.5"
          style={ELEVATED_CARD_STYLE}
          role="group"
          aria-label="Concentration chart view"
        >
          <button
            type="button"
            onClick={() => setViewMode('bars')}
            aria-pressed={viewMode === 'bars'}
            className="inline-flex min-h-[48px] md:min-h-[30px] items-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor:
                viewMode === 'bars' ? 'var(--accent)' : 'transparent',
              color:
                viewMode === 'bars'
                  ? 'var(--accent-fg)'
                  : 'var(--text-secondary)',
            }}
          >
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            Bars
          </button>
          <button
            type="button"
            onClick={() => setViewMode('treemap')}
            aria-pressed={viewMode === 'treemap'}
            className="inline-flex min-h-[48px] md:min-h-[30px] items-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor:
                viewMode === 'treemap' ? 'var(--accent)' : 'transparent',
              color:
                viewMode === 'treemap'
                  ? 'var(--accent-fg)'
                  : 'var(--text-secondary)',
            }}
          >
            <Grid className="h-3.5 w-3.5" aria-hidden="true" />
            Treemap
          </button>
        </div>
      </div>

      {topHoldings.length === 0 ? (
        <div
          className="flex h-40 items-center justify-center rounded border text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          No portfolio holdings reported for {fund.name}.
        </div>
      ) : viewMode === 'bars' ? (
        <div className="space-y-2" style={TABULAR_STYLE}>
          {topHoldings.map((h) => {
            const widthPct = Math.max(4, (h.portfolioPct / maxPct) * 100);
            const color = actionColor(h.action);
            const barColor = actionBarColor(h.action);
            return (
              <div
                key={`${h.fundId}-${h.symbol}-${h.id}`}
                className="grid grid-cols-12 items-center gap-2 text-xs"
              >
                <div className="col-span-3 flex items-center gap-1.5 sm:col-span-2">
                  {onSelectTicker ? (
                    <button
                      type="button"
                      onClick={() => onSelectTicker(h.symbol)}
                      className="font-mono font-bold hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      {h.symbol}
                    </button>
                  ) : (
                    <span className="font-mono font-bold">{h.symbol}</span>
                  )}
                  <span
                    className="text-[10px] font-semibold"
                    style={{ color }}
                    title={h.action}
                  >
                    {actionArrow(h.action)}
                  </span>
                </div>

                <div className="col-span-5 sm:col-span-7">
                  <div
                    className="h-4 w-full overflow-hidden rounded-sm border"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div
                      className="h-full"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: barColor,
                        opacity: 0.85,
                      }}
                    />
                  </div>
                </div>

                <div className="col-span-4 text-right sm:col-span-3">
                  <span className="font-semibold">
                    {h.portfolioPct.toFixed(2)}%
                  </span>{' '}
                  <span
                    className="hidden text-[11px] sm:inline"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    ({formatCurrency(h.valueUsd, 'USD', { compact: true })})
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          className="relative w-full overflow-hidden rounded border"
          style={{
            height: treemapHeight,
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-elevated)',
          }}
        >
          {treemapRects.map((rect) => {
            const h = rect.data;
            const color = actionColor(h.action);
            const pctLabel = `${actionArrow(h.action)} ${h.portfolioPct.toFixed(1)}%`;
            const showSym =
              rect.width >= h.symbol.length * 6.5 + 8 && rect.height >= 20;
            const showPct =
              showSym &&
              rect.width >= Math.max(56, pctLabel.length * 6 + 8) &&
              rect.height >= 36;
            return (
              <button
                key={rect.id}
                type="button"
                onClick={() => onSelectTicker?.(h.symbol)}
                title={`${h.symbol} · ${h.portfolioPct.toFixed(2)}% (${h.action})`}
                aria-label={`${h.symbol}, ${h.portfolioPct.toFixed(2)}% of portfolio, ${h.action}`}
                className="absolute flex flex-col items-center justify-center overflow-hidden border p-1 text-center transition-opacity hover:opacity-90"
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  borderColor: 'var(--border-subtle)',
                  backgroundColor:
                    h.action === 'NEW' || h.action === 'INCREASED'
                      ? 'var(--gain-soft)'
                      : h.action === 'REDUCED' || h.action === 'EXITED'
                        ? 'var(--loss-soft)'
                        : 'var(--accent-soft)',
                  color: 'var(--text-primary)',
                  ...TABULAR_STYLE,
                }}
              >
                {showSym && (
                  <span className="whitespace-nowrap font-mono text-xs font-bold">
                    {h.symbol}
                  </span>
                )}
                {showPct && (
                  <span
                    className="whitespace-nowrap text-[10px] font-semibold"
                    style={{ color }}
                  >
                    {pctLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Sector Allocation Pills */}
      {fund.topSectors && fund.topSectors.length > 0 && (
        <div className="mt-4 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="mb-2 text-xs font-semibold">Sector Exposure</div>
          <div className="flex flex-wrap gap-1.5 text-xs" style={TABULAR_STYLE}>
            {fund.topSectors.map((sec) => (
              <span
                key={sec.sector}
                className="rounded border px-2 py-1"
                style={ELEVATED_CARD_STYLE}
              >
                {sec.sector}: <strong>{sec.pct.toFixed(1)}%</strong>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Latest QoQ Changes */}
      {latestChanges.length > 0 && (
        <div className="mt-4 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="mb-2 text-xs font-semibold">Latest Quarter Changes</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" style={TABULAR_STYLE}>
            {latestChanges.map((chg) => {
              const color = actionColor(chg.action);
              return (
                <button
                  key={`chg-${chg.id}`}
                  type="button"
                  onClick={() => onSelectTicker?.(chg.symbol)}
                  className="flex items-center justify-between gap-2 rounded border px-2.5 py-2 text-left text-xs transition-colors"
                  style={ELEVATED_CARD_STYLE}
                >
                  <div>
                    <div className="font-mono font-bold">{chg.symbol}</div>
                    <div className="text-[10px]" style={{ color }}>
                      {actionArrow(chg.action)} {chg.action}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold" style={{ color }}>
                      {formatSignedPercent(chg.sharesChangePct, {
                        withArrow: true,
                      })}
                    </div>
                    <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                      {formatCurrency(chg.valueUsd, 'USD', { compact: true })}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
