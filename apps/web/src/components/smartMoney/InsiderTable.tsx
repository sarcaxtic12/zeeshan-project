import React from 'react';
import {
  convertUsdToCad,
  type InsiderTrade,
  type InsiderTableProps,
} from '@meridian/shared';
import { AlertTriangle, ExternalLink, UserCheck } from 'lucide-react';
import { formatCurrency, formatDateShort } from '../../lib/format';
import {
  ELEVATED_CARD_STYLE,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
} from '../charts/chartUtils';

export interface ExtendedInsiderTableProps extends InsiderTableProps {
  fxRate?: number;
}

function txMeta(txType: InsiderTrade['transactionType']): {
  label: string;
  arrow: string;
  color: string;
  bg: string;
} {
  if (txType === 'BUY') {
    return {
      label: 'BUY',
      arrow: '▲',
      color: 'var(--gain-text, var(--gain))',
      bg: 'var(--gain-soft, rgba(16, 185, 129, 0.14))',
    };
  }
  if (txType === 'SELL') {
    return {
      label: 'SELL',
      arrow: '▼',
      color: 'var(--loss-text, var(--loss))',
      bg: 'var(--loss-soft, rgba(244, 63, 94, 0.14))',
    };
  }
  return {
    label: txType.replace('_', ' '),
    arrow: '•',
    color: 'var(--text-secondary)',
    bg: 'var(--bg-elevated)',
  };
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
        className="h-56 skeleton-shimmer rounded border"
        style={{ borderColor: 'var(--border-subtle)' }}
        role="status"
        aria-label="Loading Form 4 insider trades"
      />
    );
  }

  if (trades.length === 0) {
    return (
      <div
        className="rounded border p-6 text-center text-xs"
        style={{ ...SURFACE_CARD_STYLE, color: 'var(--text-secondary)' }}
      >
        No recent SEC Form 4 insider transactions found.
      </div>
    );
  }

  return (
    <section
      className="overflow-x-auto rounded border"
      style={SURFACE_CARD_STYLE}
      aria-label="SEC Form 4 insider transactions"
    >
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr
            className="border-b text-[11px] uppercase tracking-wide"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-secondary)',
            }}
          >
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
            const meta = txMeta(tr.transactionType);
            const isWhale = tr.totalValueUsd >= 1_000_000;
            const isNotable = Boolean(tr.isNotable || tr.notableReason || isWhale);
            const cadValue = convertUsdToCad(tr.totalValueUsd, safeFx);

            return (
              <tr
                key={tr.id}
                className="border-b transition-colors last:border-b-0"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: isNotable
                    ? 'var(--warn-soft, rgba(245, 158, 11, 0.05))'
                    : undefined,
                }}
              >
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <UserCheck
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                    <span className="font-semibold">{tr.insiderName}</span>
                    {isNotable && (
                      <span
                        className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          borderColor: 'var(--warn)',
                          backgroundColor: 'var(--warn-soft, rgba(245, 158, 11, 0.14))',
                          color: 'var(--warn-text, var(--warn))',
                        }}
                      >
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>
                          {tr.notableReason ||
                            (isWhale ? 'Whale Trade' : 'Notable Cluster')}
                        </span>
                      </span>
                    )}
                  </div>
                  <div
                    className="mt-0.5 text-[11px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {tr.role} · {tr.formType}
                  </div>
                </td>

                <td className="px-3 py-2.5">
                  {onSelectTicker ? (
                    <button
                      type="button"
                      onClick={() => onSelectTicker(tr.symbol)}
                      className="rounded border px-2 py-0.5 font-mono font-semibold hover:opacity-85"
                      style={ELEVATED_CARD_STYLE}
                    >
                      {tr.symbol}
                    </button>
                  ) : (
                    <span
                      className="rounded border px-2 py-0.5 font-mono font-semibold"
                      style={ELEVATED_CARD_STYLE}
                    >
                      {tr.symbol}
                    </span>
                  )}
                </td>

                <td className="px-3 py-2.5">
                  <span
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold"
                    style={{ backgroundColor: meta.bg, color: meta.color }}
                  >
                    <span aria-hidden="true">{meta.arrow}</span>
                    <span>{meta.label}</span>
                  </span>
                </td>

                <td className="px-3 py-2.5 text-right font-medium">
                  {tr.shares.toLocaleString('en-US')}
                </td>

                <td className="px-3 py-2.5 text-right">
                  {formatCurrency(tr.priceUsd, 'USD')}
                </td>

                <td className="px-3 py-2.5 text-right">
                  <div className="font-semibold">
                    {formatCurrency(tr.totalValueUsd, 'USD', { compact: true })}
                  </div>
                  <div
                    className="text-[10px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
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
                        style={{ color: 'var(--accent)' }}
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  <div
                    className="text-[10px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Filed {formatDateShort(tr.filingDate)}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
};
