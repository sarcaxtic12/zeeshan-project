import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { WatchlistAlertSensitivity, WatchlistItem } from '@meridian/shared';
import {
  addCustomTicker as apiAddCustomTicker,
  getWatchlist,
  updateWatchlist,
} from '../lib/api';
import { onRealtimeStateSync } from './useLiveQuotes';

const WATCHLIST_STORAGE_KEY = 'meridian:watchlist';

const DEFAULT_WATCHLIST: WatchlistItem[] = [
  {
    symbol: 'NVDA',
    sortOrder: 0,
    isCustom: false,
    alertSensitivity: 'siren',
    addedAt: new Date(0).toISOString(),
  },
  {
    symbol: 'AAPL',
    sortOrder: 1,
    isCustom: false,
    alertSensitivity: 'normal',
    addedAt: new Date(0).toISOString(),
  },
  {
    symbol: 'MSFT',
    sortOrder: 2,
    isCustom: false,
    alertSensitivity: 'normal',
    addedAt: new Date(0).toISOString(),
  },
  {
    symbol: 'AMZN',
    sortOrder: 3,
    isCustom: false,
    alertSensitivity: 'normal',
    addedAt: new Date(0).toISOString(),
  },
  {
    symbol: 'TSLA',
    sortOrder: 4,
    isCustom: false,
    alertSensitivity: 'siren',
    addedAt: new Date(0).toISOString(),
  },
];

export interface WatchlistStoreState {
  items: WatchlistItem[];
  isLoading: boolean;
  error: string | null;
  loadedFromServer: boolean;
}

function normalizeWatchlistItem(
  item: Partial<WatchlistItem> & { symbol: string },
  idx: number,
): WatchlistItem {
  return {
    symbol: item.symbol.toUpperCase(),
    sortOrder: typeof item.sortOrder === 'number' ? item.sortOrder : idx,
    notes: item.notes ?? null,
    isCustom: Boolean(item.isCustom),
    alertSensitivity: item.alertSensitivity ?? 'normal',
    addedAt: item.addedAt || new Date(0).toISOString(),
  };
}

function loadLocalWatchlist(): WatchlistItem[] {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_WATCHLIST;
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return DEFAULT_WATCHLIST;
    const parsed = JSON.parse(raw) as Array<
      Partial<WatchlistItem> & { symbol: string }
    >;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .map((item, idx) => normalizeWatchlistItem(item, idx))
        .sort((a, b) => a.sortOrder - b.sortOrder);
    }
    return DEFAULT_WATCHLIST;
  } catch {
    return DEFAULT_WATCHLIST;
  }
}

function saveLocalWatchlist(items: WatchlistItem[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // ignore
  }
}

let state: WatchlistStoreState = {
  items: loadLocalWatchlist(),
  isLoading: false,
  error: null,
  loadedFromServer: false,
};

const listeners = new Set<() => void>();

function emit(next: WatchlistStoreState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): WatchlistStoreState {
  return state;
}

let fetchStarted = false;
let stateSyncBound = false;

async function fetchWatchlistFromServer(): Promise<void> {
  emit({ ...state, isLoading: true, error: null });
  try {
    const items = await getWatchlist({ skipCache: true });
    if (Array.isArray(items)) {
      const normalized = items
        .map((item, idx) => normalizeWatchlistItem(item, idx))
        .sort((a, b) => a.sortOrder - b.sortOrder);
      saveLocalWatchlist(normalized);
      emit({
        items: normalized,
        isLoading: false,
        error: null,
        loadedFromServer: true,
      });
      return;
    }
    emit({ ...state, isLoading: false, loadedFromServer: true });
  } catch (err) {
    emit({
      ...state,
      isLoading: false,
      error: err instanceof Error ? err.message : 'Unable to load watchlist',
    });
  }
}

export async function reloadWatchlistForUser(): Promise<void> {
  fetchStarted = true;
  await fetchWatchlistFromServer();
}

export function resetWatchlistForLogout(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(WATCHLIST_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  fetchStarted = false;
  emit({
    items: DEFAULT_WATCHLIST,
    isLoading: false,
    error: null,
    loadedFromServer: false,
  });
}

async function persistWatchlist(nextItems: WatchlistItem[]): Promise<void> {
  const ordered = nextItems.map((item, idx) =>
    normalizeWatchlistItem({ ...item, sortOrder: idx }, idx),
  );
  saveLocalWatchlist(ordered);
  emit({ ...state, items: ordered, error: null });

  try {
    const serverItems = await updateWatchlist(ordered);
    if (Array.isArray(serverItems) && serverItems.length > 0) {
      const normalized = serverItems.map((it, idx) =>
        normalizeWatchlistItem(it, idx),
      );
      saveLocalWatchlist(normalized);
      emit({ ...state, items: normalized, error: null });
    }
  } catch {
    // Keep optimistic local order seamlessly when offline
  }
}

function ensureStateSyncBinding(): void {
  if (stateSyncBound) return;
  stateSyncBound = true;
  onRealtimeStateSync((domain) => {
    if (domain === 'watchlist') {
      void fetchWatchlistFromServer();
    }
  });
}

export function useWatchlist() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    ensureStateSyncBinding();
    if (!fetchStarted) {
      fetchStarted = true;
      if (typeof window !== 'undefined' && !import.meta.env?.VITEST) {
        void fetchWatchlistFromServer();
      }
    }
  }, []);

  const symbolSet = useMemo(
    () => new Set(snap.items.map((item) => item.symbol.toUpperCase())),
    [snap.items],
  );

  const symbols = useMemo(
    () => snap.items.map((item) => item.symbol.toUpperCase()),
    [snap.items],
  );

  const isWatched = useCallback(
    (symbol: string) => symbolSet.has(symbol.toUpperCase()),
    [symbolSet],
  );

  const getItem = useCallback(
    (symbol: string): WatchlistItem | null => {
      const upper = symbol.trim().toUpperCase();
      return (
        snap.items.find((item) => item.symbol.toUpperCase() === upper) ?? null
      );
    },
    [snap.items],
  );

  const addSymbol = useCallback(
    (
      symbol: string,
      notes?: string,
      alertSensitivity: WatchlistAlertSensitivity = 'normal',
    ) => {
      const upper = symbol.trim().toUpperCase();
      if (!upper) return;
      if (state.items.some((i) => i.symbol.toUpperCase() === upper)) return;
      const next: WatchlistItem[] = [
        ...state.items,
        {
          symbol: upper,
          sortOrder: state.items.length,
          isCustom: false,
          alertSensitivity,
          addedAt: new Date().toISOString(),
          ...(notes ? { notes } : {}),
        },
      ];
      void persistWatchlist(next);
    },
    [],
  );

  const addCustomSymbol = useCallback(
    async (input: {
      symbol: string;
      notes?: string;
      alertSensitivity?: WatchlistAlertSensitivity;
    }) => {
      const upper = input.symbol.trim().toUpperCase();
      if (!upper) return null;
      const res = await apiAddCustomTicker(input);
      if (res?.items && Array.isArray(res.items)) {
        const normalized = res.items.map((it, idx) =>
          normalizeWatchlistItem(it, idx),
        );
        saveLocalWatchlist(normalized);
        emit({ ...state, items: normalized, error: null });
      } else if (res?.item) {
        const filtered = state.items.filter(
          (i) => i.symbol.toUpperCase() !== upper,
        );
        const next = [
          ...filtered,
          normalizeWatchlistItem(
            { ...res.item, isCustom: true },
            filtered.length,
          ),
        ];
        saveLocalWatchlist(next);
        emit({ ...state, items: next, error: null });
      } else {
        await fetchWatchlistFromServer();
      }
      return res;
    },
    [],
  );

  const removeSymbol = useCallback((symbol: string) => {
    const upper = symbol.trim().toUpperCase();
    const next = state.items.filter((i) => i.symbol.toUpperCase() !== upper);
    void persistWatchlist(next);
  }, []);

  const toggleWatchlist = useCallback(
    (symbol: string) => {
      const upper = symbol.trim().toUpperCase();
      if (symbolSet.has(upper)) {
        removeSymbol(upper);
      } else {
        addSymbol(upper);
      }
    },
    [symbolSet, addSymbol, removeSymbol],
  );

  const setAlertSensitivity = useCallback(
    (symbol: string, alertSensitivity: WatchlistAlertSensitivity) => {
      const upper = symbol.trim().toUpperCase();
      const exists = state.items.some((i) => i.symbol.toUpperCase() === upper);
      const next = exists
        ? state.items.map((item) =>
            item.symbol.toUpperCase() === upper
              ? { ...item, alertSensitivity }
              : item,
          )
        : [
            ...state.items,
            {
              symbol: upper,
              sortOrder: state.items.length,
              isCustom: false,
              alertSensitivity,
              addedAt: new Date().toISOString(),
            },
          ];
      void persistWatchlist(next);
    },
    [],
  );

  const reorderWatchlist = useCallback((orderedItems: WatchlistItem[]) => {
    void persistWatchlist(orderedItems);
  }, []);

  const refresh = useCallback(async () => {
    await fetchWatchlistFromServer();
  }, []);

  return {
    items: snap.items,
    symbols,
    isLoading: snap.isLoading,
    error: snap.error,
    isWatched,
    getItem,
    addSymbol,
    addCustomSymbol,
    removeSymbol,
    toggleWatchlist,
    setAlertSensitivity,
    reorderWatchlist,
    refresh,
  };
}
