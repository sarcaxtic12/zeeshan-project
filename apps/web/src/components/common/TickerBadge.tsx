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
    ? 'text-gain-text'
    : isDown
      ? 'text-loss-text'
      : 'text-secondary';

  const content = (
    <>
      <span
        className={`font-mono font-semibold tracking-tight ${
          size === 'sm' ? 'text-xs' : 'text-sm'
        } ${isBenchmark ? 'text-accent' : 'text-primary'}`}
      >
        {symbol}
      </span>
      {name && (
        <span className="max-w-[140px] truncate text-xs text-secondary">
          {name}
        </span>
      )}
      {changePct !== undefined && (
        <span
          className={`font-mono text-xs tabular-nums font-medium ${deltaClass}`}
        >
          {formatSignedPercent(changePct, { withArrow: true })}
        </span>
      )}
    </>
  );

  const baseClass = `inline-flex items-center gap-2 rounded-md border border-subtle bg-elevated px-2.5 ${
    size === 'sm' ? 'py-1' : 'py-1.5'
  } ${className}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={() => onClick(symbol)}
        className={`${baseClass} cursor-pointer transition-colors hover:border-strong hover:bg-hover`}
      >
        {content}
      </button>
    );
  }

  return <span className={baseClass}>{content}</span>;
};
