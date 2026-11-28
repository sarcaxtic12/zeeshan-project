#!/usr/bin/env node
/**
 * Meridian Automatic Semantic Versioner
 *
 * Inspects git commits & diff magnitude since the last v* tag (or HEAD~1) and
 * determines whether the push warrants a major, minor, or patch bump:
 *
 *   major (X.0.0):
 *     - Commit subject/body contains "BREAKING CHANGE", "BREAKING-CHANGE", "!:", or "[major]"
 *     - OR massive architectural overhaul (>= 40 files changed AND >= 2000 lines changed)
 *
 *   minor (0.X.0):
 *     - Conventional commit "feat:" / "feat(...):" or "[minor]"
 *     - OR substantial feature change: >= 10 files changed, OR >= 350 lines changed,
 *       OR new files added under pages/, routes/, pipelines/, or discord/
 *
 *   patch (0.0.X):
 *     - Bug fixes, styling/UI tweaks, refactors, docs, CI, tests, and small updates
 *
 * Updates root + all workspace package.json files and generates
 * packages/shared/src/version.ts so the live app (backend + frontend) displays
 * the new version automatically after every deploy.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const PACKAGE_JSON_PATHS = [
  'package.json',
  'packages/shared/package.json',
  'apps/backend/package.json',
  'apps/web/package.json',
];

const VERSION_TS_PATH = 'packages/shared/src/version.ts';

export function parseSemver(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version).trim());
  if (!match) {
    throw new Error(`Invalid semver string: "${version}"`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function bumpSemver(version, level) {
  const parsed = parseSemver(version);
  if (level === 'major') {
    return `${parsed.major + 1}.0.0`;
  }
  if (level === 'minor') {
    return `${parsed.major}.${parsed.minor + 1}.0`;
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

/**
 * Pure classifier (exported for unit tests).
 *
 * @param {{
 *   commits: Array<{ subject: string; body?: string }>;
 *   filesChanged: number;
 *   linesChanged: number;
 *   addedFiles?: string[];
 * }} input
 * @returns {{ level: 'major' | 'minor' | 'patch'; reason: string }}
 */
export function classifyBumpLevel(input) {
  const commits = Array.isArray(input.commits) ? input.commits : [];
  const filesChanged = Number(input.filesChanged) || 0;
  const linesChanged = Number(input.linesChanged) || 0;
  const addedFiles = Array.isArray(input.addedFiles) ? input.addedFiles : [];

  // 1. Check explicit / conventional MAJOR markers
  for (const commit of commits) {
    const subject = commit.subject || '';
    const body = commit.body || '';
    const combined = `${subject}\n${body}`;

    if (
      /^[a-z]+(\([^)]+\))?!:/i.test(subject) ||
      /\bBREAKING[ -]CHANGE\b/i.test(combined) ||
      /\[major\]/i.test(combined)
    ) {
      return {
        level: 'major',
        reason: `Breaking/major commit marker in "${subject}"`,
      };
    }
  }

  // Heuristic major overhaul
  if (filesChanged >= 40 && linesChanged >= 2000) {
    return {
      level: 'major',
      reason: `Large architectural overhaul (${filesChanged} files, ${linesChanged} lines changed)`,
    };
  }

  // 2. Check conventional / explicit MINOR markers
  for (const commit of commits) {
    const subject = commit.subject || '';
    const body = commit.body || '';
    const combined = `${subject}\n${body}`;

    if (
      /^feat(\([^)]+\))?:/i.test(subject) ||
      /\[minor\]/i.test(combined)
    ) {
      return {
        level: 'minor',
        reason: `Feature commit "${subject}"`,
      };
    }
  }

  // Heuristic minor: new feature modules or substantial multi-file changes
  const featureFileAdded = addedFiles.some((filePath) =>
    /^(apps\/web\/src\/pages\/|apps\/backend\/src\/(routes|pipelines|discord)\/|packages\/shared\/src\/)/.test(
      filePath.replace(/\\/g, '/'),
    ),
  );

  if (featureFileAdded) {
    return {
      level: 'minor',
      reason: `New feature module added (${addedFiles.slice(0, 3).join(', ')})`,
    };
  }

  if (filesChanged >= 10 || linesChanged >= 350) {
    return {
      level: 'minor',
      reason: `Substantial update (${filesChanged} files, ${linesChanged} lines changed)`,
    };
  }

  // 3. Default: PATCH
  return {
    level: 'patch',
    reason: `Incremental fix/update (${filesChanged} files, ${linesChanged} lines changed)`,
  };
}

function runGit(args) {
  return execSync(`git ${args}`, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function safeGit(args, fallback = '') {
  try {
    return runGit(args);
  } catch {
    return fallback;
  }
}

function gatherGitChanges() {
  const lastTag = safeGit('describe --tags --abbrev=0 --match "v[0-9]*"');
  const baseRef = lastTag || safeGit('rev-parse HEAD~1');
  const range = baseRef ? `${baseRef}..HEAD` : 'HEAD';

  const rawLog = safeGit(
    `log ${range} --no-merges --pretty=format:"%s%x1f%b%x1e"`,
  );

  const commits = rawLog
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [subject = '', body = ''] = entry.split('\x1f');
      return { subject: subject.trim(), body: body.trim() };
    })
    .filter((c) => !/^chore\(release\):/i.test(c.subject));

  let filesChanged = 0;
  let linesChanged = 0;
  let addedFiles = [];

  if (baseRef) {
    const numstat = safeGit(`diff --numstat ${baseRef}..HEAD`);
    for (const line of numstat.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/);
      const added = Number(parts[0]) || 0;
      const deleted = Number(parts[1]) || 0;
      const file = parts.slice(2).join(' ');
      if (file === 'package-lock.json' || /\.md$/i.test(file)) continue;
      filesChanged += 1;
      linesChanged += added + deleted;
    }

    const addedRaw = safeGit(
      `diff --name-only --diff-filter=A ${baseRef}..HEAD`,
    );
    addedFiles = addedRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const headSha = safeGit('rev-parse --short=7 HEAD', 'local');

  return {
    lastTag,
    baseRef,
    commits,
    filesChanged,
    linesChanged,
    addedFiles,
    headSha,
  };
}

function writeVersionFiles({ version, buildSha, releaseType, releasedAt }) {
  for (const relPath of PACKAGE_JSON_PATHS) {
    const absPath = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(absPath)) continue;
    const raw = fs.readFileSync(absPath, 'utf8');
    const pkg = JSON.parse(raw);
    pkg.version = version;
    fs.writeFileSync(absPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  }

  const versionTsContent = `/**
 * Auto-managed by scripts/auto-version.mjs during GitHub Actions CI/CD releases.
 * Do not edit manually; every push to main updates this automatically based on change scope.
 */
export const APP_VERSION = '${version}';
export const APP_BUILD_SHA = '${buildSha}';
export const APP_RELEASE_TYPE = '${releaseType}' as
  | 'major'
  | 'minor'
  | 'patch'
  | 'initial';
export const APP_RELEASED_AT = '${releasedAt}';
`;

  fs.writeFileSync(
    path.join(REPO_ROOT, VERSION_TS_PATH),
    versionTsContent,
    'utf8',
  );
}

function parseCliArgs(argv) {
  const opts = {
    dryRun: false,
    githubOutput: false,
    level: null,
    setVersion: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--github-output') opts.githubOutput = true;
    else if (arg === '--level' && argv[i + 1]) {
      opts.level = argv[++i];
    } else if (arg === '--set' && argv[i + 1]) {
      opts.setVersion = argv[++i];
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const rootPkg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
  );
  let currentVersion = rootPkg.version || '0.2.0';
  const gitInfo = gatherGitChanges();

  // Ensure currentVersion is at least as high as the highest existing semver tag
  const existingTags = safeGit('tag -l "v[0-9]*"')
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
  for (const tag of existingTags) {
    try {
      const a = parseSemver(tag);
      const b = parseSemver(currentVersion);
      if (
        a.major > b.major ||
        (a.major === b.major && a.minor > b.minor) ||
        (a.major === b.major && a.minor === b.minor && a.patch > b.patch)
      ) {
        currentVersion = `${a.major}.${a.minor}.${a.patch}`;
      }
    } catch {
      // ignore non-semver tags
    }
  }

  let level;
  let reason;
  let nextVersion;

  if (opts.setVersion) {
    parseSemver(opts.setVersion);
    nextVersion = opts.setVersion.replace(/^v/, '');
    level = opts.level || 'patch';
    reason = `Explicit version override (--set ${nextVersion})`;
  } else if (
    opts.level &&
    ['major', 'minor', 'patch'].includes(opts.level)
  ) {
    level = opts.level;
    reason = `Explicit bump level override (--level ${level})`;
    nextVersion = bumpSemver(currentVersion, level);
  } else {
    const classified = classifyBumpLevel(gitInfo);
    level = classified.level;
    reason = classified.reason;
    nextVersion = bumpSemver(currentVersion, level);
  }

  const releasedAt = new Date().toISOString();
  const buildSha = gitInfo.headSha || 'local';

  if (!opts.dryRun) {
    writeVersionFiles({
      version: nextVersion,
      buildSha,
      releaseType: level,
      releasedAt,
    });
  }

  const summaryLines =
    gitInfo.commits.length > 0
      ? gitInfo.commits.slice(0, 15).map((c) => `- ${c.subject}`).join('\n')
      : `- Automated ${level} release`;

  const result = {
    previousVersion: currentVersion,
    version: nextVersion,
    tag: `v${nextVersion}`,
    bump: level,
    reason,
    buildSha,
    releasedAt,
    filesChanged: gitInfo.filesChanged,
    linesChanged: gitInfo.linesChanged,
    dryRun: opts.dryRun,
  };

  if (opts.githubOutput && process.env.GITHUB_OUTPUT) {
    const out = [
      `previous_version=${result.previousVersion}`,
      `version=${result.version}`,
      `tag=${result.tag}`,
      `bump=${result.bump}`,
      `reason=${result.reason.replace(/\r?\n/g, ' ')}`,
      `build_sha=${result.buildSha}`,
      `notes<<EOF`,
      `### Meridian ${result.tag} (${result.bump.toUpperCase()} release)`,
      ``,
      `**Auto-version rationale:** ${result.reason}`,
      ``,
      `#### Changes`,
      summaryLines,
      `EOF`,
      '',
    ].join('\n');
    fs.appendFileSync(process.env.GITHUB_OUTPUT, out, 'utf8');
  }

  console.log(JSON.stringify(result, null, 2));
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename)
) {
  main();
}
