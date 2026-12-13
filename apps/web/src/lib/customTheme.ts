import type {
  ColorblindPalette,
  ContrastLevel,
  CustomThemeConfig,
} from '@meridian/shared';
import { DEFAULT_CUSTOM_THEME } from '../design-system/tokens';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HsvColor {
  /** Hue in degrees [0, 360) */
  h: number;
  /** Saturation in [0, 1] */
  s: number;
  /** Value (brightness) in [0, 1] */
  v: number;
}

export interface HslColor {
  /** Hue in degrees [0, 360) */
  h: number;
  /** Saturation in [0, 1] */
  s: number;
  /** Lightness in [0, 1] */
  l: number;
}

export type ContrastGrade = 'AAA' | 'AA' | 'WARN';

export interface CustomThemeContrastRatios {
  textOnCanvas: number;
  textOnSurface: number;
  accentFgOnAccent: number;
  accentOnSurface: number;
  surfaceSeparation: number;
}

export interface CustomThemeContrastReport {
  grade: ContrastGrade;
  issues: string[];
  ratios: CustomThemeContrastRatios;
  apca: {
    textOnCanvas: number;
    textOnSurface: number;
    accentFgOnAccent: number;
  };
}

export interface CustomThemeBuildOptions {
  contrastLevel: ContrastLevel;
  colorblindPalette: ColorblindPalette;
}

export interface CustomThemeBuildResult {
  vars: Record<string, string>;
  isDark: boolean;
  metaThemeColor: string;
  statusBarStyle: 'default' | 'black-translucent';
}

export const CUSTOM_THEME_CSS_VARS = [
  // Surfaces (10)
  '--surface-lowest',
  '--surface-canvas',
  '--surface-low',
  '--surface-default',
  '--surface-elevated',
  '--surface-high',
  '--surface-highest',
  '--surface-hover',
  '--surface-input',
  '--surface-reading-well',
  // Text (3)
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  // Borders (3)
  '--border-subtle',
  '--border-strong',
  '--border-outline',
  // Accent (4)
  '--accent',
  '--accent-hover',
  '--accent-soft',
  '--accent-fg',
  // Financial / Status (15)
  '--gain',
  '--gain-text',
  '--gain-soft',
  '--gain-border',
  '--on-gain',
  '--loss',
  '--loss-text',
  '--loss-soft',
  '--loss-border',
  '--on-loss',
  '--warn',
  '--warn-text',
  '--warn-soft',
  '--warn-border',
  '--on-warn',
  // Charts (10)
  '--chart-series-1',
  '--chart-series-2',
  '--chart-series-3',
  '--chart-series-4',
  '--chart-sma-50',
  '--chart-sma-200',
  '--chart-held',
  '--chart-held-soft',
  '--chart-held-text',
  '--chart-catalyst-fg',
  // Alpha / Extra (6)
  '--hairline-border',
  '--hairline-border-hover',
  '--control-toolbar-bg',
  '--scrim-bg',
  '--chart-grid',
  '--chart-area-opacity',
  // Epistemic Trust Tiers (12 — orthogonal to P&L gain/loss)
  '--epistemic-confirmed-fg',
  '--epistemic-confirmed-bg',
  '--epistemic-confirmed-border',
  '--epistemic-corroborated-fg',
  '--epistemic-corroborated-bg',
  '--epistemic-corroborated-border',
  '--epistemic-single-fg',
  '--epistemic-single-bg',
  '--epistemic-single-border',
  '--epistemic-unverified-fg',
  '--epistemic-unverified-bg',
  '--epistemic-unverified-border',
] as const;

const HEX_PREFIX = '#';
const STRICT_HEX_6_RE = /^#[0-9a-fA-F]{6}$/;
const FLEX_HEX_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const WHITE_RGB: RgbColor = { r: 255, g: 255, b: 255 };
const BLACK_RGB: RgbColor = { r: 0, g: 0, b: 0 };
const DARK_INK_RGB: RgbColor = { r: 17, g: 19, b: 24 };
const LIGHT_INK_RGB: RgbColor = { r: 244, g: 245, b: 248 };

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function wrapHue(hue: number): number {
  if (!Number.isFinite(hue)) return 0;
  const wrapped = hue % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

export function isValidHexColor(value: string): boolean {
  return typeof value === 'string' && STRICT_HEX_6_RE.test(value.trim());
}

export function normalizeHexColor(value: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = FLEX_HEX_RE.exec(trimmed);
  if (!match) return null;
  const digits = match[1];
  if (digits.length === 3) {
    const expanded =
      digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2];
    return `${HEX_PREFIX}${expanded.toUpperCase()}`;
  }
  return `${HEX_PREFIX}${digits.toUpperCase()}`;
}

export function normalizeCustomThemeConfig(raw?: unknown): CustomThemeConfig {
  if (raw && typeof raw === 'object') {
    const candidate = raw as Partial<Record<keyof CustomThemeConfig, unknown>>;
    const canvas =
      typeof candidate.canvas === 'string'
        ? normalizeHexColor(candidate.canvas)
        : null;
    const surface =
      typeof candidate.surface === 'string'
        ? normalizeHexColor(candidate.surface)
        : null;
    const accent =
      typeof candidate.accent === 'string'
        ? normalizeHexColor(candidate.accent)
        : null;
    if (canvas && surface && accent) {
      return { canvas, surface, accent };
    }
  }
  return {
    canvas: DEFAULT_CUSTOM_THEME.canvas,
    surface: DEFAULT_CUSTOM_THEME.surface,
    accent: DEFAULT_CUSTOM_THEME.accent,
  };
}

export function hexToRgb(hex: string): RgbColor {
  const normalized = normalizeHexColor(hex) ?? DEFAULT_CUSTOM_THEME.canvas;
  const body = normalized.slice(1);
  return {
    r: Number.parseInt(body.slice(0, 2), 16),
    g: Number.parseInt(body.slice(2, 4), 16),
    b: Number.parseInt(body.slice(4, 6), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string;
export function rgbToHex(rgb: RgbColor): string;
export function rgbToHex(
  rOrRgb: number | RgbColor,
  g?: number,
  b?: number,
): string {
  const rgb: RgbColor =
    typeof rOrRgb === 'object'
      ? rOrRgb
      : { r: rOrRgb, g: g ?? 0, b: b ?? 0 };
  const toByte = (n: number) =>
    Math.round(clamp(n, 0, 255))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `${HEX_PREFIX}${toByte(rgb.r)}${toByte(rgb.g)}${toByte(rgb.b)}`;
}

export function rgbToHsv(rgb: RgbColor): HsvColor {
  const r = clamp(rgb.r, 0, 255) / 255;
  const g = clamp(rgb.g, 0, 255) / 255;
  const b = clamp(rgb.b, 0, 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d > 0) {
    if (max === r) {
      h = 60 * (((g - b) / d) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / d + 2);
    } else {
      h = 60 * ((r - g) / d + 4);
    }
  }

  const s = max === 0 ? 0 : d / max;
  return { h: wrapHue(h), s, v: max };
}

export function hsvToRgb(hsv: HsvColor): RgbColor {
  const h = wrapHue(hsv.h);
  const s = clamp(hsv.s, 0, 1);
  const v = clamp(hsv.v, 0, 1);

  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;

  let rp = 0;
  let gp = 0;
  let bp = 0;

  if (h < 60) {
    rp = c;
    gp = x;
  } else if (h < 120) {
    rp = x;
    gp = c;
  } else if (h < 180) {
    gp = c;
    bp = x;
  } else if (h < 240) {
    gp = x;
    bp = c;
  } else if (h < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }

  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

export function rgbToHsl(rgb: RgbColor): HslColor {
  const r = clamp(rgb.r, 0, 255) / 255;
  const g = clamp(rgb.g, 0, 255) / 255;
  const b = clamp(rgb.b, 0, 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;

  if (d > 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) {
      h = 60 * (((g - b) / d) + (g < b ? 6 : 0));
    } else if (max === g) {
      h = 60 * ((b - r) / d + 2);
    } else {
      h = 60 * ((r - g) / d + 4);
    }
  }

  return { h: wrapHue(h), s: clamp(s, 0, 1), l: clamp(l, 0, 1) };
}

export function hslToRgb(hsl: HslColor): RgbColor {
  const h = wrapHue(hsl.h);
  const s = clamp(hsl.s, 0, 1);
  const l = clamp(hsl.l, 0, 1);

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;

  let rp = 0;
  let gp = 0;
  let bp = 0;

  if (h < 60) {
    rp = c;
    gp = x;
  } else if (h < 120) {
    rp = x;
    gp = c;
  } else if (h < 180) {
    gp = c;
    bp = x;
  } else if (h < 240) {
    gp = x;
    bp = c;
  } else if (h < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }

  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

export function mixRgb(a: RgbColor, b: RgbColor, weightB: number): RgbColor {
  const t = clamp(weightB, 0, 1);
  const inv = 1 - t;
  return {
    r: Math.round(a.r * inv + b.r * t),
    g: Math.round(a.g * inv + b.g * t),
    b: Math.round(a.b * inv + b.b * t),
  };
}

function toRgb(input: RgbColor | string): RgbColor {
  return typeof input === 'string' ? hexToRgb(input) : input;
}

export function relativeLuminance(rgb: RgbColor): number {
  const linearize = (channel: number): number => {
    const s = clamp(channel, 0, 255) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return (
    0.2126 * linearize(rgb.r) +
    0.7152 * linearize(rgb.g) +
    0.0722 * linearize(rgb.b)
  );
}

export function wcagContrastRatio(
  a: RgbColor | string,
  b: RgbColor | string,
): number {
  const lumA = relativeLuminance(toRgb(a));
  const lumB = relativeLuminance(toRgb(b));
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * APCA W3 0.0.98G-4g perceptual lightness contrast (Lc).
 * Positive values indicate dark text on light background; negative values
 * indicate light text on dark background.
 */
export function apcaContrastLc(
  fg: RgbColor | string,
  bg: RgbColor | string,
): number {
  const fgRgb = toRgb(fg);
  const bgRgb = toRgb(bg);

  const apcaY = (c: RgbColor): number => {
    const r = Math.pow(clamp(c.r, 0, 255) / 255, 2.4) * 0.2126729;
    const g = Math.pow(clamp(c.g, 0, 255) / 255, 2.4) * 0.7151522;
    const b = Math.pow(clamp(c.b, 0, 255) / 255, 2.4) * 0.072175;
    const y = r + g + b;
    return y < 0.022 ? y + Math.pow(0.022 - y, 1.414) : y;
  };

  const yTxt = apcaY(fgRgb);
  const yBg = apcaY(bgRgb);
  if (Math.abs(yBg - yTxt) < 0.0005) return 0;

  if (yBg > yTxt) {
    const sapc = (Math.pow(yBg, 0.56) - Math.pow(yTxt, 0.57)) * 1.14;
    if (sapc < 0.1) return 0;
    return (sapc - 0.027) * 100;
  }

  const sapc = (Math.pow(yBg, 0.65) - Math.pow(yTxt, 0.62)) * 1.14;
  if (sapc > -0.1) return 0;
  return (sapc + 0.027) * 100;
}

export function isDarkHex(hex: string): boolean {
  return relativeLuminance(hexToRgb(hex)) < 0.24;
}

export function deriveAutoSurfaceFromCanvas(canvasHex: string): string {
  const canvasRgb = hexToRgb(canvasHex);
  const hsl = rgbToHsl(canvasRgb);

  if (isDarkHex(canvasHex)) {
    if (hsl.l < 0.03 && hsl.s < 0.05) {
      // Pure OLED black -> subtle cool dark slate card lift
      return rgbToHex(hslToRgb({ h: 220, s: 0.2, l: 0.09 }));
    }
    const nextL = clamp(hsl.l + 0.065, 0.09, 0.22);
    const nextS = clamp(hsl.s * 0.92, 0, 0.45);
    return rgbToHex(hslToRgb({ h: hsl.h, s: nextS, l: nextL }));
  }

  // Light canvas -> crisp white for neutral cool canvases, softly tinted paper for warm canvases
  const chroma =
    Math.max(canvasRgb.r, canvasRgb.g, canvasRgb.b) -
    Math.min(canvasRgb.r, canvasRgb.g, canvasRgb.b);
  if (hsl.l >= 0.94) {
    if (chroma <= 8) {
      return rgbToHex(WHITE_RGB);
    }
    return rgbToHex(
      hslToRgb({
        h: hsl.h,
        s: clamp(hsl.s * 0.55, 0, 0.35),
        l: 0.992,
      }),
    );
  }

  return rgbToHex(mixRgb(canvasRgb, WHITE_RGB, 0.72));
}

function pickBestInk(bgRgb: RgbColor): RgbColor {
  const whiteContrast = wcagContrastRatio(WHITE_RGB, bgRgb);
  const darkContrast = wcagContrastRatio(DARK_INK_RGB, bgRgb);
  return whiteContrast >= darkContrast ? WHITE_RGB : DARK_INK_RGB;
}

function pickPrimaryTextRgb(isDark: boolean, highContrast: boolean): RgbColor {
  if (isDark) {
    return highContrast ? WHITE_RGB : LIGHT_INK_RGB;
  }
  return highContrast ? BLACK_RGB : DARK_INK_RGB;
}

function adjustLightnessForContrast(
  candidate: RgbColor,
  backgrounds: readonly RgbColor[],
  minRatio: number,
  direction: 'lighter' | 'darker',
): RgbColor {
  const minContrast = (rgb: RgbColor) =>
    Math.min(...backgrounds.map((bg) => wcagContrastRatio(rgb, bg)));

  if (minContrast(candidate) >= minRatio) {
    return candidate;
  }

  const baseHsl = rgbToHsl(candidate);
  const step = direction === 'lighter' ? 0.025 : -0.025;
  let best = candidate;
  let bestRatio = minContrast(candidate);

  for (let i = 1; i <= 40; i += 1) {
    const nextL = clamp(baseHsl.l + step * i, 0.02, 0.98);
    const probe = hslToRgb({ h: baseHsl.h, s: baseHsl.s, l: nextL });
    const ratio = minContrast(probe);
    if (ratio > bestRatio) {
      best = probe;
      bestRatio = ratio;
    }
    if (ratio >= minRatio) {
      return probe;
    }
    if (nextL <= 0.02 || nextL >= 0.98) break;
  }

  // Fallback to pure black or white if hue saturation prevents hitting target
  const extreme = direction === 'lighter' ? WHITE_RGB : BLACK_RGB;
  return minContrast(extreme) > bestRatio ? extreme : best;
}

export function evaluateCustomThemeContrast(
  config: CustomThemeConfig,
): CustomThemeContrastReport {
  const normalized = normalizeCustomThemeConfig(config);
  const canvasRgb = hexToRgb(normalized.canvas);
  const surfaceRgb = hexToRgb(normalized.surface);
  const accentRgb = hexToRgb(normalized.accent);
  const isDark = isDarkHex(normalized.canvas);

  const primaryText = pickPrimaryTextRgb(isDark, false);
  const accentFg = pickBestInk(accentRgb);

  const textOnCanvas = wcagContrastRatio(primaryText, canvasRgb);
  const textOnSurface = wcagContrastRatio(primaryText, surfaceRgb);
  const accentFgOnAccent = wcagContrastRatio(accentFg, accentRgb);
  const accentOnSurface = wcagContrastRatio(accentRgb, surfaceRgb);
  const surfaceSeparation = wcagContrastRatio(canvasRgb, surfaceRgb);

  const issues: string[] = [];
  if (textOnCanvas < 4.5) {
    issues.push(
      `Canvas contrast with text is ${textOnCanvas.toFixed(1)}:1 (needs 4.5:1)`,
    );
  }
  if (textOnSurface < 4.5) {
    issues.push(
      `Surface contrast with text is ${textOnSurface.toFixed(1)}:1 (needs 4.5:1)`,
    );
  }
  if (accentFgOnAccent < 4.5) {
    issues.push(
      `Accent button text contrast is ${accentFgOnAccent.toFixed(1)}:1 (needs 4.5:1)`,
    );
  }
  if (accentOnSurface < 3.0) {
    issues.push(
      `Accent vs. Surface contrast is ${accentOnSurface.toFixed(1)}:1 (needs 3.0:1)`,
    );
  }
  if (surfaceSeparation < 1.04) {
    issues.push('Surface and Canvas are too close for clear card separation');
  }

  let grade: ContrastGrade = 'AA';
  if (issues.length > 0) {
    grade = 'WARN';
  } else if (
    textOnCanvas >= 7.0 &&
    textOnSurface >= 7.0 &&
    accentFgOnAccent >= 4.5 &&
    accentOnSurface >= 4.5
  ) {
    grade = 'AAA';
  }

  return {
    grade,
    issues,
    ratios: {
      textOnCanvas,
      textOnSurface,
      accentFgOnAccent,
      accentOnSurface,
      surfaceSeparation,
    },
    apca: {
      textOnCanvas: Math.abs(apcaContrastLc(primaryText, canvasRgb)),
      textOnSurface: Math.abs(apcaContrastLc(primaryText, surfaceRgb)),
      accentFgOnAccent: Math.abs(apcaContrastLc(accentFg, accentRgb)),
    },
  };
}

export function autoBalanceCustomTheme(
  config: CustomThemeConfig,
): CustomThemeConfig {
  const normalized = normalizeCustomThemeConfig(config);
  let canvasRgb = hexToRgb(normalized.canvas);
  let surfaceRgb = hexToRgb(normalized.surface);
  let accentRgb = hexToRgb(normalized.accent);

  const isDark = isDarkHex(normalized.canvas);
  const primaryText = pickPrimaryTextRgb(isDark, false);

  // 1. Keep user's canvas hue while ensuring primary text hits >= 4.5:1 (aim >= 7:1)
  if (wcagContrastRatio(primaryText, canvasRgb) < 4.5) {
    const canvasHsl = rgbToHsl(canvasRgb);
    canvasRgb = hslToRgb({
      h: canvasHsl.h,
      s: clamp(canvasHsl.s, 0, 0.35),
      l: isDark ? 0.09 : 0.96,
    });
  }

  // 2. Keep user's surface hue while matching polarity, text >= 4.5:1, and subtle separation
  const surfaceTextOk = wcagContrastRatio(primaryText, surfaceRgb) >= 4.5;
  const surfaceSepOk = wcagContrastRatio(canvasRgb, surfaceRgb) >= 1.06;
  const surfacePolarityMatches = isDarkHex(rgbToHex(surfaceRgb)) === isDark;

  if (!surfaceTextOk || !surfaceSepOk || !surfacePolarityMatches) {
    const autoSurfaceHex = deriveAutoSurfaceFromCanvas(rgbToHex(canvasRgb));
    const autoHsl = rgbToHsl(hexToRgb(autoSurfaceHex));
    const userSurfaceHsl = rgbToHsl(surfaceRgb);
    const keepUserHue = userSurfaceHsl.s > 0.08;
    surfaceRgb = hslToRgb({
      h: keepUserHue ? userSurfaceHsl.h : autoHsl.h,
      s: keepUserHue ? clamp(userSurfaceHsl.s, 0.08, 0.32) : autoHsl.s,
      l: autoHsl.l,
    });

    if (wcagContrastRatio(canvasRgb, surfaceRgb) < 1.05) {
      surfaceRgb = hexToRgb(autoSurfaceHex);
    }
  }

  // 3. Preserve user's accent hue while ensuring >= 4.5:1 on accentFg AND >= 3.5:1 (aim 4.5:1) on surface
  const accentHsl = rgbToHsl(accentRgb);
  const minAccentOk = (rgb: RgbColor): boolean =>
    wcagContrastRatio(pickBestInk(rgb), rgb) >= 4.5 &&
    wcagContrastRatio(rgb, surfaceRgb) >= 4.5;

  if (!minAccentOk(accentRgb)) {
    const targetSat = clamp(
      accentHsl.s < 0.25 ? 0.55 : accentHsl.s,
      0.35,
      0.88,
    );
    let found: RgbColor | null = null;
    let bestCandidate = accentRgb;
    let bestScore = -1;

    // Scan lightness preserving exact hue, preferring proximity to user's chosen lightness
    const candidates: number[] = [];
    for (let i = 0; i <= 44; i += 1) {
      const delta = i * 0.02;
      const up = clamp(accentHsl.l + delta, 0.14, 0.88);
      const down = clamp(accentHsl.l - delta, 0.14, 0.88);
      candidates.push(isDark ? up : down);
      candidates.push(isDark ? down : up);
    }

    for (const l of candidates) {
      const probe = hslToRgb({ h: accentHsl.h, s: targetSat, l });
      const fgRatio = wcagContrastRatio(pickBestInk(probe), probe);
      const surfRatio = wcagContrastRatio(probe, surfaceRgb);
      if (fgRatio >= 4.5 && surfRatio >= 4.5) {
        found = probe;
        break;
      }
      const score = Math.min(fgRatio, surfRatio);
      if (score > bestScore) {
        bestScore = score;
        bestCandidate = probe;
      }
    }

    accentRgb = found ?? bestCandidate;
  }

  return {
    canvas: rgbToHex(canvasRgb),
    surface: rgbToHex(surfaceRgb),
    accent: rgbToHex(accentRgb),
  };
}

function rgbaStr(rgb: RgbColor, alpha: number): string {
  return `rgba(${Math.round(clamp(rgb.r, 0, 255))}, ${Math.round(clamp(rgb.g, 0, 255))}, ${Math.round(clamp(rgb.b, 0, 255))}, ${alpha.toFixed(2)})`;
}

export function buildCustomThemeVariables(
  config: CustomThemeConfig,
  opts: CustomThemeBuildOptions,
): CustomThemeBuildResult {
  const normalized = normalizeCustomThemeConfig(config);
  const canvasRgb = hexToRgb(normalized.canvas);
  const surfaceRgb = hexToRgb(normalized.surface);
  const accentRgb = hexToRgb(normalized.accent);
  const isDark = isDarkHex(normalized.canvas);
  const highContrast = opts.contrastLevel === 'high';
  const isCvd = opts.colorblindPalette === 'blue_orange';

  // Surface elevation ladder (100% opaque Flat 2D)
  const surfaceLowest = isDark
    ? mixRgb(canvasRgb, BLACK_RGB, 0.4)
    : mixRgb(surfaceRgb, WHITE_RGB, 0.6);
  const surfaceLow = isDark
    ? mixRgb(canvasRgb, surfaceRgb, 0.5)
    : mixRgb(canvasRgb, BLACK_RGB, 0.03);
  const surfaceElevated = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, 0.045)
    : mixRgb(surfaceRgb, canvasRgb, 0.45);
  const surfaceHigh = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, 0.085)
    : mixRgb(canvasRgb, BLACK_RGB, 0.075);
  const surfaceHighest = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, 0.135)
    : mixRgb(canvasRgb, BLACK_RGB, 0.115);
  const surfaceHover = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, 0.065)
    : mixRgb(canvasRgb, BLACK_RGB, 0.05);
  const surfaceInput = isDark
    ? mixRgb(canvasRgb, surfaceRgb, 0.45)
    : surfaceRgb;
  const surfaceReadingWell = isDark
    ? mixRgb(canvasRgb, surfaceRgb, 0.35)
    : mixRgb(canvasRgb, BLACK_RGB, 0.035);

  const textDir: 'lighter' | 'darker' = isDark ? 'lighter' : 'darker';
  const primarySurfaces = [canvasRgb, surfaceRgb, surfaceElevated];

  const textPrimary = adjustLightnessForContrast(
    pickPrimaryTextRgb(isDark, highContrast),
    [canvasRgb, surfaceRgb],
    highContrast ? 7.0 : 4.5,
    textDir,
  );

  const textSecondarySeed = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, highContrast ? 0.84 : 0.68)
    : mixRgb(surfaceRgb, DARK_INK_RGB, highContrast ? 0.84 : 0.68);
  const textSecondary = adjustLightnessForContrast(
    textSecondarySeed,
    primarySurfaces,
    highContrast ? 7.0 : 4.5,
    textDir,
  );

  const textMutedSeed = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, highContrast ? 0.74 : 0.56)
    : mixRgb(surfaceRgb, DARK_INK_RGB, highContrast ? 0.74 : 0.56);
  const textMuted = adjustLightnessForContrast(
    textMutedSeed,
    primarySurfaces,
    highContrast ? 5.5 : 4.5,
    textDir,
  );

  // Borders
  const borderSubtleSeed = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, highContrast ? 0.42 : 0.14)
    : mixRgb(surfaceRgb, DARK_INK_RGB, highContrast ? 0.46 : 0.18);
  const borderSubtle = highContrast
    ? adjustLightnessForContrast(borderSubtleSeed, [surfaceRgb], 3.0, textDir)
    : borderSubtleSeed;

  const borderStrongSeed = isDark
    ? mixRgb(surfaceRgb, WHITE_RGB, highContrast ? 0.68 : 0.34)
    : mixRgb(surfaceRgb, DARK_INK_RGB, highContrast ? 0.68 : 0.44);
  const borderStrong = adjustLightnessForContrast(
    borderStrongSeed,
    [surfaceRgb],
    highContrast ? 4.5 : 3.0,
    textDir,
  );
  const borderOutline = borderStrong;

  // Accent
  const accentHsl = rgbToHsl(accentRgb);
  const accentHoverRgb = hslToRgb({
    h: accentHsl.h,
    s: clamp(accentHsl.s * 1.05, 0, 1),
    l: isDark
      ? clamp(accentHsl.l + 0.06, 0.1, 0.92)
      : clamp(accentHsl.l - 0.07, 0.12, 0.88),
  });
  const accentSoftRgb = mixRgb(surfaceRgb, accentRgb, isDark ? 0.18 : 0.12);
  const accentFgRgb = pickBestInk(accentRgb);

  // Financial / Status colors (honoring default vs blue_orange CVD mode)
  const gainBase = isCvd
    ? isDark
      ? { r: 96, g: 165, b: 250 }
      : { r: 29, g: 78, b: 216 }
    : isDark
      ? { r: 52, g: 211, b: 153 }
      : { r: 4, g: 120, b: 87 };
  const lossBase = isCvd
    ? isDark
      ? { r: 251, g: 146, b: 60 }
      : { r: 194, g: 65, b: 12 }
    : isDark
      ? { r: 248, g: 113, b: 113 }
      : { r: 185, g: 28, b: 28 };
  const warnBase = isDark
    ? { r: 251, g: 191, b: 36 }
    : { r: 146, g: 64, b: 14 };

  const gainSoft = mixRgb(surfaceRgb, gainBase, isDark ? 0.18 : 0.12);
  const gainBorder = mixRgb(surfaceRgb, gainBase, isDark ? 0.45 : 0.48);
  const gainText = adjustLightnessForContrast(
    gainBase,
    [surfaceRgb, gainSoft],
    highContrast ? 5.5 : 4.5,
    textDir,
  );
  const onGain = pickBestInk(gainBase);

  const lossSoft = mixRgb(surfaceRgb, lossBase, isDark ? 0.18 : 0.12);
  const lossBorder = mixRgb(surfaceRgb, lossBase, isDark ? 0.45 : 0.48);
  const lossText = adjustLightnessForContrast(
    lossBase,
    [surfaceRgb, lossSoft],
    highContrast ? 5.5 : 4.5,
    textDir,
  );
  const onLoss = pickBestInk(lossBase);

  const warnSoft = mixRgb(surfaceRgb, warnBase, isDark ? 0.18 : 0.14);
  const warnBorder = mixRgb(surfaceRgb, warnBase, isDark ? 0.45 : 0.5);
  const warnText = adjustLightnessForContrast(
    warnBase,
    [surfaceRgb, warnSoft],
    highContrast ? 5.5 : 4.5,
    textDir,
  );
  const onWarn = pickBestInk(warnBase);

  // Chart series (distinct accessible hues derived cleanly without hex literals)
  const chartSeries1 = adjustLightnessForContrast(
    isDark ? { r: 192, g: 132, b: 252 } : { r: 126, g: 34, b: 206 },
    [surfaceReadingWell],
    3.5,
    textDir,
  );
  const chartSeries2 = adjustLightnessForContrast(
    isDark ? { r: 45, g: 212, b: 191 } : { r: 15, g: 118, b: 110 },
    [surfaceReadingWell],
    3.5,
    textDir,
  );
  const chartSeries3 = adjustLightnessForContrast(
    isDark ? { r: 244, g: 114, b: 182 } : { r: 190, g: 24, b: 93 },
    [surfaceReadingWell],
    3.5,
    textDir,
  );
  const chartSeries4 = adjustLightnessForContrast(
    isDark ? { r: 163, g: 230, b: 53 } : { r: 77, g: 124, b: 15 },
    [surfaceReadingWell],
    3.5,
    textDir,
  );

  const chartHeldBase = isDark
    ? { r: 148, g: 163, b: 184 }
    : { r: 79, g: 90, b: 107 };
  const chartHeldSoft = mixRgb(surfaceRgb, chartHeldBase, isDark ? 0.2 : 0.12);
  const chartHeldText = adjustLightnessForContrast(
    chartHeldBase,
    [surfaceRgb, chartHeldSoft],
    4.5,
    textDir,
  );

  // Epistemic Trust Tiers (strictly orthogonal to P&L gain/loss & blue/orange CVD)
  const epistemicMinContrast = highContrast ? 5.5 : 4.5;
  const confirmedBase = isDark
    ? { r: 142, g: 197, b: 242 }
    : { r: 27, g: 74, b: 120 };
  const confirmedBg = mixRgb(surfaceRgb, confirmedBase, isDark ? 0.16 : 0.11);
  const confirmedBorder = mixRgb(surfaceRgb, confirmedBase, isDark ? 0.42 : 0.44);
  const confirmedFg = adjustLightnessForContrast(
    confirmedBase,
    [surfaceRgb, confirmedBg],
    epistemicMinContrast,
    textDir,
  );

  const corroboratedBase = isDark
    ? { r: 126, g: 211, b: 223 }
    : { r: 18, g: 80, b: 94 };
  const corroboratedBg = mixRgb(surfaceRgb, corroboratedBase, isDark ? 0.16 : 0.11);
  const corroboratedBorder = mixRgb(surfaceRgb, corroboratedBase, isDark ? 0.42 : 0.44);
  const corroboratedFg = adjustLightnessForContrast(
    corroboratedBase,
    [surfaceRgb, corroboratedBg],
    epistemicMinContrast,
    textDir,
  );

  const singleBase = isDark
    ? { r: 188, g: 194, b: 204 }
    : { r: 62, g: 68, b: 79 };
  const singleBg = mixRgb(surfaceRgb, singleBase, isDark ? 0.16 : 0.11);
  const singleBorder = mixRgb(surfaceRgb, singleBase, isDark ? 0.40 : 0.42);
  const singleFg = adjustLightnessForContrast(
    singleBase,
    [surfaceRgb, singleBg],
    epistemicMinContrast,
    textDir,
  );

  const unverifiedBase = isDark
    ? { r: 240, g: 197, b: 98 }
    : { r: 118, g: 71, b: 10 };
  const unverifiedBg = mixRgb(surfaceRgb, unverifiedBase, isDark ? 0.17 : 0.13);
  const unverifiedBorder = mixRgb(surfaceRgb, unverifiedBase, isDark ? 0.45 : 0.48);
  const unverifiedFg = adjustLightnessForContrast(
    unverifiedBase,
    [surfaceRgb, unverifiedBg],
    epistemicMinContrast,
    textDir,
  );

  // Scoped Control-Layer Toolbar & Alpha tokens
  const hairlineBorder = highContrast
    ? rgbToHex(borderStrong)
    : isDark
      ? rgbaStr(WHITE_RGB, 0.09)
      : rgbaStr(DARK_INK_RGB, 0.08);
  const hairlineBorderHover = highContrast
    ? rgbToHex(textPrimary)
    : isDark
      ? rgbaStr(WHITE_RGB, 0.15)
      : rgbaStr(DARK_INK_RGB, 0.14);
  const controlToolbarBg = highContrast
    ? rgbToHex(surfaceRgb)
    : rgbaStr(surfaceRgb, 0.5);
  const scrimBg = isDark
    ? rgbaStr(BLACK_RGB, 0.64)
    : rgbaStr(DARK_INK_RGB, 0.45);
  const chartGrid = isDark
    ? rgbaStr(WHITE_RGB, 0.08)
    : rgbaStr(DARK_INK_RGB, 0.08);
  const chartAreaOpacity = isDark
    ? relativeLuminance(canvasRgb) < 0.01
      ? '0.18'
      : '0.15'
    : '0.10';

  const vars: Record<string, string> = {
    // Surfaces (10)
    '--surface-lowest': rgbToHex(surfaceLowest),
    '--surface-canvas': normalized.canvas,
    '--surface-low': rgbToHex(surfaceLow),
    '--surface-default': normalized.surface,
    '--surface-elevated': rgbToHex(surfaceElevated),
    '--surface-high': rgbToHex(surfaceHigh),
    '--surface-highest': rgbToHex(surfaceHighest),
    '--surface-hover': rgbToHex(surfaceHover),
    '--surface-input': rgbToHex(surfaceInput),
    '--surface-reading-well': rgbToHex(surfaceReadingWell),
    // Text (3)
    '--text-primary': rgbToHex(textPrimary),
    '--text-secondary': rgbToHex(textSecondary),
    '--text-muted': rgbToHex(textMuted),
    // Borders (3)
    '--border-subtle': rgbToHex(borderSubtle),
    '--border-strong': rgbToHex(borderStrong),
    '--border-outline': rgbToHex(borderOutline),
    // Accent (4)
    '--accent': normalized.accent,
    '--accent-hover': rgbToHex(accentHoverRgb),
    '--accent-soft': rgbToHex(accentSoftRgb),
    '--accent-fg': rgbToHex(accentFgRgb),
    // Financial / Status (15)
    '--gain': rgbToHex(gainBase),
    '--gain-text': rgbToHex(gainText),
    '--gain-soft': rgbToHex(gainSoft),
    '--gain-border': rgbToHex(gainBorder),
    '--on-gain': rgbToHex(onGain),
    '--loss': rgbToHex(lossBase),
    '--loss-text': rgbToHex(lossText),
    '--loss-soft': rgbToHex(lossSoft),
    '--loss-border': rgbToHex(lossBorder),
    '--on-loss': rgbToHex(onLoss),
    '--warn': rgbToHex(warnBase),
    '--warn-text': rgbToHex(warnText),
    '--warn-soft': rgbToHex(warnSoft),
    '--warn-border': rgbToHex(warnBorder),
    '--on-warn': rgbToHex(onWarn),
    // Charts (10)
    '--chart-series-1': rgbToHex(chartSeries1),
    '--chart-series-2': rgbToHex(chartSeries2),
    '--chart-series-3': rgbToHex(chartSeries3),
    '--chart-series-4': rgbToHex(chartSeries4),
    '--chart-sma-50': rgbToHex(chartSeries1),
    '--chart-sma-200': rgbToHex(chartSeries2),
    '--chart-held': rgbToHex(chartHeldBase),
    '--chart-held-soft': rgbToHex(chartHeldSoft),
    '--chart-held-text': rgbToHex(chartHeldText),
    '--chart-catalyst-fg': rgbToHex(WHITE_RGB),
    // Alpha / Extra (6)
    '--hairline-border': hairlineBorder,
    '--hairline-border-hover': hairlineBorderHover,
    '--control-toolbar-bg': controlToolbarBg,
    '--scrim-bg': scrimBg,
    '--chart-grid': chartGrid,
    '--chart-area-opacity': chartAreaOpacity,
    // Epistemic Trust Tiers (12)
    '--epistemic-confirmed-fg': rgbToHex(confirmedFg),
    '--epistemic-confirmed-bg': rgbToHex(confirmedBg),
    '--epistemic-confirmed-border': rgbToHex(confirmedBorder),
    '--epistemic-corroborated-fg': rgbToHex(corroboratedFg),
    '--epistemic-corroborated-bg': rgbToHex(corroboratedBg),
    '--epistemic-corroborated-border': rgbToHex(corroboratedBorder),
    '--epistemic-single-fg': rgbToHex(singleFg),
    '--epistemic-single-bg': rgbToHex(singleBg),
    '--epistemic-single-border': rgbToHex(singleBorder),
    '--epistemic-unverified-fg': rgbToHex(unverifiedFg),
    '--epistemic-unverified-bg': rgbToHex(unverifiedBg),
    '--epistemic-unverified-border': rgbToHex(unverifiedBorder),
  };

  return {
    vars,
    isDark,
    metaThemeColor: normalized.canvas,
    statusBarStyle: 'default',
  };
}
