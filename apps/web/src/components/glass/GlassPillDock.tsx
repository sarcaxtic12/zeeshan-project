import React, { useCallback, useRef } from 'react';
import { useDropletMorph, useSpecularSurface } from '../../engine/liquidGlass';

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
  /** Optional compact telemetry orbs on the right of the desktop capsule dock. */
  rightSlot?: React.ReactNode;
  /**
   * 'responsive' renders both the floating top desktop capsule dock and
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
  const containerRef = useRef<HTMLElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const getItemElement = useCallback((key: string) => {
    return itemRefs.current.get(key) ?? null;
  }, []);

  const { dropletRef } = useDropletMorph({
    containerRef,
    activeKey: activeId,
    getItemElement,
    preset: 'droplet',
  });

  return (
    <nav
      ref={(node) => {
        containerRef.current = node;
      }}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`relative flex items-center ${
        compactMobile ? 'w-full justify-around gap-1' : 'gap-1'
      }`}
    >
      {/* Liquid Droplet sliding active indicator */}
      <span
        ref={dropletRef}
        aria-hidden="true"
        data-testid={`${testId}-droplet`}
        className="lg-droplet z-0"
      />

      {items.map((item) => {
        const isActive = item.id === activeId;
        const badgeTone = item.badgeTone ?? 'accent';
        return (
          <button
            key={item.id}
            ref={(el) => {
              if (el) {
                itemRefs.current.set(item.id, el);
              } else {
                itemRefs.current.delete(item.id);
              }
            }}
            type="button"
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelect(item.id, item)}
            className={`relative z-10 inline-flex select-none items-center justify-center gap-2 rounded-full transition-colors ${
              compactMobile
                ? 'min-h-[44px] flex-1 flex-col px-2.5 py-1.5 text-[11px]'
                : 'min-h-[38px] px-4 py-1.5 text-sm'
            } font-medium ${
              isActive
                ? 'font-semibold text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {item.icon && (
              <span className="inline-flex shrink-0 items-center">
                {item.icon}
              </span>
            )}
            <span className="truncate">
              {compactMobile && item.shortLabel ? item.shortLabel : item.label}
            </span>
            {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
              <span
                className={`tabular-nums inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none ${BADGE_TONE_CLASS[badgeTone]}`}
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
 * Floating Liquid Glass capsule navigation dock:
 * - Desktop: Floating frosted capsule centered near the top (`top-3.5`, `rounded-full`)
 * - Mobile PWA: Floating thumb-zone pill bar at the bottom with `env(safe-area-inset-bottom)`
 * Both tracks feature a velocity-deforming Liquid Droplet indicator (`useDropletMorph`).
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
  const { ref: topSurfaceRef } = useSpecularSurface<HTMLDivElement>({
    kind: 'dock',
    specular: true,
  });
  const { ref: bottomSurfaceRef } = useSpecularSurface<HTMLDivElement>({
    kind: 'dock',
    specular: true,
  });

  const showTop = placement === 'responsive' || placement === 'top';
  const showBottom = placement === 'responsive' || placement === 'bottom';

  return (
    <>
      {showTop && (
        <header
          data-testid="glass-pill-dock-desktop"
          className={`${
            placement === 'responsive' ? 'hidden md:flex' : 'flex'
          } sticky top-3.5 z-40 mx-auto w-full max-w-6xl items-center justify-between gap-3 px-4 ${className}`}
        >
          <div
            ref={topSurfaceRef}
            className="lg-surface lg-surface-elevated relative flex w-full items-center justify-between gap-3 rounded-full px-3.5 py-2 shadow-dock"
          >
            <span aria-hidden="true" className="lg-specular-layer rounded-full" />
            <span aria-hidden="true" className="lg-specular-rim rounded-full" />

            {leftSlot && (
              <div className="relative z-10 flex shrink-0 items-center pl-1.5">
                {leftSlot}
              </div>
            )}

            <div className="relative z-10 flex flex-1 items-center justify-center">
              <DockTrack
                items={items}
                activeId={activeId}
                onSelect={onSelect}
                ariaLabel={ariaLabel}
                testId="glass-dock-track-top"
              />
            </div>

            {rightSlot && (
              <div className="relative z-10 flex shrink-0 items-center gap-2 pr-1">
                {rightSlot}
              </div>
            )}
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
          } fixed inset-x-0 bottom-0 z-40 justify-center px-3 pt-1.5 pointer-events-none`}
        >
          <div
            ref={bottomSurfaceRef}
            className="lg-surface lg-surface-elevated pointer-events-auto relative flex w-full max-w-md items-center rounded-full px-2 py-1.5 shadow-dock"
          >
            <span aria-hidden="true" className="lg-specular-layer rounded-full" />
            <span aria-hidden="true" className="lg-specular-rim rounded-full" />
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
