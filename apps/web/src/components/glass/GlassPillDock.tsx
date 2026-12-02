import React from 'react';
import { AppFloatingToolbar, cn, type AppBadgeTone } from '../../design-system';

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
          'inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-bold leading-none tabular-nums',
          toneClass
        )}
      >
        {countText}
      </span>
    );
  }
  return null;
}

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
            className="flex items-center justify-between gap-3 px-3 py-1.5 shadow-sm"
          >
            {leftSlot && (
              <div className="flex shrink-0 items-center gap-2">{leftSlot}</div>
            )}

            <div
              data-testid="glass-dock-track-top"
              className="flex items-center gap-1 overflow-x-auto py-0.5"
            >
              {items.map((item) => {
                const active = item.id === activeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect(item.id, item)}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'coarse-hit-target inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap transition-[background-color,color]',
                      'duration-[var(--motion-effects-fast)] ease-out motion-reduce:transition-none',
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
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
            </div>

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
            'pointer-events-none fixed inset-x-0 z-40 flex justify-center px-3',
            className
          )}
          style={{ bottom: 'calc(0.75rem + var(--safe-bottom))' }}
        >
          <AppFloatingToolbar
            as="nav"
            aria-label={`${ariaLabel} mobile`}
            className="pointer-events-auto max-w-full overflow-x-auto px-2 py-1.5 shadow-lg"
          >
            <div
              data-testid="glass-dock-track-bottom"
              className="flex items-center gap-1"
            >
              {items.map((item) => {
                const active = item.id === activeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect(item.id, item)}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'coarse-hit-target inline-flex h-11 min-w-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-[background-color,color]',
                      'duration-[var(--motion-effects-fast)] ease-out motion-reduce:transition-none',
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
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
                    <span className="leading-none">
                      {item.shortLabel ?? item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </AppFloatingToolbar>
        </div>
      )}
    </>
  );
};

GlassPillDock.displayName = 'GlassPillDock';
