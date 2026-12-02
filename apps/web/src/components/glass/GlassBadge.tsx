import React from 'react';
import {
  AppStatusBadge,
  type AppBadgeTone,
  type AppBadgeShape,
  type AppBadgeSize,
  type AppBadgeVariant,
} from '../../design-system';

export type GlassBadgeTone = AppBadgeTone;
export type GlassBadgeShape = AppBadgeShape;
export type GlassBadgeSize = AppBadgeSize;
export type GlassBadgeVariant = AppBadgeVariant;

export interface GlassBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: GlassBadgeTone;
  shape?: GlassBadgeShape;
  size?: GlassBadgeSize;
  variant?: GlassBadgeVariant;
  value?: number | string;
  dot?: boolean;
  pulse?: boolean;
  icon?: React.ReactNode;
  'data-testid'?: string;
}

function resolveSemanticBadge(
  variant: GlassBadgeVariant,
  rawValue?: string | number
): { tone: GlassBadgeTone; formattedLabel: string | null } {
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
      const num = typeof rawValue === 'number' ? rawValue : parseFloat(str);
      if (Number.isFinite(num)) {
        const pct = Math.round(Math.max(0, Math.min(100, num)));
        const tone: GlassBadgeTone =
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

export const GlassBadge: React.FC<GlassBadgeProps> = ({
  tone: explicitTone,
  shape = 'rounded',
  variant = 'default',
  value,
  dot = false,
  children,
  ...rest
}) => {
  const semantic = resolveSemanticBadge(variant, value);
  const resolvedTone = explicitTone ?? semantic.tone;
  const content = children ?? semantic.formattedLabel ?? value;
  const showDot =
    dot ||
    variant === 'provenance' ||
    (variant === 'severity' && resolvedTone === 'critical');

  return (
    <AppStatusBadge
      tone={resolvedTone}
      shape={shape}
      variant={variant}
      value={typeof value === 'number' ? value : undefined}
      dot={showDot}
      {...rest}
    >
      {content}
    </AppStatusBadge>
  );
};
