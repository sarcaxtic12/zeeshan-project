import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { GlassBadge, GlassButton, GlassVessel } from '../components/glass';
import { useAuth } from '../hooks/useAuth';

export const UnlockPage: React.FC = () => {
  const { unlock, isSubmitting, error, errorCode, clearError } = useAuth();
  const [passphrase, setPassphrase] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await unlock(passphrase);
    if (ok) {
      setPassphrase('');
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
              Remote Access Passphrase Required
            </p>
            <div className="mt-3">
              <GlassBadge
                size="xs"
                tone="accent"
                icon={<Lock className="h-3 w-3" aria-hidden="true" />}
              >
                Protected Tailscale Funnel Gateway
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
              <input
                id="unlock-passphrase-input"
                type="password"
                aria-label="Access Passphrase"
                placeholder="Enter server access passphrase"
                autoFocus
                autoComplete="current-password"
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value);
                  if (error) clearError();
                }}
                className="h-11 w-full rounded-full border border-[var(--border-strong)] bg-[var(--bg-input)] px-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-[var(--loss-border)] bg-[var(--loss-soft)] px-3.5 py-2.5 text-xs text-[var(--loss-text)]"
              >
                <p className="font-medium">
                  {errorCode === 'RATE_LIMITED'
                    ? 'Too many unlock attempts. Please wait a few minutes before trying again.'
                    : error}
                </p>
              </div>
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

          <p className="mt-4 text-center text-[11px] text-[var(--text-muted)]">
            Devices connected directly on your home LAN bypass this remote
            gateway automatically.
          </p>
        </GlassVessel>
      </div>
    </div>
  );
};
