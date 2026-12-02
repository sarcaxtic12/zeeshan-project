import { useEffect } from 'react';
import { APP_VERSION } from '@meridian/shared';
import { showSnackbar } from '../design-system';

export const PWA_UPDATED_TO_KEY = 'meridian:pwaUpdatedTo';
export const PWA_RELOAD_ATTEMPT_KEY = 'meridian:pwaReloadAttempt';
export const SW_UPDATE_INTERVAL_MS = 15 * 60 * 1000;
export const HEALTH_CHECK_THROTTLE_MS = 30 * 1000;
export const OPEN_RESUME_WINDOW_MS = 10 * 1000;
export const SW_NEED_REFRESH_GRACE_MS = 1500;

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
  swNeedRefreshGraceMs?: number;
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

export function isEditableElementFocused(
  doc: Document | undefined = typeof document !== 'undefined'
    ? document
    : undefined,
): boolean {
  const active = doc?.activeElement as HTMLElement | null | undefined;
  if (!active) return false;
  const tag = active.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  if (active.isContentEditable) return true;
  const attr = active.getAttribute?.('contenteditable');
  return attr === 'true' || attr === '';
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

export function hasReloadAttemptedForVersion(
  version: string,
  storageOverride?: Storage,
): boolean {
  const storage = getSafeSessionStorage(storageOverride);
  if (!storage) return false;
  try {
    return storage.getItem(PWA_RELOAD_ATTEMPT_KEY) === version;
  } catch {
    return false;
  }
}

export function recordUpdateReloadAttempt(
  version: string,
  storageOverride?: Storage,
): void {
  const storage = getSafeSessionStorage(storageOverride);
  if (!storage) return;
  try {
    storage.setItem(PWA_RELOAD_ATTEMPT_KEY, version);
    storage.setItem(PWA_UPDATED_TO_KEY, version);
  } catch {
    // Ignore storage quota/privacy-mode failures
  }
}

export function shouldAutoApplyUpdate(params: {
  now: number;
  sessionStartedAt: number;
  lastResumeAt: number | null;
  isInputFocused: boolean;
  windowMs?: number;
}): boolean {
  if (params.isInputFocused) return false;
  const windowMs = params.windowMs ?? OPEN_RESUME_WINDOW_MS;
  if (params.now - params.sessionStartedAt <= windowMs) return true;
  if (
    params.lastResumeAt !== null &&
    params.now - params.lastResumeAt <= windowMs
  ) {
    return true;
  }
  return false;
}

export async function checkServerVersionMismatch(params?: {
  currentVersion?: string;
  fetchFn?: typeof fetch;
}): Promise<string | null> {
  const currentVersion = params?.currentVersion ?? APP_VERSION;
  const fetchImpl =
    params?.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchImpl) return null;

  try {
    const res = await fetchImpl('/api/health', { cache: 'no-store' });
    const data = (await res.json()) as { version?: unknown } | null;
    const serverVersion =
      typeof data?.version === 'string' ? data.version.trim() : '';
    if (!serverVersion || serverVersion === currentVersion) {
      return null;
    }
    return serverVersion;
  } catch {
    return null;
  }
}

export function usePwaUpdate(options?: UsePwaUpdateOptions): void {
  useEffect(() => {
    const nowFn = options?.nowFn ?? (() => Date.now());
    const reloadFn =
      options?.reloadFn ?? (() => window.location.reload());
    const currentVersion = options?.currentVersion ?? APP_VERSION;
    const graceMs = options?.swNeedRefreshGraceMs ?? SW_NEED_REFRESH_GRACE_MS;
    const storageOverride = options?.storage;
    const cacheStorageOverride = options?.cacheStorage;
    const fetchOverride = options?.fetchFn;

    const updatedVersion = consumeUpdatedToastVersion(storageOverride);
    if (updatedVersion) {
      showSnackbar({
        message: `Updated to v${updatedVersion}`,
        tone: 'gain',
      });
    }

    const sessionStartedAt = nowFn();
    let lastResumeAt: number | null = null;
    let lastHealthCheckAt = 0;
    let registrationRef: ServiceWorkerRegistration | null = null;
    let updateSwRef: ((reloadPage?: boolean) => Promise<void>) | null = null;
    let latestServerVersion: string | null = null;
    let needRefreshFired = false;
    let handledVersion: string | null = null;
    let fallbackTimerId: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const clearFallbackTimer = () => {
      if (fallbackTimerId !== null) {
        clearTimeout(fallbackTimerId);
        fallbackTimerId = null;
      }
    };

    const applyUpdate = (targetVersion: string, useSwUpdate: boolean) => {
      recordUpdateReloadAttempt(targetVersion, storageOverride);
      if (useSwUpdate && updateSwRef) {
        void updateSwRef(true);
      } else {
        reloadFn();
      }
    };

    const handleUpdateReady = (
      targetVersion: string,
      useSwUpdate: boolean,
    ) => {
      if (disposed) return;
      if (handledVersion === targetVersion) return;
      handledVersion = targetVersion;

      if (hasReloadAttemptedForVersion(targetVersion, storageOverride)) {
        showSnackbar({
          message: 'New version available',
          tone: 'neutral',
          actionLabel: 'Reload',
          durationMs: 12000,
          onAction: () => applyUpdate(targetVersion, useSwUpdate),
        });
        return;
      }

      if (
        shouldAutoApplyUpdate({
          now: nowFn(),
          sessionStartedAt,
          lastResumeAt,
          isInputFocused: isEditableElementFocused(),
        })
      ) {
        applyUpdate(targetVersion, useSwUpdate);
        return;
      }

      const message =
        targetVersion && targetVersion !== 'latest'
          ? `New version v${targetVersion} available`
          : 'New version available';
      showSnackbar({
        message,
        tone: 'neutral',
        actionLabel: 'Update Now',
        durationMs: 12000,
        onAction: () => applyUpdate(targetVersion, useSwUpdate),
      });
    };

    const triggerSwUpdateCheck = () => {
      if (registrationRef) {
        void Promise.resolve(registrationRef.update()).catch(() => undefined);
      }
    };

    const runHealthCheck = async (force = false) => {
      const now = nowFn();
      if (
        !force &&
        lastHealthCheckAt > 0 &&
        now - lastHealthCheckAt < HEALTH_CHECK_THROTTLE_MS
      ) {
        return;
      }
      lastHealthCheckAt = now;

      const serverVersion = await checkServerVersionMismatch({
        currentVersion,
        fetchFn: fetchOverride,
      });
      if (disposed || !serverVersion) return;

      latestServerVersion = serverVersion;
      triggerSwUpdateCheck();

      if (needRefreshFired) return;

      clearFallbackTimer();
      fallbackTimerId = setTimeout(() => {
        fallbackTimerId = null;
        if (disposed || needRefreshFired) return;
        void clearWorkboxPrecaches(cacheStorageOverride).then(() => {
          handleUpdateReady(serverVersion, false);
        });
      }, graceMs);
    };

    const setupServiceWorker = async () => {
      let registerSw: RegisterSwFn | null = options?.registerSwFn ?? null;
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

      if (disposed || !registerSw) return;

      updateSwRef = registerSw({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          if (disposed) return;
          registrationRef = registration ?? null;
          triggerSwUpdateCheck();
        },
        onNeedRefresh() {
          if (disposed) return;
          needRefreshFired = true;
          clearFallbackTimer();
          handleUpdateReady(latestServerVersion ?? 'latest', true);
        },
      });
    };

    void setupServiceWorker();
    void runHealthCheck(true);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        lastResumeAt = nowFn();
        triggerSwUpdateCheck();
        void runHealthCheck(false);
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
    const intervalId = setInterval(triggerSwUpdateCheck, SW_UPDATE_INTERVAL_MS);

    return () => {
      disposed = true;
      clearFallbackTimer();
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, []);
}
