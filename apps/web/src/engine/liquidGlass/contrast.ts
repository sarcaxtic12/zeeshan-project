import type { QualityTier, ThemeAppearance } from './types';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface RgbaColor extends RgbColor {
  a: number;
}

export interface GlassContrastResolution {
  inkColor: string;
  secondaryInkColor: string;
  scrimBackground: string;
  contrastRatio: number;
  passesAA: boolean;
}

const WCAG_AA_NORMAL_TEXT = 4.5;

export function parseHexColor(hex: string): RgbColor {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  return {
    r: parseInt(clean.slice(0, 2), 16) || 0,
    g: parseInt(clean.slice(2, 4), 16) || 0,
    b: parseInt(clean.slice(4, 6), 16) || 0,
  };
}

function srgbChannelToLinear(channel255: number): number {
  const c = channel255 / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance [0..1] */
export function relativeLuminance(rgb: RgbColor): number {
  const r = srgbChannelToLinear(rgb.r);
  const g = srgbChannelToLinear(rgb.g);
  const b = srgbChannelToLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio [1..21] */
export function contrastRatio(
  foreground: string | RgbColor,
  background: string | RgbColor,
): number {
  const fg =
    typeof foreground === 'string' ? parseHexColor(foreground) : foreground;
  const bg =
    typeof background === 'string' ? parseHexColor(background) : background;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function compositeOverBackground(
  fg: RgbaColor,
  bg: RgbColor,
): RgbColor {
  const alpha = Math.min(1, Math.max(0, fg.a));
  return {
    r: Math.round(fg.r * alpha + bg.r * (1 - alpha)),
    g: Math.round(fg.g * alpha + bg.g * (1 - alpha)),
    b: Math.round(fg.b * alpha + bg.b * (1 - alpha)),
  };
}

export function detectCurrentTheme(): ThemeAppearance {
  if (typeof document === 'undefined') return 'daylight';
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'twilight' || attr === 'dark') {
    return 'twilight';
  }
  return 'daylight';
}

const THEME_PALETTE: Record<
  ThemeAppearance,
  {
    canvas: RgbColor;
    surfaceRgb: RgbColor;
    readingWellRgb: RgbColor;
    primaryInk: string;
    secondaryInk: string;
    toneInks: Record<'neutral' | 'gain' | 'loss' | 'accent' | 'warn', string>;
  }
> = {
  daylight: {
    canvas: parseHexColor('#EDF2F7'),
    surfaceRgb: { r: 255, g: 255, b: 255 },
    readingWellRgb: { r: 255, g: 255, b: 255 },
    primaryInk: '#182230',
    secondaryInk: '#536275',
    toneInks: {
      neutral: '#182230',
      gain: '#116B4C',
      loss: '#B13630',
      accent: '#1E5490',
      warn: '#8D540E',
    },
  },
  twilight: {
    canvas: parseHexColor('#191F2B'),
    surfaceRgb: { r: 38, g: 47, b: 63 },
    readingWellRgb: { r: 22, g: 28, b: 39 },
    primaryInk: '#E8EEF5',
    secondaryInk: '#A8B5C8',
    toneInks: {
      neutral: '#E8EEF5',
      gain: '#56C99D',
      loss: '#EE827C',
      accent: '#7AB2E8',
      warn: '#E4AE60',
    },
  },
};

/**
 * Computes a WCAG AA (>= 4.5:1) verified glass scrim & ink combination
 * across Daylight Mist and Twilight Slate, automatically raising scrim
 * opacity when reduced-transparency or low-contrast conditions apply.
 */
export function resolveGlassContrast(options: {
  theme?: ThemeAppearance;
  surface?: 'vessel' | 'elevated' | 'readingWell' | 'orb' | 'pill' | 'badge';
  tone?: 'neutral' | 'gain' | 'loss' | 'accent' | 'warn';
  qualityTier?: QualityTier;
}): GlassContrastResolution {
  const theme = options.theme ?? detectCurrentTheme();
  const surface = options.surface ?? 'vessel';
  const tone = options.tone ?? 'neutral';
  const qualityTier = options.qualityTier ?? 'ultra';
  const palette = THEME_PALETTE[theme];

  const inkColor = palette.toneInks[tone];
  const secondaryInkColor = palette.secondaryInk;

  let baseAlpha =
    surface === 'elevated'
      ? theme === 'daylight'
        ? 0.74
        : 0.72
      : surface === 'readingWell'
        ? 0.62
        : surface === 'pill' || surface === 'badge'
          ? 0.68
          : theme === 'daylight'
            ? 0.58
            : 0.56;

  if (qualityTier === 'reduced') {
    baseAlpha = Math.max(baseAlpha, 0.9);
  }

  const baseRgb =
    surface === 'readingWell' ? palette.readingWellRgb : palette.surfaceRgb;

  let alpha = baseAlpha;
  let composited = compositeOverBackground({ ...baseRgb, a: alpha }, palette.canvas);
  let ratio = contrastRatio(inkColor, composited);

  // Adaptive guard: incrementally boost scrim opacity until WCAG AA >= 4.5:1 holds
  while (ratio < WCAG_AA_NORMAL_TEXT && alpha < 0.96) {
    alpha = Math.min(0.96, Number((alpha + 0.06).toFixed(2)));
    composited = compositeOverBackground({ ...baseRgb, a: alpha }, palette.canvas);
    ratio = contrastRatio(inkColor, composited);
  }

  const scrimBackground = `rgba(${baseRgb.r}, ${baseRgb.g}, ${baseRgb.b}, ${alpha})`;

  return {
    inkColor,
    secondaryInkColor,
    scrimBackground,
    contrastRatio: ratio,
    passesAA: ratio >= WCAG_AA_NORMAL_TEXT,
  };
}
