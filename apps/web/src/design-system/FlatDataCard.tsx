import React from 'react';
import { cn } from './cn';

export type FlatDataCardVariant = 'default' | 'elevated' | 'subtle';
export type FlatDataCardPadding = 'none' | 'sm' | 'md' | 'lg';
export type FlatDataCardTone = 'neutral' | 'gain' | 'loss' | 'accent' | 'warn';

export interface FlatDataCardProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside' | 'header';
  variant?: FlatDataCardVariant;
  padding?: FlatDataCardPadding;
  tone?: FlatDataCardTone;
  readingWell?: boolean;
  readingWellClassName?: string;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  interactive?: boolean;
}

const VARIANT_CLASSES: Record<FlatDataCardVariant, string> = {
  default: 'bg-[var(--surface-default)] border border-[var(--hairline-border)]',
  elevated: 'bg-[var(--surface-elevated)] border border-[var(--border-strong)] shadow-sm',
  subtle: 'bg-[var(--surface-low)] border border-[var(--border-subtle)]',
};

const PAD_CLASSES: Record<FlatDataCardPadding, string> = {
  none: '',
  sm: 'p-3.5',
  md: 'p-5',
  lg: 'p-6',
};

const TONE_BORDERS: Record<FlatDataCardTone, string> = {
  neutral: '',
  gain: 'border-[var(--gain-border)]',
  loss: 'border-[var(--loss-border)]',
  accent: 'border-[var(--border-outline)]',
  warn: 'border-[var(--warn-border)]',
};

/**
 * Content-Layer 100% opaque flat card (`data-layer="content"`).
 * Zero `backdrop-filter` and zero glass blur on data containers, charts, tables, and feeds.
 */
export const FlatDataCard = React.forwardRef<HTMLElement, FlatDataCardProps>(
  (
    {
      as: Component = 'div',
      variant = 'default',
      padding = 'md',
      tone = 'neutral',
      readingWell = false,
      readingWellClassName,
      header,
      footer,
      interactive = false,
      className,
      children,
      ...rest
    },
    ref
  ) => {
    const Tag = Component as React.ElementType;

    return (
      <Tag
        ref={ref}
        data-layer="content"
        className={cn(
          'relative rounded-2xl text-[var(--text-primary)]',
          VARIANT_CLASSES[variant],
          TONE_BORDERS[tone],
          !readingWell && PAD_CLASSES[padding],
          interactive &&
            'transition-[border-color,background-color] duration-[var(--motion-effects-fast)] motion-reduce:transition-none hover:border-[var(--hairline-border-hover)] hover:bg-[var(--surface-hover)] cursor-pointer',
          className
        )}
        {...rest}
      >
        {header && (
          <div
            className={cn(
              'border-b border-[var(--border-subtle)]',
              readingWell ? 'px-5 pt-4 pb-3' : 'pb-3 mb-3'
            )}
          >
            {header}
          </div>
        )}

        {readingWell ? (
          <div className={cn('p-2', readingWellClassName)}>
            <div
              data-testid="calm-reading-well"
              className="lg-reading-well rounded-lg p-3.5 sm:p-4"
            >
              {children}
            </div>
          </div>
        ) : (
          children
        )}

        {footer && (
          <div
            className={cn(
              'border-t border-[var(--border-subtle)]',
              readingWell ? 'px-5 py-3' : 'pt-3 mt-3'
            )}
          >
            {footer}
          </div>
        )}
      </Tag>
    );
  }
);

FlatDataCard.displayName = 'FlatDataCard';
