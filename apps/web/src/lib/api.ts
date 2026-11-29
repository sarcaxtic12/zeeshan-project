import type {
  ActivityEventType,
  AdminActivityLogsResponse,
  AdminUsersResponse,
  AlertEvent,
  AlertRule,
  AlertRuleType,
  AppSettings,
  AuthSessionResponse,
  BubbleMarketStock,
  CalendarEvent,
  CalendarResponse,
  CatalystType,
  ChartRange,
  ChatRequest,
  ChatStreamEvent,
  CompanyProfile,
  CompareResponse,
  CriticalSeverity,
  CurrencyCode,
  CustomWatchTopic,
  DataProvenance,
  FundProfile,
  FundsListResponse,
  GeminiQuotaStatus,
  HistoryResponse,
  ImpactTag,
  InsiderFeedResponse,
  InsiderTrade,
  MacroPulseResponse,
  MarketOverview,
  MarketStatusInfo,
  NewsFeedResponse,
  NewsTriageRecord,
  NoiseBlocklistEntry,
  NoiseBlocklistKind,
  PortfolioPosition,
  PortfolioPositionMetrics,
  PortfolioSummary,
  Quote,
  ScreenContextSnapshot,
  Sec8kFeedResponse,
  Sec8kFilingEvent,
  SentimentLabel,
  SentimentResponse,
  ServerHealthMetrics,
  SmartMoneyTickerResponse,
  TickerEntityMatches,
  TriageFeedResponse,
  TriageFeedbackAction,
  UnlockStatus,
  UserAccount,
  WatchlistAlertSensitivity,
  WatchlistItem,
} from '@meridian/shared';

const LEGACY_SERVER_TOKEN_KEY = 'meridian:serverUnlockToken';
const API_BASE_OVERRIDE_KEY = 'meridian:apiBaseUrl';
const CACHE_PREFIX = 'meridian:cache:';
const CACHE_MAX_ENTRIES = 120;
export const SW_API_CACHE_NAME = 'meridian-v2-api-cache';

export type AuthErrorCode =
  | 'LOCKED'
  | 'AUTH_REQUIRED'
  | 'ACCOUNT_PENDING'
  | 'ACCOUNT_SUSPENDED';

export type AuthErrorHandler = (error: ApiError) => void;

const authErrorHandlers = new Set<AuthErrorHandler>();

export function registerAuthErrorHandler(handler: AuthErrorHandler): () => void {
  authErrorHandlers.add(handler);
  return () => {
    authErrorHandlers.delete(handler);
  };
}

function isAuthOrUnlockPath(path: string): boolean {
  const clean = path.split('?')[0] ?? path;
  return (
    clean.startsWith('/api/auth/') ||
    clean === '/api/unlock' ||
    clean.startsWith('/api/unlock/')
  );
}

function maybeNotifyAuthError(path: string, err: ApiError): void {
  if (isAuthOrUnlockPath(path)) return;
  const isLockedOrUnauth =
    err.status === 401 &&
    (err.code === 'LOCKED' || err.code === 'AUTH_REQUIRED');
  const isAccountBlocked =
    err.status === 403 &&
    (err.code === 'ACCOUNT_PENDING' || err.code === 'ACCOUNT_SUSPENDED');
  if (!isLockedOrUnauth && !isAccountBlocked) return;

  for (const handler of authErrorHandlers) {
    try {
      handler(err);
    } catch {
      // ignore subscriber errors
    }
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(
    message: string,
    status = 500,
    code?: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface CachedApiPayload<T> {
  data: T;
  cachedAt: number;
}

export interface ApiStatusSnapshot {
  isDegraded: boolean;
  lastFallbackAt: number | null;
  lastSuccessAt: number | null;
}

const statusListeners = new Set<(state: ApiStatusSnapshot) => void>();
let apiStatusState: ApiStatusSnapshot = {
  isDegraded: false,
  lastFallbackAt: null,
  lastSuccessAt: null,
};

function notifyStatusListeners(): void {
  for (const listener of statusListeners) {
    try {
      listener(apiStatusState);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function getApiStatusSnapshot(): ApiStatusSnapshot {
  return apiStatusState;
}

export function subscribeApiStatus(
  listener: (state: ApiStatusSnapshot) => void,
): () => void {
  statusListeners.add(listener);
  listener(apiStatusState);
  return () => {
    statusListeners.delete(listener);
  };
}

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage failures
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage failures
  }
}

function normalizeBaseUrl(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '');
}

export function getApiBaseUrlOverride(): string | null {
  const val = safeStorageGet(API_BASE_OVERRIDE_KEY);
  return val && val.trim().length > 0 ? normalizeBaseUrl(val) : null;
}

export function setApiBaseUrlOverride(url: string | null): void {
  const normalized = normalizeBaseUrl(url);
  if (!normalized) {
    safeStorageRemove(API_BASE_OVERRIDE_KEY);
  } else {
    safeStorageSet(API_BASE_OVERRIDE_KEY, normalized);
  }
}

export function getApiBaseUrl(): string {
  const override = getApiBaseUrlOverride();
  if (override) {
    return override;
  }

  const envUrl = normalizeBaseUrl(
    (import.meta as { env?: Record<string, string | undefined> }).env
      ?.VITE_API_BASE_URL,
  );
  if (envUrl) {
    return envUrl;
  }

  return '';
}

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function getWsUrl(): string {
  const override = getApiBaseUrlOverride();
  const baseUrl = override || getApiBaseUrl();

  if (baseUrl && /^https?:\/\//i.test(baseUrl)) {
    const wsBase = baseUrl.replace(/^http/i, 'ws');
    return `${wsBase}/ws`;
  }

  const envWs = normalizeBaseUrl(
    (import.meta as { env?: Record<string, string | undefined> }).env
      ?.VITE_WS_URL,
  );
  if (envWs) {
    return envWs.endsWith('/ws') ? envWs : `${envWs}/ws`;
  }

  if (typeof window !== 'undefined' && window.location?.host) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  return 'ws://127.0.0.1:4100/ws';
}

export function getServerUnlockToken(): string | null {
  // Raw access passphrases are never stored in localStorage; unlock state
  // relies strictly on the HttpOnly meridian_unlock cookie.
  return null;
}

export function setServerUnlockToken(_token: string | null): void {
  // Clean up any legacy raw token stored by earlier client versions.
  safeStorageRemove(LEGACY_SERVER_TOKEN_KEY);
}

export function getClientHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}

function cacheKeyFor(path: string): string {
  return `${CACHE_PREFIX}${path}`;
}

export function getCachedResponse<T>(path: string): CachedApiPayload<T> | null {
  const raw = safeStorageGet(cacheKeyFor(path));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CachedApiPayload<T>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'data' in parsed &&
      typeof parsed.cachedAt === 'number'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function evictOldestCacheEntries(countToRemove = 20): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries: Array<{ key: string; cachedAt: number }> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) {
        let cachedAt = 0;
        try {
          const parsed = JSON.parse(localStorage.getItem(key) ?? '{}') as {
            cachedAt?: number;
          };
          cachedAt = typeof parsed.cachedAt === 'number' ? parsed.cachedAt : 0;
        } catch {
          cachedAt = 0;
        }
        entries.push({ key, cachedAt });
      }
    }
    entries.sort((a, b) => a.cachedAt - b.cachedAt);
    for (const item of entries.slice(0, countToRemove)) {
      localStorage.removeItem(item.key);
    }
  } catch {
    // ignore
  }
}

function writeCacheResponse<T>(path: string, data: T): void {
  try {
    if (typeof localStorage === 'undefined') return;
    let cacheCount = 0;
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith(CACHE_PREFIX)) {
        cacheCount += 1;
      }
    }
    if (cacheCount >= CACHE_MAX_ENTRIES) {
      evictOldestCacheEntries(24);
    }
    const payload: CachedApiPayload<T> = {
      data,
      cachedAt: Date.now(),
    };
    localStorage.setItem(cacheKeyFor(path), JSON.stringify(payload));
  } catch {
    evictOldestCacheEntries(32);
    try {
      localStorage.setItem(
        cacheKeyFor(path),
        JSON.stringify({ data, cachedAt: Date.now() }),
      );
    } catch {
      // ignore if payload too large for localStorage
    }
  }
}

export function clearApiCache(): number {
  let removed = 0;
  try {
    if (typeof localStorage === 'undefined') return 0;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) {
        keys.push(key);
      }
    }
    for (const key of keys) {
      localStorage.removeItem(key);
      removed += 1;
    }
  } catch {
    // ignore
  }
  return removed;
}

export async function purgeClientCaches(): Promise<number> {
  const removed = clearApiCache();
  safeStorageRemove(LEGACY_SERVER_TOKEN_KEY);
  try {
    if (typeof caches !== 'undefined' && typeof caches.delete === 'function') {
      await caches.delete(SW_API_CACHE_NAME);
    }
  } catch {
    // ignore Cache Storage errors (e.g. jsdom or restricted contexts)
  }
  return removed;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`;
  let code: string | undefined;
  let details: unknown;
  try {
    const body = (await res.json()) as {
      error?: string;
      message?: string;
      code?: string;
    };
    message = body.error || body.message || message;
    code = body.code;
    details = body;
  } catch {
    try {
      const text = await res.text();
      if (text) message = text;
    } catch {
      // ignore
    }
  }
  return new ApiError(message, res.status, code, details);
}

export interface ApiGetOptions {
  signal?: AbortSignal;
  skipCache?: boolean;
  timeoutMs?: number;
}

export async function apiGet<T>(
  path: string,
  options: ApiGetOptions = {},
): Promise<T> {
  const { signal, skipCache = false, timeoutMs = 15000 } = options;
  const url = buildApiUrl(path);

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: getClientHeaders({ Accept: 'application/json' }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const apiErr = await parseErrorResponse(res);
      maybeNotifyAuthError(path, apiErr);
      if (res.status >= 500 && !skipCache) {
        const cached = getCachedResponse<T>(path);
        if (cached) {
          apiStatusState = {
            ...apiStatusState,
            isDegraded: true,
            lastFallbackAt: cached.cachedAt,
          };
          notifyStatusListeners();
          return cached.data;
        }
      }
      throw apiErr;
    }

    const data = (await res.json()) as T;
    if (!skipCache) {
      writeCacheResponse(path, data);
    }
    apiStatusState = {
      isDegraded: false,
      lastFallbackAt: apiStatusState.lastFallbackAt,
      lastSuccessAt: Date.now(),
    };
    notifyStatusListeners();
    return data;
  } catch (err) {
    if (signal?.aborted && !timedOut) {
      throw err;
    }
    if (err instanceof ApiError && err.status < 500) {
      throw err;
    }
    if (!skipCache) {
      const cached = getCachedResponse<T>(path);
      if (cached) {
        apiStatusState = {
          ...apiStatusState,
          isDegraded: true,
          lastFallbackAt: cached.cachedAt,
        };
        notifyStatusListeners();
        return cached.data;
      }
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function apiMutate<T>(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  const res = await fetch(buildApiUrl(path), {
    method,
    credentials: 'include',
    headers: getClientHeaders({
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: options.signal,
  });

  if (!res.ok) {
    const apiErr = await parseErrorResponse(res);
    maybeNotifyAuthError(path, apiErr);
    throw apiErr;
  }

  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

export function apiPost<T>(
  path: string,
  body?: unknown,
  options?: { signal?: AbortSignal },
): Promise<T> {
  return apiMutate<T>('POST', path, body, options);
}

export function apiPut<T>(
  path: string,
  body?: unknown,
  options?: { signal?: AbortSignal },
): Promise<T> {
  return apiMutate<T>('PUT', path, body, options);
}

export function apiDelete<T = void>(
  path: string,
  options?: { signal?: AbortSignal },
): Promise<T> {
  return apiMutate<T>('DELETE', path, undefined, options);
}

/* ============================================================================
   MERIDIAN V2 — TYPED QUERY KEYS & SINGLE-OWNER REST ENDPOINTS
   ============================================================================ */

export const queryKeys = {
  health: ['server', 'health-probe'] as const,
  serverHealth: ['server', 'health'] as const,
  serverQuota: ['server', 'quota'] as const,
  marketOverview: ['market', 'overview'] as const,
  tickers: ['market', 'tickers'] as const,
  tickerDetail: (symbol: string) =>
    ['market', 'ticker', symbol.toUpperCase()] as const,
  tickerHistory: (symbol: string, range: ChartRange) =>
    ['market', 'history', symbol.toUpperCase(), range] as const,
  compare: (symbols: string[], range: ChartRange) =>
    ['market', 'compare', symbols.join(','), range] as const,
  macro: ['macro'] as const,
  calendar: ['calendar'] as const,
  news: (params?: Record<string, unknown>) => ['news', params ?? {}] as const,
  sentiment: (symbol: string) =>
    ['news', 'sentiment', symbol.toUpperCase()] as const,
  triageFeed: (params?: Record<string, unknown>) =>
    ['triage', 'feed', params ?? {}] as const,
  sec8k: (symbol?: string) =>
    ['smart-money', '8k', symbol ? symbol.toUpperCase() : 'ALL'] as const,
  insiders: (params?: Record<string, unknown>) =>
    ['smart-money', 'insiders', params ?? {}] as const,
  funds: ['smart-money', 'funds'] as const,
  fundDetail: (fundId: string) => ['smart-money', 'fund', fundId] as const,
  tickerSmartMoney: (symbol: string) =>
    ['smart-money', 'ticker', symbol.toUpperCase()] as const,
  settings: ['settings'] as const,
  watchlist: ['watchlist'] as const,
  portfolio: ['portfolio'] as const,
  topics: ['topics'] as const,
  noiseBlocklist: ['noise-blocklist'] as const,
  alerts: ['alerts'] as const,
  unlockStatus: ['unlock', 'status'] as const,
  authMe: ['auth', 'me'] as const,
  adminUsers: ['admin', 'users'] as const,
  adminLogs: (params?: GetAdminActivityLogsParams) =>
    ['admin', 'logs', params ?? {}] as const,
};

export interface HealthProbeResponse {
  ok: boolean;
  uptimeSec: number;
  dbOk: boolean;
  discordConnected?: boolean;
  marketStatus?: MarketStatusInfo;
}

export interface BackupTriggerResponse {
  ok: boolean;
  filename: string;
  path?: string;
  sizeBytes: number;
  createdAt: string;
}

export interface TickersResponse {
  tickers?: CompanyProfile[];
  quotes?: Quote[];
  stocks?: BubbleMarketStock[];
  fx?: MacroPulseResponse['fx'];
  marketStatus?: MarketStatusInfo;
  provenance: DataProvenance;
  asOf: string;
  updatedAt?: string;
}

export interface TickerDetailResponse {
  profile: CompanyProfile;
  quote: Quote | null;
  fx?: MacroPulseResponse['fx'];
  entities?: TickerEntityMatches;
  position?: PortfolioPositionMetrics | null;
  watchlistItem?: WatchlistItem | null;
  provenance: DataProvenance;
  asOf: string;
}

export interface SearchResponse {
  query?: string;
  tickers?: Array<{
    symbol: string;
    name: string;
    sector?: string;
    exchange?: string;
    isTop12?: boolean;
  }>;
  macro?: Array<{
    symbol: string;
    label: string;
    shortLabel?: string;
    category?: string;
  }>;
  funds?: Array<{
    id: string;
    name: string;
    manager?: string;
    strategy?: string;
  }>;
  executives?: Array<{
    name: string;
    role: string;
    tickers: string[];
  }>;
  topics?: CustomWatchTopic[];
  results?: Array<{
    type?: string;
    id?: string;
    symbol?: string;
    name?: string;
    title?: string;
    subtitle?: string;
    route?: string;
  }>;
}

// 1. Server Health, Quota & Hot Backup
export function getHealth(options?: ApiGetOptions): Promise<HealthProbeResponse> {
  return apiGet<HealthProbeResponse>('/api/health', {
    skipCache: true,
    ...options,
  });
}

export function getServerHealth(
  options?: ApiGetOptions,
): Promise<ServerHealthMetrics> {
  return apiGet<ServerHealthMetrics>('/api/server/health', {
    skipCache: true,
    ...options,
  });
}

export async function getServerQuota(
  options?: ApiGetOptions,
): Promise<GeminiQuotaStatus> {
  const res = await apiGet<GeminiQuotaStatus | { quota: GeminiQuotaStatus }>(
    '/api/server/quota',
    { skipCache: true, ...options },
  );
  return res && typeof res === 'object' && 'quota' in res ? res.quota : res;
}

export function triggerServerBackup(): Promise<BackupTriggerResponse> {
  return apiPost<BackupTriggerResponse>('/api/server/backup');
}

// 2. Market, Tickers, History, Compare, Macro & Calendar
export function getMarketOverview(
  options?: ApiGetOptions,
): Promise<MarketOverview> {
  return apiGet<MarketOverview>('/api/market/overview', options);
}

export function getTickers(options?: ApiGetOptions): Promise<TickersResponse> {
  return apiGet<TickersResponse>('/api/market/tickers', options);
}

export function getTickerDetail(
  symbol: string,
  options?: ApiGetOptions,
): Promise<TickerDetailResponse> {
  return apiGet<TickerDetailResponse>(
    `/api/market/tickers/${encodeURIComponent(symbol.toUpperCase())}`,
    options,
  );
}

export function getTickerHistory(
  symbol: string,
  range: ChartRange = '1Y',
  options?: ApiGetOptions,
): Promise<HistoryResponse> {
  return apiGet<HistoryResponse>(
    `/api/market/tickers/${encodeURIComponent(
      symbol.toUpperCase(),
    )}/history?range=${encodeURIComponent(range)}`,
    options,
  );
}

export function getCompare(
  symbols: string[],
  range: ChartRange = '1Y',
  options?: ApiGetOptions,
): Promise<CompareResponse> {
  const clean = symbols.map((s) => s.trim().toUpperCase()).filter(Boolean);
  return apiGet<CompareResponse>(
    `/api/market/compare?symbols=${encodeURIComponent(
      clean.join(','),
    )}&range=${encodeURIComponent(range)}`,
    options,
  );
}

export function getMacroPulse(
  options?: ApiGetOptions,
): Promise<MacroPulseResponse> {
  return apiGet<MacroPulseResponse>('/api/macro', options);
}

export async function getCalendar(
  options?: ApiGetOptions,
): Promise<CalendarResponse> {
  const res = await apiGet<CalendarResponse | CalendarEvent[]>(
    '/api/calendar',
    options,
  );
  if (Array.isArray(res)) {
    return {
      events: res,
      provenance: 'live',
      asOf: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  return res;
}

// 3. News, Sentiment & Critical AI Triage Radar
export interface GetNewsParams {
  ticker?: string;
  symbol?: string;
  source?: string;
  sentiment?: SentimentLabel | 'all';
  impactTag?: ImpactTag | 'all';
  since?: string;
  limit?: number;
}

export function getNews(
  params: GetNewsParams = {},
  options?: ApiGetOptions,
): Promise<NewsFeedResponse> {
  const qs = new URLSearchParams();
  const sym = params.ticker || params.symbol;
  if (sym) qs.set('ticker', sym.toUpperCase());
  if (params.source && params.source !== 'all') qs.set('source', params.source);
  if (params.sentiment && params.sentiment !== 'all') {
    qs.set('sentiment', params.sentiment);
  }
  if (params.impactTag && params.impactTag !== 'all') {
    qs.set('impactTag', params.impactTag);
  }
  if (params.since) qs.set('since', params.since);
  if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
  const queryString = qs.toString();
  return apiGet<NewsFeedResponse>(
    `/api/news${queryString ? `?${queryString}` : ''}`,
    options,
  );
}

export function getTickerSentiment(
  symbol: string,
  options?: ApiGetOptions,
): Promise<SentimentResponse> {
  return apiGet<SentimentResponse>(
    `/api/news/sentiment/${encodeURIComponent(symbol.toUpperCase())}`,
    options,
  );
}

export interface GetTriageFeedParams {
  severity?: CriticalSeverity | 'ALL' | string;
  catalystType?: CatalystType | 'ALL' | string;
  symbol?: string;
  watchlistOnly?: boolean;
  limit?: number;
}

export async function getTriageFeed(
  params: GetTriageFeedParams = {},
  options?: ApiGetOptions,
): Promise<TriageFeedResponse> {
  const qs = new URLSearchParams();
  if (params.severity && params.severity !== 'ALL') {
    qs.set('severity', params.severity);
  }
  if (params.catalystType && params.catalystType !== 'ALL') {
    qs.set('catalystType', params.catalystType);
  }
  if (params.symbol) {
    qs.set('symbol', params.symbol.toUpperCase());
  }
  if (params.watchlistOnly) {
    qs.set('watchlistOnly', 'true');
  }
  if (typeof params.limit === 'number') {
    qs.set('limit', String(params.limit));
  }
  const queryString = qs.toString();
  const res = await apiGet<TriageFeedResponse | NewsTriageRecord[]>(
    `/api/triage/feed${queryString ? `?${queryString}` : ''}`,
    options,
  );
  if (Array.isArray(res)) {
    return {
      items: res,
      provenance: 'live',
      asOf: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  return res;
}

export function submitTriageFeedback(
  id: string,
  action: TriageFeedbackAction,
): Promise<{
  ok: boolean;
  record?: NewsTriageRecord;
  blocklistEntry?: NoiseBlocklistEntry;
}> {
  return apiPost(`/api/triage/${encodeURIComponent(id)}/feedback`, { action });
}

export function sendTestDiscordAlert(): Promise<{
  ok: boolean;
  message?: string;
  channelId?: string;
}> {
  return apiPost('/api/triage/test-discord');
}

// 4. Smart Money (SEC 8-K, Form 4 Insiders, Lazy 13F Funds — Zero Congress!)
export async function getSec8kFeed(
  symbol?: string,
  options?: ApiGetOptions,
): Promise<Sec8kFeedResponse> {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol.toUpperCase())}` : '';
  const res = await apiGet<Sec8kFeedResponse | Sec8kFilingEvent[]>(
    `/api/smart-money/8k${qs}`,
    options,
  );
  if (Array.isArray(res)) {
    return {
      events: res,
      provenance: 'live',
      asOf: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  return res;
}

export async function getInsidersFeed(
  params: {
    symbol?: string;
    clusterOnly?: boolean;
    notableOnly?: boolean;
  } = {},
  options?: ApiGetOptions,
): Promise<InsiderFeedResponse> {
  const qs = new URLSearchParams();
  if (params.symbol) qs.set('symbol', params.symbol.toUpperCase());
  if (params.clusterOnly) qs.set('clusterOnly', 'true');
  if (params.notableOnly) qs.set('notableOnly', 'true');
  const queryString = qs.toString();
  const res = await apiGet<InsiderFeedResponse | InsiderTrade[]>(
    `/api/smart-money/insiders${queryString ? `?${queryString}` : ''}`,
    options,
  );
  if (Array.isArray(res)) {
    return {
      trades: res,
      provenance: 'live',
      asOf: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  return res;
}

export function getFunds(options?: ApiGetOptions): Promise<FundsListResponse> {
  return apiGet<FundsListResponse>('/api/smart-money/funds', options);
}

export async function getFundDetail(
  fundId: string,
  options?: ApiGetOptions,
): Promise<FundProfile> {
  const res = await apiGet<FundProfile | { fund: FundProfile }>(
    `/api/smart-money/funds/${encodeURIComponent(fundId)}`,
    options,
  );
  return res && typeof res === 'object' && 'fund' in res ? res.fund : res;
}

export function getTickerSmartMoney(
  symbol: string,
  options?: ApiGetOptions,
): Promise<SmartMoneyTickerResponse> {
  return apiGet<SmartMoneyTickerResponse>(
    `/api/smart-money/tickers/${encodeURIComponent(symbol.toUpperCase())}`,
    options,
  );
}

// 5. Single-Owner Settings, Watchlist, Portfolio, Topics, Noise Blocklist & Alerts
export async function getSettings(
  options?: ApiGetOptions,
): Promise<AppSettings> {
  const res = await apiGet<AppSettings | { settings: AppSettings }>(
    '/api/settings',
    options,
  );
  return res && typeof res === 'object' && 'settings' in res
    ? res.settings
    : res;
}

export async function updateSettings(
  patch: Partial<AppSettings>,
): Promise<AppSettings> {
  const res = await apiPut<AppSettings | { settings: AppSettings }>(
    '/api/settings',
    patch,
  );
  return res && typeof res === 'object' && 'settings' in res
    ? res.settings
    : res;
}

export async function getWatchlist(
  options?: ApiGetOptions,
): Promise<WatchlistItem[]> {
  const res = await apiGet<WatchlistItem[] | { items: WatchlistItem[] }>(
    '/api/watchlist',
    options,
  );
  return Array.isArray(res) ? res : res?.items ?? [];
}

export async function updateWatchlist(
  items: WatchlistItem[],
): Promise<WatchlistItem[]> {
  const res = await apiPut<WatchlistItem[] | { items: WatchlistItem[] }>(
    '/api/watchlist',
    { items },
  );
  return Array.isArray(res) ? res : res?.items ?? items;
}

export async function addCustomTicker(input: {
  symbol: string;
  notes?: string;
  alertSensitivity?: WatchlistAlertSensitivity;
}): Promise<{
  item: WatchlistItem;
  profile?: CompanyProfile;
  quote?: Quote | null;
  items?: WatchlistItem[];
}> {
  return apiPost('/api/watchlist/add-custom', {
    symbol: input.symbol.trim().toUpperCase(),
    notes: input.notes,
    alertSensitivity: input.alertSensitivity ?? 'normal',
  });
}

export async function removeWatchlistTicker(
  symbol: string,
): Promise<WatchlistItem[]> {
  const upper = symbol.trim().toUpperCase();
  try {
    const res = await apiDelete<WatchlistItem[] | { items: WatchlistItem[] }>(
      `/api/watchlist/${encodeURIComponent(upper)}`,
    );
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.items)) return res.items;
  } catch {
    // fallback to full list update
  }
  const current = await getWatchlist({ skipCache: true });
  const filtered = current.filter((i) => i.symbol.toUpperCase() !== upper);
  return updateWatchlist(filtered);
}

export async function getPortfolio(
  options?: ApiGetOptions,
): Promise<PortfolioSummary> {
  const res = await apiGet<PortfolioSummary | { summary: PortfolioSummary }>(
    '/api/portfolio',
    options,
  );
  return res && typeof res === 'object' && 'summary' in res ? res.summary : res;
}

export async function upsertPortfolioPosition(
  symbol: string,
  input: {
    shares: number;
    avgCost: number;
    costCurrency: CurrencyCode;
    notes?: string | null;
  },
): Promise<{
  position?: PortfolioPosition;
  summary?: PortfolioSummary;
}> {
  return apiPut(
    `/api/portfolio/${encodeURIComponent(symbol.trim().toUpperCase())}`,
    input,
  );
}

export function deletePortfolioPosition(
  symbol: string,
): Promise<{ ok?: boolean; summary?: PortfolioSummary }> {
  return apiDelete(
    `/api/portfolio/${encodeURIComponent(symbol.trim().toUpperCase())}`,
  );
}

export async function getWatchTopics(
  options?: ApiGetOptions,
): Promise<CustomWatchTopic[]> {
  const res = await apiGet<
    | CustomWatchTopic[]
    | { topics?: CustomWatchTopic[]; items?: CustomWatchTopic[] }
  >('/api/topics', options);
  if (Array.isArray(res)) return res;
  return res?.topics ?? res?.items ?? [];
}

export async function createWatchTopic(input: {
  query: string;
  linkedTickers: string[];
  severityBoost?: number;
  enabled?: boolean;
}): Promise<CustomWatchTopic> {
  const res = await apiPost<CustomWatchTopic | { topic: CustomWatchTopic }>(
    '/api/topics',
    input,
  );
  return res && typeof res === 'object' && 'topic' in res ? res.topic : res;
}

export function deleteWatchTopic(id: string): Promise<void> {
  return apiDelete(`/api/topics/${encodeURIComponent(id)}`);
}

export async function getNoiseBlocklist(
  options?: ApiGetOptions,
): Promise<NoiseBlocklistEntry[]> {
  const res = await apiGet<
    | NoiseBlocklistEntry[]
    | { entries?: NoiseBlocklistEntry[]; items?: NoiseBlocklistEntry[] }
  >('/api/noise-blocklist', options);
  if (Array.isArray(res)) return res;
  return res?.entries ?? res?.items ?? [];
}

export async function createNoiseBlocklistEntry(input: {
  kind: NoiseBlocklistKind;
  pattern: string;
  reason?: string | null;
}): Promise<NoiseBlocklistEntry> {
  const res = await apiPost<
    NoiseBlocklistEntry | { entry: NoiseBlocklistEntry }
  >('/api/noise-blocklist', input);
  return res && typeof res === 'object' && 'entry' in res ? res.entry : res;
}

export function deleteNoiseBlocklistEntry(id: string): Promise<void> {
  return apiDelete(`/api/noise-blocklist/${encodeURIComponent(id)}`);
}

export function getAlerts(
  options?: ApiGetOptions,
): Promise<{ rules: AlertRule[]; events: AlertEvent[] }> {
  return apiGet<{ rules: AlertRule[]; events: AlertEvent[] }>(
    '/api/alerts',
    options,
  );
}

export async function createAlertRule(input: {
  symbol: string;
  type: AlertRuleType;
  threshold?: number | null;
  enabled?: boolean;
  notifyDiscord?: boolean;
}): Promise<AlertRule> {
  const res = await apiPost<AlertRule | { rule: AlertRule }>('/api/alerts', {
    symbol: input.symbol.trim().toUpperCase(),
    type: input.type,
    threshold: input.threshold ?? null,
    enabled: input.enabled ?? true,
    notifyDiscord: input.notifyDiscord ?? true,
  });
  return res && typeof res === 'object' && 'rule' in res ? res.rule : res;
}

export function deleteAlertRule(id: string): Promise<void> {
  return apiDelete(`/api/alerts/${encodeURIComponent(id)}`);
}

export function markAlertRead(id: string): Promise<void> {
  return apiPost(`/api/alerts/${encodeURIComponent(id)}/read`);
}

// 6. Search, Chat Streaming & Optional Single-Passphrase Unlock
export function search(
  query: string,
  options?: ApiGetOptions,
): Promise<SearchResponse> {
  return apiGet<SearchResponse>(
    `/api/search?q=${encodeURIComponent(query.trim())}`,
    { skipCache: true, ...options },
  );
}

export async function streamChat(
  request: ChatRequest,
  handlers: {
    onEvent: (event: ChatStreamEvent) => void;
    signal?: AbortSignal;
  },
): Promise<void> {
  const res = await fetch(buildApiUrl('/api/chat/stream'), {
    method: 'POST',
    credentials: 'include',
    headers: getClientHeaders({
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
    }),
    body: JSON.stringify(request),
    signal: handlers.signal,
  });

  if (!res.ok) {
    let errMsg = `AI service unavailable (HTTP ${res.status})`;
    let errCode: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      if (body?.error) errMsg = body.error;
      if (body?.code) errCode = body.code;
    } catch {
      // ignore non-json error response
    }
    maybeNotifyAuthError(
      '/api/chat/stream',
      new ApiError(errMsg, res.status, errCode),
    );
    handlers.onEvent({ type: 'error', error: errMsg });
    return;
  }

  if (!res.body) {
    const text = await res.text();
    for (const block of text.split('\n\n')) {
      const line = block.trim();
      if (line.startsWith('data:')) {
        try {
          handlers.onEvent(
            JSON.parse(line.slice(5).trim()) as ChatStreamEvent,
          );
        } catch {
          // ignore malformed SSE line
        }
      }
    }
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('data:'));
      for (const line of lines) {
        const rawJson = line.slice(5).trim();
        if (!rawJson) continue;
        try {
          handlers.onEvent(JSON.parse(rawJson) as ChatStreamEvent);
        } catch {
          // ignore partial SSE JSON
        }
      }
    }
  }

  if (buffer.trim().startsWith('data:')) {
    try {
      handlers.onEvent(
        JSON.parse(buffer.trim().slice(5).trim()) as ChatStreamEvent,
      );
    } catch {
      // ignore trailing fragment
    }
  }
}

export async function getChatSuggestions(
  context: ScreenContextSnapshot,
  signal?: AbortSignal,
): Promise<string[]> {
  const res = await apiPost<{ suggestions: string[] }>(
    '/api/chat/suggestions',
    { screenContext: context, context },
    { signal },
  );
  return Array.isArray(res?.suggestions) ? res.suggestions : [];
}

export function getUnlockStatus(
  options?: ApiGetOptions,
): Promise<UnlockStatus> {
  return apiGet<UnlockStatus>('/api/unlock/status', {
    skipCache: true,
    ...options,
  });
}

export async function unlockServer(passphrase: string): Promise<UnlockStatus> {
  safeStorageRemove(LEGACY_SERVER_TOKEN_KEY);
  return apiPost<UnlockStatus>('/api/unlock', { passphrase });
}

export function logoutUnlock(): Promise<UnlockStatus | void> {
  safeStorageRemove(LEGACY_SERVER_TOKEN_KEY);
  return apiPost<UnlockStatus | void>('/api/unlock/logout');
}

export function getAuthMe(
  options?: ApiGetOptions,
): Promise<AuthSessionResponse> {
  return apiGet<AuthSessionResponse>('/api/auth/me', {
    skipCache: true,
    ...options,
  });
}

export function loginAccount(
  username: string,
  adminSecret?: string,
): Promise<AuthSessionResponse> {
  const trimmedSecret = adminSecret?.trim();
  return apiPost<AuthSessionResponse>(
    '/api/auth/login',
    trimmedSecret ? { username, adminSecret: trimmedSecret } : { username },
  );
}

export function loginWithUsername(
  username: string,
  adminSecret?: string,
): Promise<AuthSessionResponse> {
  return loginAccount(username, adminSecret);
}

export function registerWithUsername(
  username: string,
): Promise<AuthSessionResponse> {
  return apiPost<AuthSessionResponse>('/api/auth/register', { username });
}

export function logoutSession(): Promise<AuthSessionResponse | void> {
  return apiPost<AuthSessionResponse | void>('/api/auth/logout');
}

export function deleteMyAccount(): Promise<{
  ok: boolean;
  deletedUserId: string;
}> {
  return apiDelete<{ ok: boolean; deletedUserId: string }>('/api/auth/me');
}

// 7. Admin Management & Bounded Activity Logs
export interface GetAdminActivityLogsParams {
  eventType?: ActivityEventType | string;
  username?: string;
  limit?: number;
  offset?: number;
}

export function getAdminUsers(
  options?: ApiGetOptions,
): Promise<AdminUsersResponse> {
  return apiGet<AdminUsersResponse>('/api/admin/users', {
    skipCache: true,
    ...options,
  });
}

export function approveAdminUser(
  id: string,
): Promise<{ ok: boolean; user: UserAccount }> {
  return apiPost<{ ok: boolean; user: UserAccount }>(
    `/api/admin/users/${encodeURIComponent(id)}/approve`,
  );
}

export function suspendAdminUser(
  id: string,
): Promise<{ ok: boolean; user: UserAccount; revokedSessions: number }> {
  return apiPost<{ ok: boolean; user: UserAccount; revokedSessions: number }>(
    `/api/admin/users/${encodeURIComponent(id)}/suspend`,
  );
}

export function forceLogoutAdminUser(
  id: string,
): Promise<{ ok: boolean; revokedSessions: number }> {
  return apiPost<{ ok: boolean; revokedSessions: number }>(
    `/api/admin/users/${encodeURIComponent(id)}/force-logout`,
  );
}

export function deleteAdminUser(
  id: string,
): Promise<{ ok: boolean; deletedUserId: string }> {
  return apiDelete<{ ok: boolean; deletedUserId: string }>(
    `/api/admin/users/${encodeURIComponent(id)}`,
  );
}

export function getAdminActivityLogs(
  params: GetAdminActivityLogsParams = {},
  options?: ApiGetOptions,
): Promise<AdminActivityLogsResponse> {
  const qs = new URLSearchParams();
  if (params.eventType && params.eventType !== 'ALL') {
    qs.set('eventType', params.eventType);
  }
  if (params.username && params.username.trim().length > 0) {
    qs.set('username', params.username.trim());
  }
  if (typeof params.limit === 'number') {
    qs.set('limit', String(params.limit));
  }
  if (typeof params.offset === 'number') {
    qs.set('offset', String(params.offset));
  }
  const queryString = qs.toString();
  return apiGet<AdminActivityLogsResponse>(
    `/api/admin/logs${queryString ? `?${queryString}` : ''}`,
    { skipCache: true, ...options },
  );
}

export const api = {
  getHealth,
  getServerHealth,
  getServerQuota,
  triggerServerBackup,
  getMarketOverview,
  getTickers,
  getTickerDetail,
  getTickerHistory,
  getCompare,
  getMacroPulse,
  getCalendar,
  getNews,
  getTickerSentiment,
  getTriageFeed,
  submitTriageFeedback,
  sendTestDiscordAlert,
  getSec8kFeed,
  getInsidersFeed,
  getFunds,
  getFundDetail,
  getTickerSmartMoney,
  getSettings,
  updateSettings,
  getWatchlist,
  updateWatchlist,
  addCustomTicker,
  removeWatchlistTicker,
  getPortfolio,
  upsertPortfolioPosition,
  deletePortfolioPosition,
  getWatchTopics,
  createWatchTopic,
  deleteWatchTopic,
  getNoiseBlocklist,
  createNoiseBlocklistEntry,
  deleteNoiseBlocklistEntry,
  getAlerts,
  createAlertRule,
  deleteAlertRule,
  markAlertRead,
  search,
  streamChat,
  getChatSuggestions,
  getUnlockStatus,
  unlockServer,
  logoutUnlock,
  getAuthMe,
  loginAccount,
  loginWithUsername,
  registerWithUsername,
  logoutSession,
  deleteMyAccount,
  getAdminUsers,
  approveAdminUser,
  suspendAdminUser,
  forceLogoutAdminUser,
  deleteAdminUser,
  getAdminActivityLogs,
  purgeClientCaches,
};
