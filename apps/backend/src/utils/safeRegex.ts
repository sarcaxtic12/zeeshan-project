export const MAX_SAFE_REGEX_LENGTH = 120;
const MAX_REGEX_CACHE_ENTRIES = 256;

export type SafeRegexValidationResult =
  | { ok: true; cleanedPattern: string }
  | { ok: false; error: string };

export interface SafeRegexValidationOptions {
  maxLength?: number;
}

interface GroupFrame {
  hasQuantifier: boolean;
  hasAlternation: boolean;
  branches: string[];
  currentBranch: string;
}

function stripOptionalRegexDelimiters(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('/')) {
    const lastSlash = trimmed.lastIndexOf('/');
    if (lastSlash > 0 && /^[a-z]*$/i.test(trimmed.slice(lastSlash + 1))) {
      return trimmed.slice(1, lastSlash);
    }
  }
  return trimmed;
}

function parseBracedQuantifier(
  pattern: string,
  startIdx: number,
): { endIdx: number; isRepeating: boolean } | null {
  if (pattern[startIdx] !== '{') return null;
  let i = startIdx + 1;
  let minDigits = '';
  while (i < pattern.length && pattern[i] >= '0' && pattern[i] <= '9') {
    minDigits += pattern[i];
    i += 1;
  }
  if (!minDigits) return null;
  let hasComma = false;
  let maxDigits = '';
  if (i < pattern.length && pattern[i] === ',') {
    hasComma = true;
    i += 1;
    while (i < pattern.length && pattern[i] >= '0' && pattern[i] <= '9') {
      maxDigits += pattern[i];
      i += 1;
    }
  }
  if (i >= pattern.length || pattern[i] !== '}') return null;
  const minVal = Number(minDigits);
  const maxVal = hasComma
    ? maxDigits
      ? Number(maxDigits)
      : Number.POSITIVE_INFINITY
    : minVal;
  return {
    endIdx: i,
    isRepeating: maxVal > 1,
  };
}

function normalizeLiteralBranch(branch: string): string | null {
  // Reject empty branch or wildcard/character-class/escapes other than literal \s or escaped punctuation
  if (!branch) return null;
  let literal = '';
  for (let i = 0; i < branch.length; i += 1) {
    const ch = branch[i];
    if (ch === '\\') {
      const next = branch[i + 1];
      if (!next) return null;
      if (next === 's') {
        literal += ' ';
        i += 1;
        continue;
      }
      if ('dDwWsSbB'.includes(next)) {
        return null;
      }
      literal += next.toLowerCase();
      i += 1;
      continue;
    }
    if (ch === '.' || ch === '[' || ch === ']' || ch === '(' || ch === ')') {
      return null;
    }
    if (ch === '+' || ch === '*' || ch === '?' || ch === '{') {
      // Allow single trailing \s+ (whitespace separator) if preceded by space
      if (ch === '+' && literal.endsWith(' ')) {
        continue;
      }
      return null;
    }
    literal += ch.toLowerCase();
  }
  return literal;
}

function hasAmbiguousAlternation(branches: readonly string[]): boolean {
  const normalized: string[] = [];
  for (const raw of branches) {
    const norm = normalizeLiteralBranch(raw);
    if (norm === null || norm.length === 0) {
      return true;
    }
    normalized.push(norm);
  }
  for (let i = 0; i < normalized.length; i += 1) {
    for (let j = i + 1; j < normalized.length; j += 1) {
      const a = normalized[i]!;
      const b = normalized[j]!;
      if (a === b || a.startsWith(b) || b.startsWith(a)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Validates that a user-supplied regex pattern is syntactically valid and
 * resists catastrophic backtracking (ReDoS).
 */
export function validateSafeRegexPattern(
  pattern: string,
  options: SafeRegexValidationOptions = {},
): SafeRegexValidationResult {
  const maxLength = options.maxLength ?? MAX_SAFE_REGEX_LENGTH;
  const cleanedPattern = stripOptionalRegexDelimiters(pattern);

  if (!cleanedPattern) {
    return { ok: false, error: 'Regular expression pattern cannot be empty.' };
  }
  if (cleanedPattern.length > maxLength) {
    return {
      ok: false,
      error: `Regular expression pattern exceeds maximum length of ${maxLength} characters.`,
    };
  }

  let inCharClass = false;
  let lastTokenWasQuantifier = false;
  let lastClosedGroup: GroupFrame | null = null;
  const groupStack: GroupFrame[] = [];
  let unboundedWildcardCount = 0;

  for (let i = 0; i < cleanedPattern.length; i += 1) {
    const ch = cleanedPattern[i]!;
    const topGroup =
      groupStack.length > 0 ? groupStack[groupStack.length - 1]! : null;

    if (ch === '\\') {
      const next = cleanedPattern[i + 1];
      if (!next) {
        return { ok: false, error: 'Trailing escape in regular expression.' };
      }
      if (!inCharClass && next >= '1' && next <= '9') {
        return {
          ok: false,
          error: 'Backreferences are not allowed in regular expressions.',
        };
      }
      if (topGroup) {
        topGroup.currentBranch += `\\${next}`;
      }
      lastTokenWasQuantifier = false;
      lastClosedGroup = null;
      i += 1;
      continue;
    }

    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false;
      }
      if (topGroup) {
        topGroup.currentBranch += ch;
      }
      lastTokenWasQuantifier = false;
      lastClosedGroup = null;
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      if (topGroup) {
        topGroup.currentBranch += ch;
      }
      lastTokenWasQuantifier = false;
      lastClosedGroup = null;
      continue;
    }

    if (ch === '(') {
      if (cleanedPattern[i + 1] === '?') {
        const c2 = cleanedPattern[i + 2];
        const c3 = cleanedPattern[i + 3];
        if (
          c2 === '=' ||
          c2 === '!' ||
          (c2 === '<' && (c3 === '=' || c3 === '!'))
        ) {
          return {
            ok: false,
            error: 'Lookaround assertions are not allowed in regular expressions.',
          };
        }
        // Skip non-capturing prefix "(?:" when recording branch text
        if (c2 === ':') {
          i += 2;
        }
      }
      groupStack.push({
        hasQuantifier: false,
        hasAlternation: false,
        branches: [],
        currentBranch: '',
      });
      lastTokenWasQuantifier = false;
      lastClosedGroup = null;
      continue;
    }

    if (ch === ')') {
      const closed = groupStack.pop();
      if (!closed) {
        return {
          ok: false,
          error: 'Unmatched closing parenthesis in regular expression.',
        };
      }
      closed.branches.push(closed.currentBranch);
      const parent =
        groupStack.length > 0 ? groupStack[groupStack.length - 1]! : null;
      if (parent) {
        if (closed.hasQuantifier) {
          parent.hasQuantifier = true;
        }
        parent.currentBranch += `(${closed.branches.join('|')})`;
      }
      lastClosedGroup = closed;
      lastTokenWasQuantifier = false;
      continue;
    }

    if (ch === '|') {
      if (topGroup) {
        topGroup.hasAlternation = true;
        topGroup.branches.push(topGroup.currentBranch);
        topGroup.currentBranch = '';
      }
      lastTokenWasQuantifier = false;
      lastClosedGroup = null;
      continue;
    }

    // Detect quantifiers: +, *, ?, {m,n}
    let isQuantifier = false;
    let isRepeatingQuantifier = false;
    let quantifierEndIdx = i;

    if (ch === '+' || ch === '*') {
      isQuantifier = true;
      isRepeatingQuantifier = true;
    } else if (ch === '?') {
      if (lastTokenWasQuantifier) {
        // Non-greedy modifier like +? or *?
        lastTokenWasQuantifier = false;
        lastClosedGroup = null;
        continue;
      }
      isQuantifier = true;
      isRepeatingQuantifier = false;
    } else if (ch === '{') {
      const braced = parseBracedQuantifier(cleanedPattern, i);
      if (braced) {
        isQuantifier = true;
        isRepeatingQuantifier = braced.isRepeating;
        quantifierEndIdx = braced.endIdx;
      }
    }

    if (isQuantifier) {
      if (lastTokenWasQuantifier) {
        return {
          ok: false,
          error: 'Stacked quantifiers are not allowed in regular expressions.',
        };
      }

      if (lastClosedGroup && isRepeatingQuantifier) {
        if (lastClosedGroup.hasQuantifier) {
          return {
            ok: false,
            error: 'Nested quantifiers are not allowed in regular expressions.',
          };
        }
        if (
          lastClosedGroup.hasAlternation &&
          hasAmbiguousAlternation(lastClosedGroup.branches)
        ) {
          return {
            ok: false,
            error:
              'Ambiguous quantified alternation is not allowed in regular expressions.',
          };
        }
      }

      if (isRepeatingQuantifier && i > 0 && cleanedPattern[i - 1] === '.') {
        unboundedWildcardCount += 1;
        if (unboundedWildcardCount > 2) {
          return {
            ok: false,
            error:
              'Multiple unbounded wildcard quantifiers are not allowed in regular expressions.',
          };
        }
      }

      if (topGroup) {
        if (isRepeatingQuantifier) {
          topGroup.hasQuantifier = true;
        }
        topGroup.currentBranch += cleanedPattern.slice(i, quantifierEndIdx + 1);
      }

      i = quantifierEndIdx;
      lastTokenWasQuantifier = true;
      lastClosedGroup = null;
      continue;
    }

    if (topGroup) {
      topGroup.currentBranch += ch;
    }
    lastTokenWasQuantifier = false;
    lastClosedGroup = null;
  }

  if (inCharClass || groupStack.length > 0) {
    return { ok: false, error: 'Invalid regular expression syntax.' };
  }

  try {
    // Verify native JS RegExp engine accepts the pattern
    new RegExp(cleanedPattern, 'i');
  } catch {
    return { ok: false, error: 'Invalid regular expression syntax.' };
  }

  return { ok: true, cleanedPattern };
}

const compiledRegexCache = new Map<string, RegExp | null>();

function setCachedRegex(cacheKey: string, value: RegExp | null): void {
  if (compiledRegexCache.has(cacheKey)) {
    compiledRegexCache.delete(cacheKey);
  } else if (compiledRegexCache.size >= MAX_REGEX_CACHE_ENTRIES) {
    const oldestKey = compiledRegexCache.keys().next().value;
    if (oldestKey !== undefined) {
      compiledRegexCache.delete(oldestKey);
    }
  }
  compiledRegexCache.set(cacheKey, value);
}

/**
 * Validates and compiles a regex pattern with a bounded LRU cache.
 * Returns `null` if the pattern is unsafe or invalid.
 */
export function compileSafeRegex(
  pattern: string,
  options: SafeRegexValidationOptions = {},
): RegExp | null {
  const maxLength = options.maxLength ?? MAX_SAFE_REGEX_LENGTH;
  const cacheKey = `${maxLength}::${pattern}`;

  if (compiledRegexCache.has(cacheKey)) {
    const cached = compiledRegexCache.get(cacheKey) ?? null;
    // Refresh LRU recency
    compiledRegexCache.delete(cacheKey);
    compiledRegexCache.set(cacheKey, cached);
    return cached;
  }

  const validation = validateSafeRegexPattern(pattern, { maxLength });
  if (!validation.ok) {
    setCachedRegex(cacheKey, null);
    return null;
  }

  try {
    const compiled = new RegExp(validation.cleanedPattern, 'i');
    setCachedRegex(cacheKey, compiled);
    return compiled;
  } catch {
    setCachedRegex(cacheKey, null);
    return null;
  }
}
