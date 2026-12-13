import React from 'react';
import {
  AlertTriangle,
  Layers,
  Radar,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import type { VerificationTier } from '@meridian/shared';
import { cn, uxRadius } from '../../design-system';

export interface VerificationBadgeProps {
  tier: VerificationTier;
  roundedScore: number;
  size?: 'xs' | 'sm';
  className?: string;
}

interface TierVisualConfig {
  label: string;
  Icon: LucideIcon;
  fgVar: string;
  bgVar: string;
  borderVar: string;
}

const TIER_CONFIG: Record<VerificationTier, TierVisualConfig> = {
  confirmed: {
    label: 'Confirmed',
    Icon: ShieldCheck,
    fgVar: 'var(--epistemic-confirmed-fg)',
    bgVar: 'var(--epistemic-confirmed-bg)',
    borderVar: 'var(--epistemic-confirmed-border)',
  },
  corroborated: {
    label: 'Corroborated',
    Icon: Layers,
    fgVar: 'var(--epistemic-corroborated-fg)',
    bgVar: 'var(--epistemic-corroborated-bg)',
    borderVar: 'var(--epistemic-corroborated-border)',
  },
  single_source: {
    label: 'Single Source',
    Icon: Radar,
    fgVar: 'var(--epistemic-single-fg)',
    bgVar: 'var(--epistemic-single-bg)',
    borderVar: 'var(--epistemic-single-border)',
  },
  unverified_disputed: {
    label: 'Unverified / Disputed',
    Icon: AlertTriangle,
    fgVar: 'var(--epistemic-unverified-fg)',
    bgVar: 'var(--epistemic-unverified-bg)',
    borderVar: 'var(--epistemic-unverified-border)',
  },
};

export const VerificationBadge: React.FC<VerificationBadgeProps> = ({
  tier,
  roundedScore,
  size = 'sm',
  className,
}) => {
  const config = TIER_CONFIG[tier];
  const { Icon } = config;
  const clampedScore = Math.max(0, Math.min(10, Math.round(roundedScore)));

  return (
    <span
      data-testid="verification-badge"
      data-tier={tier}
      style={{
        color: config.fgVar,
        backgroundColor: config.bgVar,
        borderColor: config.borderVar,
      }}
      className={cn(
        'inline-flex items-center border font-semibold leading-none select-none tabular-nums whitespace-nowrap',
        uxRadius('pill'),
        size === 'xs' ? 'gap-1 px-2 py-0.5 text-xs' : 'gap-1.5 px-2.5 py-1 text-xs',
        className,
      )}
    >
      <Icon
        className={size === 'xs' ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0'}
        aria-hidden="true"
      />
      <span>{`${config.label} · ${clampedScore}/10`}</span>
    </span>
  );
};

VerificationBadge.displayName = 'VerificationBadge';
