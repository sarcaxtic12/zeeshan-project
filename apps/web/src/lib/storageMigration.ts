export const STORAGE_SCHEMA_VERSION_KEY = 'meridian:storage_version';
export const TARGET_STORAGE_SCHEMA_VERSION = '2';

/**
 * Authoritative v2 localStorage allowlist (Plan §3.5, AC-21).
 * Any `meridian:*` key outside this set is pruned synchronously before first render.
 */
export const MERIDIAN_V2_STORAGE_ALLOWLIST: ReadonlySet<string> = new Set([
  'meridian:storage_version',
  'meridian:theme',
  'meridian:customTheme',
  'meridian:customThemeVars',
  'meridian:contrast',
  'meridian:palette',
  'meridian:density',
  'meridian:reducedMotion',
  'meridian:primaryCurrency',
  'meridian:privacyMode',
  'meridian:shortcutsDisabled',
  'meridian:sampleMode',
  'meridian:dismissedToasts',
  'meridian:pwaUpdatedTo',
  'meridian:apiBaseUrl',
  'meridian:logoutBroadcast',
]);

export interface StorageMigrationResult {
  prunedKeys: string[];
  version: string;
}

/**
 * Synchronous pre-render localStorage allowlist pruner (AC-21).
 * Runs in `main.tsx` before `createRoot().render()`.
 */
export function migrateLocalStorage(
  storageOverride?: Storage | null,
): StorageMigrationResult {
  const storage =
    storageOverride !== undefined
      ? storageOverride
      : typeof localStorage !== 'undefined'
        ? localStorage
        : null;

  if (!storage) {
    return { prunedKeys: [], version: TARGET_STORAGE_SCHEMA_VERSION };
  }

  const prunedKeys: string[] = [];
  try {
    const keysToCheck: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith('meridian:')) {
        keysToCheck.push(key);
      }
    }

    for (const key of keysToCheck) {
      if (!MERIDIAN_V2_STORAGE_ALLOWLIST.has(key)) {
        storage.removeItem(key);
        prunedKeys.push(key);
      }
    }

    storage.setItem(STORAGE_SCHEMA_VERSION_KEY, TARGET_STORAGE_SCHEMA_VERSION);
  } catch {
    // Never crash boot in restricted private browsing / quota environments
  }

  return { prunedKeys, version: TARGET_STORAGE_SCHEMA_VERSION };
}
