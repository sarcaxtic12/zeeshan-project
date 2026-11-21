import React, { useMemo, useState } from 'react';
import {
  convertUsdToCad,
  type HoldingAction,
  type InstitutionalTableProps,
} from '@meridian/shared';
import { ArrowUpDown, Building2, Clock, ExternalLink } from 'lucide-react';
import { GlassBadge, GlassVessel } from '../glass';
import {
  formatCurrency,
  formatDateShort,
  formatSignedPercent,
} from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';

const DEFAULT_LAG_NOTICE =
  'SEC Form 13F filings are delayed up to 45 days after quarter-end.';

export interface ExtendedInstitutionalTableProps
  extends InstitutionalTableProps {
  fxRate?: number;
}

function actionBadgeMeta(action: HoldingAction): {
  arrow: string;
  tone: 'gain' | 'loss' | 'neutral';
} {
  switch (action) {
    case 'NEW':
    case 'INCREASED':
      return { arrow: '▲', tone: 'gain' };
    case 'REDUCED':
    case 'EXITED':
      return { arrow: '▼', tone: 'loss' };
    case 'HELD':
    default:
      return { arrow: '•', tone: 'neutral' };
  }
}

type SortKey = 'valueUsd' | 'portfolioPct' | 'sharesChangePct' | 'filingDate';

export const InstitutionalTable: React.FC<ExtendedInstitutionalTableProps> = ({
  holdings,
  lagNotice,
  onSelectFund,
  onSelectTicker,
  fxRate = 1.38,
  isLoading = false,
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('valueUsd');
  const [sortDesc, setSortDesc] = useState<boolean>(true);
  const safeFx = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1.38;

  const sortedHoldings = useMemo(() => {
    const copy = [...holdings];
    copy.sort((a, b) => {
      let diff = 0;
      if (sortKey === 'filingDate') {
        diff = Date.parse(a.filingDate) - Date.parse(b.filingDate);
      } else {
        diff = a[sortKey] - b[sortKey];
      }
      return sortDesc ? -diff : diff;
    });
    return copy;
  }, [holdings, sortKey, sortDesc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDesc((v) => !v);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
  };

  return (
    <section
      className="space-y-3"
      aria-label="Institutional 13F, 13D, and 13G holdings"
    >
      {/* Mandatory 45-Day Lag Notice Capsule */}
      <div
        role="note"
        className="lg-surface flex items-start gap-2.5 rounded-[20px] border-[var(--warn-border)] bg-[var(--warn-soft)] px-4 py-2.5 text-xs text-[var(--warn-text)]"
      >
        <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <span className="font-semibold">13F Reporting Delay Notice: </span>
          <span>{lagNotice || DEFAULT_LAG_NOTICE}</span>
        </div>
      </div>

      {isLoading && holdings.length === 0 ? (
        <div
          className="skeleton-shimmer h-56 rounded-[28px]"
          role="status"
          aria-label="Loading institutional holdings"
        />
      ) : sortedHoldings.length === 0 ? (
        <GlassVessel
          padding="lg"
          className="text-center text-xs text-[var(--text-secondary)]"
        >
          Live SEC 13F data is fetched lazily on-demand — no institutional
          13F/13D/13G holdings recorded for this view yet.
        </GlassVessel>
      ) : (
        <GlassVessel readingWell padding="sm">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">
                  <th className="px-3 py-2.5 font-semibold">
                    Institution / Fund
                  </th>
                  <th className="px-3 py-2.5 font-semibold">Ticker</th>
                  <th className="px-3 py-2.5 font-semibold">Action</th>
                  <th className="px-3 py-2.5 text-right font-semibold">
                    Shares
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('valueUsd')}
                      className="inline-flex items-center gap-1 font-semibold hover:underline"
                    >
                      <span>Value (USD / CAD)</span>
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('portfolioPct')}
                      className="inline-flex items-center gap-1 font-semibold hover:underline"
                    >
                      <span>% Portfolio</span>
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('sharesChangePct')}
                      className="inline-flex items-center gap-1 font-semibold hover:underline"
                    >
                      <span>QoQ Change</span>
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('filingDate')}
                      className="inline-flex items-center gap-1 font-semibold hover:underline"
                    >
                      <span>Filing</span>
                      <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody style={TABULAR_STYLE}>
                {sortedHoldings.map((h) => {
                  const badge = actionBadgeMeta(h.action);
                  const valCad = convertUsdToCad(h.valueUsd, safeFx);
                  const qoqPos = h.sharesChangePct > 0;
                  const qoqNeg = h.sharesChangePct < 0;
                  return (
                    <tr
                      key={h.id}
                      className="border-b border-[var(--border-subtle)] transition-colors last:border-b-0"
                    >
                      <td className="px-3 py-2.5">
                        <a
                          href={`/smart-money/funds/${encodeURIComponent(h.fundId)}`}
                          onClick={(e) => {
                            if (onSelectFund) {
                              e.preventDefault();
                              onSelectFund(h.fundId);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)] hover:underline"
                        >
                          <Building2
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{h.fundName}</span>
                        </a>
                        <div className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
                          {h.filingType} · {h.reportPeriod}
                        </div>
                      </td>

                      <td className="px-3 py-2.5">
                        {onSelectTicker ? (
                          <button
                            type="button"
                            onClick={() => onSelectTicker(h.symbol)}
                            className="lg-surface lg-surface-subtle rounded-full px-2.5 py-0.5 font-mono font-semibold hover:border-[var(--accent)]"
                          >
                            {h.symbol}
                          </button>
                        ) : (
                          <span className="lg-surface lg-surface-subtle rounded-full px-2.5 py-0.5 font-mono font-semibold">
                            {h.symbol}
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-2.5">
                        <GlassBadge tone={badge.tone} size="xs">
                          <span aria-hidden="true">{badge.arrow}</span>
                          <span>{h.action}</span>
                        </GlassBadge>
                      </td>

                      <td className="px-3 py-2.5 text-right font-medium">
                        {h.shares.toLocaleString('en-US')}
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        <div className="font-semibold">
                          {formatCurrency(h.valueUsd, 'USD', { compact: true })}
                        </div>
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          {formatCurrency(valCad, 'CAD', { compact: true })}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-right font-medium">
                        {h.portfolioPct.toFixed(2)}%
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        <div
                          className={`font-semibold ${
                            qoqPos
                              ? 'text-[var(--gain-text)]'
                              : qoqNeg
                                ? 'text-[var(--loss-text)]'
                                : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {formatSignedPercent(h.sharesChangePct, {
                            withArrow: true,
                          })}
                        </div>
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          {h.sharesChange > 0 ? '+' : ''}
                          {h.sharesChange.toLocaleString('en-US')} sh
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <span>{formatDateShort(h.filingDate)}</span>
                          {h.edgarUrl && (
                            <a
                              href={h.edgarUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open SEC EDGAR filing for ${h.fundName}`}
                              className="text-[var(--accent)]"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </GlassVessel>
      )}
    </section>
  );
};
