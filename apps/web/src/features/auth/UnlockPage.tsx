import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { AppPillButton, SurfaceTile } from '../../design-system';
import { GlassBadge, GlassButton, GlassVessel } from '../../components/glass';
import { useAuth } from '../../hooks/useAuth';

export const UnlockPage: React.FC = () => {
  const { unlock, isSubmitting, error, errorCode, clearError } = useAuth();
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const ok = await unlock(passphrase);
    if (ok) {
      setPassphrase('');
      setShowPassphrase(false);
    }
  };

  return (
    <div
      data-testid="unlock-page"
      className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 py-10 text-[var(--text-primary)]"
    >
      <div className="w-full max-w-md">
        <GlassVessel padding="lg">
          <div className="mb-6 flex flex-col items-center text-center">
            <img
              src="/favicon.svg"
              alt=""
              className="mb-3 h-11 w-11 rounded-full"
              aria-hidden="true"
            />
            <h1 className="text-xl font-bold tracking-[0.06em] text-[var(--text-primary)]">
              MERIDIAN
            </h1>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Enter your shared passphrase to unlock Meridian on this device.
            </p>
            <div className="mt-3">
              <GlassBadge
                size="sm"
                tone="accent"
                icon={<Lock className="h-3 w-3" aria-hidden="true" />}
              >
                Passphrase Protected
              </GlassBadge>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="unlock-passphrase-input"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Access Passphrase
              </label>
              <div className="relative flex items-center">
                <input
                  id="unlock-passphrase-input"
                  type={showPassphrase ? 'text' : 'password'}
                  aria-label="Access Passphrase"
                  placeholder="Enter shared passphrase"
                  autoFocus
                  autoComplete="current-password"
                  value={passphrase}
                  onChange={(e) => {
                    setPassphrase(e.target.value);
                    if (error) clearError();
                  }}
                  className="h-11 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] ps-4 pe-12 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <AppPillButton
                  shape="circle"
                  size="sm"
                  variant="ghost"
                  active={showPassphrase}
                  onClick={() => setShowPassphrase((prev) => !prev)}
                  aria-label={
                    showPassphrase ? 'Hide passphrase' : 'Show passphrase'
                  }
                  className="absolute end-2"
                >
                  {showPassphrase ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </AppPillButton>
              </div>
            </div>

            {error && (
              <SurfaceTile
                role="alert"
                tier="nested"
                tone="loss"
                border="subtle"
                padding="none"
                className="px-3.5 py-2.5 text-xs text-[var(--loss-text)]"
              >
                <p className="font-medium">
                  {errorCode === 'RATE_LIMITED'
                    ? 'Too many unlock attempts. Please wait a few minutes before trying again.'
                    : errorCode === 'INVALID_ACCESS_TOKEN'
                      ? 'Wrong access passphrase. Try again.'
                      : error}
                </p>
              </SurfaceTile>
            )}

            <GlassButton
              type="submit"
              variant="primary"
              size="lg"
              loading={isSubmitting}
              leftIcon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
              className="w-full"
            >
              Unlock Workspace
            </GlassButton>
          </form>

          <p className="mt-4 text-center text-xs text-[var(--text-muted)]">
            This device stays unlocked for 30 days.
          </p>
        </GlassVessel>
      </div>
    </div>
  );
};
