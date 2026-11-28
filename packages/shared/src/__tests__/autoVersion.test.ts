import { describe, expect, it } from 'vitest';
import {
  bumpSemver,
  classifyBumpLevel,
  parseSemver,
} from '../../../../scripts/auto-version.mjs';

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
});
