import React from 'react';

export type GlassVesselVariant = 'default' | 'elevated' | 'subtle';
export type GlassVesselPadding = 'none' | 'sm' | 'md' | 'lg';
export type GlassVesselTone = 'neutral' | 'gain' | 'loss' | 'accent' | 'warn';

export interface GlassVesselProps extends React.HTMLAttributes<HTMLElement> {
  /** HTML tag to render. Defaults to 'div'. */
  as?: 'div' | 'section' | 'article' | 'aside' | 'header';
  /** Surface density variant. Defaults to 'default'. */
  variant?: GlassVesselVariant;
  /** Interior padding scale. Defaults to 'md'. */
  padding?: GlassVesselPadding;
  /** Semantic tint for the container shell. Defaults to 'neutral'. */
  tone?: GlassVesselTone;
  /**
   * When true, renders the inner reading well (`rounded-xl`)
   * around `children` for charts, prices, and tables.
   */
  readingWell?: boolean;
  /** Optional className applied to the inner reading well container. */
  readingWellClassName?: string;
  /** Optional header slot rendered above the reading well. */
  header?: React.ReactNode;
  /** Optional footer slot rendered below the reading well. */
  footer?: React.ReactNode;
  /** Retained for prop compatibility; unused in flat 2D mode. */
  specular?: boolean;
  /** Enables pointer hover styling on interactive cards. Defaults to false. */
  interactive?: boolean;
}

const PADDING_CLASS: Record<GlassVesselPadding, string> = {
  none: 'p-0',
  sm: 'p-3.5 md:p-4',
  md: 'p-5 md:p-6',
  lg: 'p-6 md:p-7',
};

const VARIANT_CLASS: Record<GlassVesselVariant, string> = {
  default: 'bg-[var(--bg-surface)] border border-[var(--border-subtle)]',
  elevated: 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)]',
  subtle: 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)]',
};

const TONE_CLASS: Record<GlassVesselTone, string> = {
  neutral: '',
  gain: 'border-[var(--gain-border)] bg-[var(--gain-soft)]',
  loss: 'border-[var(--loss-border)] bg-[var(--loss-soft)]',
  accent: 'border-[var(--accent)] bg-[var(--accent-soft)]',
  warn: 'border-[var(--warn-border)] bg-[var(--warn-soft)]',
};

/**
 * Clean flat 2D surface container (`rounded-2xl`) with solid background,
 * crisp 1px border, and optional inner reading well for charts & tables.
 */
export const GlassVessel: React.FC<GlassVesselProps> = ({
  as: Component = 'div',
  variant = 'default',
  padding = 'md',
  tone = 'neutral',
  readingWell = false,
  readingWellClassName = '',
  header,
  footer,
  specular: _specular,
  interactive = false,
  className = '',
  children,
  ...rest
}) => {
  return (
    <Component
      className={`relative overflow-hidden rounded-2xl ${VARIANT_CLASS[variant]} ${TONE_CLASS[tone]} ${PADDING_CLASS[padding]} ${
        interactive
          ? 'cursor-pointer select-none transition-colors hover:border-[var(--border-strong)]'
          : ''
      } ${className}`}
      {...rest}
    >
      {header && <div className="mb-3.5">{header}</div>}

      {readingWell ? (
        <div
          data-testid="calm-reading-well"
          className={`lg-reading-well p-3.5 md:p-4 ${readingWellClassName}`}
        >
          {children}
        </div>
      ) : (
        <div>{children}</div>
      )}

      {footer && <div className="mt-3.5">{footer}</div>}
    </Component>
  );
};
