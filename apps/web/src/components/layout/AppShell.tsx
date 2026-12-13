import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Briefcase,
  Eye,
  EyeOff,
  Newspaper,
  Search,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import {
  AppFloatingToolbar,
  AppPillButton,
  AppSnackbarHost,
  RouteFocusManager,
  SlidingPillTrack,
  cn,
  useReducedMotion,
  useSlidingPillIndicatorReady,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import { useAlerts } from '../../hooks/useAlerts';
import { useAuth } from '../../hooks/useAuth';
import { useLiveQuotes } from '../../hooks/useLiveQuotes';
import { usePrivacyMode } from '../../hooks/usePrivacyMode';
import { usePwaUpdate, type PwaUpdateState } from '../../hooks/usePwaUpdate';
import { useScrollNavVisibility } from '../../hooks/useScrollNavVisibility';
import { useTheme } from '../../hooks/useTheme';
import { useVisualViewport } from '../../hooks/useVisualViewport';
import { formatLocalTimeShort } from '../../lib/format';
import {
  PRIMARY_NAV_DESTINATIONS,
  ROUTES,
  resolvePrimaryDestination,
  type PrimaryDestinationId,
} from '../../routes';
import { createGlobalShortcutListener } from '../../shortcuts';
import { DegradedFeedPill } from '../feed/DegradedFeedPill';
import { CommandPalette } from './CommandPalette';
import { OfflineBanner } from './OfflineBanner';
import { UpdatePromptModal } from './UpdatePromptModal';

export interface AppShellProps {
  children: React.ReactNode;
  pwaUpdate?: PwaUpdateState;
}

const MOBILE_DOCK_HIDE_TRANSITION = {
  duration: 0.18,
  ease: [0.32, 0.72, 0, 1] as const,
};

const MOBILE_DOCK_SHOW_TRANSITION = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 30,
  mass: 0.75,
};

function renderDestinationIcon(id: PrimaryDestinationId): React.ReactNode {
  switch (id) {
    case 'feed':
      return <Newspaper className="h-4 w-4" aria-hidden="true" />;
    case 'stocks':
      return <Briefcase className="h-4 w-4" aria-hidden="true" />;
    case 'verify':
      return <ShieldCheck className="h-4 w-4" aria-hidden="true" />;
    case 'settings':
      return <Settings className="h-4 w-4" aria-hidden="true" />;
  }
}

function useIsDesktopRail(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : false,
  );

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mq = window.matchMedia('(min-width: 768px)');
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

const MobileNavLinks: React.FC<{
  activeId: PrimaryDestinationId;
  unreadAlertsCount: number;
}> = ({ activeId, unreadAlertsCount }) => {
  const indicatorReady = useSlidingPillIndicatorReady();

  return (
    <>
      {PRIMARY_NAV_DESTINATIONS.map((dest) => {
        const active = dest.id === activeId;
        const badgeCount = dest.id === 'stocks' ? unreadAlertsCount : 0;

        return (
          <Link
            key={dest.id}
            to={dest.to}
            data-pill-id={dest.id}
            aria-current={active ? 'page' : undefined}
            style={{ touchAction: 'none' }}
            className={cn(
              'coarse-hit-target relative z-10 inline-flex min-h-[48px] min-w-[68px] flex-1 flex-col items-center justify-center gap-0.5 px-2.5 py-1.5 text-xs font-semibold leading-none whitespace-nowrap touch-none select-none data-[drag-target=true]:text-[var(--accent-fg)]',
              uxRadius('pill'),
              uxMotion('fast'),
              uxFocusRing(),
              active
                ? indicatorReady
                  ? 'text-[var(--accent-fg)] group-data-[dragging=true]/pill-track:[&:not([data-drag-target=true])]:text-[var(--text-secondary)]'
                  : 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            <span className="relative inline-flex items-center justify-center">
              {renderDestinationIcon(dest.id)}
              {badgeCount > 0 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute -end-1.5 -top-1 h-1.5 w-1.5 rounded-full',
                    active ? 'bg-[var(--accent-fg)]' : 'bg-[var(--accent)]',
                  )}
                />
              )}
            </span>
            <span className="leading-snug">{dest.label}</span>
          </Link>
        );
      })}
    </>
  );
};

interface AppShellInnerProps {
  children: React.ReactNode;
  pwaUpdate: PwaUpdateState;
}

const AppShellInner: React.FC<AppShellInnerProps> = ({
  children,
  pwaUpdate,
}) => {
  useVisualViewport();

  const navigate = useNavigate();
  const location = useLocation();
  const isDesktop = useIsDesktopRail();
  const reducedMotion = useReducedMotion();
  const { user } = useAuth();
  const { primaryCurrency, setPrimaryCurrency } = useTheme();
  const { isPrivacyMode, togglePrivacyMode } = usePrivacyMode();
  const {
    quotesBySymbol,
    fx,
    feedCircuits,
    isStale,
    refreshNow,
  } = useLiveQuotes();
  const { unreadCount } = useAlerts();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [isDraggingDock, setIsDraggingDock] = useState(false);

  const isScrollHidden = useScrollNavVisibility({
    enabled: !isDesktop && !reducedMotion,
    paused: isDraggingDock,
  });

  const handleClosePalette = useCallback(() => {
    setPaletteOpen(false);
  }, []);

  // Global keyboard shortcuts with WCAG 2.1.4 editable-field suppression (AC-22)
  useEffect(() => {
    const listener = createGlobalShortcutListener({
      onOpenSearch: () => setPaletteOpen((prev) => !prev),
      onTogglePrivacy: () => togglePrivacyMode(),
      onNavigate: (path) => navigate(path),
    });
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [navigate, togglePrivacyMode]);

  const activeId = resolvePrimaryDestination(location.pathname);

  const hasFxRate =
    fx.rate !== null && Number.isFinite(fx.rate) && fx.rate > 0;
  const fxTimeLocal = formatLocalTimeShort(fx.updatedAt);
  const fxTitle = hasFxRate
    ? `1 USD = ${fx.rate!.toFixed(4)} CAD (${fx.source} · ${fxTimeLocal}) — Click to switch primary currency`
    : 'USD/CAD exchange rate unavailable — Click to switch primary currency';
  const fxCompactText = hasFxRate ? fx.rate!.toFixed(3) : '—';

  const getDragLabel = useCallback(
    (id: string) =>
      PRIMARY_NAV_DESTINATIONS.find((dest) => dest.id === id)?.label ?? '',
    [],
  );

  const handleMobileDockSelect = useCallback(
    (id: string) => {
      const target = PRIMARY_NAV_DESTINATIONS.find((dest) => dest.id === id);
      if (target) navigate(target.to);
    },
    [navigate],
  );

  const utilityControls = useMemo(
    () => (
      <div className="flex flex-wrap items-center gap-1.5">
        <DegradedFeedPill circuits={feedCircuits} />

        <AppPillButton
          size="xs"
          variant="subtle"
          active={isPrivacyMode}
          activeTone="accent"
          onClick={togglePrivacyMode}
          data-testid="privacy-mode-toggle"
          aria-label={
            isPrivacyMode
              ? 'Privacy Mode on — personal amounts hidden'
              : 'Enable Privacy Mode to hide personal amounts'
          }
          title={isPrivacyMode ? 'Privacy Mode: On (p)' : 'Privacy Mode: Off (p)'}
          leftIcon={
            isPrivacyMode ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )
          }
        >
          <span className="hidden sm:inline">
            {isPrivacyMode ? 'Private' : 'Privacy'}
          </span>
        </AppPillButton>

        <button
          type="button"
          data-testid="fx-rate-badge"
          onClick={() =>
            setPrimaryCurrency(primaryCurrency === 'CAD' ? 'USD' : 'CAD')
          }
          title={fxTitle}
          aria-label={`Primary currency ${primaryCurrency}. Click to switch to ${
            primaryCurrency === 'CAD' ? 'USD' : 'CAD'
          }.`}
          className={cn(
            'coarse-hit-target inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap border border-[var(--border-subtle)] bg-[var(--surface-low)] px-2.5 font-mono text-xs tabular-nums text-[var(--text-primary)] pill-hover-surface',
            uxRadius('pill'),
            uxFocusRing(),
          )}
        >
          <span className="font-bold text-[var(--accent)]">
            {primaryCurrency}
          </span>
          <span className="text-[var(--text-muted)]" aria-hidden="true">
            ·
          </span>
          <span className="font-semibold">{fxCompactText}</span>
        </button>

        {!isDesktop && (
          <AppPillButton
            size="xs"
            shape="circle"
            variant="subtle"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open quick search"
            data-testid="mobile-search-btn"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
          </AppPillButton>
        )}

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
      </div>
    ),
    [
      feedCircuits,
      fxCompactText,
      fxTitle,
      isDesktop,
      isPrivacyMode,
      primaryCurrency,
      pwaUpdate.isMandatory,
      pwaUpdate.openUpdateModal,
      pwaUpdate.updateAvailable,
      setPrimaryCurrency,
      togglePrivacyMode,
    ],
  );

  if (pwaUpdate.isMandatory) {
    return (
      <div className="relative min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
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
    <div className="relative flex min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <RouteFocusManager />

      {/* Desktop Slim Left Navigation Rail (AC-16: <nav aria-label="Primary"> with <a aria-current="page">) */}
      {isDesktop && (
        <aside
          data-testid="desktop-nav-rail"
          className="sticky top-0 flex h-screen w-56 shrink-0 flex-col justify-between border-e border-[var(--hairline-border)] bg-[var(--surface-default)] px-3 py-4 lg:w-60"
        >
          <div className="space-y-5">
            <Link
              to={ROUTES.FEED}
              className={cn(
                'inline-flex items-center gap-2.5 px-2 py-1 text-left transition-opacity hover:opacity-85',
                uxRadius('pill'),
                uxFocusRing(),
              )}
              aria-label="Meridian Feed"
            >
              <img
                src="/favicon.svg"
                alt=""
                className="h-7 w-7 shrink-0 rounded-full"
                aria-hidden="true"
              />
              <span className="text-sm font-bold tracking-[0.06em] text-[var(--text-primary)]">
                MERIDIAN
              </span>
            </Link>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open global search (Ctrl+K)"
              data-testid="desktop-search-btn"
              className={cn(
                'coarse-hit-target flex h-10 w-full items-center justify-between gap-2 border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 text-xs text-[var(--text-secondary)] pill-hover-surface hover:text-[var(--text-primary)]',
                uxRadius('pill'),
                uxFocusRing(),
              )}
            >
              <span className="inline-flex items-center gap-2 truncate">
                <Search
                  className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <span>Search…</span>
              </span>
              <kbd className="rounded-full bg-[var(--surface-default)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-muted)]">
                ⌘K
              </kbd>
            </button>

            <nav aria-label="Primary" className="space-y-1">
              {PRIMARY_NAV_DESTINATIONS.map((dest) => {
                const active = dest.id === activeId;
                const badgeCount = dest.id === 'stocks' ? unreadCount : 0;

                return (
                  <Link
                    key={dest.id}
                    to={dest.to}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex min-h-[44px] items-center justify-between gap-2.5 px-3.5 py-2 text-sm font-semibold',
                      uxRadius('pill'),
                      uxMotion('micro'),
                      uxFocusRing(),
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[var(--shadow-pill)]'
                        : 'text-[var(--text-secondary)] pill-hover-surface hover:text-[var(--text-primary)]',
                    )}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      {renderDestinationIcon(dest.id)}
                      <span>{dest.label}</span>
                    </span>
                    {badgeCount > 0 && (
                      <span
                        className={cn(
                          'inline-flex min-w-[1.25rem] items-center justify-center px-1.5 py-0.5 text-xs font-bold tabular-nums',
                          uxRadius('pill'),
                          active
                            ? 'bg-[var(--surface-lowest)] text-[var(--accent)]'
                            : 'bg-[var(--accent-soft)] text-[var(--accent)]',
                        )}
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          {user && (
            <div className="border-t border-[var(--hairline-border)] pt-3">
              <span
                data-testid="header-username-pill"
                title={`Signed in as @${user.username}`}
                className="inline-flex h-8 max-w-full items-center truncate rounded-full bg-[var(--surface-low)] px-3 text-xs font-medium text-[var(--text-secondary)]"
              >
                @{user.username}
              </span>
            </div>
          )}
        </aside>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Utility Strip */}
        <header
          className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[var(--hairline-border)] bg-[var(--surface-canvas)] px-3 py-2 sm:px-5"
          style={
            !isDesktop
              ? { paddingTop: 'calc(var(--safe-top) + 0.5rem)' }
              : undefined
          }
        >
          {!isDesktop ? (
            <Link
              to={ROUTES.FEED}
              className={cn(
                'inline-flex items-center gap-2 px-1 py-1 text-left transition-opacity hover:opacity-85',
                uxRadius('pill'),
                uxFocusRing(),
              )}
              aria-label="Meridian Feed"
            >
              <img
                src="/favicon.svg"
                alt=""
                className="h-5 w-5 rounded-full"
                aria-hidden="true"
              />
              <span className="text-xs font-bold tracking-[0.06em]">
                MERIDIAN
              </span>
            </Link>
          ) : (
            <div className="min-w-0 text-xs font-medium text-[var(--text-muted)]">
              Verified Market Intelligence
            </div>
          )}

          {utilityControls}
        </header>

        <div className="mx-auto w-full max-w-5xl px-3 sm:px-5">
          <OfflineBanner isStaleData={isStale} onRetry={refreshNow} />
        </div>

        <main
          className="mx-auto w-full max-w-5xl flex-1 px-3 pb-28 sm:px-5 md:pb-12"
          style={{ paddingTop: 'var(--density-section-gap, 20px)' }}
        >
          {children}
        </main>
      </div>

      {/* Mobile Persistent Bottom Pill Navigation (Zero Ancestor Backdrop Root for Firefox Android) */}
      {!isDesktop && (
        <div
          data-testid="mobile-nav-dock"
          className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-3 pb-2"
          style={{ bottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <AppFloatingToolbar
            as="nav"
            aria-label="Primary"
            data-testid="mobile-nav-dock-motion"
            data-scroll-hidden={isScrollHidden ? 'true' : 'false'}
            motionProps={{
              initial: false,
              animate: reducedMotion
                ? { y: 0, scale: 1, opacity: 1 }
                : isScrollHidden
                  ? { y: 76, scale: 0.88, opacity: 0 }
                  : { y: 0, scale: 1, opacity: 1 },
              transition: reducedMotion
                ? { duration: 0 }
                : isScrollHidden
                  ? MOBILE_DOCK_HIDE_TRANSITION
                  : MOBILE_DOCK_SHOW_TRANSITION,
            }}
            className={cn(
              'w-full max-w-md p-1.5 shadow-lg',
              isScrollHidden ? 'pointer-events-none' : 'pointer-events-auto',
            )}
          >
            <SlidingPillTrack
              activeId={activeId}
              draggable
              onDragStateChange={setIsDraggingDock}
              getDragLabel={getDragLabel}
              onSelectId={handleMobileDockSelect}
              data-testid="mobile-nav-track"
              indicatorClassName="bg-[var(--accent)] shadow-[var(--shadow-pill)]"
              className="flex w-full items-center justify-between gap-1"
            >
              <MobileNavLinks
                activeId={activeId}
                unreadAlertsCount={unreadCount}
              />
            </SlidingPillTrack>
          </AppFloatingToolbar>
        </div>
      )}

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
