export const SEC_MAX_REQUESTS_PER_SECOND = 8;
export const DEFAULT_SEC_USER_AGENT =
  'MeridianResearchPlatform/1.0 (contact@meridian-research.example)';

export interface RateLimiterOptions {
  /** Maximum sustained requests per second. Clamped to <= 8 for SEC EDGAR compliance. */
  maxRequestsPerSecond?: number;
  /** Maximum burst tokens allowed at once. Defaults to 1 for strict steady pacing. */
  burstCapacity?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function sanitizeSecUrl(rawUrl: string): string {
  return rawUrl.split('?')[0] ?? rawUrl;
}

export class HttpStatusError extends Error {
  public readonly status: number;
  public readonly url: string;
  public readonly retryAfterMs?: number;

  constructor(
    status: number,
    url: string,
    retryAfterMs?: number,
    message?: string,
  ) {
    const safeUrl = sanitizeSecUrl(url);
    super(message ?? `HTTP ${status} from ${safeUrl}`);
    this.name = 'HttpStatusError';
    this.status = status;
    this.url = safeUrl;
    this.retryAfterMs = retryAfterMs;
  }
}

export function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs = Date.now(),
): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }

  return undefined;
}

/**
 * Token-bucket + minimum-interval rate limiter enforcing SEC EDGAR <= 8 req/s.
 * Concurrent callers are serialized through a promise chain to avoid bursts
 * exceeding the SEC rolling-window threshold.
 */
export class TokenBucketRateLimiter {
  public readonly maxRequestsPerSecond: number;
  public readonly minIntervalMs: number;
  public readonly burstCapacity: number;

  private tokens: number;
  private lastRefillMs: number;
  private lastGrantedMs: number;
  private queue: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: RateLimiterOptions = {}) {
    const requestedRate =
      options.maxRequestsPerSecond ?? SEC_MAX_REQUESTS_PER_SECOND;
    this.maxRequestsPerSecond = Math.max(
      1,
      Math.min(SEC_MAX_REQUESTS_PER_SECOND, requestedRate),
    );
    this.minIntervalMs = Math.ceil(1000 / this.maxRequestsPerSecond);
    this.burstCapacity = Math.max(
      1,
      Math.min(this.maxRequestsPerSecond, options.burstCapacity ?? 1),
    );
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.tokens = this.burstCapacity;
    this.lastRefillMs = this.now();
    this.lastGrantedMs = -Infinity;
  }

  private refill(currentMs: number): void {
    if (currentMs <= this.lastRefillMs) {
      return;
    }
    const elapsedMs = currentMs - this.lastRefillMs;
    const addedTokens = (elapsedMs * this.maxRequestsPerSecond) / 1000;
    this.tokens = Math.min(this.burstCapacity, this.tokens + addedTokens);
    this.lastRefillMs = currentMs;
  }

  public acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(
        signal.reason ?? new Error('Rate limiter wait aborted'),
      );
    }

    const next = this.queue.then(async () => {
      if (signal?.aborted) {
        throw signal.reason ?? new Error('Rate limiter wait aborted');
      }

      while (true) {
        const currentMs = this.now();
        this.refill(currentMs);

        const sinceLastGrant = currentMs - this.lastGrantedMs;
        const intervalWaitMs =
          this.burstCapacity === 1 && Number.isFinite(this.lastGrantedMs)
            ? Math.max(0, this.minIntervalMs - sinceLastGrant)
            : 0;
        const tokenWaitMs =
          this.tokens >= 1
            ? 0
            : Math.ceil(((1 - this.tokens) * 1000) / this.maxRequestsPerSecond);

        const waitMs = Math.max(intervalWaitMs, tokenWaitMs);
        if (waitMs <= 0) {
          this.tokens = Math.max(0, this.tokens - 1);
          this.lastGrantedMs = currentMs;
          return;
        }

        await this.sleep(waitMs);
        if (signal?.aborted) {
          throw signal.reason ?? new Error('Rate limiter wait aborted');
        }
      }
    });

    // Prevent unhandled rejection from stalling subsequent queued callers.
    this.queue = next.catch(() => undefined);
    return next;
  }
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterFactor?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  signal?: AbortSignal;
  shouldRetry?: (error: unknown, attempt: number) => boolean;
}

export function isRetryableSecError(error: unknown): boolean {
  if (error instanceof HttpStatusError) {
    return (
      error.status === 429 ||
      error.status === 408 ||
      error.status >= 500
    );
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return false;
    }
    return true;
  }
  return false;
}

export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const baseDelayMs = Math.max(10, options.baseDelayMs ?? 300);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 8000);
  const jitterFactor = Math.min(1, Math.max(0, options.jitterFactor ?? 0.2));
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const shouldRetry = options.shouldRetry ?? isRetryableSecError;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new Error('Operation aborted');
    }

    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !shouldRetry(error, attempt)) {
        throw error;
      }

      const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jitterMultiplier = 1 + random() * jitterFactor;
      let delayMs = Math.round(exponentialDelay * jitterMultiplier);

      if (
        error instanceof HttpStatusError &&
        typeof error.retryAfterMs === 'number' &&
        error.retryAfterMs > delayMs
      ) {
        delayMs = Math.min(maxDelayMs * 2, error.retryAfterMs);
      }

      await sleep(delayMs);
    }
  }

  throw lastError;
}

export interface SecFetchDeps {
  rateLimiter: TokenBucketRateLimiter;
  userAgent: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retry?: RetryOptions;
}

export async function fetchSecText(
  url: string,
  accept: string,
  deps: SecFetchDeps,
): Promise<string> {
  const fetchFn = deps.fetchImpl ?? fetch;
  const userAgent = deps.userAgent.trim() || DEFAULT_SEC_USER_AGENT;
  const timeoutMs = deps.timeoutMs ?? 12_000;

  return withRetry(
    async () => {
      await deps.rateLimiter.acquire(deps.retry?.signal);

      const controller = new AbortController();
      let timedOut = false;
      const timeoutHandle = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      const parentSignal = deps.retry?.signal;
      const onParentAbort = () => controller.abort(parentSignal?.reason);

      if (parentSignal) {
        if (parentSignal.aborted) {
          clearTimeout(timeoutHandle);
          throw parentSignal.reason ?? new Error('Request aborted');
        }
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }

      try {
        const response = await fetchFn(url, {
          method: 'GET',
          headers: {
            'User-Agent': userAgent,
            Accept: accept,
            'Accept-Encoding': 'gzip, deflate',
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          const safeUrl = sanitizeSecUrl(url);
          const retryAfterMs = parseRetryAfterMs(
            response.headers.get('retry-after'),
          );
          throw new HttpStatusError(
            response.status,
            safeUrl,
            retryAfterMs,
            `SEC EDGAR responded ${response.status} for ${safeUrl}`,
          );
        }

        return await response.text();
      } catch (err) {
        if (timedOut && !parentSignal?.aborted) {
          throw new Error(
            `SEC EDGAR request timed out after ${timeoutMs}ms: ${sanitizeSecUrl(url)}`,
          );
        }
        throw err;
      } finally {
        clearTimeout(timeoutHandle);
        if (parentSignal) {
          parentSignal.removeEventListener('abort', onParentAbort);
        }
      }
    },
    deps.retry,
  );
}

export async function fetchSecJson<T>(
  url: string,
  deps: SecFetchDeps,
): Promise<T> {
  const text = await fetchSecText(url, 'application/json', deps);
  return JSON.parse(text) as T;
}
