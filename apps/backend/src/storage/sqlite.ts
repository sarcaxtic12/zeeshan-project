import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_HOMEPAGE_LAYOUT,
  HOMEPAGE_SECTION_IDS,
  MACRO_CALENDAR_EVENTS,
  TOP_12_BELLWETHERS,
  normalizeHomepageLayout,
  normalizeTickerSymbol,
  normalizeUsername,
  type ActivityLogEntry,
  type AdminUserSummary,
  type AlertEvent,
  type AlertEventSeverity,
  type AlertRule,
  type AlertRuleType,
  type AnalysisStatus,
  type AppSettings,
  type CalendarEvent,
  type CalendarEventKind,
  type CalendarImportance,
  type CalendarSource,
  type CatalystType,
  type ChartRange,
  type ColorblindPalette,
  type CompanyProfile,
  type ContrastLevel,
  type CriticalSeverity,
  type CurrencyCode,
  type CustomThemeConfig,
  type CustomWatchTopic,
  type DataProvenance,
  type DiscordAlertProfile,
  type DiscordCategoryToggles,
  type FundProfile,
  type FxRate,
  type GeminiQuotaBucket,
  type GlassQualityTier,
  type HomepageLayoutConfig,
  type HomepageSectionId,
  type ImpactDirection,
  type ImpactTag,
  type InformationDensity,
  type InsiderTrade,
  type InstitutionalHolding,
  type MacroCategory,
  type MacroQuote,
  type MacroUnit,
  type NewsArticle,
  type NewsTriageRecord,
  type NoiseBlocklistEntry,
  type NoiseBlocklistKind,
  type OhlcvBar,
  type PortfolioPosition,
  type Quote,
  type Sec8kFilingEvent,
  type SentimentLabel,
  type SentimentResponse,
  type SurpriseFactor,
  type ThemeMode,
  type TimeHorizon,
  type TriagePriceContext,
  type TriageUserFeedback,
  type UserAccount,
  type UserRole,
  type UserStatus,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
import type {
  AlertCooldownRecord,
  FeedEtagRecord,
  GeminiQuotaUsageRecord,
  HotBackupResult,
  ListActivityLogsFilters,
  NightlyMaintenanceResult,
  RecordActivityLogInput,
  StorageAdapter,
  StorageHealthResult,
} from '../types/container.js';

export const DEFAULT_USER_ID = 'default';

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw.length === 0) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : val == null ? fallback : String(val);
}

function asNullableString(val: unknown): string | null {
  return typeof val === 'string' ? val : null;
}

function asNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function asNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) {
    return null;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function asBool(val: unknown): boolean {
  return val === 1 || val === true || val === '1';
}

function clampBubbleCount(raw: unknown, fallback = 8): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(10, Math.max(1, Math.round(raw)));
  }
  return fallback;
}

function normalizeBubbleSymbols(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().toUpperCase();
    if (!cleaned || cleaned.length > 20 || !/^[A-Z0-9.^_-]+$/.test(cleaned)) {
      continue;
    }
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 10) break;
  }
  return out;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function normalizeCustomThemeConfig(raw: unknown): CustomThemeConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const canvas = typeof obj.canvas === 'string' ? obj.canvas.trim() : '';
  const surface = typeof obj.surface === 'string' ? obj.surface.trim() : '';
  const accent = typeof obj.accent === 'string' ? obj.accent.trim() : '';
  if (
    !HEX_COLOR_RE.test(canvas) ||
    !HEX_COLOR_RE.test(surface) ||
    !HEX_COLOR_RE.test(accent)
  ) {
    return null;
  }
  return {
    canvas: canvas.toUpperCase(),
    surface: surface.toUpperCase(),
    accent: accent.toUpperCase(),
  };
}

const DEFAULT_NOISE_BLOCKLIST: ReadonlyArray<{
  id: string;
  kind: NoiseBlocklistKind;
  pattern: string;
  reason: string;
}> = [
  {
    id: 'nb-domain-fool',
    kind: 'domain',
    pattern: 'fool.com',
    reason: 'Motley Fool promotional listicle domain',
  },
  {
    id: 'nb-domain-zacks',
    kind: 'domain',
    pattern: 'zacks.com',
    reason: 'Zacks automated rank spam domain',
  },
  {
    id: 'nb-domain-investorplace',
    kind: 'domain',
    pattern: 'investorplace.com',
    reason: 'InvestorPlace clickbait listicle domain',
  },
  {
    id: 'nb-domain-tipranks',
    kind: 'domain',
    pattern: 'tipranks.com',
    reason: 'TipRanks aggregator noise domain',
  },
  {
    id: 'nb-domain-benzinga-opinion',
    kind: 'domain',
    pattern: 'benzinga.com/opinion',
    reason: 'Benzinga opinion clickbait path',
  },
  {
    id: 'nb-regex-listicle',
    kind: 'title_regex',
    pattern: '^\\d+\\s+(stocks|reasons|things|etfs)\\b',
    reason: 'Numbered stock listicle headline',
  },
  {
    id: 'nb-regex-should-you-buy',
    kind: 'title_regex',
    pattern: 'should you buy|is it too late to buy',
    reason: 'Retail clickbait question headline',
  },
  {
    id: 'nb-regex-invested-1000',
    kind: 'title_regex',
    pattern: 'if you invested\\s*\\$[\\d,]+',
    reason: 'Hindsight clickbait article',
  },
  {
    id: 'nb-regex-cramer',
    kind: 'title_regex',
    pattern: 'jim cramer says|price prediction 2030',
    reason: 'Pundit / long-term speculation noise',
  },
];

const SENSITIVE_META_KEY_REGEX =
  /secret|token|passphrase|password|authorization|cookie/i;
const MAX_ACTIVITY_META_BYTES = 1024;
const ACTIVITY_AUTO_PRUNE_INTERVAL = 25;

function stripSensitiveMetadata(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth_limit]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, 20)
      .map((item) => stripSensitiveMetadata(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_META_KEY_REGEX.test(k)) {
        continue;
      }
      out[k] = stripSensitiveMetadata(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 300) {
    return `${value.slice(0, 297)}...`;
  }
  return value;
}

function serializeActivityMetadata(
  metadata?: Record<string, unknown>,
): string {
  if (!metadata || typeof metadata !== 'object') {
    return '{}';
  }
  try {
    const sanitized = stripSensitiveMetadata(metadata) as Record<
      string,
      unknown
    >;
    const raw = JSON.stringify(sanitized);
    if (Buffer.byteLength(raw, 'utf8') <= MAX_ACTIVITY_META_BYTES) {
      return raw;
    }
    // Truncate cleanly while guaranteeing valid JSON <= 1024 UTF-8 bytes
    let preview = raw.slice(0, 800);
    let wrapped = JSON.stringify({ _truncated: true, preview });
    while (
      Buffer.byteLength(wrapped, 'utf8') > MAX_ACTIVITY_META_BYTES &&
      preview.length > 0
    ) {
      preview = preview.slice(0, Math.max(0, preview.length - 64));
      wrapped = JSON.stringify({ _truncated: true, preview });
    }
    return wrapped;
  } catch {
    return '{}';
  }
}

export interface SqliteStorageOptions {
  activityLogMaxRows?: number;
  activityLogRetentionDays?: number;
}

export class SqliteStorage implements StorageAdapter {
  private db: DatabaseSync | null = null;
  private readonly sqlitePath: string;
  private readonly activityLogMaxRows: number;
  private readonly activityLogRetentionDays: number;
  private activityLogWritesSincePrune = 0;
  private lastBackupAt: string | null = null;
  private lastBackupFile: string | null = null;

  constructor(sqlitePath: string, options?: SqliteStorageOptions) {
    this.sqlitePath = sqlitePath;
    this.activityLogMaxRows =
      options?.activityLogMaxRows && options.activityLogMaxRows > 0
        ? options.activityLogMaxRows
        : 5000;
    this.activityLogRetentionDays =
      options?.activityLogRetentionDays && options.activityLogRetentionDays > 0
        ? options.activityLogRetentionDays
        : 30;
  }

  private getDb(): DatabaseSync {
    if (!this.db) {
      throw new Error('SqliteStorage is not initialized. Call init() first.');
    }
    return this.db;
  }

  private withTransaction<T>(fn: (db: DatabaseSync) => T): T {
    const db = this.getDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(db);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback error if transaction already closed
      }
      throw error;
    }
  }

  private tableHasColumn(
    db: DatabaseSync,
    tableName: string,
    columnName: string,
  ): boolean {
    const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
    return rows.some(
      (r) => asString(r.name).toLowerCase() === columnName.toLowerCase(),
    );
  }

  private columnIsNotNull(
    db: DatabaseSync,
    tableName: string,
    columnName: string,
  ): boolean {
    const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
    const match = rows.find(
      (r) => asString(r.name).toLowerCase() === columnName.toLowerCase(),
    );
    return match ? asNumber(match.notnull, 0) === 1 : false;
  }

  private getUserVersion(db: DatabaseSync): number {
    const row = db.prepare('PRAGMA user_version').get() as
      | { user_version?: unknown }
      | undefined;
    return asNumber(row?.user_version, 0);
  }

  async init(): Promise<void> {
    if (this.db) {
      return;
    }

    if (this.sqlitePath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.sqlitePath), { recursive: true });
    }

    const db = new DatabaseSync(this.sqlitePath, { timeout: 5000 });
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA busy_timeout = 5000;
      PRAGMA cache_size = -16000;
    `);

    const schemaVersion = this.getUserVersion(db);
    if (schemaVersion >= 3) {
      this.db = db;
      this.seedInitialDefaults();
      return;
    }

    if (schemaVersion < 1) {
      // 1. Drop deprecated V1 multi-user / fake-data tables (one-time migration)
      db.exec(`
        DROP TABLE IF EXISTS push_subscriptions;
        DROP TABLE IF EXISTS watchlists;
        DROP TABLE IF EXISTS user_settings;
        DROP TABLE IF EXISTS congress_trades;
        DROP TABLE IF EXISTS analyst_consensus;
      `);

      // 2. Create / retain user accounts, sessions, and core market & smart-money tables
      db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        role TEXT NOT NULL DEFAULT 'user',
        status TEXT NOT NULL DEFAULT 'approved',
        created_at TEXT NOT NULL,
        last_login_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id
        ON user_sessions (user_id);
      CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at
        ON user_sessions (expires_at);

      CREATE TABLE IF NOT EXISTS companies (
        symbol TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sector TEXT NOT NULL,
        industry TEXT NOT NULL,
        cik TEXT NOT NULL,
        description TEXT NOT NULL,
        aliases TEXT NOT NULL DEFAULT '[]',
        baseline_price REAL NOT NULL DEFAULT 0,
        market_cap_billions REAL,
        pe_ratio REAL,
        dividend_yield REAL NOT NULL DEFAULT 0,
        fifty_two_week_low REAL NOT NULL DEFAULT 0,
        fifty_two_week_high REAL NOT NULL DEFAULT 0,
        next_earnings_date TEXT,
        exchange TEXT,
        currency TEXT NOT NULL DEFAULT 'USD',
        is_custom INTEGER NOT NULL DEFAULT 0,
        logo_url TEXT,
        is_benchmark INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ohlcv_daily (
        symbol TEXT NOT NULL,
        date TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume INTEGER NOT NULL,
        data_source TEXT NOT NULL DEFAULT 'yahoo',
        PRIMARY KEY (symbol, date)
      );
      CREATE INDEX IF NOT EXISTS idx_ohlcv_daily_symbol_date_desc
        ON ohlcv_daily (symbol, date DESC);

      CREATE TABLE IF NOT EXISTS quotes (
        symbol TEXT PRIMARY KEY,
        name TEXT,
        price_usd REAL NOT NULL,
        price_cad REAL,
        change_usd REAL NOT NULL,
        change_cad REAL,
        change_pct REAL NOT NULL,
        previous_close_usd REAL NOT NULL,
        open_usd REAL NOT NULL,
        high_usd REAL NOT NULL,
        low_usd REAL NOT NULL,
        volume INTEGER NOT NULL,
        avg_volume INTEGER,
        market_cap_billions REAL,
        fx_rate REAL,
        currency TEXT NOT NULL DEFAULT 'USD',
        native_price REAL,
        provenance TEXT NOT NULL DEFAULT 'live',
        is_stale INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        sparkline TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fx_rates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pair TEXT NOT NULL DEFAULT 'USD/CAD',
        base TEXT NOT NULL DEFAULT 'USD',
        quote TEXT NOT NULL DEFAULT 'CAD',
        rate REAL NOT NULL,
        source TEXT NOT NULL,
        provenance TEXT NOT NULL DEFAULT 'live',
        is_stale INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_fx_rates_updated_desc
        ON fx_rates (updated_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS news_articles (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        snippet TEXT NOT NULL,
        url TEXT NOT NULL,
        source TEXT NOT NULL,
        published_at TEXT NOT NULL,
        tickers TEXT NOT NULL DEFAULT '[]',
        matched_entities TEXT NOT NULL DEFAULT '[]',
        sentiment TEXT NOT NULL,
        sentiment_score REAL NOT NULL,
        sentiment_confidence REAL NOT NULL,
        impact_tag TEXT NOT NULL,
        cluster_id TEXT,
        is_investor_news INTEGER NOT NULL DEFAULT 0,
        image_url TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_news_published_desc
        ON news_articles (published_at DESC);
      CREATE INDEX IF NOT EXISTS idx_news_cluster_id
        ON news_articles (cluster_id);

      CREATE TABLE IF NOT EXISTS sentiment_snapshots (
        symbol TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS funds (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        cik TEXT NOT NULL,
        manager TEXT NOT NULL,
        aum_billions REAL NOT NULL,
        strategy TEXT NOT NULL,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS institutional_holdings (
        id TEXT PRIMARY KEY,
        fund_id TEXT NOT NULL,
        fund_name TEXT NOT NULL,
        fund_cik TEXT NOT NULL,
        symbol TEXT NOT NULL,
        company_name TEXT,
        action TEXT NOT NULL,
        shares INTEGER NOT NULL,
        shares_change INTEGER NOT NULL,
        shares_change_pct REAL NOT NULL,
        value_usd_thousands REAL NOT NULL,
        value_usd REAL NOT NULL,
        portfolio_pct REAL NOT NULL,
        report_period TEXT NOT NULL,
        filing_date TEXT NOT NULL,
        filing_type TEXT NOT NULL,
        edgar_url TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_inst_symbol
        ON institutional_holdings (symbol);
      CREATE INDEX IF NOT EXISTS idx_inst_fund
        ON institutional_holdings (fund_id);

      CREATE TABLE IF NOT EXISTS insider_trades (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        insider_name TEXT NOT NULL,
        role TEXT NOT NULL,
        transaction_type TEXT NOT NULL,
        shares INTEGER NOT NULL,
        price_usd REAL NOT NULL,
        total_value_usd REAL NOT NULL,
        shares_owned_after INTEGER,
        transaction_date TEXT NOT NULL,
        filing_date TEXT NOT NULL,
        form_type TEXT NOT NULL DEFAULT 'Form 4',
        is_notable INTEGER NOT NULL DEFAULT 0,
        notable_reason TEXT,
        edgar_url TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_insider_symbol_date
        ON insider_trades (symbol, transaction_date DESC);
    `);

    // 3. Ensure new columns exist on pre-existing tables if upgrading a V1/earlier V2 meridian.db file
    if (!this.tableHasColumn(db, 'users', 'role')) {
      db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';");
    }
    if (!this.tableHasColumn(db, 'users', 'status')) {
      db.exec(
        "ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'approved';",
      );
    }
    if (!this.tableHasColumn(db, 'companies', 'exchange')) {
      db.exec('ALTER TABLE companies ADD COLUMN exchange TEXT;');
    }
    if (!this.tableHasColumn(db, 'companies', 'currency')) {
      db.exec(
        "ALTER TABLE companies ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';",
      );
    }
    if (!this.tableHasColumn(db, 'companies', 'is_custom')) {
      db.exec(
        'ALTER TABLE companies ADD COLUMN is_custom INTEGER NOT NULL DEFAULT 0;',
      );
    }
    if (!this.tableHasColumn(db, 'ohlcv_daily', 'data_source')) {
      // Legacy V1 ohlcv_daily rows had no data_source column and were seeded with synthetic GBM bars!
      db.exec(
        "ALTER TABLE ohlcv_daily ADD COLUMN data_source TEXT NOT NULL DEFAULT 'legacy_unverified';",
      );
    }
    if (!this.tableHasColumn(db, 'quotes', 'currency')) {
      db.exec(
        "ALTER TABLE quotes ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';",
      );
    }
    if (!this.tableHasColumn(db, 'quotes', 'native_price')) {
      db.exec('ALTER TABLE quotes ADD COLUMN native_price REAL;');
    }
    if (!this.tableHasColumn(db, 'quotes', 'provenance')) {
      db.exec(
        "ALTER TABLE quotes ADD COLUMN provenance TEXT NOT NULL DEFAULT 'live';",
      );
    }
    if (!this.tableHasColumn(db, 'fx_rates', 'provenance')) {
      db.exec(
        "ALTER TABLE fx_rates ADD COLUMN provenance TEXT NOT NULL DEFAULT 'live';",
      );
    }
    if (!this.tableHasColumn(db, 'news_articles', 'matched_entities')) {
      db.exec(
        "ALTER TABLE news_articles ADD COLUMN matched_entities TEXT NOT NULL DEFAULT '[]';",
      );
    }

    // 4. Create all V2 tables (user-owned tables scoped by user_id)
    db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        user_id TEXT PRIMARY KEY,
        theme TEXT NOT NULL DEFAULT 'daylight',
        custom_theme_json TEXT DEFAULT NULL,
        glass_quality TEXT NOT NULL DEFAULT 'reduced',
        contrast_level TEXT NOT NULL DEFAULT 'standard',
        colorblind_palette TEXT NOT NULL DEFAULT 'default',
        density TEXT NOT NULL DEFAULT 'comfortable',
        reduced_motion_override INTEGER NOT NULL DEFAULT 0,
        always_black_system_bars INTEGER NOT NULL DEFAULT 0,
        overview_bubble_count INTEGER NOT NULL DEFAULT 8,
        overview_bubble_symbols_json TEXT NOT NULL DEFAULT '[]',
        homepage_layout_json TEXT NOT NULL DEFAULT '{}',
        primary_currency TEXT NOT NULL DEFAULT 'CAD',
        default_chart_range TEXT NOT NULL DEFAULT '1Y',
        show_moving_averages INTEGER NOT NULL DEFAULT 1,
        show_drawdowns INTEGER NOT NULL DEFAULT 0,
        show_catalyst_markers INTEGER NOT NULL DEFAULT 1,
        discord_alert_profile TEXT NOT NULL DEFAULT 'high_signal',
        discord_categories_json TEXT NOT NULL DEFAULT '{"executive":true,"sec_8k":true,"anomaly":true,"supply_chain":true,"macro":true,"insiders":true,"earnings":true}',
        quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
        quiet_hours_start_et TEXT NOT NULL DEFAULT '23:00',
        quiet_hours_end_et TEXT NOT NULL DEFAULT '07:00',
        quiet_hours_allow_critical INTEGER NOT NULL DEFAULT 1,
        anomaly_pct_threshold REAL NOT NULL DEFAULT 2.5,
        anomaly_rel_vol_threshold REAL NOT NULL DEFAULT 3.0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watchlist (
        user_id TEXT NOT NULL DEFAULT 'default',
        symbol TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        is_custom INTEGER NOT NULL DEFAULT 0,
        alert_sensitivity TEXT NOT NULL DEFAULT 'normal',
        added_at TEXT NOT NULL,
        PRIMARY KEY (user_id, symbol)
      );

      CREATE TABLE IF NOT EXISTS portfolio_positions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'default',
        symbol TEXT NOT NULL,
        shares REAL NOT NULL CHECK (shares >= 0),
        avg_cost REAL NOT NULL CHECK (avg_cost >= 0),
        cost_currency TEXT NOT NULL DEFAULT 'USD',
        notes TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, symbol)
      );

      CREATE TABLE IF NOT EXISTS custom_watch_topics (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'default',
        query TEXT NOT NULL,
        linked_tickers TEXT NOT NULL DEFAULT '[]',
        severity_boost INTEGER NOT NULL DEFAULT 20,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS alert_rules (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'default',
        symbol TEXT NOT NULL,
        type TEXT NOT NULL,
        threshold REAL,
        enabled INTEGER NOT NULL DEFAULT 1,
        notify_discord INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        last_triggered_at TEXT
      );

      CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'default',
        rule_id TEXT,
        triage_id TEXT,
        symbol TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        discord_message_id TEXT,
        discord_channel_id TEXT,
        is_read INTEGER NOT NULL DEFAULT 0,
        triggered_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_alert_events_triggered_desc
        ON alert_events (triggered_at DESC);

      CREATE TABLE IF NOT EXISTS news_triage_log (
        id TEXT PRIMARY KEY,
        cluster_key TEXT NOT NULL,
        article_id TEXT NOT NULL,
        headline TEXT NOT NULL,
        source TEXT NOT NULL,
        url TEXT NOT NULL,
        analysis_status TEXT NOT NULL DEFAULT 'pending',
        stage_reached INTEGER NOT NULL,
        local_score INTEGER NOT NULL,
        severity TEXT NOT NULL,
        relevancy_score INTEGER NOT NULL DEFAULT 0,
        surprise_factor TEXT NOT NULL DEFAULT 'unknown',
        time_horizon TEXT NOT NULL DEFAULT 'unknown',
        source_count INTEGER NOT NULL DEFAULT 1,
        catalyst_type TEXT NOT NULL,
        impact_direction TEXT NOT NULL,
        confidence REAL NOT NULL,
        affected_tickers TEXT NOT NULL DEFAULT '[]',
        matched_entities TEXT NOT NULL DEFAULT '[]',
        why_it_matters TEXT,
        price_context_json TEXT,
        model_used TEXT,
        dispatched_to_discord INTEGER NOT NULL DEFAULT 0,
        user_feedback TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_triage_severity_created
        ON news_triage_log (severity, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_triage_cluster_key
        ON news_triage_log (cluster_key);

      CREATE TABLE IF NOT EXISTS alert_cooldowns (
        cluster_key TEXT PRIMARY KEY,
        last_severity TEXT NOT NULL,
        last_sent_at TEXT NOT NULL,
        muted_until TEXT,
        source_count INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS noise_blocklist (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        pattern TEXT NOT NULL UNIQUE,
        reason TEXT,
        hit_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gemini_quota_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date_pt TEXT NOT NULL,
        minute_bucket TEXT NOT NULL,
        bucket TEXT NOT NULL,
        model TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 1,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        had_rate_limit_error INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quota_date_model
        ON gemini_quota_usage (date_pt, model);

      CREATE TABLE IF NOT EXISTS macro_quotes (
        symbol TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        category TEXT NOT NULL,
        price REAL NOT NULL,
        change REAL NOT NULL,
        change_pct REAL NOT NULL,
        unit TEXT NOT NULL DEFAULT 'pts',
        provenance TEXT NOT NULL DEFAULT 'live',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sec_8k_events (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        cik TEXT NOT NULL,
        company_name TEXT NOT NULL,
        item_codes TEXT NOT NULL DEFAULT '[]',
        item_labels TEXT NOT NULL DEFAULT '[]',
        severity TEXT NOT NULL,
        filing_date TEXT NOT NULL,
        accepted_at TEXT NOT NULL,
        edgar_url TEXT NOT NULL,
        summary TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sec_8k_symbol_date
        ON sec_8k_events (symbol, accepted_at DESC);

      CREATE TABLE IF NOT EXISTS feed_etag_cache (
        feed_url TEXT PRIMARY KEY,
        etag TEXT,
        last_modified TEXT,
        last_checked_at TEXT NOT NULL,
        consecutive_errors INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        symbol TEXT,
        title TEXT NOT NULL,
        event_date TEXT NOT NULL,
        event_time_et TEXT,
        importance TEXT NOT NULL DEFAULT 'HIGH',
        source TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_calendar_event_date
        ON calendar_events (event_date ASC);

      CREATE TABLE IF NOT EXISTS activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        event_type TEXT NOT NULL,
        user_id TEXT,
        username TEXT,
        ip TEXT,
        route TEXT,
        status_code INTEGER,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_activity_logs_created_desc
        ON activity_logs (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_activity_logs_user_created
        ON activity_logs (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_activity_logs_event_created
        ON activity_logs (event_type, created_at DESC);
    `);

      // 5. Non-destructively migrate any legacy single-owner V2 tables to per-user schemas
      this.migrateUserOwnedTables(db);

      // 5b. Non-destructively add Pill-First UI accessibility/density columns to existing app_settings tables
      if (!this.tableHasColumn(db, 'app_settings', 'contrast_level')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN contrast_level TEXT NOT NULL DEFAULT 'standard';",
        );
      }
      if (!this.tableHasColumn(db, 'app_settings', 'colorblind_palette')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN colorblind_palette TEXT NOT NULL DEFAULT 'default';",
        );
      }
      if (!this.tableHasColumn(db, 'app_settings', 'density')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN density TEXT NOT NULL DEFAULT 'comfortable';",
        );
      }
      if (!this.tableHasColumn(db, 'app_settings', 'reduced_motion_override')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN reduced_motion_override INTEGER NOT NULL DEFAULT 0;',
        );
      }
      if (!this.tableHasColumn(db, 'app_settings', 'always_black_system_bars')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN always_black_system_bars INTEGER NOT NULL DEFAULT 0;',
        );
      }
      if (!this.tableHasColumn(db, 'app_settings', 'overview_bubble_count')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN overview_bubble_count INTEGER NOT NULL DEFAULT 8;',
        );
      }
      if (
        !this.tableHasColumn(db, 'app_settings', 'overview_bubble_symbols_json')
      ) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN overview_bubble_symbols_json TEXT NOT NULL DEFAULT '[]';",
        );
      }
      if (!this.tableHasColumn(db, 'app_settings', 'homepage_layout_json')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN homepage_layout_json TEXT NOT NULL DEFAULT '{}';",
        );
      }

      // 6. One-time purge of legacy synthetic / non-Yahoo OHLCV rows and fake fallback quotes/FX
      this.db = db;
      await this.purgeNonYahooOhlcvBars();
      db.exec(`
        DELETE FROM quotes WHERE LOWER(source) LIKE '%fallback%' OR LOWER(source) LIKE '%synthetic%';
        DELETE FROM fx_rates WHERE LOWER(source) LIKE '%fallback%';
      `);
      db.exec('PRAGMA user_version = 1;');
    }

    if (schemaVersion < 2) {
      this.migrateNullableMarketColumns(db);
      db.exec('PRAGMA user_version = 2;');
    }

    if (schemaVersion < 3) {
      if (!this.tableHasColumn(db, 'app_settings', 'custom_theme_json')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN custom_theme_json TEXT DEFAULT NULL;',
        );
      }
      db.exec('PRAGMA user_version = 3;');
    }

    this.db = db;

    // 7. Seed defaults: app_settings, TOP_12_BELLWETHERS watchlist (if empty), noise_blocklist, macro calendar
    this.seedInitialDefaults();
  }

  private migrateNullableMarketColumns(db: DatabaseSync): void {
    const needsQuotesRebuild =
      this.columnIsNotNull(db, 'quotes', 'price_cad') ||
      this.columnIsNotNull(db, 'quotes', 'change_cad') ||
      this.columnIsNotNull(db, 'quotes', 'fx_rate');
    const needsCompaniesRebuild = this.columnIsNotNull(
      db,
      'companies',
      'market_cap_billions',
    );

    if (!needsQuotesRebuild && !needsCompaniesRebuild) {
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      if (needsQuotesRebuild) {
        db.exec(`
          ALTER TABLE quotes RENAME TO quotes_v1_legacy;
          CREATE TABLE quotes (
            symbol TEXT PRIMARY KEY,
            name TEXT,
            price_usd REAL NOT NULL,
            price_cad REAL,
            change_usd REAL NOT NULL,
            change_cad REAL,
            change_pct REAL NOT NULL,
            previous_close_usd REAL NOT NULL,
            open_usd REAL NOT NULL,
            high_usd REAL NOT NULL,
            low_usd REAL NOT NULL,
            volume INTEGER NOT NULL,
            avg_volume INTEGER,
            market_cap_billions REAL,
            fx_rate REAL,
            currency TEXT NOT NULL DEFAULT 'USD',
            native_price REAL,
            provenance TEXT NOT NULL DEFAULT 'live',
            is_stale INTEGER NOT NULL DEFAULT 0,
            source TEXT NOT NULL,
            sparkline TEXT,
            updated_at TEXT NOT NULL
          );
          INSERT INTO quotes (
            symbol, name, price_usd, price_cad, change_usd, change_cad, change_pct,
            previous_close_usd, open_usd, high_usd, low_usd, volume, avg_volume,
            market_cap_billions, fx_rate, currency, native_price, provenance,
            is_stale, source, sparkline, updated_at
          )
          SELECT
            symbol, name, price_usd, price_cad, change_usd, change_cad, change_pct,
            previous_close_usd, open_usd, high_usd, low_usd, volume, avg_volume,
            market_cap_billions, fx_rate, currency, native_price, provenance,
            is_stale, source, sparkline, updated_at
          FROM quotes_v1_legacy;
          DROP TABLE quotes_v1_legacy;
        `);
      }

      if (needsCompaniesRebuild) {
        db.exec(`
          ALTER TABLE companies RENAME TO companies_v1_legacy;
          CREATE TABLE companies (
            symbol TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            sector TEXT NOT NULL,
            industry TEXT NOT NULL,
            cik TEXT NOT NULL,
            description TEXT NOT NULL,
            aliases TEXT NOT NULL DEFAULT '[]',
            baseline_price REAL NOT NULL DEFAULT 0,
            market_cap_billions REAL,
            pe_ratio REAL,
            dividend_yield REAL NOT NULL DEFAULT 0,
            fifty_two_week_low REAL NOT NULL DEFAULT 0,
            fifty_two_week_high REAL NOT NULL DEFAULT 0,
            next_earnings_date TEXT,
            exchange TEXT,
            currency TEXT NOT NULL DEFAULT 'USD',
            is_custom INTEGER NOT NULL DEFAULT 0,
            logo_url TEXT,
            is_benchmark INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
          );
          INSERT INTO companies (
            symbol, name, sector, industry, cik, description, aliases,
            baseline_price, market_cap_billions, pe_ratio, dividend_yield,
            fifty_two_week_low, fifty_two_week_high, next_earnings_date,
            exchange, currency, is_custom, logo_url, is_benchmark, updated_at
          )
          SELECT
            symbol, name, sector, industry, cik, description, aliases,
            baseline_price, market_cap_billions, pe_ratio, dividend_yield,
            fifty_two_week_low, fifty_two_week_high, next_earnings_date,
            exchange, currency, is_custom, logo_url, is_benchmark, updated_at
          FROM companies_v1_legacy;
          DROP TABLE companies_v1_legacy;
        `);
      }

      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw error;
    }
  }

  private migrateUserOwnedTables(db: DatabaseSync): void {
    const needsAppSettings = !this.tableHasColumn(db, 'app_settings', 'user_id');
    const needsWatchlist = !this.tableHasColumn(db, 'watchlist', 'user_id');
    const needsPortfolio = !this.tableHasColumn(
      db,
      'portfolio_positions',
      'user_id',
    );
    const needsTopics = !this.tableHasColumn(
      db,
      'custom_watch_topics',
      'user_id',
    );
    const needsAlertRules = !this.tableHasColumn(db, 'alert_rules', 'user_id');
    const needsAlertEvents = !this.tableHasColumn(db, 'alert_events', 'user_id');

    if (
      needsAppSettings ||
      needsWatchlist ||
      needsPortfolio ||
      needsTopics ||
      needsAlertRules ||
      needsAlertEvents
    ) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (needsAppSettings) {
          db.exec(`
            ALTER TABLE app_settings RENAME TO app_settings_legacy;
            CREATE TABLE app_settings (
              user_id TEXT PRIMARY KEY,
              theme TEXT NOT NULL DEFAULT 'daylight',
              custom_theme_json TEXT DEFAULT NULL,
              glass_quality TEXT NOT NULL DEFAULT 'reduced',
              contrast_level TEXT NOT NULL DEFAULT 'standard',
              colorblind_palette TEXT NOT NULL DEFAULT 'default',
              density TEXT NOT NULL DEFAULT 'comfortable',
              reduced_motion_override INTEGER NOT NULL DEFAULT 0,
              always_black_system_bars INTEGER NOT NULL DEFAULT 0,
              overview_bubble_count INTEGER NOT NULL DEFAULT 8,
              overview_bubble_symbols_json TEXT NOT NULL DEFAULT '[]',
              homepage_layout_json TEXT NOT NULL DEFAULT '{}',
              primary_currency TEXT NOT NULL DEFAULT 'CAD',
              default_chart_range TEXT NOT NULL DEFAULT '1Y',
              show_moving_averages INTEGER NOT NULL DEFAULT 1,
              show_drawdowns INTEGER NOT NULL DEFAULT 0,
              show_catalyst_markers INTEGER NOT NULL DEFAULT 1,
              discord_alert_profile TEXT NOT NULL DEFAULT 'high_signal',
              discord_categories_json TEXT NOT NULL DEFAULT '{"executive":true,"sec_8k":true,"anomaly":true,"supply_chain":true,"macro":true,"insiders":true,"earnings":true}',
              quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
              quiet_hours_start_et TEXT NOT NULL DEFAULT '23:00',
              quiet_hours_end_et TEXT NOT NULL DEFAULT '07:00',
              quiet_hours_allow_critical INTEGER NOT NULL DEFAULT 1,
              anomaly_pct_threshold REAL NOT NULL DEFAULT 2.5,
              anomaly_rel_vol_threshold REAL NOT NULL DEFAULT 3.0,
              updated_at TEXT NOT NULL
            );
            INSERT INTO app_settings (
              user_id, theme, glass_quality, primary_currency, default_chart_range,
              show_moving_averages, show_drawdowns, show_catalyst_markers,
              discord_alert_profile, discord_categories_json, quiet_hours_enabled,
              quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
              anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
            )
            SELECT
              '${DEFAULT_USER_ID}', theme, glass_quality, primary_currency, default_chart_range,
              show_moving_averages, show_drawdowns, show_catalyst_markers,
              discord_alert_profile, discord_categories_json, quiet_hours_enabled,
              quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
              anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
            FROM app_settings_legacy
            LIMIT 1;
            DROP TABLE app_settings_legacy;
          `);
        }

        if (needsWatchlist) {
          db.exec(`
            ALTER TABLE watchlist RENAME TO watchlist_legacy;
            CREATE TABLE watchlist (
              user_id TEXT NOT NULL DEFAULT 'default',
              symbol TEXT NOT NULL,
              sort_order INTEGER NOT NULL DEFAULT 0,
              notes TEXT,
              is_custom INTEGER NOT NULL DEFAULT 0,
              alert_sensitivity TEXT NOT NULL DEFAULT 'normal',
              added_at TEXT NOT NULL,
              PRIMARY KEY (user_id, symbol)
            );
            INSERT INTO watchlist (
              user_id, symbol, sort_order, notes, is_custom, alert_sensitivity, added_at
            )
            SELECT
              '${DEFAULT_USER_ID}', symbol, sort_order, notes, is_custom, alert_sensitivity, added_at
            FROM watchlist_legacy;
            DROP TABLE watchlist_legacy;
          `);
        }

        if (needsPortfolio) {
          db.exec(`
            ALTER TABLE portfolio_positions RENAME TO portfolio_positions_legacy;
            CREATE TABLE portfolio_positions (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL DEFAULT 'default',
              symbol TEXT NOT NULL,
              shares REAL NOT NULL CHECK (shares >= 0),
              avg_cost REAL NOT NULL CHECK (avg_cost >= 0),
              cost_currency TEXT NOT NULL DEFAULT 'USD',
              notes TEXT,
              updated_at TEXT NOT NULL,
              UNIQUE (user_id, symbol)
            );
            INSERT INTO portfolio_positions (
              id, user_id, symbol, shares, avg_cost, cost_currency, notes, updated_at
            )
            SELECT
              id, '${DEFAULT_USER_ID}', symbol, shares, avg_cost, cost_currency, notes, updated_at
            FROM portfolio_positions_legacy;
            DROP TABLE portfolio_positions_legacy;
          `);
        }

        if (needsTopics) {
          db.exec(
            `ALTER TABLE custom_watch_topics ADD COLUMN user_id TEXT NOT NULL DEFAULT '${DEFAULT_USER_ID}';`,
          );
        }

        if (needsAlertRules) {
          db.exec(
            `ALTER TABLE alert_rules ADD COLUMN user_id TEXT NOT NULL DEFAULT '${DEFAULT_USER_ID}';`,
          );
        }

        if (needsAlertEvents) {
          db.exec(
            `ALTER TABLE alert_events ADD COLUMN user_id TEXT NOT NULL DEFAULT '${DEFAULT_USER_ID}';`,
          );
        }

        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // Ignore rollback error if transaction already closed
        }
        throw err;
      }
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_portfolio_positions_user_id
        ON portfolio_positions (user_id);
      CREATE INDEX IF NOT EXISTS idx_custom_watch_topics_user
        ON custom_watch_topics (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_alert_rules_user
        ON alert_rules (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_alert_events_user_triggered
        ON alert_events (user_id, triggered_at DESC);
    `);
  }

  private seedUserDefaults(db: DatabaseSync, userId: string, now: string): void {
    db.prepare(`
      INSERT INTO app_settings (
        user_id, theme, custom_theme_json, glass_quality, contrast_level, colorblind_palette,
        density, reduced_motion_override, always_black_system_bars,
        overview_bubble_count, overview_bubble_symbols_json, homepage_layout_json,
        primary_currency, default_chart_range,
        show_moving_averages, show_drawdowns, show_catalyst_markers,
        discord_alert_profile, discord_categories_json, quiet_hours_enabled,
        quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
        anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO NOTHING
    `).run(
      userId,
      DEFAULT_APP_SETTINGS.theme,
      DEFAULT_APP_SETTINGS.customTheme
        ? JSON.stringify(DEFAULT_APP_SETTINGS.customTheme)
        : null,
      DEFAULT_APP_SETTINGS.glassQuality,
      DEFAULT_APP_SETTINGS.contrastLevel ?? 'standard',
      DEFAULT_APP_SETTINGS.colorblindPalette ?? 'default',
      DEFAULT_APP_SETTINGS.density ?? 'comfortable',
      DEFAULT_APP_SETTINGS.reducedMotionOverride ? 1 : 0,
      DEFAULT_APP_SETTINGS.alwaysBlackSystemBars ? 1 : 0,
      DEFAULT_APP_SETTINGS.overviewBubbleCount ?? 8,
      JSON.stringify(DEFAULT_APP_SETTINGS.overviewBubbleSymbols ?? []),
      JSON.stringify(
        DEFAULT_APP_SETTINGS.homepageLayout ?? DEFAULT_HOMEPAGE_LAYOUT,
      ),
      DEFAULT_APP_SETTINGS.primaryCurrency,
      DEFAULT_APP_SETTINGS.defaultChartRange,
      DEFAULT_APP_SETTINGS.showMovingAverages ? 1 : 0,
      DEFAULT_APP_SETTINGS.showDrawdowns ? 1 : 0,
      DEFAULT_APP_SETTINGS.showCatalystMarkers ? 1 : 0,
      DEFAULT_APP_SETTINGS.discordAlertProfile,
      JSON.stringify(DEFAULT_APP_SETTINGS.discordCategories),
      DEFAULT_APP_SETTINGS.quietHoursEnabled ? 1 : 0,
      DEFAULT_APP_SETTINGS.quietHoursStartEt,
      DEFAULT_APP_SETTINGS.quietHoursEndEt,
      DEFAULT_APP_SETTINGS.quietHoursAllowCritical ? 1 : 0,
      DEFAULT_APP_SETTINGS.anomalyPctThreshold,
      DEFAULT_APP_SETTINGS.anomalyRelVolThreshold,
      now,
    );

    const wlCountRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM watchlist WHERE user_id = ?')
      .get(userId);
    if (asNumber(wlCountRow?.cnt, 0) === 0) {
      const wlStmt = db.prepare(`
        INSERT INTO watchlist (user_id, symbol, sort_order, notes, is_custom, alert_sensitivity, added_at)
        VALUES (?, ?, ?, NULL, 0, 'normal', ?)
        ON CONFLICT(user_id, symbol) DO NOTHING
      `);
      TOP_12_BELLWETHERS.forEach((sym, idx) => {
        wlStmt.run(userId, sym, idx, now);
      });
    }
  }

  private seedInitialDefaults(): void {
    const now = new Date().toISOString();
    this.withTransaction((db) => {
      // Seed default user_id ('default') app_settings and watchlist if empty
      this.seedUserDefaults(db, DEFAULT_USER_ID, now);

      // Seed default noise blocklist patterns
      const nbStmt = db.prepare(`
        INSERT INTO noise_blocklist (id, kind, pattern, reason, hit_count, created_at)
        VALUES (?, ?, ?, ?, 0, ?)
        ON CONFLICT(pattern) DO NOTHING
      `);
      for (const item of DEFAULT_NOISE_BLOCKLIST) {
        nbStmt.run(item.id, item.kind, item.pattern, item.reason, now);
      }

      // Seed official 2026-2027 macro calendar events
      const calStmt = db.prepare(`
        INSERT INTO calendar_events (
          id, kind, symbol, title, event_date, event_time_et, importance, source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          event_date = excluded.event_date,
          event_time_et = excluded.event_time_et,
          importance = excluded.importance,
          source = excluded.source,
          updated_at = excluded.updated_at
      `);
      for (const ev of MACRO_CALENDAR_EVENTS) {
        calStmt.run(
          ev.id,
          ev.kind,
          ev.symbol ?? null,
          ev.title,
          ev.eventDate,
          ev.eventTimeEt ?? null,
          ev.importance,
          ev.source,
          ev.updatedAt || now,
        );
      }
    });
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  private getDatabaseFileSizeBytes(): number {
    if (this.sqlitePath === ':memory:') {
      return 0;
    }
    try {
      const stat = fs.statSync(this.sqlitePath);
      return stat.size;
    } catch {
      return 0;
    }
  }

  async healthCheck(): Promise<StorageHealthResult> {
    const start = performance.now();
    try {
      const db = this.getDb();
      db.prepare('SELECT 1 AS ok').get();
      return {
        ok: true,
        engine: 'sqlite',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        dbSizeBytes: this.getDatabaseFileSizeBytes(),
        lastBackupAt: this.lastBackupAt,
        lastBackupFile: this.lastBackupFile,
      };
    } catch {
      return {
        ok: false,
        engine: 'sqlite',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        dbSizeBytes: this.getDatabaseFileSizeBytes(),
        lastBackupAt: this.lastBackupAt,
        lastBackupFile: this.lastBackupFile,
      };
    }
  }

  async createHotBackup(customDir?: string): Promise<HotBackupResult> {
    const db = this.getDb();
    const now = new Date();
    const dateStamp = now.toISOString().slice(0, 10);
    const createdAt = now.toISOString();

    const baseDir =
      customDir ??
      (this.sqlitePath === ':memory:'
        ? path.resolve(process.cwd(), 'data', 'backups')
        : path.join(path.dirname(this.sqlitePath), 'backups'));

    fs.mkdirSync(baseDir, { recursive: true });
    const targetFile = path.join(baseDir, `meridian-${dateStamp}.db`);
    const tmpFile = `${targetFile}.${process.pid}.${Date.now()}.tmp`;

    try {
      const escapedTmp = tmpFile.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escapedTmp}'`);

      const fd = fs.openSync(tmpFile, 'r');
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }

      fs.renameSync(tmpFile, targetFile);
    } catch (err) {
      if (fs.existsSync(tmpFile)) {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // Ignore temp cleanup failure
        }
      }
      throw err;
    }

    // Retain last 7 daily backups, pruning older ones
    try {
      const files = fs
        .readdirSync(baseDir)
        .filter((f) => /^meridian-\d{4}-\d{2}-\d{2}\.db$/.test(f))
        .sort()
        .reverse();
      for (const oldFile of files.slice(7)) {
        try {
          fs.unlinkSync(path.join(baseDir, oldFile));
        } catch {
          // Ignore individual unlink failure
        }
      }
    } catch {
      // Ignore directory cleanup error
    }

    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(targetFile).size;
    } catch {
      sizeBytes = 0;
    }

    this.lastBackupAt = createdAt;
    this.lastBackupFile = targetFile;

    return {
      filePath: targetFile,
      sizeBytes,
      createdAt,
    };
  }

  async runNightlyMaintenance(): Promise<NightlyMaintenanceResult> {
    const db = this.getDb();
    const nowMs = Date.now();
    const cutoff14d = new Date(nowMs - 14 * 86_400_000).toISOString();
    const cutoff30d = new Date(nowMs - 30 * 86_400_000).toISOString();
    const cutoff60d = new Date(nowMs - 60 * 86_400_000).toISOString();
    const cutoff90d = new Date(nowMs - 90 * 86_400_000).toISOString();
    const cutoff365d = new Date(nowMs - 365 * 86_400_000).toISOString();

    const counts = this.withTransaction((txDb) => {
      // Delete news_articles older than 60d unless linked to a CRITICAL triage record kept for 1 year
      const resArticles = txDb
        .prepare(`
          DELETE FROM news_articles
          WHERE published_at < ?
            AND NOT EXISTS (
              SELECT 1 FROM news_triage_log
              WHERE news_triage_log.article_id = news_articles.id
                AND news_triage_log.severity = 'CRITICAL'
                AND news_triage_log.created_at >= ?
            )
        `)
        .run(cutoff60d, cutoff365d);

      const resAlerts = txDb
        .prepare('DELETE FROM alert_events WHERE triggered_at < ?')
        .run(cutoff90d);

      const resNoise = txDb
        .prepare(
          "DELETE FROM news_triage_log WHERE severity IN ('NOISE', 'LOW') AND created_at < ?",
        )
        .run(cutoff14d);

      const resFx = txDb
        .prepare('DELETE FROM fx_rates WHERE updated_at < ?')
        .run(cutoff365d);

      const resQuota = txDb
        .prepare('DELETE FROM gemini_quota_usage WHERE created_at < ?')
        .run(cutoff30d);

      txDb
        .prepare('DELETE FROM user_sessions WHERE expires_at <= ?')
        .run(new Date(nowMs).toISOString());

      const prunedActivityLogs = this.pruneActivityLogsSync(
        txDb,
        this.activityLogMaxRows,
        this.activityLogRetentionDays,
      );

      return {
        prunedArticles: Number(resArticles.changes ?? 0),
        prunedAlerts: Number(resAlerts.changes ?? 0),
        prunedTriageNoise: Number(resNoise.changes ?? 0),
        prunedFxRates: Number(resFx.changes ?? 0),
        prunedQuotaRows: Number(resQuota.changes ?? 0),
        prunedActivityLogs,
      };
    });

    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.exec('PRAGMA optimize;');
    } catch {
      // Ignore pragma errors on in-memory DB
    }

    let backupFile: string | null = null;
    if (this.sqlitePath !== ':memory:') {
      try {
        const backup = await this.createHotBackup();
        backupFile = backup.filePath;
      } catch {
        backupFile = null;
      }
    }

    return {
      ...counts,
      backupFile,
    };
  }

  // ==========================================================================
  // Tickers & Market Data
  // ==========================================================================

  private mapCompanyRow(r: Record<string, unknown>): CompanyProfile {
    const symbol = normalizeTickerSymbol(asString(r.symbol));
    return {
      symbol,
      name: asString(r.name),
      sector: asString(r.sector),
      industry: asString(r.industry),
      cik: asString(r.cik),
      description: asString(r.description),
      aliases: parseJson<string[]>(r.aliases, []),
      baselinePrice: asNumber(r.baseline_price),
      marketCapBillions: asNullableNumber(r.market_cap_billions),
      peRatio: asNullableNumber(r.pe_ratio),
      dividendYield: asNumber(r.dividend_yield),
      fiftyTwoWeekLow: asNumber(r.fifty_two_week_low),
      fiftyTwoWeekHigh: asNumber(r.fifty_two_week_high),
      nextEarningsDate: asNullableString(r.next_earnings_date),
      ...(r.exchange ? { exchange: asString(r.exchange) } : {}),
      currency: (asString(r.currency, 'USD') === 'CAD' ? 'CAD' : 'USD') as
        | 'USD'
        | 'CAD',
      isCustom: asBool(r.is_custom),
      isTop12: (TOP_12_BELLWETHERS as readonly string[]).includes(symbol),
      ...(r.logo_url ? { logoUrl: asString(r.logo_url) } : {}),
      ...(asBool(r.is_benchmark) ? { isBenchmark: true } : {}),
    };
  }

  async upsertTickers(tickers: readonly CompanyProfile[]): Promise<void> {
    if (tickers.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO companies (
          symbol, name, sector, industry, cik, description, aliases,
          baseline_price, market_cap_billions, pe_ratio, dividend_yield,
          fifty_two_week_low, fifty_two_week_high, next_earnings_date,
          exchange, currency, is_custom, logo_url, is_benchmark, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol) DO UPDATE SET
          name = excluded.name,
          sector = excluded.sector,
          industry = excluded.industry,
          cik = excluded.cik,
          description = excluded.description,
          aliases = excluded.aliases,
          baseline_price = excluded.baseline_price,
          market_cap_billions = excluded.market_cap_billions,
          pe_ratio = excluded.pe_ratio,
          dividend_yield = excluded.dividend_yield,
          fifty_two_week_low = excluded.fifty_two_week_low,
          fifty_two_week_high = excluded.fifty_two_week_high,
          next_earnings_date = COALESCE(excluded.next_earnings_date, companies.next_earnings_date),
          exchange = COALESCE(excluded.exchange, companies.exchange),
          currency = excluded.currency,
          is_custom = excluded.is_custom,
          logo_url = COALESCE(excluded.logo_url, companies.logo_url),
          is_benchmark = excluded.is_benchmark,
          updated_at = excluded.updated_at
      `);
      const now = new Date().toISOString();
      for (const t of tickers) {
        const canonical = normalizeTickerSymbol(t.symbol);
        stmt.run(
          canonical,
          t.name,
          t.sector,
          t.industry,
          t.cik ?? '',
          t.description ?? '',
          JSON.stringify(t.aliases ?? []),
          t.baselinePrice ?? 0,
          t.marketCapBillions ?? null,
          t.peRatio ?? null,
          t.dividendYield ?? 0,
          t.fiftyTwoWeekLow ?? 0,
          t.fiftyTwoWeekHigh ?? 0,
          t.nextEarningsDate ?? null,
          t.exchange ?? null,
          t.currency ?? (canonical.endsWith('.TO') ? 'CAD' : 'USD'),
          t.isCustom ? 1 : 0,
          t.logoUrl ?? null,
          t.isBenchmark ? 1 : 0,
          now,
        );
      }
    });
  }

  async getTicker(symbol: string): Promise<CompanyProfile | null> {
    const db = this.getDb();
    const canonical = normalizeTickerSymbol(symbol);
    const row = db
      .prepare('SELECT * FROM companies WHERE symbol = ?')
      .get(canonical);
    return row ? this.mapCompanyRow(row) : null;
  }

  async getTickers(): Promise<CompanyProfile[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM companies ORDER BY is_benchmark ASC, market_cap_billions DESC',
      )
      .all();
    return rows.map((r) => this.mapCompanyRow(r));
  }

  /**
   * Batch UPSERT quotes inside a single transaction, writing ONLY rows whose
   * price, volume, or staleness actually changed to minimize SSD/flash wear on the broken laptop.
   */
  async upsertQuotes(quotes: readonly Quote[]): Promise<number> {
    if (quotes.length === 0) return 0;
    return this.withTransaction((db) => {
      const selectExisting = db.prepare(
        'SELECT price_usd, volume, updated_at, is_stale FROM quotes WHERE symbol = ?',
      );
      const stmt = db.prepare(`
        INSERT INTO quotes (
          symbol, name, price_usd, price_cad, change_usd, change_cad, change_pct,
          previous_close_usd, open_usd, high_usd, low_usd, volume, avg_volume,
          market_cap_billions, fx_rate, currency, native_price, provenance,
          is_stale, source, sparkline, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol) DO UPDATE SET
          name = COALESCE(excluded.name, quotes.name),
          price_usd = excluded.price_usd,
          price_cad = excluded.price_cad,
          change_usd = excluded.change_usd,
          change_cad = excluded.change_cad,
          change_pct = excluded.change_pct,
          previous_close_usd = excluded.previous_close_usd,
          open_usd = excluded.open_usd,
          high_usd = excluded.high_usd,
          low_usd = excluded.low_usd,
          volume = excluded.volume,
          avg_volume = COALESCE(excluded.avg_volume, quotes.avg_volume),
          market_cap_billions = COALESCE(excluded.market_cap_billions, quotes.market_cap_billions),
          fx_rate = excluded.fx_rate,
          currency = excluded.currency,
          native_price = COALESCE(excluded.native_price, quotes.native_price),
          provenance = excluded.provenance,
          is_stale = excluded.is_stale,
          source = excluded.source,
          sparkline = COALESCE(excluded.sparkline, quotes.sparkline),
          updated_at = excluded.updated_at
      `);

      let changedCount = 0;
      for (const q of quotes) {
        const canonical = normalizeTickerSymbol(q.symbol);
        const existing = selectExisting.get(canonical);
        if (existing) {
          const samePrice =
            Math.abs(asNumber(existing.price_usd) - q.priceUsd) < 1e-6;
          const sameVol = asNumber(existing.volume) === Math.round(q.volume);
          const sameStale = asBool(existing.is_stale) === Boolean(q.isStale);
          const sameTime = asString(existing.updated_at) === q.updatedAt;
          if (samePrice && sameVol && sameStale && sameTime) {
            continue;
          }
        }

        stmt.run(
          canonical,
          q.name ?? null,
          q.priceUsd,
          q.priceCad ?? null,
          q.changeUsd,
          q.changeCad ?? null,
          q.changePct,
          q.previousCloseUsd,
          q.openUsd,
          q.highUsd,
          q.lowUsd,
          Math.round(q.volume),
          q.avgVolume != null ? Math.round(q.avgVolume) : null,
          q.marketCapBillions ?? null,
          q.fxRate ?? null,
          q.currency ?? 'USD',
          q.nativePrice ?? null,
          q.provenance ?? (q.isStale ? 'cached' : 'live'),
          q.isStale ? 1 : 0,
          q.source,
          q.sparkline ? JSON.stringify(q.sparkline) : null,
          q.updatedAt,
        );
        changedCount += 1;
      }
      return changedCount;
    });
  }

  private mapQuoteRow(r: Record<string, unknown>): Quote {
    const updatedAt = asString(r.updated_at);
    const isStale = asBool(r.is_stale);
    const rawProv = asString(r.provenance, isStale ? 'cached' : 'live');
    const provenance: DataProvenance =
      rawProv === 'live' || rawProv === 'cached' || rawProv === 'unavailable'
        ? rawProv
        : isStale
          ? 'cached'
          : 'live';

    return {
      symbol: normalizeTickerSymbol(asString(r.symbol)),
      ...(r.name ? { name: asString(r.name) } : {}),
      priceUsd: asNumber(r.price_usd),
      priceCad: asNullableNumber(r.price_cad),
      changeUsd: asNumber(r.change_usd),
      changeCad: asNullableNumber(r.change_cad),
      changePct: asNumber(r.change_pct),
      previousCloseUsd: asNumber(r.previous_close_usd),
      openUsd: asNumber(r.open_usd),
      highUsd: asNumber(r.high_usd),
      lowUsd: asNumber(r.low_usd),
      volume: asNumber(r.volume),
      ...(r.avg_volume != null ? { avgVolume: asNumber(r.avg_volume) } : {}),
      ...(r.market_cap_billions != null
        ? { marketCapBillions: asNumber(r.market_cap_billions) }
        : {}),
      fxRate: asNullableNumber(r.fx_rate),
      currency: asString(r.currency, 'USD') === 'CAD' ? 'CAD' : 'USD',
      ...(r.native_price != null
        ? { nativePrice: asNumber(r.native_price) }
        : {}),
      updatedAt,
      asOf: updatedAt,
      provenance,
      isStale,
      source: asString(r.source),
      ...(r.sparkline
        ? { sparkline: parseJson<number[]>(r.sparkline, []) }
        : {}),
    };
  }

  async getQuote(symbol: string): Promise<Quote | null> {
    const db = this.getDb();
    const canonical = normalizeTickerSymbol(symbol);
    const row = db
      .prepare('SELECT * FROM quotes WHERE symbol = ?')
      .get(canonical);
    return row ? this.mapQuoteRow(row) : null;
  }

  async getAllQuotes(): Promise<Quote[]> {
    const db = this.getDb();
    const rows = db.prepare('SELECT * FROM quotes ORDER BY symbol ASC').all();
    return rows.map((r) => this.mapQuoteRow(r));
  }

  async upsertFxRate(fx: FxRate): Promise<void> {
    if (
      typeof fx.rate !== 'number' ||
      !Number.isFinite(fx.rate) ||
      fx.rate <= 0
    ) {
      return;
    }
    const db = this.getDb();
    const latest = await this.getLatestFxRate();
    if (
      latest &&
      latest.rate !== null &&
      Math.abs(latest.rate - fx.rate) < 1e-6 &&
      latest.isStale === fx.isStale &&
      latest.source === fx.source
    ) {
      return;
    }
    db.prepare(
      `INSERT INTO fx_rates (pair, base, quote, rate, source, provenance, is_stale, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      fx.pair,
      fx.base,
      fx.quote,
      fx.rate,
      fx.source,
      fx.provenance ?? (fx.isStale ? 'cached' : 'live'),
      fx.isStale ? 1 : 0,
      fx.updatedAt,
    );
  }

  async getLatestFxRate(): Promise<FxRate | null> {
    const db = this.getDb();
    const row = db
      .prepare(
        'SELECT * FROM fx_rates ORDER BY updated_at DESC, id DESC LIMIT 1',
      )
      .get();
    if (!row) return null;
    const updatedAt = asString(row.updated_at);
    const isStale = asBool(row.is_stale);
    const rawProv = asString(row.provenance, isStale ? 'cached' : 'live');
    const provenance: DataProvenance =
      rawProv === 'live' || rawProv === 'cached' || rawProv === 'unavailable'
        ? rawProv
        : isStale
          ? 'cached'
          : 'live';
    return {
      pair: asString(row.pair, 'USD/CAD'),
      base: 'USD',
      quote: 'CAD',
      rate: asNullableNumber(row.rate),
      updatedAt,
      asOf: updatedAt,
      provenance,
      source: asString(row.source),
      isStale,
    };
  }

  async upsertOhlcvBars(
    symbol: string,
    bars: readonly OhlcvBar[],
    dataSource = 'yahoo',
  ): Promise<void> {
    if (bars.length === 0) return;
    const canonical = normalizeTickerSymbol(symbol);
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO ohlcv_daily (symbol, date, timestamp, open, high, low, close, volume, data_source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, date) DO UPDATE SET
          timestamp = excluded.timestamp,
          open = excluded.open,
          high = excluded.high,
          low = excluded.low,
          close = excluded.close,
          volume = excluded.volume,
          data_source = excluded.data_source
      `);
      for (const b of bars) {
        stmt.run(
          canonical,
          b.date,
          Math.round(b.timestamp),
          b.open,
          b.high,
          b.low,
          b.close,
          Math.round(b.volume),
          b.dataSource ?? dataSource,
        );
      }
    });
  }

  async getOhlcvBars(
    symbol: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<OhlcvBar[]> {
    const db = this.getDb();
    const canonical = normalizeTickerSymbol(symbol);
    const clauses: string[] = ['symbol = ?'];
    const params: SQLInputValue[] = [canonical];
    if (fromDate) {
      clauses.push('date >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      clauses.push('date <= ?');
      params.push(toDate);
    }
    const rows = db
      .prepare(
        `SELECT date, timestamp, open, high, low, close, volume, data_source
         FROM ohlcv_daily
         WHERE ${clauses.join(' AND ')}
         ORDER BY date ASC`,
      )
      .all(...params);
    return rows.map((r) => ({
      date: asString(r.date),
      timestamp: asNumber(r.timestamp),
      open: asNumber(r.open),
      high: asNumber(r.high),
      low: asNumber(r.low),
      close: asNumber(r.close),
      volume: asNumber(r.volume),
      dataSource: asString(r.data_source, 'yahoo'),
    }));
  }

  async getRecentOhlcvCloses(
    symbols: readonly string[],
    limit = 20,
  ): Promise<Record<string, number[]>> {
    const db = this.getDb();
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const stmt = db.prepare(
      `SELECT close
       FROM ohlcv_daily
       WHERE symbol = ?
       ORDER BY date DESC
       LIMIT ?`,
    );
    const out: Record<string, number[]> = {};
    for (const rawSym of symbols) {
      const canonical = normalizeTickerSymbol(rawSym);
      if (!canonical || canonical in out) continue;
      const rows = stmt.all(canonical, safeLimit);
      if (rows.length > 0) {
        out[canonical] = rows.map((r) => asNumber(r.close)).reverse();
      }
    }
    return out;
  }

  async purgeNonYahooOhlcvBars(): Promise<number> {
    const db = this.getDb();
    const res = db
      .prepare(
        "DELETE FROM ohlcv_daily WHERE data_source NOT IN ('yahoo', 'finnhub')",
      )
      .run();
    return Number(res.changes ?? 0);
  }

  async upsertMacroQuotes(quotes: readonly MacroQuote[]): Promise<void> {
    if (quotes.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO macro_quotes (
          symbol, label, category, price, change, change_pct, unit, provenance, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol) DO UPDATE SET
          label = excluded.label,
          category = excluded.category,
          price = excluded.price,
          change = excluded.change,
          change_pct = excluded.change_pct,
          unit = excluded.unit,
          provenance = excluded.provenance,
          updated_at = excluded.updated_at
      `);
      for (const q of quotes) {
        stmt.run(
          q.symbol.trim().toUpperCase(),
          q.label,
          q.category,
          q.price,
          q.change,
          q.changePct,
          q.unit,
          q.provenance,
          q.updatedAt,
        );
      }
    });
  }

  async getMacroQuotes(): Promise<MacroQuote[]> {
    const db = this.getDb();
    const rows = db.prepare('SELECT * FROM macro_quotes').all();
    return rows.map((r) => {
      const updatedAt = asString(r.updated_at);
      return {
        symbol: asString(r.symbol),
        label: asString(r.label),
        category: asString(r.category, 'index') as MacroCategory,
        price: asNumber(r.price),
        change: asNumber(r.change),
        changePct: asNumber(r.change_pct),
        unit: asString(r.unit, 'pts') as MacroUnit,
        provenance: asString(r.provenance, 'live') as DataProvenance,
        asOf: updatedAt,
        updatedAt,
      };
    });
  }

  // ==========================================================================
  // News, Sentiment, Triage & ETag Cache
  // ==========================================================================

  async upsertNewsArticles(articles: readonly NewsArticle[]): Promise<number> {
    if (articles.length === 0) return 0;
    return this.withTransaction((db) => {
      const checkStmt = db.prepare('SELECT 1 FROM news_articles WHERE id = ?');
      const upsertStmt = db.prepare(`
        INSERT INTO news_articles (
          id, title, snippet, url, source, published_at, tickers, matched_entities,
          sentiment, sentiment_score, sentiment_confidence, impact_tag,
          cluster_id, is_investor_news, image_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          cluster_id = COALESCE(excluded.cluster_id, news_articles.cluster_id),
          tickers = excluded.tickers,
          matched_entities = excluded.matched_entities,
          sentiment = excluded.sentiment,
          sentiment_score = excluded.sentiment_score,
          sentiment_confidence = excluded.sentiment_confidence,
          impact_tag = excluded.impact_tag,
          is_investor_news = excluded.is_investor_news
      `);

      const now = new Date().toISOString();
      let insertedCount = 0;

      for (const a of articles) {
        const exists = checkStmt.get(a.id);
        if (!exists) {
          insertedCount += 1;
        }
        upsertStmt.run(
          a.id,
          a.title,
          a.snippet,
          a.url,
          a.source,
          a.publishedAt,
          JSON.stringify(a.tickers.map((t) => normalizeTickerSymbol(t))),
          JSON.stringify(a.matchedEntities ?? []),
          a.sentiment,
          a.sentimentScore,
          a.sentimentConfidence,
          a.impactTag,
          a.clusterId ?? null,
          a.isInvestorNews ? 1 : 0,
          a.imageUrl ?? null,
          now,
        );
      }

      return insertedCount;
    });
  }

  private mapNewsArticleRow(r: Record<string, unknown>): NewsArticle {
    const publishedAt = asString(r.published_at);
    return {
      id: asString(r.id),
      title: asString(r.title),
      snippet: asString(r.snippet),
      url: asString(r.url),
      source: asString(r.source),
      publishedAt,
      tickers: parseJson<string[]>(r.tickers, []),
      matchedEntities: parseJson<string[]>(r.matched_entities, []),
      sentiment: asString(r.sentiment, 'neutral') as SentimentLabel,
      sentimentScore: asNumber(r.sentiment_score),
      sentimentConfidence: asNumber(r.sentiment_confidence),
      impactTag: asString(r.impact_tag, 'Macro') as ImpactTag,
      ...(r.cluster_id ? { clusterId: asString(r.cluster_id) } : {}),
      isInvestorNews: asBool(r.is_investor_news),
      imageUrl: asNullableString(r.image_url),
      provenance: 'live',
      asOf: publishedAt,
    };
  }

  async getNewsArticleById(id: string): Promise<NewsArticle | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM news_articles WHERE id = ?')
      .get(id);
    return row ? this.mapNewsArticleRow(row) : null;
  }

  async getNewsArticlesByClusterId(clusterId: string): Promise<NewsArticle[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM news_articles WHERE cluster_id = ? ORDER BY published_at DESC LIMIT 50',
      )
      .all(clusterId);
    return rows.map((r) => this.mapNewsArticleRow(r));
  }

  async getNewsArticles(filters?: {
    symbol?: string;
    source?: string;
    sentiment?: SentimentLabel;
    impactTag?: ImpactTag;
    isInvestorNews?: boolean;
    sinceIso?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ articles: NewsArticle[]; total: number }> {
    const db = this.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (filters?.symbol) {
      clauses.push(
        `EXISTS (SELECT 1 FROM json_each(news_articles.tickers) WHERE UPPER(json_each.value) = ?)`,
      );
      params.push(normalizeTickerSymbol(filters.symbol));
    }
    if (filters?.source) {
      clauses.push('LOWER(source) = LOWER(?)');
      params.push(filters.source.trim());
    }
    if (filters?.sentiment) {
      clauses.push('sentiment = ?');
      params.push(filters.sentiment);
    }
    if (filters?.impactTag) {
      clauses.push('impact_tag = ?');
      params.push(filters.impactTag);
    }
    if (filters?.isInvestorNews !== undefined) {
      clauses.push('is_investor_news = ?');
      params.push(filters.isInvestorNews ? 1 : 0);
    }
    if (filters?.sinceIso) {
      clauses.push('published_at > ?');
      params.push(filters.sinceIso);
    }

    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM news_articles ${whereClause}`)
      .get(...params);
    const total = asNumber(countRow?.cnt, 0);

    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 1000));
    const offset = Math.max(0, filters?.offset ?? 0);

    const rows = db
      .prepare(
        `SELECT * FROM news_articles ${whereClause}
         ORDER BY published_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    const articles: NewsArticle[] = rows.map((r) => this.mapNewsArticleRow(r));

    return { articles, total };
  }

  async saveSentimentSnapshot(snapshot: SentimentResponse): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO sentiment_snapshots (symbol, payload, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
    ).run(
      normalizeTickerSymbol(snapshot.symbol),
      JSON.stringify(snapshot),
      snapshot.updatedAt,
    );
  }

  async getSentimentSnapshot(
    symbol: string,
  ): Promise<SentimentResponse | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT payload FROM sentiment_snapshots WHERE symbol = ?')
      .get(normalizeTickerSymbol(symbol));
    if (!row) return null;
    return parseJson<SentimentResponse | null>(row.payload, null);
  }

  private mapTriageRow(r: Record<string, unknown>): NewsTriageRecord {
    const stageNum = asNumber(r.stage_reached, 1);
    const stageReached: 0 | 1 | 2 | 3 =
      stageNum === 0 || stageNum === 1 || stageNum === 2 || stageNum === 3
        ? stageNum
        : 1;
    const rawFeedback = asNullableString(r.user_feedback);
    const userFeedback: TriageUserFeedback | null =
      rawFeedback === 'useful' ||
      rawFeedback === 'false_alarm' ||
      rawFeedback === 'muted'
        ? rawFeedback
        : null;

    return {
      id: asString(r.id),
      clusterKey: asString(r.cluster_key),
      articleId: asString(r.article_id),
      headline: asString(r.headline),
      source: asString(r.source),
      url: asString(r.url),
      analysisStatus: asString(
        r.analysis_status,
        'complete',
      ) as AnalysisStatus,
      stageReached,
      localScore: asNumber(r.local_score),
      severity: asString(r.severity, 'LOW') as CriticalSeverity,
      relevancyScore: asNumber(r.relevancy_score),
      surpriseFactor: asString(
        r.surprise_factor,
        'unknown',
      ) as SurpriseFactor,
      timeHorizon: asString(r.time_horizon, 'unknown') as TimeHorizon,
      sourceCount: asNumber(r.source_count, 1),
      catalystType: asString(
        r.catalyst_type,
        'general_news',
      ) as CatalystType,
      impactDirection: asString(
        r.impact_direction,
        'uncertain',
      ) as ImpactDirection,
      confidence: asNumber(r.confidence, 0.5),
      affectedTickers: parseJson<string[]>(r.affected_tickers, []),
      matchedEntities: parseJson<string[]>(r.matched_entities, []),
      whyItMatters: asNullableString(r.why_it_matters),
      priceContext: parseJson<TriagePriceContext | null>(
        r.price_context_json,
        null,
      ),
      modelUsed: asNullableString(r.model_used),
      dispatchedToDiscord: asBool(r.dispatched_to_discord),
      userFeedback,
      createdAt: asString(r.created_at),
    };
  }

  async upsertTriageRecord(record: NewsTriageRecord): Promise<void> {
    const db = this.getDb();
    db.prepare(`
      INSERT INTO news_triage_log (
        id, cluster_key, article_id, headline, source, url,
        analysis_status, stage_reached, local_score, severity,
        relevancy_score, surprise_factor, time_horizon, source_count,
        catalyst_type, impact_direction, confidence, affected_tickers,
        matched_entities, why_it_matters, price_context_json, model_used,
        dispatched_to_discord, user_feedback, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        analysis_status = excluded.analysis_status,
        stage_reached = excluded.stage_reached,
        local_score = excluded.local_score,
        severity = excluded.severity,
        relevancy_score = excluded.relevancy_score,
        surprise_factor = excluded.surprise_factor,
        time_horizon = excluded.time_horizon,
        source_count = excluded.source_count,
        catalyst_type = excluded.catalyst_type,
        impact_direction = excluded.impact_direction,
        confidence = excluded.confidence,
        affected_tickers = excluded.affected_tickers,
        matched_entities = excluded.matched_entities,
        why_it_matters = COALESCE(excluded.why_it_matters, news_triage_log.why_it_matters),
        price_context_json = COALESCE(excluded.price_context_json, news_triage_log.price_context_json),
        model_used = COALESCE(excluded.model_used, news_triage_log.model_used),
        dispatched_to_discord = MAX(news_triage_log.dispatched_to_discord, excluded.dispatched_to_discord),
        user_feedback = COALESCE(excluded.user_feedback, news_triage_log.user_feedback)
    `).run(
      record.id,
      record.clusterKey,
      record.articleId,
      record.headline,
      record.source,
      record.url,
      record.analysisStatus,
      record.stageReached,
      Math.round(record.localScore),
      record.severity,
      Math.round(record.relevancyScore),
      record.surpriseFactor,
      record.timeHorizon,
      Math.max(1, Math.round(record.sourceCount)),
      record.catalystType,
      record.impactDirection,
      record.confidence,
      JSON.stringify(record.affectedTickers.map((t) => normalizeTickerSymbol(t))),
      JSON.stringify(record.matchedEntities),
      record.whyItMatters ?? null,
      record.priceContext ? JSON.stringify(record.priceContext) : null,
      record.modelUsed ?? null,
      record.dispatchedToDiscord ? 1 : 0,
      record.userFeedback ?? null,
      record.createdAt,
    );
  }

  async getTriageRecordById(id: string): Promise<NewsTriageRecord | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM news_triage_log WHERE id = ?')
      .get(id);
    return row ? this.mapTriageRow(row) : null;
  }

  async reconcileStalePendingTriageRows(): Promise<number> {
    const db = this.getDb();
    const res = db
      .prepare(
        `UPDATE news_triage_log
         SET analysis_status = 'failed',
             why_it_matters = COALESCE(
               why_it_matters,
               'Analysis interrupted by server restart — heuristic score retained.'
             ),
             model_used = COALESCE(model_used, 'heuristic')
         WHERE analysis_status = 'pending'`,
      )
      .run();
    return Number(res.changes ?? 0);
  }

  async getTriageFeed(filters?: {
    severity?: CriticalSeverity | CriticalSeverity[];
    symbol?: string;
    symbols?: string[];
    catalystType?: CatalystType;
    analysisStatus?: AnalysisStatus;
    sinceIso?: string;
    limit?: number;
  }): Promise<NewsTriageRecord[]> {
    const db = this.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (filters?.severity) {
      const list = Array.isArray(filters.severity)
        ? filters.severity
        : [filters.severity];
      if (list.length > 0) {
        clauses.push(`severity IN (${list.map(() => '?').join(', ')})`);
        params.push(...list);
      }
    }
    if (filters?.symbol) {
      clauses.push(
        `EXISTS (SELECT 1 FROM json_each(news_triage_log.affected_tickers) WHERE UPPER(json_each.value) = ?)`,
      );
      params.push(normalizeTickerSymbol(filters.symbol));
    }
    if (filters?.symbols && filters.symbols.length > 0) {
      const cleanSyms = filters.symbols.map((s) => normalizeTickerSymbol(s));
      clauses.push(
        `EXISTS (SELECT 1 FROM json_each(news_triage_log.affected_tickers) WHERE UPPER(json_each.value) IN (${cleanSyms.map(() => '?').join(', ')}))`,
      );
      params.push(...cleanSyms);
    }
    if (filters?.catalystType) {
      clauses.push('catalyst_type = ?');
      params.push(filters.catalystType);
    }
    if (filters?.analysisStatus) {
      clauses.push('analysis_status = ?');
      params.push(filters.analysisStatus);
    }
    if (filters?.sinceIso) {
      clauses.push('created_at >= ?');
      params.push(filters.sinceIso);
    }

    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 500));

    const rows = db
      .prepare(
        `SELECT * FROM news_triage_log ${whereClause}
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(...params, limit);

    return rows.map((r) => this.mapTriageRow(r));
  }

  async updateTriageFeedback(
    id: string,
    feedback: TriageUserFeedback | null,
  ): Promise<NewsTriageRecord | null> {
    const db = this.getDb();
    db.prepare(
      'UPDATE news_triage_log SET user_feedback = ? WHERE id = ?',
    ).run(feedback, id);
    return this.getTriageRecordById(id);
  }

  async getAlertCooldown(
    clusterKey: string,
  ): Promise<AlertCooldownRecord | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM alert_cooldowns WHERE cluster_key = ?')
      .get(clusterKey);
    if (!row) return null;
    return {
      clusterKey: asString(row.cluster_key),
      lastSeverity: asString(row.last_severity, 'HIGH') as CriticalSeverity,
      lastSentAt: asString(row.last_sent_at),
      mutedUntil: asNullableString(row.muted_until),
      sourceCount: asNumber(row.source_count, 1),
    };
  }

  async upsertAlertCooldown(record: AlertCooldownRecord): Promise<void> {
    const db = this.getDb();
    db.prepare(`
      INSERT INTO alert_cooldowns (cluster_key, last_severity, last_sent_at, muted_until, source_count)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(cluster_key) DO UPDATE SET
        last_severity = excluded.last_severity,
        last_sent_at = excluded.last_sent_at,
        muted_until = COALESCE(excluded.muted_until, alert_cooldowns.muted_until),
        source_count = excluded.source_count
    `).run(
      record.clusterKey,
      record.lastSeverity,
      record.lastSentAt,
      record.mutedUntil ?? null,
      Math.max(1, Math.round(record.sourceCount)),
    );
  }

  async getFeedEtag(feedUrl: string): Promise<FeedEtagRecord | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM feed_etag_cache WHERE feed_url = ?')
      .get(feedUrl);
    if (!row) return null;
    return {
      feedUrl: asString(row.feed_url),
      etag: asNullableString(row.etag),
      lastModified: asNullableString(row.last_modified),
      lastCheckedAt: asString(row.last_checked_at),
      consecutiveErrors: asNumber(row.consecutive_errors, 0),
    };
  }

  async upsertFeedEtag(record: FeedEtagRecord): Promise<void> {
    const db = this.getDb();
    db.prepare(`
      INSERT INTO feed_etag_cache (feed_url, etag, last_modified, last_checked_at, consecutive_errors)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(feed_url) DO UPDATE SET
        etag = COALESCE(excluded.etag, feed_etag_cache.etag),
        last_modified = COALESCE(excluded.last_modified, feed_etag_cache.last_modified),
        last_checked_at = excluded.last_checked_at,
        consecutive_errors = excluded.consecutive_errors
    `).run(
      record.feedUrl,
      record.etag ?? null,
      record.lastModified ?? null,
      record.lastCheckedAt,
      Math.max(0, Math.round(record.consecutiveErrors)),
    );
  }

  // ==========================================================================
  // Smart Money (SEC 8-K, Form 4, 13F — Zero Congress)
  // ==========================================================================

  async upsertFunds(funds: readonly FundProfile[]): Promise<void> {
    if (funds.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO funds (id, name, cik, manager, aum_billions, strategy, description)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          cik = excluded.cik,
          manager = excluded.manager,
          aum_billions = excluded.aum_billions,
          strategy = excluded.strategy,
          description = excluded.description
      `);
      for (const f of funds) {
        stmt.run(
          f.id,
          f.name,
          f.cik,
          f.manager,
          f.aumBillions,
          f.strategy,
          f.description,
        );
      }
    });
  }

  async getFunds(): Promise<FundProfile[]> {
    const db = this.getDb();
    const rows = db
      .prepare('SELECT * FROM funds ORDER BY aum_billions DESC')
      .all();
    return rows.map((r) => ({
      id: asString(r.id),
      name: asString(r.name),
      cik: asString(r.cik),
      manager: asString(r.manager),
      aumBillions: asNumber(r.aum_billions),
      strategy: asString(r.strategy),
      description: asString(r.description),
    }));
  }

  async upsertInstitutionalHoldings(
    holdings: readonly InstitutionalHolding[],
  ): Promise<void> {
    if (holdings.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO institutional_holdings (
          id, fund_id, fund_name, fund_cik, symbol, company_name, action,
          shares, shares_change, shares_change_pct, value_usd_thousands,
          value_usd, portfolio_pct, report_period, filing_date, filing_type, edgar_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          action = excluded.action,
          shares = excluded.shares,
          shares_change = excluded.shares_change,
          shares_change_pct = excluded.shares_change_pct,
          value_usd_thousands = excluded.value_usd_thousands,
          value_usd = excluded.value_usd,
          portfolio_pct = excluded.portfolio_pct,
          report_period = excluded.report_period,
          filing_date = excluded.filing_date,
          filing_type = excluded.filing_type,
          edgar_url = excluded.edgar_url
      `);
      for (const h of holdings) {
        stmt.run(
          h.id,
          h.fundId,
          h.fundName,
          h.fundCik,
          normalizeTickerSymbol(h.symbol),
          h.companyName ?? null,
          h.action,
          Math.round(h.shares),
          Math.round(h.sharesChange),
          h.sharesChangePct,
          h.valueUsdThousands,
          h.valueUsd,
          h.portfolioPct,
          h.reportPeriod,
          h.filingDate,
          h.filingType,
          h.edgarUrl ?? null,
        );
      }
    });
  }

  private mapHoldingRow(r: Record<string, unknown>): InstitutionalHolding {
    const filingDate = asString(r.filing_date);
    return {
      id: asString(r.id),
      fundId: asString(r.fund_id),
      fundName: asString(r.fund_name),
      fundCik: asString(r.fund_cik),
      symbol: normalizeTickerSymbol(asString(r.symbol)),
      ...(r.company_name ? { companyName: asString(r.company_name) } : {}),
      action: asString(r.action) as InstitutionalHolding['action'],
      shares: asNumber(r.shares),
      sharesChange: asNumber(r.shares_change),
      sharesChangePct: asNumber(r.shares_change_pct),
      valueUsdThousands: asNumber(r.value_usd_thousands),
      valueUsd: asNumber(r.value_usd),
      portfolioPct: asNumber(r.portfolio_pct),
      reportPeriod: asString(r.report_period),
      filingDate,
      filingType: asString(
        r.filing_type,
      ) as InstitutionalHolding['filingType'],
      ...(r.edgar_url ? { edgarUrl: asString(r.edgar_url) } : {}),
      provenance: 'live',
      asOf: filingDate,
    };
  }

  async getInstitutionalHoldingsBySymbol(
    symbol: string,
  ): Promise<InstitutionalHolding[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM institutional_holdings WHERE symbol = ? ORDER BY value_usd DESC',
      )
      .all(normalizeTickerSymbol(symbol));
    return rows.map((r) => this.mapHoldingRow(r));
  }

  async getInstitutionalHoldingsByFund(
    fundId: string,
  ): Promise<InstitutionalHolding[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM institutional_holdings WHERE fund_id = ? ORDER BY portfolio_pct DESC, value_usd DESC',
      )
      .all(fundId);
    return rows.map((r) => this.mapHoldingRow(r));
  }

  async getInstitutionalHoldingsByFunds(
    fundIds: readonly string[],
    limit = 2500,
  ): Promise<InstitutionalHolding[]> {
    const cleanIds = Array.from(
      new Set(fundIds.map((id) => id.trim()).filter(Boolean)),
    );
    if (cleanIds.length === 0) return [];
    const db = this.getDb();
    const safeLimit = Math.max(1, Math.min(10_000, Math.round(limit)));
    const placeholders = cleanIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT * FROM institutional_holdings
         WHERE fund_id IN (${placeholders})
         ORDER BY fund_id ASC, portfolio_pct DESC, value_usd DESC
         LIMIT ?`,
      )
      .all(...cleanIds, safeLimit);
    return rows.map((r) => this.mapHoldingRow(r));
  }

  async upsertInsiderTrades(trades: readonly InsiderTrade[]): Promise<void> {
    if (trades.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO insider_trades (
          id, symbol, insider_name, role, transaction_type, shares, price_usd,
          total_value_usd, shares_owned_after, transaction_date, filing_date,
          form_type, is_notable, notable_reason, edgar_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          is_notable = excluded.is_notable,
          notable_reason = excluded.notable_reason,
          shares_owned_after = COALESCE(excluded.shares_owned_after, insider_trades.shares_owned_after)
      `);
      for (const t of trades) {
        stmt.run(
          t.id,
          normalizeTickerSymbol(t.symbol),
          t.insiderName,
          t.role,
          t.transactionType,
          Math.round(t.shares),
          t.priceUsd,
          t.totalValueUsd,
          t.sharesOwnedAfter != null ? Math.round(t.sharesOwnedAfter) : null,
          t.transactionDate,
          t.filingDate,
          t.formType,
          t.isNotable ? 1 : 0,
          t.notableReason ?? null,
          t.edgarUrl ?? null,
        );
      }
    });
  }

  async getInsiderTrades(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]> {
    const db = this.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filters?.symbol) {
      clauses.push('symbol = ?');
      params.push(normalizeTickerSymbol(filters.symbol));
    }
    if (filters?.notableOnly) {
      clauses.push('is_notable = 1');
    }
    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 1000));
    const rows = db
      .prepare(
        `SELECT * FROM insider_trades ${whereClause}
         ORDER BY transaction_date DESC, filing_date DESC
         LIMIT ?`,
      )
      .all(...params, limit);
    return rows.map((r) => {
      const filingDate = asString(r.filing_date);
      return {
        id: asString(r.id),
        symbol: normalizeTickerSymbol(asString(r.symbol)),
        insiderName: asString(r.insider_name),
        role: asString(r.role),
        transactionType: asString(
          r.transaction_type,
        ) as InsiderTrade['transactionType'],
        shares: asNumber(r.shares),
        priceUsd: asNumber(r.price_usd),
        totalValueUsd: asNumber(r.total_value_usd),
        ...(r.shares_owned_after != null
          ? { sharesOwnedAfter: asNumber(r.shares_owned_after) }
          : {}),
        transactionDate: asString(r.transaction_date),
        filingDate,
        formType: 'Form 4',
        isNotable: asBool(r.is_notable),
        ...(r.notable_reason
          ? { notableReason: asString(r.notable_reason) }
          : {}),
        ...(r.edgar_url ? { edgarUrl: asString(r.edgar_url) } : {}),
        provenance: 'live',
        asOf: filingDate,
      };
    });
  }

  async upsertSec8kEvents(
    events: readonly Sec8kFilingEvent[],
  ): Promise<number> {
    if (events.length === 0) return 0;
    return this.withTransaction((db) => {
      const checkStmt = db.prepare('SELECT 1 FROM sec_8k_events WHERE id = ?');
      const stmt = db.prepare(`
        INSERT INTO sec_8k_events (
          id, symbol, cik, company_name, item_codes, item_labels,
          severity, filing_date, accepted_at, edgar_url, summary
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          item_codes = excluded.item_codes,
          item_labels = excluded.item_labels,
          severity = excluded.severity,
          summary = COALESCE(excluded.summary, sec_8k_events.summary)
      `);
      let inserted = 0;
      for (const e of events) {
        const exists = checkStmt.get(e.id);
        if (!exists) {
          inserted += 1;
        }
        stmt.run(
          e.id,
          normalizeTickerSymbol(e.symbol),
          e.cik,
          e.companyName,
          JSON.stringify(e.itemCodes),
          JSON.stringify(e.itemLabels),
          e.severity,
          e.filingDate,
          e.acceptedAt,
          e.edgarUrl,
          e.summary ?? null,
        );
      }
      return inserted;
    });
  }

  async getSec8kEvents(filters?: {
    symbol?: string;
    severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM';
    limit?: number;
  }): Promise<Sec8kFilingEvent[]> {
    const db = this.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filters?.symbol) {
      clauses.push('symbol = ?');
      params.push(normalizeTickerSymbol(filters.symbol));
    }
    if (filters?.severity) {
      clauses.push('severity = ?');
      params.push(filters.severity);
    }
    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 500));
    const rows = db
      .prepare(
        `SELECT * FROM sec_8k_events ${whereClause}
         ORDER BY accepted_at DESC, filing_date DESC
         LIMIT ?`,
      )
      .all(...params, limit);
    return rows.map((r) => {
      const acceptedAt = asString(r.accepted_at);
      return {
        id: asString(r.id),
        symbol: normalizeTickerSymbol(asString(r.symbol)),
        cik: asString(r.cik),
        companyName: asString(r.company_name),
        itemCodes: parseJson<string[]>(r.item_codes, []),
        itemLabels: parseJson<string[]>(r.item_labels, []),
        severity: asString(r.severity, 'MEDIUM') as
          | 'CRITICAL'
          | 'HIGH'
          | 'MEDIUM',
        filingDate: asString(r.filing_date),
        acceptedAt,
        edgarUrl: asString(r.edgar_url),
        summary: asNullableString(r.summary),
        provenance: 'live',
        asOf: acceptedAt,
      };
    });
  }

  // ==========================================================================
  // User Accounts, DB-Backed Sessions & Activity Audit Logs
  // ==========================================================================

  private mapUserRow(r: Record<string, unknown>): UserAccount {
    const rawRole = asString(r.role, 'user');
    const role: UserRole = rawRole === 'admin' ? 'admin' : 'user';
    const rawStatus = asString(r.status, 'approved');
    const status: UserStatus =
      rawStatus === 'pending' || rawStatus === 'suspended'
        ? rawStatus
        : 'approved';
    return {
      id: asString(r.id),
      username: asString(r.username),
      role,
      status,
      createdAt: asString(r.created_at),
      lastLoginAt: asString(r.last_login_at),
    };
  }

  async createUser(
    username: string,
    opts?: { role?: UserRole; status?: UserStatus },
  ): Promise<UserAccount> {
    const cleanUsername = normalizeUsername(username);
    const role: UserRole = opts?.role ?? 'user';
    const status: UserStatus = opts?.status ?? 'pending';
    const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    this.withTransaction((db) => {
      db.prepare(
        `INSERT INTO users (id, username, role, status, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, cleanUsername, role, status, now, now);

      this.seedUserDefaults(db, id, now);
    });

    return {
      id,
      username: cleanUsername,
      role,
      status,
      createdAt: now,
      lastLoginAt: now,
    };
  }

  async upsertAdminUser(username: string): Promise<UserAccount> {
    const cleanUsername = normalizeUsername(username);
    const now = new Date().toISOString();

    return this.withTransaction((db) => {
      const existing = db
        .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
        .get(cleanUsername);

      if (existing) {
        const id = asString(existing.id);
        db.prepare(
          `UPDATE users
           SET role = 'admin', status = 'approved', last_login_at = ?
           WHERE id = ?`,
        ).run(now, id);
        const updated = db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(id);
        return this.mapUserRow(updated ?? { ...existing, role: 'admin', status: 'approved', last_login_at: now });
      }

      const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO users (id, username, role, status, created_at, last_login_at)
         VALUES (?, ?, 'admin', 'approved', ?, ?)`,
      ).run(id, cleanUsername, now, now);
      this.seedUserDefaults(db, id, now);

      return {
        id,
        username: cleanUsername,
        role: 'admin',
        status: 'approved',
        createdAt: now,
        lastLoginAt: now,
      };
    });
  }

  async syncConfiguredAdmin(
    adminUsername: string,
  ): Promise<UserAccount | null> {
    const clean = normalizeUsername(adminUsername);
    if (!clean) return null;
    const db = this.getDb();
    const existing = db
      .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
      .get(clean);
    if (!existing) return null;

    const id = asString(existing.id);
    db.prepare(
      `UPDATE users SET role = 'admin', status = 'approved' WHERE id = ?`,
    ).run(id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return updated ? this.mapUserRow(updated) : null;
  }

  async getUserByUsername(username: string): Promise<UserAccount | null> {
    const db = this.getDb();
    const cleanUsername = normalizeUsername(username);
    const row = db
      .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
      .get(cleanUsername);
    return row ? this.mapUserRow(row) : null;
  }

  async getUserById(userId: string): Promise<UserAccount | null> {
    const db = this.getDb();
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return row ? this.mapUserRow(row) : null;
  }

  async countPendingUsers(): Promise<number> {
    const db = this.getDb();
    const row = db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE status = 'pending'")
      .get();
    return asNumber(row?.cnt, 0);
  }

  async listUsersWithSessionCounts(): Promise<AdminUserSummary[]> {
    const db = this.getDb();
    const now = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at,
                COUNT(s.token_hash) AS active_session_count
         FROM users u
         LEFT JOIN user_sessions s
           ON s.user_id = u.id AND s.expires_at > ?
         GROUP BY u.id
         ORDER BY
           CASE u.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END ASC,
           u.created_at DESC`,
      )
      .all(now);
    return rows.map((r) => ({
      ...this.mapUserRow(r),
      activeSessionCount: asNumber(r.active_session_count, 0),
    }));
  }

  async updateUserStatus(
    userId: string,
    status: UserStatus,
  ): Promise<UserAccount | null> {
    const db = this.getDb();
    const res = db
      .prepare('UPDATE users SET status = ? WHERE id = ?')
      .run(status, userId);
    if (Number(res.changes ?? 0) === 0) {
      return null;
    }
    return this.getUserById(userId);
  }

  async deleteUserSessions(userId: string): Promise<number> {
    const db = this.getDb();
    const res = db
      .prepare('DELETE FROM user_sessions WHERE user_id = ?')
      .run(userId);
    return Number(res.changes ?? 0);
  }

  async deleteUserAndData(userId: string): Promise<boolean> {
    return this.withTransaction((db) => {
      db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM app_settings WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM watchlist WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM portfolio_positions WHERE user_id = ?').run(
        userId,
      );
      db.prepare('DELETE FROM custom_watch_topics WHERE user_id = ?').run(
        userId,
      );
      db.prepare('DELETE FROM alert_rules WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM alert_events WHERE user_id = ?').run(userId);
      const res = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      return Number(res.changes ?? 0) > 0;
    });
  }

  async touchUserLastLogin(userId: string): Promise<void> {
    const db = this.getDb();
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      userId,
    );
  }

  async createSession(input: {
    tokenHash: string;
    userId: string;
    expiresAt: string;
  }): Promise<void> {
    const db = this.getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(token_hash) DO UPDATE SET
         user_id = excluded.user_id,
         expires_at = excluded.expires_at,
         last_seen_at = excluded.last_seen_at`,
    ).run(input.tokenHash, input.userId, now, input.expiresAt, now);
  }

  async getSessionUser(tokenHash: string): Promise<UserAccount | null> {
    const db = this.getDb();
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const row = db
      .prepare(
        `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at,
                s.last_seen_at AS session_last_seen_at
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(tokenHash, now);
    if (!row) {
      return null;
    }
    const lastSeenRaw = asNullableString(row.session_last_seen_at);
    const lastSeenMs = lastSeenRaw ? Date.parse(lastSeenRaw) : Number.NaN;
    if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= 5 * 60_000) {
      db.prepare(
        'UPDATE user_sessions SET last_seen_at = ? WHERE token_hash = ?',
      ).run(now, tokenHash);
    }
    return this.mapUserRow(row);
  }

  async deleteSession(tokenHash: string): Promise<void> {
    const db = this.getDb();
    db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
  }

  async deleteExpiredSessions(): Promise<number> {
    const db = this.getDb();
    const res = db
      .prepare('DELETE FROM user_sessions WHERE expires_at <= ?')
      .run(new Date().toISOString());
    return Number(res.changes ?? 0);
  }

  private pruneActivityLogsSync(
    db: DatabaseSync,
    maxRows: number,
    retentionDays: number,
  ): number {
    const safeMaxRows = Math.max(1, Math.round(maxRows));
    const safeRetentionDays = Math.max(1, Math.round(retentionDays));
    const cutoffIso = new Date(
      Date.now() - safeRetentionDays * 86_400_000,
    ).toISOString();

    let deleted = 0;

    // 1. Age-based retention cutoff in bounded chunks
    while (true) {
      const resAge = db
        .prepare(
          `DELETE FROM activity_logs
           WHERE id IN (
             SELECT id FROM activity_logs WHERE created_at < ? LIMIT 1000
           )`,
        )
        .run(cutoffIso);
      const changes = Number(resAge.changes ?? 0);
      deleted += changes;
      if (changes < 1000) break;
    }

    // 2. O(log N) row-count cap via DESC id offset cutoff
    const cutoffRow = db
      .prepare('SELECT id FROM activity_logs ORDER BY id DESC LIMIT 1 OFFSET ?')
      .get(safeMaxRows - 1);
    if (cutoffRow && cutoffRow.id != null) {
      const cutoffId = asNumber(cutoffRow.id, 0);
      if (cutoffId > 0) {
        while (true) {
          const resCap = db
            .prepare(
              `DELETE FROM activity_logs
               WHERE id IN (
                 SELECT id FROM activity_logs WHERE id < ? LIMIT 1000
               )`,
            )
            .run(cutoffId);
          const changes = Number(resCap.changes ?? 0);
          deleted += changes;
          if (changes < 1000) break;
        }
      }
    }

    return deleted;
  }

  async recordActivityLog(entry: RecordActivityLogInput): Promise<void> {
    const db = this.getDb();
    const createdAt = entry.createdAt ?? new Date().toISOString();
    const metadataJson = serializeActivityMetadata(entry.metadata);

    db.prepare(
      `INSERT INTO activity_logs (
         created_at, event_type, user_id, username, ip, route, status_code, metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      createdAt,
      entry.eventType,
      entry.userId ?? null,
      entry.username ?? null,
      entry.ip ?? null,
      entry.route ?? null,
      entry.statusCode ?? null,
      metadataJson,
    );

    this.activityLogWritesSincePrune += 1;
    if (this.activityLogWritesSincePrune >= ACTIVITY_AUTO_PRUNE_INTERVAL) {
      this.activityLogWritesSincePrune = 0;
      try {
        this.withTransaction((txDb) => {
          this.pruneActivityLogsSync(
            txDb,
            this.activityLogMaxRows,
            this.activityLogRetentionDays,
          );
        });
      } catch {
        // Non-fatal: nightly maintenance will also prune
      }
    }
  }

  async pruneActivityLogs(
    maxRows = this.activityLogMaxRows,
    retentionDays = this.activityLogRetentionDays,
  ): Promise<number> {
    return this.withTransaction((db) =>
      this.pruneActivityLogsSync(db, maxRows, retentionDays),
    );
  }

  async listActivityLogs(filters?: ListActivityLogsFilters): Promise<{
    logs: ActivityLogEntry[];
    total: number;
  }> {
    const db = this.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (filters?.eventType && filters.eventType.trim().length > 0) {
      clauses.push('event_type = ?');
      params.push(filters.eventType.trim());
    }
    if (filters?.username && filters.username.trim().length > 0) {
      clauses.push('LOWER(COALESCE(username, \'\')) LIKE ?');
      params.push(`%${filters.username.trim().toLowerCase()}%`);
    }

    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(Math.round(filters?.limit ?? 50), 200));
    const offset = Math.max(0, Math.round(filters?.offset ?? 0));

    const countRow = db
      .prepare(`SELECT COUNT(*) AS total FROM activity_logs ${whereClause}`)
      .get(...params);
    const total = asNumber(countRow?.total, 0);

    const rows = db
      .prepare(
        `SELECT * FROM activity_logs ${whereClause}
         ORDER BY id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    const logs: ActivityLogEntry[] = rows.map((r) => ({
      id: asNumber(r.id),
      createdAt: asString(r.created_at),
      eventType: asString(r.event_type),
      userId: asNullableString(r.user_id),
      username: asNullableString(r.username),
      ip: asNullableString(r.ip),
      route: asNullableString(r.route),
      statusCode: asNullableNumber(r.status_code),
      metadata: parseJson<Record<string, unknown>>(r.metadata_json, {}),
    }));

    return { logs, total };
  }

  // ==========================================================================
  // Per-User & Default Owner State (AppSettings, Watchlist, Portfolio, Topics, Blocklist, Alerts)
  // ==========================================================================

  private mapAppSettingsRow(r: Record<string, unknown>): AppSettings {
    const rawCats = parseJson<Partial<DiscordCategoryToggles>>(
      r.discord_categories_json,
      {},
    );
    const colBubbleCount = clampBubbleCount(
      asNumber(
        r.overview_bubble_count,
        DEFAULT_APP_SETTINGS.overviewBubbleCount ?? 8,
      ),
      DEFAULT_APP_SETTINGS.overviewBubbleCount ?? 8,
    );
    const rawBubbleSymbols = parseJson<unknown>(
      r.overview_bubble_symbols_json,
      [],
    );
    const rawLayout = parseJson<Record<string, unknown> | null>(
      r.homepage_layout_json,
      null,
    );
    const rawLayoutLimits =
      rawLayout &&
      typeof rawLayout.limits === 'object' &&
      rawLayout.limits !== null &&
      !Array.isArray(rawLayout.limits)
        ? (rawLayout.limits as Record<string, unknown>)
        : null;
    const hasExplicitLayoutBubbleCount =
      rawLayoutLimits !== null &&
      typeof rawLayoutLimits.bubbleCount === 'number' &&
      Number.isFinite(rawLayoutLimits.bubbleCount);
    const homepageLayout = normalizeHomepageLayout(
      hasExplicitLayoutBubbleCount
        ? rawLayout
        : {
            ...(rawLayout ?? {}),
            limits: {
              ...(rawLayoutLimits ?? {}),
              bubbleCount: colBubbleCount,
            },
          },
    );

    const customTheme = normalizeCustomThemeConfig(
      parseJson<unknown>(r.custom_theme_json, null),
    );

    return {
      theme: asString(
        r.theme,
        DEFAULT_APP_SETTINGS.theme,
      ) as ThemeMode,
      customTheme,
      glassQuality: asString(
        r.glass_quality,
        DEFAULT_APP_SETTINGS.glassQuality,
      ) as GlassQualityTier,
      contrastLevel: asString(
        r.contrast_level,
        DEFAULT_APP_SETTINGS.contrastLevel ?? 'standard',
      ) as ContrastLevel,
      colorblindPalette: asString(
        r.colorblind_palette,
        DEFAULT_APP_SETTINGS.colorblindPalette ?? 'default',
      ) as ColorblindPalette,
      density: asString(
        r.density,
        DEFAULT_APP_SETTINGS.density ?? 'comfortable',
      ) as InformationDensity,
      reducedMotionOverride: asBool(r.reduced_motion_override),
      alwaysBlackSystemBars: asBool(r.always_black_system_bars),
      overviewBubbleCount: homepageLayout.limits.bubbleCount,
      overviewBubbleSymbols: normalizeBubbleSymbols(rawBubbleSymbols),
      homepageLayout,
      primaryCurrency: asString(
        r.primary_currency,
        DEFAULT_APP_SETTINGS.primaryCurrency,
      ) as CurrencyCode,
      defaultChartRange: asString(
        r.default_chart_range,
        DEFAULT_APP_SETTINGS.defaultChartRange,
      ) as ChartRange,
      showMovingAverages: asBool(r.show_moving_averages),
      showDrawdowns: asBool(r.show_drawdowns),
      showCatalystMarkers: asBool(r.show_catalyst_markers),
      discordAlertProfile: asString(
        r.discord_alert_profile,
        DEFAULT_APP_SETTINGS.discordAlertProfile,
      ) as DiscordAlertProfile,
      discordCategories: {
        ...DEFAULT_APP_SETTINGS.discordCategories,
        ...rawCats,
      },
      quietHoursEnabled: asBool(r.quiet_hours_enabled),
      quietHoursStartEt: asString(
        r.quiet_hours_start_et,
        DEFAULT_APP_SETTINGS.quietHoursStartEt,
      ),
      quietHoursEndEt: asString(
        r.quiet_hours_end_et,
        DEFAULT_APP_SETTINGS.quietHoursEndEt,
      ),
      quietHoursAllowCritical: asBool(r.quiet_hours_allow_critical),
      anomalyPctThreshold: asNumber(
        r.anomaly_pct_threshold,
        DEFAULT_APP_SETTINGS.anomalyPctThreshold,
      ),
      anomalyRelVolThreshold: asNumber(
        r.anomaly_rel_vol_threshold,
        DEFAULT_APP_SETTINGS.anomalyRelVolThreshold,
      ),
      updatedAt: asString(r.updated_at, new Date().toISOString()),
    };
  }

  private getAppSettingsSync(db: DatabaseSync, userId: string): AppSettings {
    const row = db
      .prepare('SELECT * FROM app_settings WHERE user_id = ?')
      .get(userId);
    if (!row) {
      return {
        ...DEFAULT_APP_SETTINGS,
        overviewBubbleSymbols: [
          ...(DEFAULT_APP_SETTINGS.overviewBubbleSymbols ?? []),
        ],
        homepageLayout: normalizeHomepageLayout(DEFAULT_HOMEPAGE_LAYOUT),
        updatedAt: new Date().toISOString(),
      };
    }
    return this.mapAppSettingsRow(row);
  }

  async getAppSettings(userId = DEFAULT_USER_ID): Promise<AppSettings> {
    const db = this.getDb();
    return this.getAppSettingsSync(db, userId);
  }

  async updateAppSettings(
    patch: Partial<AppSettings>,
    userId = DEFAULT_USER_ID,
  ): Promise<AppSettings> {
    return this.withTransaction((db) => {
      const current = this.getAppSettingsSync(db, userId);
      const currentLayout = normalizeHomepageLayout(current.homepageLayout);
      const patchLayout = patch.homepageLayout as
        | Partial<{
            sectionOrder: unknown;
            visible: Partial<Record<HomepageSectionId, boolean>>;
            limits: Partial<HomepageLayoutConfig['limits']>;
          }>
        | undefined;

      const currentBubbleCount =
        current.overviewBubbleCount ?? currentLayout.limits.bubbleCount;
      const patchBubbleFromTop =
        patch.overviewBubbleCount !== undefined
          ? clampBubbleCount(patch.overviewBubbleCount, currentBubbleCount)
          : undefined;
      const patchBubbleFromLayout =
        patchLayout?.limits?.bubbleCount !== undefined
          ? clampBubbleCount(patchLayout.limits.bubbleCount, currentBubbleCount)
          : undefined;

      let syncedBubbleCount = currentBubbleCount;
      if (
        patchBubbleFromLayout !== undefined &&
        patchBubbleFromTop !== undefined
      ) {
        syncedBubbleCount =
          patchBubbleFromLayout !== currentBubbleCount
            ? patchBubbleFromLayout
            : patchBubbleFromTop;
      } else if (patchBubbleFromLayout !== undefined) {
        syncedBubbleCount = patchBubbleFromLayout;
      } else if (patchBubbleFromTop !== undefined) {
        syncedBubbleCount = patchBubbleFromTop;
      }

      const mergedVisible: Record<HomepageSectionId, boolean> = {
        ...currentLayout.visible,
      };
      if (patchLayout?.visible) {
        for (const id of HOMEPAGE_SECTION_IDS) {
          const nextVal = patchLayout.visible[id];
          if (typeof nextVal === 'boolean') {
            mergedVisible[id] = nextVal;
          }
        }
      }

      const mergedLimits = {
        ...currentLayout.limits,
        ...(patchLayout?.limits
          ? Object.fromEntries(
              Object.entries(patchLayout.limits).filter(
                ([, val]) => val !== undefined,
              ),
            )
          : {}),
        bubbleCount: syncedBubbleCount,
      };

      const normalizedLayout = normalizeHomepageLayout({
        sectionOrder: patchLayout?.sectionOrder ?? currentLayout.sectionOrder,
        visible: mergedVisible,
        limits: mergedLimits,
      });

      const resolvedBubbleSymbols =
        patch.overviewBubbleSymbols !== undefined
          ? normalizeBubbleSymbols(patch.overviewBubbleSymbols)
          : normalizeBubbleSymbols(current.overviewBubbleSymbols);

      const resolvedCustomTheme =
        patch.customTheme === undefined
          ? (current.customTheme ?? null)
          : patch.customTheme === null
            ? null
            : normalizeCustomThemeConfig(patch.customTheme);

      const merged: AppSettings = {
        ...current,
        ...patch,
        customTheme: resolvedCustomTheme,
        alwaysBlackSystemBars:
          patch.alwaysBlackSystemBars !== undefined
            ? Boolean(patch.alwaysBlackSystemBars)
            : Boolean(current.alwaysBlackSystemBars),
        overviewBubbleCount: normalizedLayout.limits.bubbleCount,
        overviewBubbleSymbols: resolvedBubbleSymbols,
        homepageLayout: normalizedLayout,
        discordCategories: {
          ...current.discordCategories,
          ...(patch.discordCategories ?? {}),
        },
        updatedAt: new Date().toISOString(),
      };

      db.prepare(`
        INSERT INTO app_settings (
          user_id, theme, custom_theme_json, glass_quality, contrast_level, colorblind_palette,
          density, reduced_motion_override, always_black_system_bars,
          overview_bubble_count, overview_bubble_symbols_json, homepage_layout_json,
          primary_currency, default_chart_range,
          show_moving_averages, show_drawdowns, show_catalyst_markers,
          discord_alert_profile, discord_categories_json, quiet_hours_enabled,
          quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
          anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          theme = excluded.theme,
          custom_theme_json = excluded.custom_theme_json,
          glass_quality = excluded.glass_quality,
          contrast_level = excluded.contrast_level,
          colorblind_palette = excluded.colorblind_palette,
          density = excluded.density,
          reduced_motion_override = excluded.reduced_motion_override,
          always_black_system_bars = excluded.always_black_system_bars,
          overview_bubble_count = excluded.overview_bubble_count,
          overview_bubble_symbols_json = excluded.overview_bubble_symbols_json,
          homepage_layout_json = excluded.homepage_layout_json,
          primary_currency = excluded.primary_currency,
          default_chart_range = excluded.default_chart_range,
          show_moving_averages = excluded.show_moving_averages,
          show_drawdowns = excluded.show_drawdowns,
          show_catalyst_markers = excluded.show_catalyst_markers,
          discord_alert_profile = excluded.discord_alert_profile,
          discord_categories_json = excluded.discord_categories_json,
          quiet_hours_enabled = excluded.quiet_hours_enabled,
          quiet_hours_start_et = excluded.quiet_hours_start_et,
          quiet_hours_end_et = excluded.quiet_hours_end_et,
          quiet_hours_allow_critical = excluded.quiet_hours_allow_critical,
          anomaly_pct_threshold = excluded.anomaly_pct_threshold,
          anomaly_rel_vol_threshold = excluded.anomaly_rel_vol_threshold,
          updated_at = excluded.updated_at
      `).run(
        userId,
        merged.theme,
        merged.customTheme ? JSON.stringify(merged.customTheme) : null,
        merged.glassQuality,
        merged.contrastLevel ?? DEFAULT_APP_SETTINGS.contrastLevel ?? 'standard',
        merged.colorblindPalette ??
          DEFAULT_APP_SETTINGS.colorblindPalette ??
          'default',
        merged.density ?? DEFAULT_APP_SETTINGS.density ?? 'comfortable',
        merged.reducedMotionOverride ? 1 : 0,
        merged.alwaysBlackSystemBars ? 1 : 0,
        merged.overviewBubbleCount ??
          DEFAULT_APP_SETTINGS.overviewBubbleCount ??
          8,
        JSON.stringify(merged.overviewBubbleSymbols ?? []),
        JSON.stringify(merged.homepageLayout ?? DEFAULT_HOMEPAGE_LAYOUT),
        merged.primaryCurrency,
        merged.defaultChartRange,
        merged.showMovingAverages ? 1 : 0,
        merged.showDrawdowns ? 1 : 0,
        merged.showCatalystMarkers ? 1 : 0,
        merged.discordAlertProfile,
        JSON.stringify(merged.discordCategories),
        merged.quietHoursEnabled ? 1 : 0,
        merged.quietHoursStartEt,
        merged.quietHoursEndEt,
        merged.quietHoursAllowCritical ? 1 : 0,
        merged.anomalyPctThreshold,
        merged.anomalyRelVolThreshold,
        merged.updatedAt,
      );

      return merged;
    });
  }

  private mapWatchlistRow(r: Record<string, unknown>): WatchlistItem {
    const rawSens = asString(r.alert_sensitivity, 'normal');
    const alertSensitivity: WatchlistAlertSensitivity =
      rawSens === 'siren' || rawSens === 'normal' || rawSens === 'silent'
        ? rawSens
        : 'normal';
    return {
      symbol: normalizeTickerSymbol(asString(r.symbol)),
      sortOrder: asNumber(r.sort_order),
      notes: asNullableString(r.notes),
      isCustom: asBool(r.is_custom),
      alertSensitivity,
      addedAt: asString(r.added_at),
    };
  }

  async getWatchlist(userId = DEFAULT_USER_ID): Promise<WatchlistItem[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM watchlist WHERE user_id = ? ORDER BY sort_order ASC, added_at ASC',
      )
      .all(userId);
    return rows.map((r) => this.mapWatchlistRow(r));
  }

  async replaceWatchlist(
    items: readonly WatchlistItem[],
    userId = DEFAULT_USER_ID,
  ): Promise<WatchlistItem[]> {
    this.withTransaction((db) => {
      db.prepare('DELETE FROM watchlist WHERE user_id = ?').run(userId);
      const stmt = db.prepare(`
        INSERT INTO watchlist (user_id, symbol, sort_order, notes, is_custom, alert_sensitivity, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      items.forEach((item, idx) => {
        const canonical = normalizeTickerSymbol(item.symbol);
        stmt.run(
          userId,
          canonical,
          item.sortOrder ?? idx,
          item.notes ?? null,
          item.isCustom ? 1 : 0,
          item.alertSensitivity ?? 'normal',
          item.addedAt || new Date().toISOString(),
        );
      });
    });
    return this.getWatchlist(userId);
  }

  async upsertWatchlistItem(
    item: WatchlistItem,
    userId = DEFAULT_USER_ID,
  ): Promise<WatchlistItem> {
    const db = this.getDb();
    const canonical = normalizeTickerSymbol(item.symbol);
    db.prepare(`
      INSERT INTO watchlist (user_id, symbol, sort_order, notes, is_custom, alert_sensitivity, added_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, symbol) DO UPDATE SET
        sort_order = excluded.sort_order,
        notes = COALESCE(excluded.notes, watchlist.notes),
        is_custom = excluded.is_custom,
        alert_sensitivity = excluded.alert_sensitivity
    `).run(
      userId,
      canonical,
      item.sortOrder,
      item.notes ?? null,
      item.isCustom ? 1 : 0,
      item.alertSensitivity ?? 'normal',
      item.addedAt || new Date().toISOString(),
    );
    const row = db
      .prepare('SELECT * FROM watchlist WHERE user_id = ? AND symbol = ?')
      .get(userId, canonical);
    return row ? this.mapWatchlistRow(row) : { ...item, symbol: canonical };
  }

  async removeWatchlistItem(
    symbol: string,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare('DELETE FROM watchlist WHERE user_id = ? AND symbol = ?').run(
      userId,
      normalizeTickerSymbol(symbol),
    );
  }

  private mapPortfolioRow(r: Record<string, unknown>): PortfolioPosition {
    return {
      id: asString(r.id),
      symbol: normalizeTickerSymbol(asString(r.symbol)),
      shares: asNumber(r.shares),
      avgCost: asNumber(r.avg_cost),
      costCurrency: asString(r.cost_currency, 'USD') === 'CAD' ? 'CAD' : 'USD',
      notes: asNullableString(r.notes),
      updatedAt: asString(r.updated_at),
    };
  }

  async getPortfolioPositions(
    userId = DEFAULT_USER_ID,
  ): Promise<PortfolioPosition[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM portfolio_positions WHERE user_id = ? ORDER BY symbol ASC',
      )
      .all(userId);
    return rows.map((r) => this.mapPortfolioRow(r));
  }

  async upsertPortfolioPosition(
    position: PortfolioPosition,
    userId = DEFAULT_USER_ID,
  ): Promise<PortfolioPosition> {
    const db = this.getDb();
    const canonical = normalizeTickerSymbol(position.symbol);
    db.prepare(`
      INSERT INTO portfolio_positions (id, user_id, symbol, shares, avg_cost, cost_currency, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, symbol) DO UPDATE SET
        shares = excluded.shares,
        avg_cost = excluded.avg_cost,
        cost_currency = excluded.cost_currency,
        notes = excluded.notes,
        updated_at = excluded.updated_at
    `).run(
      position.id,
      userId,
      canonical,
      Math.max(0, position.shares),
      Math.max(0, position.avgCost),
      position.costCurrency === 'CAD' ? 'CAD' : 'USD',
      position.notes ?? null,
      position.updatedAt,
    );
    const row = db
      .prepare(
        'SELECT * FROM portfolio_positions WHERE user_id = ? AND symbol = ?',
      )
      .get(userId, canonical);
    return row
      ? this.mapPortfolioRow(row)
      : { ...position, symbol: canonical };
  }

  async deletePortfolioPosition(
    symbol: string,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(
      'DELETE FROM portfolio_positions WHERE user_id = ? AND symbol = ?',
    ).run(userId, normalizeTickerSymbol(symbol));
  }

  async getCustomWatchTopics(
    userId = DEFAULT_USER_ID,
  ): Promise<CustomWatchTopic[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM custom_watch_topics WHERE user_id = ? ORDER BY created_at DESC',
      )
      .all(userId);
    return rows.map((r) => ({
      id: asString(r.id),
      query: asString(r.query),
      linkedTickers: parseJson<string[]>(r.linked_tickers, []),
      severityBoost: asNumber(r.severity_boost, 20),
      enabled: asBool(r.enabled),
      createdAt: asString(r.created_at),
    }));
  }

  async upsertCustomWatchTopic(
    topic: CustomWatchTopic,
    userId = DEFAULT_USER_ID,
  ): Promise<CustomWatchTopic> {
    const db = this.getDb();
    const cleanTickers = topic.linkedTickers.map((t) =>
      normalizeTickerSymbol(t),
    );
    db.prepare(`
      INSERT INTO custom_watch_topics (id, user_id, query, linked_tickers, severity_boost, enabled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        query = excluded.query,
        linked_tickers = excluded.linked_tickers,
        severity_boost = excluded.severity_boost,
        enabled = excluded.enabled
    `).run(
      topic.id,
      userId,
      topic.query.trim(),
      JSON.stringify(cleanTickers),
      Math.round(topic.severityBoost),
      topic.enabled ? 1 : 0,
      topic.createdAt,
    );
    return {
      ...topic,
      query: topic.query.trim(),
      linkedTickers: cleanTickers,
    };
  }

  async deleteCustomWatchTopic(
    id: string,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(
      'DELETE FROM custom_watch_topics WHERE id = ? AND user_id = ?',
    ).run(id, userId);
  }

  async getNoiseBlocklist(): Promise<NoiseBlocklistEntry[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM noise_blocklist ORDER BY hit_count DESC, created_at DESC',
      )
      .all();
    return rows.map((r) => ({
      id: asString(r.id),
      kind: asString(r.kind, 'domain') as NoiseBlocklistKind,
      pattern: asString(r.pattern),
      reason: asNullableString(r.reason),
      hitCount: asNumber(r.hit_count, 0),
      createdAt: asString(r.created_at),
    }));
  }

  async upsertNoiseBlocklistEntry(
    entry: NoiseBlocklistEntry,
  ): Promise<NoiseBlocklistEntry> {
    const db = this.getDb();
    db.prepare(`
      INSERT INTO noise_blocklist (id, kind, pattern, reason, hit_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(pattern) DO UPDATE SET
        kind = excluded.kind,
        reason = COALESCE(excluded.reason, noise_blocklist.reason)
    `).run(
      entry.id,
      entry.kind,
      entry.pattern.trim(),
      entry.reason ?? null,
      Math.max(0, Math.round(entry.hitCount)),
      entry.createdAt,
    );
    const row = db
      .prepare('SELECT * FROM noise_blocklist WHERE pattern = ?')
      .get(entry.pattern.trim());
    if (!row) return entry;
    return {
      id: asString(row.id),
      kind: asString(row.kind, 'domain') as NoiseBlocklistKind,
      pattern: asString(row.pattern),
      reason: asNullableString(row.reason),
      hitCount: asNumber(row.hit_count, 0),
      createdAt: asString(row.created_at),
    };
  }

  async incrementNoiseBlocklistHit(id: string): Promise<void> {
    const db = this.getDb();
    db.prepare(
      'UPDATE noise_blocklist SET hit_count = hit_count + 1 WHERE id = ?',
    ).run(id);
  }

  async deleteNoiseBlocklistEntry(id: string): Promise<void> {
    const db = this.getDb();
    db.prepare('DELETE FROM noise_blocklist WHERE id = ?').run(id);
  }

  private mapAlertRuleRow(r: Record<string, unknown>): AlertRule {
    return {
      id: asString(r.id),
      symbol: normalizeTickerSymbol(asString(r.symbol)),
      type: asString(r.type) as AlertRuleType,
      threshold: asNullableNumber(r.threshold),
      enabled: asBool(r.enabled),
      notifyDiscord: asBool(r.notify_discord),
      createdAt: asString(r.created_at),
      lastTriggeredAt: asNullableString(r.last_triggered_at),
    };
  }

  async getAlertRules(
    symbol?: string,
    userId = DEFAULT_USER_ID,
  ): Promise<AlertRule[]> {
    const db = this.getDb();
    const rows = symbol
      ? db
          .prepare(
            'SELECT * FROM alert_rules WHERE user_id = ? AND symbol = ? ORDER BY created_at DESC',
          )
          .all(userId, normalizeTickerSymbol(symbol))
      : db
          .prepare(
            'SELECT * FROM alert_rules WHERE user_id = ? ORDER BY created_at DESC',
          )
          .all(userId);
    return rows.map((r) => this.mapAlertRuleRow(r));
  }

  async upsertAlertRule(
    rule: AlertRule,
    userId = DEFAULT_USER_ID,
  ): Promise<AlertRule> {
    const db = this.getDb();
    const canonical = normalizeTickerSymbol(rule.symbol);
    db.prepare(`
      INSERT INTO alert_rules (
        id, user_id, symbol, type, threshold, enabled, notify_discord, created_at, last_triggered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        symbol = excluded.symbol,
        type = excluded.type,
        threshold = excluded.threshold,
        enabled = excluded.enabled,
        notify_discord = excluded.notify_discord,
        last_triggered_at = COALESCE(excluded.last_triggered_at, alert_rules.last_triggered_at)
    `).run(
      rule.id,
      userId,
      canonical,
      rule.type,
      rule.threshold ?? null,
      rule.enabled ? 1 : 0,
      rule.notifyDiscord ? 1 : 0,
      rule.createdAt,
      rule.lastTriggeredAt ?? null,
    );
    return { ...rule, symbol: canonical };
  }

  async deleteAlertRule(
    ruleId: string,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare('DELETE FROM alert_rules WHERE id = ? AND user_id = ?').run(
      ruleId,
      userId,
    );
  }

  async saveAlertEvent(
    event: AlertEvent,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(`
      INSERT INTO alert_events (
        id, user_id, rule_id, triage_id, symbol, severity, title, body,
        discord_message_id, discord_channel_id, is_read, triggered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        is_read = excluded.is_read,
        discord_message_id = COALESCE(excluded.discord_message_id, alert_events.discord_message_id),
        discord_channel_id = COALESCE(excluded.discord_channel_id, alert_events.discord_channel_id)
    `).run(
      event.id,
      userId,
      event.ruleId ?? null,
      event.triageId ?? null,
      normalizeTickerSymbol(event.symbol),
      event.severity,
      event.title,
      event.body,
      event.discordMessageId ?? null,
      event.discordChannelId ?? null,
      event.isRead ? 1 : 0,
      event.triggeredAt,
    );
  }

  async getAlertEvents(
    limit = 100,
    userId = DEFAULT_USER_ID,
  ): Promise<AlertEvent[]> {
    const db = this.getDb();
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const rows = db
      .prepare(
        'SELECT * FROM alert_events WHERE user_id = ? ORDER BY triggered_at DESC LIMIT ?',
      )
      .all(userId, safeLimit);
    return rows.map((r) => ({
      id: asString(r.id),
      ruleId: asNullableString(r.rule_id),
      triageId: asNullableString(r.triage_id),
      symbol: normalizeTickerSymbol(asString(r.symbol)),
      severity: asString(r.severity, 'INFO') as AlertEventSeverity,
      title: asString(r.title),
      body: asString(r.body),
      discordMessageId: asNullableString(r.discord_message_id),
      discordChannelId: asNullableString(r.discord_channel_id),
      isRead: asBool(r.is_read),
      triggeredAt: asString(r.triggered_at),
    }));
  }

  async markAlertRead(
    eventId: string,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(
      'UPDATE alert_events SET is_read = 1 WHERE id = ? AND user_id = ?',
    ).run(eventId, userId);
  }

  async getAllTrackedSymbolsFromUsers(): Promise<string[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        `SELECT DISTINCT symbol FROM watchlist
         UNION
         SELECT DISTINCT symbol FROM portfolio_positions WHERE shares > 0`,
      )
      .all();
    return rows
      .map((r) => normalizeTickerSymbol(asString(r.symbol)))
      .filter(Boolean);
  }

  async getAllEnabledAlertRules(): Promise<
    Array<{ userId: string; rule: AlertRule }>
  > {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM alert_rules WHERE enabled = 1 ORDER BY created_at DESC',
      )
      .all();
    return rows.map((r) => ({
      userId: asString(r.user_id, DEFAULT_USER_ID),
      rule: this.mapAlertRuleRow(r),
    }));
  }

  // ==========================================================================
  // Calendar & Gemini Quota Ledger
  // ==========================================================================

  async upsertCalendarEvents(events: readonly CalendarEvent[]): Promise<void> {
    if (events.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO calendar_events (
          id, kind, symbol, title, event_date, event_time_et, importance, source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          symbol = excluded.symbol,
          title = excluded.title,
          event_date = excluded.event_date,
          event_time_et = excluded.event_time_et,
          importance = excluded.importance,
          source = excluded.source,
          updated_at = excluded.updated_at
      `);
      for (const ev of events) {
        stmt.run(
          ev.id,
          ev.kind,
          ev.symbol ? normalizeTickerSymbol(ev.symbol) : null,
          ev.title,
          ev.eventDate,
          ev.eventTimeEt ?? null,
          ev.importance,
          ev.source,
          ev.updatedAt,
        );
      }
    });
  }

  async getCalendarEvents(filters?: {
    fromDate?: string;
    toDate?: string;
    symbol?: string;
    kind?: CalendarEvent['kind'];
    limit?: number;
  }): Promise<CalendarEvent[]> {
    const db = this.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filters?.fromDate) {
      clauses.push('event_date >= ?');
      params.push(filters.fromDate);
    }
    if (filters?.toDate) {
      clauses.push('event_date <= ?');
      params.push(filters.toDate);
    }
    if (filters?.symbol) {
      clauses.push('(symbol = ? OR symbol IS NULL)');
      params.push(normalizeTickerSymbol(filters.symbol));
    }
    if (filters?.kind) {
      clauses.push('kind = ?');
      params.push(filters.kind);
    }
    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 500));
    const rows = db
      .prepare(
        `SELECT * FROM calendar_events ${whereClause}
         ORDER BY event_date ASC, importance ASC
         LIMIT ?`,
      )
      .all(...params, limit);
    return rows.map((r) => ({
      id: asString(r.id),
      kind: asString(r.kind) as CalendarEventKind,
      symbol: r.symbol ? normalizeTickerSymbol(asString(r.symbol)) : null,
      title: asString(r.title),
      eventDate: asString(r.event_date),
      eventTimeEt: asNullableString(r.event_time_et),
      importance: asString(r.importance, 'HIGH') as CalendarImportance,
      source: asString(r.source, 'yahoo') as CalendarSource,
      updatedAt: asString(r.updated_at),
    }));
  }

  async recordGeminiQuotaUsage(
    entry: Omit<GeminiQuotaUsageRecord, 'id'>,
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(`
      INSERT INTO gemini_quota_usage (
        date_pt, minute_bucket, bucket, model, requests,
        prompt_tokens, output_tokens, had_rate_limit_error, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.datePt,
      entry.minuteBucket,
      entry.bucket,
      entry.model,
      Math.max(0, Math.round(entry.requests)),
      Math.max(0, Math.round(entry.promptTokens)),
      Math.max(0, Math.round(entry.outputTokens)),
      entry.hadRateLimitError ? 1 : 0,
      entry.createdAt,
    );
  }

  async getGeminiQuotaUsageForDate(
    datePt: string,
  ): Promise<GeminiQuotaUsageRecord[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        "SELECT * FROM gemini_quota_usage WHERE date_pt = ? AND bucket IN ('triage', 'anomaly_search') ORDER BY id ASC",
      )
      .all(datePt);
    return rows.map((r) => ({
      id: asNumber(r.id),
      datePt: asString(r.date_pt),
      minuteBucket: asString(r.minute_bucket),
      bucket: asString(r.bucket, 'triage') as GeminiQuotaBucket,
      model: asString(r.model),
      requests: asNumber(r.requests, 1),
      promptTokens: asNumber(r.prompt_tokens, 0),
      outputTokens: asNumber(r.output_tokens, 0),
      hadRateLimitError: asBool(r.had_rate_limit_error),
      createdAt: asString(r.created_at),
    }));
  }

  async getGeminiQuotaRequestsSince(sinceIsoUtc: string): Promise<number> {
    const db = this.getDb();
    const row = db
      .prepare(
        "SELECT COALESCE(SUM(requests), 0) AS total FROM gemini_quota_usage WHERE created_at >= ? AND bucket IN ('triage', 'anomaly_search')",
      )
      .get(sinceIsoUtc);
    return asNumber(row?.total, 0);
  }
}
