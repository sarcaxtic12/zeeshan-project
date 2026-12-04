import React from 'react';
import { Activity } from 'lucide-react';
import type { DataProvenance, MacroQuote } from '@meridian/shared';
import { GlassBadge, GlassVessel } from '../glass';
import { formatSignedPercent } from '../../lib/format';

export interface OverviewMarketsStripProps {
  items: readonly MacroQuote[];
  fxRate: number;
  fxSource?: string;
  provenance: DataProvenance;
  onSelectSymbol: (symbol: string) => void;
}

function formatMacroPrice(quote: MacroQuote): string {
  if (!Number.isFinite(quote.price) || quote.price <= 0) return '—';
  if (quote.unit === '%') {
    return `${quote.price.toFixed(2)}%`;
  }
  if (quote.category === 'crypto' || quote.price >= 1000) {
    return quote.price.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  }
  return quote.price.toFixed(2);
}

export const OverviewMarketsStrip: React.FC<OverviewMarketsStripProps> = ({
  items,
  fxRate,
  fxSource,
  provenance,
  onSelectSymbol,
}) => {
  return (
    <section aria-label="Markets">
      <GlassVessel
        padding="sm"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-accent" aria-hidden="true" />
              <span className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Markets
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="tabular-nums font-mono text-xs font-medium text-secondary">
                USD/CAD{' '}
                <strong className="text-primary">{fxRate.toFixed(4)}</strong> (
                {fxSource || 'BoC'})
              </span>
              <GlassBadge
                size="xs"
                variant="provenance"
                value={provenance}
              />
            </div>
          </div>
        }
      >
        <div
          data-testid="macro-pulse-strip"
          className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1 pt-0.5"
        >
          {items.map((item) => {
            const isGain = item.changePct > 0.05;
            const isLoss = item.changePct < -0.05;
            return (
              <button
                key={item.symbol}
                type="button"
                data-testid={`macro-pill-${item.symbol}`}
                onClick={() => onSelectSymbol(item.symbol)}
                aria-label={`Open ${item.label} (${item.symbol}) chart`}
                className="flex min-w-[146px] shrink-0 cursor-pointer flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-primary">
                    {item.shortLabel ?? item.label}
                  </span>
                  <span className="font-mono text-xs text-muted">
                    {item.symbol}
                  </span>
                </div>

                <div className="mt-1.5 flex w-full items-baseline justify-between gap-2">
                  <span className="tabular-nums font-mono text-sm font-bold text-primary">
                    {item.provenance === 'unavailable'
                      ? 'Unavailable'
                      : formatMacroPrice(item)}
                  </span>
                  {item.provenance !== 'unavailable' && (
                    <span
                      className={`tabular-nums font-mono text-xs font-semibold ${
                        isGain
                          ? 'text-gain-text'
                          : isLoss
                            ? 'text-loss-text'
                            : 'text-secondary'
                      }`}
                    >
                      {formatSignedPercent(item.changePct, { withArrow: true })}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </GlassVessel>
    </section>
  );
};
