#!/usr/bin/env node
/**
 * UI Design-System Token & Boundary Linter for Meridian V2.
 *
 * Enforces:
 * 1. Zero hardcoded #hex colors in non-test TS/TSX (outside generated tokens.ts)
 * 2. Zero raw Tailwind palette utility classes (e.g. bg-slate-900, text-white)
 * 3. Zero transition-all utilities
 * 4. Zero arbitrary rounded-[...] or raw Tailwind size radii (rounded-sm/md/lg/xl/2xl/3xl)
 * 5. Zero sub-12px font utilities (text-[8px]..text-[11px])
 * 6. Zero backdrop-blur / backdrop-filter in non-test TS/TSX, and
 *    backdrop-filter in CSS strictly scoped to .control-toolbar-surface
 * 7. Zero raw form toggles (<input type="checkbox|radio">, role="switch|radiogroup")
 *    outside apps/web/src/design-system/ (no-raw-form-toggles)
 * 8. Zero cross-feature deep imports inside apps/web/src/features/<feature>/
 *    (no-cross-feature-deep-import; must import via feature barrel)
 * 9. Zero nested FlatDataCard inside FlatDataCard or readingWell wrapping
 *    NewsCard/NewsFeed (no-nested-flat-data-card)
 * 10. Stylelint pass on apps/web/src/styles/tokens.css & tokens.generated.css
 * 11. WCAG 2.2 AA & APCA Lc contrast gate via scripts/check-contrast.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const WEB_SRC_DIR = path.join(REPO_ROOT, 'apps', 'web', 'src');
const TOKENS_CSS_PATH = path.join(WEB_SRC_DIR, 'styles', 'tokens.css');
const TOKENS_GENERATED_CSS_PATH = path.join(
  WEB_SRC_DIR,
  'styles',
  'tokens.generated.css',
);
const GENERATED_TOKENS_TS_PATH = path.normalize(
  path.join(WEB_SRC_DIR, 'design-system', 'tokens.ts'),
);
const TESTS_DIR_PREFIX = path.normalize(path.join(WEB_SRC_DIR, '__tests__')) + path.sep;

/**
 * Strip JS/TS block comments and line comments while preserving newlines
 * so reported line numbers remain exact. String and template literals are
 * preserved so URLs like https://... are not treated as comments.
 */
function stripTsCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  let quote = null; // "'", '"', or '`'

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < len) {
        out += '  ';
        i += 2;
      }
      continue;
    }

    // Avoid treating protocol slashes (http://, https://) in JSX text as comments
    const prev = i > 0 ? source[i - 1] : '';
    if (ch === '/' && next === '/' && prev !== ':' && prev !== '\\') {
      while (i < len && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Strip CSS /* ... *\/ comments while preserving newlines.
 */
function stripCssCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  const len = source.length;

  while (i < len) {
    if (source[i] === '/' && source[i + 1] === '*') {
      out += '  ';
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < len) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    out += source[i];
    i += 1;
  }

  return out;
}

function walkTsFiles(dir, results = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const normalized = path.normalize(fullPath);

    if (entry.isDirectory()) {
      if (normalized + path.sep === TESTS_DIR_PREFIX) continue;
      walkTsFiles(fullPath, results);
      continue;
    }

    if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
    if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
    if (normalized === GENERATED_TOKENS_TS_PATH) continue;

    results.push(fullPath);
  }
  return results;
}

const TS_RULES = [
  {
    id: 'no-hex-colors',
    message: 'Hardcoded #hex color found; use CSS custom properties / semantic tokens',
    regex: /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g,
  },
  {
    id: 'no-raw-tailwind-palette',
    message: 'Raw Tailwind palette color class found; use semantic tokens instead',
    regex: /\b(?:bg|text|border|ring|from|via|to)-(?:white|black|slate|gray|zinc|neutral|stone|red|rose|pink|fuchsia|purple|violet|indigo|blue|sky|cyan|teal|emerald|green|lime|yellow|amber|orange)(?:-[0-9]{2,3})?(?:\/[0-9]+)?\b/g,
  },
  {
    id: 'no-transition-all',
    message: 'Avoid transition-all; specify exact transitioned properties',
    regex: /\btransition-all\b/g,
  },
  {
    id: 'no-arbitrary-radius',
    message: 'Arbitrary border radius rounded-[...] found; use semantic radius classes',
    regex: /\brounded-\[[^\]]+\]/g,
  },
  {
    id: 'no-raw-tailwind-radius',
    message:
      'Raw Tailwind radius utility (rounded-sm/md/lg/xl/2xl/3xl) found; use uxRadius(...), uxSurface(...), or <SurfaceTile>',
    regex: /\brounded-(?:[trblsexy]-)?(?:sm|md|lg|xl|2xl|3xl)\b/g,
  },
  {
    id: 'no-sub-12px-font',
    message: 'Sub-12px font size utility found; minimum body/label size is 12px (text-xs)',
    regex: /\btext-\[(?:[0-9]|1[01])(?:\.[0-9]+)?px\]/g,
  },
  {
    id: 'no-backdrop-blur',
    message: 'backdrop-blur / backdrop-filter is forbidden in TS/TSX; use .control-toolbar-surface only on control docks',
    regex: /backdrop-blur|backdrop-filter/g,
  },
];

const DESIGN_SYSTEM_REL_PREFIX = 'apps/web/src/design-system/';
const FEATURE_FILE_RE = /^apps\/web\/src\/features\/([^/]+)\//;
const FEATURE_TARGET_RE = /^apps\/web\/src\/features\/([^/]+)(?:\/(.*))?$/;
const BARREL_SUBPATH_RE = /^(?:index(?:\.(?:ts|tsx|js|jsx|mjs))?)?$/;

function lineNumberAt(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

/**
 * Rule: no-raw-form-toggles
 * Ban <input type="checkbox">, <input type="radio">, and hand-rolled
 * role="switch" / role="radiogroup" outside apps/web/src/design-system/.
 */
function scanRawFormToggles(relPath, stripped, violations) {
  if (relPath.startsWith(DESIGN_SYSTEM_REL_PREFIX)) return;

  const patterns = [
    {
      regex:
        /<input\b[^>]*\btype\s*=\s*(?:["'](?:checkbox|radio)["']|\{\s*["'](?:checkbox|radio)["']\s*\})/gi,
      message:
        'Raw checkbox/radio <input> is forbidden outside design-system/; use AppPillSwitch or AppPillSegmentedControl',
    },
    {
      regex:
        /\brole\s*=\s*(?:["'](?:switch|radiogroup)["']|\{\s*["'](?:switch|radiogroup)["']\s*\})/g,
      message:
        'Hand-rolled role="switch" / role="radiogroup" is forbidden outside design-system/; use AppPillSwitch or AppPillSegmentedControl',
    },
  ];

  for (const { regex, message } of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(stripped)) !== null) {
      violations.push({
        file: relPath,
        line: lineNumberAt(stripped, match.index),
        rule: 'no-raw-form-toggles',
        token: match[0].replace(/\s+/g, ' ').trim(),
        message,
      });
    }
  }
}

/**
 * Rule: no-cross-feature-deep-import
 * Inside apps/web/src/features/<featureA>/, ban importing deep internal paths
 * from another feature (../<featureB>/<internalFile>); cross-feature imports
 * must go through the feature's barrel (../<featureB> or ../<featureB>/index).
 */
function scanCrossFeatureDeepImports(relPath, stripped, violations) {
  const fileMatch = FEATURE_FILE_RE.exec(relPath);
  if (!fileMatch) return;

  const currentFeature = fileMatch[1];
  const fileDir = path.posix.dirname(relPath);

  const importPatterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /^\s*import\s+['"]([^'"]+)['"]/gm,
  ];

  const seenOffsets = new Set();

  for (const regex of importPatterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(stripped)) !== null) {
      if (seenOffsets.has(match.index)) continue;
      seenOffsets.add(match.index);

      const specifier = match[1];
      if (!specifier.startsWith('.')) continue;

      const resolved = path.posix.normalize(path.posix.join(fileDir, specifier));
      const targetMatch = FEATURE_TARGET_RE.exec(resolved);
      if (!targetMatch) continue;

      const targetFeature = targetMatch[1];
      const subPath = targetMatch[2] ?? '';
      if (targetFeature !== currentFeature && !BARREL_SUBPATH_RE.test(subPath)) {
        violations.push({
          file: relPath,
          line: lineNumberAt(stripped, match.index),
          rule: 'no-cross-feature-deep-import',
          token: specifier,
          message: `Cross-feature deep import from "${targetFeature}" is forbidden; import via feature barrel "../${targetFeature}" instead`,
        });
      }
    }
  }
}

/**
 * Find the end index (position of closing '>') of a JSX opening tag starting
 * right after the component name, respecting quoted strings and nested { ... }
 * expressions so arrow functions (=>) inside props do not close the tag early.
 */
function findJsxOpenTagEnd(source, startIdx) {
  let i = startIdx;
  const len = source.length;
  let braceDepth = 0;
  let quote = null;

  while (i < len) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\' && i + 1 < len) {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (braceDepth > 0) braceDepth -= 1;
      i += 1;
      continue;
    }

    if (ch === '>' && braceDepth === 0) {
      return i;
    }

    i += 1;
  }

  return -1;
}

/**
 * Rule: no-nested-flat-data-card
 * Flag FlatDataCard rendered directly inside another FlatDataCard, or a
 * readingWell container (FlatDataCard/GlassVessel with readingWell) wrapping
 * NewsCard or NewsFeed.
 */
function scanNestedFlatDataCards(relPath, stripped, violations) {
  if (relPath.startsWith(DESIGN_SYSTEM_REL_PREFIX)) return;
  if (!relPath.endsWith('.tsx')) return;

  const tagRegex = /<(\/?)(FlatDataCard|GlassVessel|NewsCard|NewsFeed)(?=[\s/>])/g;
  const stack = [];
  let match;

  while ((match = tagRegex.exec(stripped)) !== null) {
    const isClosing = match[1] === '/';
    const tagName = match[2];

    if (isClosing) {
      if (tagName === 'FlatDataCard' || tagName === 'GlassVessel') {
        for (let s = stack.length - 1; s >= 0; s -= 1) {
          if (stack[s].tagName === tagName) {
            stack.splice(s, 1);
            break;
          }
        }
      }
      continue;
    }

    const openEnd = findJsxOpenTagEnd(stripped, match.index + match[0].length);
    if (openEnd === -1) break;

    const attrs = stripped.slice(match.index + match[0].length, openEnd);
    const isSelfClosing = attrs.trimEnd().endsWith('/');
    const line = lineNumberAt(stripped, match.index);

    if (tagName === 'FlatDataCard') {
      if (stack.some((entry) => entry.tagName === 'FlatDataCard')) {
        violations.push({
          file: relPath,
          line,
          rule: 'no-nested-flat-data-card',
          token: '<FlatDataCard>',
          message:
            'Nested FlatDataCard inside FlatDataCard is forbidden; use <SurfaceTile> for inner tiles',
        });
      }
    } else if (tagName === 'NewsCard' || tagName === 'NewsFeed') {
      if (stack.some((entry) => entry.hasReadingWell)) {
        violations.push({
          file: relPath,
          line,
          rule: 'no-nested-flat-data-card',
          token: `<${tagName}>`,
          message: `${tagName} wrapped inside a readingWell container is forbidden; render flat <SurfaceTile> items directly inside FlatDataCard`,
        });
      }
    }

    if (!isSelfClosing && (tagName === 'FlatDataCard' || tagName === 'GlassVessel')) {
      const hasReadingWell =
        /\breadingWell\b/.test(attrs) &&
        !/\breadingWell\s*=\s*\{\s*false\s*\}/.test(attrs);
      stack.push({ tagName, line, hasReadingWell });
    }

    tagRegex.lastIndex = openEnd + 1;
  }
}

function scanTsFiles() {
  const files = walkTsFiles(WEB_SRC_DIR).sort();
  const violations = [];

  for (const filePath of files) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const stripped = stripTsCommentsPreserveLines(raw);
    const lines = stripped.split(/\r?\n/);
    const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/');

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      for (const rule of TS_RULES) {
        rule.regex.lastIndex = 0;
        let match;
        while ((match = rule.regex.exec(line)) !== null) {
          violations.push({
            file: relPath,
            line: idx + 1,
            rule: rule.id,
            token: match[0],
            message: rule.message,
          });
        }
      }
    }

    scanRawFormToggles(relPath, stripped, violations);
    scanCrossFeatureDeepImports(relPath, stripped, violations);
    scanNestedFlatDataCards(relPath, stripped, violations);
  }

  return { filesScanned: files.length, violations };
}

function scanCssBackdropBoundary() {
  const violations = [];
  const cssFiles = [TOKENS_CSS_PATH];
  if (fs.existsSync(TOKENS_GENERATED_CSS_PATH)) {
    cssFiles.push(TOKENS_GENERATED_CSS_PATH);
  }

  for (const cssPath of cssFiles) {
    const raw = fs.readFileSync(cssPath, 'utf8');
    const stripped = stripCssCommentsPreserveLines(raw);
    const lines = stripped.split(/\r?\n/);
    const relPath = path.relative(REPO_ROOT, cssPath).replace(/\\/g, '/');

    // Track CSS selector stack by brace depth so we verify backdrop-filter
    // appears exclusively inside a .control-toolbar-surface rule block.
    const stack = [];
    let selectorBuf = '';

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      const hasBackdrop = /backdrop-filter\s*:/i.test(line);

      if (hasBackdrop) {
        const activeSelectors = stack.join(' ');
        if (!activeSelectors.includes('.control-toolbar-surface')) {
          violations.push({
            file: relPath,
            line: idx + 1,
            rule: 'css-backdrop-boundary',
            token: 'backdrop-filter',
            message:
              'backdrop-filter in CSS is strictly restricted to .control-toolbar-surface',
          });
        }
      }

      for (let c = 0; c < line.length; c += 1) {
        const ch = line[c];
        if (ch === '{') {
          stack.push(selectorBuf.trim());
          selectorBuf = '';
        } else if (ch === '}') {
          stack.pop();
          selectorBuf = '';
        } else if (ch === ';') {
          selectorBuf = '';
        } else {
          selectorBuf += ch;
        }
      }
      selectorBuf += ' ';
    }
  }

  return violations;
}

function runCommand(cmd, args, label) {
  console.log(`\n[lint:ui] Running ${label}...`);
  const res = spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (res.error) {
    console.error(`[lint:ui] Failed to start ${label}: ${res.error.message}`);
    return false;
  }
  return res.status === 0;
}

function main() {
  const { filesScanned, violations: tsViolations } = scanTsFiles();
  const cssViolations = scanCssBackdropBoundary();
  const allViolations = [...tsViolations, ...cssViolations];

  console.log(
    `[lint:ui] Scanned ${filesScanned} non-test TS/TSX file(s) and CSS token files.`,
  );

  if (allViolations.length > 0) {
    console.error(
      `\n[lint:ui] Found ${allViolations.length} UI token/boundary violation(s):`,
    );
    for (const v of allViolations) {
      console.error(
        `  ${v.file}:${v.line} [${v.rule}] "${v.token}" — ${v.message}`,
      );
    }
  } else {
    console.log('[lint:ui] TS/TSX & CSS boundary checks PASSED.');
  }

  const stylelintTargets = ['apps/web/src/styles/tokens.css'];
  if (fs.existsSync(TOKENS_GENERATED_CSS_PATH)) {
    stylelintTargets.push('apps/web/src/styles/tokens.generated.css');
  }

  const stylelintBin = path.resolve(
    REPO_ROOT,
    'node_modules/stylelint/bin/stylelint.mjs',
  );
  const stylelintOk = runCommand(
    process.execPath,
    [stylelintBin, ...stylelintTargets],
    'stylelint',
  );
  const contrastOk = runCommand(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'check-contrast.mjs')],
    'contrast gate (scripts/check-contrast.mjs)',
  );

  if (allViolations.length > 0 || !stylelintOk || !contrastOk) {
    process.exit(1);
  }

  console.log('\n[lint:ui] All UI token, CSS, stylelint, and contrast gates PASSED.');
}

main();
