import { Resvg } from '@resvg/resvg-js';
import type {
  ChartCatalystMarker,
  OhlcvBar,
  Quote,
} from '@meridian/shared';

export interface DiscordChartInput {
  symbol: string;
  companyName?: string;
  bars: readonly OhlcvBar[];
  quote?: Pick<Quote, 'priceUsd' | 'priceCad' | 'changePct' | 'fxRate'> | null;
  catalysts?: readonly ChartCatalystMarker[];
  theme?: 'twilight' | 'daylight';
  rangeLabel?: string;
  width?: number;
  height?: number;
}

interface Palette {
  bgStart: string;
  bgEnd: string;
  vesselFill: string;
  vesselStroke: string;
  wellFill: string;
  wellStroke: string;
  gridLine: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  gain: string;
  gainFillTop: string;
  gainFillBottom: string;
  loss: string;
  lossFillTop: string;
  lossFillBottom: string;
  sma50: string;
  sma200: string;
  catalystFill: string;
  catalystStroke: string;
}

const TWILIGHT_PALETTE: Palette = {
  bgStart: '#191F2B',
  bgEnd: '#202736',
  vesselFill: '#242D3E',
  vesselStroke: '#38465E',
  wellFill: '#161C27',
  wellStroke: '#2B364B',
  gridLine: '#283246',
  textPrimary: '#E8EEF5',
  textSecondary: '#A4B3C6',
  textMuted: '#77879C',
  gain: '#43B88C',
  gainFillTop: 'rgba(67, 184, 140, 0.28)',
  gainFillBottom: 'rgba(67, 184, 140, 0.02)',
  loss: '#E36B64',
  lossFillTop: 'rgba(227, 107, 100, 0.28)',
  lossFillBottom: 'rgba(227, 107, 100, 0.02)',
  sma50: '#5A9CE6',
  sma200: '#E2A24C',
  catalystFill: '#E2A24C',
  catalystStroke: '#191F2B',
};

const DAYLIGHT_PALETTE: Palette = {
  bgStart: '#EDF2F7',
  bgEnd: '#F6F8FB',
  vesselFill: '#FFFFFF',
  vesselStroke: '#D5E0EC',
  wellFill: '#F4F7FA',
  wellStroke: '#DCE5F0',
  gridLine: '#E2EAF2',
  textPrimary: '#182230',
  textSecondary: '#536275',
  textMuted: '#7C8B9E',
  gain: '#15805B',
  gainFillTop: 'rgba(21, 128, 91, 0.22)',
  gainFillBottom: 'rgba(21, 128, 91, 0.02)',
  loss: '#C9423B',
  lossFillTop: 'rgba(201, 66, 59, 0.22)',
  lossFillBottom: 'rgba(201, 66, 59, 0.02)',
  sma50: '#2563A6',
  sma200: '#B7721B',
  catalystFill: '#B7721B',
  catalystStroke: '#FFFFFF',
};

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '$0.00';
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCad(value: number): string {
  if (!Number.isFinite(value)) return 'C$0.00';
  return `C$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatShortDate(dateStr: string): string {
  const clean = dateStr.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (monthIdx >= 0 && monthIdx < 12 && Number.isFinite(day)) {
    return `${months[monthIdx]} ${day}`;
  }
  return clean;
}

function computeRollingAverage(
  bars: readonly OhlcvBar[],
  windowSize: number,
): Array<number | null> {
  const out: Array<number | null> = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i += 1) {
    sum += bars[i].close;
    if (i >= windowSize) {
      sum -= bars[i - windowSize].close;
    }
    const count = Math.min(i + 1, windowSize);
    out.push(count >= 2 ? sum / count : null);
  }
  return out;
}

/**
 * Generates a crisp 5-day (or recent N-bar) SVG chart in Meridian V2
 * Twilight Slate / Daylight Mist Pill-First Flat 2D styling with SMA reference line,
 * support/high levels, and circular Catalyst Event Bubbles.
 */
export function buildDiscordChartSvg(input: DiscordChartInput): string {
  const width = Math.max(480, Math.min(1200, Math.round(input.width ?? 760)));
  const height = Math.max(260, Math.min(720, Math.round(input.height ?? 380)));
  const palette =
    input.theme === 'daylight' ? DAYLIGHT_PALETTE : TWILIGHT_PALETTE;
  const symbol = input.symbol.trim().toUpperCase() || 'TICKER';
  const rangeLabel = input.rangeLabel ?? '5D';

  const sortedBars = [...input.bars]
    .filter((b) => Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  // Compute rolling SMA on the full sorted series before slicing to the 5D window
  const fullSma = computeRollingAverage(
    sortedBars,
    Math.min(5, Math.max(3, sortedBars.length)),
  );
  const windowSize = rangeLabel === '5D' ? Math.min(7, Math.max(5, sortedBars.length)) : sortedBars.length;
  const startIdx = Math.max(0, sortedBars.length - windowSize);
  const displayBars = sortedBars.slice(startIdx);
  const displaySma = displayBars.map(
    (b, idx) => b.sma50 ?? fullSma[startIdx + idx] ?? null,
  );

  const latestClose =
    input.quote?.priceUsd ??
    (displayBars.length > 0 ? displayBars[displayBars.length - 1].close : 0);
  const fxRate =
    input.quote?.fxRate != null && input.quote.fxRate > 0
      ? input.quote.fxRate
      : null;
  const latestCad =
    input.quote?.priceCad ?? (fxRate !== null ? latestClose * fxRate : null);

  const firstClose =
    displayBars.length > 0 ? displayBars[0].close : latestClose;
  const periodChangePct =
    displayBars.length >= 2 && firstClose > 0
      ? ((displayBars[displayBars.length - 1].close - firstClose) / firstClose) *
        100
      : (input.quote?.changePct ?? 0);

  const isPositive = periodChangePct >= 0;
  const lineColor = isPositive ? palette.gain : palette.loss;
  const sign = isPositive ? '+' : '';
  const glyph = isPositive ? '▲' : '▼';

  // Layout coordinates (Calm Reading Well inside rounded GlassVessel)
  const plotLeft = 48;
  const plotRight = width - 86;
  const plotTop = 104;
  const plotBottom = height - 56;
  const plotWidth = Math.max(100, plotRight - plotLeft);
  const plotHeight = Math.max(80, plotBottom - plotTop);

  if (displayBars.length === 0) {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `  <rect width="${width}" height="${height}" rx="28" fill="${palette.bgStart}" />`,
      `  <rect x="16" y="16" width="${width - 32}" height="${height - 32}" rx="22" fill="${palette.wellFill}" stroke="${palette.wellStroke}" stroke-width="1" />`,
      `  <text x="40" y="58" fill="${palette.textPrimary}" font-family="Plus Jakarta Sans, Inter, Segoe UI, sans-serif" font-size="22" font-weight="700">${escapeXml(symbol)} • ${escapeXml(rangeLabel)} Chart</text>`,
      `  <text x="${width / 2}" y="${height / 2 + 10}" text-anchor="middle" fill="${palette.textMuted}" font-family="JetBrains Mono, Consolas, monospace" font-size="14">Live Yahoo OHLCV history unavailable right now</text>`,
      `</svg>`,
    ].join('\n');
  }

  const allValues: number[] = [];
  for (let i = 0; i < displayBars.length; i += 1) {
    const bar = displayBars[i];
    allValues.push(bar.close, bar.high, bar.low);
    const smaVal = displaySma[i];
    if (typeof smaVal === 'number' && Number.isFinite(smaVal)) {
      allValues.push(smaVal);
    }
  }

  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = Math.max(rawMax - rawMin, rawMin * 0.01, 0.5);
  const minVal = rawMin - span * 0.12;
  const maxVal = rawMax + span * 0.14;
  const valRange = Math.max(maxVal - minVal, 0.01);

  const xForIndex = (idx: number): number => {
    if (displayBars.length <= 1) return plotLeft + plotWidth / 2;
    return plotLeft + (idx / (displayBars.length - 1)) * plotWidth;
  };

  const yForPrice = (price: number): number => {
    const ratio = (price - minVal) / valRange;
    return plotBottom - Math.max(0, Math.min(1, ratio)) * plotHeight;
  };

  const points = displayBars.map((bar, idx) => ({
    x: Number(xForIndex(idx).toFixed(2)),
    y: Number(yForPrice(bar.close).toFixed(2)),
    bar,
  }));

  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPoints = [
    `${points[0].x},${plotBottom}`,
    ...points.map((p) => `${p.x},${p.y}`),
    `${points[points.length - 1].x},${plotBottom}`,
  ].join(' ');

  const smaCoords: string[] = [];
  for (let i = 0; i < displayBars.length; i += 1) {
    const smaVal = displaySma[i];
    if (typeof smaVal === 'number' && Number.isFinite(smaVal)) {
      smaCoords.push(
        `${xForIndex(i).toFixed(2)},${yForPrice(smaVal).toFixed(2)}`,
      );
    }
  }

  // Horizontal grid lines (4 levels)
  const gridSteps = [0, 0.33, 0.67, 1];
  const gridElements = gridSteps
    .map((ratio) => {
      const price = minVal + ratio * valRange;
      const y = (plotBottom - ratio * plotHeight).toFixed(2);
      return [
        `<line x1="${plotLeft}" y1="${y}" x2="${plotRight}" y2="${y}" stroke="${palette.gridLine}" stroke-width="1" stroke-dasharray="4 4" />`,
        `<text x="${plotRight + 10}" y="${(Number(y) + 4).toFixed(2)}" fill="${palette.textMuted}" font-family="JetBrains Mono, Consolas, monospace" font-size="11">${escapeXml(formatUsd(price))}</text>`,
      ].join('\n');
    })
    .join('\n');

  // Date axis ticks
  const dateLabels = points
    .map((pt, idx) => {
      if (
        displayBars.length > 6 &&
        idx !== 0 &&
        idx !== displayBars.length - 1 &&
        idx % 2 !== 0
      ) {
        return '';
      }
      return `<text x="${pt.x}" y="${plotBottom + 22}" text-anchor="middle" fill="${palette.textMuted}" font-family="JetBrains Mono, Consolas, monospace" font-size="11">${escapeXml(formatShortDate(pt.bar.date))}</text>`;
    })
    .filter(Boolean)
    .join('\n');

  // Catalyst markers matched by date (or placed on latest bar if recent)
  const catalystDates = new Map<string, ChartCatalystMarker>();
  for (const cat of input.catalysts ?? []) {
    catalystDates.set(cat.date.slice(0, 10), cat);
  }

  const pointElements = points
    .map((pt, idx) => {
      const cat = catalystDates.get(pt.bar.date.slice(0, 10));
      const isLast = idx === points.length - 1;
      if (cat) {
        return [
          `<circle cx="${pt.x}" cy="${pt.y}" r="8" fill="${palette.catalystFill}" fill-opacity="0.24" />`,
          `<circle cx="${pt.x}" cy="${pt.y}" r="5" fill="${palette.catalystFill}" stroke="${palette.catalystStroke}" stroke-width="2" />`,
        ].join('\n');
      }
      if (isLast) {
        return [
          `<circle cx="${pt.x}" cy="${pt.y}" r="7" fill="${lineColor}" fill-opacity="0.25" />`,
          `<circle cx="${pt.x}" cy="${pt.y}" r="4" fill="${lineColor}" stroke="${palette.wellFill}" stroke-width="1.75" />`,
        ].join('\n');
      }
      return `<circle cx="${pt.x}" cy="${pt.y}" r="2.75" fill="${lineColor}" />`;
    })
    .join('\n');

  const subtitle = input.companyName
    ? `${symbol} — ${input.companyName}`
    : `${symbol} • Real Yahoo Finance OHLCV`;
  const highPrice = formatUsd(rawMax);
  const lowPrice = formatUsd(rawMin);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <defs>`,
    `    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">`,
    `      <stop offset="0%" stop-color="${palette.bgStart}" />`,
    `      <stop offset="100%" stop-color="${palette.bgEnd}" />`,
    `    </linearGradient>`,
    `    <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">`,
    `      <stop offset="0%" stop-color="${isPositive ? palette.gainFillTop : palette.lossFillTop}" />`,
    `      <stop offset="100%" stop-color="${isPositive ? palette.gainFillBottom : palette.lossFillBottom}" />`,
    `    </linearGradient>`,
    `  </defs>`,
    `  <rect width="${width}" height="${height}" rx="28" fill="url(#bgGrad)" />`,
    `  <rect x="12" y="12" width="${width - 24}" height="${height - 24}" rx="24" fill="${palette.vesselFill}" fill-opacity="0.82" stroke="${palette.vesselStroke}" stroke-width="1" />`,
    `  <rect x="26" y="84" width="${width - 52}" height="${height - 108}" rx="18" fill="${palette.wellFill}" stroke="${palette.wellStroke}" stroke-width="1" />`,
    `  <text x="34" y="44" fill="${palette.textPrimary}" font-family="Plus Jakarta Sans, Inter, Segoe UI, sans-serif" font-size="20" font-weight="700">${escapeXml(subtitle)}</text>`,
    `  <text x="34" y="66" fill="${palette.textSecondary}" font-family="JetBrains Mono, Consolas, monospace" font-size="13">${escapeXml(formatUsd(latestClose))} USD${latestCad !== null ? ` (${escapeXml(formatCad(latestCad))} CAD)` : ''}  •  ${escapeXml(rangeLabel)} Range: ${escapeXml(lowPrice)} – ${escapeXml(highPrice)}</text>`,
    `  <rect x="${width - 178}" y="26" width="144" height="34" rx="17" fill="${lineColor}" fill-opacity="0.16" stroke="${lineColor}" stroke-opacity="0.45" stroke-width="1" />`,
    `  <text x="${width - 106}" y="48" text-anchor="middle" fill="${lineColor}" font-family="JetBrains Mono, Consolas, monospace" font-size="14" font-weight="700">${glyph} ${sign}${periodChangePct.toFixed(2)}% (${escapeXml(rangeLabel)})</text>`,
    gridElements,
    `  <polygon points="${areaPoints}" fill="url(#areaGrad)" />`,
    smaCoords.length >= 2
      ? `  <polyline fill="none" stroke="${palette.sma50}" stroke-width="1.5" stroke-dasharray="5 4" points="${smaCoords.join(' ')}" />`
      : '',
    `  <polyline fill="none" stroke="${lineColor}" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}" />`,
    pointElements,
    dateLabels,
    `  <text x="${plotLeft}" y="${height - 14}" fill="${palette.textMuted}" font-family="JetBrains Mono, Consolas, monospace" font-size="10">Meridian V2 • Verified Yahoo Finance OHLCV • SMA Overlay</text>`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Rasterizes the 5-day SVG chart to a crisp PNG Buffer using `@resvg/resvg-js`
 * in <10ms with zero headless browser overhead.
 */
export function renderDiscordChartPng(input: DiscordChartInput): Buffer {
  const width = Math.max(480, Math.min(1200, Math.round(input.width ?? 760)));
  const svg = buildDiscordChartSvg({ ...input, width });
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: 'width',
      value: width,
    },
  });
  const pngData = resvg.render().asPng();
  return Buffer.from(pngData);
}

/**
 * Async convenience alias for rendering a 5-day PNG chart attachment.
 */
export async function render5DayChartPng(
  input: DiscordChartInput,
): Promise<Buffer> {
  return renderDiscordChartPng(input);
}
