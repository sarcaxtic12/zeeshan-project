import React from 'react';
import { cn } from './cn';
import { uxMotion, uxRadius } from './ux';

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
  default: 'bg-[var(--surface-default)] border border-[var(--hairline-border)] shadow-[var(--shadow-card)]',
  elevated: 'bg-[var(--surface-elevated)] border border-[var(--border-subtle)] shadow-[var(--shadow-card)]',
  subtle: 'bg-[var(--surface-low)] border border-[var(--hairline-border)]',
};

const PAD_CLASSES: Record<FlatDataCardPadding, string> = {
  none: '',
  sm: 'p-[calc(var(--density-card-pad)*0.75)]',
  md: 'p-[var(--density-card-pad)]',
  lg: 'p-[calc(var(--density-card-pad)*1.25)]',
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
          'relative text-[var(--text-primary)]',
          uxRadius('card'),
          VARIANT_CLASSES[variant],
          TONE_BORDERS[tone],
          !readingWell && PAD_CLASSES[padding],
          interactive &&
            `${uxMotion('micro')} pill-hover-surface cursor-pointer`,
          className
        )}
        {...rest}
      >
        {header && (
          <div
            className={cn(
              'border-b border-[var(--hairline-border)]',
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
              className={cn('lg-reading-well p-3.5 sm:p-4', uxRadius('well'))}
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
              'border-t border-[var(--hairline-border)]',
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
