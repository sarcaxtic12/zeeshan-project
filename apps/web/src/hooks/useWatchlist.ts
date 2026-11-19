import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { WatchlistItem } from '@meridian/shared';
import { apiGet, apiPut } from '../lib/api';

const WATCHLIST_STORAGE_KEY = 'meridian:watchlist';

const DEFAULT_WATCHLIST: WatchlistItem[] = [
  { symbol: 'NVDA', sortOrder: 0, addedAt: new Date(0).toISOString() },
  { symbol: 'AAPL', sortOrder: 1, addedAt: new Date(0).toISOString() },
  { symbol: 'MSFT', sortOrder: 2, addedAt: new Date(0).toISOString() },
  { symbol: 'AMZN', sortOrder: 3, addedAt: new Date(0).toISOString() },
  { symbol: 'TSLA', sortOrder: 4, addedAt: new Date(0).toISOString() },
];

export interface WatchlistStoreState {
  items: WatchlistItem[];
  isLoading: boolean;
  error: string | null;
  loadedFromServer: boolean;
}

function loadLocalWatchlist(): WatchlistItem[] {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_WATCHLIST;
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return DEFAULT_WATCHLIST;
    const parsed = JSON.parse(raw) as WatchlistItem[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return [...parsed].sort((a, b) => a.sortOrder - b.sortOrder);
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

async function fetchWatchlistFromServer(): Promise<void> {
  emit({ ...state, isLoading: true, error: null });
  try {
    const res = await apiGet<WatchlistItem[] | { items: WatchlistItem[] }>(
      '/api/user/watchlist',
    );
    const items = Array.isArray(res) ? res : res?.items;
    if (Array.isArray(items)) {
      const normalized = items
        .map((item, idx) => ({
          ...item,
          symbol: item.symbol.toUpperCase(),
          sortOrder: idx,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder);
      if (normalized.length > 0) {
        saveLocalWatchlist(normalized);
        emit({
          items: normalized,
          isLoading: false,
          error: null,
          loadedFromServer: true,
        });
        return;
      }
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

async function persistWatchlist(nextItems: WatchlistItem[]): Promise<void> {
  const ordered = nextItems.map((item, idx) => ({
    ...item,
    symbol: item.symbol.toUpperCase(),
    sortOrder: idx,
  }));
  saveLocalWatchlist(ordered);
  emit({ ...state, items: ordered, error: null });

  try {
    const saved = await apiPut<WatchlistItem[] | { items: WatchlistItem[] }>(
      '/api/user/watchlist',
      { items: ordered },
    );
    const serverItems = Array.isArray(saved) ? saved : saved?.items;
    if (Array.isArray(serverItems)) {
      saveLocalWatchlist(serverItems);
      emit({ ...state, items: serverItems, error: null });
    }
  } catch {
    // Keep optimistic local order seamlessly when offline
  }
}

export function useWatchlist() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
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

  const addSymbol = useCallback((symbol: string, notes?: string) => {
    const upper = symbol.trim().toUpperCase();
    if (!upper) return;
    if (state.items.some((i) => i.symbol.toUpperCase() === upper)) return;
    const next: WatchlistItem[] = [
      ...state.items,
      {
        symbol: upper,
        sortOrder: state.items.length,
        addedAt: new Date().toISOString(),
        ...(notes ? { notes } : {}),
      },
    ];
    void persistWatchlist(next);
  }, []);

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
    addSymbol,
    removeSymbol,
    toggleWatchlist,
    reorderWatchlist,
    refresh,
  };
}
