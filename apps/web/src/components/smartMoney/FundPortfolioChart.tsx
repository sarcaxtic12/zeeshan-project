import React, { useMemo, useRef, useState } from 'react';
import type {
  FundPortfolioChartProps,
  HoldingAction,
  InstitutionalHolding,
} from '@meridian/shared';
import { BarChart3, Grid } from 'lucide-react';
import { GlassBadge, GlassVessel } from '../glass';
import { formatCurrency, formatSignedPercent } from '../../lib/format';
import {
  ChartSkeleton,
  squarifyTreemap,
  TABULAR_STYLE,
  useContainerWidth,
} from '../charts/chartUtils';

function actionColor(action: HoldingAction): string {
  if (action === 'NEW' || action === 'INCREASED')
    return 'var(--gain-text, var(--gain))';
  if (action === 'REDUCED' || action === 'EXITED')
    return 'var(--loss-text, var(--loss))';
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
      if (filingCmp > 0 || (filingCmp === 0 && h.valueUsd > prev.valueUsd)) {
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
        .sort(
          (a, b) => b.portfolioPct - a.portfolioPct || b.valueUsd - a.valueUsd,
        )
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
    <GlassVessel
      as="section"
      readingWell
      aria-label={`${fund.name} portfolio concentration and latest changes`}
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Portfolio Concentration — {fund.name}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Top positions by portfolio weight &amp; quarter-over-quarter
              activity
            </p>
          </div>

          <div
            className="lg-surface lg-surface-subtle inline-flex rounded-full p-0.5"
            role="group"
            aria-label="Concentration chart view"
          >
            <button
              type="button"
              onClick={() => setViewMode('bars')}
              aria-pressed={viewMode === 'bars'}
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-full px-3 py-1 text-xs transition-colors ${
                viewMode === 'bars'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-semibold'
                  : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              Bars
            </button>
            <button
              type="button"
              onClick={() => setViewMode('treemap')}
              aria-pressed={viewMode === 'treemap'}
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-full px-3 py-1 text-xs transition-colors ${
                viewMode === 'treemap'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-semibold'
                  : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Grid className="h-3.5 w-3.5" aria-hidden="true" />
              Map
            </button>
          </div>
        </div>
      }
      footer={
        <div className="space-y-4">
          {fund.topSectors && fund.topSectors.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
                Sector Exposure
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs" style={TABULAR_STYLE}>
                {fund.topSectors.map((sec) => (
                  <GlassBadge key={sec.sector} size="sm" tone="neutral">
                    {sec.sector}: <strong>{sec.pct.toFixed(1)}%</strong>
                  </GlassBadge>
                ))}
              </div>
            </div>
          )}

          {latestChanges.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
                Latest Quarter Changes
              </div>
              <div
                className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
                style={TABULAR_STYLE}
              >
                {latestChanges.map((chg) => {
                  const color = actionColor(chg.action);
                  return (
                    <button
                      key={`chg-${chg.id}`}
                      type="button"
                      onClick={() => onSelectTicker?.(chg.symbol)}
                      className="lg-reading-well flex items-center justify-between gap-2 rounded-[16px] px-3 py-2 text-left text-xs transition-colors hover:border-[var(--accent)]"
                    >
                      <div>
                        <div className="font-mono font-bold text-[var(--text-primary)]">
                          {chg.symbol}
                        </div>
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
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          {formatCurrency(chg.valueUsd, 'USD', {
                            compact: true,
                          })}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      }
    >
      <div ref={containerRef}>
        {topHoldings.length === 0 ? (
          <div className="flex h-40 items-center justify-center text-xs text-[var(--text-secondary)]">
            No portfolio holdings reported for {fund.name}.
          </div>
        ) : viewMode === 'bars' ? (
          <div className="space-y-2.5" style={TABULAR_STYLE}>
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
                        className="font-mono font-bold text-[var(--accent)] hover:underline"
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
                    <div className="h-3.5 w-full overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--glass-fill)]">
                      <div
                        className="h-full rounded-full"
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
                    <span className="hidden text-[11px] text-[var(--text-secondary)] sm:inline">
                      ({formatCurrency(h.valueUsd, 'USD', { compact: true })})
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            className="relative w-full overflow-hidden rounded-[18px] border border-[var(--border-subtle)] bg-[var(--glass-fill-subtle)]"
            style={{ height: treemapHeight }}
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
                  className="absolute flex flex-col items-center justify-center overflow-hidden rounded-[12px] border border-[var(--border-subtle)] p-1 text-center transition-opacity hover:opacity-90"
                  style={{
                    left: rect.x,
                    top: rect.y,
                    width: rect.width,
                    height: rect.height,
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
      </div>
    </GlassVessel>
  );
};
