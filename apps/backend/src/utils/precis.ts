/**
 * RFC 8265 PRECIS `UsernameCaseMapped` canonicalization and reserved-word blocklist.
 *
 * Enforces deterministic, confusable-resistant username normalization (Unicode NFKC +
 * lowercase) without external dependencies or dynamic RegExp construction.
 */

export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'admin',
  'administrator',
  'root',
  'system',
  'support',
  'meridian',
  'local-owner',
  'default',
  'owner',
  'api',
  'auth',
  'login',
  'logout',
  'register',
  'settings',
  'account',
  'accounts',
  'sessions',
  'verify',
  'feed',
  'stocks',
  'help',
  'security',
  'null',
  'undefined',
  'anonymous',
  'guest',
  'me',
  'self',
  'moderator',
  'staff',
  'billing',
  'status',
  'health',
]);

// ASCII C0 controls (U+0000..U+001F) and DEL (U+007F).
const ASCII_CONTROL_RE = /[\u0000-\u001F\u007F]/;

// Zero-width, bidirectional override/isolate, invisible format, and BOM characters.
const FORMAT_BIDI_CONTROL_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;

// Any whitespace remaining after outer trim (spaces, NBSP, Unicode separators, etc.).
const INTERNAL_WHITESPACE_RE = /\s/;

// Allowed canonical username characters and length bounds (2..32).
const CANONICAL_USERNAME_RE = /^[a-z0-9._-]{2,32}$/;

export type UsernameValidationErrorCode =
  | 'INVALID_USERNAME'
  | 'RESERVED_USERNAME';

export type UsernameValidationResult =
  | {
      ok: true;
      display: string;
      canonical: string;
    }
  | {
      ok: false;
      code: UsernameValidationErrorCode;
      message: string;
    };

function normalizeAndParseUsername(
  raw: string,
): { display: string; canonical: string } | null {
  if (typeof raw !== 'string') {
    return null;
  }

  // Reject control, zero-width, and bidi characters even at string boundaries.
  if (ASCII_CONTROL_RE.test(raw) || FORMAT_BIDI_CONTROL_RE.test(raw)) {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0 || INTERNAL_WHITESPACE_RE.test(trimmed)) {
    return null;
  }

  const display = trimmed.normalize('NFKC');
  if (
    ASCII_CONTROL_RE.test(display) ||
    FORMAT_BIDI_CONTROL_RE.test(display) ||
    INTERNAL_WHITESPACE_RE.test(display)
  ) {
    return null;
  }

  const canonical = display.toLowerCase();
  if (!CANONICAL_USERNAME_RE.test(canonical)) {
    return null;
  }

  if (
    canonical.startsWith('.') ||
    canonical.endsWith('.') ||
    canonical.includes('..')
  ) {
    return null;
  }

  return { display, canonical };
}

/**
 * Canonicalizes a raw username string per RFC 8265 `UsernameCaseMapped` rules
 * (trim -> Unicode NFKC -> lowercase) and validates character/structure constraints.
 * Returns `null` if the username is syntactically invalid.
 */
export function canonicalizeUsername(raw: string): string | null {
  const parsed = normalizeAndParseUsername(raw);
  return parsed ? parsed.canonical : null;
}

/**
 * Checks whether a canonicalized username is in the reserved system blocklist.
 */
export function isReservedUsername(canonical: string): boolean {
  if (typeof canonical !== 'string' || canonical.length === 0) {
    return false;
  }
  return RESERVED_USERNAMES.has(canonical.trim().toLowerCase());
}

/**
 * Validates, normalizes, and checks a username against the reserved-word blocklist.
 * Preserves NFKC-normalized user casing in `display` while returning the lowercase
 * collision-check key in `canonical`.
 */
export function validateAndCanonicalizeUsername(
  raw: string,
): UsernameValidationResult {
  const parsed = normalizeAndParseUsername(raw);
  if (!parsed) {
    return {
      ok: false,
      code: 'INVALID_USERNAME',
      message:
        'Username must be 2-32 characters using letters, numbers, ".", "_", or "-" with no leading/trailing or consecutive dots.',
    };
  }

  if (isReservedUsername(parsed.canonical)) {
    return {
      ok: false,
      code: 'RESERVED_USERNAME',
      message: 'This username is reserved and cannot be used.',
    };
  }

  return {
    ok: true,
    display: parsed.display,
    canonical: parsed.canonical,
  };
}
