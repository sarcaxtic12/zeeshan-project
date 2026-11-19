import React from 'react';
import { convertUsdToCad, type CurrencyCode } from '@meridian/shared';
import {
  formatDualPrice,
  formatSignedDollar,
  formatSignedPercent,
} from '../../lib/format';

export interface DualPriceProps {
  priceUsd: number;
  fxRate: number;
  primaryCurrency?: CurrencyCode;
  changePct?: number;
  changeUsd?: number;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  flashDirection?: 'up' | 'down' | null;
  isStale?: boolean;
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
  layout = 'inline',
  className = '',
}) => {
  const formatted = formatDualPrice(priceUsd, fxRate, primaryCurrency);
  const styles = SIZE_CLASSES[size];

  const flashClass =
    flashDirection === 'up'
      ? 'tick-up'
      : flashDirection === 'down'
        ? 'tick-down'
        : '';

  const effectiveChange =
    changePct !== undefined
      ? changePct
      : changeUsd !== undefined && priceUsd > 0
        ? (changeUsd / (priceUsd - changeUsd)) * 100
        : undefined;

  const isUp = effectiveChange !== undefined && effectiveChange > 0.0001;
  const isDown = effectiveChange !== undefined && effectiveChange < -0.0001;
  const deltaColor = isUp
    ? 'text-gain-text'
    : isDown
      ? 'text-loss-text'
      : 'text-secondary';

  const changePrimaryVal =
    changeUsd !== undefined
      ? primaryCurrency === 'CAD'
        ? convertUsdToCad(changeUsd, fxRate)
        : changeUsd
      : undefined;

  return (
    <div
      className={`inline-flex ${
        layout === 'stacked'
          ? 'flex-col items-start gap-0.5'
          : 'flex-wrap items-baseline gap-x-2.5 gap-y-0.5'
      } ${flashClass} ${className}`}
    >
      <div className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className={`font-mono tabular-nums text-primary ${styles.primary}`}
          data-testid="dual-price-primary"
        >
          {formatted.primary}
          <span className="ml-1 text-[0.68em] font-medium uppercase tracking-wider text-muted">
            {formatted.primaryCode}
          </span>
        </span>
        <span className="text-muted select-none" aria-hidden="true">
          /
        </span>
        <span
          className={`font-mono tabular-nums text-secondary ${styles.secondary}`}
          data-testid="dual-price-secondary"
        >
          {formatted.secondary}
          <span className="ml-1 text-[0.78em] font-medium uppercase tracking-wider text-muted">
            {formatted.secondaryCode}
          </span>
        </span>
      </div>

      {(effectiveChange !== undefined || changePrimaryVal !== undefined) && (
        <span
          className={`inline-flex items-center gap-1 font-mono tabular-nums font-medium ${styles.delta} ${deltaColor}`}
          aria-label={`Change ${
            effectiveChange !== undefined
              ? formatSignedPercent(effectiveChange, { withArrow: true })
              : ''
          }`}
        >
          <span aria-hidden="true">
            {isUp ? '▲' : isDown ? '▼' : '•'}
          </span>
          {changePrimaryVal !== undefined && (
            <span>{formatSignedDollar(changePrimaryVal, primaryCurrency)}</span>
          )}
          {effectiveChange !== undefined && (
            <span>
              {changePrimaryVal !== undefined
                ? `(${formatSignedPercent(effectiveChange)})`
                : formatSignedPercent(effectiveChange)}
            </span>
          )}
        </span>
      )}

      {isStale && (
        <span
          className="inline-flex items-center rounded border border-warn/40 bg-warn-soft px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-warn-text"
          title="Showing last known cached price"
        >
          Delayed
        </span>
      )}
    </div>
  );
};
