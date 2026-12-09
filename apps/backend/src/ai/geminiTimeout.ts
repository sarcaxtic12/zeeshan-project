export const GEMINI_CALL_TIMEOUT_MS = 15_000;

/**
 * Wraps an async Gemini SDK call with both an `AbortSignal` deadline and a
 * `Promise.race` timeout fallback so stalled upstream sockets can never hang
 * news/triage pipelines or hold scheduler locks indefinitely.
 */
export async function withGeminiTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = GEMINI_CALL_TIMEOUT_MS,
): Promise<T> {
  const effectiveTimeoutMs = Math.max(10, Math.round(timeoutMs));
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutError = new Error(
        `Gemini API request timed out after ${effectiveTimeoutMs}ms`,
      );
      timeoutError.name = 'TimeoutError';
      controller.abort(timeoutError);
      reject(timeoutError);
    }, effectiveTimeoutMs);
    timer.unref?.();
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
