import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  LogOut,
  Monitor,
  Moon,
  Server,
  Smartphone,
  Sun,
  UserCheck,
} from 'lucide-react';
import type { AuthUser, ChartRange, ThemeMode } from '@meridian/shared';
import { useAlerts } from '../hooks/useAlerts';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { useTheme } from '../hooks/useTheme';
import { useWatchlist } from '../hooks/useWatchlist';
import {
  apiGet,
  apiPost,
  clearApiCache,
  getApiBaseUrl,
  getApiBaseUrlOverride,
  getAuthToken,
  getClientId,
  getWsUrl,
  setApiBaseUrlOverride,
  setAuthToken,
} from '../lib/api';
import { useScreenContext } from '../lib/contextBus';

const CHART_RANGES: ChartRange[] = [
  '1D',
  '5D',
  '1M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'MAX',
];

export const SettingsPage: React.FC = () => {
  const {
    theme,
    resolvedTheme,
    setTheme,
    primaryCurrency,
    setPrimaryCurrency,
    defaultChartRange,
    showMovingAverages,
    showDrawdowns,
    reducedMotionOverride,
    updateSettings,
    syncFromServer,
  } = useTheme();
  const { refresh: refreshWatchlist } = useWatchlist();
  const { refresh: refreshAlerts } = useAlerts();
  const { setScreenContext } = useScreenContext();
  const { canInstall, isStandalone, installOutcome, promptInstall } =
    usePwaInstall();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  const [apiUrlInput, setApiUrlInput] = useState(
    () => getApiBaseUrlOverride() ?? '',
  );
  const [healthStatus, setHealthStatus] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  useEffect(() => {
    setScreenContext({
      route: '/settings',
      primaryCurrency,
      contextChipLabel: 'Settings & Sync',
    });
  }, [primaryCurrency, setScreenContext]);

  useEffect(() => {
    let active = true;
    apiGet<AuthUser | { user: AuthUser }>('/api/user/me', { skipCache: true })
      .then((res) => {
        const profile =
          res && typeof res === 'object' && 'user' in res ? res.user : res;
        if (active && profile) setUser(profile);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    setAuthLoading(true);
    try {
      const endpoint =
        authMode === 'register' ? '/api/user/register' : '/api/user/login';
      const payload =
        authMode === 'register'
          ? { email, password, displayName: displayName || email.split('@')[0] }
          : { email, password };
      const res = await apiPost<{ user: AuthUser; token: string }>(
        endpoint,
        payload,
      );
      if (res?.token) {
        setAuthToken(res.token);
      }
      if (res?.user) {
        setUser(res.user);
      }
      setPassword('');
      setAuthMessage('Account synced across your devices.');
      await Promise.allSettled([
        syncFromServer(),
        refreshWatchlist(),
        refreshAlerts(),
      ]);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Authentication failed.',
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    setAuthMessage('Signed out — reverted to guest session.');
    void apiGet<AuthUser | { user: AuthUser }>('/api/user/me', {
      skipCache: true,
    })
      .then((res) => {
        const profile =
          res && typeof res === 'object' && 'user' in res ? res.user : res;
        if (profile) setUser(profile);
      })
      .catch(() => {});
  };

  const handleSaveApiUrl = (e: React.FormEvent) => {
    e.preventDefault();
    setApiBaseUrlOverride(apiUrlInput || null);
    setHealthStatus('Saved backend URL override.');
  };

  const handleTestHealth = async () => {
    setHealthStatus('Testing backend connection…');
    try {
      const res = await apiGet<{ ok?: boolean; status?: string }>(
        '/api/health',
        { skipCache: true },
      );
      setHealthStatus(
        res?.ok !== false
          ? `Connected (${res?.status ?? 'healthy'})`
          : 'Backend reported unhealthy',
      );
    } catch (err) {
      setHealthStatus(
        err instanceof Error ? `Failed: ${err.message}` : 'Connection failed',
      );
    }
  };

  const handleClearCache = () => {
    const count = clearApiCache();
    setCacheNotice(
      `Cleared ${count} cached offline response${count === 1 ? '' : 's'}.`,
    );
  };

  const themeChoices: Array<{
    mode: ThemeMode;
    label: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      mode: 'system',
      label: 'System',
      desc: 'Match OS appearance',
      icon: Monitor,
    },
    {
      mode: 'dark',
      label: 'Dark',
      desc: 'Institutional Obsidian',
      icon: Moon,
    },
    {
      mode: 'light',
      label: 'Light',
      desc: 'Daylight Broadsheet',
      icon: Sun,
    },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6 animate-enter">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-primary sm:text-xl">
          Settings &amp; Account Sync
        </h1>
        <p className="text-xs text-secondary">
          Configure appearance, dual-currency priority, optional cross-device
          account sync, home-screen PWA installation, and offline storage
        </p>
      </div>

      {/* Theme & Accessibility */}
      <section className="theme-surface p-4 sm:p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
          Appearance &amp; Accessibility
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {themeChoices.map(({ mode, label, desc, icon: Icon }) => {
            const active = theme === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setTheme(mode)}
                aria-pressed={active}
                className={`flex min-h-[56px] items-center gap-3 rounded border p-3 text-left transition-colors ${
                  active
                    ? 'border-accent bg-accent-soft text-primary'
                    : 'border-subtle bg-elevated text-secondary hover:border-strong hover:text-primary'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-accent' : 'text-muted'
                  }`}
                  aria-hidden="true"
                />
                <div>
                  <div className="text-xs font-semibold text-primary">
                    {label}
                  </div>
                  <div className="text-[11px] text-secondary">{desc}</div>
                </div>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-muted">
          Active theme: <span className="font-mono">{theme}</span> (resolved{' '}
          <span className="font-mono">{resolvedTheme}</span>)
        </p>

        <div className="mt-4 border-t border-subtle pt-4">
          <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-primary">
                Reduce motion animations
              </div>
              <div className="text-[11px] text-secondary">
                Overrides OS setting to minimize price flashes and panel motion
              </div>
            </div>
            <input
              type="checkbox"
              checked={reducedMotionOverride}
              onChange={(e) =>
                updateSettings({ reducedMotionOverride: e.target.checked })
              }
              className="h-5 w-5 accent-accent"
            />
          </label>
        </div>
      </section>

      {/* Currency & Chart Defaults */}
      <section className="theme-surface p-4 sm:p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
          Dual Currency &amp; Chart Preferences
        </h2>

        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 text-xs font-medium text-primary">
              Primary Currency Display
            </div>
            <div className="inline-flex rounded-md border border-subtle bg-elevated p-0.5">
              {(['USD', 'CAD'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setPrimaryCurrency(code)}
                  aria-pressed={primaryCurrency === code}
                  className={`min-h-[40px] rounded-sm px-4 font-mono text-xs font-semibold transition-colors ${
                    primaryCurrency === code
                      ? 'bg-accent text-accent-fg'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  {code} Primary
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              Both USD and CAD always remain visible side-by-side.
            </p>
          </div>

          <div>
            <label
              htmlFor="default-chart-range"
              className="mb-1.5 block text-xs font-medium text-primary"
            >
              Default Historical Range
            </label>
            <select
              id="default-chart-range"
              value={defaultChartRange}
              onChange={(e) =>
                updateSettings({
                  defaultChartRange: e.target.value as ChartRange,
                })
              }
              className="h-10 w-full self-center rounded border border-strong bg-input px-3 py-0 font-mono text-xs leading-normal text-primary focus:border-accent focus:outline-none md:h-9"
            >
              {CHART_RANGES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 border-t border-subtle pt-4 sm:grid-cols-2">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-xs text-primary">
            <input
              type="checkbox"
              checked={showMovingAverages}
              onChange={(e) =>
                updateSettings({ showMovingAverages: e.target.checked })
              }
              className="h-4 w-4 accent-accent"
            />
            <span>Show SMA 50 &amp; SMA 200 overlays by default</span>
          </label>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-xs text-primary">
            <input
              type="checkbox"
              checked={showDrawdowns}
              onChange={(e) =>
                updateSettings({ showDrawdowns: e.target.checked })
              }
              className="h-4 w-4 accent-accent"
            />
            <span>Highlight peak-to-trough drawdowns by default</span>
          </label>
        </div>
      </section>

      {/* Optional Account Sync */}
      <section className="theme-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Optional Account &amp; Cross-Device Sync
            </h2>
          </div>
          <span className="font-mono text-[11px] text-muted">
            Client ID: {getClientId().slice(0, 12)}…
          </span>
        </div>

        {user && !user.isGuest && getAuthToken() ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded border border-gain/40 bg-gain-soft p-3.5">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
                <CheckCircle2
                  className="h-4 w-4 text-gain-text"
                  aria-hidden="true"
                />
                Signed in as {user.displayName}
              </div>
              <div className="text-xs text-secondary">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-md border border-subtle bg-surface px-3 text-xs font-semibold text-primary hover:bg-hover"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        ) : (
          <div className="mt-3">
            <p className="mb-3 text-xs text-secondary">
              Guest mode works automatically. Sign in or register to sync your
              watchlist, alert rules, and theme across desktop and mobile
              browsers.
            </p>

            <div className="mb-3 inline-flex rounded-md border border-subtle bg-elevated p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className={`min-h-[36px] rounded-sm px-3 font-medium ${
                  authMode === 'login'
                    ? 'bg-accent text-accent-fg'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('register')}
                className={`min-h-[36px] rounded-sm px-3 font-medium ${
                  authMode === 'register'
                    ? 'bg-accent text-accent-fg'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                Create Account
              </button>
            </div>

            <form
              onSubmit={handleAuthSubmit}
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
            >
              {authMode === 'register' && (
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Display name"
                  aria-label="Display name"
                  className="h-11 rounded-md border border-subtle bg-input px-3 text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                aria-label="Email address"
                className="h-11 rounded-md border border-subtle bg-input px-3 text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
              />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 8 chars)"
                aria-label="Password"
                className="h-11 rounded-md border border-subtle bg-input px-3 text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={authLoading}
                className="inline-flex min-h-[44px] items-center justify-center rounded bg-accent px-4 text-xs font-semibold text-accent-fg hover:bg-accent-hover disabled:opacity-60 sm:col-span-3 sm:w-fit"
              >
                {authLoading
                  ? 'Syncing…'
                  : authMode === 'register'
                    ? 'Create Account & Sync'
                    : 'Sign In & Sync'}
              </button>
            </form>

            {authError && (
              <p className="mt-2 text-xs text-loss-text">{authError}</p>
            )}
            {authMessage && (
              <p className="mt-2 text-xs text-gain-text">{authMessage}</p>
            )}
          </div>
        )}
      </section>

      {/* Install App (Home Screen PWA) */}
      <section className="theme-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Install App (Home Screen)
            </h2>
          </div>
          {isStandalone && (
            <span className="rounded bg-gain-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-gain-text">
              Installed (Standalone)
            </span>
          )}
        </div>

        <p className="mt-2 text-xs text-secondary">
          Add Meridian to your phone or desktop home screen to launch full-screen
          with offline cached data and standalone app navigation—no app store
          install required.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canInstall ? (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded bg-accent px-4 text-xs font-semibold text-accent-fg hover:bg-accent-hover"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Install Meridian
            </button>
          ) : (
            <div className="grid w-full grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div className="rounded border border-subtle bg-elevated p-3">
                <div className="font-semibold text-primary">
                  Chrome / Edge (Phone &amp; Desktop)
                </div>
                <p className="mt-1 text-[11px] text-secondary">
                  Open the browser menu and select{' '}
                  <span className="font-medium text-primary">
                    Add to Home screen
                  </span>{' '}
                  or{' '}
                  <span className="font-medium text-primary">Install app</span>.
                </p>
              </div>
              <div className="rounded border border-subtle bg-elevated p-3">
                <div className="font-semibold text-primary">
                  Safari (iPhone / iPad)
                </div>
                <p className="mt-1 text-[11px] text-secondary">
                  Tap the{' '}
                  <span className="font-medium text-primary">Share</span> icon
                  and choose{' '}
                  <span className="font-medium text-primary">
                    Add to Home Screen
                  </span>
                  .
                </p>
              </div>
            </div>
          )}
          {installOutcome === 'accepted' && !isStandalone && (
            <span className="text-xs font-medium text-gain-text">
              Install accepted—launch Meridian from your home screen.
            </span>
          )}
        </div>
      </section>

      {/* Backend API Override & Offline Cache */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="theme-surface p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Backend Endpoint (Custom)
            </h2>
          </div>

          <form onSubmit={handleSaveApiUrl} className="mt-3 space-y-2.5">
            <input
              type="url"
              value={apiUrlInput}
              onChange={(e) => setApiUrlInput(e.target.value)}
              placeholder="https://api.meridian.app"
              aria-label="Custom backend API base URL"
              className="h-11 w-full rounded-md border border-subtle bg-input px-3 font-mono text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className="min-h-[40px] rounded bg-accent px-3 text-xs font-semibold text-accent-fg hover:bg-accent-hover"
              >
                Save Override
              </button>
              <button
                type="button"
                onClick={() => void handleTestHealth()}
                className="min-h-[40px] rounded-md border border-subtle bg-elevated px-3 text-xs font-medium text-primary hover:bg-hover"
              >
                Test Connection
              </button>
              <button
                type="button"
                onClick={() => {
                  setApiUrlInput('');
                  setApiBaseUrlOverride(null);
                  setHealthStatus('Reset to default proxy / environment URL.');
                }}
                className="min-h-[40px] rounded-md border border-subtle px-3 text-xs text-secondary hover:bg-hover hover:text-primary"
              >
                Reset
              </button>
            </div>
          </form>

          <div className="mt-3 space-y-1 font-mono text-[11px] text-muted">
            <div>API: {getApiBaseUrl() || '(same-origin / Vite proxy)'}</div>
            <div>WS: {getWsUrl()}</div>
            {healthStatus && (
              <div className="text-accent">{healthStatus}</div>
            )}
          </div>
        </section>

        <section className="theme-surface p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Offline Cache Storage
            </h2>
          </div>
          <p className="mt-2 text-xs text-secondary">
            Meridian automatically stores your last received market, news, and
            smart-money responses locally so screens stay readable during poor
            or offline connectivity.
          </p>
          <button
            type="button"
            onClick={handleClearCache}
            className="mt-4 inline-flex min-h-[42px] items-center rounded-md border border-subtle bg-elevated px-3.5 text-xs font-semibold text-primary hover:border-strong hover:bg-hover"
          >
            Clear Offline Cache
          </button>
          {cacheNotice && (
            <p className="mt-2 text-xs font-medium text-accent">
              {cacheNotice}
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
