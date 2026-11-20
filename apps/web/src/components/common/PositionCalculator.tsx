import React, { useMemo, useState } from 'react';
import { Calculator } from 'lucide-react';
import { convertUsdToCad, type CurrencyCode } from '@meridian/shared';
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
    mode === 'shares' ? ['1', '10', '50', '100'] : ['500', '1000', '5000', '10000'];

  const shareDisplay =
    computed.shares === 0
      ? '0'
      : Number.isInteger(computed.shares)
        ? computed.shares.toLocaleString('en-US')
        : computed.shares.toFixed(4);

  return (
    <section
      className={`theme-surface p-4 ${className}`}
      aria-label={`${symbol} Position Calculator`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-accent" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-secondary">
            Position Calculator
          </h3>
        </div>

        <div
          className="inline-flex rounded-md border border-subtle bg-elevated p-0.5 text-xs"
          role="group"
          aria-label="Calculator input mode"
        >
          <button
            type="button"
            onClick={() => {
              setMode('shares');
              setRawInput('10');
            }}
            className={`rounded-sm px-2.5 py-1 font-medium transition-colors ${
              mode === 'shares'
                ? 'bg-accent text-accent-fg'
                : 'text-secondary hover:text-primary'
            }`}
          >
            Shares
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('amount');
              setRawInput('1000');
            }}
            className={`rounded-sm px-2.5 py-1 font-medium transition-colors ${
              mode === 'amount'
                ? 'bg-accent text-accent-fg'
                : 'text-secondary hover:text-primary'
            }`}
          >
            Amount
          </button>
        </div>
      </div>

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
            className="h-11 w-full rounded-md border border-subtle bg-input px-3 pr-20 font-mono text-sm tabular-nums text-primary placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {mode === 'shares' ? (
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium uppercase text-muted">
              shares
            </span>
          ) : (
            <button
              type="button"
              onClick={() =>
                setAmountCurrency((prev) => (prev === 'USD' ? 'CAD' : 'USD'))
              }
              aria-label={`Toggle input currency (currently ${amountCurrency})`}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded border border-subtle bg-elevated px-2 py-1 font-mono text-xs font-semibold text-primary hover:bg-hover"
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
              className={`min-h-[36px] rounded border px-2.5 py-1 font-mono text-xs tabular-nums transition-colors ${
                rawInput === preset
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-subtle bg-elevated text-secondary hover:border-strong hover:text-primary'
              }`}
            >
              {mode === 'shares'
                ? `${preset} sh`
                : `${amountCurrency === 'CAD' ? 'CA$' : '$'}${Number(preset).toLocaleString('en-US')}`}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 rounded border border-subtle bg-elevated p-3 sm:grid-cols-3">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">
            Est. Shares
          </div>
          <div
            className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-primary"
            data-testid="calc-shares"
          >
            {shareDisplay} <span className="text-xs text-muted">{symbol}</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">
            Total USD
          </div>
          <div
            className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-primary"
            data-testid="calc-usd"
          >
            {formatCurrency(computed.totalUsd, 'USD')}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase tracking-wider text-muted">
            Total CAD
          </div>
          <div
            className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-primary"
            data-testid="calc-cad"
          >
            {formatCurrency(computed.totalCad, 'CAD')}
          </div>
        </div>
      </div>
    </section>
  );
};
