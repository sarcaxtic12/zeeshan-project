import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  tryConvertUsdToCad,
  type InsiderTableProps,
  type InsiderTrade,
} from '@meridian/shared';
import {
  AlertTriangle,
  ArrowUpDown,
  ExternalLink,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  AppStatusBadge,
  FlatDataCard,
  uxRadius,
  uxSurface,
} from '../../design-system';
import {
  formatCurrency,
  formatDateShort,
  safeExternalHref,
} from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';

export interface ExtendedInsiderTableProps extends InsiderTableProps {
  fxRate?: number | null;
}

type InsiderSortKey = 'shares' | 'priceUsd' | 'totalValueUsd' | 'transactionDate';

const VIRTUALIZE_THRESHOLD = 30;
const COLUMN_COUNT = 7;

function txBadgeTone(txType: InsiderTrade['transactionType']): {
  label: string;
  arrow: string;
  tone: 'gain' | 'loss' | 'neutral';
} {
  if (txType === 'BUY') {
    return { label: 'BUY', arrow: '▲', tone: 'gain' };
  }
  if (txType === 'SELL') {
    return { label: 'SELL', arrow: '▼', tone: 'loss' };
  }
  return { label: txType.replace('_', ' '), arrow: '•', tone: 'neutral' };
}

export const InsiderTable: React.FC<ExtendedInsiderTableProps> = ({
  trades,
  onSelectTicker,
  fxRate = null,
  isLoading = false,
}) => {
  const [sortKey, setSortKey] = useState<InsiderSortKey | null>(null);
  const [sortDesc, setSortDesc] = useState<boolean>(true);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const safeFx =
    typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0
      ? fxRate
      : null;

  const sortedTrades = useMemo(() => {
    if (!sortKey) return trades;
    const copy = [...trades];
    copy.sort((a, b) => {
      let diff = 0;
      if (sortKey === 'transactionDate') {
        diff =
          Date.parse(a.transactionDate) - Date.parse(b.transactionDate);
      } else {
        diff = a[sortKey] - b[sortKey];
      }
      return sortDesc ? -diff : diff;
    });
    return copy;
  }, [trades, sortKey, sortDesc]);

  const shouldVirtualize = sortedTrades.length > VIRTUALIZE_THRESHOLD;
  const rowVirtualizer = useVirtualizer({
    count: shouldVirtualize ? sortedTrades.length : 0,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 64,
    overscan: 6,
    initialRect: { width: 800, height: 600 },
  });

  const toggleSort = (key: InsiderSortKey) => {
    if (sortKey === key) {
      setSortDesc((v) => !v);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
  };

  const getAriaSort = (
    key: InsiderSortKey,
  ): 'ascending' | 'descending' | 'none' => {
    if (sortKey !== key) return 'none';
    return sortDesc ? 'descending' : 'ascending';
  };

  if (isLoading && trades.length === 0) {
    return (
      <div
        className={`skeleton-shimmer h-56 ${uxRadius('card')}`}
        role="status"
      >
        <span className="sr-only">Loading Form 4 insider trades</span>
      </div>
    );
  }

  if (trades.length === 0) {
    return (
      <FlatDataCard
        padding="lg"
        className="text-center text-xs text-[var(--text-secondary)]"
      >
        No recent insider trades (Form 4) found.
      </FlatDataCard>
    );
  }

  const renderRow = (tr: InsiderTrade) => {
    const meta = txBadgeTone(tr.transactionType);
    const isWhale = tr.totalValueUsd >= 1_000_000;
    const isCluster = Boolean(tr.isClusterBuy);
    const isNotable = Boolean(
      tr.isNotable || tr.notableReason || isWhale || isCluster,
    );
    const cadValue = tryConvertUsdToCad(tr.totalValueUsd, safeFx);

    return (
      <tr
        key={tr.id}
        className="border-b border-[var(--border-subtle)] transition-colors last:border-b-0"
        style={{
          backgroundColor: isCluster
            ? 'var(--gain-soft)'
            : isNotable
              ? 'var(--warn-soft)'
              : undefined,
        }}
      >
        <td className="px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <UserCheck
              className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
            <span className="font-semibold text-[var(--text-primary)]">
              {tr.insiderName}
            </span>
            {isCluster && (
              <AppStatusBadge
                size="xs"
                tone="gain"
                icon={<Sparkles className="h-2.5 w-2.5" />}
              >
                Cluster Buy
              </AppStatusBadge>
            )}
            {isNotable && !isCluster && (
              <AppStatusBadge
                size="xs"
                tone="warn"
                icon={<AlertTriangle className="h-2.5 w-2.5" />}
              >
                {tr.notableReason ||
                  (isWhale ? 'Large Trade ($1M+)' : 'Notable Cluster')}
              </AppStatusBadge>
            )}
          </div>
          <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
            {tr.role} · {tr.formType}
          </div>
        </td>

        <td className="px-3 py-2.5">
          {onSelectTicker ? (
            <button
              type="button"
              onClick={() => onSelectTicker(tr.symbol)}
              className={`${uxSurface({ tier: 'nested', radius: 'pill', border: 'subtle', interactive: true })} px-2.5 py-0.5 font-mono font-semibold hover:border-[var(--accent)]`}
            >
              {tr.symbol}
            </button>
          ) : (
            <span
              className={`${uxSurface({ tier: 'nested', radius: 'pill', border: 'subtle' })} px-2.5 py-0.5 font-mono font-semibold`}
            >
              {tr.symbol}
            </span>
          )}
        </td>

        <td className="px-3 py-2.5">
          <AppStatusBadge tone={meta.tone} size="xs">
            <span aria-hidden="true">{meta.arrow}</span>
            <span>{meta.label}</span>
          </AppStatusBadge>
        </td>

        <td className="px-3 py-2.5 text-right font-medium">
          {tr.shares.toLocaleString('en-US')}
        </td>

        <td className="px-3 py-2.5 text-right">
          {formatCurrency(tr.priceUsd, 'USD')}
        </td>

        <td className="px-3 py-2.5 text-right">
          <div className="font-semibold">
            {formatCurrency(tr.totalValueUsd, 'USD', {
              compact: true,
            })}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            {formatCurrency(cadValue, 'CAD', { compact: true })}
          </div>
        </td>

        <td className="px-3 py-2.5 text-right">
          <div className="inline-flex items-center justify-end gap-1">
            <span>{formatDateShort(tr.transactionDate)}</span>
            {safeExternalHref(tr.edgarUrl) && (
              <a
                href={safeExternalHref(tr.edgarUrl)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open Form 4 filing for ${tr.insiderName}`}
                className="text-[var(--accent)]"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            Filed {formatDateShort(tr.filingDate)}
          </div>
        </td>
      </tr>
    );
  };

  const virtualItems = shouldVirtualize ? rowVirtualizer.getVirtualItems() : [];
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? rowVirtualizer.getTotalSize() -
        virtualItems[virtualItems.length - 1].end
      : 0;

  return (
    <FlatDataCard
      as="section"
      readingWell
      padding="sm"
      aria-label="SEC Form 4 insider transactions"
    >
      <div
        ref={tableScrollRef}
        className={
          shouldVirtualize
            ? 'max-h-[560px] overflow-auto'
            : 'overflow-x-auto'
        }
      >
        <table className="w-full border-collapse text-left text-xs">
          <thead
            className={
              shouldVirtualize
                ? 'sticky top-0 z-10 bg-[var(--surface-reading-well)]'
                : undefined
            }
          >
            <tr className="border-b border-[var(--border-subtle)] text-xs uppercase tracking-wide text-[var(--text-secondary)]">
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Insider &amp; Role
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Ticker
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Type
              </th>
              <th
                scope="col"
                aria-sort={getAriaSort('shares')}
                className="px-3 py-2.5 text-right font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort('shares')}
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                >
                  <span>Shares</span>
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </th>
              <th
                scope="col"
                aria-sort={getAriaSort('priceUsd')}
                className="px-3 py-2.5 text-right font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort('priceUsd')}
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                >
                  <span>Price</span>
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </th>
              <th
                scope="col"
                aria-sort={getAriaSort('totalValueUsd')}
                className="px-3 py-2.5 text-right font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort('totalValueUsd')}
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                >
                  <span>Total Value (USD / CAD)</span>
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </th>
              <th
                scope="col"
                aria-sort={getAriaSort('transactionDate')}
                className="px-3 py-2.5 text-right font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort('transactionDate')}
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                >
                  <span>Dates</span>
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody style={TABULAR_STYLE}>
            {shouldVirtualize ? (
              <>
                {paddingTop > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={COLUMN_COUNT}
                      style={{ height: `${paddingTop}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
                {virtualItems.map((vRow) => renderRow(sortedTrades[vRow.index]))}
                {paddingBottom > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={COLUMN_COUNT}
                      style={{ height: `${paddingBottom}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
              </>
            ) : (
              sortedTrades.map(renderRow)
            )}
          </tbody>
        </table>
      </div>
    </FlatDataCard>
  );
};
