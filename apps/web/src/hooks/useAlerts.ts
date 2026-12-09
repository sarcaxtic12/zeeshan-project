import {
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import {
  normalizeTickerSymbol,
  type AlertEvent,
  type AlertRule,
  type AlertRuleType,
} from '@meridian/shared';
import {
  createAlertRule as apiCreateAlertRule,
  deleteAlertRule as apiDeleteAlertRule,
  getAlerts,
  markAlertRead as apiMarkAlertRead,
} from '../lib/api';
import { onRealtimeAlert, onRealtimeStateSync } from './useLiveQuotes';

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

let initialized = false;
let fetchStarted = false;

async function fetchAlerts(): Promise<void> {
  emit({ ...state, isLoading: true, error: null });
  try {
    const res = await getAlerts({ skipCache: true });
    emit({
      rules: res?.rules ?? [],
      events: res?.events ?? [],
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

export async function reloadAlertsForUser(): Promise<void> {
  fetchStarted = true;
  await fetchAlerts();
}

export function resetAlertsForLogout(): void {
  fetchStarted = false;
  emit({
    rules: [],
    events: [],
    isLoading: false,
    error: null,
  });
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
  });
  onRealtimeStateSync((domain) => {
    if (domain === 'alerts') {
      void fetchAlerts();
    }
  });
}

export function useAlerts() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    ensureAlertRealtimeListener();
    if (!fetchStarted) {
      fetchStarted = true;
      if (
        state.rules.length === 0 &&
        state.events.length === 0 &&
        typeof window !== 'undefined' &&
        !import.meta.env?.VITEST
      ) {
        void fetchAlerts();
      }
    }
  }, []);

  const unreadCount = useMemo(
    () =>
      snap.events.filter(
        (e) => !(e.isRead || (e as { read?: boolean }).read),
      ).length,
    [snap.events],
  );

  const createRule = useCallback(
    async (input: {
      symbol: string;
      type: AlertRuleType;
      threshold?: number | null;
      notifyDiscord?: boolean;
    }) => {
      const created = await apiCreateAlertRule({
        symbol: normalizeTickerSymbol(input.symbol),
        type: input.type,
        threshold: input.threshold ?? null,
        enabled: true,
        notifyDiscord: input.notifyDiscord ?? true,
      });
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
      await apiDeleteAlertRule(ruleId);
    } catch (err) {
      emit({ ...state, rules: prevRules });
      throw err;
    }
  }, []);

  const markAsRead = useCallback(async (eventId: string) => {
    const prevEvents = state.events;
    emit({
      ...state,
      events: state.events.map((e) =>
        e.id === eventId ? { ...e, isRead: true } : e,
      ),
    });
    try {
      await apiMarkAlertRead(eventId);
    } catch (err) {
      emit({
        ...state,
        events: prevEvents,
        error:
          err instanceof Error ? err.message : 'Unable to mark alert as read',
      });
    }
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
    createRule,
    deleteRule,
    markAsRead,
    refresh,
  };
}
