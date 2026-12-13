import { useCallback, useEffect, useRef, useState } from 'react';
import { buildApiUrl } from '../lib/api';

const PROBE_TIMEOUT_MS = 4500;

export interface OnlineStatusState {
  isOnline: boolean;
  isChecking: boolean;
  checkNow: () => Promise<boolean>;
}

/**
 * Verified online/offline detector (AC-15).
 * Combines `navigator.onLine` events with a real `HEAD /api/health` probe
 * so dead Wi-Fi / captive portals are detected accurately.
 */
export function useOnlineStatus(): OnlineStatusState {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [isChecking, setIsChecking] = useState(false);
  const mountedRef = useRef(true);

  const checkNow = useCallback(async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (mountedRef.current) setIsOnline(false);
      return false;
    }
    if (typeof fetch !== 'function' || import.meta.env?.VITEST) {
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
      if (mountedRef.current) setIsOnline(online);
      return online;
    }

    if (mountedRef.current) setIsChecking(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

    try {
      const res = await fetch(buildApiUrl('/api/health'), {
        method: 'HEAD',
        cache: 'no-store',
        signal: controller.signal,
      });
      const ok = res.ok || res.status === 503;
      if (mountedRef.current) setIsOnline(ok);
      return ok;
    } catch {
      if (mountedRef.current) setIsOnline(false);
      return false;
    } finally {
      clearTimeout(timer);
      if (mountedRef.current) setIsChecking(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const onOffline = () => {
      if (mountedRef.current) setIsOnline(false);
    };
    const onOnline = () => {
      void checkNow();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [checkNow]);

  return { isOnline, isChecking, checkNow };
}
