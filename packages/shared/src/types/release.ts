export type ReleaseType = 'major' | 'minor' | 'patch' | 'initial';

export interface ReleaseNotesSection {
  breaking: string[];
  features: string[];
  fixes: string[];
  other: string[];
}

export interface ReleaseEntry {
  version: string;
  tag: string;
  releaseType: ReleaseType;
  releasedAt: string;
  buildSha: string;
  forceUpdate: boolean;
  summary: string;
  sections: ReleaseNotesSection;
  markdown: string;
}

export interface ReleaseManifest {
  latestVersion: string;
  minSupportedVersion: string;
  releases: ReleaseEntry[];
}

export interface ReleaseInfoResponse {
  currentServerVersion: string;
  releaseType: ReleaseType;
  releasedAt: string;
  buildSha: string;
  minSupportedVersion: string;
  latestRelease: ReleaseEntry | null;
  releases: ReleaseEntry[];
}

function parseSemverTuple(
  raw: string,
): readonly [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(String(raw ?? '').trim());
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])] as const;
}

/**
 * Compare two semver strings (`-1 | 0 | 1`), accepting an optional leading `v`.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemverTuple(a);
  const pb = parseSemverTuple(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;

  for (let i = 0; i < 3; i++) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

/**
 * Determine whether a client running `clientVersion` must complete a mandatory
 * update before continuing to use the workspace.
 */
export function isMandatoryUpdate(
  clientVersion: string,
  info: Pick<
    ReleaseInfoResponse,
    'currentServerVersion' | 'minSupportedVersion'
  >,
): boolean {
  if (compareSemver(clientVersion, info.currentServerVersion) >= 0) {
    return false;
  }
  const clientTuple = parseSemverTuple(clientVersion);
  const serverTuple = parseSemverTuple(info.currentServerVersion);
  if (clientTuple && serverTuple && serverTuple[0] > clientTuple[0]) {
    return true;
  }
  return compareSemver(clientVersion, info.minSupportedVersion) < 0;
}
