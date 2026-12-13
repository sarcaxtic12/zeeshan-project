import React from 'react';
import {
  tryConvertUsdToCad,
  type CurrencyCode,
  type DataProvenance,
} from '@meridian/shared';
import { AppStatusBadge } from '../../design-system';
import {
  formatDualPrice,
  formatSignedDollar,
  formatSignedPercent,
} from '../../lib/format';

export interface DualPriceProps {
  priceUsd: number;
  fxRate: number | null | undefined;
  primaryCurrency?: CurrencyCode;
  changePct?: number;
  changeUsd?: number;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  flashDirection?: 'up' | 'down' | null;
  isStale?: boolean;
  provenance?: DataProvenance;
  layout?: 'inline' | 'stacked';
  className?: string;
}

const SIZE_CLASSES: Record<
  NonNullable<DualPriceProps['size']>,
  { primary: string; secondary: string; delta: string }
> = {
  sm: {
    primary: 'text-sm font-semibold',
    secondary: 'text-xs',
    delta: 'text-xs',
  },
  md: {
    primary: 'text-base font-semibold',
    secondary: 'text-xs',
    delta: 'text-xs',
  },
  lg: {
    primary: 'text-xl font-semibold',
    secondary: 'text-sm',
    delta: 'text-sm',
  },
  xl: {
    primary: 'text-2xl sm:text-3xl font-semibold tracking-tight',
    secondary: 'text-sm sm:text-base',
    delta: 'text-sm',
  },
};

export const DualPrice: React.FC<DualPriceProps> = ({
  priceUsd,
  fxRate,
  primaryCurrency = 'USD',
  changePct,
  changeUsd,
  size = 'md',
  flashDirection = null,
  isStale = false,
  provenance,
  layout = 'inline',
  className = '',
}) => {
  const isUnavailable =
    provenance === 'unavailable' ||
    !Number.isFinite(priceUsd) ||
    priceUsd <= 0;
  const formatted = formatDualPrice(
    isUnavailable ? null : priceUsd,
    fxRate,
    primaryCurrency,
  );
  const styles = SIZE_CLASSES[size];

  const flashClass =
    flashDirection === 'up'
      ? 'tick-up'
      : flashDirection === 'down'
        ? 'tick-down'
        : '';

  const prevPrice = priceUsd - (changeUsd ?? 0);
  const effectiveChange =
    changePct !== undefined
      ? changePct
      : changeUsd !== undefined && priceUsd > 0 && Math.abs(prevPrice) > 1e-9
        ? (changeUsd / prevPrice) * 100
        : undefined;

  const isUp = effectiveChange !== undefined && effectiveChange > 0.0001;
  const isDown = effectiveChange !== undefined && effectiveChange < -0.0001;
  const deltaColor = isUp
    ? 'text-[var(--gain-text)]'
    : isDown
      ? 'text-[var(--loss-text)]'
      : 'text-[var(--text-secondary)]';

  const changePrimaryVal =
    changeUsd !== undefined
      ? primaryCurrency === 'CAD'
        ? tryConvertUsdToCad(changeUsd, fxRate)
        : changeUsd
      : undefined;

  return (
    <div
      aria-live="off"
      className={`inline-flex ${
        layout === 'stacked'
          ? 'flex-col items-start gap-0.5'
          : 'flex-wrap items-baseline gap-x-2.5 gap-y-0.5'
      } ${flashClass} ${className}`}
    >
      <div className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className={`font-mono tabular-nums text-[var(--text-primary)] ${styles.primary}`}
          data-testid="dual-price-primary"
        >
          {formatted.primary}
          <span className="ml-1 text-[0.68em] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            {formatted.primaryCode}
          </span>
        </span>
        <span className="select-none text-[var(--text-muted)]" aria-hidden="true">
          /
        </span>
        <span
          className={`font-mono tabular-nums text-[var(--text-secondary)] ${styles.secondary}`}
          data-testid="dual-price-secondary"
        >
          {formatted.secondary}
          <span className="ml-1 text-[0.78em] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            {formatted.secondaryCode}
          </span>
        </span>
      </div>

      {(effectiveChange !== undefined || changePrimaryVal !== undefined) && (
        <span
          className={`inline-flex items-center gap-1 font-mono font-medium tabular-nums ${styles.delta} ${deltaColor}`}
        >
          <span aria-hidden="true">{isUp ? '▲' : isDown ? '▼' : '•'}</span>
          {effectiveChange !== undefined && (
            <span className="sr-only">
              {`Change ${formatSignedPercent(effectiveChange, { withArrow: true })}`}
            </span>
          )}
          {changePrimaryVal !== undefined && (
            <span>
              {formatSignedDollar(changePrimaryVal, primaryCurrency)}
            </span>
          )}
          {effectiveChange !== undefined && (
            <span aria-hidden={true}>
              {changePrimaryVal !== undefined
                ? `(${formatSignedPercent(effectiveChange)})`
                : formatSignedPercent(effectiveChange)}
            </span>
          )}
        </span>
      )}

      {provenance && provenance !== 'live' ? (
        <AppStatusBadge variant="provenance" value={provenance} size="xs" />
      ) : isStale ? (
        <AppStatusBadge tone="warn" size="xs" title="Showing last known cached price">
          Delayed
        </AppStatusBadge>
      ) : null}
    </div>
  );
};
