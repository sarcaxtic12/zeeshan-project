import React from 'react';
import {
  convertUsdToCad,
  type InsiderTableProps,
  type InsiderTrade,
} from '@meridian/shared';
import { AlertTriangle, ExternalLink, Sparkles, UserCheck } from 'lucide-react';
import { GlassBadge, GlassVessel } from '../glass';
import { formatCurrency, formatDateShort } from '../../lib/format';
import { TABULAR_STYLE } from '../charts/chartUtils';

export interface ExtendedInsiderTableProps extends InsiderTableProps {
  fxRate?: number;
}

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
  fxRate = 1.38,
  isLoading = false,
}) => {
  const safeFx = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1.38;

  if (isLoading && trades.length === 0) {
    return (
      <div
        className="skeleton-shimmer h-56 rounded-[28px]"
        role="status"
        aria-label="Loading Form 4 insider trades"
      />
    );
  }

  if (trades.length === 0) {
    return (
      <GlassVessel
        padding="lg"
        className="text-center text-xs text-[var(--text-secondary)]"
      >
        No recent SEC Form 4 insider transactions found.
      </GlassVessel>
    );
  }

  return (
    <GlassVessel
      as="section"
      readingWell
      padding="sm"
      aria-label="SEC Form 4 insider transactions"
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">
              <th className="px-3 py-2.5 font-semibold">Insider &amp; Role</th>
              <th className="px-3 py-2.5 font-semibold">Ticker</th>
              <th className="px-3 py-2.5 font-semibold">Type</th>
              <th className="px-3 py-2.5 text-right font-semibold">Shares</th>
              <th className="px-3 py-2.5 text-right font-semibold">Price</th>
              <th className="px-3 py-2.5 text-right font-semibold">
                Total Value (USD / CAD)
              </th>
              <th className="px-3 py-2.5 text-right font-semibold">Dates</th>
            </tr>
          </thead>
          <tbody style={TABULAR_STYLE}>
            {trades.map((tr) => {
              const meta = txBadgeTone(tr.transactionType);
              const isWhale = tr.totalValueUsd >= 1_000_000;
              const isCluster = Boolean(tr.isClusterBuy);
              const isNotable = Boolean(
                tr.isNotable || tr.notableReason || isWhale || isCluster,
              );
              const cadValue = convertUsdToCad(tr.totalValueUsd, safeFx);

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
                        <GlassBadge
                          size="xs"
                          tone="gain"
                          icon={<Sparkles className="h-2.5 w-2.5" />}
                        >
                          Cluster Buy
                        </GlassBadge>
                      )}
                      {isNotable && !isCluster && (
                        <GlassBadge
                          size="xs"
                          tone="warn"
                          icon={<AlertTriangle className="h-2.5 w-2.5" />}
                        >
                          {tr.notableReason ||
                            (isWhale ? 'Whale Trade' : 'Notable Cluster')}
                        </GlassBadge>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {tr.role} · {tr.formType}
                    </div>
                  </td>

                  <td className="px-3 py-2.5">
                    {onSelectTicker ? (
                      <button
                        type="button"
                        onClick={() => onSelectTicker(tr.symbol)}
                        className="lg-surface lg-surface-subtle rounded-full px-2.5 py-0.5 font-mono font-semibold hover:border-[var(--accent)]"
                      >
                        {tr.symbol}
                      </button>
                    ) : (
                      <span className="lg-surface lg-surface-subtle rounded-full px-2.5 py-0.5 font-mono font-semibold">
                        {tr.symbol}
                      </span>
                    )}
                  </td>

                  <td className="px-3 py-2.5">
                    <GlassBadge tone={meta.tone} size="xs">
                      <span aria-hidden="true">{meta.arrow}</span>
                      <span>{meta.label}</span>
                    </GlassBadge>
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
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      {formatCurrency(cadValue, 'CAD', { compact: true })}
                    </div>
                  </td>

                  <td className="px-3 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      <span>{formatDateShort(tr.transactionDate)}</span>
                      {tr.edgarUrl && (
                        <a
                          href={tr.edgarUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open Form 4 filing for ${tr.insiderName}`}
                          className="text-[var(--accent)]"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      Filed {formatDateShort(tr.filingDate)}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </GlassVessel>
  );
};
