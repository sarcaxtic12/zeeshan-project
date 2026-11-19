import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { AlertChannel, AlertEvent, AlertRule, AlertRuleType } from '@meridian/shared';
import { apiDelete, apiGet, apiPost } from '../lib/api';
import { registerAndroidPushNotifications, isNativeAndroid } from '../lib/native';
import { onRealtimeAlert } from './useLiveQuotes';

export interface AlertsStoreState {
  rules: AlertRule[];
  events: AlertEvent[];
  isLoading: boolean;
  error: string | null;
}

let state: AlertsStoreState = {
  rules: [],
  events: [],
  isLoading: false,
  error: null,
};

const listeners = new Set<() => void>();

function emit(next: AlertsStoreState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AlertsStoreState {
  return state;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

let initialized = false;

async function fetchAlerts(): Promise<void> {
  emit({ ...state, isLoading: true, error: null });
  try {
    const res = await apiGet<{ rules: AlertRule[]; events: AlertEvent[] }>(
      '/api/user/alerts',
    );
    emit({
      rules: res.rules ?? [],
      events: res.events ?? [],
      isLoading: false,
      error: null,
    });
  } catch (err) {
    emit({
      ...state,
      isLoading: false,
      error: err instanceof Error ? err.message : 'Unable to load alerts',
    });
  }
}

function ensureAlertRealtimeListener(): void {
  if (initialized) return;
  initialized = true;
  onRealtimeAlert((alert) => {
    const exists = state.events.some((e) => e.id === alert.id);
    if (!exists) {
      emit({
        ...state,
        events: [alert, ...state.events],
      });
    }
    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(alert.title, {
          body: alert.message,
          icon: '/pwa-192.png',
          tag: alert.id,
        });
      } catch {
        // ignore if notification constructor restricted in worker-only mobile
      }
    }
  });
}

export type PushPermissionStatus =
  | 'unsupported'
  | 'default'
  | 'granted'
  | 'denied';

export function useAlerts() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [pushStatus, setPushStatus] = useState<PushPermissionStatus>(() => {
    if (isNativeAndroid()) return 'default';
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  });

  useEffect(() => {
    ensureAlertRealtimeListener();
    if (
      state.rules.length === 0 &&
      state.events.length === 0 &&
      typeof window !== 'undefined' &&
      !import.meta.env?.VITEST
    ) {
      void fetchAlerts();
    }
  }, []);

  const unreadCount = useMemo(
    () => snap.events.filter((e) => !e.read).length,
    [snap.events],
  );

  const createRule = useCallback(
    async (input: {
      symbol: string;
      type: AlertRuleType;
      threshold?: number | null;
      channels?: AlertChannel[];
    }) => {
      const res = await apiPost<AlertRule | { rule: AlertRule }>(
        '/api/user/alerts',
        {
          symbol: input.symbol.toUpperCase(),
          type: input.type,
          threshold: input.threshold ?? null,
          enabled: true,
          channels: input.channels ?? ['in_app', 'web_push'],
        },
      );
      const created = 'rule' in res ? res.rule : res;
      emit({
        ...state,
        rules: [created, ...state.rules],
      });
      return created;
    },
    [],
  );

  const deleteRule = useCallback(async (ruleId: string) => {
    const prevRules = state.rules;
    emit({
      ...state,
      rules: state.rules.filter((r) => r.id !== ruleId),
    });
    try {
      await apiDelete(`/api/user/alerts/${encodeURIComponent(ruleId)}`);
    } catch (err) {
      emit({ ...state, rules: prevRules });
      throw err;
    }
  }, []);

  const markAsRead = useCallback(async (eventId: string) => {
    emit({
      ...state,
      events: state.events.map((e) =>
        e.id === eventId ? { ...e, read: true } : e,
      ),
    });
    try {
      await apiPost(`/api/user/alerts/${encodeURIComponent(eventId)}/read`);
    } catch {
      // ignore offline
    }
  }, []);

  const enablePushNotifications = useCallback(async (): Promise<boolean> => {
    if (isNativeAndroid()) {
      const token = await registerAndroidPushNotifications();
      if (token) {
        setPushStatus('granted');
        return true;
      }
      return false;
    }

    if (typeof Notification === 'undefined') {
      setPushStatus('unsupported');
      return false;
    }

    const permission = await Notification.requestPermission();
    setPushStatus(permission);
    if (permission !== 'granted') return false;

    try {
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        const reg = await navigator.serviceWorker.ready;
        const { publicKey } = await apiGet<{ publicKey: string | null }>(
          '/api/user/push/vapid-key',
          { skipCache: true },
        );
        if (publicKey) {
          const subscription = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
          });
          await apiPost('/api/user/push/subscribe', {
            kind: 'web_push',
            subscription,
          });
        }
      }
    } catch {
      // Browser notification permission still works while tab is open
    }
    return true;
  }, []);

  const refresh = useCallback(async () => {
    await fetchAlerts();
  }, []);

  return {
    rules: snap.rules,
    events: snap.events,
    unreadCount,
    isLoading: snap.isLoading,
    error: snap.error,
    pushStatus,
    createRule,
    deleteRule,
    markAsRead,
    enablePushNotifications,
    refresh,
  };
}
