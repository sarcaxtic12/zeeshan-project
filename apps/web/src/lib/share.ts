export interface SharePayload {
  title?: string;
  text?: string;
  url?: string;
}

export type ShareResult =
  | { method: 'native' }
  | { method: 'clipboard' }
  | { method: 'cancelled' }
  | { method: 'unsupported' };

/**
 * Synchronous user-gesture Web Share helper (AC-15).
 * Invokes `navigator.share()` before any awaited async work so mobile browsers
 * preserve user activation, silently ignores `AbortError`, and falls back to clipboard.
 */
export function shareContent(payload: SharePayload): Promise<ShareResult> {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      return navigator
        .share({
          ...(payload.title ? { title: payload.title } : {}),
          ...(payload.text ? { text: payload.text } : {}),
          ...(payload.url ? { url: payload.url } : {}),
        })
        .then((): ShareResult => ({ method: 'native' }))
        .catch((err: unknown): Promise<ShareResult> | ShareResult => {
          if (
            err &&
            typeof err === 'object' &&
            'name' in err &&
            (err as { name?: string }).name === 'AbortError'
          ) {
            return { method: 'cancelled' };
          }
          return fallbackCopyToClipboard(payload);
        });
    } catch {
      return fallbackCopyToClipboard(payload);
    }
  }

  return fallbackCopyToClipboard(payload);
}

async function fallbackCopyToClipboard(
  payload: SharePayload,
): Promise<ShareResult> {
  const copyText =
    payload.url || [payload.title, payload.text].filter(Boolean).join(' — ');
  if (
    !copyText ||
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.writeText !== 'function'
  ) {
    return { method: 'unsupported' };
  }
  try {
    await navigator.clipboard.writeText(copyText);
    return { method: 'clipboard' };
  } catch {
    return { method: 'unsupported' };
  }
}
