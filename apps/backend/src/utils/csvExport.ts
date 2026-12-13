/**
 * RFC 4180 CSV export helpers with OWASP WSTG formula neutralization
 * applied strictly to text columns (preserving numeric values unmodified).
 */

import type {
  AlertRule,
  CustomWatchTopic,
  PortfolioPosition,
  WatchlistItem,
} from '@meridian/shared';

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;
const LEADING_WHITESPACE_RE = /^[ \t\r\n]+/;
const RFC4180_QUOTING_REQUIRED_RE = /[,"\r\n]/;

export interface EscapeCsvFieldOptions {
  /**
   * When `true` (default for string values), applies OWASP WSTG formula neutralization.
   * Set to `false` for non-text/numeric columns so values like negative numbers are untouched.
   */
  isTextColumn?: boolean;
}

export interface AccountCsvExportInput {
  watchlist: WatchlistItem[];
  portfolio: PortfolioPosition[];
  watchTopics: CustomWatchTopic[];
  alertRules: AlertRule[];
}

const ACCOUNT_CSV_HEADER = [
  'record_type',
  'symbol',
  'shares',
  'avg_cost',
  'currency',
  'sort_order',
  'threshold',
  'enabled',
  'notes_or_query',
  'updated_at',
].join(',');

/**
 * Neutralizes spreadsheet formula injection (OWASP WSTG-INPV-14 / CSV Injection)
 * by prefixing a leading single quote (`'`) whenever the text starts with a formula
 * trigger character (`=`, `+`, `-`, `@`, `\t`, `\r`), including after leading whitespace.
 */
export function neutralizeCsvFormula(text: string): string {
  if (text.length === 0) {
    return text;
  }

  if (FORMULA_TRIGGER_RE.test(text)) {
    return `'${text}`;
  }

  const trimmedStart = text.replace(LEADING_WHITESPACE_RE, '');
  if (trimmedStart.length > 0 && FORMULA_TRIGGER_RE.test(trimmedStart)) {
    return `'${text}`;
  }

  return text;
}

/**
 * Escapes a single CSV field per RFC 4180.
 *
 * - `null` / `undefined` -> empty string
 * - finite numbers -> unquoted numeric string (never formula-prefixed)
 * - non-finite numbers -> empty string
 * - booleans -> `'true'` / `'false'`
 * - strings -> formula-neutralized when `isTextColumn !== false`, then RFC 4180 quoted
 *   if containing `,`, `"`, `\r`, or `\n` (with internal `"` doubled to `""`).
 */
export function escapeCsvField(
  value: string | number | boolean | null | undefined,
  options?: EscapeCsvFieldOptions,
): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  const shouldNeutralize = options?.isTextColumn !== false;
  const prepared = shouldNeutralize ? neutralizeCsvFormula(value) : value;

  if (RFC4180_QUOTING_REQUIRED_RE.test(prepared)) {
    return `"${prepared.replace(/"/g, '""')}"`;
  }

  return prepared;
}

interface AccountCsvRow {
  recordType: 'watchlist' | 'portfolio' | 'watch_topic' | 'alert_rule';
  symbol: string | null;
  shares: number | null;
  avgCost: number | null;
  currency: string | null;
  sortOrder: number | null;
  threshold: number | null;
  enabled: boolean | null;
  notesOrQuery: string | null;
  updatedAt: string | null;
}

function formatAccountCsvRow(row: AccountCsvRow): string {
  return [
    escapeCsvField(row.recordType, { isTextColumn: true }),
    escapeCsvField(row.symbol, { isTextColumn: true }),
    escapeCsvField(row.shares, { isTextColumn: false }),
    escapeCsvField(row.avgCost, { isTextColumn: false }),
    escapeCsvField(row.currency, { isTextColumn: true }),
    escapeCsvField(row.sortOrder, { isTextColumn: false }),
    escapeCsvField(row.threshold, { isTextColumn: false }),
    escapeCsvField(row.enabled, { isTextColumn: false }),
    escapeCsvField(row.notesOrQuery, { isTextColumn: true }),
    escapeCsvField(row.updatedAt, { isTextColumn: true }),
  ].join(',');
}

/**
 * Builds an RFC 4180 (`\r\n`) CSV export of a user's account records
 * (watchlist, portfolio positions, custom watch topics, and alert rules).
 */
export function buildAccountCsvExport(data: AccountCsvExportInput): string {
  const lines: string[] = [ACCOUNT_CSV_HEADER];

  for (const item of data.watchlist) {
    lines.push(
      formatAccountCsvRow({
        recordType: 'watchlist',
        symbol: item.symbol,
        shares: null,
        avgCost: null,
        currency: null,
        sortOrder: item.sortOrder,
        threshold: null,
        enabled: null,
        notesOrQuery: item.notes ?? null,
        updatedAt: item.addedAt,
      }),
    );
  }

  for (const position of data.portfolio) {
    lines.push(
      formatAccountCsvRow({
        recordType: 'portfolio',
        symbol: position.symbol,
        shares: position.shares,
        avgCost: position.avgCost,
        currency: position.costCurrency,
        sortOrder: null,
        threshold: null,
        enabled: null,
        notesOrQuery: position.notes ?? null,
        updatedAt: position.updatedAt,
      }),
    );
  }

  for (const topic of data.watchTopics) {
    lines.push(
      formatAccountCsvRow({
        recordType: 'watch_topic',
        symbol: topic.linkedTickers.length > 0 ? topic.linkedTickers.join(' ') : null,
        shares: null,
        avgCost: null,
        currency: null,
        sortOrder: null,
        threshold: topic.severityBoost,
        enabled: topic.enabled,
        notesOrQuery: topic.query,
        updatedAt: topic.createdAt,
      }),
    );
  }

  for (const rule of data.alertRules) {
    lines.push(
      formatAccountCsvRow({
        recordType: 'alert_rule',
        symbol: rule.symbol,
        shares: null,
        avgCost: null,
        currency: null,
        sortOrder: null,
        threshold: rule.threshold ?? null,
        enabled: rule.enabled,
        notesOrQuery: rule.type,
        updatedAt: rule.lastTriggeredAt ?? rule.createdAt,
      }),
    );
  }

  return `${lines.join('\r\n')}\r\n`;
}
