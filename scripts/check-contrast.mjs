#!/usr/bin/env node
/**
 * Dual WCAG 2.2 AA & APCA (Lc) Contrast Gate for Meridian V2 tokens.
 * Verifies every foreground/background semantic color pair across all 7 themes
 * (Daylight, Sand, Twilight, Midnight, Emerald, Obsidian, OLED) and their
 * High-Contrast and Colorblind-Safe (Blue/Orange) modes.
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
const semanticSand = readJson('semantic.sand.tokens.json');
const semanticDark = readJson('semantic.dark.tokens.json');
const semanticMidnight = readJson('semantic.midnight.tokens.json');
const semanticEmerald = readJson('semantic.emerald.tokens.json');
const semanticObsidian = readJson('semantic.obsidian.tokens.json');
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

const baseThemes = {
  daylight: flatten(semanticLight),
  sand: flatten(semanticSand),
  twilight: flatten(semanticDark),
  midnight: flatten(semanticMidnight),
  emerald: flatten(semanticEmerald),
  obsidian: flatten(semanticObsidian),
  oled: { ...flatten(semanticDark), ...flatten(semanticOled) },
};

function withHc(base, hcSection) {
  return {
    ...base,
    'border.subtle': resolveColor(hcSection.borderSubtle),
    'border.strong': resolveColor(hcSection.borderStrong),
    'text.secondary': resolveColor(hcSection.textSecondary),
    'text.muted': resolveColor(hcSection.textMuted),
  };
}

function withCvd(base, cvdSection) {
  return {
    ...base,
    'financial.gain': resolveColor(cvdSection.gain),
    'financial.gainText': resolveColor(cvdSection.gainText),
    'financial.gainSoft': resolveColor(cvdSection.gainSoft),
    'financial.loss': resolveColor(cvdSection.loss),
    'financial.lossText': resolveColor(cvdSection.lossText),
    'financial.lossSoft': resolveColor(cvdSection.lossSoft),
  };
}

const modes = {
  ...baseThemes,
  daylight_hc: withHc(baseThemes.daylight, semanticHc.light),
  sand_hc: withHc(baseThemes.sand, semanticHc.light),
  twilight_hc: withHc(baseThemes.twilight, semanticHc.dark),
  midnight_hc: withHc(baseThemes.midnight, semanticHc.dark),
  emerald_hc: withHc(baseThemes.emerald, semanticHc.dark),
  obsidian_hc: withHc(baseThemes.obsidian, semanticHc.dark),
  oled_hc: withHc(baseThemes.oled, semanticHc.dark),
  daylight_cvd: withCvd(baseThemes.daylight, semanticCvd.light),
  sand_cvd: withCvd(baseThemes.sand, semanticCvd.light),
  twilight_cvd: withCvd(baseThemes.twilight, semanticCvd.dark),
  midnight_cvd: withCvd(baseThemes.midnight, semanticCvd.dark),
  emerald_cvd: withCvd(baseThemes.emerald, semanticCvd.dark),
  obsidian_cvd: withCvd(baseThemes.obsidian, semanticCvd.dark),
  oled_cvd: withCvd(baseThemes.oled, semanticCvd.dark),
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
  { name: 'Epistemic Confirmed fg on bg', fg: 'epistemic.confirmedFg', bg: 'epistemic.confirmedBg', minWcag: 4.5, minLc: 60 },
  { name: 'Epistemic Confirmed fg on card', fg: 'epistemic.confirmedFg', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
  { name: 'Epistemic Corroborated fg on bg', fg: 'epistemic.corroboratedFg', bg: 'epistemic.corroboratedBg', minWcag: 4.5, minLc: 60 },
  { name: 'Epistemic Corroborated fg on card', fg: 'epistemic.corroboratedFg', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
  { name: 'Epistemic Single Source fg on bg', fg: 'epistemic.singleFg', bg: 'epistemic.singleBg', minWcag: 4.5, minLc: 60 },
  { name: 'Epistemic Single Source fg on card', fg: 'epistemic.singleFg', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
  { name: 'Epistemic Unverified fg on bg', fg: 'epistemic.unverifiedFg', bg: 'epistemic.unverifiedBg', minWcag: 4.5, minLc: 60 },
  { name: 'Epistemic Unverified fg on card', fg: 'epistemic.unverifiedFg', bg: 'surface.default', minWcag: 4.5, minLc: 60 },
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
