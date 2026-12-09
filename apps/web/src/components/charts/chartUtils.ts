import React, { useEffect, useRef, useState } from 'react';
import type { CurrencyCode } from '@meridian/shared';
import { uxRadius, uxSurface } from '../../design-system';
import { formatCurrency, formatDateShort } from '../../lib/format';

export interface Point2D {
  x: number;
  y: number;
}

export interface TreemapItem<T = unknown> {
  id: string;
  value: number;
  data: T;
}

export interface TreemapRect<T = unknown> {
  id: string;
  value: number;
  data: T;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Observe an element's width via ResizeObserver, falling back cleanly in SSR/jsdom.
 */
export function useContainerWidth(
  ref: React.RefObject<HTMLElement | null>,
  fallbackWidth = 760,
): number {
  const [width, setWidth] = useState<number>(fallbackWidth);
  const observedElRef = useRef<HTMLElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (el === observedElRef.current) return;

    observerRef.current?.disconnect();
    observerRef.current = null;
    observedElRef.current = el;

    if (!el) return;

    const measure = () => {
      const next = el.clientWidth || el.getBoundingClientRect().width;
      if (Number.isFinite(next) && next > 0) {
        setWidth(Math.round(next));
      }
    };

    measure();

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const next = entry.contentRect.width;
        if (Number.isFinite(next) && next > 0) {
          setWidth(Math.round(next));
        }
      }
    });

    observer.observe(el);
    observerRef.current = observer;
  });

  useEffect(() => {
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      observedElRef.current = null;
    };
  }, []);

  return width;
}

/**
 * Detect user's prefers-reduced-motion preference safely across browser and jsdom.
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  return reduced;
}

/**
 * Linear scale mapper guarding zero-span domains.
 */
export function scaleLinear(
  value: number,
  domainMin: number,
  domainMax: number,
  rangeMin: number,
  rangeMax: number,
): number {
  if (!Number.isFinite(value)) return rangeMin;
  const span = domainMax - domainMin;
  if (!Number.isFinite(span) || Math.abs(span) < 1e-12) {
    return (rangeMin + rangeMax) / 2;
  }
  const ratio = (value - domainMin) / span;
  return rangeMin + ratio * (rangeMax - rangeMin);
}

/**
 * Compute evenly spaced, human-readable axis ticks for [min, max].
 */
export function computeNiceTicks(
  min: number,
  max: number,
  targetCount = 5,
): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);

  if (Math.abs(hi - lo) < 1e-9) {
    const pad = Math.abs(lo) > 1 ? Math.abs(lo) * 0.02 : 1;
    lo -= pad;
    hi += pad;
  }

  const rawStep = (hi - lo) / Math.max(1, targetCount - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;

  let niceNormalized = 1;
  if (normalized <= 1) niceNormalized = 1;
  else if (normalized <= 2) niceNormalized = 2;
  else if (normalized <= 2.5) niceNormalized = 2.5;
  else if (normalized <= 5) niceNormalized = 5;
  else niceNormalized = 10;

  const step = niceNormalized * magnitude;
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;

  const ticks: number[] = [];
  const maxIterations = 24;
  for (let i = 0; i <= maxIterations; i++) {
    const val = start + i * step;
    ticks.push(Number(val.toPrecision(10)));
    if (val >= end - step * 1e-6) break;
  }
  return ticks.length >= 2 ? ticks : [lo, hi];
}

/**
 * Build an SVG line path string from 2D points.
 */
export function buildPolylinePath(points: ReadonlyArray<Point2D>): string {
  if (points.length === 0) return '';
  let d = '';
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const cmd = d.length === 0 ? 'M' : 'L';
    d += `${cmd}${p.x.toFixed(2)},${p.y.toFixed(2)} `;
  }
  return d.trim();
}

/**
 * Build a closed SVG area path descending to baselineY.
 */
export function buildAreaPath(
  points: ReadonlyArray<Point2D>,
  baselineY: number,
): string {
  const valid = points.filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
  );
  if (valid.length < 2) return '';
  const line = buildPolylinePath(valid);
  const last = valid[valid.length - 1];
  const first = valid[0];
  return `${line} L${last.x.toFixed(2)},${baselineY.toFixed(2)} L${first.x.toFixed(2)},${baselineY.toFixed(2)} Z`;
}

/**
 * Build a closed band path between upper and lower edges.
 */
export function buildBandPath(
  upper: ReadonlyArray<Point2D>,
  lower: ReadonlyArray<Point2D>,
): string {
  const validUpper = upper.filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
  );
  const validLower = lower.filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
  );
  if (validUpper.length < 2 || validLower.length < 2) return '';

  const top = buildPolylinePath(validUpper);
  const bottomParts: string[] = [];
  for (let i = validLower.length - 1; i >= 0; i--) {
    const p = validLower[i];
    bottomParts.push(`L${p.x.toFixed(2)},${p.y.toFixed(2)}`);
  }
  return `${top} ${bottomParts.join(' ')} Z`;
}

/**
 * Squarified treemap layout helper for institutional fund concentration views.
 */
export function squarifyTreemap<T>(
  items: ReadonlyArray<TreemapItem<T>>,
  x: number,
  y: number,
  width: number,
  height: number,
): Array<TreemapRect<T>> {
  if (width <= 0 || height <= 0 || items.length === 0) return [];

  const sanitized = items
    .map((item) => ({
      ...item,
      value: Number.isFinite(item.value) && item.value > 0 ? item.value : 0.01,
    }))
    .sort((a, b) => b.value - a.value);

  const totalValue = sanitized.reduce((sum, item) => sum + item.value, 0);
  if (totalValue <= 0) return [];

  const totalArea = width * height;
  const scaled = sanitized.map((item) => ({
    ...item,
    area: (item.value / totalValue) * totalArea,
  }));

  const results: Array<TreemapRect<T>> = [];

  function worstAspect(
    row: ReadonlyArray<{ area: number }>,
    shortSide: number,
  ): number {
    if (row.length === 0 || shortSide <= 0) return Infinity;
    let sum = 0;
    let minArea = Infinity;
    let maxArea = 0;
    for (const item of row) {
      sum += item.area;
      if (item.area < minArea) minArea = item.area;
      if (item.area > maxArea) maxArea = item.area;
    }
    const s2 = shortSide * shortSide;
    const sum2 = sum * sum;
    return Math.max((s2 * maxArea) / sum2, sum2 / (s2 * minArea));
  }

  let rx = x;
  let ry = y;
  let rw = width;
  let rh = height;
  const remaining = [...scaled];

  while (remaining.length > 0) {
    const horizontalCut = rw >= rh;
    const shortSide = Math.max(1, Math.min(rw, rh));
    const row: typeof scaled = [];

    while (remaining.length > 0) {
      const candidate = remaining[0];
      const nextRow = [...row, candidate];
      if (
        row.length === 0 ||
        worstAspect(nextRow, shortSide) <= worstAspect(row, shortSide)
      ) {
        row.push(candidate);
        remaining.shift();
      } else {
        break;
      }
    }

    const rowArea = row.reduce((sum, r) => sum + r.area, 0);
    if (horizontalCut) {
      const stripWidth = rh > 0 ? rowArea / rh : rw;
      let cy = ry;
      for (const item of row) {
        const rectHeight =
          stripWidth > 0 ? item.area / stripWidth : rh / row.length;
        results.push({
          id: item.id,
          value: item.value,
          data: item.data,
          x: rx,
          y: cy,
          width: Math.max(0, stripWidth),
          height: Math.max(0, rectHeight),
        });
        cy += rectHeight;
      }
      rx += stripWidth;
      rw = Math.max(0, rw - stripWidth);
    } else {
      const stripHeight = rw > 0 ? rowArea / rw : rh;
      let cx = rx;
      for (const item of row) {
        const rectWidth =
          stripHeight > 0 ? item.area / stripHeight : rw / row.length;
        results.push({
          id: item.id,
          value: item.value,
          data: item.data,
          x: cx,
          y: ry,
          width: Math.max(0, rectWidth),
          height: Math.max(0, stripHeight),
        });
        cx += rectWidth;
      }
      ry += stripHeight;
      rh = Math.max(0, rh - stripHeight);
    }
  }

  return results;
}

export function formatAxisMoney(
  amountUsd: number,
  currency: CurrencyCode,
  fxRate: number | null | undefined,
): string {
  if (!Number.isFinite(amountUsd)) {
    return '—';
  }
  if (currency === 'CAD') {
    if (typeof fxRate !== 'number' || !Number.isFinite(fxRate) || fxRate <= 0) {
      return '—';
    }
    const converted = amountUsd * fxRate;
    const abs = Math.abs(converted);
    return formatCurrency(converted, 'CAD', {
      decimals: abs >= 1000 ? 0 : abs >= 100 ? 1 : 2,
    });
  }
  const abs = Math.abs(amountUsd);
  return formatCurrency(amountUsd, 'USD', {
    decimals: abs >= 1000 ? 0 : abs >= 100 ? 1 : 2,
  });
}

export function formatAxisDate(
  dateStr: string,
  includeTime = false,
  includeDateWithTime = false,
): string {
  const parsed = Date.parse(dateStr);
  if (!Number.isFinite(parsed)) return dateStr;
  const d = new Date(parsed);
  if (includeTime) {
    const timePart = d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    if (includeDateWithTime) {
      const datePart = d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });
      return `${datePart} ${timePart}`;
    }
    return timePart;
  }
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function formatLongDate(dateStr: string): string {
  return formatDateShort(dateStr);
}

export const TABULAR_STYLE: React.CSSProperties = {
  fontVariantNumeric: 'tabular-nums lining-nums',
  fontFeatureSettings: "'tnum' 1, 'lnum' 1",
};

export const SURFACE_CARD_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--glass-fill)',
  borderColor: 'var(--glass-border-outer)',
  color: 'var(--text-primary)',
  borderRadius: 'var(--radius-vessel)',
};

export const ELEVATED_CARD_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--glass-fill-elevated)',
  borderColor: 'var(--glass-border-outer)',
  color: 'var(--text-primary)',
  borderRadius: 'var(--radius-well)',
};

export function ChartSkeleton({
  height = 320,
  label = 'Loading chart data...',
}: {
  height?: number;
  label?: string;
}): React.ReactElement {
  return React.createElement(
    'div',
    {
      className: uxSurface({
        tier: 'card',
        radius: 'card',
        padding: 'md',
        border: 'hairline',
      }),
      role: 'status',
      'aria-label': label,
    },
    React.createElement(
      'div',
      { className: 'mb-4 flex items-center justify-between gap-3' },
      React.createElement('div', {
        className: `h-5 w-48 skeleton-shimmer ${uxRadius('pill')}`,
      }),
      React.createElement('div', {
        className: `h-7 w-64 skeleton-shimmer ${uxRadius('pill')}`,
      }),
    ),
    React.createElement('div', {
      className: `w-full skeleton-shimmer ${uxRadius('nested')}`,
      style: {
        height,
      },
    }),
  );
}
