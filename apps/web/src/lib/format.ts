import {
  convertUsdToCad,
  type CurrencyCode,
  type DataProvenance,
  type MacroUnit,
} from '@meridian/shared';

export interface FormatCurrencyOptions {
  compact?: boolean;
  decimals?: number;
  showCode?: boolean;
}

const currencyFormatterCache = new Map<string, Intl.NumberFormat>();

function getCurrencyFormatter(
  currency: CurrencyCode,
  decimals: number,
  compact: boolean,
): Intl.NumberFormat {
  const key = `${currency}:${decimals}:${compact ? 'c' : 's'}`;
  let formatter = currencyFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(
      currency === 'CAD' ? 'en-CA' : 'en-US',
      {
        style: 'currency',
        currency,
        currencyDisplay: currency === 'CAD' ? 'code' : 'symbol',
        minimumFractionDigits: compact ? 0 : decimals,
        maximumFractionDigits: decimals,
        ...(compact ? { notation: 'compact' as const } : {}),
      },
    );
    currencyFormatterCache.set(key, formatter);
  }
  return formatter;
}

export function formatCurrency(
  amount: number | null | undefined,
  currency: CurrencyCode = 'USD',
  options: FormatCurrencyOptions = {},
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return '—';
  }
  const { compact = false } = options;
  const absVal = Math.abs(amount);
  const decimals =
    options.decimals !== undefined
      ? options.decimals
      : absVal > 0 && absVal < 1
        ? 4
        : 2;

  if (currency === 'CAD') {
    const numStr = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: compact ? 0 : decimals,
      maximumFractionDigits: decimals,
      ...(compact ? { notation: 'compact' as const } : {}),
    }).format(absVal);
    const sign = amount < 0 ? '-' : '';
    return options.showCode ? `${sign}CA$${numStr} CAD` : `${sign}CA$${numStr}`;
  }

  const formatted = getCurrencyFormatter('USD', decimals, compact).format(
    amount,
  );
  return options.showCode ? `${formatted} USD` : formatted;
}

export interface DualPriceFormatted {
  usd: string;
  cad: string;
  priceUsd: number;
  priceCad: number;
  primary: string;
  secondary: string;
  primaryCode: CurrencyCode;
  secondaryCode: CurrencyCode;
}

export function formatDualPrice(
  priceUsd: number | null | undefined,
  fxRate: number,
  primaryCurrency: CurrencyCode = 'USD',
  decimals?: number,
): DualPriceFormatted {
  const safeUsd =
    priceUsd !== null && priceUsd !== undefined && Number.isFinite(priceUsd)
      ? priceUsd
      : 0;
  const safeFx = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 1.38;
  const priceCad = convertUsdToCad(safeUsd, safeFx);

  const usd =
    priceUsd === null || priceUsd === undefined || !Number.isFinite(priceUsd)
      ? '—'
      : formatCurrency(safeUsd, 'USD', { decimals });
  const cad =
    priceUsd === null || priceUsd === undefined || !Number.isFinite(priceUsd)
      ? '—'
      : formatCurrency(priceCad, 'CAD', { decimals });

  const isCadPrimary = primaryCurrency === 'CAD';
  return {
    usd,
    cad,
    priceUsd: safeUsd,
    priceCad,
    primary: isCadPrimary ? cad : usd,
    secondary: isCadPrimary ? usd : cad,
    primaryCode: isCadPrimary ? 'CAD' : 'USD',
    secondaryCode: isCadPrimary ? 'USD' : 'CAD',
  };
}

export function formatSignedPercent(
  pct: number | null | undefined,
  options: { decimals?: number; withArrow?: boolean } = {},
): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return '—';
  }
  const { decimals = 2, withArrow = false } = options;
  const normalized = Math.abs(pct) < 1e-9 ? 0 : pct;
  const sign = normalized > 0 ? '+' : normalized < 0 ? '-' : '';
  const body = `${sign}${Math.abs(normalized).toFixed(decimals)}%`;
  if (!withArrow) {
    return body;
  }
  const arrow = normalized > 0 ? '▲' : normalized < 0 ? '▼' : '•';
  return `${arrow} ${body}`;
}

export function formatSignedDollar(
  amount: number | null | undefined,
  currency: CurrencyCode = 'USD',
  options: { decimals?: number; compact?: boolean } = {},
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return '—';
  }
  const normalized = Math.abs(amount) < 1e-9 ? 0 : amount;
  const absFormatted = formatCurrency(Math.abs(normalized), currency, {
    decimals: options.decimals ?? 2,
    compact: options.compact,
  });
  if (normalized > 0) return `+${absFormatted}`;
  if (normalized < 0) return `-${absFormatted}`;
  return absFormatted;
}

export function formatVolume(volume: number | null | undefined): string {
  if (volume === null || volume === undefined || !Number.isFinite(volume)) {
    return '—';
  }
  const abs = Math.abs(volume);
  if (abs >= 1_000_000_000) {
    return `${(volume / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${(volume / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${(volume / 1_000).toFixed(1)}K`;
  }
  return Math.round(volume).toLocaleString('en-US');
}

export function formatMarketCap(
  marketCapBillions: number | null | undefined,
): string {
  if (
    marketCapBillions === null ||
    marketCapBillions === undefined ||
    !Number.isFinite(marketCapBillions)
  ) {
    return '—';
  }
  if (marketCapBillions >= 1000) {
    return `$${(marketCapBillions / 1000).toFixed(2)}T`;
  }
  if (marketCapBillions >= 1) {
    return `$${marketCapBillions.toFixed(1)}B`;
  }
  return `$${Math.round(marketCapBillions * 1000)}M`;
}

export function formatRelativeSeconds(
  input: string | number | Date | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (input === null || input === undefined) {
    return '—';
  }
  const targetMs =
    typeof input === 'number'
      ? input
      : input instanceof Date
        ? input.getTime()
        : Date.parse(input);

  if (!Number.isFinite(targetMs)) {
    return '—';
  }

  const diffSec = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (diffSec < 60) {
    return `${diffSec}s ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return `${diffHr}h ago`;
  }
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatCountdown(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '00:00:00';
  }
  const sec = Math.floor(totalSeconds);
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}d ${pad(hours)}h ${pad(mins)}m`;
  }
  return `${pad(hours)}:${pad(mins)}:${pad(remSec)}`;
}

export function formatLocalTimeShort(
  iso: string | null | undefined,
): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);
}

export function formatProvenanceLabel(
  provenance?: DataProvenance | null,
  asOf?: string | null,
): string {
  const mode = provenance ?? 'live';
  if (mode === 'unavailable') {
    return 'Unavailable';
  }
  if (mode === 'cached') {
    const rel = asOf ? formatRelativeSeconds(asOf) : null;
    return rel && rel !== '—' ? `Cached · ${rel}` : 'Cached';
  }
  return 'Live';
}

export function formatMacroValue(
  price: number | null | undefined,
  unit: MacroUnit = 'pts',
): string {
  if (price === null || price === undefined || !Number.isFinite(price)) {
    return '—';
  }
  if (unit === '%') {
    return `${price.toFixed(2)}%`;
  }
  if (unit === 'USD') {
    return formatCurrency(price, 'USD', {
      decimals: price >= 1000 ? 0 : 2,
    });
  }
  return price.toLocaleString('en-US', {
    minimumFractionDigits: price >= 100 ? 1 : 2,
    maximumFractionDigits: price >= 100 ? 1 : 2,
  });
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}
