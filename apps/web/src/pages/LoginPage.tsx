import React, { useState } from 'react';
import {
  GlassButton,
  GlassSegmentedPill,
  GlassVessel,
} from '../components/glass';
import { useAuth } from '../hooks/useAuth';

type AuthMode = 'login' | 'register';

export const LoginPage: React.FC = () => {
  const { login, register, isSubmitting, error, errorCode, clearError } =
    useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');

  const handleModeChange = (nextMode: AuthMode) => {
    setMode(nextMode);
    clearError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'login') {
      await login(username);
    } else {
      await register(username);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 py-10 text-[var(--text-primary)]">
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
              Real-Time Institutional Market Intelligence &amp; AI Sentinel
            </p>
          </div>

          <GlassSegmentedPill<AuthMode>
            fullWidth
            size="md"
            ariaLabel="Authentication mode"
            value={mode}
            onChange={handleModeChange}
            options={[
              { value: 'login', label: 'Log In' },
              { value: 'register', label: 'Create Account' },
            ]}
          />

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="username-input"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Username
              </label>
              <input
                id="username-input"
                type="text"
                aria-label="Username"
                placeholder="Enter a username"
                autoFocus
                autoComplete="username"
                maxLength={32}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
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
                <p className="font-medium">{error}</p>
                {errorCode === 'USERNAME_TAKEN' && mode === 'register' && (
                  <button
                    type="button"
                    onClick={() => handleModeChange('login')}
                    className="mt-1.5 inline-flex items-center rounded-full border border-[var(--loss-border)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    Switch to Log In
                  </button>
                )}
                {errorCode === 'USER_NOT_FOUND' && mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => handleModeChange('register')}
                    className="mt-1.5 inline-flex items-center rounded-full border border-[var(--loss-border)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    Create Account instead
                  </button>
                )}
              </div>
            )}

            <GlassButton
              type="submit"
              variant="primary"
              size="lg"
              loading={isSubmitting}
              className="w-full"
            >
              {mode === 'login' ? 'Log In' : 'Create Account'}
            </GlassButton>
          </form>
        </GlassVessel>
      </div>
    </div>
  );
};
