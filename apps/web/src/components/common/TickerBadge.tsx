import React from 'react';
import { formatSignedPercent } from '../../lib/format';

export interface TickerBadgeProps {
  symbol: string;
  name?: string;
  changePct?: number;
  isBenchmark?: boolean;
  onClick?: (symbol: string) => void;
  size?: 'sm' | 'md';
  className?: string;
}

export const TickerBadge: React.FC<TickerBadgeProps> = ({
  symbol,
  name,
  changePct,
  isBenchmark = false,
  onClick,
  size = 'md',
  className = '',
}) => {
  const isUp = changePct !== undefined && changePct > 0.0001;
  const isDown = changePct !== undefined && changePct < -0.0001;
  const deltaClass = isUp
    ? 'text-[var(--gain-text)]'
    : isDown
      ? 'text-[var(--loss-text)]'
      : 'text-[var(--text-secondary)]';

  const content = (
    <>
      <span
        className={`font-mono font-semibold tracking-tight ${
          size === 'sm' ? 'text-xs' : 'text-sm'
        } ${isBenchmark ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'}`}
      >
        {symbol}
      </span>
      {name && (
        <span className="max-w-[140px] truncate text-xs text-[var(--text-secondary)]">
          {name}
        </span>
      )}
      {changePct !== undefined && (
        <span
          className={`font-mono text-xs font-medium tabular-nums ${deltaClass}`}
        >
          {formatSignedPercent(changePct, { withArrow: true })}
        </span>
      )}
    </>
  );

  const baseClass = `coarse-hit-target inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 ${
    size === 'sm' ? 'py-1' : 'py-1.5'
  } ${className}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={() => onClick(symbol)}
        className={`${baseClass} cursor-pointer transition-colors hover:border-[var(--accent)] hover:bg-[var(--surface-hover)]`}
      >
        {content}
      </button>
    );
  }

  return <span className={baseClass}>{content}</span>;
};
