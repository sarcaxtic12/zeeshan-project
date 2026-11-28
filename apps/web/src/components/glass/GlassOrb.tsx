import React from 'react';

export type GlassOrbSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'hero';
export type GlassOrbTone = 'neutral' | 'accent' | 'gain' | 'loss' | 'warn';

export interface GlassOrbProps {
  /** Custom inner content (icon, metric, currency code, etc.). */
  children?: React.ReactNode;
  /** Primary short text inside or alongside the orb. */
  label?: React.ReactNode;
  /** Secondary caption inside the orb. */
  sublabel?: React.ReactNode;
  /** Radial progress value (accepts 0..1 or 0..100). */
  progress?: number;
  /** Semantic color tone for progress arc and status dot. */
  tone?: GlassOrbTone;
  /** Preset diameter scale. Defaults to 'md'. */
  size?: GlassOrbSize;
  /** Explicit pixel diameter override. */
  sizePx?: number;
  /** Renders a simple CSS circular spinner around the circumference while loading. */
  loading?: boolean;
  /** Accessible status label while loading. Defaults to 'Analyzing with Gemini...'. */
  loadingLabel?: string;
  /** Renders a static status dot on the orb perimeter. */
  pulseBead?: GlassOrbTone;
  /** Retained for prop compatibility; unused in flat 2D mode. */
  magnetismPx?: number;
  /** Optional click handler (renders as button). */
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  /** Active/selected visual state. */
  active?: boolean;
  /** Accessible label. */
  ariaLabel?: string;
  /** Tooltip title. */
  title?: string;
  className?: string;
  'data-testid'?: string;
}

const SIZE_PX_MAP: Record<GlassOrbSize, number> = {
  xs: 34,
  sm: 44,
  md: 56,
  lg: 76,
  xl: 108,
  hero: 148,
};

const TONE_STROKE_MAP: Record<GlassOrbTone, string> = {
  neutral: 'var(--text-secondary)',
  accent: 'var(--accent)',
  gain: 'var(--gain)',
  loss: 'var(--loss)',
  warn: 'var(--warn)',
};

const BEAD_BG_MAP: Record<GlassOrbTone, string> = {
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
 * Flat 2D circular pill (`aspect-square rounded-full`) with SVG radial progress
 * circle, optional static status dot, and CSS border spinner when loading.
 */
export const GlassOrb: React.FC<GlassOrbProps> = ({
  children,
  label,
  sublabel,
  progress,
  tone = 'neutral',
  size = 'md',
  sizePx,
  loading = false,
  loadingLabel = 'Analyzing with Gemini...',
  pulseBead,
  magnetismPx: _magnetismPx,
  onClick,
  active = false,
  ariaLabel,
  title,
  className = '',
  'data-testid': dataTestId,
}) => {
  const diameter = sizePx ?? SIZE_PX_MAP[size];
  const isInteractive = typeof onClick === 'function';

  const normalizedProgress = normalizeProgress(progress);
  const strokeWidth = diameter >= 100 ? 3.5 : diameter >= 56 ? 2.75 : 2.25;
  const radius = (diameter - strokeWidth * 2 - 4) / 2;
  const circumference = 2 * Math.PI * Math.max(1, radius);
  const strokeColor = TONE_STROKE_MAP[tone];

  const Component = isInteractive ? 'button' : 'div';

  return (
    <Component
      type={isInteractive ? 'button' : undefined}
      onClick={onClick}
      aria-label={ariaLabel ?? (loading ? loadingLabel : undefined)}
      aria-busy={loading || undefined}
      title={title}
      data-testid={dataTestId ?? (loading ? 'glass-orb-loading' : 'glass-orb')}
      style={{
        width: `${diameter}px`,
        height: `${diameter}px`,
      }}
      className={`relative inline-flex aspect-square shrink-0 select-none flex-col items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-center transition-colors ${
        active ? 'bg-[var(--bg-elevated)] ring-2 ring-[var(--accent)]' : ''
      } ${
        isInteractive
          ? 'cursor-pointer hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
          : ''
      } ${className}`}
    >
      {/* Simple CSS border spinner when loading */}
      {loading && (
        <span
          aria-hidden="true"
          className="lg-orbital-spin pointer-events-none absolute inset-0.5 rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--accent)]"
        />
      )}

      {/* SVG Radial Progress Arc */}
      {!loading && normalizedProgress !== null && (
        <svg
          aria-hidden="true"
          width={diameter}
          height={diameter}
          viewBox={`0 0 ${diameter} ${diameter}`}
          className="pointer-events-none absolute inset-0 -rotate-90"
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

      {/* Interior Content */}
      <div
        className={`relative z-10 flex flex-col items-center justify-center leading-tight ${
          diameter >= 96 ? 'px-3' : 'px-1.5'
        }`}
      >
        {children}
        {label !== undefined && (
          <span
            className={`tabular-nums font-semibold text-[var(--text-primary)] ${
              diameter >= 96
                ? 'text-xs md:text-sm'
                : diameter <= 36
                  ? 'text-[9px]'
                  : 'text-[11px] md:text-xs'
            }`}
          >
            {label}
          </span>
        )}
        {sublabel !== undefined && (
          <span className="tabular-nums max-w-full truncate text-[9px] font-medium text-[var(--text-secondary)]">
            {sublabel}
          </span>
        )}
      </div>

      {/* Optional Static Status Dot */}
      {pulseBead && (
        <span
          aria-hidden="true"
          data-testid="glass-orb-pulse-bead"
          className={`absolute z-20 rounded-full ring-2 ring-[var(--bg-canvas)] ${
            diameter <= 40
              ? '-right-0.5 -top-0.5 h-2 w-2'
              : 'right-1 top-1 h-2.5 w-2.5'
          } ${BEAD_BG_MAP[pulseBead]}`}
        />
      )}
    </Component>
  );
};
