import React from 'react';
import { useSpecularSurface } from '../../engine/liquidGlass';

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
  /** Semantic color tone for progress arc, pulse bead, and rim tint. */
  tone?: GlassOrbTone;
  /** Preset diameter scale. Defaults to 'md'. */
  size?: GlassOrbSize;
  /** Explicit pixel diameter override. */
  sizePx?: number;
  /**
   * Live AI Analysis Pulse orbital spinner variant.
   * Renders a delicate circular Liquid Glass orbital spinner around the circumference.
   */
  loading?: boolean;
  /** Accessible status label while loading. Defaults to 'Analyzing with Gemini...'. */
  loadingLabel?: string;
  /** Renders a subtle breathing status bead on the orb perimeter. */
  pulseBead?: GlassOrbTone;
  /** Maximum magnetic pull toward pointer in pixels (strictly clamped <= 3px). Defaults to 2.5. */
  magnetismPx?: number;
  /** Optional click handler (renders as button with gel-press spring rebound). */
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
 * True circular translucent Liquid Glass orb (`aspect-square rounded-full`) with
 * SVG radial progress arc, pointer magnetism (<= 3px), optional breathing status bead,
 * and Live AI Analysis Pulse orbital spinner variant.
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
  magnetismPx = 2.5,
  onClick,
  active = false,
  ariaLabel,
  title,
  className = '',
  'data-testid': dataTestId,
}) => {
  const diameter = sizePx ?? SIZE_PX_MAP[size];
  const clampedMagnetism = Math.max(0, Math.min(3, magnetismPx));
  const isInteractive = typeof onClick === 'function';

  const { ref, pressHandlers } = useSpecularSurface<HTMLElement>({
    kind: 'orb',
    specular: true,
    magnetismPx: clampedMagnetism,
    gelPress: isInteractive,
    spring: 'snappy',
  });

  const normalizedProgress = normalizeProgress(progress);
  const strokeWidth = diameter >= 100 ? 3.5 : diameter >= 56 ? 2.75 : 2.25;
  const radius = (diameter - strokeWidth * 2 - 4) / 2;
  const circumference = 2 * Math.PI * Math.max(1, radius);
  const strokeColor = TONE_STROKE_MAP[tone];

  const Component = isInteractive ? 'button' : 'div';

  return (
    <Component
      ref={ref as React.RefObject<never>}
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
      className={`lg-surface relative inline-flex aspect-square shrink-0 select-none flex-col items-center justify-center rounded-full text-center ${
        active
          ? 'lg-surface-elevated ring-2 ring-[var(--accent)]/35'
          : ''
      } ${
        isInteractive
          ? 'cursor-pointer hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
          : ''
      } ${className}`}
      {...(isInteractive ? pressHandlers : {})}
    >
      <span aria-hidden="true" className="lg-specular-layer rounded-full" />
      <span aria-hidden="true" className="lg-specular-rim rounded-full" />

      {/* SVG Radial Progress Arc or Live AI Analysis Orbital Spinner */}
      {(normalizedProgress !== null || loading) && (
        <svg
          aria-hidden="true"
          width={diameter}
          height={diameter}
          viewBox={`0 0 ${diameter} ${diameter}`}
          className={`pointer-events-none absolute inset-0 z-10 ${
            loading ? 'lg-orbital-spin' : '-rotate-90'
          }`}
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
            stroke={loading ? 'var(--accent)' : strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={
              loading
                ? circumference * 0.66
                : circumference * (1 - (normalizedProgress ?? 0))
            }
            style={{
              transition: loading
                ? undefined
                : 'stroke-dashoffset 320ms cubic-bezier(0.22, 0.85, 0.32, 1)',
            }}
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
              diameter >= 96 ? 'text-xs md:text-sm' : 'text-[11px] md:text-xs'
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

      {/* Optional Breathing Status Pulse Bead */}
      {pulseBead && (
        <span
          aria-hidden="true"
          data-testid="glass-orb-pulse-bead"
          className={`lg-breathing-pulse absolute z-20 rounded-full ring-2 ring-[var(--bg-canvas)] ${
            diameter <= 40
              ? '-right-0.5 -top-0.5 h-2 w-2'
              : 'right-1 top-1 h-2.5 w-2.5'
          } ${BEAD_BG_MAP[pulseBead]}`}
        />
      )}
    </Component>
  );
};
