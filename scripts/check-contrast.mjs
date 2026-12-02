#!/usr/bin/env node
/**
 * Dual WCAG 2.2 AA & APCA (Lc) Contrast Gate for Meridian V2 tokens.
 * Verifies every foreground/background semantic color pair across Light, Dark,
 * OLED, High-Contrast, and Colorblind-Safe (Blue/Orange) modes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Color from 'colorjs.io';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const TOKENS_DIR = path.join(REPO_ROOT, 'tokens');

function readJson(fileName) {
  return JSON.parse(fs.readFileSync(path.join(TOKENS_DIR, fileName), 'utf8'));
}

const primitive = readJson('primitive.tokens.json');
const semanticLight = readJson('semantic.light.tokens.json');
const semanticDark = readJson('semantic.dark.tokens.json');
const semanticOled = readJson('semantic.oled.tokens.json');
const semanticHc = readJson('semantic.high-contrast.tokens.json');
const semanticCvd = readJson('semantic.cvd.tokens.json');

function lookup(root, dotPath) {
  return dotPath.split('.').reduce((acc, p) => (acc && typeof acc === 'object' ? acc[p] : undefined), root);
}

function resolveColor(node) {
  const val = node.$value;
  if (typeof val === 'string' && val.startsWith('{') && val.endsWith('}')) {
    const target = lookup(primitive, val.slice(1, -1));
    if (!target) throw new Error(`Broken ref ${val}`);
    return resolveColor(target);
  }
  return val.hex;
}

function flatten(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('$')) continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && '$value' in v) out[key] = resolveColor(v);
    else if (v && typeof v === 'object') Object.assign(out, flatten(v, key));
  }
  return out;
}

const modes = {
  light: flatten(semanticLight),
  dark: flatten(semanticDark),
  oled: { ...flatten(semanticDark), ...flatten(semanticOled) },
  light_hc: {
    ...flatten(semanticLight),
    'border.subtle': resolveColor(semanticHc.light.borderSubtle),
    'border.strong': resolveColor(semanticHc.light.borderStrong),
    'text.secondary': resolveColor(semanticHc.light.textSecondary),
    'text.muted': resolveColor(semanticHc.light.textMuted),
  },
  dark_hc: {
    ...flatten(semanticDark),
    'border.subtle': resolveColor(semanticHc.dark.borderSubtle),
    'border.strong': resolveColor(semanticHc.dark.borderStrong),
    'text.secondary': resolveColor(semanticHc.dark.textSecondary),
    'text.muted': resolveColor(semanticHc.dark.textMuted),
  },
  light_cvd: {
    ...flatten(semanticLight),
    'financial.gain': resolveColor(semanticCvd.light.gain),
    'financial.gainText': resolveColor(semanticCvd.light.gainText),
    'financial.gainSoft': resolveColor(semanticCvd.light.gainSoft),
    'financial.loss': resolveColor(semanticCvd.light.loss),
    'financial.lossText': resolveColor(semanticCvd.light.lossText),
    'financial.lossSoft': resolveColor(semanticCvd.light.lossSoft),
  },
  dark_cvd: {
    ...flatten(semanticDark),
    'financial.gain': resolveColor(semanticCvd.dark.gain),
    'financial.gainText': resolveColor(semanticCvd.dark.gainText),
    'financial.gainSoft': resolveColor(semanticCvd.dark.gainSoft),
    'financial.loss': resolveColor(semanticCvd.dark.loss),
    'financial.lossText': resolveColor(semanticCvd.dark.lossText),
    'financial.lossSoft': resolveColor(semanticCvd.dark.lossSoft),
  },
};

const PAIRS = [
  { name: 'Primary text on canvas', fg: 'text.primary', bg: 'surface.canvas', minWcag: 4.5, minLc: 75 },
  { name: 'Primary text on card', fg: 'text.primary', bg: 'surface.default', minWcag: 4.5, minLc: 75 },
  { name: 'Secondary text on card', fg: 'text.secondary', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
  { name: 'Muted text on card', fg: 'text.muted', bg: 'surface.default', minWcag: 4.5, minLc: 58 },
  { name: 'Muted text on elevated', fg: 'text.muted', bg: 'surface.elevated', minWcag: 4.5, minLc: 55 },
  { name: 'Accent pill ink on accent', fg: 'accent.fg', bg: 'accent.default', minWcag: 4.5, minLc: 60 },
  { name: 'Gain text on card', fg: 'financial.gainText', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
  { name: 'Gain text on gainSoft', fg: 'financial.gainText', bg: 'financial.gainSoft', minWcag: 4.5, minLc: 60 },
  { name: 'Loss text on card', fg: 'financial.lossText', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
  { name: 'Loss text on lossSoft', fg: 'financial.lossText', bg: 'financial.lossSoft', minWcag: 4.5, minLc: 60 },
  { name: 'Warn text on card', fg: 'financial.warnText', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
  { name: 'Warn text on warnSoft', fg: 'financial.warnText', bg: 'financial.warnSoft', minWcag: 4.5, minLc: 60 },
  { name: 'Held text on heldSoft', fg: 'chart.heldText', bg: 'chart.heldSoft', minWcag: 4.5, minLc: 60 },
  { name: 'Input outline (SC 1.4.11)', fg: 'border.outline', bg: 'surface.default', minWcag: 3.0, minLc: 0 },
];

let failures = 0;
let checked = 0;

for (const [modeName, tokens] of Object.entries(modes)) {
  for (const pair of PAIRS) {
    const fgHex = tokens[pair.fg];
    const bgHex = tokens[pair.bg];
    const fg = new Color(fgHex);
    const bg = new Color(bgHex);
    const wcag = fg.contrast(bg, 'WCAG21');
    const apca = Math.abs(bg.contrast(fg, 'APCA'));
    checked += 1;

    if (wcag < pair.minWcag || apca < pair.minLc) {
      console.error(
        `FAIL [${modeName}] ${pair.name} (${fgHex} on ${bgHex}): WCAG=${wcag.toFixed(2)} (need >=${pair.minWcag}), |Lc|=${apca.toFixed(1)} (need >=${pair.minLc})`,
      );
      failures += 1;
    }
  }
}

if (failures > 0) {
  console.error(`\nContrast gate failed with ${failures} violation(s) out of ${checked} pairs.`);
  process.exit(1);
}

console.log(`Contrast gate PASSED: ${checked}/${checked} token pairs cleared WCAG 2.2 AA and APCA Lc.`);
