import React from 'react';

export type GlassButtonVariant =
  | 'glass'
  | 'primary'
  | 'subtle'
  | 'gain'
  | 'loss'
  | 'warn'
  | 'ghost';

export type GlassButtonShape = 'capsule' | 'circle';
export type GlassButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface GlassButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: GlassButtonVariant;
  shape?: GlassButtonShape;
  size?: GlassButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  active?: boolean;
}

const VARIANT_CLASSES: Record<GlassButtonVariant, string> = {
  glass:
    'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:bg-[var(--bg-hover)]',
  primary:
    'bg-[var(--accent)] text-[var(--accent-fg)] border border-[var(--accent)] hover:bg-[var(--accent-hover)] active:opacity-90',
  subtle:
    'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-hover)]',
  gain: 'bg-[var(--gain-soft)] text-[var(--gain-text)] border border-[var(--gain-border)] hover:opacity-90 active:opacity-80',
  loss: 'bg-[var(--loss-soft)] text-[var(--loss-text)] border border-[var(--loss-border)] hover:opacity-90 active:opacity-80',
  warn: 'bg-[var(--warn-soft)] text-[var(--warn-text)] border border-[var(--warn-border)] hover:opacity-90 active:opacity-80',
  ghost:
    'bg-transparent text-[var(--text-secondary)] border border-transparent hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-hover)]',
};

const CAPSULE_SIZE_CLASSES: Record<GlassButtonSize, string> = {
  xs: 'min-h-[28px] px-2.5 py-1 text-xs gap-1',
  sm: 'min-h-[34px] px-3.5 py-1.5 text-xs gap-1.5',
  md: 'min-h-[40px] px-4 py-2 text-sm gap-2',
  lg: 'min-h-[48px] px-5 py-2.5 text-base gap-2.5',
};

const CIRCLE_SIZE_CLASSES: Record<GlassButtonSize, string> = {
  xs: 'h-7 w-7 text-xs',
  sm: 'h-9 w-9 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
};

/**
 * Flat 2D pill button (`rounded-full`) in capsule and circle shapes
 * with instant CSS hover and active states.
 */
export const GlassButton = React.forwardRef<HTMLButtonElement, GlassButtonProps>(
  (
    {
      variant = 'glass',
      shape = 'capsule',
      size = 'md',
      loading = false,
      leftIcon,
      rightIcon,
      active = false,
      disabled,
      className = '',
      children,
      type = 'button',
      ...rest
    },
    forwardedRef,
  ) => {
    const isDisabled = Boolean(disabled || loading);

    const sizeClass =
      shape === 'circle'
        ? `aspect-square p-0 ${CIRCLE_SIZE_CLASSES[size]}`
        : CAPSULE_SIZE_CLASSES[size];

    const hasExplicitPosition = /\b(fixed|absolute|sticky)\b/.test(className);

    return (
      <button
        ref={forwardedRef}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={`${hasExplicitPosition ? '' : 'relative '}inline-flex select-none items-center justify-center rounded-full font-medium transition-colors ${sizeClass} ${VARIANT_CLASSES[variant]} ${
          active ? 'ring-2 ring-[var(--accent)] font-semibold' : ''
        } ${
          isDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
        } ${className}`}
        {...rest}
      >
        {loading && (
          <span
            aria-hidden="true"
            data-testid="glass-button-spinner"
            className="lg-orbital-spin inline-block h-3.5 w-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent"
          />
        )}
        {!loading && leftIcon && (
          <span className="inline-flex shrink-0 items-center">{leftIcon}</span>
        )}
        {children !== undefined && children !== null && <span>{children}</span>}
        {!loading && rightIcon && (
          <span className="inline-flex shrink-0 items-center">{rightIcon}</span>
        )}
      </button>
    );
  },
);

GlassButton.displayName = 'GlassButton';
