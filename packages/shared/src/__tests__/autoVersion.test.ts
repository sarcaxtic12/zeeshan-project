import { describe, expect, it } from 'vitest';
import {
  bumpSemver,
  categorizeCommitsForReleaseNotes,
  classifyBumpLevel,
  detectForceUpdate,
  parseSemver,
  updateReleaseManifest,
} from '../../../../scripts/auto-version.mjs';
import {
  APP_MIN_SUPPORTED_VERSION,
  APP_VERSION,
  RELEASE_MANIFEST,
  compareSemver,
  getReleaseInfo,
  isMandatoryUpdate,
} from '../index.js';

describe('Meridian auto-version semver classifier', () => {
  it('parses and bumps major, minor, and patch semver cleanly', () => {
    expect(parseSemver('0.2.0')).toEqual({ major: 0, minor: 2, patch: 0 });
    expect(parseSemver('v1.4.9')).toEqual({ major: 1, minor: 4, patch: 9 });
    expect(bumpSemver('0.2.5', 'patch')).toBe('0.2.6');
    expect(bumpSemver('0.2.5', 'minor')).toBe('0.3.0');
    expect(bumpSemver('0.2.5', 'major')).toBe('1.0.0');
  });

  it('classifies breaking/major commits and massive overhauls as major', () => {
    expect(
      classifyBumpLevel({
        commits: [{ subject: 'feat!: migrate sqlite schema to v3' }],
        filesChanged: 2,
        linesChanged: 50,
      }).level,
    ).toBe('major');

    expect(
      classifyBumpLevel({
        commits: [
          {
            subject: 'refactor: rewrite engine',
            body: 'BREAKING CHANGE: drops old endpoints',
          },
        ],
        filesChanged: 3,
        linesChanged: 80,
      }).level,
    ).toBe('major');

    expect(
      classifyBumpLevel({
        commits: [{ subject: 'complete v3 rewrite' }],
        filesChanged: 45,
        linesChanged: 2400,
      }).level,
    ).toBe('major');
  });

  it('classifies feat commits, new feature modules, and substantial updates as minor', () => {
    expect(
      classifyBumpLevel({
        commits: [{ subject: 'feat(news): add earnings whisper filter' }],
        filesChanged: 2,
        linesChanged: 60,
      }).level,
    ).toBe('minor');

    expect(
      classifyBumpLevel({
        commits: [{ subject: 'add scanner screen' }],
        filesChanged: 2,
        linesChanged: 90,
        addedFiles: ['apps/web/src/pages/ScannerPage.tsx'],
      }).level,
    ).toBe('minor');

    expect(
      classifyBumpLevel({
        commits: [{ subject: 'simplify ui across app' }],
        filesChanged: 14,
        linesChanged: 420,
      }).level,
    ).toBe('minor');
  });

  it('classifies bug fixes and small tweaks as patch', () => {
    expect(
      classifyBumpLevel({
        commits: [{ subject: 'fix: header alignment on 1106px viewport' }],
        filesChanged: 2,
        linesChanged: 25,
      }).level,
    ).toBe('patch');

    expect(
      classifyBumpLevel({
        commits: [{ subject: 'tweak button colors' }],
        filesChanged: 1,
        linesChanged: 12,
      }).level,
    ).toBe('patch');
  });

  it('categorizes commits into clean release notes sections and markdown', () => {
    const result = categorizeCommitsForReleaseNotes([
      {
        subject: 'feat(ui)!: replace old dashboard cards',
        body: 'BREAKING CHANGE: old card API removed',
      },
      { subject: 'feat(pwa): add interactive update prompt [minor]' },
      { subject: 'fix(header): align update pill on mobile' },
      { subject: 'chore(deps): update vitest' },
    ]);

    expect(result.sections.breaking).toEqual(['replace old dashboard cards']);
    expect(result.sections.features).toEqual(['add interactive update prompt']);
    expect(result.sections.fixes).toEqual(['align update pill on mobile']);
    expect(result.sections.other).toEqual(['update vitest']);
    expect(result.markdown).toContain('### Breaking Changes');
    expect(result.markdown).toContain("### What's New");
    expect(result.markdown).toContain('### Fixes & Improvements');
    expect(result.markdown).toContain('### Other Changes');
    expect(result.summary).toBe('replace old dashboard cards');
  });

  it('detects forceUpdate on major bumps, CLI flag, or commit markers', () => {
    expect(
      detectForceUpdate({ level: 'major', commits: [], cliForceUpdate: false }),
    ).toBe(true);
    expect(
      detectForceUpdate({ level: 'patch', commits: [], cliForceUpdate: true }),
    ).toBe(true);
    expect(
      detectForceUpdate({
        level: 'minor',
        commits: [{ subject: 'feat: hotfix [force-update]' }],
        cliForceUpdate: false,
      }),
    ).toBe(true);
    expect(
      detectForceUpdate({
        level: 'minor',
        commits: [{ subject: 'feat!: drop legacy session' }],
        cliForceUpdate: false,
      }),
    ).toBe(true);
    expect(
      detectForceUpdate({
        level: 'minor',
        commits: [{ subject: 'feat: minor polish' }],
        cliForceUpdate: false,
      }),
    ).toBe(false);
  });

  it('updates release manifest with deduplication, minSupportedVersion, and 25-entry cap', () => {
    const existing = {
      latestVersion: '2.1.0',
      minSupportedVersion: '2.0.0',
      releases: Array.from({ length: 25 }, (_, i) => ({
        version: `1.0.${i}`,
        tag: `v1.0.${i}`,
        releaseType: 'patch' as const,
        releasedAt: '2026-12-01T00:00:00.000Z',
        buildSha: 'abc1234',
        forceUpdate: false,
        summary: `Entry ${i}`,
        sections: { breaking: [], features: [], fixes: [`Entry ${i}`], other: [] },
        markdown: `### Fixes & Improvements\n- Entry ${i}`,
      })),
    };

    const minorNext = updateReleaseManifest(existing, {
      version: '2.2.0',
      tag: 'v2.2.0',
      releaseType: 'minor',
      releasedAt: '2026-12-02T12:00:00.000Z',
      buildSha: 'def5678',
      forceUpdate: false,
      summary: 'New feature',
      sections: { breaking: [], features: ['New feature'], fixes: [], other: [] },
      markdown: "### What's New\n- New feature",
    });

    expect(minorNext.latestVersion).toBe('2.2.0');
    expect(minorNext.minSupportedVersion).toBe('2.0.0');
    expect(minorNext.releases).toHaveLength(25);
    expect(minorNext.releases[0].version).toBe('2.2.0');

    const majorNext = updateReleaseManifest(minorNext, {
      version: '3.0.0',
      tag: 'v3.0.0',
      releaseType: 'major',
      releasedAt: '2026-12-03T12:00:00.000Z',
      buildSha: '999aaaa',
      forceUpdate: true,
      summary: 'Major overhaul',
      sections: { breaking: ['Major overhaul'], features: [], fixes: [], other: [] },
      markdown: '### Breaking Changes\n- Major overhaul',
    });

    expect(majorNext.latestVersion).toBe('3.0.0');
    expect(majorNext.minSupportedVersion).toBe('3.0.0');
    expect(majorNext.releases).toHaveLength(25);
  });

  it('compares semver and evaluates mandatory updates accurately', () => {
    expect(compareSemver('v2.1.0', '2.1.0')).toBe(0);
    expect(compareSemver('2.0.9', 'v2.1.0')).toBe(-1);
    expect(compareSemver('3.0.0', '2.9.9')).toBe(1);

    expect(
      isMandatoryUpdate('2.1.0', {
        currentServerVersion: '2.1.0',
        minSupportedVersion: '2.0.0',
      }),
    ).toBe(false);
    expect(
      isMandatoryUpdate('2.0.0', {
        currentServerVersion: '2.1.0',
        minSupportedVersion: '2.0.0',
      }),
    ).toBe(false);
    expect(
      isMandatoryUpdate('1.9.5', {
        currentServerVersion: '2.1.0',
        minSupportedVersion: '2.0.0',
      }),
    ).toBe(true);
    expect(
      isMandatoryUpdate('2.1.0', {
        currentServerVersion: '3.0.0',
        minSupportedVersion: '2.0.0',
      }),
    ).toBe(true);
    expect(
      isMandatoryUpdate('2.1.0', {
        currentServerVersion: '2.3.0',
        minSupportedVersion: '2.2.0',
      }),
    ).toBe(true);
    expect(
      isMandatoryUpdate('2.2.0', {
        currentServerVersion: '2.1.0',
        minSupportedVersion: '2.2.0',
      }),
    ).toBe(false);

    const releaseInfo = getReleaseInfo();
    expect(releaseInfo.currentServerVersion).toBe(APP_VERSION);
    expect(releaseInfo.minSupportedVersion).toBe(APP_MIN_SUPPORTED_VERSION);
    expect(releaseInfo.releases.length).toBeGreaterThanOrEqual(2);
    expect(RELEASE_MANIFEST.latestVersion).toBe(APP_VERSION);
  });
});
