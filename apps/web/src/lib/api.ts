import { Capacitor } from '@capacitor/core';

const CLIENT_ID_KEY = 'meridian:clientId';
const AUTH_TOKEN_KEY = 'meridian:authToken';
const API_BASE_OVERRIDE_KEY = 'meridian:apiBaseUrl';
const CACHE_PREFIX = 'meridian:cache:';
const CACHE_MAX_ENTRIES = 120;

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

  try {
    if (Capacitor.isNativePlatform()) {
      return 'http://10.0.2.2:4000';
    }
  } catch {
    // ignore outside Capacitor runtime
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

  return 'ws://localhost:4000/ws';
}

function generateUuidFallback(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  const bytes = Array.from({ length: 16 }, () =>
    Math.floor(Math.random() * 256),
  );
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

let inMemoryClientId: string | null = null;

export function getClientId(): string {
  const existing = safeStorageGet(CLIENT_ID_KEY);
  if (existing && existing.trim().length > 0) {
    return existing.trim();
  }
  if (!inMemoryClientId) {
    inMemoryClientId = generateUuidFallback();
    safeStorageSet(CLIENT_ID_KEY, inMemoryClientId);
  }
  return inMemoryClientId;
}

export function getAuthToken(): string | null {
  const token = safeStorageGet(AUTH_TOKEN_KEY);
  return token && token.trim().length > 0 ? token.trim() : null;
}

export function setAuthToken(token: string | null): void {
  if (!token || token.trim().length === 0) {
    safeStorageRemove(AUTH_TOKEN_KEY);
    return;
  }
  safeStorageSet(AUTH_TOKEN_KEY, token.trim());
}

export function getClientHeaders(
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Client-Id': getClientId(),
  };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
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
      headers: getClientHeaders({ Accept: 'application/json' }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const apiErr = await parseErrorResponse(res);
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
    headers: getClientHeaders({
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: options.signal,
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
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
