import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  AlertChannel,
  AlertEvent,
  AlertRule,
  AlertRuleType,
  AnalystConsensus,
  AuthUser,
  CompanyProfile,
  CongressTrade,
  FundProfile,
  FxRate,
  ImpactTag,
  InsiderTrade,
  InstitutionalHolding,
  NewsArticle,
  OhlcvBar,
  Quote,
  SentimentLabel,
  SentimentResponse,
  UserSettings,
  WatchlistItem,
} from '@meridian/shared';
import type {
  PushSubscriptionRecord,
  StorageAdapter,
  StoredUserRecord,
} from '../types/container.js';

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

export class SqliteStorage implements StorageAdapter {
  private db: DatabaseSync | null = null;
  private readonly sqlitePath: string;

  constructor(sqlitePath: string) {
    this.sqlitePath = sqlitePath;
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
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS companies (
        symbol TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sector TEXT NOT NULL,
        industry TEXT NOT NULL,
        cik TEXT NOT NULL,
        description TEXT NOT NULL,
        aliases TEXT NOT NULL DEFAULT '[]',
        baseline_price REAL NOT NULL,
        market_cap_billions REAL NOT NULL,
        pe_ratio REAL,
        dividend_yield REAL NOT NULL DEFAULT 0,
        fifty_two_week_low REAL NOT NULL,
        fifty_two_week_high REAL NOT NULL,
        next_earnings_date TEXT,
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
        PRIMARY KEY (symbol, date)
      );
      CREATE INDEX IF NOT EXISTS idx_ohlcv_daily_symbol_date_desc
        ON ohlcv_daily (symbol, date DESC);

      CREATE TABLE IF NOT EXISTS quotes (
        symbol TEXT PRIMARY KEY,
        name TEXT,
        price_usd REAL NOT NULL,
        price_cad REAL NOT NULL,
        change_usd REAL NOT NULL,
        change_cad REAL NOT NULL,
        change_pct REAL NOT NULL,
        previous_close_usd REAL NOT NULL,
        open_usd REAL NOT NULL,
        high_usd REAL NOT NULL,
        low_usd REAL NOT NULL,
        volume INTEGER NOT NULL,
        avg_volume INTEGER,
        market_cap_billions REAL,
        fx_rate REAL NOT NULL,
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

      CREATE TABLE IF NOT EXISTS congress_trades (
        id TEXT PRIMARY KEY,
        politician TEXT NOT NULL,
        chamber TEXT NOT NULL,
        party TEXT NOT NULL,
        state TEXT,
        symbol TEXT NOT NULL,
        asset_description TEXT,
        transaction_type TEXT NOT NULL,
        amount_range TEXT NOT NULL,
        amount_min_usd REAL NOT NULL,
        amount_max_usd REAL NOT NULL,
        trade_date TEXT NOT NULL,
        disclosure_date TEXT NOT NULL,
        is_notable INTEGER NOT NULL DEFAULT 0,
        source_url TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_congress_symbol_date
        ON congress_trades (symbol, disclosure_date DESC);

      CREATE TABLE IF NOT EXISTS analyst_consensus (
        symbol TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT,
        is_guest INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        settings TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watchlists (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        added_at TEXT NOT NULL,
        notes TEXT,
        PRIMARY KEY (user_id, symbol)
      );
      CREATE INDEX IF NOT EXISTS idx_watchlists_user_order
        ON watchlists (user_id, sort_order ASC);

      CREATE TABLE IF NOT EXISTS alert_rules (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        type TEXT NOT NULL,
        threshold REAL,
        enabled INTEGER NOT NULL DEFAULT 1,
        channels TEXT NOT NULL DEFAULT '["in_app"]',
        created_at TEXT NOT NULL,
        last_triggered_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_alert_rules_user
        ON alert_rules (user_id);

      CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        triggered_at TEXT NOT NULL,
        read INTEGER NOT NULL DEFAULT 0,
        metadata TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_alert_events_user_time
        ON alert_events (user_id, triggered_at DESC);

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        endpoint_or_token TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_push_subs_user
        ON push_subscriptions (user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_push_subs_unique
        ON push_subscriptions (user_id, kind, endpoint_or_token);
    `);

    this.db = db;
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  async healthCheck(): Promise<{
    ok: boolean;
    engine: 'postgres' | 'sqlite';
    latencyMs: number;
  }> {
    const start = performance.now();
    try {
      const db = this.getDb();
      db.prepare('SELECT 1 AS ok').get();
      return {
        ok: true,
        engine: 'sqlite',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      };
    } catch {
      return {
        ok: false,
        engine: 'sqlite',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      };
    }
  }

  async upsertTickers(tickers: readonly CompanyProfile[]): Promise<void> {
    if (tickers.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO companies (
          symbol, name, sector, industry, cik, description, aliases,
          baseline_price, market_cap_billions, pe_ratio, dividend_yield,
          fifty_two_week_low, fifty_two_week_high, next_earnings_date,
          logo_url, is_benchmark, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          next_earnings_date = excluded.next_earnings_date,
          logo_url = excluded.logo_url,
          is_benchmark = excluded.is_benchmark,
          updated_at = excluded.updated_at
      `);
      const now = new Date().toISOString();
      for (const t of tickers) {
        stmt.run(
          t.symbol.toUpperCase(),
          t.name,
          t.sector,
          t.industry,
          t.cik,
          t.description,
          JSON.stringify(t.aliases ?? []),
          t.baselinePrice,
          t.marketCapBillions,
          t.peRatio ?? null,
          t.dividendYield,
          t.fiftyTwoWeekLow,
          t.fiftyTwoWeekHigh,
          t.nextEarningsDate ?? null,
          t.logoUrl ?? null,
          t.isBenchmark ? 1 : 0,
          now,
        );
      }
    });
  }

  async getTickers(): Promise<CompanyProfile[]> {
    const db = this.getDb();
    const rows = db
      .prepare('SELECT * FROM companies ORDER BY is_benchmark ASC, market_cap_billions DESC')
      .all();
    return rows.map((r) => ({
      symbol: asString(r.symbol),
      name: asString(r.name),
      sector: asString(r.sector),
      industry: asString(r.industry),
      cik: asString(r.cik),
      description: asString(r.description),
      aliases: parseJson<string[]>(r.aliases, []),
      baselinePrice: asNumber(r.baseline_price),
      marketCapBillions: asNumber(r.market_cap_billions),
      peRatio: asNullableNumber(r.pe_ratio),
      dividendYield: asNumber(r.dividend_yield),
      fiftyTwoWeekLow: asNumber(r.fifty_two_week_low),
      fiftyTwoWeekHigh: asNumber(r.fifty_two_week_high),
      nextEarningsDate: asNullableString(r.next_earnings_date),
      ...(r.logo_url ? { logoUrl: asString(r.logo_url) } : {}),
      ...(asBool(r.is_benchmark) ? { isBenchmark: true } : {}),
    }));
  }

  async upsertQuotes(quotes: readonly Quote[]): Promise<void> {
    if (quotes.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO quotes (
          symbol, name, price_usd, price_cad, change_usd, change_cad, change_pct,
          previous_close_usd, open_usd, high_usd, low_usd, volume, avg_volume,
          market_cap_billions, fx_rate, is_stale, source, sparkline, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          is_stale = excluded.is_stale,
          source = excluded.source,
          sparkline = COALESCE(excluded.sparkline, quotes.sparkline),
          updated_at = excluded.updated_at
      `);

      for (const q of quotes) {
        stmt.run(
          q.symbol.toUpperCase(),
          q.name ?? null,
          q.priceUsd,
          q.priceCad,
          q.changeUsd,
          q.changeCad,
          q.changePct,
          q.previousCloseUsd,
          q.openUsd,
          q.highUsd,
          q.lowUsd,
          Math.round(q.volume),
          q.avgVolume != null ? Math.round(q.avgVolume) : null,
          q.marketCapBillions ?? null,
          q.fxRate,
          q.isStale ? 1 : 0,
          q.source,
          q.sparkline ? JSON.stringify(q.sparkline) : null,
          q.updatedAt,
        );
      }
    });
  }

  private mapQuoteRow(r: Record<string, unknown>): Quote {
    return {
      symbol: asString(r.symbol),
      ...(r.name ? { name: asString(r.name) } : {}),
      priceUsd: asNumber(r.price_usd),
      priceCad: asNumber(r.price_cad),
      changeUsd: asNumber(r.change_usd),
      changeCad: asNumber(r.change_cad),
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
      fxRate: asNumber(r.fx_rate),
      updatedAt: asString(r.updated_at),
      isStale: asBool(r.is_stale),
      source: asString(r.source),
      ...(r.sparkline ? { sparkline: parseJson<number[]>(r.sparkline, []) } : {}),
    };
  }

  async getQuote(symbol: string): Promise<Quote | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM quotes WHERE symbol = ?')
      .get(symbol.trim().toUpperCase());
    return row ? this.mapQuoteRow(row) : null;
  }

  async getAllQuotes(): Promise<Quote[]> {
    const db = this.getDb();
    const rows = db.prepare('SELECT * FROM quotes ORDER BY symbol ASC').all();
    return rows.map((r) => this.mapQuoteRow(r));
  }

  async upsertFxRate(fx: FxRate): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO fx_rates (pair, base, quote, rate, source, is_stale, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      fx.pair,
      fx.base,
      fx.quote,
      fx.rate,
      fx.source,
      fx.isStale ? 1 : 0,
      fx.updatedAt,
    );
  }

  async getLatestFxRate(): Promise<FxRate | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM fx_rates ORDER BY updated_at DESC, id DESC LIMIT 1')
      .get();
    if (!row) return null;
    return {
      pair: asString(row.pair, 'USD/CAD'),
      base: 'USD',
      quote: 'CAD',
      rate: asNumber(row.rate),
      updatedAt: asString(row.updated_at),
      source: asString(row.source),
      isStale: asBool(row.is_stale),
    };
  }

  async upsertOhlcvBars(
    symbol: string,
    bars: readonly OhlcvBar[],
  ): Promise<void> {
    if (bars.length === 0) return;
    const upper = symbol.trim().toUpperCase();
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO ohlcv_daily (symbol, date, timestamp, open, high, low, close, volume)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, date) DO UPDATE SET
          timestamp = excluded.timestamp,
          open = excluded.open,
          high = excluded.high,
          low = excluded.low,
          close = excluded.close,
          volume = excluded.volume
      `);
      for (const b of bars) {
        stmt.run(
          upper,
          b.date,
          Math.round(b.timestamp),
          b.open,
          b.high,
          b.low,
          b.close,
          Math.round(b.volume),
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
    const clauses: string[] = ['symbol = ?'];
    const params: SQLInputValue[] = [symbol.trim().toUpperCase()];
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
        `SELECT date, timestamp, open, high, low, close, volume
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
    }));
  }

  async upsertNewsArticles(articles: readonly NewsArticle[]): Promise<number> {
    if (articles.length === 0) return 0;
    return this.withTransaction((db) => {
      const checkStmt = db.prepare('SELECT 1 FROM news_articles WHERE id = ?');
      const upsertStmt = db.prepare(`
        INSERT INTO news_articles (
          id, title, snippet, url, source, published_at, tickers,
          sentiment, sentiment_score, sentiment_confidence, impact_tag,
          cluster_id, is_investor_news, image_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          cluster_id = COALESCE(excluded.cluster_id, news_articles.cluster_id),
          tickers = excluded.tickers,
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
          JSON.stringify(a.tickers.map((t) => t.toUpperCase())),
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
      params.push(filters.symbol.trim().toUpperCase());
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

    const articles: NewsArticle[] = rows.map((r) => ({
      id: asString(r.id),
      title: asString(r.title),
      snippet: asString(r.snippet),
      url: asString(r.url),
      source: asString(r.source),
      publishedAt: asString(r.published_at),
      tickers: parseJson<string[]>(r.tickers, []),
      sentiment: asString(r.sentiment, 'neutral') as SentimentLabel,
      sentimentScore: asNumber(r.sentiment_score),
      sentimentConfidence: asNumber(r.sentiment_confidence),
      impactTag: asString(r.impact_tag, 'Macro') as ImpactTag,
      ...(r.cluster_id ? { clusterId: asString(r.cluster_id) } : {}),
      isInvestorNews: asBool(r.is_investor_news),
      imageUrl: asNullableString(r.image_url),
    }));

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
      snapshot.symbol.trim().toUpperCase(),
      JSON.stringify(snapshot),
      snapshot.updatedAt,
    );
  }

  async getSentimentSnapshot(symbol: string): Promise<SentimentResponse | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT payload FROM sentiment_snapshots WHERE symbol = ?')
      .get(symbol.trim().toUpperCase());
    if (!row) return null;
    return parseJson<SentimentResponse | null>(row.payload, null);
  }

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
          h.symbol.toUpperCase(),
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
    return {
      id: asString(r.id),
      fundId: asString(r.fund_id),
      fundName: asString(r.fund_name),
      fundCik: asString(r.fund_cik),
      symbol: asString(r.symbol),
      ...(r.company_name ? { companyName: asString(r.company_name) } : {}),
      action: asString(r.action) as InstitutionalHolding['action'],
      shares: asNumber(r.shares),
      sharesChange: asNumber(r.shares_change),
      sharesChangePct: asNumber(r.shares_change_pct),
      valueUsdThousands: asNumber(r.value_usd_thousands),
      valueUsd: asNumber(r.value_usd),
      portfolioPct: asNumber(r.portfolio_pct),
      reportPeriod: asString(r.report_period),
      filingDate: asString(r.filing_date),
      filingType: asString(
        r.filing_type,
      ) as InstitutionalHolding['filingType'],
      ...(r.edgar_url ? { edgarUrl: asString(r.edgar_url) } : {}),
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
      .all(symbol.trim().toUpperCase());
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
          t.symbol.toUpperCase(),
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
      params.push(filters.symbol.trim().toUpperCase());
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
    return rows.map((r) => ({
      id: asString(r.id),
      symbol: asString(r.symbol),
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
      filingDate: asString(r.filing_date),
      formType: 'Form 4',
      isNotable: asBool(r.is_notable),
      ...(r.notable_reason ? { notableReason: asString(r.notable_reason) } : {}),
      ...(r.edgar_url ? { edgarUrl: asString(r.edgar_url) } : {}),
    }));
  }

  async upsertCongressTrades(trades: readonly CongressTrade[]): Promise<void> {
    if (trades.length === 0) return;
    this.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO congress_trades (
          id, politician, chamber, party, state, symbol, asset_description,
          transaction_type, amount_range, amount_min_usd, amount_max_usd,
          trade_date, disclosure_date, is_notable, source_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          is_notable = excluded.is_notable,
          source_url = COALESCE(excluded.source_url, congress_trades.source_url)
      `);
      for (const c of trades) {
        stmt.run(
          c.id,
          c.politician,
          c.chamber,
          c.party,
          c.state ?? null,
          c.symbol.toUpperCase(),
          c.assetDescription ?? null,
          c.transactionType,
          c.amountRange,
          c.amountMinUsd,
          c.amountMaxUsd,
          c.tradeDate,
          c.disclosureDate,
          c.isNotable ? 1 : 0,
          c.sourceUrl ?? null,
        );
      }
    });
  }

  async getCongressTrades(filters?: {
    symbol?: string;
    chamber?: 'House' | 'Senate';
    politician?: string;
    limit?: number;
  }): Promise<CongressTrade[]> {
    const db = this.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filters?.symbol) {
      clauses.push('symbol = ?');
      params.push(filters.symbol.trim().toUpperCase());
    }
    if (filters?.chamber) {
      clauses.push('chamber = ?');
      params.push(filters.chamber);
    }
    if (filters?.politician) {
      clauses.push('LOWER(politician) LIKE LOWER(?)');
      params.push(`%${filters.politician.trim()}%`);
    }
    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 1000));
    const rows = db
      .prepare(
        `SELECT * FROM congress_trades ${whereClause}
         ORDER BY disclosure_date DESC, trade_date DESC
         LIMIT ?`,
      )
      .all(...params, limit);
    return rows.map((r) => ({
      id: asString(r.id),
      politician: asString(r.politician),
      chamber: asString(r.chamber) as CongressTrade['chamber'],
      party: asString(r.party) as CongressTrade['party'],
      ...(r.state ? { state: asString(r.state) } : {}),
      symbol: asString(r.symbol),
      ...(r.asset_description
        ? { assetDescription: asString(r.asset_description) }
        : {}),
      transactionType: asString(
        r.transaction_type,
      ) as CongressTrade['transactionType'],
      amountRange: asString(r.amount_range),
      amountMinUsd: asNumber(r.amount_min_usd),
      amountMaxUsd: asNumber(r.amount_max_usd),
      tradeDate: asString(r.trade_date),
      disclosureDate: asString(r.disclosure_date),
      isNotable: asBool(r.is_notable),
      ...(r.source_url ? { sourceUrl: asString(r.source_url) } : {}),
    }));
  }

  async upsertAnalystConsensus(consensus: AnalystConsensus): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO analyst_consensus (symbol, payload, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(symbol) DO UPDATE SET
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
    ).run(
      consensus.symbol.trim().toUpperCase(),
      JSON.stringify(consensus),
      consensus.updatedAt,
    );
  }

  async getAnalystConsensus(symbol: string): Promise<AnalystConsensus | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT payload FROM analyst_consensus WHERE symbol = ?')
      .get(symbol.trim().toUpperCase());
    if (!row) return null;
    return parseJson<AnalystConsensus | null>(row.payload, null);
  }

  private mapUserRow(r: Record<string, unknown>): StoredUserRecord {
    return {
      id: asString(r.id),
      email: asNullableString(r.email),
      displayName: asString(r.display_name),
      isGuest: asBool(r.is_guest),
      createdAt: asString(r.created_at),
      passwordHash: asNullableString(r.password_hash),
    };
  }

  async getOrCreateGuestUser(guestId: string): Promise<AuthUser> {
    const existing = await this.getUserById(guestId);
    if (existing) {
      const { passwordHash: _omit, ...authUser } = existing;
      return authUser;
    }
    const db = this.getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, display_name, password_hash, is_guest, created_at)
       VALUES (?, NULL, 'Guest', NULL, 1, ?)
       ON CONFLICT(id) DO NOTHING`,
    ).run(guestId, now);
    const created = await this.getUserById(guestId);
    if (!created) {
      return {
        id: guestId,
        email: null,
        displayName: 'Guest',
        isGuest: true,
        createdAt: now,
      };
    }
    const { passwordHash: _omit, ...authUser } = created;
    return authUser;
  }

  async getUserById(userId: string): Promise<StoredUserRecord | null> {
    const db = this.getDb();
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return row ? this.mapUserRow(row) : null;
  }

  async getUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
      .get(email.trim().toLowerCase());
    return row ? this.mapUserRow(row) : null;
  }

  async createUser(input: {
    id: string;
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<AuthUser> {
    const db = this.getDb();
    const now = new Date().toISOString();
    const normalizedEmail = input.email.trim().toLowerCase();
    db.prepare(
      `INSERT INTO users (id, email, display_name, password_hash, is_guest, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`,
    ).run(input.id, normalizedEmail, input.displayName, input.passwordHash, now);
    return {
      id: input.id,
      email: normalizedEmail,
      displayName: input.displayName,
      isGuest: false,
      createdAt: now,
    };
  }

  async getUserSettings(userId: string): Promise<UserSettings | null> {
    const db = this.getDb();
    const row = db
      .prepare('SELECT settings FROM user_settings WHERE user_id = ?')
      .get(userId);
    if (!row) return null;
    return parseJson<UserSettings | null>(row.settings, null);
  }

  async upsertUserSettings(
    userId: string,
    settings: UserSettings,
  ): Promise<void> {
    const db = this.getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO user_settings (user_id, settings, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         settings = excluded.settings,
         updated_at = excluded.updated_at`,
    ).run(userId, JSON.stringify(settings), now);
  }

  async getWatchlist(userId: string): Promise<WatchlistItem[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM watchlists WHERE user_id = ? ORDER BY sort_order ASC, added_at ASC',
      )
      .all(userId);
    return rows.map((r) => ({
      symbol: asString(r.symbol),
      sortOrder: asNumber(r.sort_order),
      addedAt: asString(r.added_at),
      ...(r.notes ? { notes: asString(r.notes) } : {}),
    }));
  }

  async replaceWatchlist(
    userId: string,
    items: readonly WatchlistItem[],
  ): Promise<void> {
    this.withTransaction((db) => {
      db.prepare('DELETE FROM watchlists WHERE user_id = ?').run(userId);
      const stmt = db.prepare(`
        INSERT INTO watchlists (user_id, symbol, sort_order, added_at, notes)
        VALUES (?, ?, ?, ?, ?)
      `);
      for (const item of items) {
        stmt.run(
          userId,
          item.symbol.trim().toUpperCase(),
          item.sortOrder,
          item.addedAt,
          item.notes ?? null,
        );
      }
    });
  }

  async getAlertRules(userId?: string): Promise<AlertRule[]> {
    const db = this.getDb();
    const rows = userId
      ? db
          .prepare(
            'SELECT * FROM alert_rules WHERE user_id = ? ORDER BY created_at DESC',
          )
          .all(userId)
      : db
          .prepare('SELECT * FROM alert_rules ORDER BY created_at DESC')
          .all();
    return rows.map((r) => ({
      id: asString(r.id),
      userId: asString(r.user_id),
      symbol: asString(r.symbol),
      type: asString(r.type) as AlertRuleType,
      threshold: asNullableNumber(r.threshold),
      enabled: asBool(r.enabled),
      channels: parseJson<AlertChannel[]>(r.channels, ['in_app']),
      createdAt: asString(r.created_at),
      lastTriggeredAt: asNullableString(r.last_triggered_at),
    }));
  }

  async upsertAlertRule(rule: AlertRule): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO alert_rules (
        id, user_id, symbol, type, threshold, enabled, channels, created_at, last_triggered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        symbol = excluded.symbol,
        type = excluded.type,
        threshold = excluded.threshold,
        enabled = excluded.enabled,
        channels = excluded.channels,
        last_triggered_at = excluded.last_triggered_at`,
    ).run(
      rule.id,
      rule.userId,
      rule.symbol.trim().toUpperCase(),
      rule.type,
      rule.threshold ?? null,
      rule.enabled ? 1 : 0,
      JSON.stringify(rule.channels),
      rule.createdAt,
      rule.lastTriggeredAt ?? null,
    );
  }

  async deleteAlertRule(userId: string, ruleId: string): Promise<void> {
    const db = this.getDb();
    db.prepare('DELETE FROM alert_rules WHERE id = ? AND user_id = ?').run(
      ruleId,
      userId,
    );
  }

  async saveAlertEvent(event: AlertEvent): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO alert_events (
        id, rule_id, user_id, symbol, type, title, message, triggered_at, read, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        read = excluded.read,
        metadata = excluded.metadata`,
    ).run(
      event.id,
      event.ruleId,
      event.userId,
      event.symbol.trim().toUpperCase(),
      event.type,
      event.title,
      event.message,
      event.triggeredAt,
      event.read ? 1 : 0,
      event.metadata ? JSON.stringify(event.metadata) : null,
    );
  }

  async getAlertEvents(userId: string, limit = 100): Promise<AlertEvent[]> {
    const db = this.getDb();
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const rows = db
      .prepare(
        'SELECT * FROM alert_events WHERE user_id = ? ORDER BY triggered_at DESC LIMIT ?',
      )
      .all(userId, safeLimit);
    return rows.map((r) => ({
      id: asString(r.id),
      ruleId: asString(r.rule_id),
      userId: asString(r.user_id),
      symbol: asString(r.symbol),
      type: asString(r.type) as AlertRuleType,
      title: asString(r.title),
      message: asString(r.message),
      triggeredAt: asString(r.triggered_at),
      read: asBool(r.read),
      ...(r.metadata
        ? { metadata: parseJson<Record<string, unknown>>(r.metadata, {}) }
        : {}),
    }));
  }

  async markAlertRead(userId: string, eventId: string): Promise<void> {
    const db = this.getDb();
    db.prepare(
      'UPDATE alert_events SET read = 1 WHERE id = ? AND user_id = ?',
    ).run(eventId, userId);
  }

  async savePushSubscription(record: PushSubscriptionRecord): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO push_subscriptions (
        id, user_id, kind, endpoint_or_token, payload_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, kind, endpoint_or_token) DO UPDATE SET
        id = excluded.id,
        payload_json = excluded.payload_json,
        created_at = excluded.created_at`,
    ).run(
      record.id,
      record.userId,
      record.kind,
      record.endpointOrToken,
      record.payloadJson,
      record.createdAt,
    );
  }

  async getPushSubscriptions(
    userId: string,
  ): Promise<PushSubscriptionRecord[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC',
      )
      .all(userId);
    return rows.map((r) => ({
      id: asString(r.id),
      userId: asString(r.user_id),
      kind: asString(r.kind) as PushSubscriptionRecord['kind'],
      endpointOrToken: asString(r.endpoint_or_token),
      payloadJson: asString(r.payload_json),
      createdAt: asString(r.created_at),
    }));
  }
}
