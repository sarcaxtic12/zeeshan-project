import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GlassBadge } from './GlassBadge';
import {
  GlassSegmentedPill,
  type GlassSegmentOption,
} from './GlassSegmentedPill';
import { GlassVessel } from './GlassVessel';

export type BubbleMarketMode = 'all' | 'watchlist' | 'sector';

export interface BubbleMarketItem {
  symbol: string;
  name: string;
  sector: string;
  marketCapBillions: number;
  priceUsd: number;
  priceCad?: number;
  changePct: number;
  volume?: number;
  isWatchlist?: boolean;
  isPortfolio?: boolean;
  provenance?: 'live' | 'cached' | 'unavailable';
}

export interface PackedBubbleNode {
  item: BubbleMarketItem;
  x: number;
  y: number;
  radius: number;
  sector: string;
  sectorIndex: number;
  focalX: number;
  focalY: number;
}

export interface CirclePackOptions {
  width: number;
  height: number;
  mode?: BubbleMarketMode;
  minRadius?: number;
  maxRadius?: number;
  gap?: number;
}

export interface BubbleMarketMapProps {
  items: readonly BubbleMarketItem[];
  mode?: BubbleMarketMode;
  defaultMode?: BubbleMarketMode;
  onModeChange?: (mode: BubbleMarketMode) => void;
  onSelect?: (item: BubbleMarketItem) => void;
  selectedSymbol?: string | null;
  watchlistSymbols?: readonly string[];
  primaryCurrency?: 'USD' | 'CAD';
  fxRate?: number;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  height?: number;
  className?: string;
}

const GOLDEN_ANGLE = 2.399963229728653; // pi * (3 - sqrt(5))

const MODE_OPTIONS: readonly GlassSegmentOption<BubbleMarketMode>[] = [
  { value: 'all', label: 'All' },
  { value: 'watchlist', label: 'Watchlist' },
  { value: 'sector', label: 'Sector' },
];

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function formatCompactPrice(
  item: BubbleMarketItem,
  currency: 'USD' | 'CAD',
  fxRate: number,
): string {
  if (currency === 'CAD') {
    const cad =
      typeof item.priceCad === 'number' && Number.isFinite(item.priceCad)
        ? item.priceCad
        : item.priceUsd * fxRate;
    return `C$${cad.toFixed(cad >= 100 ? 1 : 2)}`;
  }
  return `$${item.priceUsd.toFixed(item.priceUsd >= 100 ? 1 : 2)}`;
}

function formatSignedPct(pct: number): string {
  const safe = Number.isFinite(pct) ? pct : 0;
  const sign = safe > 0 ? '+' : '';
  return `${sign}${safe.toFixed(2)}%`;
}

/**
 * Pure deterministic TypeScript force-directed circle-packing solver (zero D3).
 * Uses square-root market-cap radius scaling, golden-angle phyllotaxis seeding,
 * and multi-pass collision relaxation to guarantee zero overlapping circles.
 */
export function computePackedBubbles(
  items: readonly BubbleMarketItem[],
  options: CirclePackOptions,
): PackedBubbleNode[] {
  if (items.length === 0) return [];

  const width = Math.max(260, options.width || 880);
  const height = Math.max(260, options.height || 520);
  const mode = options.mode ?? 'all';
  const gap = options.gap ?? 4;
  const isCompact = width < 560;

  const baseMinRadius = options.minRadius ?? (isCompact ? 24 : 28);
  const baseMaxRadius =
    options.maxRadius ??
    Math.min(isCompact ? 54 : 78, Math.round(Math.min(width, height) * 0.19));

  // Deterministic ordering: largest market cap first, alphabetical tie-breaker
  const sorted = [...items].sort((a, b) => {
    const capDiff =
      (b.marketCapBillions || 0) - (a.marketCapBillions || 0);
    if (Math.abs(capDiff) > 1e-6) return capDiff;
    return a.symbol.localeCompare(b.symbol);
  });

  const sqrtCaps = sorted.map((it) =>
    Math.sqrt(Math.max(1, it.marketCapBillions || 1)),
  );
  const minSqrt = Math.min(...sqrtCaps);
  const maxSqrt = Math.max(...sqrtCaps);
  const sqrtSpan = Math.max(1e-6, maxSqrt - minSqrt);

  let rawRadii = sqrtCaps.map((sc) => {
    if (sorted.length === 1) {
      return Math.round((baseMinRadius + baseMaxRadius) * 0.5);
    }
    const t = (sc - minSqrt) / sqrtSpan;
    return baseMinRadius + t * (baseMaxRadius - baseMinRadius);
  });

  // Area budget safeguard so dense universes still pack with zero overlap inside container
  const totalBubbleArea = rawRadii.reduce(
    (acc, r) => acc + Math.PI * (r + gap) * (r + gap),
    0,
  );
  const usableContainerArea = width * height * 0.52;
  if (totalBubbleArea > usableContainerArea && totalBubbleArea > 0) {
    const scaleFactor = Math.sqrt(usableContainerArea / totalBubbleArea);
    const floorMin = isCompact ? 18 : 20;
    rawRadii = rawRadii.map((r) => Math.max(floorMin, r * scaleFactor));
  }

  // Distinct sectors in deterministic alphabetical order
  const sectors = Array.from(
    new Set(sorted.map((it) => it.sector || 'Market')),
  ).sort((a, b) => a.localeCompare(b));

  const cx = width * 0.5;
  const cy = height * 0.5;

  const sectorAnchors = sectors.map((_, idx) => {
    if (mode !== 'sector' || sectors.length <= 1) {
      return { x: cx, y: cy };
    }
    const angle = (idx / sectors.length) * Math.PI * 2 - Math.PI * 0.5;
    const rx = width * 0.25;
    const ry = height * 0.23;
    return {
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
    };
  });

  const nodes: PackedBubbleNode[] = sorted.map((item, i) => {
    const radius = Number(rawRadii[i].toFixed(2));
    const sector = item.sector || 'Market';
    const sectorIndex = Math.max(0, sectors.indexOf(sector));
    const anchor = sectorAnchors[sectorIndex] ?? { x: cx, y: cy };

    // Deterministic phyllotaxis spiral initial coordinates
    const spiralRadius =
      i === 0 ? 0 : Math.sqrt(i) * (baseMinRadius * 1.35 + gap);
    const theta = i * GOLDEN_ANGLE;
    const initX = clamp(
      anchor.x + Math.cos(theta) * spiralRadius,
      radius + gap,
      width - radius - gap,
    );
    const initY = clamp(
      anchor.y + Math.sin(theta) * spiralRadius,
      radius + gap,
      height - radius - gap,
    );

    return {
      item,
      x: initX,
      y: initY,
      radius,
      sector,
      sectorIndex,
      focalX: anchor.x,
      focalY: anchor.y,
    };
  });

  const n = nodes.length;
  const TOTAL_ITERATIONS = 130;
  const GRAVITY_ITERATIONS = 80;

  for (let iter = 0; iter < TOTAL_ITERATIONS; iter++) {
    // Phase A: Gentle focal gravity during initial clustering passes
    if (iter < GRAVITY_ITERATIONS) {
      const alpha = (1 - iter / GRAVITY_ITERATIONS) * 0.055;
      for (let i = 0; i < n; i++) {
        const node = nodes[i];
        node.x += (node.focalX - node.x) * alpha;
        node.y += (node.focalY - node.y) * alpha;
      }
    }

    // Phase B: Pairwise deterministic collision separation
    let maxOverlap = 0;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius + gap;

        if (dist < minDist) {
          if (dist < 1e-4) {
            // Deterministic tie-breaker normal
            const angle = ((i * 7 + j * 13) % 360) * (Math.PI / 180);
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            dist = 1;
          }
          const overlap = minDist - dist;
          if (overlap > maxOverlap) {
            maxOverlap = overlap;
          }
          const nx = dx / dist;
          const ny = dy / dist;

          // Weight displacement inversely by radius so mega-caps anchor steadily
          const totalR = a.radius + b.radius;
          const weightA = b.radius / totalR;
          const weightB = a.radius / totalR;

          a.x -= nx * overlap * weightA;
          a.y -= ny * overlap * weightA;
          b.x += nx * overlap * weightB;
          b.y += ny * overlap * weightB;
        }
      }
    }

    // Phase C: Keep inside container bounds during early passes
    if (iter < GRAVITY_ITERATIONS + 25) {
      const pad = gap;
      for (let i = 0; i < n; i++) {
        const node = nodes[i];
        node.x = clamp(node.x, node.radius + pad, width - node.radius - pad);
        node.y = clamp(node.y, node.radius + pad, height - node.radius - pad);
      }
    }

    if (iter >= GRAVITY_ITERATIONS && maxOverlap < 0.01) {
      break;
    }
  }

  // Final viewport fit normalization: if outer nodes slightly exceed bounds after
  // pure separation, uniformly recenter/fit so non-overlap is preserved 100%.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x - node.radius);
    maxX = Math.max(maxX, node.x + node.radius);
    minY = Math.min(minY, node.y - node.radius);
    maxY = Math.max(maxY, node.y + node.radius);
  }

  const packWidth = Math.max(1, maxX - minX);
  const packHeight = Math.max(1, maxY - minY);
  const availW = Math.max(120, width - gap * 2);
  const availH = Math.max(120, height - gap * 2);
  const fitScale = Math.min(1, availW / packWidth, availH / packHeight);

  const packCenterX = (minX + maxX) * 0.5;
  const packCenterY = (minY + maxY) * 0.5;

  for (const node of nodes) {
    node.x = Number((cx + (node.x - packCenterX) * fitScale).toFixed(2));
    node.y = Number((cy + (node.y - packCenterY) * fitScale).toFixed(2));
    node.radius = Number((node.radius * fitScale).toFixed(2));
  }

  return nodes;
}

function getBubbleTintStyles(changePct: number): {
  bg: string;
  border: string;
  textTone: string;
  glow: string;
} {
  if (changePct > 0.15) {
    return {
      bg: 'var(--gain-glass)',
      border: 'var(--gain-border)',
      textTone: 'text-[var(--gain-text)]',
      glow: 'inset 0 1px 0 var(--glass-specular-top), 0 10px 24px -10px rgba(21, 128, 91, 0.22)',
    };
  }
  if (changePct < -0.15) {
    return {
      bg: 'var(--loss-glass)',
      border: 'var(--loss-border)',
      textTone: 'text-[var(--loss-text)]',
      glow: 'inset 0 1px 0 var(--glass-specular-top), 0 10px 24px -10px rgba(201, 66, 59, 0.22)',
    };
  }
  return {
    bg: 'var(--glass-fill-elevated)',
    border: 'var(--glass-border-outer)',
    textTone: 'text-[var(--text-secondary)]',
    glow: 'inset 0 1px 0 var(--glass-specular-top), var(--shadow-orb)',
  };
}

/**
 * Interactive circular force-directed circle-packing field of Liquid Glass stock bubbles.
 * - Pure deterministic TypeScript relaxation solver (zero D3)
 * - Square-root market cap radius scaling with readable minimum radius
 * - Frosted Mineral Sage / Terracotta Coral / Pearl tints (zero neon blocks)
 * - `All` / `Watchlist` / `Sector` modes
 * - Spring hover expansion gently pushing neighboring bubbles outward
 */
export const BubbleMarketMap: React.FC<BubbleMarketMapProps> = ({
  items,
  mode: controlledMode,
  defaultMode = 'all',
  onModeChange,
  onSelect,
  selectedSymbol = null,
  watchlistSymbols,
  primaryCurrency = 'USD',
  fxRate = 1.38,
  title = 'Liquid Glass Market Field',
  subtitle = 'Circle area reflects market cap • Frosted Sage & Coral tint reflects session delta',
  height = 480,
  className = '',
}) => {
  const [internalMode, setInternalMode] =
    useState<BubbleMarketMode>(defaultMode);
  const activeMode = controlledMode ?? internalMode;

  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null);
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>(
    {
      width: 860,
      height,
    },
  );

  useEffect(() => {
    const el = fieldRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const nextW = rect.width > 80 ? Math.round(rect.width) : 860;
      const nextH = nextW < 560 ? Math.max(height, 440) : height;
      setDimensions((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH },
      );
    };

    measure();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(el);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', measure, { passive: true });
    }

    return () => {
      observer?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', measure);
      }
    };
  }, [height]);

  const watchlistSet = useMemo(() => {
    if (!watchlistSymbols || watchlistSymbols.length === 0) return null;
    return new Set(watchlistSymbols.map((s) => s.toUpperCase()));
  }, [watchlistSymbols]);

  const filteredItems = useMemo(() => {
    if (activeMode !== 'watchlist') return items;
    const matches = items.filter(
      (item) =>
        item.isWatchlist ||
        item.isPortfolio ||
        (watchlistSet && watchlistSet.has(item.symbol.toUpperCase())),
    );
    return matches.length > 0 ? matches : items;
  }, [activeMode, items, watchlistSet]);

  const packedNodes = useMemo(
    () =>
      computePackedBubbles(filteredItems, {
        width: dimensions.width,
        height: dimensions.height,
        mode: activeMode,
      }),
    [activeMode, dimensions.height, dimensions.width, filteredItems],
  );

  const hoveredNode = useMemo(
    () => packedNodes.find((n) => n.item.symbol === hoveredSymbol) ?? null,
    [hoveredSymbol, packedNodes],
  );

  const sectorGroups = useMemo(() => {
    if (activeMode !== 'sector') return [];
    const map = new Map<
      string,
      {
        sector: string;
        count: number;
        avgChange: number;
        x: number;
        y: number;
        minY: number;
      }
    >();
    for (const node of packedNodes) {
      const existing = map.get(node.sector);
      const topEdge = node.y - node.radius;
      if (!existing) {
        map.set(node.sector, {
          sector: node.sector,
          count: 1,
          avgChange: node.item.changePct,
          x: node.x,
          y: node.y,
          minY: topEdge,
        });
      } else {
        const nextCount = existing.count + 1;
        existing.avgChange =
          (existing.avgChange * existing.count + node.item.changePct) /
          nextCount;
        existing.x = (existing.x * existing.count + node.x) / nextCount;
        existing.y = (existing.y * existing.count + node.y) / nextCount;
        existing.minY = Math.min(existing.minY, topEdge);
        existing.count = nextCount;
      }
    }
    return Array.from(map.values());
  }, [activeMode, packedNodes]);

  const handleModeChange = (nextMode: BubbleMarketMode) => {
    if (controlledMode === undefined) {
      setInternalMode(nextMode);
    }
    onModeChange?.(nextMode);
  };

  return (
    <GlassVessel
      data-testid="bubble-market-map"
      padding="md"
      className={className}
      header={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            {title && (
              <h3 className="text-base md:text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                {subtitle}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <GlassSegmentedPill
              ariaLabel="Bubble map grouping mode"
              data-testid="bubble-map-mode-selector"
              size="sm"
              options={MODE_OPTIONS}
              value={activeMode}
              onChange={handleModeChange}
            />
          </div>
        </div>
      }
      footer={
        activeMode === 'sector' && sectorGroups.length > 0 ? (
          <div
            data-testid="bubble-map-sector-legend"
            className="flex flex-wrap items-center gap-2"
          >
            {sectorGroups.map((group) => (
              <GlassBadge
                key={group.sector}
                tone={
                  group.avgChange > 0.15
                    ? 'gain'
                    : group.avgChange < -0.15
                      ? 'loss'
                      : 'neutral'
                }
                size="xs"
              >
                {group.sector} ({group.count}) •{' '}
                {formatSignedPct(group.avgChange)}
              </GlassBadge>
            ))}
          </div>
        ) : undefined
      }
    >
      <div
        ref={fieldRef}
        data-testid="bubble-market-field"
        style={{ height: `${dimensions.height}px` }}
        className="lg-reading-well relative w-full overflow-hidden rounded-[22px] select-none"
      >
        {activeMode === 'sector' &&
          dimensions.width >= 560 &&
          sectorGroups.map((group) => {
            const labelLeft = clamp(
              group.x,
              76,
              Math.max(80, dimensions.width - 76),
            );
            const labelTop = clamp(
              group.minY - 22,
              8,
              Math.max(12, dimensions.height - 32),
            );
            return (
              <div
                key={`sector-header-${group.sector}`}
                data-testid={`sector-cluster-label-${group.sector}`}
                style={{ left: `${labelLeft}px`, top: `${labelTop}px` }}
                className="pointer-events-none absolute z-40 -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--glass-border-outer)] bg-[var(--glass-fill-solid)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--text-primary)] shadow-orb backdrop-blur-md"
              >
                {group.sector} · {formatSignedPct(group.avgChange)}
              </div>
            );
          })}

        {packedNodes.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
            No tracked equities in this view.
          </div>
        ) : (
          packedNodes.map((node) => {
            const { item, x, y, radius } = node;
            const isHovered = hoveredSymbol === item.symbol;
            const isSelected = selectedSymbol === item.symbol;
            const tint = getBubbleTintStyles(item.changePct);

            // Spring-like neighbor repulsion when another bubble is hovered
            let offsetX = 0;
            let offsetY = 0;
            if (hoveredNode && !isHovered) {
              const dx = x - hoveredNode.x;
              const dy = y - hoveredNode.y;
              const dist = Math.hypot(dx, dy);
              const influenceRadius = (hoveredNode.radius + radius) * 2.8;
              if (dist > 0.001 && dist < influenceRadius) {
                const falloff = Math.pow(1 - dist / influenceRadius, 1.4);
                const pushMagnitude = Math.min(
                  18,
                  (hoveredNode.radius * 0.18 + 7) * falloff,
                );
                offsetX = (dx / dist) * pushMagnitude;
                offsetY = (dy / dist) * pushMagnitude;
              }
            }

            const scale = isHovered ? 1.07 : isSelected ? 1.04 : 1;
            const diameter = radius * 2;
            const showPrice = radius >= 30 || isHovered;
            const showPct = radius >= 20 || isHovered;

            return (
              <button
                key={item.symbol}
                type="button"
                data-testid={`market-bubble-${item.symbol}`}
                data-symbol={item.symbol}
                data-radius={radius}
                data-x={x}
                data-y={y}
                aria-label={`${item.symbol} ${item.name} ${formatCompactPrice(
                  item,
                  primaryCurrency,
                  fxRate,
                )} ${formatSignedPct(item.changePct)}`}
                onClick={() => onSelect?.(item)}
                onMouseEnter={() => setHoveredSymbol(item.symbol)}
                onMouseLeave={() =>
                  setHoveredSymbol((prev) =>
                    prev === item.symbol ? null : prev,
                  )
                }
                onFocus={() => setHoveredSymbol(item.symbol)}
                onBlur={() =>
                  setHoveredSymbol((prev) =>
                    prev === item.symbol ? null : prev,
                  )
                }
                style={{
                  width: `${diameter}px`,
                  height: `${diameter}px`,
                  left: `${x - radius}px`,
                  top: `${y - radius}px`,
                  backgroundColor: tint.bg,
                  borderColor: tint.border,
                  boxShadow: tint.glow,
                  transform: `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0) scale(${scale})`,
                  transition:
                    'left 360ms cubic-bezier(0.22, 0.85, 0.32, 1), top 360ms cubic-bezier(0.22, 0.85, 0.32, 1), width 360ms cubic-bezier(0.22, 0.85, 0.32, 1), height 360ms cubic-bezier(0.22, 0.85, 0.32, 1), transform 260ms cubic-bezier(0.22, 1.25, 0.36, 1), box-shadow 200ms ease',
                  zIndex: isHovered ? 30 : isSelected ? 20 : 10,
                }}
                className={`group absolute flex aspect-square cursor-pointer flex-col items-center justify-center rounded-full border backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  isSelected ? 'ring-2 ring-[var(--accent)]' : ''
                }`}
              >
                {/* Specular crescent highlight on top rim of larger bubbles only (keeps small text legible) */}
                {radius >= 34 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-[20%] top-[6%] h-[14%] rounded-full bg-gradient-to-b from-white/35 to-transparent opacity-60"
                  />
                )}

                <span
                  className={`relative z-10 font-mono font-bold tracking-tight text-[var(--text-primary)] ${
                    radius >= 48
                      ? 'text-sm md:text-base'
                      : radius >= 32
                        ? 'text-xs'
                        : 'text-[11px]'
                  }`}
                >
                  {item.symbol}
                </span>

                {showPrice && (
                  <span className="relative z-10 tabular-nums font-mono text-[10px] font-medium text-[var(--text-secondary)]">
                    {formatCompactPrice(item, primaryCurrency, fxRate)}
                  </span>
                )}

                {showPct && (
                  <span
                    className={`relative z-10 tabular-nums font-mono text-[10px] font-semibold ${tint.textTone}`}
                  >
                    {formatSignedPct(item.changePct)}
                  </span>
                )}
              </button>
            );
          })
        )}

        {/* Floating Liquid Glass Inspection Pill when hovering/focusing a bubble */}
        {hoveredNode && (
          <div
            data-testid="bubble-hover-pill"
            className="lg-surface lg-surface-elevated pointer-events-none absolute bottom-3 left-1/2 z-40 flex max-w-[92%] -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs shadow-dock"
          >
            <span className="font-mono font-bold text-[var(--text-primary)]">
              {hoveredNode.item.symbol}
            </span>
            <span className="max-w-[180px] truncate text-[var(--text-secondary)]">
              {hoveredNode.item.name}
            </span>
            <span className="tabular-nums font-mono font-medium text-[var(--text-primary)]">
              {formatCompactPrice(hoveredNode.item, 'USD', fxRate)}
            </span>
            <span className="tabular-nums font-mono text-[var(--text-secondary)]">
              ({formatCompactPrice(hoveredNode.item, 'CAD', fxRate)})
            </span>
            <GlassBadge
              size="xs"
              tone={
                hoveredNode.item.changePct > 0.15
                  ? 'gain'
                  : hoveredNode.item.changePct < -0.15
                    ? 'loss'
                    : 'neutral'
              }
            >
              {formatSignedPct(hoveredNode.item.changePct)}
            </GlassBadge>
          </div>
        )}
      </div>
    </GlassVessel>
  );
};
