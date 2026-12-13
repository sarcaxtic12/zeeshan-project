#!/usr/bin/env node
/**
 * Mechanical Architecture & Security Fitness Gate for Meridian V2 (ARCH-26).
 *
 * Pure Node ESM (zero external dependencies). Enforces:
 * 1. backend-route-no-adapter-import:
 *    apps/backend/src/routes/** must not directly import apps/backend/src/adapters/**.
 * 2. backend-no-direct-process-env:
 *    apps/backend/src/** must not read process.env outside config.ts and index.ts.
 * 3. backend-no-dynamic-regexp:
 *    apps/backend/src/pipelines/** and routes/** must not construct dynamic new RegExp(...)
 *    outside utils/safeRegex.ts (ReDoS guard).
 * 4. web-no-cross-feature-deep-import:
 *    apps/web/src/components/**, hooks/**, and cross-feature files must not deep-import
 *    apps/web/src/features/<feature>/<internal>; use feature barrels instead.
 * 5. no-hardcoded-secret & no-hardcoded-home-path:
 *    Tracked code/ops/scripts/workflows must not contain Google/Gemini API keys,
 *    PEM private keys, Discord tokens, or hardcoded /home/<user>/ paths.
 *
 * Supports an optional ratchet baseline file (scripts/lint-arch-baseline.json).
 * Usage:
 *   node scripts/lint-arch.mjs [--no-baseline] [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_BASELINE_PATH = path.join(
  REPO_ROOT,
  'scripts',
  'lint-arch-baseline.json',
);

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'data',
  'coverage',
  'playwright-report',
  'test-results',
  '.cache',
  '.turbo',
]);

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
const HYGIENE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.sh',
  '.ps1',
  '.service',
  '.yml',
  '.yaml',
  '.json',
  '.env',
]);

const FEATURE_FILE_RE = /^apps\/web\/src\/features\/([^/]+)\//;
const FEATURE_TARGET_RE = /^apps\/web\/src\/features\/([^/]+)(?:\/(.*))?$/;
const BARREL_SUBPATH_RE = /^(?:index(?:\.(?:ts|tsx|js|jsx|mjs))?)?$/;
const TEST_FILE_RE = /(?:^|\/)__tests__\/|\.(?:test|spec)\.(?:ts|tsx|js|mjs|cjs)$/;

function toPosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function lineNumberAt(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

/**
 * Strip JS/TS comments while preserving newlines and string/template literals
 * so reported line numbers remain exact and URLs/regexes in strings stay intact.
 */
export function stripTsCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  let quote = null;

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

function extractRelativeImportMatches(stripped) {
  const patterns = [
    /\b(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /^\s*import\s+['"]([^'"]+)['"]/gm,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  const matches = [];
  const seenOffsets = new Set();

  for (const regex of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(stripped)) !== null) {
      const specifier = match[1];
      if (!specifier || !specifier.startsWith('.')) continue;
      // Deduplicate by match start offset + specifier
      const key = `${match.index}:${specifier}`;
      if (seenOffsets.has(key)) continue;
      seenOffsets.add(key);
      matches.push({
        specifier,
        index: match.index,
        line: lineNumberAt(stripped, match.index),
      });
    }
  }
  return matches;
}

/**
 * Rule 1: Backend routes must not directly import adapters/**.
 */
export function scanBackendRouteAdapterImports(rawRelPath, source) {
  const relPath = toPosix(rawRelPath);
  if (!relPath.startsWith('apps/backend/src/routes/') || TEST_FILE_RE.test(relPath)) {
    return [];
  }

  const stripped = stripTsCommentsPreserveLines(source);
  const fileDir = path.posix.dirname(relPath);
  const violations = [];

  for (const match of extractRelativeImportMatches(stripped)) {
    const resolved = path.posix.normalize(
      path.posix.join(fileDir, match.specifier),
    );
    if (
      resolved === 'apps/backend/src/adapters' ||
      resolved.startsWith('apps/backend/src/adapters/')
    ) {
      violations.push({
        rule: 'backend-route-no-adapter-import',
        file: relPath,
        line: match.line,
        token: match.specifier,
        message: `Backend route "${relPath}" directly imports adapter "${match.specifier}". Route adapter calls through apps/backend/src/services/ or apps/backend/src/pipelines/ instead.`,
      });
    }
  }

  return violations;
}

/**
 * Rule 2: No direct process.env reads inside apps/backend/src/** outside
 * config.ts and index.ts (bootstrap).
 */
export function scanBackendDirectProcessEnv(rawRelPath, source) {
  const relPath = toPosix(rawRelPath);
  if (!relPath.startsWith('apps/backend/src/') || TEST_FILE_RE.test(relPath)) {
    return [];
  }
  if (
    relPath === 'apps/backend/src/config.ts' ||
    relPath === 'apps/backend/src/index.ts'
  ) {
    return [];
  }

  const stripped = stripTsCommentsPreserveLines(source);
  const violations = [];
  const envRegex = /\bprocess\.env(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\s*\[[^\]]+\])?/g;
  let match;
  while ((match = envRegex.exec(stripped)) !== null) {
    violations.push({
      rule: 'backend-no-direct-process-env',
      file: relPath,
      line: lineNumberAt(stripped, match.index),
      token: match[0].trim(),
      message: `Direct "${match[0].trim()}" read is forbidden outside apps/backend/src/config.ts and index.ts. Inject typed configuration through AppConfig instead.`,
    });
  }

  return violations;
}

/**
 * Extract the first argument slice of a call starting at the character right
 * after '(', respecting nested parens/brackets/braces and quoted literals.
 */
function extractFirstCallArgument(source, openParenIndex) {
  let i = openParenIndex + 1;
  const len = source.length;
  let depth = 0;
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

    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      i += 1;
      continue;
    }

    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0 && ch === ')') {
        return source.slice(openParenIndex + 1, i).trim();
      }
      if (depth > 0) depth -= 1;
      i += 1;
      continue;
    }

    if (ch === ',' && depth === 0) {
      return source.slice(openParenIndex + 1, i).trim();
    }

    i += 1;
  }

  return source.slice(openParenIndex + 1).trim();
}

function isStaticStringLiteral(argExpr) {
  if (!argExpr) return false;
  if (
    (argExpr.startsWith("'") && argExpr.endsWith("'")) ||
    (argExpr.startsWith('"') && argExpr.endsWith('"'))
  ) {
    // Ensure there isn't an unescaped closing quote + concatenation like 'a' + foo + 'b'
    const q = argExpr[0];
    for (let i = 1; i < argExpr.length - 1; i += 1) {
      if (argExpr[i] === '\\') {
        i += 1;
        continue;
      }
      if (argExpr[i] === q) return false;
    }
    return true;
  }
  if (argExpr.startsWith('`') && argExpr.endsWith('`')) {
    for (let i = 1; i < argExpr.length - 1; i += 1) {
      if (argExpr[i] === '\\') {
        i += 1;
        continue;
      }
      if (argExpr[i] === '`') return false;
      if (argExpr[i] === '$' && argExpr[i + 1] === '{') return false;
    }
    return true;
  }
  return false;
}

/**
 * Rule 3: ReDoS guard — no dynamic new RegExp(...) in apps/backend/src/pipelines/**
 * or apps/backend/src/routes/** outside utils/safeRegex.ts.
 */
export function scanDynamicRegExp(rawRelPath, source) {
  const relPath = toPosix(rawRelPath);
  if (TEST_FILE_RE.test(relPath)) return [];
  if (relPath === 'apps/backend/src/utils/safeRegex.ts') return [];
  if (
    !relPath.startsWith('apps/backend/src/pipelines/') &&
    !relPath.startsWith('apps/backend/src/routes/') &&
    !relPath.startsWith('apps/backend/src/engine/')
  ) {
    return [];
  }

  const stripped = stripTsCommentsPreserveLines(source);
  const violations = [];
  const regex = /\bnew\s+RegExp\s*\(/g;
  let match;
  while ((match = regex.exec(stripped)) !== null) {
    const openParenIdx = match.index + match[0].length - 1;
    const firstArg = extractFirstCallArgument(stripped, openParenIdx);
    if (!isStaticStringLiteral(firstArg)) {
      const compactArg = firstArg.replace(/\s+/g, ' ').slice(0, 80);
      violations.push({
        rule: 'backend-no-dynamic-regexp',
        file: relPath,
        line: lineNumberAt(stripped, match.index),
        token: `new RegExp(${compactArg})`,
        message: `Dynamic new RegExp(${compactArg}) is forbidden in backend pipelines/routes due to ReDoS risk. Use apps/backend/src/utils/safeRegex.ts (validateSafeRegexPattern / compileSafeRegex) or a static literal regex.`,
      });
    }
  }

  return violations;
}

/**
 * Rule 4: Expanded web feature boundaries — no deep imports into
 * apps/web/src/features/<name>/<internal> from components/**, hooks/**,
 * or another feature directory.
 */
export function scanWebCrossFeatureDeepImports(rawRelPath, source) {
  const relPath = toPosix(rawRelPath);
  if (TEST_FILE_RE.test(relPath)) return [];

  let currentFeature = null;
  let scopeLabel = null;

  if (relPath.startsWith('apps/web/src/components/')) {
    scopeLabel = 'apps/web/src/components/**';
  } else if (relPath.startsWith('apps/web/src/hooks/')) {
    scopeLabel = 'apps/web/src/hooks/**';
  } else {
    const featureMatch = FEATURE_FILE_RE.exec(relPath);
    if (!featureMatch) return [];
    currentFeature = featureMatch[1];
    scopeLabel = `feature "${currentFeature}"`;
  }

  const stripped = stripTsCommentsPreserveLines(source);
  const fileDir = path.posix.dirname(relPath);
  const violations = [];

  for (const match of extractRelativeImportMatches(stripped)) {
    const resolved = path.posix.normalize(
      path.posix.join(fileDir, match.specifier),
    );
    const targetMatch = FEATURE_TARGET_RE.exec(resolved);
    if (!targetMatch) continue;

    const targetFeature = targetMatch[1];
    const subPath = targetMatch[2] ?? '';
    if (currentFeature && targetFeature === currentFeature) continue;
    if (BARREL_SUBPATH_RE.test(subPath)) continue;

    violations.push({
      rule: 'web-no-cross-feature-deep-import',
      file: relPath,
      line: match.line,
      token: match.specifier,
      message: `Deep import "${match.specifier}" into feature "${targetFeature}" is forbidden from ${scopeLabel}. Import via the feature barrel ".../features/${targetFeature}" instead.`,
    });
  }

  return violations;
}

const SECRET_RULES = [
  {
    rule: 'no-hardcoded-secret',
    label: 'Google/Gemini API key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    remediation:
      'Remove the hardcoded Google/Gemini API key, rotate it immediately, and load GEMINI_API_KEY via .env/config.ts.',
  },
  {
    rule: 'no-hardcoded-secret',
    label: 'PEM private key',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
    remediation:
      'Remove private key material from tracked files, rotate the key, and store secrets outside Git.',
  },
  {
    rule: 'no-hardcoded-secret',
    label: 'Discord bot token',
    regex: /\b(?:[MNO][A-Za-z0-9_-]{23,29}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}|mfa\.[A-Za-z0-9_-]{84})\b/g,
    remediation:
      'Remove the hardcoded Discord token and rotate it immediately; Discord integration is retired.',
  },
];

// Matches hardcoded /home/<username>/ paths while permitting documentation placeholders
// (/home/<user>/), shell variables (/home/${USER}/), and globs (/home/*).
const HARDCODED_HOME_PATH_RE = /(?<![A-Za-z0-9_])\/home\/(?!<|\$|\*)[a-zA-Z0-9._-]+\//g;

/**
 * Rule 5: Secret & host-path hygiene across tracked code, ops, scripts, and workflows.
 */
export function scanSecretsAndHostPaths(rawRelPath, source) {
  const relPath = toPosix(rawRelPath);
  if (
    relPath === 'package-lock.json' ||
    relPath === 'scripts/lint-arch.mjs' ||
    TEST_FILE_RE.test(relPath)
  ) {
    return [];
  }

  const violations = [];

  for (const spec of SECRET_RULES) {
    spec.regex.lastIndex = 0;
    let match;
    while ((match = spec.regex.exec(source)) !== null) {
      const redacted =
        match[0].length > 14
          ? `${match[0].slice(0, 6)}...${match[0].slice(-4)}`
          : match[0];
      violations.push({
        rule: spec.rule,
        file: relPath,
        line: lineNumberAt(source, match.index),
        token: redacted,
        message: `High-confidence ${spec.label} literal detected (${redacted}). ${spec.remediation}`,
      });
    }
  }

  HARDCODED_HOME_PATH_RE.lastIndex = 0;
  let homeMatch;
  while ((homeMatch = HARDCODED_HOME_PATH_RE.exec(source)) !== null) {
    violations.push({
      rule: 'no-hardcoded-home-path',
      file: relPath,
      line: lineNumberAt(source, homeMatch.index),
      token: homeMatch[0],
      message: `Hardcoded user home path "${homeMatch[0]}" detected. Replace with $HOME, systemd %h, repo-relative paths, or root-owned /usr/local/* paths.`,
    });
  }

  return violations;
}

/**
 * Scan a single file's content across all applicable architectural rules.
 */
export function scanFileContent(rawRelPath, source) {
  const relPath = toPosix(rawRelPath);
  const ext = path.posix.extname(relPath).toLowerCase();
  const violations = [];

  if (CODE_EXTENSIONS.has(ext)) {
    violations.push(
      ...scanBackendRouteAdapterImports(relPath, source),
      ...scanBackendDirectProcessEnv(relPath, source),
      ...scanDynamicRegExp(relPath, source),
      ...scanWebCrossFeatureDeepImports(relPath, source),
    );
  }

  if (HYGIENE_EXTENSIONS.has(ext) || path.posix.basename(relPath) === '.env.example') {
    violations.push(...scanSecretsAndHostPaths(relPath, source));
  }

  return violations;
}

export function loadBaseline(baselinePath = DEFAULT_BASELINE_PATH) {
  if (!baselinePath || !fs.existsSync(baselinePath)) {
    return null;
  }
  const raw = fs.readFileSync(baselinePath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.entries)) {
    throw new Error(`Invalid lint-arch baseline format in ${baselinePath}`);
  }
  return parsed;
}

function baselineKey(v) {
  return `${v.rule}::${toPosix(v.file)}::${v.token}`;
}

/**
 * Apply optional ratchet baseline: suppresses up to the recorded count per
 * (rule, file, token), fails on any new or additional violation, and reports
 * stale baseline entries that can be ratcheted down.
 */
export function applyBaseline(violations, baseline) {
  if (!baseline || !Array.isArray(baseline.entries) || baseline.entries.length === 0) {
    return {
      active: [...violations],
      baselined: [],
      staleBaselineCount: 0,
    };
  }

  const remainingAllowance = new Map();
  for (const entry of baseline.entries) {
    const key = baselineKey(entry);
    const count = Number(entry.count) || 1;
    remainingAllowance.set(key, (remainingAllowance.get(key) || 0) + count);
  }

  const active = [];
  const baselined = [];

  for (const v of violations) {
    const key = baselineKey(v);
    const allowance = remainingAllowance.get(key) || 0;
    if (allowance > 0) {
      remainingAllowance.set(key, allowance - 1);
      baselined.push(v);
    } else {
      active.push(v);
    }
  }

  let staleBaselineCount = 0;
  for (const leftover of remainingAllowance.values()) {
    staleBaselineCount += leftover;
  }

  return { active, baselined, staleBaselineCount };
}

function walkScanFiles(rootDir, currentDir = rootDir, results = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkScanFiles(rootDir, fullPath, results);
      continue;
    }
    const relPath = toPosix(path.relative(rootDir, fullPath));
    // Skip local secret .env files (untracked) while scanning .env.example
    if (entry.name === '.env' || entry.name.startsWith('.env.local')) continue;
    const ext = path.posix.extname(relPath).toLowerCase();
    if (
      CODE_EXTENSIONS.has(ext) ||
      HYGIENE_EXTENSIONS.has(ext) ||
      entry.name === '.env.example'
    ) {
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

export function runArchLint(options = {}) {
  const rootDir = options.rootDir ?? REPO_ROOT;
  const useBaseline = options.useBaseline ?? true;
  const baseline =
    options.baseline !== undefined
      ? options.baseline
      : useBaseline
        ? loadBaseline(options.baselinePath ?? DEFAULT_BASELINE_PATH)
        : null;

  const files = walkScanFiles(rootDir);
  const violations = [];

  for (const { fullPath, relPath } of files) {
    let source;
    try {
      source = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }
    violations.push(...scanFileContent(relPath, source));
  }

  const { active, baselined, staleBaselineCount } = applyBaseline(
    violations,
    baseline,
  );

  return {
    scannedFiles: files.length,
    violations,
    activeViolations: active,
    baselinedViolations: baselined,
    staleBaselineCount,
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const noBaseline = args.has('--no-baseline');
  const jsonOutput = args.has('--json');

  const report = runArchLint({ useBaseline: !noBaseline });

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.activeViolations.length > 0 ? 1 : 0);
  }

  console.log(
    `[lint:arch] Scanned ${report.scannedFiles} files — ${report.activeViolations.length} active violation(s), ${report.baselinedViolations.length} baselined.`,
  );

  if (report.staleBaselineCount > 0) {
    console.log(
      `[lint:arch] Notice: ${report.staleBaselineCount} baselined violation(s) have been resolved and can be ratcheted out of scripts/lint-arch-baseline.json.`,
    );
  }

  if (report.activeViolations.length > 0) {
    console.error('\n[lint:arch] Architecture & security fitness gate FAILED:\n');
    for (const v of report.activeViolations) {
      console.error(`  - [${v.rule}] ${v.file}:${v.line}`);
      console.error(`    Token: ${v.token}`);
      console.error(`    Fix:   ${v.message}`);
    }
    process.exit(1);
  }

  console.log('[lint:arch] All architecture & security fitness checks PASSED.');
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename)
) {
  main();
}
