import React from 'react';
import { Activity } from 'lucide-react';
import type { MacroQuote } from '@meridian/shared';
import {
  FlatDataCard,
  SurfaceTile,
  cn,
  uxFocusRing,
} from '../../design-system';
import { formatSignedPercent } from '../../lib/format';

export interface HomeMarketsStripProps {
  items: readonly MacroQuote[];
  onSelectSymbol: (symbol: string) => void;
  className?: string;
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

export const HomeMarketsStrip: React.FC<HomeMarketsStripProps> = ({
  items,
  onSelectSymbol,
  className = '',
}) => {
  return (
    <section
      aria-label="Markets"
      data-testid="overview-markets-strip"
      className={className}
    >
      <FlatDataCard
        padding="sm"
        header={
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-primary">Markets</h2>
            </div>
            <span className="tabular-nums font-mono text-xs text-muted">
              {items.length} Benchmarks
            </span>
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
              <SurfaceTile
                key={item.symbol}
                as="button"
                interactive
                pressable
                padding="xs"
                data-testid={`macro-pill-${item.symbol}`}
                onClick={() => onSelectSymbol(item.symbol)}
                aria-label={`Open ${item.label} (${item.symbol}) chart`}
                className={cn(
                  'flex min-w-[146px] shrink-0 flex-col justify-between px-3.5 py-2.5',
                  uxFocusRing(),
                )}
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
              </SurfaceTile>
            );
          })}
        </div>
      </FlatDataCard>
    </section>
  );
};
