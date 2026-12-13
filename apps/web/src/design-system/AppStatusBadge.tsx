import React from 'react';
import { cn } from './cn';
import { uxRadius } from './ux';

export type AppBadgeTone =
  | 'neutral'
  | 'quiet'
  | 'accent'
  | 'gain'
  | 'loss'
  | 'warn'
  | 'critical';
export type AppBadgeShape = 'rounded' | 'capsule' | 'orb';
export type AppBadgeSize = 'xs' | 'sm' | 'md';
export type AppBadgeVariant =
  | 'default'
  | 'severity'
  | 'impact'
  | 'relevancy'
  | 'surprise'
  | 'provenance'
  | 'entity';

export interface AppStatusBadgeProps
  extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: AppBadgeTone;
  shape?: AppBadgeShape;
  size?: AppBadgeSize;
  variant?: AppBadgeVariant;
  value?: number | string;
  dot?: boolean;
  pulse?: boolean;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  'data-testid'?: string;
}

const TONE_MAP: Record<AppBadgeTone, string> = {
  neutral: 'bg-[var(--surface-high)] text-[var(--text-secondary)] border-[var(--hairline-border)]',
  quiet: 'bg-transparent text-[var(--text-muted)] border-transparent px-0 font-medium',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-transparent',
  gain: 'bg-[var(--gain-soft)] text-[var(--gain-text)] border-transparent',
  loss: 'bg-[var(--loss-soft)] text-[var(--loss-text)] border-transparent',
  warn: 'bg-[var(--warn-soft)] text-[var(--warn-text)] border-transparent',
  critical: 'bg-[var(--loss-soft)] text-[var(--loss-text)] border-[var(--loss-border)]',
};

const DOT_MAP: Record<AppBadgeTone, string> = {
  neutral: 'bg-[var(--text-muted)]',
  quiet: 'bg-[var(--text-muted)]',
  accent: 'bg-[var(--accent)]',
  gain: 'bg-[var(--gain)]',
  loss: 'bg-[var(--loss)]',
  warn: 'bg-[var(--warn)]',
  critical: 'bg-[var(--loss)]',
};

// Keep every size at >=12px (text-xs) so status indicators never drop below legibility floor
const SIZE_MAP: Record<AppBadgeSize, string> = {
  xs: 'px-1.5 py-0.5 text-xs gap-1',
  sm: 'px-2 py-0.5 text-xs gap-1.5',
  md: 'px-2.5 py-1 text-xs gap-1.5',
};

function resolveSemanticBadge(
  variant: AppBadgeVariant,
  rawValue?: string | number,
): { tone: AppBadgeTone; formattedLabel: string | null } {
  if (rawValue === undefined || rawValue === null) {
    return { tone: 'neutral', formattedLabel: null };
  }
  const str = String(rawValue).trim();
  const upper = str.toUpperCase();
  const lower = str.toLowerCase();

  switch (variant) {
    case 'severity': {
      if (upper === 'CRITICAL') return { tone: 'critical', formattedLabel: 'CRITICAL' };
      if (upper === 'HIGH') return { tone: 'warn', formattedLabel: 'HIGH' };
      if (upper === 'MEDIUM') return { tone: 'accent', formattedLabel: 'MEDIUM' };
      if (typeof rawValue === 'number') {
        if (rawValue >= 8) return { tone: 'critical', formattedLabel: 'CRITICAL' };
        if (rawValue >= 6) return { tone: 'loss', formattedLabel: 'HIGH' };
        if (rawValue >= 4) return { tone: 'warn', formattedLabel: 'MEDIUM' };
      }
      return { tone: 'neutral', formattedLabel: upper };
    }
    case 'impact':
      if (lower.includes('bull') || lower === 'positive' || lower === 'up') {
        return { tone: 'gain', formattedLabel: 'Bullish' };
      }
      if (lower.includes('bear') || lower === 'negative' || lower === 'down') {
        return { tone: 'loss', formattedLabel: 'Bearish' };
      }
      if (lower.includes('mix')) {
        return { tone: 'warn', formattedLabel: 'Mixed' };
      }
      return { tone: 'neutral', formattedLabel: str };
    case 'relevancy': {
      const num = typeof rawValue === 'number' ? rawValue : Number.parseFloat(str);
      if (Number.isFinite(num)) {
        const pct = Math.round(Math.max(0, Math.min(100, num)));
        const tone: AppBadgeTone =
          pct >= 80 ? 'gain' : pct >= 55 ? 'accent' : 'neutral';
        return { tone, formattedLabel: `${pct}% Match` };
      }
      return { tone: 'accent', formattedLabel: str };
    }
    case 'surprise':
      if (lower === 'genuine_surprise' || lower.includes('surprise')) {
        return { tone: 'warn', formattedLabel: 'Genuine Surprise' };
      }
      if (lower === 'developing') {
        return { tone: 'accent', formattedLabel: 'Developing' };
      }
      if (lower === 'priced_in' || lower.includes('priced')) {
        return { tone: 'neutral', formattedLabel: 'Priced In' };
      }
      return { tone: 'neutral', formattedLabel: str };
    case 'provenance':
      if (lower === 'live') return { tone: 'gain', formattedLabel: 'Live' };
      if (lower === 'cached') return { tone: 'warn', formattedLabel: 'Cached' };
      if (lower === 'delayed') return { tone: 'warn', formattedLabel: 'Delayed' };
      if (lower === 'unavailable') {
        return { tone: 'loss', formattedLabel: 'Unavailable' };
      }
      return { tone: 'neutral', formattedLabel: str };
    case 'entity':
      return { tone: 'accent', formattedLabel: str };
    default:
      return { tone: 'neutral', formattedLabel: str };
  }
}

export function resolveStatusTone(
  variant: AppBadgeVariant,
  explicitTone: AppBadgeTone,
  value?: number | string,
): AppBadgeTone {
  if (value !== undefined) {
    if (typeof value === 'string') {
      return resolveSemanticBadge(variant, value).tone;
    }
    if (variant === 'severity') {
      if (value >= 8) return 'critical';
      if (value >= 6) return 'loss';
      if (value >= 4) return 'warn';
      if (value >= 2) return 'accent';
      return 'neutral';
    }
    if (variant === 'impact') {
      if (value > 0) return 'gain';
      if (value < 0) return 'loss';
      return 'neutral';
    }
    if (variant === 'relevancy') {
      if (value >= 85) return 'gain';
      if (value >= 60) return 'accent';
      if (value >= 40) return 'warn';
      return 'neutral';
    }
    if (variant === 'surprise') {
      if (value >= 3) return 'gain';
      if (value <= -3) return 'loss';
      return 'neutral';
    }
  }
  return explicitTone;
}

export const AppStatusBadge: React.FC<AppStatusBadgeProps> = ({
  tone,
  shape = 'rounded',
  size = 'sm',
  variant = 'default',
  value,
  dot = false,
  pulse = false,
  icon,
  children,
  className,
  'data-testid': dataTestId = 'glass-badge',
  ...rest
}) => {
  const semantic = resolveSemanticBadge(variant, value);
  const resolvedTone = tone ?? resolveStatusTone(variant, semantic.tone, value);
  const content = children ?? semantic.formattedLabel ?? value;
  const showDot =
    dot ||
    variant === 'provenance' ||
    (variant === 'severity' && resolvedTone === 'critical');

  const shapeClass =
    shape === 'capsule'
      ? uxRadius('pill')
      : shape === 'orb'
        ? cn(uxRadius('pill'), 'aspect-square p-1 justify-center')
        : uxRadius('badge');

  return (
    <span
      data-testid={dataTestId}
      data-variant={variant}
      data-tone={resolvedTone}
      data-shape={shape}
      className={cn(
        'inline-flex items-center border font-semibold leading-none select-none tabular-nums whitespace-nowrap',
        shape !== 'orb' && SIZE_MAP[size],
        TONE_MAP[resolvedTone],
        shapeClass,
        className,
      )}
      {...rest}
    >
      {showDot && (
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          {pulse && (
            <span
              className={cn(
                'absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 motion-reduce:animate-none',
                DOT_MAP[resolvedTone],
              )}
            />
          )}
          <span
            className={cn(
              'relative inline-flex h-2 w-2 rounded-full',
              DOT_MAP[resolvedTone],
            )}
          />
        </span>
      )}
      {icon && (
        <span className="inline-flex shrink-0 items-center" aria-hidden="true">
          {icon}
        </span>
      )}
      {content}
    </span>
  );
};

AppStatusBadge.displayName = 'AppStatusBadge';
