import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import {
  getMarketStatus,
  normalizeTickerSymbol,
  type AlertEvent,
  type FxRate,
  type GeminiQuotaStatus,
  type MacroQuote,
  type MarketStatusInfo,
  type NewsCluster,
  type NewsTriageRecord,
  type PendingTriageCard,
  type PriceAnomalyEvent,
  type Quote,
  type ServerHealthMetrics,
  type StateSyncDomain,
  type WsServerMessage,
} from '@meridian/shared';
import { apiGet, buildApiUrl, getServerQuota, getWsUrl } from '../lib/api';
import { syncPreferencesFromServer } from './useTheme';

export type FlashDirection = 'up' | 'down';

export type ServerHealthSummary = Pick<
  ServerHealthMetrics,
  'ok' | 'memoryRssBytes' | 'discordConnected' | 'uptimeSec' | 'checkedAt'
>;

export interface LiveMarketStoreState {
  quotesBySymbol: Record<string, Quote>;
  flashBySymbol: Record<string, FlashDirection>;
  fx: FxRate;
  macroQuotes: MacroQuote[];
  marketStatus: MarketStatusInfo;
  quotaStatus: GeminiQuotaStatus | null;
  serverHealthSummary: ServerHealthSummary | null;
  liveTriageItems: NewsTriageRecord[];
  recentAnomalies: PriceAnomalyEvent[];
  lastUpdatedAt: number | null;
  isConnected: boolean;
  connectionMode: 'ws' | 'sse' | 'polling' | 'offline';
  pendingNewsCount: number;
  pendingNewsTickers: string[];
}

const DEFAULT_FX: FxRate = {
  pair: 'USD/CAD',
  base: 'USD',
  quote: 'CAD',
  rate: null,
  updatedAt: '',
  asOf: '',
  provenance: 'unavailable',
  source: 'unavailable',
  isStale: true,
};

function createInitialStoreState(): LiveMarketStoreState {
  return {
    quotesBySymbol: {},
    flashBySymbol: {},
    fx: DEFAULT_FX,
    macroQuotes: [],
    marketStatus: getMarketStatus(new Date()),
    quotaStatus: null,
    serverHealthSummary: null,
    liveTriageItems: [],
    recentAnomalies: [],
    lastUpdatedAt: null,
    isConnected: false,
    connectionMode: 'polling',
    pendingNewsCount: 0,
    pendingNewsTickers: [],
  };
}

let storeState: LiveMarketStoreState = createInitialStoreState();

const listeners = new Set<() => void>();
const alertListeners = new Set<(alert: AlertEvent) => void>();
const newsListeners = new Set<
  (payload: {
    count: number;
    tickers: string[];
    clusters?: NewsCluster[];
  }) => void
>();
const triageListeners = new Set<
  (payload: {
    kind: 'pending' | 'complete';
    record: NewsTriageRecord | PendingTriageCard;
  }) => void
>();
const anomalyListeners = new Set<(event: PriceAnomalyEvent) => void>();
const stateSyncListeners = new Set<(domain: StateSyncDomain) => void>();
const quotaListeners = new Set<(quota: GeminiQuotaStatus) => void>();
const flashTimers = new Map<string, ReturnType<typeof setTimeout>>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribeStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): LiveMarketStoreState {
  return storeState;
}

export function onRealtimeAlert(
  handler: (alert: AlertEvent) => void,
): () => void {
  alertListeners.add(handler);
  return () => {
    alertListeners.delete(handler);
  };
}

export function onRealtimeNews(
  handler: (payload: {
    count: number;
    tickers: string[];
    clusters?: NewsCluster[];
  }) => void,
): () => void {
  newsListeners.add(handler);
  return () => {
    newsListeners.delete(handler);
  };
}

export function onRealtimeTriage(
  handler: (payload: {
    kind: 'pending' | 'complete';
    record: NewsTriageRecord | PendingTriageCard;
  }) => void,
): () => void {
  triageListeners.add(handler);
  return () => {
    triageListeners.delete(handler);
  };
}

export function onRealtimeAnomaly(
  handler: (event: PriceAnomalyEvent) => void,
): () => void {
  anomalyListeners.add(handler);
  return () => {
    anomalyListeners.delete(handler);
  };
}

export function onRealtimeStateSync(
  handler: (domain: StateSyncDomain) => void,
): () => void {
  stateSyncListeners.add(handler);
  return () => {
    stateSyncListeners.delete(handler);
  };
}

export function onRealtimeQuota(
  handler: (quota: GeminiQuotaStatus) => void,
): () => void {
  quotaListeners.add(handler);
  return () => {
    quotaListeners.delete(handler);
  };
}

function applyQuotesUpdate(incoming: Quote[]): void {
  if (!incoming || incoming.length === 0) return;
  const nextQuotes = { ...storeState.quotesBySymbol };
  const nextFlash = { ...storeState.flashBySymbol };
  let latestTs = storeState.lastUpdatedAt ?? 0;

  for (const q of incoming) {
    const key = normalizeTickerSymbol(q.symbol);
    if (!key) continue;
    const prev = nextQuotes[key];
    if (prev && Number.isFinite(prev.priceUsd) && Number.isFinite(q.priceUsd)) {
      if (q.priceUsd > prev.priceUsd + 1e-6) {
        nextFlash[key] = 'up';
        scheduleFlashClear(key);
      } else if (q.priceUsd < prev.priceUsd - 1e-6) {
        nextFlash[key] = 'down';
        scheduleFlashClear(key);
      }
    }
    nextQuotes[key] = q;
    const parsed = Date.parse(q.updatedAt);
    if (Number.isFinite(parsed) && parsed > latestTs) {
      latestTs = parsed;
    }
  }

  const now = Date.now();
  storeState = {
    ...storeState,
    quotesBySymbol: nextQuotes,
    flashBySymbol: nextFlash,
    lastUpdatedAt: latestTs || now,
  };
  emit();
}

function scheduleFlashClear(symbol: string): void {
  const existing = flashTimers.get(symbol);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    flashTimers.delete(symbol);
    if (storeState.flashBySymbol[symbol]) {
      const nextFlash = { ...storeState.flashBySymbol };
      delete nextFlash[symbol];
      storeState = { ...storeState, flashBySymbol: nextFlash };
      emit();
    }
  }, 900);
  flashTimers.set(symbol, timer);
}

function upsertLiveTriageItem(record: NewsTriageRecord): void {
  const existingIdx = storeState.liveTriageItems.findIndex(
    (item) =>
      item.id === record.id ||
      (record.articleId && item.articleId === record.articleId),
  );
  const nextList = [...storeState.liveTriageItems];
  if (existingIdx >= 0) {
    nextList[existingIdx] = record;
  } else {
    nextList.unshift(record);
  }
  const now = Date.now();
  storeState = {
    ...storeState,
    liveTriageItems: nextList.slice(0, 60),
    lastUpdatedAt: now,
  };
  emit();
}

type LegacyOrV2WsFrame =
  | WsServerMessage
  | { type: 'quote_update'; quotes: Quote[] }
  | { type: 'fx_update'; fx: FxRate }
  | {
      type: 'news_available';
      count: number;
      tickers: string[];
      latestClusters?: NewsCluster[];
    }
  | { type: 'alert_triggered'; alert: AlertEvent }
  | { type: 'market_status'; status: MarketStatusInfo };

export function handleServerMessage(msg: LegacyOrV2WsFrame): void {
  switch (msg.type) {
    case 'quote':
      applyQuotesUpdate(msg.data);
      break;
    case 'quote_update':
      applyQuotesUpdate(msg.quotes);
      break;
    case 'fx': {
      const now = Date.now();
      storeState = {
        ...storeState,
        fx: msg.data,
        lastUpdatedAt: now,
      };
      emit();
      break;
    }
    case 'fx_update': {
      const now = Date.now();
      storeState = {
        ...storeState,
        fx: msg.fx,
        lastUpdatedAt: now,
      };
      emit();
      break;
    }
    case 'macro': {
      const now = Date.now();
      storeState = {
        ...storeState,
        macroQuotes: msg.data,
        lastUpdatedAt: now,
      };
      emit();
      break;
    }
    case 'market_status': {
      const nextStatus = 'data' in msg ? msg.data : msg.status;
      if (nextStatus) {
        storeState = {
          ...storeState,
          marketStatus: nextStatus,
        };
        emit();
      }
      break;
    }
    case 'news':
    case 'news_available': {
      const mergedTickers = Array.from(
        new Set([...storeState.pendingNewsTickers, ...(msg.tickers ?? [])]),
      );
      storeState = {
        ...storeState,
        pendingNewsCount: storeState.pendingNewsCount + (msg.count ?? 1),
        pendingNewsTickers: mergedTickers,
      };
      emit();
      for (const listener of newsListeners) {
        listener({
          count: msg.count ?? 1,
          tickers: msg.tickers ?? [],
          clusters: msg.latestClusters,
        });
      }
      break;
    }
    case 'triage_pending':
      upsertLiveTriageItem(msg.data);
      for (const listener of triageListeners) {
        listener({ kind: 'pending', record: msg.data });
      }
      break;
    case 'triage_complete':
      upsertLiveTriageItem(msg.data);
      for (const listener of triageListeners) {
        listener({ kind: 'complete', record: msg.data });
      }
      break;
    case 'anomaly': {
      const now = Date.now();
      storeState = {
        ...storeState,
        recentAnomalies: [msg.data, ...storeState.recentAnomalies].slice(0, 25),
        lastUpdatedAt: now,
      };
      emit();
      for (const listener of anomalyListeners) {
        listener(msg.data);
      }
      break;
    }
    case 'alert':
      for (const listener of alertListeners) {
        listener(msg.data);
      }
      break;
    case 'alert_triggered':
      for (const listener of alertListeners) {
        listener(msg.alert);
      }
      break;
    case 'state_sync':
      if (msg.domain === 'settings') {
        void syncPreferencesFromServer();
      }
      for (const listener of stateSyncListeners) {
        listener(msg.domain);
      }
      break;
    case 'quota_update':
      storeState = {
        ...storeState,
        quotaStatus: msg.data,
      };
      emit();
      for (const listener of quotaListeners) {
        listener(msg.data);
      }
      break;
    case 'server_health':
      storeState = {
        ...storeState,
        serverHealthSummary: msg.data,
      };
      emit();
      break;
    case 'heartbeat':
      break;
  }
}

interface WsLike {
  readyState: number;
  send: (data: string) => void;
  close: () => void;
}

const WS_OPEN_STATE = 1;
const TERMINAL_WS_CLOSE_CODES = new Set<number>([1008, 4001, 4003, 4401, 4403]);

let wsInstance: WsLike | null = null;
let sseInstance: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let reconnectAttempt = 0;
let activeSubscribers = 0;
const subscribedSymbolCounts = new Map<string, number>();

function computeReconnectDelayMs(attempt: number): number {
  const base = Math.min(30_000, 1500 * Math.pow(2, attempt));
  const jitterFactor = 0.75 + Math.random() * 0.5;
  return Math.round(base * jitterFactor);
}

async function fetchInitialQuota(): Promise<void> {
  if (typeof window === 'undefined' || import.meta.env?.VITEST) return;
  try {
    const quota = await getServerQuota();
    if (quota && typeof quota.triageRemainingPct === 'number') {
      storeState = {
        ...storeState,
        quotaStatus: quota,
      };
      emit();
      for (const listener of quotaListeners) {
        listener(quota);
      }
    }
  } catch {
    // keep unavailable until next poll or WebSocket quota_update
  }
}

async function fetchInitialQuotesAndFx(): Promise<void> {
  try {
    const res = await apiGet<{
      quotes?: Quote[];
      fx?: FxRate;
      marketStatus?: MarketStatusInfo;
    }>('/api/market/tickers');
    if (res?.quotes?.length) {
      applyQuotesUpdate(res.quotes);
    }
    if (res?.fx) {
      const now = Date.now();
      storeState = {
        ...storeState,
        fx: res.fx,
        ...(res.marketStatus ? { marketStatus: res.marketStatus } : {}),
        lastUpdatedAt: now,
      };
      emit();
    }
  } catch {
    // offline cache handled inside apiGet
  }
}

function sendWsMessage(
  type: 'subscribe' | 'unsubscribe',
  symbols: string[],
): void {
  if (
    symbols.length === 0 ||
    !wsInstance ||
    wsInstance.readyState !== WS_OPEN_STATE
  ) {
    return;
  }
  wsInstance.send(JSON.stringify({ type, symbols }));
}

function sendAllWsSubscriptions(): void {
  if (subscribedSymbolCounts.size === 0) return;
  sendWsMessage('subscribe', Array.from(subscribedSymbolCounts.keys()));
}

function retainWsSymbols(symbols: string[]): void {
  const newlyAdded: string[] = [];
  for (const sym of symbols) {
    const prev = subscribedSymbolCounts.get(sym) ?? 0;
    subscribedSymbolCounts.set(sym, prev + 1);
    if (prev === 0) {
      newlyAdded.push(sym);
    }
  }
  if (newlyAdded.length > 0) {
    sendWsMessage('subscribe', newlyAdded);
  }
}

function releaseWsSymbols(symbols: string[]): void {
  const removed: string[] = [];
  for (const sym of symbols) {
    const prev = subscribedSymbolCounts.get(sym) ?? 0;
    if (prev <= 1) {
      if (prev === 1) {
        subscribedSymbolCounts.delete(sym);
        removed.push(sym);
      }
    } else {
      subscribedSymbolCounts.set(sym, prev - 1);
    }
  }
  if (removed.length > 0) {
    sendWsMessage('unsubscribe', removed);
  }
}

function connectSseFallback(): void {
  if (typeof EventSource === 'undefined' || sseInstance) return;
  try {
    const es = new EventSource(buildApiUrl('/api/stream'), {
      withCredentials: true,
    });
    sseInstance = es;
    es.onopen = () => {
      storeState = {
        ...storeState,
        isConnected: true,
        connectionMode: 'sse',
      };
      emit();
    };
    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as LegacyOrV2WsFrame;
        handleServerMessage(msg);
      } catch {
        // ignore malformed frame
      }
    };
    es.onerror = () => {
      es.close();
      if (sseInstance === es) sseInstance = null;
    };
  } catch {
    // ignore SSE unsupported
  }
}

function connectRealtime(): void {
  if (typeof window === 'undefined' || import.meta.env?.VITEST) return;

  if (typeof WebSocket === 'undefined') {
    connectSseFallback();
    return;
  }

  if (
    wsInstance &&
    (wsInstance.readyState === WebSocket.OPEN ||
      wsInstance.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  try {
    const ws = new WebSocket(getWsUrl());
    wsInstance = ws;

    ws.onopen = () => {
      reconnectAttempt = 0;
      if (sseInstance) {
        sseInstance.close();
        sseInstance = null;
      }
      storeState = {
        ...storeState,
        isConnected: true,
        connectionMode: 'ws',
      };
      emit();
      sendAllWsSubscriptions();
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as LegacyOrV2WsFrame;
        handleServerMessage(msg);
      } catch {
        // ignore invalid json
      }
    };

    ws.onclose = (event) => {
      if (wsInstance === ws) wsInstance = null;
      storeState = {
        ...storeState,
        isConnected: false,
        connectionMode: navigator.onLine ? 'polling' : 'offline',
      };
      emit();

      if (TERMINAL_WS_CLOSE_CODES.has(event.code)) {
        return;
      }

      if (activeSubscribers > 0) {
        connectSseFallback();
        const delay = computeReconnectDelayMs(reconnectAttempt);
        reconnectAttempt += 1;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          if (activeSubscribers > 0) connectRealtime();
        }, delay);
      }
    };

    ws.onerror = () => {
      ws.close();
    };
  } catch {
    connectSseFallback();
  }
}

function startSharedRealtime(): void {
  activeSubscribers += 1;
  if (activeSubscribers === 1) {
    void fetchInitialQuotesAndFx();
    void fetchInitialQuota();
    connectRealtime();

    if (!pollTimer && typeof window !== 'undefined' && !import.meta.env?.VITEST) {
      pollTimer = setInterval(() => {
        void fetchInitialQuotesAndFx();
        void fetchInitialQuota();
      }, 60_000);
    }
  }
}

function stopSharedRealtime(): void {
  activeSubscribers = Math.max(0, activeSubscribers - 1);
  if (activeSubscribers === 0) {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (wsInstance) {
      wsInstance.close();
      wsInstance = null;
    }
    if (sseInstance) {
      sseInstance.close();
      sseInstance = null;
    }
  }
}

export function clearPendingNewsBadge(): void {
  if (storeState.pendingNewsCount === 0) return;
  storeState = {
    ...storeState,
    pendingNewsCount: 0,
    pendingNewsTickers: [],
  };
  emit();
}

export function seedLiveQuotesForTests(
  quotes: Quote[],
  fx?: Partial<FxRate> & { rate: number | null; pair: string },
): void {
  applyQuotesUpdate(quotes);
  if (fx) {
    storeState = {
      ...storeState,
      fx: {
        ...DEFAULT_FX,
        ...fx,
        asOf: fx.asOf ?? fx.updatedAt ?? new Date().toISOString(),
        provenance:
          fx.provenance ?? (fx.rate !== null ? 'live' : 'unavailable'),
        isStale: fx.isStale ?? fx.rate === null,
      },
    };
    emit();
  }
}

export function resetLiveQuotesForTests(): void {
  for (const timer of flashTimers.values()) {
    clearTimeout(timer);
  }
  flashTimers.clear();
  subscribedSymbolCounts.clear();
  wsInstance = null;
  activeSubscribers = 0;
  reconnectAttempt = 0;
  storeState = createInitialStoreState();
  emit();
}

export function setWsInstanceForTests(ws: WsLike | null): void {
  wsInstance = ws;
}

export function dispatchWsFrameForTests(frame: LegacyOrV2WsFrame): void {
  handleServerMessage(frame);
}

export interface UseLiveQuotesOptions {
  symbols?: string[];
  autoConnect?: boolean;
}

export function useLiveQuotes(options: UseLiveQuotesOptions = {}) {
  const { symbols = [], autoConnect = true } = options;
  const snap = useSyncExternalStore(subscribeStore, getSnapshot, getSnapshot);

  const normalizedSymbolsKey = Array.from(
    new Set(symbols.map((s) => normalizeTickerSymbol(s)).filter(Boolean)),
  )
    .sort()
    .join(',');

  useEffect(() => {
    if (!autoConnect) return;
    startSharedRealtime();
    return () => {
      stopSharedRealtime();
    };
  }, [autoConnect]);

  useEffect(() => {
    if (!normalizedSymbolsKey) return;
    const list = normalizedSymbolsKey.split(',').filter(Boolean);
    retainWsSymbols(list);
    return () => {
      releaseWsSymbols(list);
    };
  }, [normalizedSymbolsKey]);

  const quotesList = useMemo(
    () => Object.values(snap.quotesBySymbol),
    [snap.quotesBySymbol],
  );

  const secondsSinceUpdate =
    snap.lastUpdatedAt !== null
      ? Math.max(0, Math.floor((Date.now() - snap.lastUpdatedAt) / 1000))
      : null;

  const isStale =
    snap.fx.isStale ||
    (secondsSinceUpdate !== null && secondsSinceUpdate > 120);

  const refreshNow = useCallback(async () => {
    await Promise.all([fetchInitialQuotesAndFx(), fetchInitialQuota()]);
  }, []);

  return {
    quotesBySymbol: snap.quotesBySymbol,
    quotesList,
    flashBySymbol: snap.flashBySymbol,
    fx: snap.fx,
    macroQuotes: snap.macroQuotes,
    marketStatus: snap.marketStatus,
    quotaStatus: snap.quotaStatus,
    serverHealthSummary: snap.serverHealthSummary,
    liveTriageItems: snap.liveTriageItems,
    recentAnomalies: snap.recentAnomalies,
    lastUpdatedAt: snap.lastUpdatedAt,
    secondsSinceUpdate,
    isConnected: snap.isConnected,
    connectionMode: snap.connectionMode,
    isStale,
    pendingNewsCount: snap.pendingNewsCount,
    pendingNewsTickers: snap.pendingNewsTickers,
    clearPendingNews: clearPendingNewsBadge,
    refreshNow,
  };
}

interface SingleQuoteSlice {
  quote: Quote | null;
  flashDirection: FlashDirection | null;
  fx: FxRate;
  marketStatus: MarketStatusInfo;
  isConnected: boolean;
  quoteUpdatedAt: string | null;
}

export function useQuote(symbol: string) {
  const normalized = normalizeTickerSymbol(symbol);
  const sliceRef = useRef<SingleQuoteSlice | null>(null);

  const getQuoteSlice = useCallback((): SingleQuoteSlice => {
    const s = storeState;
    const quote = normalized ? (s.quotesBySymbol[normalized] ?? null) : null;
    const flashDirection = normalized
      ? (s.flashBySymbol[normalized] ?? null)
      : null;
    const quoteUpdatedAt = quote?.updatedAt ?? null;
    const prev = sliceRef.current;
    if (
      prev &&
      prev.quote === quote &&
      prev.flashDirection === flashDirection &&
      prev.fx === s.fx &&
      prev.marketStatus === s.marketStatus &&
      prev.isConnected === s.isConnected &&
      prev.quoteUpdatedAt === quoteUpdatedAt
    ) {
      return prev;
    }
    const next: SingleQuoteSlice = {
      quote,
      flashDirection,
      fx: s.fx,
      marketStatus: s.marketStatus,
      isConnected: s.isConnected,
      quoteUpdatedAt,
    };
    sliceRef.current = next;
    return next;
  }, [normalized]);

  const slice = useSyncExternalStore(
    subscribeStore,
    getQuoteSlice,
    getQuoteSlice,
  );

  useEffect(() => {
    startSharedRealtime();
    return () => {
      stopSharedRealtime();
    };
  }, []);

  useEffect(() => {
    if (!normalized) return;
    retainWsSymbols([normalized]);
    return () => {
      releaseWsSymbols([normalized]);
    };
  }, [normalized]);

  const parsedUpdatedAt = slice.quoteUpdatedAt
    ? Date.parse(slice.quoteUpdatedAt)
    : Number.NaN;
  const secondsSinceUpdate = Number.isFinite(parsedUpdatedAt)
    ? Math.max(0, Math.floor((Date.now() - parsedUpdatedAt) / 1000))
    : null;

  const isStale =
    Boolean(slice.quote?.isStale) ||
    slice.fx.isStale ||
    (secondsSinceUpdate !== null && secondsSinceUpdate > 120);

  const refreshNow = useCallback(async () => {
    await Promise.all([fetchInitialQuotesAndFx(), fetchInitialQuota()]);
  }, []);

  return {
    quote: slice.quote,
    fx: slice.fx,
    marketStatus: slice.marketStatus,
    flashDirection: slice.flashDirection,
    secondsSinceUpdate,
    isStale,
    isConnected: slice.isConnected,
    refreshNow,
  };
}
