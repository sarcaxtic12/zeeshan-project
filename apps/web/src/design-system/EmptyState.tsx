import React from 'react';
import { AppPillButton } from './AppPillButton';
import { cn } from './cn';
import { uxRadius, uxSurface } from './ux';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  className?: string;
  'data-testid'?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  className,
  'data-testid': dataTestId,
}) => {
  return (
    <div
      data-testid={dataTestId}
      className={cn(
        uxSurface({ tier: 'nested', radius: 'card', border: 'hairline' }),
        'flex flex-col items-center justify-center px-6 py-10 text-center',
        className
      )}
    >
      {icon && (
        <div
          className={cn(
            'mb-3 flex h-11 w-11 items-center justify-center border border-[var(--hairline-border)] bg-[var(--surface-default)] text-[var(--text-muted)]',
            uxRadius('pill')
          )}
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
          {description}
        </p>
      )}
      {(actionLabel || secondaryActionLabel) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {actionLabel && onAction && (
            <AppPillButton variant="primary" size="sm" onClick={onAction}>
              {actionLabel}
            </AppPillButton>
          )}
          {secondaryActionLabel && onSecondaryAction && (
            <AppPillButton variant="subtle" size="sm" onClick={onSecondaryAction}>
              {secondaryActionLabel}
            </AppPillButton>
          )}
        </div>
      )}
    </div>
  );
};

EmptyState.displayName = 'EmptyState';
