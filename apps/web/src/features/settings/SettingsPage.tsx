import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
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
} from '../../components/glass';
import {
  onRealtimeQuota,
  onRealtimeStateSync,
  useLiveQuotes,
} from '../../hooks/useLiveQuotes';
import { useAuth } from '../../hooks/useAuth';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { useTheme } from '../../hooks/useTheme';
import {
  AppPillSegmentedControl,
  AppPillSwitch,
  EmptyState,
  SurfaceTile,
  cn,
  showSnackbar,
  uxDensityStack,
  uxFocusRing,
  uxMotion,
} from '../../design-system';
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
  validateApiBaseUrl,
} from '../../lib/api';
import { formatRelativeSeconds } from '../../lib/format';

const AdminPage = lazy(() =>
  import('./AdminPage').then((m) => ({ default: m.AdminPage })),
);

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
    contrastLevel,
    setContrastLevel,
    colorblindPalette,
    setColorblindPalette,
    density,
    setDensity,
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

  // Live Discord-to-Web state_sync for noise_blocklist + live quota_update
  // (settings domain sync is handled centrally in useLiveQuotes)
  useEffect(() => {
    const unsubSync = onRealtimeStateSync((domain) => {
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
  }, [loadDiagnosticsAndSettings]);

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
          : 'Unable to send test alert — check that Discord alerts are set up on the server.',
      );
    }
  };

  const handleTriggerBackup = async () => {
    setBackupNotice('Creating database backup…');
    try {
      const res = await apiPost<{
        filename?: string;
        file?: string;
        sizeBytes?: number;
      }>('/api/server/backup');
      const name = res?.filename ?? res?.file ?? 'meridian-backup.db';
      setBackupNotice(`Backup saved: ${name}`);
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

    const reason = newBlockReason.trim() || 'User-defined filter';
    const optimistic: NoiseBlocklistEntry = {
      id: `nb-${Date.now()}`,
      kind: newBlockKind,
      pattern,
      reason,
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
        reason,
      });
      const entry =
        created && 'entry' in created ? created.entry : created;
      if (entry && entry.id) {
        setBlocklist((prev) =>
          prev.map((b) => (b.id === optimistic.id ? entry : b)),
        );
      }
    } catch (err) {
      setBlocklist((prev) => prev.filter((b) => b.id !== optimistic.id));
      setNewBlockPattern(pattern);
      setNewBlockReason(newBlockReason.trim());
      showSnackbar({
        message:
          err instanceof Error
            ? err.message
            : 'Could not save blocklist rule on the server.',
        tone: 'loss',
      });
    }
  };

  const handleDeleteBlocklistEntry = async (id: string) => {
    const prevBlocklist = blocklist;
    const removed = prevBlocklist.find((b) => b.id === id);
    setBlocklist((prev) => prev.filter((b) => b.id !== id));
    try {
      await apiDelete(`/api/noise-blocklist/${encodeURIComponent(id)}`);
      if (removed) {
        showSnackbar({
          message: `Removed "${removed.pattern}" from blocklist.`,
          actionLabel: 'Undo',
          onAction: async () => {
            try {
              const recreated = await apiPost<
                NoiseBlocklistEntry | { entry: NoiseBlocklistEntry }
              >('/api/noise-blocklist', {
                kind: removed.kind,
                pattern: removed.pattern,
                reason: removed.reason,
              });
              const entry =
                recreated && 'entry' in recreated ? recreated.entry : recreated;
              setBlocklist((prev) => [entry?.id ? entry : removed, ...prev]);
            } catch (undoErr) {
              showSnackbar({
                message:
                  undoErr instanceof Error
                    ? undoErr.message
                    : 'Could not restore blocklist rule on the server.',
                tone: 'loss',
              });
            }
          },
        });
      }
    } catch (err) {
      setBlocklist(prevBlocklist);
      showSnackbar({
        message:
          err instanceof Error
            ? err.message
            : 'Could not remove blocklist rule on the server.',
        tone: 'loss',
      });
    }
  };

  const handleSaveApiUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const checked = validateApiBaseUrl(apiUrlInput);
    if (!checked.valid) {
      setHealthStatus(
        'Invalid backend URL. Enter an empty value or an http:// or https:// origin (for example, https://meridian.example.ts.net).',
      );
      return;
    }
    setApiBaseUrlOverride(checked.normalized || null);
    setApiUrlInput(checked.normalized);
    setHealthStatus(
      checked.normalized
        ? `Saved backend URL override (${checked.normalized}).`
        : 'Cleared backend URL override (using same-origin API).',
    );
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

  const versionBadge = (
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
  );

  return (
    <div className={cn('mx-auto max-w-5xl', uxDensityStack())}>
      <h1 className="sr-only" tabIndex={-1}>
        Settings
      </h1>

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
          {versionBadge}
        </div>
      )}

      {activeSection === 'admin' && isAdmin ? (
        <Suspense
          fallback={
            <div className="flex min-h-[30vh] items-center justify-center px-4 text-sm text-[var(--text-secondary)]">
              Loading Admin Portal…
            </div>
          }
        >
          <AdminPage embedded />
        </Suspense>
      ) : (
        <>
          {/* Account */}
          <GlassVessel
            padding="md"
            header={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 text-accent" aria-hidden="true" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                    Account
                  </h2>
                </div>
                {!isAdmin && versionBadge}
              </div>
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-primary">
                  {user ? `@${user.username}` : 'Not signed in'}
                </div>
                <div className="text-xs text-secondary">
                  {user
                    ? 'Your watchlist, portfolio, alerts, and display settings are saved to this account.'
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
              <p className="mt-2.5 text-xs font-medium text-[var(--loss-text)]">
                This permanently deletes @{user.username} and all saved
                watchlist, portfolio, alert, and display data.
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

      {/* 1. Appearance, Accessibility & Density */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
              Appearance &amp; Accessibility
            </h2>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* Daylight Mist (Default Light) */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={
              String(theme) === 'light' || String(theme) === 'daylight'
                ? 'accent'
                : 'neutral'
            }
            interactive={
              !(String(theme) === 'light' || String(theme) === 'daylight')
            }
            pressable
            aria-pressed={
              String(theme) === 'light' || String(theme) === 'daylight'
            }
            onClick={() => {
              setTheme('daylight');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              (String(theme) === 'light' || String(theme) === 'daylight') &&
                'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Sun
                className="h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  Daylight Mist
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Clean light display
                </span>
              </span>
            </span>
          </SurfaceTile>

          {/* Soft Sand (Warm Light) */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={theme === 'sand' ? 'accent' : 'neutral'}
            interactive={theme !== 'sand'}
            pressable
            aria-pressed={theme === 'sand'}
            onClick={() => {
              setTheme('sand');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              theme === 'sand' && 'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Sun
                className="h-4 w-4 shrink-0 text-warn-text"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  Soft Sand
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Warm paper light
                </span>
              </span>
            </span>
          </SurfaceTile>

          {/* Twilight Slate (Soft Dark) */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={
              String(theme) === 'dark' || String(theme) === 'twilight'
                ? 'accent'
                : 'neutral'
            }
            interactive={
              !(String(theme) === 'dark' || String(theme) === 'twilight')
            }
            pressable
            aria-pressed={
              String(theme) === 'dark' || String(theme) === 'twilight'
            }
            onClick={() => {
              setTheme('twilight');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              (String(theme) === 'dark' || String(theme) === 'twilight') &&
                'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Moon
                className="h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  Twilight Slate
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Soft dark slate
                </span>
              </span>
            </span>
          </SurfaceTile>

          {/* Midnight Navy */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={theme === 'midnight' ? 'accent' : 'neutral'}
            interactive={theme !== 'midnight'}
            pressable
            aria-pressed={theme === 'midnight'}
            onClick={() => {
              setTheme('midnight');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              theme === 'midnight' && 'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Moon
                className="h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  Midnight Navy
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Deep midnight blue
                </span>
              </span>
            </span>
          </SurfaceTile>

          {/* Emerald Slate */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={theme === 'emerald' ? 'accent' : 'neutral'}
            interactive={theme !== 'emerald'}
            pressable
            aria-pressed={theme === 'emerald'}
            onClick={() => {
              setTheme('emerald');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              theme === 'emerald' && 'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Moon
                className="h-4 w-4 shrink-0 text-gain-text"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  Emerald Slate
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Deep forest slate
                </span>
              </span>
            </span>
          </SurfaceTile>

          {/* Warm Obsidian */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={theme === 'obsidian' ? 'accent' : 'neutral'}
            interactive={theme !== 'obsidian'}
            pressable
            aria-pressed={theme === 'obsidian'}
            onClick={() => {
              setTheme('obsidian');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              theme === 'obsidian' && 'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Moon
                className="h-4 w-4 shrink-0 text-warn-text"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  Warm Obsidian
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Warm dark charcoal
                </span>
              </span>
            </span>
          </SurfaceTile>

          {/* OLED Black (True Black Dark) */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={theme === 'oled' ? 'accent' : 'neutral'}
            interactive={theme !== 'oled'}
            pressable
            aria-pressed={theme === 'oled'}
            onClick={() => {
              setTheme('oled');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              theme === 'oled' && 'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Moon
                className="h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  OLED Black
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Pure black for OLED screens
                </span>
              </span>
            </span>
          </SurfaceTile>

          {/* System Match OS */}
          <SurfaceTile
            as="button"
            tier="nested"
            padding="none"
            border="hairline"
            tone={theme === 'system' ? 'accent' : 'neutral'}
            interactive={theme !== 'system'}
            pressable
            aria-pressed={theme === 'system'}
            onClick={() => {
              setTheme('system');
            }}
            className={cn(
              'coarse-hit-target flex min-h-[60px] w-full cursor-pointer items-center justify-start p-3.5 text-start whitespace-normal',
              uxMotion('micro'),
              uxFocusRing(),
              theme === 'system' && 'border-[var(--accent)] font-semibold',
            )}
          >
            <span className="flex items-center gap-3 text-start">
              <Monitor
                className="h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                <span className="block text-xs font-semibold text-primary">
                  System Match OS
                </span>
                <span className="block text-xs font-normal text-secondary">
                  Matches device mode
                </span>
              </span>
            </span>
          </SurfaceTile>
        </div>

        <p className="mt-2.5 text-xs text-[var(--text-muted)]">
          {theme === 'system'
            ? `Following device mode · Showing ${
                (
                  {
                    daylight: 'Daylight Mist',
                    light: 'Daylight Mist',
                    sand: 'Soft Sand',
                    twilight: 'Twilight Slate',
                    dark: 'Twilight Slate',
                    midnight: 'Midnight Navy',
                    emerald: 'Emerald Slate',
                    obsidian: 'Warm Obsidian',
                    oled: 'OLED Black',
                  } as Record<string, string>
                )[String(resolvedTheme)] ?? resolvedTheme
              }`
            : `Showing ${
                (
                  {
                    daylight: 'Daylight Mist',
                    light: 'Daylight Mist',
                    sand: 'Soft Sand',
                    twilight: 'Twilight Slate',
                    dark: 'Twilight Slate',
                    midnight: 'Midnight Navy',
                    emerald: 'Emerald Slate',
                    obsidian: 'Warm Obsidian',
                    oled: 'OLED Black',
                  } as Record<string, string>
                )[String(resolvedTheme)] ?? resolvedTheme
              }`}
        </p>

        <div className="mt-4 space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
          <AppPillSwitch
            checked={Boolean(settings.alwaysBlackSystemBars)}
            onChange={(checked) => {
              updateSettings({ alwaysBlackSystemBars: checked });
            }}
            label="Always Black System Bars"
            description="Keep mobile top status bar and bottom gesture bar black even on light themes"
          />

          <SurfaceTile
            tier="nested"
            padding="none"
            className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <div className="text-sm font-medium text-primary">
                Spacing Density
              </div>
              <div className="text-xs text-muted">
                Adjust how compact cards and tables appear
              </div>
            </div>
            <div className="w-full sm:w-auto sm:min-w-[260px]">
              <AppPillSegmentedControl
                size="sm"
                fullWidth
                ariaLabel="Layout density"
                value={density}
                onChange={setDensity}
                options={[
                  { value: 'compact', label: 'Compact' },
                  { value: 'comfortable', label: 'Comfortable' },
                  { value: 'spacious', label: 'Spacious' },
                ]}
              />
            </div>
          </SurfaceTile>

          <AppPillSwitch
            checked={contrastLevel === 'high'}
            onChange={(checked) =>
              setContrastLevel(checked ? 'high' : 'standard')
            }
            label="High Contrast"
            description="Sharpens borders and increases text contrast across all views"
          />

          <AppPillSwitch
            checked={colorblindPalette === 'blue_orange'}
            onChange={(checked) =>
              setColorblindPalette(checked ? 'blue_orange' : 'default')
            }
            label="Colorblind-Safe (Blue/Orange)"
            description="Uses blue and orange accents instead of green and red in charts"
          />

          <AppPillSwitch
            checked={reducedMotionOverride}
            onChange={(checked) => {
              updateSettings({ reducedMotionOverride: checked });
            }}
            label="Reduce motion animations"
            description="Turns off transitions and motion effects across the app"
          />
        </div>
      </GlassVessel>

      {/* 2. Dual Currency & Chart Preferences */}
      <GlassVessel
        padding="md"
        header={
          <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
            Currency &amp; Chart Preferences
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
              mode="segmented"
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
            <p className="mt-1.5 text-xs text-muted">
              Both CAD and USD prices always appear side-by-side using live
              exchange rates.
            </p>
          </div>

          <div>
            <label
              htmlFor="default-chart-range"
              className="mb-1.5 block text-xs font-medium text-primary"
            >
              Default Chart Timeframe
            </label>
            <select
              id="default-chart-range"
              value={defaultChartRange}
              onChange={(e) => {
                updateSettings({
                  defaultChartRange: e.target.value as ChartRange,
                });
              }}
              className="meridian-select h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 font-mono text-base md:text-xs"
            >
              {CHART_RANGES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-3">
          <AppPillSwitch
            checked={showMovingAverages}
            onChange={(checked) => {
              updateSettings({ showMovingAverages: checked });
            }}
            label="50 & 200-Day Averages"
          />

          <AppPillSwitch
            checked={showDrawdowns}
            onChange={(checked) => {
              updateSettings({ showDrawdowns: checked });
            }}
            label="Highlight Big Price Drops"
          />

          <AppPillSwitch
            checked={showCatalystMarkers}
            onChange={(checked) => {
              updateSettings({ showCatalystMarkers: checked });
            }}
            label="Show Event Markers"
          />
        </div>
      </GlassVessel>

      {/* 3. Discord Alerts & Alert Sensitivity */}
      <GlassVessel
        padding="md"
        header={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-accent" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Discord Alerts &amp; Alert Sensitivity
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
              <div className="text-xs text-secondary">
                Controls which AI-analyzed severity levels &amp; categories ping
                your phone
              </div>
            </div>

            <GlassSegmentedPill
              size="sm"
              ariaLabel="Discord Alert Profile"
              options={
                [
                  { value: 'critical_only', label: 'Urgent Only' },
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
              <AppPillSwitch
                key={key}
                checked={settings.discordCategories[key]}
                onChange={() => handleToggleDiscordCategory(key)}
                label={label}
                description={desc}
              />
            ))}
          </div>

          {/* Quiet Hours & Anomaly Thresholds */}
          <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
            <div className="space-y-2.5">
              <AppPillSwitch
                checked={settings.quietHoursEnabled}
                onChange={(checked) => {
                  updateSettings({ quietHoursEnabled: checked });
                }}
                label={`Enable Quiet Hours (${settings.quietHoursStartEt} – ${settings.quietHoursEndEt} ET)`}
              />

              <AppPillSwitch
                checked={settings.quietHoursAllowCritical}
                onChange={(checked) => {
                  updateSettings({
                    quietHoursAllowCritical: checked,
                  });
                }}
                label="Always allow CRITICAL alerts during Quiet Hours"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="anomaly-pct-input"
                  className="mb-1 block text-xs font-medium text-secondary"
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
                  className="tabular-nums h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 font-mono text-base md:text-xs text-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="anomaly-vol-input"
                  className="mb-1 block text-xs font-medium text-secondary"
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
                  className="tabular-nums h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 font-mono text-base md:text-xs text-primary"
                />
              </div>
            </div>
          </div>

          {/* Blocked Noise Sources Editor */}
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-primary">
              <ShieldAlert className="h-4 w-4 text-warn-text" />
              <span>Blocked Noise Sources ({blocklist.length})</span>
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
                className="meridian-select h-10 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3 text-base md:text-xs"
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
                className="h-10 min-w-[200px] flex-1 rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base md:text-xs text-primary"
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

            {blocklist.length === 0 ? (
              <EmptyState
                icon={<ShieldAlert className="h-5 w-5" />}
                title="No blocked sources yet"
                description="Add a domain, title pattern, or outlet above to filter out noisy headlines."
                className="py-6"
              />
            ) : (
              <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                {blocklist.map((entry) => (
                  <div
                    key={entry.id}
                    className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 py-1 text-xs"
                  >
                    <GlassBadge size="xs" tone="neutral">
                      {entry.kind}
                    </GlassBadge>
                    <span className="font-mono text-primary">
                      {entry.pattern}
                    </span>
                    {entry.hitCount > 0 && (
                      <span className="font-mono text-xs text-muted">
                        ({entry.hitCount} blocked)
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove blocklist rule ${entry.pattern}`}
                      onClick={() => void handleDeleteBlocklistEntry(entry.id)}
                      className="coarse-hit-target inline-flex items-center justify-center rounded-full p-1 text-muted hover:text-loss-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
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
                Installed
              </GlassBadge>
            )}
          </div>
        }
      >
        <p className="text-xs text-secondary">
          Add Meridian to your phone Home Screen for quick app-like access even
          when offline.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canInstall ? (
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="coarse-hit-target inline-flex min-h-[42px] items-center gap-2 rounded-full bg-accent px-4 text-xs font-semibold text-accent-fg hover:bg-accent-hover"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Install Meridian
            </button>
          ) : (
            <div className="grid w-full grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <SurfaceTile tier="nested" padding="none" className="p-3">
                <div className="font-semibold text-primary">
                  Chrome / Edge (Phone &amp; Desktop)
                </div>
                <p className="mt-1 text-xs text-secondary">
                  Open the browser menu and select{' '}
                  <strong className="text-primary">Add to Home screen</strong>{' '}
                  or <strong className="text-primary">Install app</strong>.
                </p>
              </SurfaceTile>
              <SurfaceTile tier="nested" padding="none" className="p-3">
                <div className="font-semibold text-primary">
                  Safari (iPhone / iPad)
                </div>
                <p className="mt-1 text-xs text-secondary">
                  Tap <strong className="text-primary">Share</strong> and choose{' '}
                  <strong className="text-primary">Add to Home Screen</strong>.
                </p>
              </SurfaceTile>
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
                Custom Server Address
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
              className="h-10 w-full rounded-full border border-[var(--border-outline)] bg-[var(--surface-input)] px-3.5 font-mono text-base md:text-xs text-primary placeholder:text-muted focus:border-accent focus:outline-none"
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

          <div className="mt-3 space-y-1 font-mono text-xs text-muted">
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
            Meridian saves recent real market prices on your device so pages
            stay readable if your connection drops — it never invents fake
            prices.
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
