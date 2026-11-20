import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bookmark,
  Landmark,
  MessageSquare,
  Monitor,
  Moon,
  Newspaper,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import type { ThemeMode } from '@meridian/shared';
import { useAlerts } from '../../hooks/useAlerts';
import { useLiveQuotes } from '../../hooks/useLiveQuotes';
import { useTheme } from '../../hooks/useTheme';
import { useWatchlist } from '../../hooks/useWatchlist';
import { useScreenContext } from '../../lib/contextBus';
import {
  formatCountdown,
  formatCurrency,
  formatLocalTimeShort,
  formatSignedPercent,
} from '../../lib/format';
import { CommandPalette } from './CommandPalette';
import { OfflineBanner } from './OfflineBanner';

export interface AppShellProps {
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { to: '/', label: 'Markets', icon: Activity, end: true },
  { to: '/news', label: 'News', icon: Newspaper, end: false },
  { to: '/smart-money', label: 'Smart Money', icon: Landmark, end: false },
  { to: '/watchlist', label: 'Watchlist', icon: Bookmark, end: false },
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
] as const;

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    theme,
    setTheme,
    primaryCurrency,
    setPrimaryCurrency,
  } = useTheme();
  const {
    quotesBySymbol,
    fx,
    marketStatus,
    secondsSinceUpdate,
    isConnected,
    isStale,
    pendingNewsCount,
    refreshNow,
  } = useLiveQuotes();
  const { items: watchlistItems } = useWatchlist();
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

  // Keep screenContext primaryCurrency & route synced
  useEffect(() => {
    updateScreenContext({
      route: location.pathname,
      primaryCurrency,
    });
  }, [location.pathname, primaryCurrency, updateScreenContext]);

  const sessionDotClass =
    marketStatus.session === 'open'
      ? 'bg-gain'
      : marketStatus.session === 'pre' || marketStatus.session === 'after'
        ? 'bg-warn'
        : 'bg-muted';

  const nextTransitionLocal = formatLocalTimeShort(
    marketStatus.nextTransitionIso,
  );
  const fxTimeLocal = formatLocalTimeShort(fx.updatedAt);

  const themeOptions: Array<{
    mode: ThemeMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { mode: 'system', label: 'System', icon: Monitor },
    { mode: 'dark', label: 'Dark', icon: Moon },
    { mode: 'light', label: 'Light', icon: Sun },
  ];

  return (
    <div className="min-h-screen bg-canvas text-primary">
      {/* Top Bar (100% opaque, single-row on desktop) */}
      <header
        className="sticky top-0 z-40 border-b border-subtle bg-surface"
        style={{ paddingTop: 'var(--safe-top)' }}
      >
        <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-2 px-3 sm:px-5">
          {/* Brand + Search Trigger */}
          <div className="flex min-w-0 shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex min-h-[48px] shrink-0 items-center gap-2.5 whitespace-nowrap text-left lg:min-h-[40px]"
              aria-label="Meridian Home"
            >
              <img
                src="/favicon.svg"
                alt=""
                className="h-7 w-7 shrink-0 rounded"
                aria-hidden="true"
              />
              <span className="text-sm font-bold tracking-[0.09em] text-primary">
                MERIDIAN
              </span>
            </button>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open global search (Ctrl+K)"
              className="hidden h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded border border-strong bg-elevated px-2.5 text-xs text-secondary transition-colors hover:border-accent hover:text-primary md:inline-flex md:w-52 lg:w-60 xl:w-64"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
              <span className="truncate">Search tickers, funds, politicians…</span>
              <kbd className="ml-auto shrink-0 rounded-sm border border-subtle bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                ⌘K
              </kbd>
            </button>
          </div>

          {/* Live Telemetry + Controls (single non-wrapping line) */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Market Status + Countdown */}
            <div
              className="hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-subtle bg-elevated px-2.5 text-xs xl:flex"
              title={`US Equities (${marketStatus.timezone}) · Next transition at ${nextTransitionLocal} local time`}
              data-testid="market-status-badge"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${sessionDotClass}`}
                aria-hidden="true"
              />
              <span className="font-medium text-primary">
                {marketStatus.label}
              </span>
              <span className="text-muted">·</span>
              <span className="text-secondary">
                {marketStatus.nextTransitionLabel}
              </span>
              <span className="font-mono font-semibold tabular-nums text-primary">
                {formatCountdown(marketStatus.countdownSec)}
              </span>
              <span className="hidden text-muted 2xl:inline">
                ({nextTransitionLocal})
              </span>
            </div>

            {/* Live FX Badge */}
            <div
              className="hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-subtle bg-elevated px-2.5 font-mono text-xs tabular-nums md:flex"
              title={`USD/CAD spot rate (${fx.source})`}
              data-testid="fx-rate-badge"
            >
              <span className="text-secondary">1 USD =</span>
              <span className="font-semibold text-primary">
                {fx.rate.toFixed(4)} CAD
              </span>
              <span className="text-muted">·</span>
              <span className="text-muted">{fxTimeLocal}</span>
              {fx.isStale && (
                <span className="ml-1 rounded-sm bg-warn-soft px-1 text-[10px] font-medium text-warn-text">
                  DELAYED
                </span>
              )}
            </div>

            {/* Mobile search button */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Search"
              className="inline-flex h-12 w-12 min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded border border-strong bg-elevated text-secondary hover:text-primary md:hidden"
            >
              <Search className="h-4 w-4" />
            </button>

            {/* Primary Currency Toggle */}
            <div
              className="inline-flex shrink-0 whitespace-nowrap rounded border border-subtle bg-elevated p-0.5 text-xs"
              role="group"
              aria-label="Primary display currency"
            >
              {(['USD', 'CAD'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setPrimaryCurrency(code)}
                  aria-pressed={primaryCurrency === code}
                  className={`min-h-[44px] min-w-[42px] whitespace-nowrap rounded-sm px-2 font-mono text-[11px] font-semibold transition-colors lg:min-h-[30px] lg:min-w-0 lg:px-2 ${
                    primaryCurrency === code
                      ? 'bg-accent text-accent-fg'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>

            {/* 3-Way Theme Toggle (System / Dark / Light) */}
            <div
              className="hidden shrink-0 whitespace-nowrap rounded border border-subtle bg-elevated p-0.5 sm:inline-flex"
              role="group"
              aria-label="Theme mode"
            >
              {themeOptions.map(({ mode, label, icon: Icon }) => {
                const active = theme === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setTheme(mode)}
                    aria-pressed={active}
                    aria-label={`${label} theme`}
                    title={`${label} theme`}
                    className={`inline-flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-sm px-2 text-xs font-medium transition-colors ${
                      active
                        ? 'border border-strong bg-surface text-primary'
                        : 'border border-transparent text-muted hover:text-primary'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden 2xl:inline">{label}</span>
                  </button>
                );
              })}
            </div>

            {/* AI Research Drawer Toggle */}
            <button
              type="button"
              onClick={() => setChatOpen(!chatOpen)}
              aria-pressed={chatOpen}
              aria-label="Toggle AI Research Assistant"
              className={`inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded border px-2.5 text-xs font-semibold transition-colors lg:min-h-[34px] lg:min-w-0 ${
                chatOpen
                  ? 'border-accent bg-accent text-accent-fg'
                  : 'border-strong bg-elevated text-primary hover:border-accent hover:bg-hover'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Research AI</span>
            </button>
          </div>
        </div>

        {/* Compact Mobile/Tablet Telemetry Bar (100% opaque) */}
        <div className="flex items-center justify-between border-t border-subtle bg-elevated px-3 py-1.5 text-[11px] xl:hidden">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={`h-1.5 w-1.5 rounded-full ${sessionDotClass}`}
              aria-hidden="true"
            />
            <span className="font-medium text-primary">
              {marketStatus.label}
            </span>
            <span className="font-mono tabular-nums text-secondary">
              {formatCountdown(marketStatus.countdownSec)}
            </span>
          </div>
          <div className="whitespace-nowrap font-mono tabular-nums text-secondary">
            1 USD = <span className="text-primary">{fx.rate.toFixed(4)}</span> CAD
            <span className="ml-1 text-muted">· {fxTimeLocal}</span>
          </div>
        </div>

        <OfflineBanner isStaleData={isStale} onRetry={refreshNow} />
      </header>

      <div className="mx-auto flex max-w-[1600px]">
        {/* Desktop Sidebar (100% opaque) */}
        <aside
          aria-label="Primary navigation"
          className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-56 shrink-0 flex-col justify-between border-r border-subtle bg-surface p-3 lg:flex"
        >
          <div className="space-y-5 overflow-y-auto">
            <nav className="space-y-1">
              {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `flex min-h-[40px] items-center justify-between rounded-r border-l-2 px-3 py-2 text-sm font-medium transition-colors ${
                      isActive
                        ? 'border-accent bg-elevated text-primary'
                        : 'border-transparent text-secondary hover:bg-hover hover:text-primary'
                    }`
                  }
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </span>
                  {to === '/news' && pendingNewsCount > 0 && (
                    <span className="rounded-sm bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-fg">
                      {pendingNewsCount}
                    </span>
                  )}
                  {to === '/watchlist' && unreadCount > 0 && (
                    <span className="rounded-sm border border-loss/40 bg-loss-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-loss-text">
                      {unreadCount}
                    </span>
                  )}
                </NavLink>
              ))}
            </nav>

            {/* Quick Watchlist Rail */}
            <div className="border-t border-subtle pt-4">
              <div className="mb-2 flex items-center justify-between px-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Watchlist
                </span>
                <button
                  type="button"
                  onClick={() => navigate('/watchlist')}
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  Manage
                </button>
              </div>
              <div className="space-y-1">
                {watchlistItems.slice(0, 7).map((item) => {
                  const q = quotesBySymbol[item.symbol.toUpperCase()];
                  const price =
                    q === undefined
                      ? null
                      : primaryCurrency === 'CAD'
                        ? q.priceCad
                        : q.priceUsd;
                  const pct = q?.changePct;
                  return (
                    <button
                      key={item.symbol}
                      type="button"
                      onClick={() =>
                        navigate(`/stock/${encodeURIComponent(item.symbol)}`)
                      }
                      className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-hover"
                    >
                      <span className="font-mono font-semibold text-primary">
                        {item.symbol}
                      </span>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-primary">
                          {price !== null
                            ? formatCurrency(price, primaryCurrency)
                            : '—'}
                        </div>
                        {pct !== undefined && (
                          <div
                            className={`text-[10px] ${
                              pct > 0
                                ? 'text-gain-text'
                                : pct < 0
                                  ? 'text-loss-text'
                                  : 'text-muted'
                            }`}
                          >
                            {formatSignedPercent(pct, { withArrow: true })}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Live Feed Footer */}
          <div className="border-t border-subtle pt-3 text-[11px] text-muted">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    isConnected ? 'bg-gain' : 'bg-warn'
                  }`}
                  aria-hidden="true"
                />
                {isConnected ? 'Live Stream' : '60s Polling'}
              </span>
              <span className="font-mono tabular-nums">
                {secondsSinceUpdate !== null
                  ? `${secondsSinceUpdate}s ago`
                  : 'Syncing'}
              </span>
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="min-w-0 flex-1 px-3 py-4 pb-20 sm:px-6 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile / Android Bottom Navigation (100% opaque, >= 48dp touch targets) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-subtle bg-surface lg:hidden"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
      >
        <div className="grid grid-cols-5">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `relative flex min-h-[52px] flex-col items-center justify-center gap-0.5 border-t-2 px-1 py-1.5 text-[10px] font-medium transition-colors ${
                  isActive
                    ? 'border-accent text-accent'
                    : 'border-transparent text-secondary hover:text-primary'
                }`
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate">{label}</span>
              {to === '/watchlist' && unreadCount > 0 && (
                <span className="absolute right-3 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-sm border border-loss/40 bg-loss-soft px-1 font-mono text-[9px] font-bold text-loss-text">
                  {unreadCount}
                </span>
              )}
              {to === '/news' && pendingNewsCount > 0 && (
                <span className="absolute right-3 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-sm bg-accent px-1 font-mono text-[9px] font-bold text-accent-fg">
                  {pendingNewsCount}
                </span>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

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
