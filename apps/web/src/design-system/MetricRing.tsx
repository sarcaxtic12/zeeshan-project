import React from 'react';
import { cn } from './cn';
import { uxMotion, uxRadius } from './ux';

export type MetricRingSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'hero';
export type MetricRingTone = 'neutral' | 'accent' | 'gain' | 'loss' | 'warn';

export interface MetricRingProps {
  children?: React.ReactNode;
  label?: React.ReactNode;
  sublabel?: React.ReactNode;
  /** Radial progress value (accepts 0..1 or 0..100). */
  progress?: number;
  tone?: MetricRingTone;
  size?: MetricRingSize;
  sizePx?: number;
  loading?: boolean;
  loadingLabel?: string;
  pulseBead?: MetricRingTone;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  active?: boolean;
  ariaLabel?: string;
  title?: string;
  className?: string;
  'data-testid'?: string;
}

const SIZE_PX_MAP: Record<MetricRingSize, number> = {
  xs: 34,
  sm: 44,
  md: 56,
  lg: 76,
  xl: 108,
  hero: 148,
};

const TONE_STROKE_MAP: Record<MetricRingTone, string> = {
  neutral: 'var(--text-secondary)',
  accent: 'var(--accent)',
  gain: 'var(--gain)',
  loss: 'var(--loss)',
  warn: 'var(--warn)',
};

const BEAD_BG_MAP: Record<MetricRingTone, string> = {
  neutral: 'bg-[var(--text-muted)]',
  accent: 'bg-[var(--accent)]',
  gain: 'bg-[var(--gain)]',
  loss: 'bg-[var(--loss)]',
  warn: 'bg-[var(--warn)]',
};

function normalizeProgress(value?: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value <= 1 && value >= 0) {
    return value;
  }
  return Math.max(0, Math.min(100, value)) / 100;
}

/**
 * Lightweight Flat 2D concentric SVG radial progress/status ring (`data-layer="content"`).
 * Replaces legacy `GlassOrb` with zero specular blur and proper ARIA semantics.
 */
export const MetricRing: React.FC<MetricRingProps> = ({
  children,
  label,
  sublabel,
  progress,
  tone = 'neutral',
  size = 'md',
  sizePx,
  loading = false,
  loadingLabel = 'Loading…',
  pulseBead,
  onClick,
  active = false,
  ariaLabel,
  title,
  className,
  'data-testid': dataTestId,
}) => {
  const diameter = sizePx ?? SIZE_PX_MAP[size];
  const isInteractive = typeof onClick === 'function';
  const normalizedProgress = normalizeProgress(progress);
  const hasProgress = !loading && normalizedProgress !== null;
  const strokeWidth = diameter >= 100 ? 3.5 : diameter >= 56 ? 2.75 : 2.25;
  const radius = Math.max(1, (diameter - strokeWidth) / 2 - 1);
  const circumference = 2 * Math.PI * radius;
  const strokeColor = TONE_STROKE_MAP[tone];
  const resolvedAriaLabel = ariaLabel ?? (loading ? loadingLabel : undefined);

  const sharedClassName = cn(
    'relative inline-flex aspect-square shrink-0 select-none flex-col items-center justify-center bg-[var(--surface-default)] text-center shadow-[var(--shadow-orb)]',
    uxRadius('pill'),
    uxMotion('micro'),
    hasProgress ? '' : 'border border-[var(--border-subtle)]',
    active && 'bg-[var(--surface-elevated)] ring-2 ring-[var(--accent)]',
    isInteractive &&
      cn(
        'cursor-pointer pill-hover-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
        !hasProgress && 'hover:border-[var(--border-strong)]',
      ),
    className,
  );

  const innerContent = (
    <>
      {loading && (
        <span
          aria-hidden="true"
          className="lg-orbital-spin pointer-events-none absolute inset-0.5 rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent)]"
        />
      )}

      {hasProgress && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${diameter} ${diameter}`}
          className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
        >
          <circle
            cx={diameter / 2}
            cy={diameter / 2}
            r={radius}
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={diameter / 2}
            cy={diameter / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - normalizedProgress)}
          />
        </svg>
      )}

      <span className="relative z-10 flex w-full max-w-[78%] flex-col items-center justify-center px-1.5 text-center leading-tight">
        {children}
        {label !== undefined && (
          <span
            className={cn(
              'w-full truncate tabular-nums font-semibold text-[var(--text-primary)]',
              diameter >= 96 ? 'text-xs md:text-sm' : 'text-xs',
            )}
          >
            {label}
          </span>
        )}
        {sublabel !== undefined && (
          <span className="w-full truncate tabular-nums text-xs font-medium text-[var(--text-secondary)]">
            {sublabel}
          </span>
        )}
      </span>

      {pulseBead && (
        <span
          aria-hidden="true"
          data-testid="metric-ring-bead"
          className={cn(
            'absolute z-20 rounded-full ring-2 ring-[var(--surface-canvas)]',
            diameter <= 40
              ? '-right-0.5 -top-0.5 h-2 w-2'
              : 'right-1 top-1 h-2.5 w-2.5',
            BEAD_BG_MAP[pulseBead],
          )}
        />
      )}
    </>
  );

  if (isInteractive) {
    return (
      <button
        type="button"
        data-layer="content"
        onClick={onClick}
        aria-label={resolvedAriaLabel}
        aria-busy={loading || undefined}
        title={title}
        data-testid={dataTestId ?? (loading ? 'metric-ring-loading' : 'metric-ring')}
        style={{ width: `${diameter}px`, height: `${diameter}px` }}
        className={sharedClassName}
      >
        {innerContent}
      </button>
    );
  }

  return (
    <div
      role={resolvedAriaLabel ? 'img' : undefined}
      data-layer="content"
      aria-label={resolvedAriaLabel}
      aria-busy={loading || undefined}
      title={title}
      data-testid={dataTestId ?? (loading ? 'metric-ring-loading' : 'metric-ring')}
      style={{ width: `${diameter}px`, height: `${diameter}px` }}
      className={sharedClassName}
    >
      {innerContent}
    </div>
  );
};

MetricRing.displayName = 'MetricRing';
