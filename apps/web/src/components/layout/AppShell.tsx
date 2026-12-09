import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bookmark,
  Briefcase,
  Landmark,
  Radio,
  Search,
  Settings,
} from 'lucide-react';
import {
  GlassOrb,
  GlassPillDock,
  type GlassDockItem,
} from '../glass';
import { useAlerts } from '../../hooks/useAlerts';
import { useAuth } from '../../hooks/useAuth';
import { useLiveQuotes } from '../../hooks/useLiveQuotes';
import { useMarketClock } from '../../hooks/useMarketClock';
import { usePwaUpdate, type PwaUpdateState } from '../../hooks/usePwaUpdate';
import { useTheme } from '../../hooks/useTheme';
import {
  formatCountdown,
  formatLocalTimeShort,
} from '../../lib/format';
import { CommandPalette } from './CommandPalette';
import { OfflineBanner } from './OfflineBanner';
import { UpdatePromptModal } from './UpdatePromptModal';
import {
  AppPillButton,
  AppSnackbarHost,
  RouteFocusManager,
  uxFocusRing,
} from '../../design-system';

export interface AppShellProps {
  children: React.ReactNode;
  pwaUpdate?: PwaUpdateState;
}

function resolveActiveDockId(pathname: string): string {
  if (pathname.startsWith('/news')) return 'news';
  if (pathname.startsWith('/portfolio')) return 'portfolio';
  if (pathname.startsWith('/smart-money') || pathname.startsWith('/funds')) {
    return 'smart-money';
  }
  if (pathname.startsWith('/watchlist')) return 'watchlist';
  if (pathname.startsWith('/settings') || pathname.startsWith('/admin')) {
    return 'settings';
  }
  return 'home';
}

const MarketStatusClockPill: React.FC = React.memo(() => {
  const { marketStatus } = useMarketClock();

  const sessionProgress =
    marketStatus.session === 'open'
      ? Math.max(
          10,
          Math.min(
            98,
            Math.round(((23400 - marketStatus.countdownSec) / 23400) * 100),
          ),
        )
      : marketStatus.session === 'pre' || marketStatus.session === 'after'
        ? 45
        : 100;

  const sessionTone =
    marketStatus.session === 'pre' || marketStatus.session === 'after'
      ? 'warn'
      : 'neutral';

  const nextTransitionLocal = formatLocalTimeShort(
    marketStatus.nextTransitionIso,
  );

  return (
    <div
      data-testid="market-status-badge"
      title={`${marketStatus.label} · ${marketStatus.nextTransitionLabel} in ${formatCountdown(
        marketStatus.countdownSec,
      )} (${nextTransitionLocal})`}
      className="hidden items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] py-0.5 ps-1 pe-2.5 text-xs 2xl:inline-flex"
    >
      <GlassOrb
        size="xs"
        sizePx={22}
        progress={sessionProgress}
        tone={sessionTone}
        ariaLabel={`Market session: ${marketStatus.label}`}
      />
      <span className="font-medium text-[var(--text-primary)]">
        {marketStatus.label}
      </span>
      <span className="tabular-nums font-mono text-xs font-semibold text-[var(--text-secondary)]">
        {formatCountdown(marketStatus.countdownSec)}
      </span>
    </div>
  );
});

MarketStatusClockPill.displayName = 'MarketStatusClockPill';

interface AppShellInnerProps {
  children: React.ReactNode;
  pwaUpdate: PwaUpdateState;
}

const AppShellInner: React.FC<AppShellInnerProps> = ({
  children,
  pwaUpdate,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { primaryCurrency, setPrimaryCurrency } = useTheme();
  const {
    quotesBySymbol,
    fx,
    quotaStatus,
    isStale,
    pendingNewsCount,
    refreshNow,
  } = useLiveQuotes();
  const { unreadCount } = useAlerts();
  const [paletteOpen, setPaletteOpen] = useState(false);

  const handleClosePalette = useCallback(() => {
    setPaletteOpen(false);
  }, []);

  // Global Ctrl/Cmd+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const dockItems = useMemo<GlassDockItem[]>(
    () => [
      {
        id: 'home',
        label: 'Home',
        shortLabel: 'Home',
        href: '/',
        icon: <Activity className="h-4 w-4" aria-hidden="true" />,
      },
      {
        id: 'news',
        label: 'News',
        shortLabel: 'News',
        href: '/news',
        icon: <Radio className="h-4 w-4" aria-hidden="true" />,
        badgeCount: pendingNewsCount,
        badgeTone: 'accent',
      },
      {
        id: 'portfolio',
        label: 'Portfolio',
        shortLabel: 'Portfolio',
        href: '/portfolio',
        icon: <Briefcase className="h-4 w-4" aria-hidden="true" />,
      },
      {
        id: 'smart-money',
        label: 'Smart Money',
        shortLabel: 'Funds',
        href: '/smart-money',
        icon: <Landmark className="h-4 w-4" aria-hidden="true" />,
      },
      {
        id: 'watchlist',
        label: 'Watchlist',
        shortLabel: 'Watch',
        href: '/watchlist',
        icon: <Bookmark className="h-4 w-4" aria-hidden="true" />,
        badgeCount: unreadCount,
        badgeTone: 'loss',
      },
      {
        id: 'settings',
        label: 'Settings',
        shortLabel: 'Settings',
        href: '/settings',
        icon: <Settings className="h-4 w-4" aria-hidden="true" />,
      },
    ],
    [pendingNewsCount, unreadCount],
  );

  const activeDockId = resolveActiveDockId(location.pathname);

  const quotaRemainingPct = quotaStatus
    ? Math.round(quotaStatus.triageRemainingPct)
    : null;
  const quotaTone =
    quotaRemainingPct === null
      ? 'neutral'
      : quotaRemainingPct < 20
        ? 'warn'
        : 'neutral';

  const hasFxRate =
    fx.rate !== null && Number.isFinite(fx.rate) && fx.rate > 0;
  const fxTimeLocal = formatLocalTimeShort(fx.updatedAt);
  const fxTitle = hasFxRate
    ? `1 USD = ${fx.rate!.toFixed(4)} CAD (${fx.source} · ${fxTimeLocal}) — Click to switch primary currency`
    : 'USD/CAD exchange rate unavailable — Click to switch primary currency';
  const fxAriaLabel = hasFxRate
    ? `Primary currency ${primaryCurrency}. 1 USD equals ${fx.rate!.toFixed(
        4,
      )} CAD. Click to switch.`
    : `Primary currency ${primaryCurrency}. USD to CAD exchange rate unavailable. Click to switch.`;
  const fxDesktopText = hasFxRate ? `${fx.rate!.toFixed(4)} CAD` : '—';
  const fxMobileText = hasFxRate ? fx.rate!.toFixed(3) : '—';

  const brandAndSearchSlot = (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        onClick={() => navigate('/')}
        aria-label="Meridian Home"
        className="flex shrink-0 items-center gap-1.5 rounded-full text-left transition-opacity hover:opacity-85"
      >
        <img
          src="/favicon.svg"
          alt=""
          className="h-7 w-7 shrink-0 rounded-full"
          aria-hidden="true"
        />
        <span className="hidden text-xs font-bold tracking-[0.06em] text-[var(--text-primary)] 2xl:inline">
          MERIDIAN
        </span>
      </button>

      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        aria-label="Open global search (Ctrl+K)"
        className="coarse-hit-target inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
      >
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        <span className="hidden truncate 2xl:inline">Search…</span>
        <kbd className="hidden rounded-full bg-[var(--surface-default)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-muted)] xl:inline">
          ⌘K
        </kbd>
      </button>
    </div>
  );

  const telemetrySlot = (
    <div className="flex shrink-0 items-center gap-1 xl:gap-1.5">
      {/* Market Clock Orb + Countdown Pill (isolated 1 Hz subscription) */}
      <MarketStatusClockPill />

      {/* USD/CAD FX Pill + One-Tap Currency Toggle */}
      <button
        type="button"
        data-testid="fx-rate-badge"
        onClick={() =>
          setPrimaryCurrency(primaryCurrency === 'CAD' ? 'USD' : 'CAD')
        }
        title={fxTitle}
        aria-label={fxAriaLabel}
        className="coarse-hit-target hidden h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 font-mono text-xs tabular-nums text-[var(--text-primary)] hover:border-[var(--border-strong)] lg:inline-flex"
      >
        <span className="hidden font-bold text-[var(--accent)] xl:inline">
          {primaryCurrency}
        </span>
        <span className="hidden text-[var(--text-muted)] xl:inline">·</span>
        <span className="font-semibold">{fxDesktopText}</span>
      </button>

      {/* Daily AI Quota Circular Orb */}
      <GlassOrb
        size="xs"
        sizePx={34}
        progress={quotaRemainingPct ?? 0}
        tone={quotaTone}
        label={quotaRemainingPct !== null ? `${quotaRemainingPct}%` : '—'}
        onClick={() => navigate('/settings')}
        ariaLabel={
          quotaRemainingPct !== null
            ? `Daily AI usage quota: ${quotaRemainingPct}% remaining`
            : 'Daily AI usage quota: unavailable'
        }
        title={
          quotaRemainingPct !== null
            ? `Daily AI quota: ${quotaRemainingPct}% left today`
            : 'Daily AI quota status unavailable'
        }
        data-testid="gemini-quota-orb"
      />

      {pwaUpdate.updateAvailable && !pwaUpdate.isMandatory && (
        <AppPillButton
          size="xs"
          variant="primary"
          onClick={pwaUpdate.openUpdateModal}
          data-testid="header-update-btn"
          aria-label="Update available"
        >
          Update
        </AppPillButton>
      )}

      {user && (
        <span
          data-testid="header-username-pill"
          title={`Signed in as @${user.username}`}
          className="lg-surface lg-surface-subtle hidden h-7 max-w-[140px] shrink-0 items-center truncate rounded-full px-2.5 text-xs font-medium text-[var(--text-secondary)] xl:inline-flex"
        >
          @{user.username}
        </span>
      )}
    </div>
  );

  if (pwaUpdate.isMandatory) {
    return (
      <div className="relative min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <UpdatePromptModal
          isOpen={pwaUpdate.isModalOpen}
          isMandatory={true}
          isUpdating={pwaUpdate.isUpdating}
          currentVersion={pwaUpdate.currentVersion}
          targetVersion={pwaUpdate.targetVersion}
          latestRelease={pwaUpdate.latestRelease}
          earlierReleases={pwaUpdate.earlierReleases}
          onApplyUpdate={pwaUpdate.applyUpdate}
          onSnooze={pwaUpdate.snoozeUpdate}
        />
        <AppSnackbarHost />
      </div>
    );
  }

  return (
    <div className="relative min-h-screen text-[var(--text-primary)]">
      <RouteFocusManager />

      {/* Mobile Top Telemetry Header */}
      <div
        className="sticky top-0 z-30 flex items-center justify-between gap-2 bg-[var(--bg-canvas)] px-3 pt-2.5 pb-1.5 md:hidden"
        style={{ paddingTop: 'calc(var(--safe-top) + 0.5rem)' }}
      >
        <button
          type="button"
          onClick={() => navigate('/')}
          className={`inline-flex items-center gap-2 rounded-full px-1 py-1 text-left transition-opacity hover:opacity-85 ${uxFocusRing()}`}
          aria-label="Meridian Home"
        >
          <img
            src="/favicon.svg"
            alt=""
            className="h-5 w-5 rounded-full"
            aria-hidden="true"
          />
          <span className="text-xs font-bold tracking-[0.06em]">MERIDIAN</span>
        </button>

        <div className="flex items-center gap-1.5">
          {pwaUpdate.updateAvailable && !pwaUpdate.isMandatory && (
            <AppPillButton
              size="xs"
              variant="primary"
              onClick={pwaUpdate.openUpdateModal}
              data-testid="mobile-header-update-btn"
              aria-label="Update available"
            >
              Update
            </AppPillButton>
          )}

          <button
            type="button"
            onClick={() =>
              setPrimaryCurrency(primaryCurrency === 'CAD' ? 'USD' : 'CAD')
            }
            className="coarse-hit-target rounded-full border border-[var(--hairline-border)] bg-[var(--surface-low)] px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums"
          >
            {primaryCurrency} · {fxMobileText}
          </button>

          <GlassOrb
            size="xs"
            sizePx={34}
            onClick={() => setPaletteOpen(true)}
            ariaLabel="Search tickers, executives, or funds"
          >
            <Search className="h-3.5 w-3.5" />
          </GlassOrb>
        </div>
      </div>

      {/* Floating Desktop Top Capsule Dock + Mobile Bottom Safe-Area Thumb Pill Bar */}
      <GlassPillDock
        items={dockItems}
        activeId={activeDockId}
        onSelect={(_id, item) => {
          if (item.href) navigate(item.href);
        }}
        leftSlot={brandAndSearchSlot}
        rightSlot={telemetrySlot}
        placement="responsive"
      />

      <div className="mx-auto max-w-6xl px-3 pt-2 sm:px-5">
        <OfflineBanner isStaleData={isStale} onRetry={refreshNow} />
      </div>

      {/* Main Content Container */}
      <main
        className="mx-auto w-full max-w-6xl px-3 pb-28 sm:px-5 md:pb-14"
        style={{ paddingTop: 'var(--density-section-gap, 20px)' }}
      >
        {children}
      </main>

      <span className="sr-only" aria-live="polite">
        {unreadCount > 0 ? `${unreadCount} unread market alerts` : ''}
      </span>

      <CommandPalette
        isOpen={paletteOpen}
        onClose={handleClosePalette}
        quotesBySymbol={quotesBySymbol}
      />

      <UpdatePromptModal
        isOpen={pwaUpdate.isModalOpen}
        isMandatory={pwaUpdate.isMandatory}
        isUpdating={pwaUpdate.isUpdating}
        currentVersion={pwaUpdate.currentVersion}
        targetVersion={pwaUpdate.targetVersion}
        latestRelease={pwaUpdate.latestRelease}
        earlierReleases={pwaUpdate.earlierReleases}
        onApplyUpdate={pwaUpdate.applyUpdate}
        onSnooze={pwaUpdate.snoozeUpdate}
      />

      <AppSnackbarHost />
    </div>
  );
};

const AppShellWithOwnPwaUpdate: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const pwaUpdate = usePwaUpdate();
  return <AppShellInner pwaUpdate={pwaUpdate}>{children}</AppShellInner>;
};

export const AppShell: React.FC<AppShellProps> = ({ children, pwaUpdate }) => {
  if (pwaUpdate) {
    return <AppShellInner pwaUpdate={pwaUpdate}>{children}</AppShellInner>;
  }
  return <AppShellWithOwnPwaUpdate>{children}</AppShellWithOwnPwaUpdate>;
};
