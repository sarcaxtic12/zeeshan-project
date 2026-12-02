import { useCallback, useEffect, useRef, useState } from 'react';
import {
  APP_VERSION,
  compareSemver,
  isMandatoryUpdate,
  type ReleaseEntry,
  type ReleaseInfoResponse,
} from '@meridian/shared';
import { showSnackbar } from '../design-system';

export const PWA_UPDATED_TO_KEY = 'meridian:pwaUpdatedTo';
export const SW_UPDATE_INTERVAL_MS = 15 * 60 * 1000;
export const HEALTH_CHECK_THROTTLE_MS = 30 * 1000;
export const SNOOZE_DURATION_MS = 15 * 60 * 1000;

export type RegisterSwOptions = {
  immediate?: boolean;
  onNeedRefresh?: () => void;
  onOfflineReady?: () => void;
  onRegisteredSW?: (
    swUrl: string,
    registration: ServiceWorkerRegistration | undefined,
  ) => void;
  onRegisterError?: (error: unknown) => void;
};

export type RegisterSwFn = (
  options?: RegisterSwOptions,
) => (reloadPage?: boolean) => Promise<void>;

export interface UsePwaUpdateOptions {
  registerSwFn?: RegisterSwFn;
  fetchFn?: typeof fetch;
  reloadFn?: () => void;
  cacheStorage?: CacheStorage;
  storage?: Storage;
  currentVersion?: string;
  nowFn?: () => number;
  snoozeDurationMs?: number;
}

export interface PwaUpdateState {
  updateAvailable: boolean;
  isMandatory: boolean;
  isModalOpen: boolean;
  isSnoozed: boolean;
  isUpdating: boolean;
  currentVersion: string;
  targetVersion: string | null;
  latestRelease: ReleaseEntry | null;
  earlierReleases: ReleaseEntry[];
  applyUpdate: () => void;
  snoozeUpdate: () => void;
  openUpdateModal: () => void;
}

function getSafeSessionStorage(override?: Storage): Storage | null {
  if (override) return override;
  try {
    return typeof window !== 'undefined' && window.sessionStorage
      ? window.sessionStorage
      : null;
  } catch {
    return null;
  }
}

function getSafeCacheStorage(override?: CacheStorage): CacheStorage | null {
  if (override) return override;
  try {
    return typeof caches !== 'undefined' ? caches : null;
  } catch {
    return null;
  }
}

export async function clearWorkboxPrecaches(
  cacheStorageOverride?: CacheStorage,
): Promise<number> {
  const storage = getSafeCacheStorage(cacheStorageOverride);
  if (!storage) return 0;
  try {
    const keys = await storage.keys();
    const precacheKeys = keys.filter((key) => /workbox-precache/i.test(key));
    await Promise.all(precacheKeys.map((key) => storage.delete(key)));
    return precacheKeys.length;
  } catch {
    return 0;
  }
}

export function consumeUpdatedToastVersion(
  storageOverride?: Storage,
): string | null {
  const storage = getSafeSessionStorage(storageOverride);
  if (!storage) return null;
  try {
    const raw = storage.getItem(PWA_UPDATED_TO_KEY);
    if (!raw) return null;
    storage.removeItem(PWA_UPDATED_TO_KEY);
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function recordUpdatedToastVersion(
  version: string,
  storageOverride?: Storage,
): void {
  const storage = getSafeSessionStorage(storageOverride);
  if (!storage) return;
  try {
    storage.setItem(PWA_UPDATED_TO_KEY, version);
  } catch {
    // Ignore storage quota/privacy-mode failures
  }
}

export function computeEarlierReleases(
  releases: readonly ReleaseEntry[],
  currentVersion: string,
  latestVersion: string | null,
): ReleaseEntry[] {
  return releases.filter((entry) => {
    if (!entry?.version) return false;
    if (latestVersion && entry.version === latestVersion) return false;
    return compareSemver(entry.version, currentVersion) > 0;
  });
}

export async function fetchReleaseOrHealthInfo(params?: {
  fetchFn?: typeof fetch;
}): Promise<ReleaseInfoResponse | null> {
  const fetchImpl =
    params?.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchImpl) return null;

  try {
    const releaseRes = await fetchImpl('/api/release', { cache: 'no-store' });
    if (releaseRes?.ok) {
      const data = (await releaseRes.json()) as Partial<ReleaseInfoResponse> | null;
      if (
        data &&
        typeof data.currentServerVersion === 'string' &&
        data.currentServerVersion.trim().length > 0
      ) {
        return {
          currentServerVersion: data.currentServerVersion.trim(),
          releaseType: data.releaseType ?? 'patch',
          releasedAt: data.releasedAt ?? '',
          buildSha: data.buildSha ?? '',
          minSupportedVersion:
            typeof data.minSupportedVersion === 'string' &&
            data.minSupportedVersion.trim().length > 0
              ? data.minSupportedVersion.trim()
              : data.currentServerVersion.trim(),
          latestRelease: data.latestRelease ?? null,
          releases: Array.isArray(data.releases) ? data.releases : [],
        };
      }
    }
  } catch {
    // Fall through to /api/health fallback
  }

  try {
    const healthRes = await fetchImpl('/api/health', { cache: 'no-store' });
    if (!healthRes || (!healthRes.ok && healthRes.status !== 503)) {
      return null;
    }
    const data = (await healthRes.json()) as {
      version?: unknown;
      releaseType?: ReleaseInfoResponse['releaseType'];
      releasedAt?: unknown;
      buildSha?: unknown;
      minSupportedVersion?: unknown;
    } | null;
    const serverVersion =
      typeof data?.version === 'string' ? data.version.trim() : '';
    if (!serverVersion) return null;
    const minSupported =
      typeof data?.minSupportedVersion === 'string' &&
      data.minSupportedVersion.trim().length > 0
        ? data.minSupportedVersion.trim()
        : serverVersion;
    return {
      currentServerVersion: serverVersion,
      releaseType: data?.releaseType ?? 'patch',
      releasedAt: typeof data?.releasedAt === 'string' ? data.releasedAt : '',
      buildSha: typeof data?.buildSha === 'string' ? data.buildSha : '',
      minSupportedVersion: minSupported,
      latestRelease: null,
      releases: [],
    };
  } catch {
    return null;
  }
}

export function usePwaUpdate(options?: UsePwaUpdateOptions): PwaUpdateState {
  const currentVersion = options?.currentVersion ?? APP_VERSION;
  const snoozeDurationMs = options?.snoozeDurationMs ?? SNOOZE_DURATION_MS;

  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isMandatory, setIsMandatory] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSnoozed, setIsSnoozed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [targetVersion, setTargetVersion] = useState<string | null>(null);
  const [latestRelease, setLatestRelease] = useState<ReleaseEntry | null>(null);
  const [earlierReleases, setEarlierReleases] = useState<ReleaseEntry[]>([]);

  const updateAvailableRef = useRef(false);
  const isMandatoryRef = useRef(false);
  const isSnoozedRef = useRef(false);
  const targetVersionRef = useRef<string | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(
    null,
  );
  const needRefreshFiredRef = useRef(false);
  const snoozeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposedRef = useRef(false);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearSnoozeTimer = useCallback(() => {
    if (snoozeTimerRef.current !== null) {
      clearTimeout(snoozeTimerRef.current);
      snoozeTimerRef.current = null;
    }
  }, []);

  const applyUpdate = useCallback(() => {
    const opts = optionsRef.current;
    const reloadFn = opts?.reloadFn ?? (() => window.location.reload());
    const versionToRecord = targetVersionRef.current ?? currentVersion;

    setIsUpdating(true);
    recordUpdatedToastVersion(versionToRecord, opts?.storage);

    void clearWorkboxPrecaches(opts?.cacheStorage).then(() => {
      if (needRefreshFiredRef.current && updateSwRef.current) {
        return updateSwRef.current(true);
      }
      reloadFn();
      return undefined;
    });
  }, [currentVersion]);

  const snoozeUpdate = useCallback(() => {
    if (isMandatoryRef.current) return;
    clearSnoozeTimer();
    setIsModalOpen(false);
    isSnoozedRef.current = true;
    setIsSnoozed(true);

    snoozeTimerRef.current = setTimeout(() => {
      snoozeTimerRef.current = null;
      if (disposedRef.current) return;
      isSnoozedRef.current = false;
      setIsSnoozed(false);
      if (updateAvailableRef.current) {
        setIsModalOpen(true);
      }
    }, snoozeDurationMs);
  }, [clearSnoozeTimer, snoozeDurationMs]);

  const openUpdateModal = useCallback(() => {
    clearSnoozeTimer();
    isSnoozedRef.current = false;
    setIsSnoozed(false);
    setIsModalOpen(true);
  }, [clearSnoozeTimer]);

  useEffect(() => {
    disposedRef.current = false;
    const opts = optionsRef.current;
    const nowFn = opts?.nowFn ?? (() => Date.now());
    const storageOverride = opts?.storage;
    const fetchOverride = opts?.fetchFn;

    const updatedVersion = consumeUpdatedToastVersion(storageOverride);
    if (updatedVersion) {
      showSnackbar({
        message: `Updated to v${updatedVersion}`,
        tone: 'gain',
      });
    }

    let lastHealthCheckAt = 0;

    const triggerSwUpdateCheck = () => {
      if (registrationRef.current) {
        void Promise.resolve(registrationRef.current.update()).catch(
          () => undefined,
        );
      }
    };

    const runReleaseCheck = async (force = false) => {
      const now = nowFn();
      if (
        !force &&
        lastHealthCheckAt > 0 &&
        now - lastHealthCheckAt < HEALTH_CHECK_THROTTLE_MS
      ) {
        return;
      }
      lastHealthCheckAt = now;

      const info = await fetchReleaseOrHealthInfo({
        fetchFn: fetchOverride,
      });
      if (disposedRef.current || !info) return;

      if (compareSemver(currentVersion, info.currentServerVersion) >= 0) {
        return;
      }

      const mandatory = isMandatoryUpdate(currentVersion, info);
      const resolvedLatest =
        info.latestRelease ??
        info.releases.find((r) => r.version === info.currentServerVersion) ??
        null;
      const earlier = computeEarlierReleases(
        info.releases,
        currentVersion,
        info.currentServerVersion,
      );

      updateAvailableRef.current = true;
      isMandatoryRef.current = mandatory;
      targetVersionRef.current = info.currentServerVersion;

      setUpdateAvailable(true);
      setIsMandatory(mandatory);
      setTargetVersion(info.currentServerVersion);
      setLatestRelease(resolvedLatest);
      setEarlierReleases(earlier);

      if (mandatory) {
        clearSnoozeTimer();
        isSnoozedRef.current = false;
        setIsSnoozed(false);
        setIsModalOpen(true);
      } else if (!isSnoozedRef.current) {
        setIsModalOpen(true);
      }

      triggerSwUpdateCheck();
    };

    const setupServiceWorker = async () => {
      let registerSw: RegisterSwFn | null = opts?.registerSwFn ?? null;
      if (!registerSw) {
        if (
          typeof navigator === 'undefined' ||
          !('serviceWorker' in navigator)
        ) {
          return;
        }
        try {
          const mod = await import('virtual:pwa-register');
          registerSw = mod.registerSW;
        } catch {
          return;
        }
      }

      if (disposedRef.current || !registerSw) return;

      updateSwRef.current = registerSw({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          if (disposedRef.current) return;
          registrationRef.current = registration ?? null;
          triggerSwUpdateCheck();
        },
        onNeedRefresh() {
          if (disposedRef.current) return;
          needRefreshFiredRef.current = true;
          updateAvailableRef.current = true;
          setUpdateAvailable(true);
          if (!isSnoozedRef.current) {
            setIsModalOpen(true);
          }
          void runReleaseCheck(true);
        },
      });
    };

    void setupServiceWorker();
    void runReleaseCheck(true);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        clearSnoozeTimer();
        if (isSnoozedRef.current) {
          isSnoozedRef.current = false;
          setIsSnoozed(false);
          if (updateAvailableRef.current) {
            setIsModalOpen(true);
          }
        }
        triggerSwUpdateCheck();
        void runReleaseCheck(false);
      }
    };

    const onFocus = () => {
      triggerSwUpdateCheck();
    };

    const onOnline = () => {
      triggerSwUpdateCheck();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    const intervalId = setInterval(() => {
      triggerSwUpdateCheck();
      void runReleaseCheck(false);
    }, SW_UPDATE_INTERVAL_MS);

    return () => {
      disposedRef.current = true;
      clearSnoozeTimer();
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [clearSnoozeTimer, currentVersion]);

  return {
    updateAvailable,
    isMandatory,
    isModalOpen,
    isSnoozed,
    isUpdating,
    currentVersion,
    targetVersion,
    latestRelease,
    earlierReleases,
    applyUpdate,
    snoozeUpdate,
    openUpdateModal,
  };
}
