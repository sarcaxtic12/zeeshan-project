import React, { useState } from 'react';
import { Clock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { GlassBadge, GlassButton, GlassVessel } from '../components/glass';
import { useAuth } from '../hooks/useAuth';

export const AccessStatusPage: React.FC = () => {
  const { user, refreshSession, logout } = useAuth();
  const [checking, setChecking] = useState(false);

  const isSuspended = user?.status === 'suspended';

  const handleCheckStatus = async () => {
    setChecking(true);
    try {
      await refreshSession();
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
        <GlassVessel padding="lg">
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
              <GlassBadge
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
              </GlassBadge>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
              {isSuspended
                ? 'Your account access has been suspended by the server administrator. Contact the owner if you believe this was a mistake.'
                : 'Your account is on the Meridian waitlist. Once the server administrator approves your username, you will be able to enter the workspace.'}
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <GlassButton
              type="button"
              variant="primary"
              size="md"
              loading={checking}
              leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void handleCheckStatus()}
              className="flex-1"
            >
              Check Status
            </GlassButton>
            <GlassButton
              type="button"
              variant="subtle"
              size="md"
              leftIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void logout()}
              className="flex-1"
            >
              Log Out
            </GlassButton>
          </div>
        </GlassVessel>
      </div>
    </div>
  );
};
