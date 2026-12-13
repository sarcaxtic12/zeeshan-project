import React, { useState } from 'react';
import { Clock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  AppPillButton,
  AppStatusBadge,
  FlatDataCard,
} from '../../design-system';
import { useAuth } from '../../hooks/useAuth';

export const AccessStatusPage: React.FC = () => {
  const { user, refreshSession, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const isSuspended = user?.status === 'suspended';

  const handleCheckStatus = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const nextUser = await refreshSession();
      const checkedTime = new Date().toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      });
      if (nextUser?.status === 'pending') {
        setStatusFeedback(
          `Checked just now (${checkedTime}) — account is still pending approval.`,
        );
      } else if (nextUser?.status === 'suspended') {
        setStatusFeedback(
          `Checked just now (${checkedTime}) — account access is suspended.`,
        );
      } else if (!nextUser) {
        setStatusFeedback(
          `Checked just now (${checkedTime}) — unable to confirm status. Please try again.`,
        );
      }
    } catch {
      const checkedTime = new Date().toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      });
      setStatusFeedback(
        `Checked just now (${checkedTime}) — temporary connection error. Please try again.`,
      );
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      data-testid="access-status-page"
      className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 py-10 text-[var(--text-primary)]"
    >
      <div className="w-full max-w-md">
        <FlatDataCard padding="lg">
          <div className="flex flex-col items-center text-center">
            <img
              src="/favicon.svg"
              alt=""
              className="mb-3 h-11 w-11 rounded-full"
              aria-hidden="true"
            />
            <h1 className="text-xl font-bold tracking-[0.02em] text-[var(--text-primary)]">
              {isSuspended ? 'Access Suspended' : 'Pending Admin Approval'}
            </h1>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {user && (
                <span
                  data-testid="status-username-pill"
                  className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)]"
                >
                  @{user.username}
                </span>
              )}
              <AppStatusBadge
                size="sm"
                tone={isSuspended ? 'loss' : 'warn'}
                dot
                icon={
                  isSuspended ? (
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  )
                }
              >
                {isSuspended ? 'Suspended' : 'Waitlist Pending'}
              </AppStatusBadge>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
              {isSuspended
                ? 'Your account access has been suspended by an admin. Contact the owner if you believe this was a mistake.'
                : 'Your account is on the Meridian waitlist. Once an admin approves your username, you will be able to enter the workspace.'}
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <AppPillButton
              type="button"
              variant="primary"
              size="md"
              loading={checking}
              leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleCheckStatus()}
              className="flex-1"
            >
              {checking ? 'Checking...' : 'Check Status'}
            </AppPillButton>
            <AppPillButton
              type="button"
              variant="subtle"
              size="md"
              leftIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void logout()}
              className="flex-1"
            >
              Log Out
            </AppPillButton>
          </div>

          {statusFeedback && (
            <p
              role="status"
              aria-live="polite"
              data-testid="status-check-feedback"
              className="mt-3 text-center text-xs text-[var(--text-secondary)]"
            >
              {statusFeedback}
            </p>
          )}
        </FlatDataCard>
      </div>
    </div>
  );
};
