import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  normalizeTickerSymbol,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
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
    symbol: normalizeTickerSymbol(item.symbol),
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
    if (Array.isArray(parsed)) {
      return parsed
        .map((item, idx) => normalizeWatchlistItem(item, idx))
        .filter((item) => item.symbol.length > 0)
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
        .filter((item) => item.symbol.length > 0)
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

async function persistWatchlist(nextItems: WatchlistItem[]): Promise<boolean> {
  const prevItems = state.items;
  const ordered = nextItems
    .map((item, idx) =>
      normalizeWatchlistItem({ ...item, sortOrder: idx }, idx),
    )
    .filter((item) => item.symbol.length > 0);
  saveLocalWatchlist(ordered);
  emit({ ...state, items: ordered, error: null });

  try {
    const serverItems = await updateWatchlist(ordered);
    if (Array.isArray(serverItems)) {
      const normalized = serverItems
        .map((it, idx) => normalizeWatchlistItem(it, idx))
        .filter((it) => it.symbol.length > 0);
      saveLocalWatchlist(normalized);
      emit({ ...state, items: normalized, error: null });
    }
    return true;
  } catch (err) {
    saveLocalWatchlist(prevItems);
    emit({
      ...state,
      items: prevItems,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to save watchlist changes to the server.',
    });
    return false;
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
    () => new Set(snap.items.map((item) => normalizeTickerSymbol(item.symbol))),
    [snap.items],
  );

  const symbols = useMemo(
    () => snap.items.map((item) => normalizeTickerSymbol(item.symbol)),
    [snap.items],
  );

  const isWatched = useCallback(
    (symbol: string) => symbolSet.has(normalizeTickerSymbol(symbol)),
    [symbolSet],
  );

  const getItem = useCallback(
    (symbol: string): WatchlistItem | null => {
      const canonical = normalizeTickerSymbol(symbol);
      return (
        snap.items.find(
          (item) => normalizeTickerSymbol(item.symbol) === canonical,
        ) ?? null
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
      const canonical = normalizeTickerSymbol(symbol);
      if (!canonical) return;
      if (
        state.items.some((i) => normalizeTickerSymbol(i.symbol) === canonical)
      ) {
        return;
      }
      const next: WatchlistItem[] = [
        ...state.items,
        {
          symbol: canonical,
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
      const canonical = normalizeTickerSymbol(input.symbol);
      if (!canonical) return null;
      const res = await apiAddCustomTicker({ ...input, symbol: canonical });
      if (res?.items && Array.isArray(res.items)) {
        const normalized = res.items
          .map((it, idx) => normalizeWatchlistItem(it, idx))
          .filter((it) => it.symbol.length > 0);
        saveLocalWatchlist(normalized);
        emit({ ...state, items: normalized, error: null });
      } else if (res?.item) {
        const filtered = state.items.filter(
          (i) => normalizeTickerSymbol(i.symbol) !== canonical,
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
    const canonical = normalizeTickerSymbol(symbol);
    const next = state.items.filter(
      (i) => normalizeTickerSymbol(i.symbol) !== canonical,
    );
    void persistWatchlist(next);
  }, []);

  const toggleWatchlist = useCallback(
    (symbol: string) => {
      const canonical = normalizeTickerSymbol(symbol);
      if (!canonical) return;
      if (symbolSet.has(canonical)) {
        removeSymbol(canonical);
      } else {
        addSymbol(canonical);
      }
    },
    [symbolSet, addSymbol, removeSymbol],
  );

  const setAlertSensitivity = useCallback(
    (symbol: string, alertSensitivity: WatchlistAlertSensitivity) => {
      const canonical = normalizeTickerSymbol(symbol);
      if (!canonical) return;
      const exists = state.items.some(
        (i) => normalizeTickerSymbol(i.symbol) === canonical,
      );
      const next = exists
        ? state.items.map((item) =>
            normalizeTickerSymbol(item.symbol) === canonical
              ? { ...item, alertSensitivity }
              : item,
          )
        : [
            ...state.items,
            {
              symbol: canonical,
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
