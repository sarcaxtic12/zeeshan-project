export type UxRadiusRole =
  | 'none'
  | 'badge'
  | 'well'
  | 'nested'
  | 'card'
  | 'sheet'
  | 'pill';

export type UxRadiusEdge = 'all' | 'top' | 'bottom' | 'start' | 'end';

export type UxMotionRole =
  | 'instant'
  | 'micro'
  | 'fast'
  | 'spatial'
  | 'effects'
  | 'drawer'
  | 'none';

export type UxSurfaceTier =
  | 'canvas'
  | 'card'
  | 'nested'
  | 'elevated'
  | 'well'
  | 'control';

export type UxSurfaceBorder = 'none' | 'hairline' | 'subtle' | 'strong';
export type UxSurfaceTone = 'neutral' | 'accent' | 'gain' | 'loss' | 'warn';
export type UxSurfacePadding = 'none' | 'xs' | 'sm' | 'md' | 'lg';

export interface UxSurfaceOptions {
  tier?: UxSurfaceTier;
  radius?: UxRadiusRole;
  edge?: UxRadiusEdge;
  padding?: UxSurfacePadding;
  border?: UxSurfaceBorder;
  tone?: UxSurfaceTone;
  interactive?: boolean;
  pressable?: boolean;
}

const RADIUS_ALL: Record<UxRadiusRole, string> = {
  none: 'rounded-none',
  badge: 'rounded-badge',
  well: 'rounded-well',
  nested: 'rounded-nested',
  card: 'rounded-card',
  sheet: 'rounded-sheet',
  pill: 'rounded-full',
};

const RADIUS_TOP: Record<UxRadiusRole, string> = {
  none: 'rounded-t-none',
  badge: 'rounded-t-badge',
  well: 'rounded-t-well',
  nested: 'rounded-t-nested',
  card: 'rounded-t-card',
  sheet: 'rounded-t-sheet',
  pill: 'rounded-t-full',
};

const RADIUS_BOTTOM: Record<UxRadiusRole, string> = {
  none: 'rounded-b-none',
  badge: 'rounded-b-badge',
  well: 'rounded-b-well',
  nested: 'rounded-b-nested',
  card: 'rounded-b-card',
  sheet: 'rounded-b-sheet',
  pill: 'rounded-b-full',
};

const RADIUS_START: Record<UxRadiusRole, string> = {
  none: 'rounded-s-none',
  badge: 'rounded-s-badge',
  well: 'rounded-s-well',
  nested: 'rounded-s-nested',
  card: 'rounded-s-card',
  sheet: 'rounded-s-sheet',
  pill: 'rounded-s-full',
};

const RADIUS_END: Record<UxRadiusRole, string> = {
  none: 'rounded-e-none',
  badge: 'rounded-e-badge',
  well: 'rounded-e-well',
  nested: 'rounded-e-nested',
  card: 'rounded-e-card',
  sheet: 'rounded-e-sheet',
  pill: 'rounded-e-full',
};

/**
 * Global semantic corner-radius resolver.
 * Change `tokens/primitive.tokens.json` or `tokens/component.pill.tokens.json` once
 * and every card, nested tile, well, sheet, badge, and pill updates concentrically.
 */
export function uxRadius(
  role: UxRadiusRole = 'card',
  edge: UxRadiusEdge = 'all',
): string {
  switch (edge) {
    case 'top':
      return RADIUS_TOP[role];
    case 'bottom':
      return RADIUS_BOTTOM[role];
    case 'start':
      return RADIUS_START[role];
    case 'end':
      return RADIUS_END[role];
    default:
      return RADIUS_ALL[role];
  }
}

const MOTION_MAP: Record<UxMotionRole, string> = {
  instant: 'duration-[var(--motion-duration-instant)]',
  micro:
    'transition-[background-color,border-color,color,transform] duration-[var(--motion-duration-micro)] ease-[var(--motion-ease-out)]',
  fast:
    'transition-[background-color,border-color,color,opacity] duration-[var(--motion-duration-fast)] ease-[var(--motion-ease-effects)]',
  spatial:
    'transition-[transform,opacity] duration-[var(--motion-duration-normal)] ease-[var(--motion-ease-out)]',
  effects:
    'transition-[background-color,border-color,color,opacity,box-shadow] duration-[var(--motion-duration-normal)] ease-[var(--motion-ease-effects)]',
  drawer:
    'transition-[transform,opacity] duration-[var(--motion-duration-drawer)] ease-[var(--motion-ease-drawer)]',
  none: 'transition-none',
};

/**
 * Global compositor-safe transition resolver (never emits `transition-all`).
 */
export function uxMotion(role: UxMotionRole = 'fast'): string {
  return MOTION_MAP[role];
}

const TIER_BG: Record<UxSurfaceTier, string> = {
  canvas: 'bg-[var(--surface-canvas)]',
  card: 'bg-[var(--surface-default)]',
  nested: 'bg-[var(--surface-low)]',
  elevated: 'bg-[var(--surface-elevated)]',
  well: 'bg-[var(--surface-reading-well)]',
  control: 'control-toolbar-surface',
};

const TIER_DEFAULT_RADIUS: Record<UxSurfaceTier, UxRadiusRole> = {
  canvas: 'none',
  card: 'card',
  nested: 'nested',
  elevated: 'card',
  well: 'well',
  control: 'pill',
};

const TONE_SURFACE: Record<UxSurfaceTone, string> = {
  neutral: '',
  accent: 'bg-[var(--accent-soft)] border-[var(--border-outline)]',
  gain: 'bg-[var(--gain-soft)] border-[var(--gain-border)]',
  loss: 'bg-[var(--loss-soft)] border-[var(--loss-border)]',
  warn: 'bg-[var(--warn-soft)] border-[var(--warn-border)]',
};

const BORDER_MAP: Record<UxSurfaceBorder, string> = {
  none: 'border border-transparent',
  hairline: 'border border-[var(--hairline-border)]',
  subtle: 'border border-[var(--border-subtle)]',
  strong: 'border border-[var(--border-strong)]',
};

const PAD_MAP: Record<UxSurfacePadding, string> = {
  none: '',
  xs: 'px-3 py-2',
  sm: 'p-[calc(var(--density-card-pad)*0.75)]',
  md: 'p-[var(--density-card-pad)]',
  lg: 'p-[calc(var(--density-card-pad)*1.25)]',
};

/**
 * Global surface, tonal container, concentric radius, and interaction helper.
 * Centralizes surface elevation & nesting rules so feature pages never invent ad-hoc cards.
 */
export function uxSurface(options: UxSurfaceOptions = {}): string {
  const {
    tier = 'nested',
    radius = TIER_DEFAULT_RADIUS[tier],
    edge = 'all',
    padding = 'none',
    border = tier === 'card' || tier === 'nested' ? 'hairline' : 'subtle',
    tone = 'neutral',
    interactive = false,
    pressable = false,
  } = options;

  const parts = [
    uxRadius(radius, edge),
    TIER_BG[tier],
    BORDER_MAP[border],
    tone !== 'neutral' ? TONE_SURFACE[tone] : '',
    PAD_MAP[padding],
    interactive ? `cursor-pointer pill-hover-surface ${uxMotion('micro')}` : '',
    pressable ? 'active:scale-[var(--motion-scale-press)]' : '',
  ];

  return parts.filter(Boolean).join(' ');
}

/**
 * Shared accessible focus ring utility.
 */
export function uxFocusRing(): string {
  return 'focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-2';
}

/**
 * Density-aware vertical section stack spacing (`--density-section-gap`).
 */
export function uxDensityStack(): string {
  return 'flex flex-col gap-[var(--density-section-gap)]';
}

/**
 * Density-aware table/list row vertical padding (`--density-row-py`).
 */
export function uxDensityRow(): string {
  return 'py-[var(--density-row-py)]';
}
