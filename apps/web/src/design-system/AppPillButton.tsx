import React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './cn';

const appPillButtonVariants = cva(
  [
    'coarse-hit-target relative inline-flex items-center justify-center gap-1.5 select-none',
    'font-medium leading-none tracking-[-0.01em] whitespace-nowrap',
    'border transition-[background-color,border-color,color,transform]',
    'duration-[var(--motion-effects-fast)] ease-out',
    'active:scale-[0.98] motion-reduce:active:scale-100 motion-reduce:transition-none',
    'disabled:opacity-45 disabled:pointer-events-none disabled:cursor-not-allowed',
  ],
  {
    variants: {
      variant: {
        glass:
          'bg-[var(--surface-low)] text-[var(--text-primary)] border-[var(--border-outline)]',
        primary:
          'pill-hover-accent bg-[var(--accent)] text-[var(--accent-fg)] border-transparent font-semibold',
        subtle:
          'bg-[var(--surface-default)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]',
        gain:
          'bg-[var(--gain-soft)] text-[var(--gain-text)] border-[var(--gain-border)] hover:brightness-95 dark:hover:brightness-110',
        loss:
          'bg-[var(--loss-soft)] text-[var(--loss-text)] border-[var(--loss-border)] hover:brightness-95 dark:hover:brightness-110',
        warn:
          'bg-[var(--warn-soft)] text-[var(--warn-text)] border-[var(--warn-border)] hover:brightness-95 dark:hover:brightness-110',
        ghost:
          'bg-transparent text-[var(--text-secondary)] border-transparent hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
      },
      shape: {
        capsule: 'rounded-full',
        circle: 'rounded-full aspect-square p-0',
      },
      size: {
        xs: 'h-7 px-2.5 text-xs',
        sm: 'h-8 px-3 text-xs',
        md: 'h-10 px-4 text-sm',
        lg: 'h-11 px-5 text-sm',
      },
    },
    defaultVariants: {
      variant: 'glass',
      shape: 'capsule',
      size: 'md',
    },
  }
);

export type AppPillButtonVariant = NonNullable<
  VariantProps<typeof appPillButtonVariants>['variant']
>;
export type AppPillButtonShape = NonNullable<
  VariantProps<typeof appPillButtonVariants>['shape']
>;
export type AppPillButtonSize = NonNullable<
  VariantProps<typeof appPillButtonVariants>['size']
>;
export type AppPillButtonActiveTone = 'accent' | 'gain' | 'loss' | 'warn';

const ACTIVE_TONE_STYLES: Record<AppPillButtonActiveTone, string> = {
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)] font-semibold',
  gain: 'bg-[var(--gain-soft)] text-[var(--gain-text)] border-[var(--gain)] font-semibold',
  loss: 'bg-[var(--loss-soft)] text-[var(--loss-text)] border-[var(--loss)] font-semibold',
  warn: 'bg-[var(--warn-soft)] text-[var(--warn-text)] border-[var(--warn)] font-semibold',
};

export interface AppPillButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: AppPillButtonVariant;
  shape?: AppPillButtonShape;
  size?: AppPillButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  active?: boolean;
  activeTone?: AppPillButtonActiveTone;
  spinnerTestId?: string;
}

export const AppPillButton = React.forwardRef<HTMLButtonElement, AppPillButtonProps>(
  (
    {
      variant = 'glass',
      shape = 'capsule',
      size = 'md',
      loading = false,
      disabled = false,
      leftIcon,
      rightIcon,
      active,
      activeTone,
      spinnerTestId = 'glass-button-spinner',
      className,
      children,
      type = 'button',
      ...rest
    },
    ref
  ) => {
    const isCircle = shape === 'circle';
    const isActive = active === true;
    const circleDimensions =
      isCircle && size === 'xs'
        ? 'w-7 h-7 p-0'
        : isCircle && size === 'sm'
          ? 'w-8 h-8 p-0'
          : isCircle && size === 'lg'
            ? 'w-11 h-11 p-0'
            : isCircle
              ? 'w-10 h-10 p-0'
              : '';

    // Optical horizontal padding asymmetry when icons hug the inner wall
    const opticalIconPadding =
      !isCircle && (leftIcon || rightIcon)
        ? cn(
            leftIcon && (size === 'xs' ? 'ps-2' : size === 'sm' ? 'ps-2.5' : 'ps-3'),
            rightIcon && (size === 'xs' ? 'pe-2' : size === 'sm' ? 'pe-2.5' : 'pe-3')
          )
        : '';

    const surfaceHoverClass =
      !isActive && (variant === 'glass' || variant === 'subtle')
        ? 'pill-hover-surface'
        : '';

    const activeStyles = (() => {
      if (!isActive) return '';
      if (activeTone) return ACTIVE_TONE_STYLES[activeTone];
      if (variant === 'gain') return ACTIVE_TONE_STYLES.gain;
      if (variant === 'loss') return ACTIVE_TONE_STYLES.loss;
      if (variant === 'warn') return ACTIVE_TONE_STYLES.warn;
      if (variant === 'primary') {
        return 'bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)] font-semibold';
      }
      return ACTIVE_TONE_STYLES.accent;
    })();

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        aria-pressed={active !== undefined ? active : undefined}
        className={cn(
          appPillButtonVariants({ variant, shape, size }),
          surfaceHoverClass,
          circleDimensions,
          opticalIconPadding,
          activeStyles,
          className
        )}
        {...rest}
      >
        <span
          className={cn(
            'inline-flex items-center justify-center gap-1.5',
            loading && 'invisible'
          )}
        >
          {leftIcon && (
            <span className="inline-flex shrink-0 items-center" aria-hidden="true">
              {leftIcon}
            </span>
          )}
          {children}
          {rightIcon && (
            <span className="inline-flex shrink-0 items-center" aria-hidden="true">
              {rightIcon}
            </span>
          )}
        </span>

        {loading && (
          <span
            className="pointer-events-none absolute inset-0 inline-flex items-center justify-center"
            aria-hidden="true"
          >
            <svg
              data-testid={spinnerTestId}
              className="h-4 w-4 animate-spin motion-reduce:animate-none"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="3"
              />
              <path
                className="opacity-90"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
          </span>
        )}
      </button>
    );
  }
);

AppPillButton.displayName = 'AppPillButton';
