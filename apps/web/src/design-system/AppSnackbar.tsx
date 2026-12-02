import React, { useState } from 'react';
import { X } from 'lucide-react';
import { cn } from './cn';
import { useSnackbar, type SnackbarTone } from './useSnackbar';

const TONE_BORDER: Record<SnackbarTone, string> = {
  neutral: 'border-[var(--border-strong)]',
  gain: 'border-[var(--gain-border)]',
  warn: 'border-[var(--warn-border)]',
  loss: 'border-[var(--loss-border)]',
};

export const AppSnackbarHost: React.FC = () => {
  const {
    snackbar,
    dismissSnackbar,
    pauseSnackbarTimer,
    resumeSnackbarTimer,
  } = useSnackbar();
  const [actionBusy, setActionBusy] = useState(false);

  if (!snackbar) return null;

  const handleAction = async () => {
    if (!snackbar.onAction || actionBusy) return;
    setActionBusy(true);
    try {
      await snackbar.onAction();
    } finally {
      setActionBusy(false);
      dismissSnackbar(snackbar.id);
    }
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 md:bottom-6"
      aria-live="polite"
      role="status"
    >
      <div
        data-testid="app-snackbar"
        data-layer="content"
        onMouseEnter={pauseSnackbarTimer}
        onMouseLeave={resumeSnackbarTimer}
        onFocus={pauseSnackbarTimer}
        onBlur={resumeSnackbarTimer}
        className={cn(
          'pointer-events-auto flex max-w-md items-center gap-3 rounded-full border bg-[var(--surface-elevated)] py-2 ps-4 pe-2 text-[var(--text-primary)] shadow-xl',
          TONE_BORDER[snackbar.tone]
        )}
      >
        <span className="text-xs font-medium sm:text-sm">{snackbar.message}</span>

        {snackbar.actionLabel && snackbar.onAction && (
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => void handleAction()}
            className="coarse-hit-target inline-flex h-8 shrink-0 items-center rounded-full bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent)] hover:brightness-95 disabled:opacity-50"
          >
            {actionBusy ? 'Restoring...' : snackbar.actionLabel}
          </button>
        )}

        <button
          type="button"
          onClick={() => dismissSnackbar(snackbar.id)}
          aria-label="Dismiss notification"
          className="coarse-hit-target inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

AppSnackbarHost.displayName = 'AppSnackbarHost';
