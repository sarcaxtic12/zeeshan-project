import React, { useEffect, useMemo, useState } from 'react';
import { Calculator } from 'lucide-react';
import { convertUsdToCad, type CurrencyCode } from '@meridian/shared';
import { GlassVessel } from '../glass';
import { formatCurrency } from '../../lib/format';

export interface PositionCalculatorProps {
  symbol: string;
  priceUsd: number;
  fxRate: number;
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

  const safeFx = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1.38;
  const safePriceUsd =
    Number.isFinite(priceUsd) && priceUsd > 0 ? priceUsd : 0;

  const computed = useMemo(() => {
    const parsed = Number.parseFloat(rawInput);
    const val = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;

    if (safePriceUsd <= 0) {
      return { shares: 0, totalUsd: 0, totalCad: 0 };
    }

    if (mode === 'shares') {
      const totalUsd = val * safePriceUsd;
      const totalCad = convertUsdToCad(totalUsd, safeFx);
      return { shares: val, totalUsd, totalCad };
    }

    const totalUsd = amountCurrency === 'CAD' ? val / safeFx : val;
    const totalCad =
      amountCurrency === 'CAD' ? val : convertUsdToCad(totalUsd, safeFx);
    const shares = totalUsd / safePriceUsd;
    return { shares, totalUsd, totalCad };
  }, [rawInput, mode, amountCurrency, safePriceUsd, safeFx]);

  const presets =
    mode === 'shares'
      ? ['1', '10', '50', '100']
      : ['500', '1000', '5000', '10000'];

  const shareDisplay =
    computed.shares === 0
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

          <div
            className="lg-surface lg-surface-subtle inline-flex rounded-full p-0.5 text-xs"
            role="group"
            aria-label="Calculator input mode"
          >
            <button
              type="button"
              aria-pressed={mode === 'shares'}
              onClick={() => {
                setMode('shares');
                setRawInput('10');
              }}
              className={`rounded-full px-3 py-1 transition-colors ${
                mode === 'shares'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-semibold'
                  : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Shares
            </button>
            <button
              type="button"
              aria-pressed={mode === 'amount'}
              onClick={() => {
                setMode('amount');
                setRawInput('1000');
              }}
              className={`rounded-full px-3 py-1 transition-colors ${
                mode === 'amount'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-semibold'
                  : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Amount
            </button>
          </div>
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
            <button
              type="button"
              onClick={() =>
                setAmountCurrency((prev) => (prev === 'USD' ? 'CAD' : 'USD'))
              }
              aria-label={`Toggle input currency (currently ${amountCurrency})`}
              className="coarse-hit-target absolute end-1.5 top-1/2 -translate-y-1/2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1 font-mono text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              {amountCurrency}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setRawInput(preset)}
              className={`coarse-hit-target min-h-[36px] rounded-full border px-3 py-1 font-mono text-xs tabular-nums transition-colors ${
                rawInput === preset
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-low)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
              }`}
            >
              {mode === 'shares'
                ? `${preset} sh`
                : `${amountCurrency === 'CAD' ? 'CA$' : '$'}${Number(preset).toLocaleString('en-US')}`}
            </button>
          ))}
        </div>
      </div>

      {safePriceUsd <= 0 && (
        <p className="mt-2.5 text-xs text-[var(--warn-text)]">
          Live price is not available right now — estimates will update once a quote loads.
        </p>
      )}

      <div className="lg-reading-well mt-3.5 grid grid-cols-1 gap-2 rounded-2xl p-3.5 sm:grid-cols-3">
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
