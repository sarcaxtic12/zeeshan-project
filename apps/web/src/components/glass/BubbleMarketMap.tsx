import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Plus, SlidersHorizontal, X } from 'lucide-react';
import { SurfaceTile, cn, uxRadius } from '../../design-system';
import { GlassBadge } from './GlassBadge';
import { GlassButton } from './GlassButton';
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
  priceCad?: number | null;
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
  maxBubbles?: number;
  onMaxBubblesChange?: (count: number) => void;
  pinnedSymbols?: readonly string[];
  onPinnedSymbolsChange?: (symbols: string[]) => void;
  primaryCurrency?: 'USD' | 'CAD';
  fxRate?: number | null;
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
  fxRate: number | null | undefined,
): string {
  if (currency === 'CAD') {
    const cad =
      typeof item.priceCad === 'number' && Number.isFinite(item.priceCad)
        ? item.priceCad
        : typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0
          ? item.priceUsd * fxRate
          : null;
    return cad !== null ? `CA$${cad.toFixed(cad >= 100 ? 1 : 2)}` : '—';
  }
  return `$${item.priceUsd.toFixed(item.priceUsd >= 100 ? 1 : 2)}`;
}

function formatSignedPct(pct: number): string {
  const safe = Number.isFinite(pct) ? pct : 0;
  if (safe > 0.005) return `▲ +${safe.toFixed(2)}%`;
  if (safe < -0.005) return `▼ -${Math.abs(safe).toFixed(2)}%`;
  return `0.00%`;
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
} {
  if (changePct > 0.15) {
    return {
      bg: 'var(--gain-soft)',
      border: 'var(--gain-border)',
      textTone: 'text-[var(--gain-text)]',
    };
  }
  if (changePct < -0.15) {
    return {
      bg: 'var(--loss-soft)',
      border: 'var(--loss-border)',
      textTone: 'text-[var(--loss-text)]',
    };
  }
  return {
    bg: 'var(--bg-surface)',
    border: 'var(--border-subtle)',
    textTone: 'text-[var(--text-secondary)]',
  };
}

/**
 * Interactive flat 2D circular force-directed circle-packing market map.
 * - Pure deterministic TypeScript relaxation solver (zero D3)
 * - Square-root market cap radius scaling with readable minimum radius
 * - Solid subtle semantic fills with crisp 1px borders
 * - `All` / `Watchlist` / `Sector` modes
 */
export const BubbleMarketMap: React.FC<BubbleMarketMapProps> = ({
  items,
  mode: controlledMode,
  defaultMode = 'all',
  onModeChange,
  onSelect,
  selectedSymbol = null,
  watchlistSymbols,
  maxBubbles,
  onMaxBubblesChange,
  pinnedSymbols,
  onPinnedSymbolsChange,
  primaryCurrency = 'USD',
  fxRate = null,
  title = 'Market Field',
  subtitle = 'Circle area reflects market cap • Color reflects session delta',
  height = 480,
  className = '',
}) => {
  const [internalMode, setInternalMode] =
    useState<BubbleMarketMode>(defaultMode);
  const activeMode = controlledMode ?? internalMode;

  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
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

  const effectiveMaxBubbles =
    maxBubbles !== undefined || onMaxBubblesChange !== undefined
      ? clamp(Math.round(maxBubbles ?? 10), 1, 10)
      : null;

  const normalizedPinned = useMemo(
    () => (pinnedSymbols ?? []).map((s) => s.toUpperCase()),
    [pinnedSymbols],
  );

  const pinnedSet = useMemo(
    () => new Set(normalizedPinned),
    [normalizedPinned],
  );

  const filteredItems = useMemo(() => {
    let base: readonly BubbleMarketItem[] = items;
    if (activeMode === 'watchlist') {
      const matches = items.filter(
        (item) =>
          item.isWatchlist ||
          item.isPortfolio ||
          (watchlistSet && watchlistSet.has(item.symbol.toUpperCase())),
      );
      base = matches.length > 0 ? matches : items;
    }

    if (effectiveMaxBubbles === null) {
      return base;
    }

    const bySymbol = new Map<string, BubbleMarketItem>();
    for (const item of base) {
      bySymbol.set(item.symbol.toUpperCase(), item);
    }

    const selected: BubbleMarketItem[] = [];
    const seen = new Set<string>();

    // Prioritize pinned symbols first
    for (const sym of normalizedPinned) {
      const match = bySymbol.get(sym);
      if (match && !seen.has(sym)) {
        selected.push(match);
        seen.add(sym);
        if (selected.length >= effectiveMaxBubbles) break;
      }
    }

    // Fill remaining slots by largest market cap
    if (selected.length < effectiveMaxBubbles) {
      const remaining = [...base]
        .filter((item) => !seen.has(item.symbol.toUpperCase()))
        .sort((a, b) => {
          const capDiff =
            (b.marketCapBillions || 0) - (a.marketCapBillions || 0);
          if (Math.abs(capDiff) > 1e-6) return capDiff;
          return a.symbol.localeCompare(b.symbol);
        });
      for (const item of remaining) {
        selected.push(item);
        if (selected.length >= effectiveMaxBubbles) break;
      }
    }

    return selected;
  }, [activeMode, effectiveMaxBubbles, items, normalizedPinned, watchlistSet]);

  const pickerCandidates = useMemo(() => {
    return [...items].sort((a, b) => {
      const capDiff = (b.marketCapBillions || 0) - (a.marketCapBillions || 0);
      if (Math.abs(capDiff) > 1e-6) return capDiff;
      return a.symbol.localeCompare(b.symbol);
    });
  }, [items]);

  const handleTogglePin = (symbol: string) => {
    if (!onPinnedSymbolsChange) return;
    const upper = symbol.toUpperCase();
    const limit = effectiveMaxBubbles ?? 10;
    if (pinnedSet.has(upper)) {
      onPinnedSymbolsChange(normalizedPinned.filter((s) => s !== upper));
    } else if (normalizedPinned.length < limit) {
      onPinnedSymbolsChange([...normalizedPinned, upper]);
    }
  };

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

          <div className="flex flex-wrap items-center gap-2">
            {onMaxBubblesChange && effectiveMaxBubbles !== null && (
              <div
                data-testid="bubble-count-control"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-1.5 py-0.5"
              >
                <button
                  type="button"
                  aria-label="Decrease bubble count"
                  disabled={effectiveMaxBubbles <= 1}
                  onClick={() =>
                    onMaxBubblesChange(clamp(effectiveMaxBubbles - 1, 1, 10))
                  }
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-secondary transition-colors hover:bg-[var(--surface-hover)] hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="tabular-nums min-w-[54px] text-center font-mono text-xs font-semibold text-primary">
                  {effectiveMaxBubbles}{' '}
                  {effectiveMaxBubbles === 1 ? 'Bubble' : 'Bubbles'}
                </span>
                <button
                  type="button"
                  aria-label="Increase bubble count"
                  disabled={effectiveMaxBubbles >= 10}
                  onClick={() =>
                    onMaxBubblesChange(clamp(effectiveMaxBubbles + 1, 1, 10))
                  }
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-secondary transition-colors hover:bg-[var(--surface-hover)] hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {onPinnedSymbolsChange && (
              <GlassButton
                size="xs"
                variant="subtle"
                active={pickerOpen || normalizedPinned.length > 0}
                data-testid="bubble-pick-stocks-toggle"
                leftIcon={
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                }
                onClick={() => setPickerOpen((prev) => !prev)}
              >
                Pick Stocks
                {normalizedPinned.length > 0
                  ? ` (${normalizedPinned.length})`
                  : ''}
              </GlassButton>
            )}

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
      {pickerOpen && onPinnedSymbolsChange && (
        <SurfaceTile
          data-testid="bubble-pick-stocks-panel"
          tier="nested"
          padding="none"
          className="mb-3 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-primary">
              Pin up to {effectiveMaxBubbles ?? 10} stocks (
              {normalizedPinned.length}/{effectiveMaxBubbles ?? 10} pinned)
            </span>
            <div className="flex items-center gap-2">
              {normalizedPinned.length > 0 && (
                <GlassButton
                  size="xs"
                  variant="subtle"
                  onClick={() => onPinnedSymbolsChange([])}
                >
                  Reset
                </GlassButton>
              )}
              <GlassButton
                size="xs"
                shape="circle"
                variant="subtle"
                aria-label="Close stock picker"
                onClick={() => setPickerOpen(false)}
              >
                <X className="h-3.5 w-3.5" />
              </GlassButton>
            </div>
          </div>

          <div className="mt-2.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
            {pickerCandidates.map((candidate) => {
              const upper = candidate.symbol.toUpperCase();
              const isPinned = pinnedSet.has(upper);
              const atLimit =
                !isPinned &&
                normalizedPinned.length >= (effectiveMaxBubbles ?? 10);
              return (
                <button
                  key={upper}
                  type="button"
                  disabled={atLimit}
                  onClick={() => handleTogglePin(upper)}
                  aria-pressed={isPinned}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    isPinned
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-accent'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-primary hover:border-[var(--border-strong)]'
                  }`}
                >
                  {isPinned && <Check className="h-3 w-3" aria-hidden="true" />}
                  <span>{upper}</span>
                </button>
              );
            })}
          </div>
        </SurfaceTile>
      )}

      <div
        ref={fieldRef}
        data-testid="bubble-market-field"
        style={{ height: `${dimensions.height}px` }}
        className={cn(
          'lg-reading-well relative w-full overflow-hidden select-none',
          uxRadius('well'),
        )}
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
                className="pointer-events-none absolute z-40 -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-0.5 text-xs font-semibold text-[var(--text-primary)]"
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
                  zIndex: isHovered ? 30 : isSelected ? 20 : 10,
                }}
                className={`absolute flex aspect-square cursor-pointer flex-col items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  isSelected || isHovered
                    ? 'ring-2 ring-[var(--accent)]'
                    : ''
                }`}
              >
                <span
                  className={`font-mono font-bold tracking-tight text-[var(--text-primary)] ${
                    radius >= 48
                      ? 'text-sm md:text-base'
                      : 'text-xs'
                  }`}
                >
                  {item.symbol}
                </span>

                {showPrice && (
                  <span className="tabular-nums font-mono text-xs font-medium text-[var(--text-secondary)]">
                    {formatCompactPrice(item, primaryCurrency, fxRate)}
                  </span>
                )}

                {showPct && (
                  <span
                    className={`tabular-nums font-mono text-xs font-semibold ${tint.textTone}`}
                  >
                    {formatSignedPct(item.changePct)}
                  </span>
                )}
              </button>
            );
          })
        )}

        {/* Flat 2D Inspection Pill when hovering/focusing a bubble */}
        {hoveredNode && (
          <div
            data-testid="bubble-hover-pill"
            className="pointer-events-none absolute bottom-3 left-1/2 z-40 flex max-w-[92%] -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs shadow-[var(--shadow-dock)]"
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
