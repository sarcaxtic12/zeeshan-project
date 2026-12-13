import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_HOMEPAGE_LAYOUT,
  MACRO_CALENDAR_EVENTS,
  TOP_12_BELLWETHERS,
} from '@meridian/shared';
import {
  DEFAULT_NOISE_BLOCKLIST,
  DEFAULT_USER_ID,
  asNumber,
  asString,
  type SqliteDbContext,
} from './db.js';
import {
  RESERVED_USERNAMES,
  canonicalizeUsername,
} from '../utils/precis.js';

  function tableHasColumn(
    db: DatabaseSync,
    tableName: string,
    columnName: string,
  ): boolean {
    const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
    return rows.some(
      (r) => asString(r.name).toLowerCase() === columnName.toLowerCase(),
    );
  }

  function columnIsNotNull(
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

  function getUserVersion(db: DatabaseSync): number {
    const row = db.prepare('PRAGMA user_version').get() as
      | { user_version?: unknown }
      | undefined;
    return asNumber(row?.user_version, 0);
  }

  export function runMigrations(ctx: SqliteDbContext): void {
  const db = ctx.getDb();
  const schemaVersion = getUserVersion(db);
    if (schemaVersion >= 5) {
      seedInitialDefaults(ctx);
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
    if (!tableHasColumn(db, 'users', 'role')) {
      db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';");
    }
    if (!tableHasColumn(db, 'users', 'status')) {
      db.exec(
        "ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'approved';",
      );
    }
    if (!tableHasColumn(db, 'companies', 'exchange')) {
      db.exec('ALTER TABLE companies ADD COLUMN exchange TEXT;');
    }
    if (!tableHasColumn(db, 'companies', 'currency')) {
      db.exec(
        "ALTER TABLE companies ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';",
      );
    }
    if (!tableHasColumn(db, 'companies', 'is_custom')) {
      db.exec(
        'ALTER TABLE companies ADD COLUMN is_custom INTEGER NOT NULL DEFAULT 0;',
      );
    }
    if (!tableHasColumn(db, 'ohlcv_daily', 'data_source')) {
      // Legacy V1 ohlcv_daily rows had no data_source column and were seeded with synthetic GBM bars!
      db.exec(
        "ALTER TABLE ohlcv_daily ADD COLUMN data_source TEXT NOT NULL DEFAULT 'legacy_unverified';",
      );
    }
    if (!tableHasColumn(db, 'quotes', 'currency')) {
      db.exec(
        "ALTER TABLE quotes ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';",
      );
    }
    if (!tableHasColumn(db, 'quotes', 'native_price')) {
      db.exec('ALTER TABLE quotes ADD COLUMN native_price REAL;');
    }
    if (!tableHasColumn(db, 'quotes', 'provenance')) {
      db.exec(
        "ALTER TABLE quotes ADD COLUMN provenance TEXT NOT NULL DEFAULT 'live';",
      );
    }
    if (!tableHasColumn(db, 'fx_rates', 'provenance')) {
      db.exec(
        "ALTER TABLE fx_rates ADD COLUMN provenance TEXT NOT NULL DEFAULT 'live';",
      );
    }
    if (!tableHasColumn(db, 'news_articles', 'matched_entities')) {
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
      migrateUserOwnedTables(db);

      // 5b. Non-destructively add Pill-First UI accessibility/density columns to existing app_settings tables
      if (!tableHasColumn(db, 'app_settings', 'contrast_level')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN contrast_level TEXT NOT NULL DEFAULT 'standard';",
        );
      }
      if (!tableHasColumn(db, 'app_settings', 'colorblind_palette')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN colorblind_palette TEXT NOT NULL DEFAULT 'default';",
        );
      }
      if (!tableHasColumn(db, 'app_settings', 'density')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN density TEXT NOT NULL DEFAULT 'comfortable';",
        );
      }
      if (!tableHasColumn(db, 'app_settings', 'reduced_motion_override')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN reduced_motion_override INTEGER NOT NULL DEFAULT 0;',
        );
      }
      if (!tableHasColumn(db, 'app_settings', 'always_black_system_bars')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN always_black_system_bars INTEGER NOT NULL DEFAULT 0;',
        );
      }
      if (!tableHasColumn(db, 'app_settings', 'overview_bubble_count')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN overview_bubble_count INTEGER NOT NULL DEFAULT 8;',
        );
      }
      if (
        !tableHasColumn(db, 'app_settings', 'overview_bubble_symbols_json')
      ) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN overview_bubble_symbols_json TEXT NOT NULL DEFAULT '[]';",
        );
      }
      if (!tableHasColumn(db, 'app_settings', 'homepage_layout_json')) {
        db.exec(
          "ALTER TABLE app_settings ADD COLUMN homepage_layout_json TEXT NOT NULL DEFAULT '{}';",
        );
      }

      // 6. One-time purge of legacy synthetic / non-Yahoo OHLCV rows and fake fallback quotes/FX
      db.prepare(
        "DELETE FROM ohlcv_daily WHERE data_source NOT IN ('yahoo', 'finnhub')",
      ).run();
      db.exec(`
        DELETE FROM quotes WHERE LOWER(source) LIKE '%fallback%' OR LOWER(source) LIKE '%synthetic%';
        DELETE FROM fx_rates WHERE LOWER(source) LIKE '%fallback%';
      `);
      db.exec('PRAGMA user_version = 1;');
    }

    if (schemaVersion < 2) {
      migrateNullableMarketColumns(db);
      db.exec('PRAGMA user_version = 2;');
    }

    if (schemaVersion < 3) {
      if (!tableHasColumn(db, 'app_settings', 'custom_theme_json')) {
        db.exec(
          'ALTER TABLE app_settings ADD COLUMN custom_theme_json TEXT DEFAULT NULL;',
        );
      }
      db.exec('PRAGMA user_version = 3;');
    }

    if (schemaVersion < 4) {
      if (ctx.sqlitePath !== ':memory:' && schemaVersion > 0) {
        const backupDir = path.join(path.dirname(ctx.sqlitePath), 'backups');
        fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupFile = path
          .join(backupDir, `meridian-pre-v4-${stamp}.db`)
          .replace(/'/g, "''");
        db.exec(`VACUUM INTO '${backupFile}'`);
      }

      ctx.withTransaction((txDb) => {
        txDb.exec(`
          CREATE TABLE IF NOT EXISTS feed_sources (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            url TEXT NOT NULL UNIQUE,
            tier TEXT NOT NULL CHECK (tier IN (
              'PRIMARY_REGULATORY','ISSUER_WIRE','EDITORIAL_T1',
              'EDITORIAL_T2','SECONDARY_TRADE','UNVERIFIED_SOCIAL'
            )),
            domain TEXT NOT NULL,
            poll_interval_sec INTEGER NOT NULL DEFAULT 120,
            etag TEXT,
            last_modified TEXT,
            last_polled_at INTEGER,
            last_success_at INTEGER,
            circuit_state TEXT NOT NULL DEFAULT 'CLOSED' CHECK (circuit_state IN ('CLOSED','HALF_OPEN','OPEN')),
            consecutive_failures INTEGER NOT NULL DEFAULT 0,
            circuit_open_until INTEGER,
            enabled INTEGER NOT NULL DEFAULT 1
          );

          CREATE TABLE IF NOT EXISTS robots_cache (
            origin TEXT PRIMARY KEY,
            robots_txt TEXT NOT NULL,
            crawl_delay_ms INTEGER NOT NULL DEFAULT 2000,
            fetched_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS event_clusters (
            id TEXT PRIMARY KEY,
            partition_key TEXT,
            canonical_title TEXT NOT NULL,
            first_seen_at INTEGER NOT NULL,
            last_seen_at INTEGER NOT NULL,
            wire_anchor_at INTEGER,
            anchor_embedding BLOB,
            verification_score REAL NOT NULL DEFAULT 1.0,
            verification_tier TEXT NOT NULL DEFAULT 'unverified_disputed'
              CHECK (verification_tier IN ('confirmed','corroborated','single_source','unverified_disputed')),
            verification_audit_json TEXT NOT NULL,
            paywall_limited INTEGER NOT NULL DEFAULT 0,
            synthesis_json TEXT,
            synthesis_model TEXT,
            synthesis_generated_at INTEGER,
            article_count INTEGER NOT NULL DEFAULT 1,
            independent_source_count INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_event_clusters_recent ON event_clusters(last_seen_at DESC);
          CREATE INDEX IF NOT EXISTS idx_event_clusters_tier ON event_clusters(verification_tier, last_seen_at DESC);

          CREATE TABLE IF NOT EXISTS articles (
            id TEXT PRIMARY KEY,
            canonical_url TEXT NOT NULL UNIQUE,
            raw_url TEXT NOT NULL,
            domain TEXT NOT NULL,
            source_id TEXT REFERENCES feed_sources(id) ON DELETE SET NULL,
            source_name TEXT NOT NULL,
            source_tier TEXT NOT NULL CHECK (source_tier IN (
              'PRIMARY_REGULATORY','ISSUER_WIRE','EDITORIAL_T1',
              'EDITORIAL_T2','SECONDARY_TRADE','UNVERIFIED_SOCIAL'
            )),
            extraction_status TEXT NOT NULL CHECK (extraction_status IN (
              'FULL_TEXT','PAYWALL_STUB','RSS_ONLY','BLOCKED_ROBOTS','FETCH_ERROR'
            )),
            title TEXT NOT NULL,
            normalized_title TEXT NOT NULL,
            wire_origin_tag TEXT,
            excerpt TEXT NOT NULL,
            verbatim_passage TEXT,
            content_sha256 TEXT,
            word_count INTEGER NOT NULL DEFAULT 0,
            minhash_sig BLOB,
            embedding BLOB,
            outbound_links_json TEXT NOT NULL DEFAULT '[]',
            flags_json TEXT NOT NULL DEFAULT '{}',
            entities_json TEXT NOT NULL DEFAULT '[]',
            tickers_json TEXT NOT NULL DEFAULT '[]',
            cluster_id TEXT REFERENCES event_clusters(id) ON DELETE SET NULL,
            collapsed_into_article_id TEXT REFERENCES articles(id) ON DELETE SET NULL,
            published_at INTEGER NOT NULL,
            ingested_at INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_articles_cluster ON articles(cluster_id, published_at DESC);
          CREATE INDEX IF NOT EXISTS idx_articles_ingested ON articles(ingested_at DESC);
          CREATE INDEX IF NOT EXISTS idx_articles_sha256 ON articles(content_sha256);

          CREATE TABLE IF NOT EXISTS provenance_edges (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cluster_id TEXT NOT NULL REFERENCES event_clusters(id) ON DELETE CASCADE,
            from_article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
            to_article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
            to_domain TEXT,
            edge_type TEXT NOT NULL CHECK (edge_type IN (
              'HYPERLINK_CITE','LEXICAL_ATTRIBUTION','WIRE_SYNDICATION','SOCIAL_ECHO'
            )),
            created_at INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_provenance_cluster ON provenance_edges(cluster_id);

          CREATE TABLE IF NOT EXISTS macro_factors (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            description TEXT NOT NULL,
            embedding BLOB,
            updated_at INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS ticker_profiles (
            symbol TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            exchange TEXT NOT NULL,
            currency TEXT NOT NULL CHECK (currency IN ('USD','CAD')),
            asset_type TEXT NOT NULL CHECK (asset_type IN ('EQUITY','ETF','INDEX')),
            sector TEXT,
            cik TEXT,
            is_fx_hedged INTEGER NOT NULL DEFAULT 0,
            us_weight REAL DEFAULT 0,
            ca_weight REAL DEFAULT 0,
            intl_weight REAL DEFAULT 0,
            em_weight REAL DEFAULT 0,
            updated_at INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS exposure_edges (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_key TEXT NOT NULL,
            target_symbol TEXT NOT NULL REFERENCES ticker_profiles(symbol) ON DELETE CASCADE,
            edge_kind TEXT NOT NULL CHECK (edge_kind IN (
              'FACTOR_DIRECT','SUPPLY_CHAIN','ETF_LOOKTHROUGH','FX_UNHEDGED'
            )),
            weight REAL NOT NULL,
            direction TEXT NOT NULL DEFAULT 'MIXED' CHECK (direction IN ('POSITIVE','NEGATIVE','MIXED')),
            rationale TEXT NOT NULL,
            UNIQUE(source_key, target_symbol, edge_kind)
          );
          CREATE INDEX IF NOT EXISTS idx_exposure_target ON exposure_edges(target_symbol);
          CREATE INDEX IF NOT EXISTS idx_exposure_source ON exposure_edges(source_key);

          CREATE TABLE IF NOT EXISTS cluster_market_impacts (
            cluster_id TEXT NOT NULL REFERENCES event_clusters(id) ON DELETE CASCADE,
            symbol TEXT NOT NULL,
            hop_count INTEGER NOT NULL CHECK (hop_count IN (0, 1, 2)),
            exposure_score REAL NOT NULL,
            exposure_path_json TEXT NOT NULL,
            market_session TEXT NOT NULL,
            timing_state TEXT NOT NULL,
            quote_price REAL,
            quote_currency TEXT,
            delta_since_wire_pct REAL,
            intraday_z_score REAL,
            relative_volume REAL,
            quote_lag_sec INTEGER,
            quote_delay_warning INTEGER NOT NULL DEFAULT 0,
            pead_watch INTEGER NOT NULL DEFAULT 0,
            evaluated_at INTEGER NOT NULL,
            PRIMARY KEY (cluster_id, symbol)
          );
          CREATE INDEX IF NOT EXISTS idx_cluster_impacts_symbol ON cluster_market_impacts(symbol, evaluated_at DESC);

          CREATE TABLE IF NOT EXISTS active_halts (
            symbol TEXT PRIMARY KEY,
            exchange TEXT NOT NULL,
            reason_code TEXT NOT NULL,
            halted_at INTEGER NOT NULL,
            resumed_at INTEGER,
            source_url TEXT NOT NULL,
            updated_at INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS api_quota_ledger (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider TEXT NOT NULL,
            window_key TEXT NOT NULL,
            request_count INTEGER NOT NULL DEFAULT 0,
            error_429_count INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            UNIQUE(provider, window_key)
          );

          PRAGMA user_version = 4;
        `);
      });

      const fkCheck = db.prepare('PRAGMA foreign_keys').get() as
        | { foreign_keys?: unknown }
        | undefined;
      if (asNumber(fkCheck?.foreign_keys, 0) !== 1) {
        throw new Error('FATAL: PRAGMA foreign_keys disabled after Migration v4');
      }
    }

    if (schemaVersion < 5) {
      if (ctx.sqlitePath !== ':memory:' && schemaVersion > 0) {
        const backupDir = path.join(path.dirname(ctx.sqlitePath), 'backups');
        fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupFile = path
          .join(backupDir, `meridian-pre-v5-${stamp}.db`)
          .replace(/'/g, "''");
        db.exec(`VACUUM INTO '${backupFile}'`);
      }

      // SQLite requires PRAGMA foreign_keys = OFF outside the transaction for 12-step rebuilds
      db.exec('PRAGMA foreign_keys = OFF;');
      try {
        ctx.withTransaction((txDb) => {
          const nowIso = new Date().toISOString();

          // 0. Ensure sentinel 'default' user exists so LAN-owner rows satisfy FK constraints
          txDb
            .prepare(
              `INSERT OR IGNORE INTO users (id, username, role, status, created_at, last_login_at)
               VALUES (?, 'local-owner', 'admin', 'approved', ?, ?)`,
            )
            .run(DEFAULT_USER_ID, nowIso, nowIso);

          // 1. Rebuild users with RFC 8265 PRECIS username_canonical & 30-day rename cooldown
          txDb.exec(`
            CREATE TABLE users_v5 (
              id TEXT PRIMARY KEY,
              username TEXT NOT NULL,
              username_canonical TEXT NOT NULL UNIQUE,
              role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
              status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('approved', 'pending', 'suspended')),
              username_changed_at TEXT,
              created_at TEXT NOT NULL,
              last_login_at TEXT NOT NULL
            );
          `);
          const existingUsers = txDb
            .prepare(
              'SELECT id, username, role, status, created_at, last_login_at FROM users ORDER BY created_at ASC',
            )
            .all();
          const seenCanonical = new Set<string>();
          const insertUserV5 = txDb.prepare(`
            INSERT INTO users_v5 (
              id, username, username_canonical, role, status, username_changed_at, created_at, last_login_at
            ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
          `);
          for (const row of existingUsers) {
            const id = asString(row.id);
            const rawUsername = asString(row.username).trim() || id;
            let canonical =
              canonicalizeUsername(rawUsername) ??
              rawUsername.normalize('NFKC').trim().toLowerCase();
            if (seenCanonical.has(canonical)) {
              canonical = `${canonical}_${id.slice(-4).toLowerCase()}`;
            }
            seenCanonical.add(canonical);
            const role = asString(row.role, 'user') === 'admin' ? 'admin' : 'user';
            const rawStatus = asString(row.status, 'approved');
            const status =
              rawStatus === 'pending' || rawStatus === 'suspended'
                ? rawStatus
                : 'approved';
            insertUserV5.run(
              id,
              rawUsername,
              canonical,
              role,
              status,
              asString(row.created_at, nowIso),
              asString(row.last_login_at, nowIso),
            );
          }
          txDb.exec(`
            DROP TABLE users;
            ALTER TABLE users_v5 RENAME TO users;
            CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
          `);

          // 2. Reserved & quarantined usernames (AC-03)
          txDb.exec(`
            CREATE TABLE IF NOT EXISTS reserved_usernames (
              username_canonical TEXT PRIMARY KEY,
              reason TEXT NOT NULL CHECK (reason IN ('system_reserved', 'prior_username_quarantine')),
              previous_user_id TEXT,
              expires_at TEXT,
              created_at TEXT NOT NULL
            );
          `);
          const insertReserved = txDb.prepare(`
            INSERT OR IGNORE INTO reserved_usernames (
              username_canonical, reason, previous_user_id, expires_at, created_at
            ) VALUES (?, 'system_reserved', NULL, NULL, ?)
          `);
          for (const reserved of RESERVED_USERNAMES) {
            insertReserved.run(reserved, nowIso);
          }

          // 3. Immutable account audit log (AC-03 / AC-08)
          txDb.exec(`
            CREATE TABLE IF NOT EXISTS account_audit_log (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id TEXT NOT NULL,
              action TEXT NOT NULL,
              old_value TEXT,
              new_value TEXT,
              ip_prefix TEXT,
              created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_account_audit_user
              ON account_audit_log(user_id, created_at DESC);
          `);

          // 4. Rebuild user_sessions with opaque public_id, device/browser metadata, ip_prefix, last_reauth_at (AC-05)
          const sessionLastCol = tableHasColumn(txDb, 'user_sessions', 'last_active_at')
            ? 'last_active_at'
            : 'last_seen_at';
          txDb.exec(`
            CREATE TABLE user_sessions_v5 (
              token_hash TEXT PRIMARY KEY,
              public_id TEXT NOT NULL UNIQUE,
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              device_label TEXT NOT NULL DEFAULT 'Unknown device',
              browser_label TEXT NOT NULL DEFAULT 'Unknown browser',
              ip_prefix TEXT,
              created_at TEXT NOT NULL,
              last_active_at TEXT NOT NULL,
              last_reauth_at TEXT NOT NULL,
              expires_at TEXT NOT NULL
            );
            INSERT INTO user_sessions_v5 (
              token_hash, public_id, user_id, device_label, browser_label, ip_prefix,
              created_at, last_active_at, last_reauth_at, expires_at
            )
            SELECT
              token_hash,
              lower(hex(randomblob(12))),
              user_id,
              'Unknown device',
              'Unknown browser',
              NULL,
              created_at,
              COALESCE(${sessionLastCol}, created_at),
              created_at,
              expires_at
            FROM user_sessions
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE user_sessions;
            ALTER TABLE user_sessions_v5 RENAME TO user_sessions;
            CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
            CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);
          `);

          // 5. Rebuild app_settings: ON DELETE CASCADE + alert_min_tier + drop Discord columns
          const hasAlertMinTier = tableHasColumn(txDb, 'app_settings', 'alert_min_tier');
          const alertMinTierExpr = hasAlertMinTier
            ? "CASE WHEN alert_min_tier IN ('confirmed','corroborated','single_source','off') THEN alert_min_tier ELSE 'corroborated' END"
            : "'corroborated'";
          txDb.exec(`
            CREATE TABLE app_settings_v5 (
              user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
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
              alert_min_tier TEXT NOT NULL DEFAULT 'corroborated'
                CHECK (alert_min_tier IN ('confirmed', 'corroborated', 'single_source', 'off')),
              quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
              quiet_hours_start_et TEXT NOT NULL DEFAULT '23:00',
              quiet_hours_end_et TEXT NOT NULL DEFAULT '07:00',
              quiet_hours_allow_critical INTEGER NOT NULL DEFAULT 1,
              anomaly_pct_threshold REAL NOT NULL DEFAULT 2.5,
              anomaly_rel_vol_threshold REAL NOT NULL DEFAULT 3.0,
              updated_at TEXT NOT NULL
            );
            INSERT INTO app_settings_v5 (
              user_id, theme, custom_theme_json, glass_quality, contrast_level, colorblind_palette,
              density, reduced_motion_override, always_black_system_bars,
              overview_bubble_count, overview_bubble_symbols_json, homepage_layout_json,
              primary_currency, default_chart_range,
              show_moving_averages, show_drawdowns, show_catalyst_markers,
              alert_min_tier, quiet_hours_enabled,
              quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
              anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
            )
            SELECT
              user_id, theme, custom_theme_json, glass_quality, contrast_level, colorblind_palette,
              density, reduced_motion_override, always_black_system_bars,
              overview_bubble_count, overview_bubble_symbols_json, homepage_layout_json,
              primary_currency, default_chart_range,
              show_moving_averages, show_drawdowns, show_catalyst_markers,
              ${alertMinTierExpr}, quiet_hours_enabled,
              quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
              anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
            FROM app_settings
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE app_settings;
            ALTER TABLE app_settings_v5 RENAME TO app_settings;
          `);

          // 6. Rebuild watchlist, portfolio_positions, custom_watch_topics, alert_rules, alert_events
          //    with explicit REFERENCES users(id) ON DELETE CASCADE and drop legacy Discord columns
          txDb.exec(`
            CREATE TABLE watchlist_v5 (
              user_id TEXT NOT NULL DEFAULT 'default' REFERENCES users(id) ON DELETE CASCADE,
              symbol TEXT NOT NULL,
              sort_order INTEGER NOT NULL DEFAULT 0,
              notes TEXT,
              is_custom INTEGER NOT NULL DEFAULT 0,
              alert_sensitivity TEXT NOT NULL DEFAULT 'normal',
              added_at TEXT NOT NULL,
              PRIMARY KEY (user_id, symbol)
            );
            INSERT INTO watchlist_v5 (user_id, symbol, sort_order, notes, is_custom, alert_sensitivity, added_at)
            SELECT user_id, symbol, sort_order, notes, is_custom, alert_sensitivity, added_at
            FROM watchlist
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE watchlist;
            ALTER TABLE watchlist_v5 RENAME TO watchlist;

            CREATE TABLE portfolio_positions_v5 (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL DEFAULT 'default' REFERENCES users(id) ON DELETE CASCADE,
              symbol TEXT NOT NULL,
              shares REAL NOT NULL CHECK (shares >= 0),
              avg_cost REAL NOT NULL CHECK (avg_cost >= 0),
              cost_currency TEXT NOT NULL DEFAULT 'USD',
              notes TEXT,
              updated_at TEXT NOT NULL,
              UNIQUE (user_id, symbol)
            );
            INSERT INTO portfolio_positions_v5 (id, user_id, symbol, shares, avg_cost, cost_currency, notes, updated_at)
            SELECT id, user_id, symbol, shares, avg_cost, cost_currency, notes, updated_at
            FROM portfolio_positions
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE portfolio_positions;
            ALTER TABLE portfolio_positions_v5 RENAME TO portfolio_positions;
            CREATE INDEX IF NOT EXISTS idx_portfolio_positions_user_id ON portfolio_positions(user_id);

            CREATE TABLE custom_watch_topics_v5 (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL DEFAULT 'default' REFERENCES users(id) ON DELETE CASCADE,
              query TEXT NOT NULL,
              linked_tickers TEXT NOT NULL DEFAULT '[]',
              severity_boost INTEGER NOT NULL DEFAULT 20,
              enabled INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL
            );
            INSERT INTO custom_watch_topics_v5 (id, user_id, query, linked_tickers, severity_boost, enabled, created_at)
            SELECT id, user_id, query, linked_tickers, severity_boost, enabled, created_at
            FROM custom_watch_topics
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE custom_watch_topics;
            ALTER TABLE custom_watch_topics_v5 RENAME TO custom_watch_topics;
            CREATE INDEX IF NOT EXISTS idx_custom_watch_topics_user ON custom_watch_topics(user_id, created_at DESC);

            CREATE TABLE alert_rules_v5 (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL DEFAULT 'default' REFERENCES users(id) ON DELETE CASCADE,
              symbol TEXT NOT NULL,
              type TEXT NOT NULL,
              threshold REAL,
              enabled INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              last_triggered_at TEXT
            );
            INSERT INTO alert_rules_v5 (id, user_id, symbol, type, threshold, enabled, created_at, last_triggered_at)
            SELECT id, user_id, symbol, type, threshold, enabled, created_at, last_triggered_at
            FROM alert_rules
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE alert_rules;
            ALTER TABLE alert_rules_v5 RENAME TO alert_rules;
            CREATE INDEX IF NOT EXISTS idx_alert_rules_user ON alert_rules(user_id, created_at DESC);

            CREATE TABLE alert_events_v5 (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL DEFAULT 'default' REFERENCES users(id) ON DELETE CASCADE,
              rule_id TEXT,
              triage_id TEXT,
              symbol TEXT NOT NULL,
              severity TEXT NOT NULL,
              title TEXT NOT NULL,
              body TEXT NOT NULL,
              is_read INTEGER NOT NULL DEFAULT 0,
              triggered_at TEXT NOT NULL
            );
            INSERT INTO alert_events_v5 (id, user_id, rule_id, triage_id, symbol, severity, title, body, is_read, triggered_at)
            SELECT id, user_id, rule_id, triage_id, symbol, severity, title, body, is_read, triggered_at
            FROM alert_events
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE alert_events;
            ALTER TABLE alert_events_v5 RENAME TO alert_events;
            CREATE INDEX IF NOT EXISTS idx_alert_events_triggered_desc ON alert_events(triggered_at DESC);
            CREATE INDEX IF NOT EXISTS idx_alert_events_user_triggered ON alert_events(user_id, triggered_at DESC);

            CREATE TABLE news_triage_log_v5 (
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
              user_feedback TEXT,
              created_at TEXT NOT NULL
            );
            INSERT INTO news_triage_log_v5 (
              id, cluster_key, article_id, headline, source, url, analysis_status,
              stage_reached, local_score, severity, relevancy_score, surprise_factor,
              time_horizon, source_count, catalyst_type, impact_direction, confidence,
              affected_tickers, matched_entities, why_it_matters, price_context_json,
              model_used, user_feedback, created_at
            )
            SELECT
              id, cluster_key, article_id, headline, source, url, analysis_status,
              stage_reached, local_score, severity, relevancy_score, surprise_factor,
              time_horizon, source_count, catalyst_type, impact_direction, confidence,
              affected_tickers, matched_entities, why_it_matters, price_context_json,
              model_used, user_feedback, created_at
            FROM news_triage_log;
            DROP TABLE news_triage_log;
            ALTER TABLE news_triage_log_v5 RENAME TO news_triage_log;
            CREATE INDEX IF NOT EXISTS idx_triage_severity_created ON news_triage_log(severity, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_triage_cluster_key ON news_triage_log(cluster_key);

            PRAGMA user_version = 5;
          `);
        });
      } finally {
        db.exec('PRAGMA foreign_keys = ON;');
      }

      const fkAfterV5 = db.prepare('PRAGMA foreign_keys').get() as
        | { foreign_keys?: unknown }
        | undefined;
      if (asNumber(fkAfterV5?.foreign_keys, 0) !== 1) {
        throw new Error('FATAL: PRAGMA foreign_keys disabled after Migration v5');
      }
      const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
      if (fkViolations.length > 0) {
        throw new Error(
          `FATAL: Migration v5 foreign_key_check failed with ${fkViolations.length} violation(s)`,
        );
      }
    }

    // 7. Seed defaults: app_settings, TOP_12_BELLWETHERS watchlist (if empty), noise_blocklist, macro calendar
    seedInitialDefaults(ctx);
  }

  function migrateNullableMarketColumns(db: DatabaseSync): void {
    const needsQuotesRebuild =
      columnIsNotNull(db, 'quotes', 'price_cad') ||
      columnIsNotNull(db, 'quotes', 'change_cad') ||
      columnIsNotNull(db, 'quotes', 'fx_rate');
    const needsCompaniesRebuild = columnIsNotNull(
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

  function migrateUserOwnedTables(db: DatabaseSync): void {
    const needsAppSettings = !tableHasColumn(db, 'app_settings', 'user_id');
    const needsWatchlist = !tableHasColumn(db, 'watchlist', 'user_id');
    const needsPortfolio = !tableHasColumn(
      db,
      'portfolio_positions',
      'user_id',
    );
    const needsTopics = !tableHasColumn(
      db,
      'custom_watch_topics',
      'user_id',
    );
    const needsAlertRules = !tableHasColumn(db, 'alert_rules', 'user_id');
    const needsAlertEvents = !tableHasColumn(db, 'alert_events', 'user_id');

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

  export function seedUserDefaults(db: DatabaseSync, userId: string, now: string): void {
    db.prepare(`
      INSERT INTO app_settings (
        user_id, theme, custom_theme_json, glass_quality, contrast_level, colorblind_palette,
        density, reduced_motion_override, always_black_system_bars,
        overview_bubble_count, overview_bubble_symbols_json, homepage_layout_json,
        primary_currency, default_chart_range,
        show_moving_averages, show_drawdowns, show_catalyst_markers,
        alert_min_tier, quiet_hours_enabled,
        quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
        anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      DEFAULT_APP_SETTINGS.alertMinTier ?? 'corroborated',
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

  export function seedInitialDefaults(ctx: SqliteDbContext): void {
    const now = new Date().toISOString();
    ctx.withTransaction((db) => {
      // Ensure sentinel 'default' user exists so FK constraints hold for direct-LAN state
      db.prepare(
        `INSERT OR IGNORE INTO users (
           id, username, username_canonical, role, status, created_at, last_login_at
         ) VALUES (?, 'local-owner', 'local-owner', 'admin', 'approved', ?, ?)`,
      ).run(DEFAULT_USER_ID, now, now);

      // Seed default user_id ('default') app_settings and watchlist if empty
      seedUserDefaults(db, DEFAULT_USER_ID, now);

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
