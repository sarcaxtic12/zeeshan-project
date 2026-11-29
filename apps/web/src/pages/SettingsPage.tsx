import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  Bell,
  Cpu,
  Database,
  Download,
  HardDrive,
  LogOut,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Send,
  Server,
  Settings as SettingsIcon,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import {
  APP_BUILD_SHA,
  APP_VERSION,
  type ChartRange,
  type DiscordAlertProfile,
  type DiscordCategoryToggles,
  type NoiseBlocklistEntry,
  type NoiseBlocklistKind,
  type ServerHealthMetrics,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassOrb,
  GlassSegmentedPill,
  GlassVessel,
} from '../components/glass';
import {
  onRealtimeQuota,
  onRealtimeStateSync,
  useLiveQuotes,
} from '../hooks/useLiveQuotes';
import { useAuth } from '../hooks/useAuth';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { useTheme } from '../hooks/useTheme';
import {
  apiDelete,
  apiGet,
  apiPost,
  clearApiCache,
  getApiBaseUrl,
  getApiBaseUrlOverride,
  getNoiseBlocklist,
  getWsUrl,
  setApiBaseUrlOverride,
} from '../lib/api';
import { useScreenContext } from '../lib/contextBus';
import { formatRelativeSeconds } from '../lib/format';
import { AdminPage } from './AdminPage';

type SettingsSection = 'settings' | 'admin';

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

const CATEGORY_LABELS: Array<{
  key: keyof DiscordCategoryToggles;
  label: string;
  desc: string;
}> = [
  {
    key: 'executive',
    label: 'Executive Conduct & Governance',
    desc: 'CEO/CFO departures, scandals, probes, key-man risk',
  },
  {
    key: 'sec_8k',
    label: 'SEC Form 8-K Material Filings',
    desc: 'Decoded Item 5.02, 4.02, 1.05, 2.02, 1.01 corporate events',
  },
  {
    key: 'anomaly',
    label: 'Intraday Price & Volume Anomalies',
    desc: 'Sudden 15m moves or relative volume spikes triggering AI sweep',
  },
  {
    key: 'supply_chain',
    label: 'Supply-Chain & Foundry Nodes',
    desc: 'TSMC, ASML, CoWoS, SK Hynix, Foxconn shocks',
  },
  {
    key: 'macro',
    label: 'Macro & Regulatory Shocks',
    desc: 'FOMC, CPI, DOJ/FTC antitrust, export bans, tariffs',
  },
  {
    key: 'insiders',
    label: 'Form 4 Insider Cluster Buys',
    desc: '>=2 insiders buying within 14 days or C-suite open-market buys',
  },
  {
    key: 'earnings',
    label: 'Earnings & Guidance Surprises',
    desc: 'Material beats, misses, or guidance cuts',
  },
];

export const SettingsPage: React.FC = () => {
  const {
    user,
    isAdmin,
    isSubmitting: authSubmitting,
    error: authError,
    logout,
    deleteAccount,
  } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSection: SettingsSection =
    isAdmin && searchParams.get('tab') === 'admin' ? 'admin' : 'settings';
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);

  const handleSectionChange = (next: SettingsSection) => {
    const nextParams = new URLSearchParams(searchParams);
    if (next === 'admin') {
      nextParams.set('tab', 'admin');
    } else {
      nextParams.delete('tab');
    }
    setSearchParams(nextParams, { replace: true });
  };
  const {
    settings,
    theme,
    resolvedTheme,
    setTheme,
    primaryCurrency,
    setPrimaryCurrency,
    defaultChartRange,
    showMovingAverages,
    showDrawdowns,
    showCatalystMarkers,
    reducedMotionOverride,
    updateSettings,
    syncFromServer,
  } = useTheme();
  const { quotaStatus: liveQuotaStatus } = useLiveQuotes();
  const { setScreenContext } = useScreenContext();
  const { canInstall, isStandalone, installOutcome, promptInstall } =
    usePwaInstall();

  const [serverHealth, setServerHealth] =
    useState<ServerHealthMetrics | null>(null);
  const [blocklist, setBlocklist] = useState<NoiseBlocklistEntry[]>([]);
  const [newBlockKind, setNewBlockKind] =
    useState<NoiseBlocklistKind>('domain');
  const [newBlockPattern, setNewBlockPattern] = useState('');
  const [newBlockReason, setNewBlockReason] = useState('');

  const [discordTestNotice, setDiscordTestNotice] = useState<string | null>(
    null,
  );
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [apiUrlInput, setApiUrlInput] = useState(
    () => getApiBaseUrlOverride() ?? '',
  );
  const [healthStatus, setHealthStatus] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  useEffect(() => {
    setScreenContext({
      route: '/settings',
      primaryCurrency,
      quotaRemaining: serverHealth?.quota
        ? {
            chatRemaining:
              serverHealth.quota.chatCapDaily -
              serverHealth.quota.chatUsedToday,
            chatCapDaily: serverHealth.quota.chatCapDaily,
            triageRemaining:
              serverHealth.quota.triageCapDaily -
              serverHealth.quota.triageUsedToday,
            triageCapDaily: serverHealth.quota.triageCapDaily,
            chatPaused: serverHealth.quota.chatPausedForTriageProtection,
          }
        : undefined,
      contextChipLabel:
        'Settings · Discord Sentinel · Broken-Laptop Server Telemetry',
    });
  }, [primaryCurrency, serverHealth, setScreenContext]);

  const loadDiagnosticsAndSettings = useCallback(async () => {
    const [, healthRes, blocklistRes] = await Promise.allSettled([
      syncFromServer(),
      apiGet<ServerHealthMetrics>('/api/server/health', { skipCache: true }),
      getNoiseBlocklist({ skipCache: true }),
    ]);

    if (healthRes.status === 'fulfilled' && healthRes.value) {
      setServerHealth(healthRes.value);
    }
    if (
      blocklistRes.status === 'fulfilled' &&
      Array.isArray(blocklistRes.value)
    ) {
      setBlocklist(blocklistRes.value);
    }
  }, [syncFromServer]);

  useEffect(() => {
    void loadDiagnosticsAndSettings();
  }, [loadDiagnosticsAndSettings]);

  // Live Discord-to-Web state_sync for settings & noise_blocklist + live quota_update
  useEffect(() => {
    const unsubSync = onRealtimeStateSync((domain) => {
      if (domain === 'settings') {
        void syncFromServer();
      }
      if (domain === 'noise_blocklist') {
        void loadDiagnosticsAndSettings();
      }
    });
    const unsubQuota = onRealtimeQuota((nextQuota) => {
      setServerHealth((prev) =>
        prev ? { ...prev, quota: nextQuota } : prev,
      );
    });
    return () => {
      unsubSync();
      unsubQuota();
    };
  }, [loadDiagnosticsAndSettings, syncFromServer]);

  const handleToggleDiscordCategory = (key: keyof DiscordCategoryToggles) => {
    const nextCategories: DiscordCategoryToggles = {
      ...settings.discordCategories,
      [key]: !settings.discordCategories[key],
    };
    updateSettings({
      discordAlertProfile: 'custom',
      discordCategories: nextCategories,
    });
  };

  const handleSendTestDiscord = async () => {
    setDiscordTestNotice('Dispatching sample embed to Discord #server-health…');
    try {
      const res = await apiPost<{ ok?: boolean; message?: string }>(
        '/api/triage/test-discord',
      );
      setDiscordTestNotice(
        res?.message ?? 'Test embed dispatched to Discord Sentinel.',
      );
    } catch (err) {
      setDiscordTestNotice(
        err instanceof Error
          ? `Discord test notice: ${err.message}`
          : 'Unable to send test Discord alert (verify DISCORD_BOT_TOKEN).',
      );
    }
  };

  const handleTriggerBackup = async () => {
    setBackupNotice('Running atomic SQLite VACUUM INTO hot backup…');
    try {
      const res = await apiPost<{
        filename?: string;
        file?: string;
        sizeBytes?: number;
      }>('/api/server/backup');
      const name = res?.filename ?? res?.file ?? 'meridian-backup.db';
      setBackupNotice(`Hot backup created: ${name}`);
      void loadDiagnosticsAndSettings();
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : 'Backup request completed.',
      );
    }
  };

  const handleAddBlocklistPattern = async (e: React.FormEvent) => {
    e.preventDefault();
    const pattern = newBlockPattern.trim();
    if (!pattern) return;

    const optimistic: NoiseBlocklistEntry = {
      id: `nb-${Date.now()}`,
      kind: newBlockKind,
      pattern,
      reason: newBlockReason.trim() || 'User-defined filter',
      hitCount: 0,
      createdAt: new Date().toISOString(),
    };
    setBlocklist((prev) => [optimistic, ...prev]);
    setNewBlockPattern('');
    setNewBlockReason('');

    try {
      const created = await apiPost<
        NoiseBlocklistEntry | { entry: NoiseBlocklistEntry }
      >('/api/noise-blocklist', {
        kind: newBlockKind,
        pattern,
        reason: optimistic.reason,
      });
      const entry =
        created && 'entry' in created ? created.entry : created;
      if (entry && entry.id) {
        setBlocklist((prev) =>
          prev.map((b) => (b.id === optimistic.id ? entry : b)),
        );
      }
    } catch {
      // keep optimistic
    }
  };

  const handleDeleteBlocklistEntry = async (id: string) => {
    setBlocklist((prev) => prev.filter((b) => b.id !== id));
    try {
      await apiDelete(`/api/noise-blocklist/${encodeURIComponent(id)}`);
    } catch {
      // ignore
    }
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

  const activeQuota = serverHealth?.quota ?? liveQuotaStatus;
  const ramMb = serverHealth
    ? Math.round(serverHealth.memoryRssBytes / (1024 * 1024))
    : null;
  const dbSizeMb = serverHealth
    ? (serverHealth.dbSizeBytes / (1024 * 1024)).toFixed(1)
    : null;
  const triageRemainingPct =
    activeQuota && typeof activeQuota.triageRemainingPct === 'number'
      ? Math.round(activeQuota.triageRemainingPct)
      : null;
  const chatRemainingPct =
    activeQuota && typeof activeQuota.chatRemainingPct === 'number'
      ? Math.round(activeQuota.chatRemainingPct)
      : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header (Strictly Single-Owner — Zero Account Login/Register!) */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-primary sm:text-2xl">
            Settings, Discord Sentinel &amp; Server Diagnostics
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            Single-Owner Home Server • Daylight Mist &amp; Twilight Slate • Custom
            Discord Alert Sensitivity • Ubuntu Coexistence Telemetry
          </p>
        </div>
        <GlassBadge
          size="sm"
          tone="accent"
          data-testid="app-version-badge"
          title={`Web v${APP_VERSION} (${APP_BUILD_SHA})${
            serverHealth?.appVersion
              ? ` · Server v${serverHealth.appVersion} (${serverHealth.buildSha ?? 'local'})`
              : ''
          }`}
        >
          v{serverHealth?.appVersion ?? APP_VERSION}
          {(serverHealth?.buildSha ?? APP_BUILD_SHA) !== 'local'
            ? ` · ${(serverHealth?.buildSha ?? APP_BUILD_SHA).slice(0, 7)}`
            : ''}
        </GlassBadge>
      </div>

      {isAdmin && (
        <div
          data-testid="settings-admin-switcher"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <GlassSegmentedPill<SettingsSection>
            ariaLabel="Settings menu"
            value={activeSection}
            onChange={handleSectionChange}
            options={[
              {
                value: 'settings',
                label: 'Settings',
                icon: (
                  <SettingsIcon className="h-3.5 w-3.5" aria-hidden="true" />
                ),
              },
              {
                value: 'admin',
                label: 'Admin Portal',
                icon: <Shield className="h-3.5 w-3.5" aria-hidden="true" />,
              },
            ]}
          />
        </div>
      )}

      {activeSection === 'admin' && isAdmin ? (
        <AdminPage embedded />
      ) : (
        <>
          {/* Account */}
          <GlassVessel
            padding="md"
            header={
              <div className="flex items-center gap-2">
                <User className="h-4 w-4 text-accent" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Account
                </h2>
              </div>
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-primary">
                  {user ? `@${user.username}` : 'Not signed in'}
                </div>
                <div className="text-[11px] text-secondary">
                  {user
                    ? 'Watchlist, portfolio, alerts, and theme preferences are scoped to this account.'
                    : 'No active user session in this view.'}
                </div>
              </div>
              {user && (
                <div className="flex flex-wrap items-center gap-2">
                  <GlassButton
                    size="sm"
                    variant="subtle"
                    leftIcon={<LogOut className="h-3.5 w-3.5" />}
                    onClick={() => void logout()}
                  >
                    Log Out
                  </GlassButton>

                  {user.role !== 'admin' &&
                    (confirmDeleteAccount ? (
                      <div className="inline-flex items-center gap-1.5">
                        <GlassButton
                          size="sm"
                          variant="loss"
                          disabled={authSubmitting}
                          data-testid="settings-confirm-delete-account-btn"
                          leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={async () => {
                            const ok = await deleteAccount();
                            if (ok) setConfirmDeleteAccount(false);
                          }}
                        >
                          Confirm Delete
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          disabled={authSubmitting}
                          onClick={() => setConfirmDeleteAccount(false)}
                        >
                          Cancel
                        </GlassButton>
                      </div>
                    ) : (
                      <GlassButton
                        size="sm"
                        variant="loss"
                        disabled={authSubmitting}
                        data-testid="settings-delete-account-btn"
                        leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => setConfirmDeleteAccount(true)}
                      >
                        Delete Account
                      </GlassButton>
                    ))}
                </div>
              )}
            </div>
            {confirmDeleteAccount && user && user.role !== 'admin' && (
              <p className="mt-2.5 text-[11px] font-medium text-[var(--loss-text)]">
                This permanently deletes @{user.username} and all saved
                watchlist, portfolio, alert, and theme data.
              </p>
            )}
            {authError && (
              <p
                role="alert"
                className="mt-2.5 text-xs font-medium text-[var(--loss-text)]"
              >
                {authError}
              </p>
            )}
          </GlassVessel>

      {/* 1. Appearance & Theme */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Appearance &amp; Theme
            </h2>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {/* Light Daylight Mist (Default) */}
          <button
            type="button"
            onClick={() => {
              setTheme('daylight');
            }}
            aria-pressed={
              String(theme) === 'light' || String(theme) === 'daylight'
            }
            className={`lg-surface flex min-h-[60px] items-center gap-3 rounded-[20px] p-3.5 text-left transition-colors ${
              String(theme) === 'light' || String(theme) === 'daylight'
                ? 'border-accent ring-2 ring-[var(--accent)]/30'
                : 'hover:border-strong'
            }`}
          >
            <Sun className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <div>
              <div className="text-xs font-semibold text-primary">
                Light Daylight Mist
              </div>
              <div className="text-[11px] text-secondary">
                Clean Light &amp; Cool Slate
              </div>
            </div>
          </button>

          {/* Soft Dark Twilight Slate */}
          <button
            type="button"
            onClick={() => {
              setTheme('twilight');
            }}
            aria-pressed={
              String(theme) === 'dark' || String(theme) === 'twilight'
            }
            className={`lg-surface flex min-h-[60px] items-center gap-3 rounded-[20px] p-3.5 text-left transition-colors ${
              String(theme) === 'dark' || String(theme) === 'twilight'
                ? 'border-accent ring-2 ring-[var(--accent)]/30'
                : 'hover:border-strong'
            }`}
          >
            <Moon className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <div>
              <div className="text-xs font-semibold text-primary">
                Dark Institutional Twilight Slate
              </div>
              <div className="text-[11px] text-secondary">
                Deep Slate &amp; Crisp Alabaster
              </div>
            </div>
          </button>

          {/* System Match OS */}
          <button
            type="button"
            onClick={() => {
              setTheme('system');
            }}
            aria-pressed={theme === 'system'}
            className={`lg-surface flex min-h-[60px] items-center gap-3 rounded-[20px] p-3.5 text-left transition-colors ${
              theme === 'system'
                ? 'border-accent ring-2 ring-[var(--accent)]/30'
                : 'hover:border-strong'
            }`}
          >
            <Monitor
              className="h-4 w-4 shrink-0 text-accent"
              aria-hidden="true"
            />
            <div>
              <div className="text-xs font-semibold text-primary">
                System Match OS
              </div>
              <div className="text-[11px] text-secondary">
                Auto Daylight / Twilight
              </div>
            </div>
          </button>
        </div>

        <p className="mt-2.5 text-[11px] text-muted">
          Active theme: <span className="font-mono">{theme}</span> (resolved{' '}
          <span className="font-mono">{resolvedTheme}</span>)
        </p>

        <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
          <label className="flex min-h-[40px] cursor-pointer items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-primary">
                Reduce motion animations
              </div>
              <div className="text-[11px] text-secondary">
                Disables UI transitions and motion effects across the workspace
              </div>
            </div>
            <input
              type="checkbox"
              checked={reducedMotionOverride}
              onChange={(e) => {
                updateSettings({
                  reducedMotionOverride: e.target.checked,
                });
              }}
              className="h-5 w-5 accent-accent"
            />
          </label>
        </div>
      </GlassVessel>

      {/* 2. Dual Currency & Chart Preferences */}
      <GlassVessel
        padding="md"
        header={
          <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
            Dual Currency &amp; Chart Preferences
          </h2>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 text-xs font-medium text-primary">
              Primary Currency Display
            </div>
            <GlassSegmentedPill
              size="sm"
              ariaLabel="Primary currency display"
              options={[
                { value: 'CAD', label: 'CAD Primary' },
                { value: 'USD', label: 'USD Primary' },
              ]}
              value={primaryCurrency}
              onChange={(code) => {
                setPrimaryCurrency(code);
              }}
            />
            <p className="mt-1.5 text-[11px] text-muted">
              Both CAD and USD always remain visible side-by-side via live Bank
              of Canada FX.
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
              onChange={(e) => {
                updateSettings({
                  defaultChartRange: e.target.value as ChartRange,
                });
              }}
              className="meridian-select h-10 w-full font-mono text-xs"
            >
              {CHART_RANGES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-3">
          <label className="flex min-h-[38px] cursor-pointer items-center gap-2 text-xs text-primary">
            <input
              type="checkbox"
              checked={showMovingAverages}
              onChange={(e) => {
                updateSettings({ showMovingAverages: e.target.checked });
              }}
              className="h-4 w-4 accent-accent"
            />
            <span>Show SMA 50 &amp; 200 overlays</span>
          </label>

          <label className="flex min-h-[38px] cursor-pointer items-center gap-2 text-xs text-primary">
            <input
              type="checkbox"
              checked={showDrawdowns}
              onChange={(e) => {
                updateSettings({ showDrawdowns: e.target.checked });
              }}
              className="h-4 w-4 accent-accent"
            />
            <span>Highlight peak-to-trough drawdowns</span>
          </label>

          <label className="flex min-h-[38px] cursor-pointer items-center gap-2 text-xs text-primary">
            <input
              type="checkbox"
              checked={showCatalystMarkers}
              onChange={(e) => {
                updateSettings({ showCatalystMarkers: e.target.checked });
              }}
              className="h-4 w-4 accent-accent"
            />
            <span>Show Catalyst Event Bubbles on charts</span>
          </label>
        </div>
      </GlassVessel>

      {/* 3. Customizable Discord Sentinel & Alert Sensitivity Controls */}
      <GlassVessel
        padding="md"
        readingWell
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-accent" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Discord Sentinel Bot &amp; Customizable Alert Sensitivity
              </h2>
            </div>

            <GlassButton
              size="xs"
              variant="primary"
              leftIcon={<Send className="h-3.5 w-3.5" />}
              onClick={() => void handleSendTestDiscord()}
            >
              Send Test Discord Alert
            </GlassButton>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Alert Sensitivity Profile */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-primary">
                Discord Alert Sensitivity Profile
              </div>
              <div className="text-[11px] text-secondary">
                Controls which Gemini-triaged severity levels &amp; categories
                ping your phone
              </div>
            </div>

            <GlassSegmentedPill
              size="sm"
              ariaLabel="Discord Alert Profile"
              options={
                [
                  { value: 'critical_only', label: 'Critical Siren Only' },
                  { value: 'high_signal', label: 'High-Signal (Default)' },
                  { value: 'broad_pulse', label: 'Broad Pulse' },
                  { value: 'custom', label: 'Custom' },
                ] satisfies Array<{
                  value: DiscordAlertProfile;
                  label: string;
                }>
              }
              value={settings.discordAlertProfile}
              onChange={(profile) => {
                updateSettings({ discordAlertProfile: profile });
              }}
            />
          </div>

          {discordTestNotice && (
            <p className="text-xs font-medium text-accent">
              {discordTestNotice}
            </p>
          )}

          {/* Category Toggles */}
          <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
            {CATEGORY_LABELS.map(({ key, label, desc }) => (
              <label
                key={key}
                className="lg-surface lg-surface-subtle flex cursor-pointer items-start justify-between gap-3 rounded-[18px] p-3 text-xs"
              >
                <div>
                  <div className="font-semibold text-primary">{label}</div>
                  <div className="mt-0.5 text-[11px] text-secondary">
                    {desc}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.discordCategories[key]}
                  onChange={() => handleToggleDiscordCategory(key)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                />
              </label>
            ))}
          </div>

          {/* Quiet Hours & Anomaly Thresholds */}
          <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-primary">
                <input
                  type="checkbox"
                  checked={settings.quietHoursEnabled}
                  onChange={(e) => {
                    updateSettings({ quietHoursEnabled: e.target.checked });
                  }}
                  className="h-4 w-4 accent-accent"
                />
                <span>
                  Enable Quiet Hours ({settings.quietHoursStartEt} –{' '}
                  {settings.quietHoursEndEt} ET)
                </span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-secondary">
                <input
                  type="checkbox"
                  checked={settings.quietHoursAllowCritical}
                  onChange={(e) => {
                    updateSettings({
                      quietHoursAllowCritical: e.target.checked,
                    });
                  }}
                  className="h-4 w-4 accent-accent"
                />
                <span>
                  Always allow CRITICAL alerts to break through Quiet Hours
                </span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="anomaly-pct-input"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  15m Price Move Trigger (%)
                </label>
                <input
                  id="anomaly-pct-input"
                  type="number"
                  step="0.1"
                  min="0.5"
                  value={settings.anomalyPctThreshold}
                  onChange={(e) => {
                    updateSettings({
                      anomalyPctThreshold:
                        Number.parseFloat(e.target.value) || 2.5,
                    });
                  }}
                  className="tabular-nums h-9 w-full rounded-full border border-strong bg-input px-3 font-mono text-xs text-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="anomaly-vol-input"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Relative Volume Trigger (x)
                </label>
                <input
                  id="anomaly-vol-input"
                  type="number"
                  step="0.5"
                  min="1.5"
                  value={settings.anomalyRelVolThreshold}
                  onChange={(e) => {
                    updateSettings({
                      anomalyRelVolThreshold:
                        Number.parseFloat(e.target.value) || 3.0,
                    });
                  }}
                  className="tabular-nums h-9 w-full rounded-full border border-strong bg-input px-3 font-mono text-xs text-primary"
                />
              </div>
            </div>
          </div>

          {/* Self-Training Clickbait & Noise Blocklist Editor */}
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-primary">
              <ShieldAlert className="h-4 w-4 text-warn-text" />
              <span>
                Self-Training Clickbait &amp; Noise Blocklist ({blocklist.length}
                )
              </span>
            </div>

            <form
              onSubmit={handleAddBlocklistPattern}
              className="mb-3 flex flex-wrap items-center gap-2"
            >
              <select
                value={newBlockKind}
                onChange={(e) =>
                  setNewBlockKind(e.target.value as NoiseBlocklistKind)
                }
                aria-label="Noise blocklist rule kind"
                className="meridian-select h-9 text-xs"
              >
                <option value="domain">Domain</option>
                <option value="title_regex">Title Pattern</option>
                <option value="source">Outlet Name</option>
              </select>

              <input
                type="text"
                value={newBlockPattern}
                onChange={(e) => setNewBlockPattern(e.target.value)}
                placeholder="e.g. fool.com or /should you buy/i"
                aria-label="Noise blocklist pattern"
                className="h-9 min-w-[200px] flex-1 rounded-full border border-strong bg-input px-3.5 font-mono text-xs text-primary"
              />

              <GlassButton
                type="submit"
                size="sm"
                variant="subtle"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
              >
                Add Block Rule
              </GlassButton>
            </form>

            {blocklist.length > 0 && (
              <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                {blocklist.map((entry) => (
                  <div
                    key={entry.id}
                    className="lg-surface lg-surface-subtle inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs"
                  >
                    <GlassBadge size="xs" tone="neutral">
                      {entry.kind}
                    </GlassBadge>
                    <span className="font-mono text-primary">
                      {entry.pattern}
                    </span>
                    {entry.hitCount > 0 && (
                      <span className="font-mono text-[10px] text-muted">
                        ({entry.hitCount} blocked)
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove blocklist rule ${entry.pattern}`}
                      onClick={() => void handleDeleteBlocklistEntry(entry.id)}
                      className="text-muted hover:text-loss-text"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </GlassVessel>

      {/* 4. Broken-Laptop Ubuntu Server Health & Gemini Free-Tier Quota Orbs */}
      <GlassVessel
        padding="md"
        readingWell
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-accent" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Broken-Laptop Ubuntu Coexistence &amp; Gemini Free-Tier Quota
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <GlassButton
                size="xs"
                variant="subtle"
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => void loadDiagnosticsAndSettings()}
              >
                Refresh Telemetry
              </GlassButton>
              <GlassButton
                size="xs"
                variant="primary"
                leftIcon={<HardDrive className="h-3.5 w-3.5" />}
                onClick={() => void handleTriggerBackup()}
              >
                Create Hot SQLite Backup
              </GlassButton>
            </div>
          </div>
        }
      >
        {/* 4 Circular Telemetry Orbs */}
        <div className="grid grid-cols-2 gap-4 py-2 sm:grid-cols-4">
          <div className="flex flex-col items-center text-center">
            <GlassOrb
              size="lg"
              tone={
                triageRemainingPct === null
                  ? 'neutral'
                  : triageRemainingPct > 20
                    ? 'gain'
                    : 'warn'
              }
              progress={triageRemainingPct ?? 0}
              pulseBead={
                triageRemainingPct === null
                  ? undefined
                  : triageRemainingPct > 20
                    ? 'gain'
                    : 'warn'
              }
              label={
                triageRemainingPct !== null ? `${triageRemainingPct}%` : '—'
              }
              sublabel="Triage Free"
            />
            <div className="mt-2 text-xs font-semibold text-primary">
              Gemini News Triage (70%)
            </div>
            <div className="tabular-nums font-mono text-[11px] text-secondary">
              {activeQuota
                ? `${activeQuota.triageUsedToday} / ${activeQuota.triageCapDaily} calls`
                : 'gemini-2.5-flash-lite'}
            </div>
          </div>

          <div className="flex flex-col items-center text-center">
            <GlassOrb
              size="lg"
              tone={
                chatRemainingPct === null
                  ? 'neutral'
                  : chatRemainingPct > 20
                    ? 'accent'
                    : 'warn'
              }
              progress={chatRemainingPct ?? 0}
              label={chatRemainingPct !== null ? `${chatRemainingPct}%` : '—'}
              sublabel="Chat Free"
            />
            <div className="mt-2 text-xs font-semibold text-primary">
              Gemini Chat &amp; /why (30%)
            </div>
            <div className="tabular-nums font-mono text-[11px] text-secondary">
              {activeQuota
                ? `${activeQuota.chatUsedToday} / ${activeQuota.chatCapDaily} calls`
                : 'Resets midnight PT'}
            </div>
          </div>

          <div className="flex flex-col items-center text-center">
            <GlassOrb
              size="lg"
              tone={
                ramMb === null ? 'neutral' : ramMb <= 250 ? 'gain' : 'warn'
              }
              progress={
                ramMb !== null
                  ? Math.min(100, Math.round((ramMb / 350) * 100))
                  : 0
              }
              label={ramMb !== null ? `${ramMb}MB` : '—'}
              sublabel="/ 350MB Cap"
            />
            <div className="mt-2 text-xs font-semibold text-primary">
              Node Process RSS RAM
            </div>
            <div className="font-mono text-[11px] text-secondary">
              CPUQuota=40% · Nice=10
            </div>
          </div>

          <div className="flex flex-col items-center text-center">
            <GlassOrb
              size="lg"
              tone={
                !serverHealth
                  ? 'neutral'
                  : serverHealth.dbOk !== false
                    ? 'gain'
                    : 'loss'
              }
              progress={serverHealth ? 100 : 0}
              pulseBead={
                serverHealth?.discordConnected ? 'gain' : 'neutral'
              }
              label={dbSizeMb !== null ? `${dbSizeMb}MB` : '—'}
              sublabel="node:sqlite"
            />
            <div className="mt-2 text-xs font-semibold text-primary">
              SQLite WAL &amp; Discord Bot
            </div>
            <div className="font-mono text-[11px] text-secondary">
              {serverHealth?.discordConnected
                ? serverHealth.discordLatencyMs !== null &&
                  serverHealth.discordLatencyMs !== undefined
                  ? `Discord Online (${serverHealth.discordLatencyMs}ms)`
                  : 'Discord Online'
                : 'Single-File WAL Active'}
            </div>
          </div>
        </div>

        {backupNotice && (
          <p className="mt-3 text-center text-xs font-medium text-gain-text">
            {backupNotice}
          </p>
        )}

        {/* Feed Freshness Map */}
        {serverHealth?.feeds && serverHealth.feeds.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
            <span className="text-[11px] font-semibold text-secondary">
              Data Feed Freshness:
            </span>
            {serverHealth.feeds.map((feed) => (
              <GlassBadge
                key={feed.name}
                size="xs"
                tone={
                  feed.status === 'healthy'
                    ? 'gain'
                    : feed.status === 'degraded'
                      ? 'warn'
                      : 'loss'
                }
              >
                {feed.name}:{' '}
                {feed.lastSuccessAt
                  ? formatRelativeSeconds(feed.lastSuccessAt)
                  : feed.status}
              </GlassBadge>
            ))}
          </div>
        )}
      </GlassVessel>

      {/* 5. Install App (Home Screen PWA) */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Install App (Home Screen)
              </h2>
            </div>
            {isStandalone && (
              <GlassBadge size="xs" tone="gain">
                Installed (Standalone PWA)
              </GlassBadge>
            )}
          </div>
        }
      >
        <p className="text-xs text-secondary">
          Add Meridian V2 to your phone Home Screen over private Tailscale Serve
          HTTPS (<code className="font-mono">:8443</code>) for zero-login mobile
          access with offline cached fallback.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canInstall ? (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-accent px-4 text-xs font-semibold text-accent-fg hover:bg-accent-hover"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Install Meridian
            </button>
          ) : (
            <div className="grid w-full grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div className="lg-reading-well p-3">
                <div className="font-semibold text-primary">
                  Chrome / Edge (Phone &amp; Desktop)
                </div>
                <p className="mt-1 text-[11px] text-secondary">
                  Open the browser menu and select{' '}
                  <strong className="text-primary">Add to Home screen</strong>{' '}
                  or <strong className="text-primary">Install app</strong>.
                </p>
              </div>
              <div className="lg-reading-well p-3">
                <div className="font-semibold text-primary">
                  Safari (iPhone / iPad via Tailscale HTTPS)
                </div>
                <p className="mt-1 text-[11px] text-secondary">
                  Tap <strong className="text-primary">Share</strong> and choose{' '}
                  <strong className="text-primary">Add to Home Screen</strong>.
                </p>
              </div>
            </div>
          )}
          {installOutcome === 'accepted' && !isStandalone && (
            <span className="text-xs font-medium text-gain-text">
              Install accepted — launch Meridian from your Home Screen.
            </span>
          )}
        </div>
      </GlassVessel>

      {/* 6. Backend Endpoint Override & Local Cache Storage */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <GlassVessel
          padding="md"
          header={
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Backend Endpoint (Tailscale / Custom)
              </h2>
            </div>
          }
        >
          <form onSubmit={handleSaveApiUrl} className="space-y-2.5">
            <input
              type="url"
              value={apiUrlInput}
              onChange={(e) => setApiUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:4100"
              aria-label="Custom backend API base URL"
              className="h-10 w-full rounded-full border border-strong bg-input px-3.5 font-mono text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <GlassButton type="submit" size="sm" variant="primary">
                Save Override
              </GlassButton>
              <GlassButton
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => void handleTestHealth()}
              >
                Test Connection
              </GlassButton>
              <GlassButton
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => {
                  setApiUrlInput('');
                  setApiBaseUrlOverride(null);
                  setHealthStatus('Reset to default same-origin (:4100) URL.');
                }}
              >
                Reset
              </GlassButton>
            </div>
          </form>

          <div className="mt-3 space-y-1 font-mono text-[11px] text-muted">
            <div>API: {getApiBaseUrl() || '(same-origin :4100)'}</div>
            <div>WS: {getWsUrl()}</div>
            {healthStatus && <div className="text-accent">{healthStatus}</div>}
          </div>
        </GlassVessel>

        <GlassVessel
          padding="md"
          header={
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Offline Cache Storage
              </h2>
            </div>
          }
        >
          <p className="text-xs text-secondary">
            Meridian caches your latest real SQLite snapshots locally with
            explicit <code className="font-mono">provenance: cached</code>{' '}
            stamps so screens stay legible during network drops without ever
            fabricating synthetic prices.
          </p>
          <div className="mt-4">
            <GlassButton
              size="sm"
              variant="subtle"
              leftIcon={<Activity className="h-3.5 w-3.5" />}
              onClick={handleClearCache}
            >
              Clear Offline Cache
            </GlassButton>
          </div>
          {cacheNotice && (
            <p className="mt-2 text-xs font-medium text-accent">
              {cacheNotice}
            </p>
          )}
        </GlassVessel>
      </div>
        </>
      )}
    </div>
  );
};
