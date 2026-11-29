import React, { useState } from 'react';
import { Shield } from 'lucide-react';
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
  const [showAdminKey, setShowAdminKey] = useState(false);
  const [adminSecret, setAdminSecret] = useState('');

  const handleModeChange = (nextMode: AuthMode) => {
    setMode(nextMode);
    if (nextMode !== 'login') {
      setShowAdminKey(false);
      setAdminSecret('');
    }
    clearError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'login') {
      await login(username, showAdminKey ? adminSecret : undefined);
    } else {
      await register(username);
    }
  };

  const resolvedErrorText = (() => {
    if (!error) return null;
    if (errorCode === 'INVALID_CREDENTIALS') {
      return 'Invalid credentials. Check your username or admin access key and try again.';
    }
    if (errorCode === 'WAITLIST_FULL') {
      return 'The waitlist is currently full. Please check back later once pending requests are reviewed.';
    }
    if (errorCode === 'RATE_LIMITED') {
      return 'Too many attempts. Please wait a few minutes and try again.';
    }
    return error;
  })();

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

            {mode === 'login' && (
              <div className="space-y-3">
                <div className="flex justify-end">
                  <button
                    type="button"
                    aria-expanded={showAdminKey}
                    onClick={() => {
                      setShowAdminKey((prev) => {
                        if (prev) setAdminSecret('');
                        return !prev;
                      });
                      if (error) clearError();
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                      showAdminKey
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Shield className="h-3 w-3" aria-hidden="true" />
                    <span>Admin Sign In</span>
                  </button>
                </div>

                {showAdminKey && (
                  <div>
                    <label
                      htmlFor="admin-secret-input"
                      className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
                    >
                      Admin Access Key
                    </label>
                    <input
                      id="admin-secret-input"
                      type="password"
                      aria-label="Admin Access Key"
                      placeholder="Enter admin access key"
                      autoComplete="current-password"
                      value={adminSecret}
                      onChange={(e) => {
                        setAdminSecret(e.target.value);
                        if (error) clearError();
                      }}
                      className="h-11 w-full rounded-full border border-[var(--border-strong)] bg-[var(--bg-input)] px-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            {mode === 'register' && (
              <p className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                New accounts join the Meridian waitlist pending admin approval.
                No password required.
              </p>
            )}

            {resolvedErrorText && (
              <div
                role="alert"
                className="rounded-2xl border border-[var(--loss-border)] bg-[var(--loss-soft)] px-3.5 py-2.5 text-xs text-[var(--loss-text)]"
              >
                <p className="font-medium">{resolvedErrorText}</p>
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
