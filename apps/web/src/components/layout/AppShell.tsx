import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bookmark,
  Briefcase,
  Landmark,
  LogOut,
  MessageSquare,
  Moon,
  Radio,
  Search,
  Settings,
  Shield,
  Sun,
} from 'lucide-react';
import {
  GlassButton,
  GlassOrb,
  GlassPillDock,
  type GlassDockItem,
} from '../glass';
import { useAlerts } from '../../hooks/useAlerts';
import { useAuth } from '../../hooks/useAuth';
import { useLiveQuotes } from '../../hooks/useLiveQuotes';
import { useTheme } from '../../hooks/useTheme';
import { useScreenContext } from '../../lib/contextBus';
import {
  formatCountdown,
  formatLocalTimeShort,
} from '../../lib/format';
import { CommandPalette } from './CommandPalette';
import { OfflineBanner } from './OfflineBanner';

export interface AppShellProps {
  children: React.ReactNode;
}

function resolveActiveDockId(pathname: string): string {
  if (pathname.startsWith('/news')) return 'news';
  if (pathname.startsWith('/portfolio')) return 'portfolio';
  if (pathname.startsWith('/smart-money') || pathname.startsWith('/funds')) {
    return 'smart-money';
  }
  if (pathname.startsWith('/watchlist')) return 'watchlist';
  if (pathname.startsWith('/settings')) return 'settings';
  if (pathname.startsWith('/admin')) return 'admin';
  return 'overview';
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isAdmin, logout } = useAuth();
  const {
    resolvedTheme,
    setTheme,
    primaryCurrency,
    setPrimaryCurrency,
  } = useTheme();
  const {
    quotesBySymbol,
    fx,
    marketStatus,
    quotaStatus,
    serverHealthSummary,
    isConnected,
    isStale,
    pendingNewsCount,
    refreshNow,
  } = useLiveQuotes();
  const { unreadCount } = useAlerts();
  const { chatOpen, setChatOpen, updateScreenContext } = useScreenContext();
  const [paletteOpen, setPaletteOpen] = useState(false);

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

  // Keep screenContext primaryCurrency, route & quota synced
  useEffect(() => {
    updateScreenContext({
      route: location.pathname,
      primaryCurrency,
      ...(quotaStatus
        ? {
            quotaRemaining: {
              chatRemaining: Math.max(
                0,
                quotaStatus.chatCapDaily - quotaStatus.chatUsedToday,
              ),
              chatCapDaily: quotaStatus.chatCapDaily,
              triageRemaining: Math.max(
                0,
                quotaStatus.triageCapDaily - quotaStatus.triageUsedToday,
              ),
              triageCapDaily: quotaStatus.triageCapDaily,
              chatPaused: quotaStatus.chatPausedForTriageProtection,
            },
          }
        : {}),
    });
  }, [location.pathname, primaryCurrency, quotaStatus, updateScreenContext]);

  const dockItems = useMemo<GlassDockItem[]>(
    () => [
      {
        id: 'overview',
        label: 'Overview',
        shortLabel: 'Overview',
        href: '/',
        icon: <Activity className="h-4 w-4" aria-hidden="true" />,
      },
      {
        id: 'news',
        label: 'Radar',
        shortLabel: 'Radar',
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
        shortLabel: 'Filings',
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
      ...(isAdmin
        ? [
            {
              id: 'admin',
              label: 'Admin',
              shortLabel: 'Admin',
              href: '/admin',
              icon: <Shield className="h-4 w-4" aria-hidden="true" />,
            },
          ]
        : []),
    ],
    [pendingNewsCount, unreadCount, isAdmin],
  );

  const activeDockId = resolveActiveDockId(location.pathname);

  // Market session radial progress estimate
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
    marketStatus.session === 'open'
      ? 'gain'
      : marketStatus.session === 'pre' || marketStatus.session === 'after'
        ? 'warn'
        : 'neutral';

  const quotaRemainingPct = quotaStatus
    ? Math.round(
        Math.min(
          quotaStatus.triageRemainingPct,
          quotaStatus.chatRemainingPct,
        ),
      )
    : null;
  const quotaTone =
    quotaRemainingPct === null
      ? 'neutral'
      : quotaRemainingPct < 20
        ? 'warn'
        : quotaRemainingPct < 50
          ? 'accent'
          : 'gain';

  const serverHealthy =
    (serverHealthSummary?.ok ?? true) && (isConnected || !isStale);
  const fxTimeLocal = formatLocalTimeShort(fx.updatedAt);
  const nextTransitionLocal = formatLocalTimeShort(
    marketStatus.nextTransitionIso,
  );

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
        className="lg-surface lg-surface-subtle inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
      >
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        <span className="hidden truncate 2xl:inline">Search…</span>
        <kbd className="hidden rounded-full bg-[var(--glass-fill)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] xl:inline">
          ⌘K
        </kbd>
      </button>
    </div>
  );

  const telemetrySlot = (
    <div className="flex shrink-0 items-center gap-1 xl:gap-1.5">
      {/* Market Clock Orb + Countdown Pill */}
      <div
        data-testid="market-status-badge"
        title={`${marketStatus.label} · ${marketStatus.nextTransitionLabel} in ${formatCountdown(
          marketStatus.countdownSec,
        )} (${nextTransitionLocal})`}
        className="lg-surface lg-surface-subtle hidden items-center gap-1.5 whitespace-nowrap rounded-full py-0.5 pl-1 pr-2.5 text-xs 2xl:inline-flex"
      >
        <GlassOrb
          size="xs"
          sizePx={22}
          progress={sessionProgress}
          tone={sessionTone}
          pulseBead={marketStatus.session === 'open' ? 'gain' : undefined}
          ariaLabel={`Market session: ${marketStatus.label}`}
        />
        <span className="font-medium text-[var(--text-primary)]">
          {marketStatus.label}
        </span>
        <span className="tabular-nums font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
          {formatCountdown(marketStatus.countdownSec)}
        </span>
      </div>

      {/* USD/CAD FX Pill + One-Tap Currency Toggle */}
      <button
        type="button"
        data-testid="fx-rate-badge"
        onClick={() =>
          setPrimaryCurrency(primaryCurrency === 'CAD' ? 'USD' : 'CAD')
        }
        title={`1 USD = ${fx.rate.toFixed(4)} CAD (${fx.source} · ${fxTimeLocal}) — Click to switch primary currency`}
        aria-label={`Primary currency ${primaryCurrency}. 1 USD equals ${fx.rate.toFixed(
          4,
        )} CAD. Click to switch.`}
        className="lg-surface lg-surface-subtle hidden h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 font-mono text-[11px] tabular-nums text-[var(--text-primary)] hover:border-[var(--border-strong)] lg:inline-flex"
      >
        <span className="hidden font-bold text-[var(--accent)] xl:inline">
          {primaryCurrency}
        </span>
        <span className="hidden text-[var(--text-muted)] xl:inline">·</span>
        <span className="font-semibold">{fx.rate.toFixed(4)} CAD</span>
      </button>

      {/* Gemini Free-Tier Quota Circular Orb */}
      <GlassOrb
        size="xs"
        sizePx={34}
        progress={quotaRemainingPct ?? 0}
        tone={quotaTone}
        label={quotaRemainingPct !== null ? `${quotaRemainingPct}%` : '—'}
        onClick={() => navigate('/settings')}
        ariaLabel={
          quotaRemainingPct !== null
            ? `Gemini Free-Tier Quota: ${quotaRemainingPct}% remaining`
            : 'Gemini Free-Tier Quota: unavailable'
        }
        title={
          quotaRemainingPct !== null
            ? `Gemini Free-Tier Quota: ${quotaRemainingPct}% remaining until midnight PT`
            : 'Gemini Free-Tier Quota status unavailable'
        }
        data-testid="gemini-quota-orb"
      />

      {/* Broken-Laptop Server Health & Discord Pulse Orb */}
      <GlassOrb
        size="xs"
        sizePx={28}
        tone={serverHealthy ? 'gain' : 'warn'}
        pulseBead={serverHealthy ? 'gain' : 'warn'}
        onClick={() => navigate('/settings')}
        ariaLabel="Ubuntu Server & Discord Sentinel Health"
        title={
          serverHealthy
            ? 'Server & realtime stream healthy'
            : 'Feed or connection degraded — view diagnostics'
        }
        className="hidden lg:inline-flex"
        data-testid="server-pulse-orb"
      >
        <span className="font-mono text-[9px] font-semibold text-[var(--text-secondary)]">
          SRV
        </span>
      </GlassOrb>

      {/* Daylight Mist / Twilight Slate Theme Toggle Orb */}
      <GlassOrb
        size="xs"
        sizePx={28}
        tone="neutral"
        onClick={() =>
          setTheme(resolvedTheme === 'twilight' ? 'daylight' : 'twilight')
        }
        ariaLabel={
          resolvedTheme === 'twilight'
            ? 'Switch to Daylight Mist theme'
            : 'Switch to Twilight Slate theme'
        }
        title={
          resolvedTheme === 'twilight'
            ? 'Daylight Mist (Light)'
            : 'Twilight Slate (Soft Dark)'
        }
      >
        {resolvedTheme === 'twilight' ? (
          <Sun className="h-3.5 w-3.5 text-[var(--warn)]" />
        ) : (
          <Moon className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
        )}
      </GlassOrb>

      {/* Gemini AI Research Sheet Toggle */}
      <GlassButton
        size="xs"
        variant={chatOpen ? 'primary' : 'glass'}
        active={chatOpen}
        onClick={() => setChatOpen(!chatOpen)}
        aria-pressed={chatOpen}
        aria-label="Toggle AI Research Assistant"
        className="whitespace-nowrap"
        leftIcon={<MessageSquare className="h-3.5 w-3.5" />}
      >
        <span className="hidden xl:inline 2xl:hidden">AI</span>
        <span className="hidden 2xl:inline">Research AI</span>
      </GlassButton>

      {user && (
        <>
          <span
            data-testid="header-username-pill"
            title={`Signed in as @${user.username}`}
            className="lg-surface lg-surface-subtle hidden h-7 max-w-[140px] shrink-0 items-center truncate rounded-full px-2.5 text-xs font-medium text-[var(--text-secondary)] xl:inline-flex"
          >
            @{user.username}
          </span>
          <GlassOrb
            size="xs"
            sizePx={28}
            tone="neutral"
            onClick={() => void logout()}
            ariaLabel="Log out"
            title={`Log out (@${user.username})`}
            data-testid="header-logout-btn"
          >
            <LogOut className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          </GlassOrb>
        </>
      )}
    </div>
  );

  return (
    <div className="relative min-h-screen text-[var(--text-primary)]">
      {/* Mobile Top Telemetry Header */}
      <div
        className="sticky top-0 z-30 flex items-center justify-between gap-2 bg-[var(--bg-canvas)] px-3 pt-2.5 pb-1.5 md:hidden"
        style={{ paddingTop: 'calc(var(--safe-top) + 0.5rem)' }}
      >
        <button
          type="button"
          onClick={() => navigate('/')}
          className="lg-surface inline-flex items-center gap-2 rounded-full px-3 py-1.5"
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
          <button
            type="button"
            onClick={() =>
              setPrimaryCurrency(primaryCurrency === 'CAD' ? 'USD' : 'CAD')
            }
            className="lg-surface rounded-full px-2.5 py-1.5 font-mono text-[11px] font-semibold tabular-nums"
          >
            {primaryCurrency} · {fx.rate.toFixed(3)}
          </button>

          <GlassOrb
            size="xs"
            sizePx={34}
            onClick={() => setPaletteOpen(true)}
            ariaLabel="Search tickers, executives, or funds"
          >
            <Search className="h-3.5 w-3.5" />
          </GlassOrb>

          <GlassOrb
            size="xs"
            sizePx={34}
            onClick={() =>
              setTheme(resolvedTheme === 'twilight' ? 'daylight' : 'twilight')
            }
            ariaLabel="Toggle theme"
          >
            {resolvedTheme === 'twilight' ? (
              <Sun className="h-3.5 w-3.5 text-[var(--warn)]" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </GlassOrb>

          <GlassOrb
            size="xs"
            sizePx={34}
            tone={chatOpen ? 'accent' : 'neutral'}
            active={chatOpen}
            onClick={() => setChatOpen(!chatOpen)}
            ariaLabel="Toggle AI Research Assistant"
          >
            <MessageSquare className="h-3.5 w-3.5" />
          </GlassOrb>

          {user && (
            <GlassOrb
              size="xs"
              sizePx={34}
              tone="neutral"
              onClick={() => void logout()}
              ariaLabel="Log out"
              title={`Log out (@${user.username})`}
              data-testid="mobile-header-logout-btn"
            >
              <LogOut className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            </GlassOrb>
          )}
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
      <main className="mx-auto w-full max-w-6xl px-3 py-4 pb-28 sm:px-5 md:py-6 md:pb-14">
        {children}
      </main>

      <span className="sr-only" aria-live="polite">
        {unreadCount > 0 ? `${unreadCount} unread market alerts` : ''}
      </span>

      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        quotesBySymbol={quotesBySymbol}
      />
    </div>
  );
};
