import React from 'react';
import type { CongressTableProps, CongressTrade } from '@meridian/shared';
import { ExternalLink, Landmark } from 'lucide-react';
import { formatDateShort } from '../../lib/format';
import {
  ELEVATED_CARD_STYLE,
  SURFACE_CARD_STYLE,
  TABULAR_STYLE,
} from '../charts/chartUtils';

function partyBadgeStyle(party: CongressTrade['party']): {
  label: string;
  color: string;
  bg: string;
} {
  if (party === 'D') {
    return {
      label: 'D',
      color: 'var(--accent)',
      bg: 'var(--accent-soft, rgba(59, 130, 246, 0.14))',
    };
  }
  if (party === 'R') {
    return {
      label: 'R',
      color: 'var(--loss-text, var(--loss))',
      bg: 'var(--loss-soft, rgba(244, 63, 94, 0.14))',
    };
  }
  return {
    label: 'I',
    color: 'var(--warn-text, var(--warn))',
    bg: 'var(--warn-soft, rgba(245, 158, 11, 0.14))',
  };
}

function congressTxMeta(txType: CongressTrade['transactionType']): {
  arrow: string;
  color: string;
  bg: string;
} {
  if (txType === 'PURCHASE') {
    return {
      arrow: '▲',
      color: 'var(--gain-text, var(--gain))',
      bg: 'var(--gain-soft, rgba(16, 185, 129, 0.14))',
    };
  }
  if (txType === 'SALE') {
    return {
      arrow: '▼',
      color: 'var(--loss-text, var(--loss))',
      bg: 'var(--loss-soft, rgba(244, 63, 94, 0.14))',
    };
  }
  return {
    arrow: '•',
    color: 'var(--warn-text, var(--warn))',
    bg: 'var(--warn-soft, rgba(245, 158, 11, 0.14))',
  };
}

function disclosureLagDays(tradeDate: string, disclosureDate: string): number | null {
  const t1 = Date.parse(tradeDate);
  const t2 = Date.parse(disclosureDate);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return null;
  return Math.max(0, Math.round((t2 - t1) / 86_400_000));
}

export const CongressTable: React.FC<CongressTableProps> = ({
  trades,
  onSelectTicker,
  onSelectPolitician,
  isLoading = false,
}) => {
  if (isLoading && trades.length === 0) {
    return (
      <div
        className="h-56 skeleton-shimmer rounded border"
        style={{ borderColor: 'var(--border-subtle)' }}
        role="status"
        aria-label="Loading congressional STOCK Act trades"
      />
    );
  }

  if (trades.length === 0) {
    return (
      <div
        className="rounded border p-6 text-center text-xs"
        style={{ ...SURFACE_CARD_STYLE, color: 'var(--text-secondary)' }}
      >
        No congressional STOCK Act disclosures found.
      </div>
    );
  }

  return (
    <section
      className="overflow-x-auto rounded border"
      style={SURFACE_CARD_STYLE}
      aria-label="Congressional STOCK Act disclosures"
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
            <th className="px-3 py-2.5 font-semibold">Politician</th>
            <th className="px-3 py-2.5 font-semibold">Chamber / Party</th>
            <th className="px-3 py-2.5 font-semibold">Ticker</th>
            <th className="px-3 py-2.5 font-semibold">Transaction</th>
            <th className="px-3 py-2.5 text-right font-semibold">Amount Range</th>
            <th className="px-3 py-2.5 text-right font-semibold">
              Trade vs Disclosure
            </th>
          </tr>
        </thead>
        <tbody style={TABULAR_STYLE}>
          {trades.map((tr) => {
            const pBadge = partyBadgeStyle(tr.party);
            const txMeta = congressTxMeta(tr.transactionType);
            const lag = disclosureLagDays(tr.tradeDate, tr.disclosureDate);

            return (
              <tr
                key={tr.id}
                className="border-b transition-colors last:border-b-0"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: tr.isNotable
                    ? 'var(--accent-soft, rgba(59, 130, 246, 0.05))'
                    : undefined,
                }}
              >
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Landmark
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                    {onSelectPolitician ? (
                      <button
                        type="button"
                        onClick={() => onSelectPolitician(tr.politician)}
                        className="font-semibold hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        {tr.politician}
                      </button>
                    ) : (
                      <span className="font-semibold">{tr.politician}</span>
                    )}
                    {tr.state && (
                      <span
                        className="text-[11px]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        ({tr.state})
                      </span>
                    )}
                  </div>
                  {tr.assetDescription && (
                    <div
                      className="mt-0.5 max-w-[240px] truncate text-[10px]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {tr.assetDescription}
                    </div>
                  )}
                </td>

                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="rounded border px-2 py-0.5 text-[11px] font-medium"
                      style={ELEVATED_CARD_STYLE}
                    >
                      {tr.chamber}
                    </span>
                    <span
                      className="rounded px-2 py-0.5 text-[11px] font-bold"
                      style={{ backgroundColor: pBadge.bg, color: pBadge.color }}
                      title={
                        tr.party === 'D'
                          ? 'Democrat'
                          : tr.party === 'R'
                            ? 'Republican'
                            : 'Independent'
                      }
                    >
                      {pBadge.label}
                    </span>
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
                    style={{ backgroundColor: txMeta.bg, color: txMeta.color }}
                  >
                    <span aria-hidden="true">{txMeta.arrow}</span>
                    <span>{tr.transactionType}</span>
                  </span>
                </td>

                <td className="px-3 py-2.5 text-right font-semibold">
                  {tr.amountRange}
                </td>

                <td className="px-3 py-2.5 text-right">
                  <div className="inline-flex items-center justify-end gap-1">
                    <span>Trade: {formatDateShort(tr.tradeDate)}</span>
                    {tr.sourceUrl && (
                      <a
                        href={tr.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open STOCK Act disclosure for ${tr.politician}`}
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
                    Disclosed: {formatDateShort(tr.disclosureDate)}
                    {lag !== null ? ` (+${lag}d)` : ''}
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
