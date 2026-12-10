import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  LineChart,
  LogOut,
  Palette,
  Settings as SettingsIcon,
  Shield,
  SlidersHorizontal,
  Trash2,
  User,
} from 'lucide-react';
import {
  APP_BUILD_SHA,
  APP_VERSION,
  type DiscordAlertProfile,
  type NoiseBlocklistEntry,
  type ServerHealthMetrics,
} from '@meridian/shared';
import {
  GlassBadge,
  GlassButton,
  GlassSegmentedPill,
  GlassVessel,
} from '../../components/glass';
import {
  SurfaceTile,
  cn,
  uxDensityStack,
  uxFocusRing,
  uxMotion,
} from '../../design-system';
import { useAuth } from '../../hooks/useAuth';
import {
  onRealtimeQuota,
  onRealtimeStateSync,
} from '../../hooks/useLiveQuotes';
import { useTheme, type ResolvedTheme } from '../../hooks/useTheme';
import { apiGet, getNoiseBlocklist } from '../../lib/api';
import { SettingsAlertsSection } from './SettingsAlertsSection';
import { SettingsAppearanceSection } from './SettingsAppearanceSection';
import { SettingsMarketSection } from './SettingsMarketSection';
import { SettingsSystemSection } from './SettingsSystemSection';

const AdminPage = lazy(() =>
  import('./AdminPage').then((m) => ({ default: m.AdminPage })),
);

type SettingsTopTab = 'settings' | 'admin';
export type SettingsMenuSection =
  | 'account'
  | 'appearance'
  | 'market'
  | 'alerts'
  | 'system';

const VALID_MENU_SECTIONS: readonly SettingsMenuSection[] = [
  'account',
  'appearance',
  'market',
  'alerts',
  'system',
];

const THEME_LABELS: Record<ResolvedTheme, string> = {
  daylight: 'Daylight Mist',
  sand: 'Soft Sand',
  twilight: 'Twilight Slate',
  midnight: 'Midnight Navy',
  emerald: 'Emerald Slate',
  obsidian: 'Warm Obsidian',
  oled: 'OLED Black',
  custom: 'Custom Studio',
};

const PROFILE_LABELS: Record<DiscordAlertProfile, string> = {
  critical_only: 'Urgent Only',
  high_signal: 'High-Signal',
  broad_pulse: 'Broad Pulse',
  custom: 'Custom',
};

function parseMenuSection(raw: string | null): SettingsMenuSection | null {
  if (!raw) return null;
  return (VALID_MENU_SECTIONS as readonly string[]).includes(raw)
    ? (raw as SettingsMenuSection)
    : null;
}

function useIsDesktopSettings(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  );

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  return isDesktop;
}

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
  const isDesktop = useIsDesktopSettings();

  const activeTopTab: SettingsTopTab =
    isAdmin && searchParams.get('tab') === 'admin' ? 'admin' : 'settings';
  const urlSection = parseMenuSection(searchParams.get('section'));
  const desktopActiveSection: SettingsMenuSection = urlSection ?? 'account';

  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);

  const {
    settings,
    theme,
    resolvedTheme,
    primaryCurrency,
    defaultChartRange,
    syncFromServer,
  } = useTheme();

  const [serverHealth, setServerHealth] =
    useState<ServerHealthMetrics | null>(null);
  const [blocklist, setBlocklist] = useState<NoiseBlocklistEntry[]>([]);

  const handleTopTabChange = (next: SettingsTopTab) => {
    const nextParams = new URLSearchParams(searchParams);
    if (next === 'admin') {
      nextParams.set('tab', 'admin');
    } else {
      nextParams.delete('tab');
    }
    setSearchParams(nextParams, { replace: true });
  };

  const handleSelectMenuSection = (next: SettingsMenuSection | null) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('tab');
    if (next === null) {
      nextParams.delete('section');
    } else {
      nextParams.set('section', next);
    }
    setSearchParams(nextParams, { replace: true });
  };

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

  const versionText = `v${serverHealth?.appVersion ?? APP_VERSION}${
    (serverHealth?.buildSha ?? APP_BUILD_SHA) !== 'local'
      ? ` · ${(serverHealth?.buildSha ?? APP_BUILD_SHA).slice(0, 7)}`
      : ''
  }`;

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
      {versionText}
    </GlassBadge>
  );

  const themeSummaryLabel =
    theme === 'system'
      ? `System · ${THEME_LABELS[resolvedTheme]}`
      : THEME_LABELS[resolvedTheme];

  const profileSummaryLabel =
    PROFILE_LABELS[settings.discordAlertProfile] ??
    settings.discordAlertProfile;

  const menuItems = useMemo(
    () =>
      [
        {
          id: 'account' as const,
          label: 'Account',
          subtitle: user ? `@${user.username}` : 'Not signed in',
          icon: <User className="h-4 w-4 text-accent" aria-hidden="true" />,
          showColorDots: false,
        },
        {
          id: 'appearance' as const,
          label: 'Appearance & Theme',
          subtitle: themeSummaryLabel,
          icon: <Palette className="h-4 w-4 text-accent" aria-hidden="true" />,
          showColorDots: true,
        },
        {
          id: 'market' as const,
          label: 'Market & Charts',
          subtitle: `${primaryCurrency} · ${defaultChartRange}`,
          icon: (
            <LineChart className="h-4 w-4 text-accent" aria-hidden="true" />
          ),
          showColorDots: false,
        },
        {
          id: 'alerts' as const,
          label: 'Alerts & Filters',
          subtitle: `${profileSummaryLabel} · ${blocklist.length} blocked`,
          icon: <Bell className="h-4 w-4 text-accent" aria-hidden="true" />,
          showColorDots: false,
        },
        {
          id: 'system' as const,
          label: 'App & Connection',
          subtitle: versionText,
          icon: (
            <SlidersHorizontal
              className="h-4 w-4 text-accent"
              aria-hidden="true"
            />
          ),
          showColorDots: false,
        },
      ] as const,
    [
      user,
      themeSummaryLabel,
      primaryCurrency,
      defaultChartRange,
      profileSummaryLabel,
      blocklist.length,
      versionText,
    ],
  );

  const renderAccountCard = (showVersionBadge: boolean) => (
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
          {showVersionBadge && versionBadge}
        </div>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-primary">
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
              leftIcon={<LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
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
                    leftIcon={
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    }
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
                  leftIcon={
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  }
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
          This permanently deletes @{user.username} and all saved watchlist,
          portfolio, alert, and display data.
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
  );

  const renderSectionPanel = (
    section: SettingsMenuSection,
    showAccountVersionBadge: boolean,
  ) => {
    switch (section) {
      case 'account':
        return renderAccountCard(showAccountVersionBadge);
      case 'appearance':
        return <SettingsAppearanceSection />;
      case 'market':
        return <SettingsMarketSection />;
      case 'alerts':
        return (
          <SettingsAlertsSection
            blocklist={blocklist}
            setBlocklist={setBlocklist}
          />
        );
      case 'system':
        return <SettingsSystemSection />;
    }
  };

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
          <GlassSegmentedPill<SettingsTopTab>
            ariaLabel="Settings menu"
            value={activeTopTab}
            onChange={handleTopTabChange}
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

      {activeTopTab === 'admin' && isAdmin ? (
        <Suspense
          fallback={
            <div className="flex min-h-[30vh] items-center justify-center px-4 text-sm text-[var(--text-secondary)]">
              Loading Admin Portal…
            </div>
          }
        >
          <AdminPage embedded />
        </Suspense>
      ) : isDesktop ? (
        /* Desktop Master-Detail Labeled Settings Menu */
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[270px_minmax(0,1fr)]">
          <GlassVessel
            padding="sm"
            className="lg:sticky lg:top-20"
            header={
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  Settings Menu
                </span>
                {!isAdmin && versionBadge}
              </div>
            }
          >
            <nav aria-label="Settings sections" className="space-y-1.5">
              {menuItems.map((item) => {
                const active = desktopActiveSection === item.id;
                return (
                  <SurfaceTile
                    key={item.id}
                    as="button"
                    type="button"
                    tier="nested"
                    padding="none"
                    border="hairline"
                    tone={active ? 'accent' : 'neutral'}
                    interactive={!active}
                    pressable
                    aria-current={active ? 'page' : undefined}
                    data-testid={`settings-menu-${item.id}`}
                    onClick={() => handleSelectMenuSection(item.id)}
                    className={cn(
                      'coarse-hit-target flex min-h-[54px] w-full cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-start',
                      uxMotion('micro'),
                      uxFocusRing(),
                      active && 'border-[var(--accent)]',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0">{item.icon}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-primary">
                          {item.label}
                        </span>
                        <span className="flex items-center gap-1.5 truncate text-xs text-muted">
                          <span className="truncate">{item.subtitle}</span>
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {item.showColorDots && (
                        <span
                          aria-hidden="true"
                          className="inline-flex items-center -space-x-1"
                        >
                          <span className="h-3 w-3 rounded-full border border-[var(--border-strong)] bg-[var(--surface-canvas)]" />
                          <span className="h-3 w-3 rounded-full border border-[var(--border-strong)] bg-[var(--surface-default)]" />
                          <span className="h-3 w-3 rounded-full border border-[var(--border-strong)] bg-[var(--accent)]" />
                        </span>
                      )}
                      <ChevronRight
                        className="h-3.5 w-3.5 text-muted"
                        aria-hidden="true"
                      />
                    </span>
                  </SurfaceTile>
                );
              })}
            </nav>
          </GlassVessel>

          <div className="min-w-0">
            {renderSectionPanel(desktopActiveSection, false)}
          </div>
        </div>
      ) : urlSection === null ? (
        /* Mobile Labeled Menu Root: Compact Account Card + Section Menu Rows */
        <div className="space-y-4">
          {renderAccountCard(!isAdmin)}

          <GlassVessel
            padding="sm"
            header={
              <span className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Preferences &amp; System
              </span>
            }
          >
            <nav aria-label="Settings sections" className="space-y-2">
              {menuItems
                .filter((item) => item.id !== 'account')
                .map((item) => (
                  <SurfaceTile
                    key={item.id}
                    as="button"
                    type="button"
                    tier="nested"
                    padding="none"
                    border="hairline"
                    interactive
                    pressable
                    data-testid={`settings-menu-${item.id}`}
                    onClick={() => handleSelectMenuSection(item.id)}
                    className={cn(
                      'coarse-hit-target flex min-h-[58px] w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-3 text-start',
                      uxMotion('micro'),
                      uxFocusRing(),
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="shrink-0">{item.icon}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-primary">
                          {item.label}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {item.subtitle}
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {item.showColorDots && (
                        <span
                          aria-hidden="true"
                          className="inline-flex items-center -space-x-1"
                        >
                          <span className="h-3.5 w-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-canvas)]" />
                          <span className="h-3.5 w-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-default)]" />
                          <span className="h-3.5 w-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--accent)]" />
                        </span>
                      )}
                      <ChevronRight
                        className="h-4 w-4 text-muted"
                        aria-hidden="true"
                      />
                    </span>
                  </SurfaceTile>
                ))}
            </nav>
          </GlassVessel>
        </div>
      ) : (
        /* Mobile Focused Section View with Back Pill */
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <GlassButton
              size="sm"
              variant="subtle"
              data-testid="settings-back-btn"
              leftIcon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => handleSelectMenuSection(null)}
            >
              All Settings
            </GlassButton>
            <span className="text-xs font-semibold text-secondary">
              {menuItems.find((m) => m.id === urlSection)?.label}
            </span>
          </div>

          {renderSectionPanel(urlSection, !isAdmin)}
        </div>
      )}
    </div>
  );
};
