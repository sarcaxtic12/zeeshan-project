import React, { useEffect, useMemo, useState } from 'react';
import { Calculator } from 'lucide-react';
import {
  tryConvertCadToUsd,
  tryConvertUsdToCad,
  type CurrencyCode,
} from '@meridian/shared';
import {
  AppPillButton,
  AppPillSegmentedControl,
  cn,
  uxSurface,
} from '../../design-system';
import { GlassVessel } from '../glass';
import { formatCurrency } from '../../lib/format';

export interface PositionCalculatorProps {
  symbol: string;
  priceUsd: number;
  fxRate: number | null | undefined;
  primaryCurrency?: CurrencyCode;
  className?: string;
}

type InputMode = 'shares' | 'amount';

export const PositionCalculator: React.FC<PositionCalculatorProps> = ({
  symbol,
  priceUsd,
  fxRate,
  primaryCurrency = 'USD',
  className = '',
}) => {
  const [mode, setMode] = useState<InputMode>('shares');
  const [amountCurrency, setAmountCurrency] =
    useState<CurrencyCode>(primaryCurrency);
  const [rawInput, setRawInput] = useState<string>('10');

  useEffect(() => {
    setAmountCurrency(primaryCurrency);
  }, [primaryCurrency]);

  const validFx =
    typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0
      ? fxRate
      : null;
  const safePriceUsd =
    Number.isFinite(priceUsd) && priceUsd > 0 ? priceUsd : 0;

  const computed = useMemo<{
    shares: number | null;
    totalUsd: number | null;
    totalCad: number | null;
  }>(() => {
    const parsed = Number.parseFloat(rawInput);
    const val = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;

    if (safePriceUsd <= 0) {
      return { shares: 0, totalUsd: 0, totalCad: validFx ? 0 : null };
    }

    if (mode === 'shares') {
      const totalUsd = val * safePriceUsd;
      const totalCad = tryConvertUsdToCad(totalUsd, validFx);
      return { shares: val, totalUsd, totalCad };
    }

    if (amountCurrency === 'CAD') {
      const totalUsd = tryConvertCadToUsd(val, validFx);
      const shares = totalUsd !== null ? totalUsd / safePriceUsd : null;
      return { shares, totalUsd, totalCad: val };
    }

    const totalUsd = val;
    const totalCad = tryConvertUsdToCad(totalUsd, validFx);
    const shares = totalUsd / safePriceUsd;
    return { shares, totalUsd, totalCad };
  }, [rawInput, mode, amountCurrency, safePriceUsd, validFx]);

  const presets =
    mode === 'shares'
      ? ['1', '10', '50', '100']
      : ['500', '1000', '5000', '10000'];

  const shareDisplay =
    computed.shares === null
      ? '—'
      : computed.shares === 0
        ? '0'
        : Number.isInteger(computed.shares)
          ? computed.shares.toLocaleString('en-US')
          : computed.shares.toFixed(4);

  return (
    <GlassVessel
      as="section"
      padding="md"
      className={className}
      aria-label={`${symbol} Position Calculator`}
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calculator
              className="h-4 w-4 text-[var(--accent)]"
              aria-hidden="true"
            />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Position Calculator
            </h3>
          </div>

          <AppPillSegmentedControl<InputMode>
            size="sm"
            ariaLabel="Calculator input mode"
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode);
              setRawInput(nextMode === 'shares' ? '10' : '1000');
            }}
            options={[
              { value: 'shares', label: 'Shares' },
              { value: 'amount', label: 'Amount' },
            ]}
          />
        </div>
      }
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <label htmlFor={`pos-calc-${symbol}`} className="sr-only">
            {mode === 'shares'
              ? `Number of ${symbol} shares`
              : `Dollar amount in ${amountCurrency}`}
          </label>
          <input
            id={`pos-calc-${symbol}`}
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            placeholder={mode === 'shares' ? 'Enter shares' : 'Enter amount'}
            className="h-11 w-full min-w-[140px] rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] ps-4 pe-16 font-mono text-base md:text-sm tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          {mode === 'shares' ? (
            <span className="pointer-events-none absolute end-4 top-1/2 -translate-y-1/2 text-xs font-medium uppercase text-[var(--text-muted)]">
              shares
            </span>
          ) : (
            <AppPillButton
              size="xs"
              variant="glass"
              onClick={() =>
                setAmountCurrency((prev) => (prev === 'USD' ? 'CAD' : 'USD'))
              }
              aria-label={`Toggle input currency (currently ${amountCurrency})`}
              className="absolute end-1.5 top-1/2 -translate-y-1/2 font-mono font-semibold"
            >
              {amountCurrency}
            </AppPillButton>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {presets.map((preset) => (
            <AppPillButton
              key={preset}
              size="sm"
              variant="subtle"
              active={rawInput === preset}
              onClick={() => setRawInput(preset)}
              className="font-mono tabular-nums"
            >
              {mode === 'shares'
                ? `${preset} sh`
                : `${amountCurrency === 'CAD' ? 'CA$' : '$'}${Number(preset).toLocaleString('en-US')}`}
            </AppPillButton>
          ))}
        </div>
      </div>

      {safePriceUsd <= 0 && (
        <p className="mt-2.5 text-xs text-[var(--warn-text)]">
          Live price is not available right now — estimates will update once a quote loads.
        </p>
      )}

      <div
        className={cn(
          uxSurface({
            tier: 'nested',
            radius: 'nested',
            padding: 'sm',
            border: 'hairline',
          }),
          'mt-3.5 grid grid-cols-1 gap-2 tabular-nums sm:grid-cols-3',
        )}
      >
        <div>
          <div className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
            Est. Shares
          </div>
          <div
            className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]"
            data-testid="calc-shares"
          >
            {shareDisplay}{' '}
            <span className="text-xs text-[var(--text-muted)]">{symbol}</span>
          </div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
            Total USD
          </div>
          <div
            className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]"
            data-testid="calc-usd"
          >
            {formatCurrency(computed.totalUsd, 'USD')}
          </div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
            Total CAD
          </div>
          <div
            className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]"
            data-testid="calc-cad"
          >
            {formatCurrency(computed.totalCad, 'CAD')}
          </div>
        </div>
      </div>
    </GlassVessel>
  );
};
