import React from 'react';
import type { Sec8kTableProps } from '@meridian/shared';
import { ExternalLink, FileWarning } from 'lucide-react';
import { GlassBadge, GlassVessel } from '../glass';
import { formatDateShort, formatRelativeSeconds } from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';

/**
 * Real-time SEC EDGAR Form 8-K Material Events table (Item 5.02 Executive Departures,
 * 4.02 Restatements, 1.05 Cyber Breaches, 2.02 Earnings, 1.01 Material Agreements)
 * wrapped in a Calm Reading Well. Zero fabricated rows!
 */
export const Sec8kTable: React.FC<Sec8kTableProps> = ({
  events,
  onSelectTicker,
  isLoading = false,
}) => {
  if (isLoading && events.length === 0) {
    return (
      <div
        className="skeleton-shimmer h-56 rounded-[28px]"
        role="status"
        aria-label="Loading SEC Form 8-K filings"
      />
    );
  }

  if (events.length === 0) {
    return (
      <GlassVessel padding="lg" className="text-center text-xs text-[var(--text-secondary)]">
        No live SEC Form 8-K material filings recorded for the current filter.
      </GlassVessel>
    );
  }

  return (
    <GlassVessel
      as="section"
      readingWell
      padding="sm"
      aria-label="SEC Form 8-K material corporate filings"
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">
              <th className="px-3 py-2.5 font-semibold">Severity</th>
              <th className="px-3 py-2.5 font-semibold">Ticker &amp; Issuer</th>
              <th className="px-3 py-2.5 font-semibold">Decoded 8-K Items</th>
              <th className="px-3 py-2.5 font-semibold">Summary</th>
              <th className="px-3 py-2.5 text-right font-semibold">
                Filed / EDGAR
              </th>
            </tr>
          </thead>
          <tbody style={TABULAR_STYLE}>
            {events.map((ev) => (
              <tr
                key={ev.id}
                className="border-b border-[var(--border-subtle)] transition-colors last:border-b-0 hover:bg-[var(--glass-fill-subtle)]"
              >
                <td className="px-3 py-3 align-top">
                  <GlassBadge
                    variant="severity"
                    value={ev.severity}
                    size="xs"
                  />
                </td>

                <td className="px-3 py-3 align-top">
                  <div className="flex items-center gap-2">
                    {onSelectTicker ? (
                      <button
                        type="button"
                        onClick={() => onSelectTicker(ev.symbol)}
                        className="lg-surface lg-surface-subtle rounded-full px-2.5 py-0.5 font-mono font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                      >
                        {ev.symbol}
                      </button>
                    ) : (
                      <span className="lg-surface lg-surface-subtle rounded-full px-2.5 py-0.5 font-mono font-semibold">
                        {ev.symbol}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    {ev.companyName}
                  </div>
                </td>

                <td className="px-3 py-3 align-top">
                  <div className="flex flex-wrap gap-1.5">
                    {ev.itemCodes.map((code, idx) => (
                      <GlassBadge
                        key={`${ev.id}-${code}`}
                        size="xs"
                        tone={
                          code === '4.02' || code === '5.02' || code === '1.05'
                            ? 'critical'
                            : code === '1.01' || code === '2.02'
                              ? 'warn'
                              : 'accent'
                        }
                        icon={
                          <FileWarning className="h-3 w-3" aria-hidden="true" />
                        }
                      >
                        Item {code}
                        {ev.itemLabels[idx] ? ` · ${ev.itemLabels[idx]}` : ''}
                      </GlassBadge>
                    ))}
                  </div>
                </td>

                <td className="max-w-sm px-3 py-3 align-top text-[var(--text-secondary)]">
                  {ev.summary || 'Material corporate disclosure filed with SEC EDGAR.'}
                </td>

                <td className="px-3 py-3 text-right align-top">
                  <div className="inline-flex items-center justify-end gap-1.5 font-medium text-[var(--text-primary)]">
                    <span>{formatDateShort(ev.filingDate)}</span>
                    <a
                      href={ev.edgarUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open SEC 8-K filing for ${ev.symbol}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                  <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                    {formatRelativeSeconds(ev.acceptedAt || ev.filingDate)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassVessel>
  );
};
