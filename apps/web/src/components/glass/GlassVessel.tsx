import React from 'react';
import { useSpecularSurface } from '../../engine/liquidGlass';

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
  /** Subtle semantic tint for the vessel shell. Defaults to 'neutral'. */
  tone?: GlassVesselTone;
  /**
   * When true, renders the crisp inner Calm Reading Well (`rounded-[18px]`)
   * around `children` so charts, prices, and tables are never optically distorted.
   */
  readingWell?: boolean;
  /** Optional className applied to the inner Calm Reading Well container. */
  readingWellClassName?: string;
  /** Optional header slot rendered inside the glass perimeter above the reading well. */
  header?: React.ReactNode;
  /** Optional footer slot rendered inside the glass perimeter below the reading well. */
  footer?: React.ReactNode;
  /** Enable pointer-tracked Fresnel specular highlights. Defaults to true. */
  specular?: boolean;
  /** Enable spring gel-press compression on pointer press. Defaults to false. */
  interactive?: boolean;
}

const PADDING_CLASS: Record<GlassVesselPadding, string> = {
  none: 'p-0',
  sm: 'p-3.5 md:p-4',
  md: 'p-5 md:p-6',
  lg: 'p-6 md:p-7',
};

const VARIANT_CLASS: Record<GlassVesselVariant, string> = {
  default: 'lg-surface',
  elevated: 'lg-surface lg-surface-elevated',
  subtle: 'lg-surface lg-surface-subtle',
};

const TONE_CLASS: Record<GlassVesselTone, string> = {
  neutral: '',
  gain: 'border-[var(--gain-border)] bg-[var(--gain-glass)]',
  loss: 'border-[var(--loss-border)] bg-[var(--loss-glass)]',
  accent: 'border-[var(--accent)]/30 bg-[var(--accent-soft)]',
  warn: 'border-[var(--warn-border)] bg-[var(--warn-glass)]',
};

/**
 * Primary sculpted Liquid Glass container (`rounded-[28px]`) with pointer-tracked
 * Fresnel specular rim and optional inner Calm Reading Well for charts & tables.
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
  specular = true,
  interactive = false,
  className = '',
  children,
  ...rest
}) => {
  const { ref, pressHandlers } = useSpecularSurface<HTMLElement>({
    kind: 'vessel',
    specular,
    gelPress: interactive,
    maxTiltDeg: interactive ? 1.5 : 0,
  });

  const interactiveProps = interactive ? pressHandlers : {};

  return (
    <Component
      ref={ref as React.RefObject<never>}
      className={`relative overflow-hidden rounded-[28px] ${VARIANT_CLASS[variant]} ${TONE_CLASS[tone]} ${PADDING_CLASS[padding]} ${
        interactive ? 'cursor-pointer select-none' : ''
      } ${className}`}
      {...interactiveProps}
      {...rest}
    >
      {specular && (
        <>
          <span aria-hidden="true" className="lg-specular-layer" />
          <span aria-hidden="true" className="lg-specular-rim" />
        </>
      )}

      {header && <div className="relative z-10 mb-3.5">{header}</div>}

      {readingWell ? (
        <div
          data-testid="calm-reading-well"
          className={`lg-reading-well p-3.5 md:p-4 ${readingWellClassName}`}
        >
          {children}
        </div>
      ) : (
        <div className="relative z-10">{children}</div>
      )}

      {footer && <div className="relative z-10 mt-3.5">{footer}</div>}
    </Component>
  );
};
