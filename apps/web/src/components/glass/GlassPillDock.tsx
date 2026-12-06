import React, { useState } from 'react';
import { m } from 'motion/react';
import {
  AppFloatingToolbar,
  SlidingPillTrack,
  cn,
  useReducedMotion,
  useSlidingPillIndicatorReady,
  uxMotion,
  uxRadius,
  type AppBadgeTone,
} from '../../design-system';
import { useScrollNavVisibility } from '../../hooks/useScrollNavVisibility';

export interface GlassDockItem {
  id: string;
  label: string;
  shortLabel?: string;
  href?: string;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  badgeCount?: number;
  badgeTone?: AppBadgeTone;
}

export interface GlassPillDockProps {
  items: readonly GlassDockItem[];
  activeId: string;
  onSelect: (id: string, item: GlassDockItem) => void;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  placement?: 'responsive' | 'top' | 'bottom';
  ariaLabel?: string;
  className?: string;
}

function renderDockBadge(
  item: GlassDockItem,
  active: boolean
): React.ReactNode {
  if (item.badge !== undefined && item.badge !== null) {
    return <span className="inline-flex shrink-0">{item.badge}</span>;
  }
  if (typeof item.badgeCount === 'number' && item.badgeCount > 0) {
    const countText = item.badgeCount > 99 ? '99+' : String(item.badgeCount);
    const toneClass = active
      ? 'bg-[var(--surface-lowest)] text-[var(--accent)]'
      : item.badgeTone === 'loss' || item.badgeTone === 'critical'
        ? 'bg-[var(--loss-soft)] text-[var(--loss-text)]'
        : item.badgeTone === 'gain'
          ? 'bg-[var(--gain-soft)] text-[var(--gain-text)]'
          : item.badgeTone === 'warn'
            ? 'bg-[var(--warn-soft)] text-[var(--warn-text)]'
            : 'bg-[var(--accent-soft)] text-[var(--accent)]';

    return (
      <span
        className={cn(
          'inline-flex min-w-[1.25rem] items-center justify-center px-1.5 py-0.5 text-xs font-bold leading-none tabular-nums',
          uxRadius('pill'),
          toneClass
        )}
      >
        {countText}
      </span>
    );
  }
  return null;
}

function renderMobileBadgeDot(item: GlassDockItem, active: boolean): React.ReactNode {
  if (typeof item.badgeCount !== 'number' || item.badgeCount <= 0) return null;
  const dotBg = active
    ? 'bg-[var(--accent-fg)]'
    : item.badgeTone === 'loss' || item.badgeTone === 'critical'
      ? 'bg-[var(--loss)]'
      : item.badgeTone === 'gain'
        ? 'bg-[var(--gain)]'
        : item.badgeTone === 'warn'
          ? 'bg-[var(--warn)]'
          : 'bg-[var(--accent)]';
  return (
    <span
      aria-hidden="true"
      className={cn(
        'absolute -end-1 -top-1 h-1.5 w-1.5',
        uxRadius('pill'),
        dotBg
      )}
    />
  );
}

const DesktopDockItems: React.FC<{
  items: readonly GlassDockItem[];
  activeId: string;
  onSelect: (id: string, item: GlassDockItem) => void;
}> = ({ items, activeId, onSelect }) => {
  const indicatorReady = useSlidingPillIndicatorReady();

  return (
    <>
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            data-pill-id={item.id}
            onClick={() => onSelect(item.id, item)}
            aria-current={active ? 'page' : undefined}
            style={{ touchAction: 'none' }}
            className={cn(
              'coarse-hit-target relative z-10 inline-flex h-9 items-center justify-center gap-1.5 px-3.5 text-sm font-semibold leading-none whitespace-nowrap touch-none select-none data-[drag-target=true]:text-[var(--accent-fg)]',
              uxRadius('pill'),
              uxMotion('fast'),
              active
                ? indicatorReady
                  ? 'text-[var(--accent-fg)] group-data-[dragging=true]/pill-track:[&:not([data-drag-target=true])]:text-[var(--text-secondary)]'
                  : 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {item.icon && (
              <span
                className="inline-flex shrink-0 items-center"
                aria-hidden="true"
              >
                {item.icon}
              </span>
            )}
            <span>{item.label}</span>
            {renderDockBadge(item, active)}
          </button>
        );
      })}
    </>
  );
};

const MobileDockItems: React.FC<{
  items: readonly GlassDockItem[];
  activeId: string;
  onSelect: (id: string, item: GlassDockItem) => void;
}> = ({ items, activeId, onSelect }) => {
  const indicatorReady = useSlidingPillIndicatorReady();

  return (
    <>
      {items.map((item) => {
        const active = item.id === activeId;
        const displayLabel = item.shortLabel ?? item.label;
        const badgeCount =
          typeof item.badgeCount === 'number' && item.badgeCount > 0
            ? item.badgeCount
            : 0;
        const accessibleLabel =
          badgeCount > 0 ? `${item.label} (${badgeCount})` : item.label;

        return (
          <button
            key={item.id}
            type="button"
            data-pill-id={item.id}
            onClick={() => onSelect(item.id, item)}
            aria-current={active ? 'page' : undefined}
            aria-label={accessibleLabel}
            title={item.label}
            style={{ touchAction: 'none' }}
            className={cn(
              'coarse-hit-target relative z-10 inline-flex h-10 shrink-0 items-center justify-center px-3 text-xs font-semibold leading-none whitespace-nowrap touch-none select-none data-[drag-target=true]:text-[var(--accent-fg)]',
              uxRadius('pill'),
              uxMotion('fast'),
              active
                ? indicatorReady
                  ? 'text-[var(--accent-fg)] group-data-[dragging=true]/pill-track:[&:not([data-drag-target=true])]:text-[var(--text-secondary)]'
                  : 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {item.icon && (
              <span
                data-pill-icon=""
                className="relative inline-flex shrink-0 items-center justify-center"
                aria-hidden="true"
              >
                {item.icon}
                {renderMobileBadgeDot(item, active)}
              </span>
            )}
            <span
              className="pill-tab-label-wrap"
              data-expanded={active ? 'true' : 'false'}
              aria-hidden={!active}
            >
              <span className="pill-tab-label-inner">
                <span className="inline-block ps-1.5 py-0.5 text-xs font-semibold leading-snug whitespace-nowrap">
                  {displayLabel}
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </>
  );
};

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

export const GlassPillDock: React.FC<GlassPillDockProps> = ({
  items,
  activeId,
  onSelect,
  leftSlot,
  rightSlot,
  placement = 'responsive',
  ariaLabel = 'Primary navigation',
  className,
}) => {
  const showTop = placement === 'top' || placement === 'responsive';
  const showBottom = placement === 'bottom' || placement === 'responsive';
  const reducedMotion = useReducedMotion();
  const [isDraggingDock, setIsDraggingDock] = useState(false);
  const isScrollHidden = useScrollNavVisibility({
    enabled: showBottom && !reducedMotion,
    paused: isDraggingDock,
  });

  const getDragLabel = (id: string) =>
    items.find((i) => i.id === id)?.label ?? '';

  return (
    <>
      {showTop && (
        <header
          data-testid="glass-pill-dock-desktop"
          className={cn(
            placement === 'responsive' ? 'hidden md:block' : 'block',
            'sticky top-3 z-30 mx-auto w-full max-w-7xl px-4 sm:px-6',
            className
          )}
        >
          <AppFloatingToolbar
            as="nav"
            aria-label={ariaLabel}
            className="flex items-center justify-between gap-3 px-3 py-1.5"
          >
            {leftSlot && (
              <div className="flex shrink-0 items-center gap-2">{leftSlot}</div>
            )}

            <SlidingPillTrack
              activeId={activeId}
              draggable
              onSelectId={(id) => {
                const item = items.find((i) => i.id === id);
                if (item) onSelect(item.id, item);
              }}
              data-testid="glass-dock-track-top"
              indicatorClassName="bg-[var(--accent)] shadow-[var(--shadow-pill)]"
              className="flex items-center gap-1 overflow-x-auto no-scrollbar"
            >
              <DesktopDockItems
                items={items}
                activeId={activeId}
                onSelect={onSelect}
              />
            </SlidingPillTrack>

            {rightSlot && (
              <div className="flex shrink-0 items-center gap-2">
                {rightSlot}
              </div>
            )}
          </AppFloatingToolbar>
        </header>
      )}

      {showBottom && (
        <div
          data-testid="glass-pill-dock-mobile"
          className={cn(
            placement === 'responsive' ? 'md:hidden' : 'block',
            'pointer-events-none fixed inset-x-0 z-40 flex justify-center px-2 sm:px-3',
            className
          )}
          style={{ bottom: 'calc(0.75rem + var(--safe-bottom))' }}
        >
          <m.div
            data-testid="glass-pill-dock-mobile-motion"
            data-scroll-hidden={isScrollHidden ? 'true' : 'false'}
            initial={false}
            animate={
              reducedMotion
                ? {
                    y: 0,
                    scale: 1,
                    opacity: 1,
                    clipPath: 'inset(0% 0% 0% 0% round 9999px)',
                  }
                : isScrollHidden
                  ? {
                      y: 76,
                      scale: 0.84,
                      opacity: 0,
                      clipPath: 'inset(0% 42% 0% 42% round 9999px)',
                    }
                  : {
                      y: 0,
                      scale: 1,
                      opacity: 1,
                      clipPath: 'inset(0% 0% 0% 0% round 9999px)',
                    }
            }
            transition={
              reducedMotion
                ? { duration: 0 }
                : isScrollHidden
                  ? MOBILE_DOCK_HIDE_TRANSITION
                  : MOBILE_DOCK_SHOW_TRANSITION
            }
            className={cn(
              'max-w-full',
              isScrollHidden ? 'pointer-events-none' : 'pointer-events-auto'
            )}
          >
            <AppFloatingToolbar
              as="nav"
              aria-label={`${ariaLabel} mobile`}
              className="max-w-full p-1.5 shadow-lg"
            >
              <SlidingPillTrack
                activeId={activeId}
                collapseInactiveLabels
                draggable
                onDragStateChange={setIsDraggingDock}
                getDragLabel={getDragLabel}
                onSelectId={(id) => {
                  const item = items.find((i) => i.id === id);
                  if (item) onSelect(item.id, item);
                }}
                data-testid="glass-dock-track-bottom"
                indicatorClassName="bg-[var(--accent)] shadow-[var(--shadow-pill)]"
                className="flex items-center gap-0.5 sm:gap-1"
              >
                <MobileDockItems
                  items={items}
                  activeId={activeId}
                  onSelect={onSelect}
                />
              </SlidingPillTrack>
            </AppFloatingToolbar>
          </m.div>
        </div>
      )}
    </>
  );
};

GlassPillDock.displayName = 'GlassPillDock';
