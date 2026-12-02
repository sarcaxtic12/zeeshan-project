import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { AppPillButton } from './AppPillButton';
import { cn } from './cn';

export interface InlineErrorProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  className?: string;
  'data-testid'?: string;
}

export const InlineError: React.FC<InlineErrorProps> = ({
  title = 'Could not load this section',
  message,
  onRetry,
  retryLabel = 'Try Again',
  retrying = false,
  className,
  'data-testid': dataTestId,
}) => {
  return (
    <div
      role="alert"
      data-testid={dataTestId}
      className={cn(
        'flex flex-col gap-3 rounded-2xl border border-[var(--loss-border)] bg-[var(--loss-soft)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between',
        className
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--loss-text)]"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--loss-text)]">{title}</p>
          <p className="mt-0.5 text-xs text-[var(--text-primary)]">{message}</p>
        </div>
      </div>

      {onRetry && (
        <AppPillButton
          variant="glass"
          size="sm"
          loading={retrying}
          onClick={onRetry}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          className="shrink-0 self-start sm:self-center"
        >
          {retryLabel}
        </AppPillButton>
      )}
    </div>
  );
};

InlineError.displayName = 'InlineError';
