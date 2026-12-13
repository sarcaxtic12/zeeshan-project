#!/usr/bin/env node
/**
 * W3C DTCG 2025.10 Token Compiler for Meridian V2
 * Reads tokens/*.tokens.json, validates strictly downward tier references,
 * and emits:
 *   - apps/web/src/styles/tokens.generated.css
 *   - apps/web/src/design-system/tokens.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const TOKENS_DIR = path.join(REPO_ROOT, 'tokens');

function readJson(fileName) {
  return JSON.parse(
    fs.readFileSync(path.join(TOKENS_DIR, fileName), 'utf8'),
  );
}

const primitive = readJson('primitive.tokens.json');
const semanticLight = readJson('semantic.light.tokens.json');
const semanticSand = readJson('semantic.sand.tokens.json');
const semanticDark = readJson('semantic.dark.tokens.json');
const semanticMidnight = readJson('semantic.midnight.tokens.json');
const semanticEmerald = readJson('semantic.emerald.tokens.json');
const semanticObsidian = readJson('semantic.obsidian.tokens.json');
const semanticOled = readJson('semantic.oled.tokens.json');
const semanticHc = readJson('semantic.high-contrast.tokens.json');
const semanticCvd = readJson('semantic.cvd.tokens.json');
const semanticDensity = readJson('semantic.density.tokens.json');
const componentPill = readJson('component.pill.tokens.json');

function lookupPath(root, dotPath) {
  const parts = dotPath.split('.');
  let cur = root;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in cur) {
      cur = cur[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

function resolveToken(node, rootPool) {
  if (!node || typeof node !== 'object' || !('$value' in node)) {
    throw new Error(`Invalid DTCG token node: ${JSON.stringify(node)}`);
  }
  const val = node.$value;
  if (typeof val === 'string' && val.startsWith('{') && val.endsWith('}')) {
    const refPath = val.slice(1, -1);
    const target = lookupPath(rootPool, refPath);
    if (!target) {
      throw new Error(`Broken DTCG alias reference: ${val}`);
    }
    return resolveToken(target, rootPool);
  }
  return node;
}

function formatColorCss(token) {
  const val = token.$value;
  if (typeof val === 'string') return { hex: val, oklch: val };
  if (val && typeof val === 'object' && val.colorSpace === 'oklch') {
    const [l, c, h] = val.components;
    const hueStr = h === 'none' ? 'none' : String(h);
    return {
      hex: val.hex,
      oklch: `oklch(${l} ${c} ${hueStr})`,
    };
  }
  throw new Error(`Unsupported color token: ${JSON.stringify(token)}`);
}

function formatDimCss(token) {
  const val = token.$value;
  if (val && typeof val === 'object' && 'value' in val && 'unit' in val) {
    return `${val.value}${val.unit}`;
  }
  return String(val);
}

function resolveColorMap(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('$')) continue;
    const nextKey = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && '$value' in v) {
      out[nextKey] = formatColorCss(resolveToken(v, primitive));
    } else if (v && typeof v === 'object') {
      Object.assign(out, resolveColorMap(v, nextKey));
    }
  }
  return out;
}

const lightColors = resolveColorMap(semanticLight);
const sandColors = resolveColorMap(semanticSand);
const darkColors = resolveColorMap(semanticDark);
const midnightColors = resolveColorMap(semanticMidnight);
const emeraldColors = resolveColorMap(semanticEmerald);
const obsidianColors = resolveColorMap(semanticObsidian);
const oledColors = resolveColorMap(semanticOled);
const hcLightColors = resolveColorMap(semanticHc.light);
const hcDarkColors = resolveColorMap(semanticHc.dark);
const cvdLightColors = resolveColorMap(semanticCvd.light);
const cvdDarkColors = resolveColorMap(semanticCvd.dark);

const VAR_MAP = {
  'surface.lowest': '--surface-lowest',
  'surface.canvas': '--surface-canvas',
  'surface.low': '--surface-low',
  'surface.default': '--surface-default',
  'surface.elevated': '--surface-elevated',
  'surface.high': '--surface-high',
  'surface.highest': '--surface-highest',
  'surface.hover': '--surface-hover',
  'surface.input': '--surface-input',
  'surface.readingWell': '--surface-reading-well',
  'text.primary': '--text-primary',
  'text.secondary': '--text-secondary',
  'text.muted': '--text-muted',
  'border.subtle': '--border-subtle',
  'border.strong': '--border-strong',
  'border.outline': '--border-outline',
  'accent.default': '--accent',
  'accent.hover': '--accent-hover',
  'accent.soft': '--accent-soft',
  'accent.fg': '--accent-fg',
  'financial.gain': '--gain',
  'financial.gainText': '--gain-text',
  'financial.gainSoft': '--gain-soft',
  'financial.gainBorder': '--gain-border',
  'financial.onGain': '--on-gain',
  'financial.loss': '--loss',
  'financial.lossText': '--loss-text',
  'financial.lossSoft': '--loss-soft',
  'financial.lossBorder': '--loss-border',
  'financial.onLoss': '--on-loss',
  'financial.warn': '--warn',
  'financial.warnText': '--warn-text',
  'financial.warnSoft': '--warn-soft',
  'financial.warnBorder': '--warn-border',
  'financial.onWarn': '--on-warn',
  'chart.series1': '--chart-series-1',
  'chart.series2': '--chart-series-2',
  'chart.series3': '--chart-series-3',
  'chart.series4': '--chart-series-4',
  'chart.sma50': '--chart-sma-50',
  'chart.sma200': '--chart-sma-200',
  'chart.held': '--chart-held',
  'chart.heldSoft': '--chart-held-soft',
  'chart.heldText': '--chart-held-text',
  'chart.catalystFg': '--chart-catalyst-fg',
  'epistemic.confirmedFg': '--epistemic-confirmed-fg',
  'epistemic.confirmedBg': '--epistemic-confirmed-bg',
  'epistemic.confirmedBorder': '--epistemic-confirmed-border',
  'epistemic.corroboratedFg': '--epistemic-corroborated-fg',
  'epistemic.corroboratedBg': '--epistemic-corroborated-bg',
  'epistemic.corroboratedBorder': '--epistemic-corroborated-border',
  'epistemic.singleFg': '--epistemic-single-fg',
  'epistemic.singleBg': '--epistemic-single-bg',
  'epistemic.singleBorder': '--epistemic-single-border',
  'epistemic.unverifiedFg': '--epistemic-unverified-fg',
  'epistemic.unverifiedBg': '--epistemic-unverified-bg',
  'epistemic.unverifiedBorder': '--epistemic-unverified-border',
};

const OVERRIDE_VAR_MAP = {
  borderSubtle: '--border-subtle',
  borderStrong: '--border-strong',
  textSecondary: '--text-secondary',
  textMuted: '--text-muted',
  gain: '--gain',
  gainText: '--gain-text',
  gainSoft: '--gain-soft',
  gainBorder: '--gain-border',
  loss: '--loss',
  lossText: '--loss-text',
  lossSoft: '--loss-soft',
  lossBorder: '--loss-border',
};

function emitColorBlock(selector, colorMap, isDark, extraLines = []) {
  const lines = [`${selector} {`, `  color-scheme: ${isDark ? 'dark' : 'light'};`];
  for (const [key, val] of Object.entries(colorMap)) {
    const cssVar = VAR_MAP[key] || OVERRIDE_VAR_MAP[key];
    if (!cssVar) continue;
    lines.push(`  ${cssVar}: ${val.hex};`);
  }
  for (const line of extraLines) lines.push(`  ${line}`);
  lines.push('}');

  lines.push('@supports (color: oklch(0 0 0)) {');
  lines.push(`  ${selector} {`);
  for (const [key, val] of Object.entries(colorMap)) {
    const cssVar = VAR_MAP[key] || OVERRIDE_VAR_MAP[key];
    if (!cssVar) continue;
    lines.push(`    ${cssVar}: ${val.oklch};`);
  }
  lines.push('  }');
  lines.push('}');
  return lines.join('\n');
}

const radiiLines = [
  `:root {`,
  `  --radius-none: ${formatDimCss(primitive.radius.none)};`,
  `  --radius-xs: ${formatDimCss(primitive.radius.xs)};`,
  `  --radius-sm: ${formatDimCss(primitive.radius.sm)};`,
  `  --radius-md: ${formatDimCss(primitive.radius.md)};`,
  `  --radius-lg: ${formatDimCss(primitive.radius.lg)};`,
  `  --radius-lg-inc: ${formatDimCss(primitive.radius.lgIncreased)};`,
  `  --radius-xl: ${formatDimCss(primitive.radius.xl)};`,
  `  --radius-pill: ${formatDimCss(resolveToken(componentPill.pill.radius, primitive))};`,
  `  --radius-card: ${formatDimCss(resolveToken(componentPill.card.radius, primitive))};`,
  `  --radius-nested: max(4px, calc(var(--radius-card) - ${formatDimCss(componentPill.card.nestedInset)}));`,
  `  --radius-well: max(4px, calc(var(--radius-card) - ${formatDimCss(componentPill.card.wellInset)}));`,
  `  --radius-sheet: ${formatDimCss(resolveToken(componentPill.card.sheetRadius, primitive))};`,
  `  --radius-badge: ${formatDimCss(resolveToken(componentPill.card.badgeRoundedRadius, primitive))};`,
  `  --pill-sm-pad-text-h: ${formatDimCss(componentPill.pill.smPadTextH)};`,
  `  --pill-sm-pad-icon-h: ${formatDimCss(componentPill.pill.smPadIconH)};`,
  `  --pill-md-pad-text-h: ${formatDimCss(componentPill.pill.mdPadTextH)};`,
  `  --pill-md-pad-icon-h: ${formatDimCss(componentPill.pill.mdPadIconH)};`,
  `  --pill-lg-pad-text-h: ${formatDimCss(componentPill.pill.lgPadTextH)};`,
  `  --pill-lg-pad-icon-h: ${formatDimCss(componentPill.pill.lgPadIconH)};`,
  `  --control-toolbar-blur: 18px;`,
  `  --control-toolbar-saturate: 175%;`,
  `  --state-hover-opacity: ${primitive.state.hoverOpacity.$value};`,
  `  --state-focus-opacity: ${primitive.state.focusOpacity.$value};`,
  `  --state-pressed-opacity: ${primitive.state.pressedOpacity.$value};`,
  `  --state-dragged-opacity: ${primitive.state.draggedOpacity.$value};`,
  `  --state-disabled-opacity: ${primitive.state.disabledOpacity.$value};`,
  `  --motion-duration-instant: ${primitive.motion.duration.instant.$value};`,
  `  --motion-duration-micro: ${primitive.motion.duration.micro.$value};`,
  `  --motion-duration-fast: ${primitive.motion.duration.fast.$value};`,
  `  --motion-duration-normal: ${primitive.motion.duration.normal.$value};`,
  `  --motion-duration-exit: ${primitive.motion.duration.exit.$value};`,
  `  --motion-duration-drawer: ${primitive.motion.duration.drawer.$value};`,
  `  --motion-duration-drawer-exit: ${primitive.motion.duration.drawerExit.$value};`,
  `  --motion-duration-reduced: ${primitive.motion.duration.reduced.$value};`,
  `  --motion-ease-out: ${primitive.motion.easing.out.$value};`,
  `  --motion-ease-in-out: ${primitive.motion.easing.inOut.$value};`,
  `  --motion-ease-effects: ${primitive.motion.easing.effects.$value};`,
  `  --motion-ease-hover: ${primitive.motion.easing.hover.$value};`,
  `  --motion-ease-drawer: ${primitive.motion.easing.drawer.$value};`,
  `  --motion-ease-spring-snappy: ${primitive.motion.easing.springSnappy.$value};`,
  `  --motion-distance-xs: ${formatDimCss(primitive.motion.spatial.distanceXs)};`,
  `  --motion-distance-sm: ${formatDimCss(primitive.motion.spatial.distanceSm)};`,
  `  --motion-scale-enter: ${primitive.motion.spatial.scaleEnter.$value};`,
  `  --motion-scale-exit: ${primitive.motion.spatial.scaleExit.$value};`,
  `  --motion-scale-press: ${primitive.motion.spatial.scalePress.$value};`,
  `  --motion-spatial-fast: ${primitive.motion.standardFastSpatial.$value};`,
  `  --motion-spatial-default: ${primitive.motion.standardDefaultSpatial.$value};`,
  `  --motion-effects-fast: ${primitive.motion.standardFastEffects.$value};`,
  `  --motion-effects-default: ${primitive.motion.standardDefaultEffects.$value};`,
  `  --density-card-pad: ${formatDimCss(semanticDensity.comfortable.cardPad)};`,
  `  --density-section-gap: ${formatDimCss(semanticDensity.comfortable.sectionGap)};`,
  `  --density-row-py: ${formatDimCss(semanticDensity.comfortable.rowPy)};`,
  `}`,
].join('\n');

const densityCss = [
  `[data-density='compact'] {`,
  `  --density-card-pad: ${formatDimCss(semanticDensity.compact.cardPad)};`,
  `  --density-section-gap: ${formatDimCss(semanticDensity.compact.sectionGap)};`,
  `  --density-row-py: ${formatDimCss(semanticDensity.compact.rowPy)};`,
  `}`,
  `[data-density='comfortable'] {`,
  `  --density-card-pad: ${formatDimCss(semanticDensity.comfortable.cardPad)};`,
  `  --density-section-gap: ${formatDimCss(semanticDensity.comfortable.sectionGap)};`,
  `  --density-row-py: ${formatDimCss(semanticDensity.comfortable.rowPy)};`,
  `}`,
  `[data-density='spacious'] {`,
  `  --density-card-pad: ${formatDimCss(semanticDensity.spacious.cardPad)};`,
  `  --density-section-gap: ${formatDimCss(semanticDensity.spacious.sectionGap)};`,
  `  --density-row-py: ${formatDimCss(semanticDensity.spacious.rowPy)};`,
  `}`,
].join('\n');

const generatedCss = `/* AUTO-GENERATED by scripts/build-tokens.mjs from tokens/*.tokens.json — DO NOT EDIT DIRECTLY */
${radiiLines}

${densityCss}

${emitColorBlock(":root, [data-theme='daylight'], [data-theme='light']", lightColors, false, [
  '--hairline-border: rgba(17, 19, 24, 0.08);',
  '--hairline-border-hover: rgba(17, 19, 24, 0.14);',
  '--control-toolbar-bg: rgba(255, 255, 255, 0.50);',
  '--scrim-bg: rgba(17, 19, 24, 0.45);',
  '--chart-grid: rgba(17, 19, 24, 0.08);',
  '--chart-area-opacity: 0.10;',
])}

${emitColorBlock("[data-theme='sand']", sandColors, false, [
  '--hairline-border: rgba(25, 20, 14, 0.08);',
  '--hairline-border-hover: rgba(25, 20, 14, 0.14);',
  '--control-toolbar-bg: rgba(254, 252, 249, 0.50);',
  '--scrim-bg: rgba(25, 20, 14, 0.45);',
  '--chart-grid: rgba(25, 20, 14, 0.08);',
  '--chart-area-opacity: 0.10;',
])}

${emitColorBlock("[data-theme='twilight'], [data-theme='dark']", darkColors, true, [
  '--hairline-border: rgba(255, 255, 255, 0.08);',
  '--hairline-border-hover: rgba(255, 255, 255, 0.13);',
  '--control-toolbar-bg: rgba(27, 31, 39, 0.50);',
  '--scrim-bg: rgba(0, 0, 0, 0.62);',
  '--chart-grid: rgba(255, 255, 255, 0.08);',
  '--chart-area-opacity: 0.15;',
])}

${emitColorBlock("[data-theme='midnight']", midnightColors, true, [
  '--hairline-border: rgba(255, 255, 255, 0.08);',
  '--hairline-border-hover: rgba(255, 255, 255, 0.14);',
  '--control-toolbar-bg: rgba(24, 31, 46, 0.50);',
  '--scrim-bg: rgba(0, 0, 0, 0.64);',
  '--chart-grid: rgba(255, 255, 255, 0.08);',
  '--chart-area-opacity: 0.15;',
])}

${emitColorBlock("[data-theme='emerald']", emeraldColors, true, [
  '--hairline-border: rgba(255, 255, 255, 0.08);',
  '--hairline-border-hover: rgba(255, 255, 255, 0.14);',
  '--control-toolbar-bg: rgba(22, 35, 33, 0.50);',
  '--scrim-bg: rgba(0, 0, 0, 0.64);',
  '--chart-grid: rgba(255, 255, 255, 0.08);',
  '--chart-area-opacity: 0.15;',
])}

${emitColorBlock("[data-theme='obsidian']", obsidianColors, true, [
  '--hairline-border: rgba(255, 255, 255, 0.08);',
  '--hairline-border-hover: rgba(255, 255, 255, 0.14);',
  '--control-toolbar-bg: rgba(34, 31, 28, 0.50);',
  '--scrim-bg: rgba(0, 0, 0, 0.64);',
  '--chart-grid: rgba(255, 255, 255, 0.08);',
  '--chart-area-opacity: 0.15;',
])}

${emitColorBlock("[data-theme='oled']", { ...darkColors, ...oledColors }, true, [
  '--hairline-border: rgba(255, 255, 255, 0.12);',
  '--hairline-border-hover: rgba(255, 255, 255, 0.20);',
  '--control-toolbar-bg: rgba(11, 13, 17, 0.54);',
  '--scrim-bg: rgba(0, 0, 0, 0.72);',
  '--chart-grid: rgba(255, 255, 255, 0.10);',
  '--chart-area-opacity: 0.18;',
])}

${emitColorBlock("[data-contrast='high']:is(:root, [data-theme='daylight'], [data-theme='light'], [data-theme='sand'])", hcLightColors, false, [
  '--hairline-border: #737B88;',
  '--hairline-border-hover: #111318;',
  '--control-toolbar-bg: #FFFFFF;',
])}

${emitColorBlock("[data-contrast='high']:is([data-theme='twilight'], [data-theme='dark'], [data-theme='midnight'], [data-theme='emerald'], [data-theme='obsidian'], [data-theme='oled'])", hcDarkColors, true, [
  '--hairline-border: #6B7280;',
  '--hairline-border-hover: #B4BBC6;',
  '--control-toolbar-bg: #15181E;',
])}

@media (prefers-contrast: more) {
  :root, [data-theme='daylight'], [data-theme='light'], [data-theme='sand'] {
    --border-subtle: ${hcLightColors.borderSubtle.hex};
    --border-strong: ${hcLightColors.borderStrong.hex};
    --hairline-border: ${hcLightColors.borderSubtle.hex};
    --control-toolbar-bg: #FFFFFF;
  }
  [data-theme='twilight'], [data-theme='dark'], [data-theme='midnight'], [data-theme='emerald'], [data-theme='obsidian'], [data-theme='oled'] {
    --border-subtle: ${hcDarkColors.borderSubtle.hex};
    --border-strong: ${hcDarkColors.borderStrong.hex};
    --hairline-border: ${hcDarkColors.borderSubtle.hex};
    --control-toolbar-bg: #15181E;
  }
}

${emitColorBlock("[data-palette='blue_orange']:is(:root, [data-theme='daylight'], [data-theme='light'], [data-theme='sand'])", cvdLightColors, false)}

${emitColorBlock("[data-palette='blue_orange']:is([data-theme='twilight'], [data-theme='dark'], [data-theme='midnight'], [data-theme='emerald'], [data-theme='obsidian'], [data-theme='oled'])", cvdDarkColors, true)}
`;

const cssOutPath = path.join(REPO_ROOT, 'apps', 'web', 'src', 'styles', 'tokens.generated.css');
fs.mkdirSync(path.dirname(cssOutPath), { recursive: true });
fs.writeFileSync(cssOutPath, generatedCss, 'utf8');

function emitSurfaceHexEntry(name, colors) {
  return [
    `  ${name}: {`,
    `    canvas: '${colors['surface.canvas'].hex}',`,
    `    card: '${colors['surface.default'].hex}',`,
    `    lowest: '${colors['surface.lowest'].hex}',`,
    `    low: '${colors['surface.low'].hex}',`,
    `    high: '${colors['surface.high'].hex}',`,
    `    highest: '${colors['surface.highest'].hex}',`,
    `  },`,
  ].join('\n');
}

const oledFullColors = { ...darkColors, ...oledColors };

const customThemeStarterDefs = [
  { id: 'obsidian', label: 'Warm Obsidian', polarity: 'dark', colors: obsidianColors },
  { id: 'daylight', label: 'Daylight Mist', polarity: 'light', colors: lightColors },
  { id: 'midnight', label: 'Midnight Navy', polarity: 'dark', colors: midnightColors },
  { id: 'emerald', label: 'Emerald Slate', polarity: 'dark', colors: emeraldColors },
  { id: 'sand', label: 'Soft Sand', polarity: 'light', colors: sandColors },
  { id: 'oled', label: 'OLED Black', polarity: 'dark', colors: oledFullColors },
];

function emitCustomThemeStarterEntry({ id, label, polarity, colors }) {
  return [
    `  {`,
    `    id: '${id}',`,
    `    label: '${label}',`,
    `    polarity: '${polarity}',`,
    `    canvas: '${colors['surface.canvas'].hex.toUpperCase()}',`,
    `    surface: '${colors['surface.default'].hex.toUpperCase()}',`,
    `    accent: '${colors['accent.default'].hex.toUpperCase()}',`,
    `  },`,
  ].join('\n');
}

const tsOut = `/* AUTO-GENERATED by scripts/build-tokens.mjs from tokens/*.tokens.json — DO NOT EDIT DIRECTLY */
export const THEME_META_COLORS = {
  daylight: '${lightColors['surface.canvas'].hex}',
  sand: '${sandColors['surface.canvas'].hex}',
  twilight: '${darkColors['surface.canvas'].hex}',
  midnight: '${midnightColors['surface.canvas'].hex}',
  emerald: '${emeraldColors['surface.canvas'].hex}',
  obsidian: '${obsidianColors['surface.canvas'].hex}',
  oled: '${oledColors['surface.canvas'].hex}',
} as const;

export const TOKEN_SURFACE_HEX = {
${emitSurfaceHexEntry('daylight', lightColors)}
${emitSurfaceHexEntry('sand', sandColors)}
${emitSurfaceHexEntry('twilight', darkColors)}
${emitSurfaceHexEntry('midnight', midnightColors)}
${emitSurfaceHexEntry('emerald', emeraldColors)}
${emitSurfaceHexEntry('obsidian', obsidianColors)}
${emitSurfaceHexEntry('oled', oledColors)}
} as const;

export interface CustomThemeStarter {
  readonly id: 'obsidian' | 'daylight' | 'midnight' | 'emerald' | 'sand' | 'oled';
  readonly label: string;
  readonly polarity: 'light' | 'dark';
  readonly canvas: string;
  readonly surface: string;
  readonly accent: string;
}

export const CUSTOM_THEME_STARTERS = [
${customThemeStarterDefs.map(emitCustomThemeStarterEntry).join('\n')}
] as const satisfies readonly CustomThemeStarter[];

export const DEFAULT_CUSTOM_THEME = {
  canvas: '${obsidianColors['surface.canvas'].hex.toUpperCase()}',
  surface: '${obsidianColors['surface.default'].hex.toUpperCase()}',
  accent: '${obsidianColors['accent.default'].hex.toUpperCase()}',
} as const;

export const DESIGN_RADII_PX = {
  none: ${primitive.radius.none.$value.value},
  xs: ${primitive.radius.xs.$value.value},
  sm: ${primitive.radius.sm.$value.value},
  md: ${primitive.radius.md.$value.value},
  lg: ${primitive.radius.lg.$value.value},
  lgIncreased: ${primitive.radius.lgIncreased.$value.value},
  xl: ${primitive.radius.xl.$value.value},
  pill: ${primitive.radius.pill.$value.value},
} as const;
`;

const tsOutPath = path.join(REPO_ROOT, 'apps', 'web', 'src', 'design-system', 'tokens.ts');
fs.mkdirSync(path.dirname(tsOutPath), { recursive: true });
fs.writeFileSync(tsOutPath, tsOut, 'utf8');

console.log('Generated tokens.generated.css and design-system/tokens.ts from tokens/*.tokens.json');
