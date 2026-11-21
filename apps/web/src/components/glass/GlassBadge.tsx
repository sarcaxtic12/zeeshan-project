import React from 'react';

export type GlassBadgeTone =
  | 'neutral'
  | 'accent'
  | 'gain'
  | 'loss'
  | 'warn'
  | 'critical';

export type GlassBadgeShape = 'capsule' | 'orb';
export type GlassBadgeSize = 'xs' | 'sm' | 'md';

export type GlassBadgeVariant =
  | 'default'
  | 'severity'
  | 'impact'
  | 'relevancy'
  | 'surprise'
  | 'provenance'
  | 'entity';

export interface GlassBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** Semantic tone override. Automatically inferred when using `variant` + `value`. */
  tone?: GlassBadgeTone;
  /** Organic geometry: 'capsule' (rounded-full pill) or 'orb' (circular aspect-square). */
  shape?: GlassBadgeShape;
  /** Size scale. Defaults to 'sm'. */
  size?: GlassBadgeSize;
  /** Optional V2 semantic intelligence preset. */
  variant?: GlassBadgeVariant;
  /** Raw semantic value (e.g., 'CRITICAL', 'bullish', 92, 'genuine_surprise', 'live', 'Jensen Huang -> NVDA'). */
  value?: string | number;
  /** Optional leading status dot. */
  dot?: boolean;
  /** Pulse animation on leading status dot. */
  pulse?: boolean;
  /** Optional leading icon. */
  icon?: React.ReactNode;
}

const TONE_CLASSES: Record<GlassBadgeTone, string> = {
  neutral:
    'bg-[var(--glass-fill-elevated)] text-[var(--text-secondary)] border-[var(--glass-border-outer)]',
  accent:
    'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/30',
  gain: 'bg-[var(--gain-soft)] text-[var(--gain-text)] border-[var(--gain-border)]',
  loss: 'bg-[var(--loss-soft)] text-[var(--loss-text)] border-[var(--loss-border)]',
  warn: 'bg-[var(--warn-soft)] text-[var(--warn-text)] border-[var(--warn-border)]',
  critical:
    'bg-[var(--loss-glass)] text-[var(--loss-text)] border-[var(--loss)]/45 font-semibold',
};

const DOT_TONE_CLASSES: Record<GlassBadgeTone, string> = {
  neutral: 'bg-[var(--text-muted)]',
  accent: 'bg-[var(--accent)]',
  gain: 'bg-[var(--gain)]',
  loss: 'bg-[var(--loss)]',
  warn: 'bg-[var(--warn)]',
  critical: 'bg-[var(--loss)]',
};

const SIZE_CLASSES: Record<GlassBadgeSize, string> = {
  xs: 'px-2 py-0.5 text-[10px]',
  sm: 'px-2.5 py-0.5 text-xs',
  md: 'px-3 py-1 text-xs md:text-sm',
};

function resolveSemanticBadge(
  variant: GlassBadgeVariant,
  rawValue?: string | number,
): { tone: GlassBadgeTone; formattedLabel: string | null } {
  if (rawValue === undefined || rawValue === null) {
    return { tone: 'neutral', formattedLabel: null };
  }
  const str = String(rawValue).trim();
  const upper = str.toUpperCase();
  const lower = str.toLowerCase();

  switch (variant) {
    case 'severity':
      if (upper === 'CRITICAL') return { tone: 'critical', formattedLabel: 'CRITICAL' };
      if (upper === 'HIGH') return { tone: 'warn', formattedLabel: 'HIGH' };
      if (upper === 'MEDIUM') return { tone: 'accent', formattedLabel: 'MEDIUM' };
      return { tone: 'neutral', formattedLabel: upper };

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

/**
 * Capsule (`rounded-full`) and circular Orb semantic Liquid Glass badges for
 * Severity, Impact Direction, Relevancy %, Surprise Factor, Data Provenance, and Entities.
 */
export const GlassBadge: React.FC<GlassBadgeProps> = ({
  tone: explicitTone,
  shape = 'capsule',
  size = 'sm',
  variant = 'default',
  value,
  dot = false,
  pulse = false,
  icon,
  className = '',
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
    <span
      data-testid="glass-badge"
      data-variant={variant}
      data-tone={resolvedTone}
      className={`tabular-nums inline-flex select-none items-center justify-center gap-1.5 rounded-full border backdrop-blur-md ${
        shape === 'orb' ? 'aspect-square p-1.5' : SIZE_CLASSES[size]
      } font-medium leading-tight ${TONE_CLASSES[resolvedTone]} ${className}`}
      {...rest}
    >
      {showDot && (
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_TONE_CLASSES[resolvedTone]} ${
            pulse || resolvedTone === 'critical' ? 'lg-breathing-pulse' : ''
          }`}
        />
      )}
      {icon && (
        <span className="inline-flex shrink-0 items-center">{icon}</span>
      )}
      {content !== undefined && content !== null && <span>{content}</span>}
    </span>
  );
};
