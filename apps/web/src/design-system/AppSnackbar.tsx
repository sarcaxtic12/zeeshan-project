import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from './cn';
import { PresenceSurface } from './motion/PresenceSurface';
import { usePresence } from './motion/usePresence';
import { MOTION_TIMINGS_MS } from './motion/useReducedMotion';
import { useSnackbar, type SnackbarItem, type SnackbarTone } from './useSnackbar';
import { uxRadius } from './ux';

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
  const [lastSnackbar, setLastSnackbar] = useState<SnackbarItem | null>(snackbar);

  useEffect(() => {
    if (snackbar) {
      setLastSnackbar(snackbar);
    }
  }, [snackbar]);

  const presence = usePresence(Boolean(snackbar), {
    enterDurationMs: MOTION_TIMINGS_MS.fast,
    exitDurationMs: MOTION_TIMINGS_MS.exit,
  });

  const active = snackbar ?? lastSnackbar;
  if (!presence.isMounted || !active) return null;

  const handleAction = async () => {
    if (!active.onAction || actionBusy) return;
    setActionBusy(true);
    try {
      await active.onAction();
    } finally {
      setActionBusy(false);
      dismissSnackbar(active.id);
    }
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 md:bottom-6"
      aria-live="polite"
      role="status"
    >
      <PresenceSurface
        status={presence.status}
        variant="snackbar"
        data-testid="app-snackbar"
        data-layer="content"
        onMouseEnter={pauseSnackbarTimer}
        onMouseLeave={resumeSnackbarTimer}
        onFocus={pauseSnackbarTimer}
        onBlur={resumeSnackbarTimer}
        className={cn(
          'pointer-events-auto flex max-w-md items-center gap-3 border bg-[var(--surface-elevated)] py-2 ps-4 pe-2 text-[var(--text-primary)] shadow-xl',
          uxRadius('pill'),
          TONE_BORDER[active.tone]
        )}
      >
        <span className="text-xs font-medium sm:text-sm">{active.message}</span>

        {active.actionLabel && active.onAction && (
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => void handleAction()}
            className={cn(
              'coarse-hit-target inline-flex h-8 shrink-0 items-center bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent)] hover:brightness-95 disabled:opacity-50',
              uxRadius('pill')
            )}
          >
            {actionBusy ? 'Restoring...' : active.actionLabel}
          </button>
        )}

        <button
          type="button"
          onClick={() => dismissSnackbar(active.id)}
          aria-label="Dismiss notification"
          className={cn(
            'coarse-hit-target inline-flex h-8 w-8 shrink-0 items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
            uxRadius('pill')
          )}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </PresenceSurface>
    </div>
  );
};

AppSnackbarHost.displayName = 'AppSnackbarHost';
