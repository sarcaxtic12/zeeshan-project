import {
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import {
  computePortfolioSummary,
  type CurrencyCode,
  type PortfolioPosition,
  type PortfolioPositionMetrics,
  type PortfolioSummary,
} from '@meridian/shared';
import {
  deletePortfolioPosition,
  getPortfolio,
  upsertPortfolioPosition,
} from '../lib/api';
import { onRealtimeStateSync, useLiveQuotes } from './useLiveQuotes';

const PORTFOLIO_STORAGE_KEY = 'meridian:portfolioPositions';

export interface PortfolioStoreState {
  serverSummary: PortfolioSummary | null;
  rawPositions: PortfolioPosition[];
  isLoading: boolean;
  isMutating: boolean;
  error: string | null;
}

function loadLocalPositions(): PortfolioPosition[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(PORTFOLIO_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PortfolioPosition[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalPositions(positions: PortfolioPosition[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PORTFOLIO_STORAGE_KEY, JSON.stringify(positions));
    }
  } catch {
    // ignore
  }
}

let state: PortfolioStoreState = {
  serverSummary: null,
  rawPositions: loadLocalPositions(),
  isLoading: false,
  isMutating: false,
  error: null,
};

const listeners = new Set<() => void>();

function emit(next: PortfolioStoreState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PortfolioStoreState {
  return state;
}

let fetchStarted = false;
let stateSyncBound = false;

async function fetchPortfolioFromServer(): Promise<void> {
  emit({ ...state, isLoading: true, error: null });
  try {
    const summary = await getPortfolio({ skipCache: true });
    if (summary && Array.isArray(summary.positions)) {
      const positions = summary.positions.map((m) => m.position);
      saveLocalPositions(positions);
      emit({
        serverSummary: summary,
        rawPositions: positions,
        isLoading: false,
        isMutating: false,
        error: null,
      });
      return;
    }
    emit({ ...state, isLoading: false });
  } catch (err) {
    emit({
      ...state,
      isLoading: false,
      error: err instanceof Error ? err.message : 'Unable to load portfolio',
    });
  }
}

export async function reloadPortfolioForUser(): Promise<void> {
  fetchStarted = true;
  await fetchPortfolioFromServer();
}

export function resetPortfolioForLogout(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PORTFOLIO_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  fetchStarted = false;
  emit({
    serverSummary: null,
    rawPositions: [],
    isLoading: false,
    isMutating: false,
    error: null,
  });
}

function ensureStateSyncBinding(): void {
  if (stateSyncBound) return;
  stateSyncBound = true;
  onRealtimeStateSync((domain) => {
    if (domain === 'portfolio') {
      void fetchPortfolioFromServer();
    }
  });
}

/**
 * Personal Portfolio & Dual-Currency Cost-Basis Tracker hook (`/api/portfolio`).
 * Continuously re-marks holdings against live WebSocket quotes and Bank of Canada
 * USD/CAD FX rate using `computePortfolioSummary` from `@meridian/shared`.
 */
export function usePortfolio() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const { quotesBySymbol, fx } = useLiveQuotes();

  useEffect(() => {
    ensureStateSyncBinding();
    if (!fetchStarted) {
      fetchStarted = true;
      if (typeof window !== 'undefined' && !import.meta.env?.VITEST) {
        void fetchPortfolioFromServer();
      }
    }
  }, []);

  const summary = useMemo<PortfolioSummary>(() => {
    if (snap.rawPositions.length === 0 && snap.serverSummary) {
      return snap.serverSummary;
    }
    const computed = computePortfolioSummary(
      snap.rawPositions,
      quotesBySymbol,
      fx.rate,
    );
    // If live quotes map doesn't yet have a quote for an owned symbol, fall back
    // to serverSummary metrics for that position if available
    if (
      snap.serverSummary &&
      computed.pricedPositionsCount < snap.serverSummary.pricedPositionsCount
    ) {
      return snap.serverSummary;
    }
    return computed;
  }, [fx, quotesBySymbol, snap.rawPositions, snap.serverSummary]);

  const positionsBySymbol = useMemo(() => {
    const map = new Map<string, PortfolioPositionMetrics>();
    for (const metric of summary.positions) {
      map.set(metric.position.symbol.toUpperCase(), metric);
    }
    return map;
  }, [summary.positions]);

  const getPositionForSymbol = useCallback(
    (symbol: string): PortfolioPositionMetrics | null => {
      return positionsBySymbol.get(symbol.trim().toUpperCase()) ?? null;
    },
    [positionsBySymbol],
  );

  const upsertPosition = useCallback(
    async (
      symbol: string,
      input: {
        shares: number;
        avgCost: number;
        costCurrency: CurrencyCode;
        notes?: string | null;
      },
    ) => {
      const upper = symbol.trim().toUpperCase();
      if (!upper) return;

      const optimisticPos: PortfolioPosition = {
        id: `pos-${upper}`,
        symbol: upper,
        shares: input.shares,
        avgCost: input.avgCost,
        costCurrency: input.costCurrency,
        notes: input.notes ?? null,
        updatedAt: new Date().toISOString(),
      };
      const existingIdx = state.rawPositions.findIndex(
        (p) => p.symbol.toUpperCase() === upper,
      );
      const nextPositions = [...state.rawPositions];
      if (existingIdx >= 0) {
        nextPositions[existingIdx] = optimisticPos;
      } else {
        nextPositions.push(optimisticPos);
      }
      saveLocalPositions(nextPositions);
      emit({
        ...state,
        rawPositions: nextPositions,
        isMutating: true,
        error: null,
      });

      try {
        const res = await upsertPortfolioPosition(upper, input);
        if (res?.summary && Array.isArray(res.summary.positions)) {
          const serverPositions = res.summary.positions.map((m) => m.position);
          saveLocalPositions(serverPositions);
          emit({
            serverSummary: res.summary,
            rawPositions: serverPositions,
            isLoading: false,
            isMutating: false,
            error: null,
          });
        } else {
          await fetchPortfolioFromServer();
        }
      } catch (err) {
        emit({
          ...state,
          isMutating: false,
          error:
            err instanceof Error ? err.message : 'Failed to save position',
        });
        throw err;
      }
    },
    [],
  );

  const removePosition = useCallback(async (symbol: string) => {
    const upper = symbol.trim().toUpperCase();
    const prevPositions = state.rawPositions;
    const filtered = prevPositions.filter(
      (p) => p.symbol.toUpperCase() !== upper,
    );
    saveLocalPositions(filtered);
    emit({
      ...state,
      rawPositions: filtered,
      isMutating: true,
      error: null,
    });

    try {
      const res = await deletePortfolioPosition(upper);
      if (res?.summary && Array.isArray(res.summary.positions)) {
        const serverPositions = res.summary.positions.map((m) => m.position);
        saveLocalPositions(serverPositions);
        emit({
          serverSummary: res.summary,
          rawPositions: serverPositions,
          isLoading: false,
          isMutating: false,
          error: null,
        });
      } else {
        emit({ ...state, isMutating: false });
      }
    } catch (err) {
      saveLocalPositions(prevPositions);
      emit({
        ...state,
        rawPositions: prevPositions,
        isMutating: false,
        error:
          err instanceof Error ? err.message : 'Failed to remove position',
      });
      throw err;
    }
  }, []);

  const refresh = useCallback(async () => {
    await fetchPortfolioFromServer();
  }, []);

  return {
    summary,
    positions: summary.positions,
    rawPositions: snap.rawPositions,
    getPositionForSymbol,
    upsertPosition,
    removePosition,
    refresh,
    isLoading: snap.isLoading,
    isMutating: snap.isMutating,
    error: snap.error,
  };
}
