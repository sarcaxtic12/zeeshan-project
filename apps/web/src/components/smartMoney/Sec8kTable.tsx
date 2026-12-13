import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Sec8kFilingEvent, Sec8kTableProps } from '@meridian/shared';
import { ArrowUpDown, ExternalLink, FileWarning } from 'lucide-react';
import {
  AppStatusBadge,
  FlatDataCard,
  uxRadius,
  uxSurface,
} from '../../design-system';
import {
  formatDateShort,
  formatRelativeSeconds,
  safeExternalHref,
} from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';

type Sec8kSortKey = 'severity' | 'filingDate';

const VIRTUALIZE_THRESHOLD = 30;
const COLUMN_COUNT = 5;

const SEVERITY_RANK: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

/**
 * SEC Form 8-K Material Events table (Item 5.02 Executive Departures,
 * 4.02 Restatements, 1.05 Cyber Breaches, 2.02 Earnings, 1.01 Material Agreements)
 * wrapped in a Calm Reading Well. Zero fabricated rows.
 */
export const Sec8kTable: React.FC<Sec8kTableProps> = ({
  events,
  onSelectTicker,
  isLoading = false,
}) => {
  const [sortKey, setSortKey] = useState<Sec8kSortKey | null>(null);
  const [sortDesc, setSortDesc] = useState<boolean>(true);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const sortedEvents = useMemo(() => {
    if (!sortKey) return events;
    const copy = [...events];
    copy.sort((a, b) => {
      let diff = 0;
      if (sortKey === 'severity') {
        diff =
          (SEVERITY_RANK[a.severity] ?? 0) - (SEVERITY_RANK[b.severity] ?? 0);
      } else {
        diff =
          Date.parse(a.acceptedAt || a.filingDate) -
          Date.parse(b.acceptedAt || b.filingDate);
      }
      return sortDesc ? -diff : diff;
    });
    return copy;
  }, [events, sortKey, sortDesc]);

  const shouldVirtualize = sortedEvents.length > VIRTUALIZE_THRESHOLD;
  const rowVirtualizer = useVirtualizer({
    count: shouldVirtualize ? sortedEvents.length : 0,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 72,
    overscan: 6,
    initialRect: { width: 800, height: 600 },
  });

  const toggleSort = (key: Sec8kSortKey) => {
    if (sortKey === key) {
      setSortDesc((v) => !v);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
  };

  const getAriaSort = (
    key: Sec8kSortKey,
  ): 'ascending' | 'descending' | 'none' => {
    if (sortKey !== key) return 'none';
    return sortDesc ? 'descending' : 'ascending';
  };

  if (isLoading && events.length === 0) {
    return (
      <div
        className={`skeleton-shimmer h-56 ${uxRadius('card')}`}
        role="status"
      >
        <span className="sr-only">Loading SEC Form 8-K filings</span>
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <FlatDataCard
        padding="lg"
        className="text-center text-xs text-[var(--text-secondary)]"
      >
        No major company filings (SEC Form 8-K) match the current filter.
      </FlatDataCard>
    );
  }

  const renderRow = (ev: Sec8kFilingEvent) => (
    <tr
      key={ev.id}
      className="border-b border-[var(--border-subtle)] transition-colors last:border-b-0 hover:bg-[var(--surface-hover)]"
    >
      <td className="px-3 py-3 align-top">
        <AppStatusBadge variant="severity" value={ev.severity} size="xs" />
      </td>

      <td className="px-3 py-3 align-top">
        <div className="flex items-center gap-2">
          {onSelectTicker ? (
            <button
              type="button"
              onClick={() => onSelectTicker(ev.symbol)}
              className={`${uxSurface({ tier: 'nested', radius: 'pill', border: 'subtle', interactive: true })} px-2.5 py-0.5 font-mono font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]`}
            >
              {ev.symbol}
            </button>
          ) : (
            <span
              className={`${uxSurface({ tier: 'nested', radius: 'pill', border: 'subtle' })} px-2.5 py-0.5 font-mono font-semibold`}
            >
              {ev.symbol}
            </span>
          )}
        </div>
        <div className="mt-1 text-xs text-[var(--text-secondary)]">
          {ev.companyName}
        </div>
      </td>

      <td className="px-3 py-3 align-top">
        <div className="flex flex-wrap gap-1.5">
          {ev.itemCodes.map((code, idx) => (
            <AppStatusBadge
              key={`${ev.id}-${code}`}
              size="xs"
              tone={
                code === '4.02' || code === '5.02' || code === '1.05'
                  ? 'critical'
                  : code === '1.01' || code === '2.02'
                    ? 'warn'
                    : 'accent'
              }
              icon={<FileWarning className="h-3 w-3" aria-hidden="true" />}
            >
              Item {code}
              {ev.itemLabels[idx] ? ` · ${ev.itemLabels[idx]}` : ''}
            </AppStatusBadge>
          ))}
        </div>
      </td>

      <td className="max-w-sm px-3 py-3 align-top text-[var(--text-secondary)]">
        {ev.summary || 'Major company update filed with the SEC.'}
      </td>

      <td className="px-3 py-3 text-right align-top">
        <div className="inline-flex items-center justify-end gap-1.5 font-medium text-[var(--text-primary)]">
          <span>{formatDateShort(ev.filingDate)}</span>
          {safeExternalHref(ev.edgarUrl) && (
            <a
              href={safeExternalHref(ev.edgarUrl)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open SEC 8-K filing for ${ev.symbol}`}
              className="text-[var(--accent)] hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
        <div className="mt-0.5 text-xs text-[var(--text-muted)]">
          {formatRelativeSeconds(ev.acceptedAt || ev.filingDate)}
        </div>
      </td>
    </tr>
  );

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
      aria-label="SEC Form 8-K material corporate filings"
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
              <th
                scope="col"
                aria-sort={getAriaSort('severity')}
                className="px-3 py-2.5 font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort('severity')}
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                >
                  <span>Severity</span>
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Ticker &amp; Company
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Event Type (8-K Items)
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Summary
              </th>
              <th
                scope="col"
                aria-sort={getAriaSort('filingDate')}
                className="px-3 py-2.5 text-right font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort('filingDate')}
                  className="inline-flex items-center gap-1 font-semibold hover:underline"
                >
                  <span>Filed / SEC Link</span>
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
                {virtualItems.map((vRow) => renderRow(sortedEvents[vRow.index]))}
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
              sortedEvents.map(renderRow)
            )}
          </tbody>
        </table>
      </div>
    </FlatDataCard>
  );
};
