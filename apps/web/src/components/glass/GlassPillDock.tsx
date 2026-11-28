import React from 'react';

export interface GlassDockItem {
  id: string;
  label: string;
  shortLabel?: string;
  href?: string;
  icon?: React.ReactNode;
  badgeCount?: number;
  badgeTone?: 'accent' | 'gain' | 'loss' | 'warn';
}

export interface GlassPillDockProps {
  items: GlassDockItem[];
  activeId: string;
  onSelect: (id: string, item: GlassDockItem) => void;
  /** Optional brand emblem / title on the left of the desktop capsule dock. */
  leftSlot?: React.ReactNode;
  /** Optional compact telemetry controls on the right of the desktop capsule dock. */
  rightSlot?: React.ReactNode;
  /**
   * 'responsive' renders both the top desktop capsule dock and
   * the bottom mobile safe-area thumb pill bar.
   */
  placement?: 'responsive' | 'top' | 'bottom';
  ariaLabel?: string;
  className?: string;
}

const BADGE_TONE_CLASS: Record<
  NonNullable<GlassDockItem['badgeTone']>,
  string
> = {
  accent: 'bg-[var(--accent)] text-[var(--accent-fg)]',
  gain: 'bg-[var(--gain)] text-white',
  loss: 'bg-[var(--loss)] text-white',
  warn: 'bg-[var(--warn)] text-white',
};

interface DockTrackProps {
  items: GlassDockItem[];
  activeId: string;
  onSelect: (id: string, item: GlassDockItem) => void;
  compactMobile?: boolean;
  ariaLabel: string;
  testId: string;
}

const DockTrack: React.FC<DockTrackProps> = ({
  items,
  activeId,
  onSelect,
  compactMobile = false,
  ariaLabel,
  testId,
}) => {
  return (
    <nav
      aria-label={ariaLabel}
      data-testid={testId}
      className={`flex items-center ${
        compactMobile ? 'w-full justify-between gap-0.5' : 'gap-1'
      }`}
    >
      {items.map((item) => {
        const isActive = item.id === activeId;
        const badgeTone = item.badgeTone ?? 'accent';
        return (
          <button
            key={item.id}
            type="button"
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelect(item.id, item)}
            className={`relative inline-flex shrink-0 select-none items-center justify-center rounded-full whitespace-nowrap transition-colors ${
              compactMobile
                ? 'min-h-[46px] min-w-0 flex-1 flex-col gap-0.5 px-1 py-1 text-[10px]'
                : 'min-h-[34px] gap-1.5 px-2 py-1 text-xs xl:px-3 xl:text-[13px]'
            } font-medium ${
              isActive
                ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-semibold'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {item.icon && (
              <span className="inline-flex shrink-0 items-center">
                {item.icon}
              </span>
            )}
            <span className="max-w-full truncate">
              {compactMobile && item.shortLabel ? item.shortLabel : item.label}
            </span>
            {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
              <span
                className={`tabular-nums inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none ${
                  compactMobile ? 'absolute right-1 top-0.5' : ''
                } ${
                  isActive && badgeTone === 'accent'
                    ? 'bg-white/25 text-[var(--accent-fg)]'
                    : BADGE_TONE_CLASS[badgeTone]
                }`}
              >
                {item.badgeCount > 99 ? '99+' : item.badgeCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
};

/**
 * Flat 2D pill-shaped navigation dock:
 * - Desktop: Sticky top capsule bar (`rounded-full`)
 * - Mobile PWA: Bottom thumb-zone pill bar with `env(safe-area-inset-bottom)`
 */
export const GlassPillDock: React.FC<GlassPillDockProps> = ({
  items,
  activeId,
  onSelect,
  leftSlot,
  rightSlot,
  placement = 'responsive',
  ariaLabel = 'Primary navigation',
  className = '',
}) => {
  const showTop = placement === 'responsive' || placement === 'top';
  const showBottom = placement === 'responsive' || placement === 'bottom';

  return (
    <>
      {showTop && (
        <header
          data-testid="glass-pill-dock-desktop"
          className={`${
            placement === 'responsive' ? 'hidden md:block' : 'block'
          } sticky top-0 z-40 w-full bg-[var(--bg-canvas)] pt-3 pb-2 ${className}`}
        >
          <div className="mx-auto w-full max-w-[1380px] px-3 lg:px-4">
            <div className="flex w-full items-center justify-between gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 shadow-[var(--shadow-dock)]">
              {leftSlot && (
                <div className="flex shrink-0 items-center pl-1">
                  {leftSlot}
                </div>
              )}

              <div className="no-scrollbar flex min-w-0 flex-1 items-center justify-start lg:justify-center overflow-x-auto">
                <DockTrack
                  items={items}
                  activeId={activeId}
                  onSelect={onSelect}
                  ariaLabel={ariaLabel}
                  testId="glass-dock-track-top"
                />
              </div>

              {rightSlot && (
                <div className="flex shrink-0 items-center gap-1.5 pr-0.5">
                  {rightSlot}
                </div>
              )}
            </div>
          </div>
        </header>
      )}

      {showBottom && (
        <div
          data-testid="glass-pill-dock-mobile"
          style={{
            paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.65rem)',
          }}
          className={`${
            placement === 'responsive' ? 'flex md:hidden' : 'flex'
          } fixed inset-x-0 bottom-0 z-40 justify-center px-2.5 pt-1.5 pointer-events-none`}
        >
          <div className="pointer-events-auto flex w-full max-w-md items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1.5 shadow-[var(--shadow-dock)]">
            <DockTrack
              items={items}
              activeId={activeId}
              onSelect={onSelect}
              compactMobile
              ariaLabel={`${ariaLabel} mobile`}
              testId="glass-dock-track-bottom"
            />
          </div>
        </div>
      )}
    </>
  );
};
