import {
  normalizeTickerSymbol,
  type AccountExportV1,
  type AccountImportSummary,
  type ActivityEventType,
  type AdminActivityLogsResponse,
  type AdminHostHealthResponse,
  type AdminUsersResponse,
  type AlertEvent,
  type AlertRule,
  type AlertRuleType,
  type AppSettings,
  type AuthSessionResponse,
  type CompanyProfile,
  type CustomWatchTopic,
  type FanSpeedLevel,
  type FeedCircuitStatus,
  type GeminiQuotaStatus,
  type HostServiceControlAction,
  type NoiseBlocklistEntry,
  type Quote,
  type SessionInfo,
  type UnlockStatus,
  type UserAccount,
  type VerificationTier,
  type VerifiedStoryCluster,
  type VerifyCheckRequest,
  type VerifyCheckResponse,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
import { notifyServiceWorkerLogout } from './sessionBroadcast';

const LEGACY_SERVER_TOKEN_KEY = 'meridian:serverUnlockToken';
const API_BASE_OVERRIDE_KEY = 'meridian:apiBaseUrl';
const CACHE_PREFIX = 'meridian:cache:';
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const SW_API_CACHE_NAME = 'meridian-public-api-v2';
const LEGACY_SW_API_CACHE_NAME = 'meridian-v2-api-cache';

/**
 * Private/user-scoped API path prefixes that MUST NEVER be cached locally,
 * matching src/sw.ts Workbox NetworkOnly rules.
 */
export const NO_LOCAL_CACHE_PREFIXES: readonly string[] = [
  '/api/portfolio',
  '/api/settings',
  '/api/watchlist',
  '/api/alerts',
  '/api/topics',
  '/api/noise-blocklist',
  '/api/auth',
  '/api/account',
  '/api/sessions',
  '/api/admin',
  '/api/unlock',
  '/api/verify',
];

export function isNoLocalCachePath(path: string): boolean {
  const withoutQuery = (path.split('?')[0] ?? path).trim();
  const clean = withoutQuery.startsWith('/')
    ? withoutQuery
    : `/${withoutQuery}`;
  return NO_LOCAL_CACHE_PREFIXES.some(
    (prefix) => clean === prefix || clean.startsWith(`${prefix}/`),
  );
}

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

export function validateApiBaseUrl(raw: string | null | undefined): {
  valid: boolean;
  normalized: string;
} {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, normalized: '' };
    }
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      (parsed.pathname && parsed.pathname !== '/')
    ) {
      return { valid: false, normalized: '' };
    }
    return { valid: true, normalized: parsed.origin };
  } catch {
    return { valid: false, normalized: '' };
  }
}

export function getApiBaseUrlOverride(): string | null {
  const val = safeStorageGet(API_BASE_OVERRIDE_KEY);
  if (!val || val.trim().length === 0) return null;
  const checked = validateApiBaseUrl(val);
  return checked.valid && checked.normalized ? checked.normalized : null;
}

export function setApiBaseUrlOverride(url: string | null): boolean {
  const checked = validateApiBaseUrl(url);
  if (!checked.valid) {
    return false;
  }
  if (!checked.normalized) {
    safeStorageRemove(API_BASE_OVERRIDE_KEY);
  } else {
    safeStorageSet(API_BASE_OVERRIDE_KEY, checked.normalized);
  }
  return true;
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

function getClientHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}

export function getCachedResponse<T>(_path: string): CachedApiPayload<T> | null {
  // Legacy meridian:cache:* localStorage caching retired in Phase 4 (AC-15/AC-21);
  // TanStack Query offlineFirst + Workbox StaleWhileRevalidate manage read caching.
  return null;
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
    // ignore storage errors
  }
  return removed;
}

export async function purgeClientCaches(): Promise<number> {
  const removed = clearApiCache();
  safeStorageRemove(LEGACY_SERVER_TOKEN_KEY);
  notifyServiceWorkerLogout();
  try {
    if (typeof caches !== 'undefined' && typeof caches.delete === 'function') {
      await Promise.allSettled([
        caches.delete(SW_API_CACHE_NAME),
        caches.delete(LEGACY_SW_API_CACHE_NAME),
      ]);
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
    const rawText = await res.text();
    const trimmed = rawText.trim();
    if (trimmed) {
      try {
        const body = JSON.parse(rawText) as {
          error?: string;
          message?: string;
          code?: string;
        };
        if (body && typeof body === 'object') {
          message = body.error || body.message || message;
          code = body.code;
          details = body;
        }
      } catch {
        if (!trimmed.startsWith('<')) {
          message = trimmed;
        }
      }
    }
  } catch {
    // ignore
  }
  return new ApiError(message, res.status, code, details);
}

export interface ApiGetOptions {
  signal?: AbortSignal;
  skipCache?: boolean;
  timeoutMs?: number;
}

export interface ApiMutateOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function apiGet<T>(
  path: string,
  options: ApiGetOptions = {},
): Promise<T> {
  const {
    signal,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  } = options;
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
      if (res.status >= 500) {
        apiStatusState = {
          ...apiStatusState,
          isDegraded: true,
          lastFallbackAt: Date.now(),
        };
        notifyStatusListeners();
      }
      throw apiErr;
    }

    const data = (await res.json()) as T;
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
    apiStatusState = {
      ...apiStatusState,
      isDegraded: true,
      lastFallbackAt: Date.now(),
    };
    notifyStatusListeners();
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function apiMutate<T>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: ApiMutateOptions = {},
): Promise<T> {
  const { signal, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = options;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch(buildApiUrl(path), {
      method,
      credentials: 'include',
      headers: getClientHeaders({
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      }),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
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
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function apiPost<T>(
  path: string,
  body?: unknown,
  options?: ApiMutateOptions,
): Promise<T> {
  return apiMutate<T>('POST', path, body, options);
}

export function apiPut<T>(
  path: string,
  body?: unknown,
  options?: ApiMutateOptions,
): Promise<T> {
  return apiMutate<T>('PUT', path, body, options);
}

export function apiPatch<T>(
  path: string,
  body?: unknown,
  options?: ApiMutateOptions,
): Promise<T> {
  return apiMutate<T>('PATCH', path, body, options);
}

export function apiDelete<T = void>(
  path: string,
  options?: ApiMutateOptions,
  body?: unknown,
): Promise<T> {
  return apiMutate<T>('DELETE', path, body, options);
}

/* ============================================================================
   MERIDIAN V2 — ACTIVE TYPED REST HELPERS
   ============================================================================ */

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

export async function getServerQuota(
  options?: ApiGetOptions,
): Promise<GeminiQuotaStatus> {
  const res = await apiGet<GeminiQuotaStatus | { quota: GeminiQuotaStatus }>(
    '/api/server/quota',
    { skipCache: true, ...options },
  );
  return res && typeof res === 'object' && 'quota' in res ? res.quota : res;
}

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
    symbol: normalizeTickerSymbol(input.symbol),
    notes: input.notes,
    alertSensitivity: input.alertSensitivity ?? 'normal',
  });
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
}): Promise<AlertRule> {
  const res = await apiPost<AlertRule | { rule: AlertRule }>('/api/alerts', {
    symbol: normalizeTickerSymbol(input.symbol),
    type: input.type,
    threshold: input.threshold ?? null,
    enabled: input.enabled ?? true,
  });
  return res && typeof res === 'object' && 'rule' in res ? res.rule : res;
}

export function deleteAlertRule(id: string): Promise<void> {
  return apiDelete(`/api/alerts/${encodeURIComponent(id)}`);
}

export function markAlertRead(id: string): Promise<void> {
  return apiPost(`/api/alerts/${encodeURIComponent(id)}/read`);
}

export function search(
  query: string,
  options?: ApiGetOptions,
): Promise<SearchResponse> {
  return apiGet<SearchResponse>(
    `/api/search?q=${encodeURIComponent(query.trim())}`,
    { skipCache: true, ...options },
  );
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

export function registerWithUsername(
  username: string,
): Promise<AuthSessionResponse> {
  return apiPost<AuthSessionResponse>('/api/auth/register', { username });
}

export function logoutSession(): Promise<AuthSessionResponse | void> {
  return apiPost<AuthSessionResponse | void>('/api/auth/logout');
}

export function reauthSession(
  username: string,
  adminSecret?: string,
): Promise<{ ok: boolean; reauthenticatedAt: string }> {
  const trimmedSecret = adminSecret?.trim();
  return apiPost<{ ok: boolean; reauthenticatedAt: string }>(
    '/api/auth/reauth',
    trimmedSecret ? { username, adminSecret: trimmedSecret } : { username },
  );
}

export function deleteMyAccount(confirmUsername: string): Promise<{
  ok: boolean;
  deletedUserId: string;
}> {
  return apiDelete<{ ok: boolean; deletedUserId: string }>(
    '/api/account',
    undefined,
    { confirmUsername },
  );
}

export function changeUsername(username: string): Promise<{ user: UserAccount }> {
  return apiPatch<{ user: UserAccount }>('/api/account/username', { username });
}

export function getSessions(
  options?: ApiGetOptions,
): Promise<{ sessions: SessionInfo[] }> {
  return apiGet<{ sessions: SessionInfo[] }>('/api/sessions', {
    skipCache: true,
    ...options,
  });
}

export function revokeSession(
  publicId: string,
): Promise<{ ok: boolean; revokedPublicId: string }> {
  return apiDelete<{ ok: boolean; revokedPublicId: string }>(
    `/api/sessions/${encodeURIComponent(publicId)}`,
  );
}

export function revokeOtherSessions(): Promise<{
  ok: boolean;
  revokedCount: number;
}> {
  return apiPost<{ ok: boolean; revokedCount: number }>(
    '/api/sessions/revoke-others',
  );
}

export function exportAccountJson(
  options?: ApiGetOptions,
): Promise<AccountExportV1> {
  return apiGet<AccountExportV1>('/api/account/export.json', {
    skipCache: true,
    ...options,
  });
}

export async function exportAccountCsv(): Promise<string> {
  const res = await fetch(buildApiUrl('/api/account/export.csv'), {
    method: 'GET',
    credentials: 'include',
    headers: getClientHeaders({ Accept: 'text/csv' }),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return res.text();
}

export function importAccountData(
  payload: AccountExportV1,
  dryRun: boolean,
): Promise<{ summary: AccountImportSummary }> {
  return apiPost<{ summary: AccountImportSummary }>('/api/account/import', {
    dryRun,
    payload,
  });
}

export function verifyCheck(
  req: VerifyCheckRequest,
  options?: ApiMutateOptions,
): Promise<VerifyCheckResponse> {
  return apiPost<VerifyCheckResponse>('/api/verify/check', req, options);
}

export interface VerifiedFeedResponse {
  items: VerifiedStoryCluster[];
  total: number;
  circuits: FeedCircuitStatus[];
  asOf: string;
}

export function getVerifiedFeed(
  params: {
    tier?: VerificationTier;
    symbol?: string;
    limit?: number;
  } = {},
  options?: ApiGetOptions,
): Promise<VerifiedFeedResponse> {
  const qs = new URLSearchParams();
  if (params.tier) qs.set('tier', params.tier);
  if (params.symbol) qs.set('symbol', normalizeTickerSymbol(params.symbol));
  if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiGet<VerifiedFeedResponse>(
    `/api/feed/verified${query ? `?${query}` : ''}`,
    options,
  );
}

export function getVerifiedCluster(
  clusterId: string,
  options?: ApiGetOptions,
): Promise<{ cluster: VerifiedStoryCluster }> {
  return apiGet<{ cluster: VerifiedStoryCluster }>(
    `/api/feed/verified/${encodeURIComponent(clusterId)}`,
    options,
  );
}

export function getFeedCircuits(
  options?: ApiGetOptions,
): Promise<{ circuits: FeedCircuitStatus[]; checkedAt: string }> {
  return apiGet<{ circuits: FeedCircuitStatus[]; checkedAt: string }>(
    '/api/feed/circuits',
    options,
  );
}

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

export async function getAdminHostHealth(
  options?: ApiGetOptions,
): Promise<AdminHostHealthResponse> {
  return apiGet<AdminHostHealthResponse>('/api/admin/server/health', {
    skipCache: true,
    ...options,
  });
}

export async function setAdminFanSpeed(
  level: FanSpeedLevel,
): Promise<{
  ok: boolean;
  message: string;
  appliedLevel?: string;
  currentFanMode?: FanSpeedLevel;
}> {
  return apiPost('/api/admin/server/fan', { level });
}

export async function controlAdminService(
  unit: string,
  action: HostServiceControlAction,
): Promise<{ ok: boolean; message: string }> {
  return apiPost('/api/admin/server/service', { unit, action });
}

export async function triggerAdminBackup(): Promise<{
  ok: boolean;
  filename: string;
  sizeBytes: number;
  createdAt: string;
}> {
  return apiPost('/api/admin/server/backup');
}

export async function restartMeridianService(): Promise<{
  ok: boolean;
  message: string;
}> {
  return apiPost('/api/admin/server/restart-meridian', { confirm: 'RESTART' });
}

export async function rebootHostServer(): Promise<{
  ok: boolean;
  message: string;
}> {
  return apiPost('/api/admin/server/reboot', { confirm: 'REBOOT' });
}

export async function shutdownHostServer(): Promise<{
  ok: boolean;
  message: string;
}> {
  return apiPost('/api/admin/server/shutdown', { confirm: 'SHUTDOWN' });
}
