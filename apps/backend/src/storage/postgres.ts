import { Pool, type PoolClient } from 'pg';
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

function toIso(val: unknown): string {
  if (val instanceof Date) {
    return val.toISOString();
  }
  return typeof val === 'string' ? val : String(val ?? '');
}

function parseJsonValue<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) {
    return fallback;
  }
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

export class PostgresStorage implements StorageAdapter {
  private readonly pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  private async withTransaction<T>(
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tickers (
        symbol TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sector TEXT NOT NULL,
        industry TEXT NOT NULL,
        cik CHAR(10) NOT NULL,
        description TEXT NOT NULL,
        aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
        baseline_price DOUBLE PRECISION NOT NULL,
        market_cap_billions DOUBLE PRECISION NOT NULL,
        pe_ratio DOUBLE PRECISION,
        dividend_yield DOUBLE PRECISION NOT NULL DEFAULT 0,
        fifty_two_week_low DOUBLE PRECISION NOT NULL,
        fifty_two_week_high DOUBLE PRECISION NOT NULL,
        next_earnings_date TEXT,
        logo_url TEXT,
        is_benchmark BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS ohlcv_daily (
        symbol TEXT NOT NULL REFERENCES tickers(symbol) ON DELETE CASCADE,
        date DATE NOT NULL,
        timestamp BIGINT NOT NULL,
        open DOUBLE PRECISION NOT NULL,
        high DOUBLE PRECISION NOT NULL,
        low DOUBLE PRECISION NOT NULL,
        close DOUBLE PRECISION NOT NULL,
        volume BIGINT NOT NULL,
        PRIMARY KEY (symbol, date)
      );
      CREATE INDEX IF NOT EXISTS idx_ohlcv_daily_symbol_date_desc
        ON ohlcv_daily (symbol, date DESC);

      CREATE TABLE IF NOT EXISTS quotes (
        symbol TEXT NOT NULL REFERENCES tickers(symbol) ON DELETE CASCADE,
        price_usd DOUBLE PRECISION NOT NULL,
        price_cad DOUBLE PRECISION NOT NULL,
        change_usd DOUBLE PRECISION NOT NULL,
        change_cad DOUBLE PRECISION NOT NULL,
        change_pct DOUBLE PRECISION NOT NULL,
        previous_close_usd DOUBLE PRECISION NOT NULL,
        open_usd DOUBLE PRECISION NOT NULL,
        high_usd DOUBLE PRECISION NOT NULL,
        low_usd DOUBLE PRECISION NOT NULL,
        volume BIGINT NOT NULL,
        avg_volume BIGINT,
        market_cap_billions DOUBLE PRECISION,
        fx_rate DOUBLE PRECISION NOT NULL,
        is_stale BOOLEAN NOT NULL DEFAULT FALSE,
        source TEXT NOT NULL,
        sparkline JSONB,
        updated_at TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quotes_symbol_updated_desc
        ON quotes (symbol, updated_at DESC);

      CREATE TABLE IF NOT EXISTS fx_rates (
        id BIGSERIAL PRIMARY KEY,
        pair TEXT NOT NULL DEFAULT 'USD/CAD',
        base TEXT NOT NULL DEFAULT 'USD',
        quote TEXT NOT NULL DEFAULT 'CAD',
        rate DOUBLE PRECISION NOT NULL,
        source TEXT NOT NULL,
        is_stale BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fx_rates_updated_desc
        ON fx_rates (updated_at DESC);

      CREATE TABLE IF NOT EXISTS news_articles (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        snippet TEXT NOT NULL,
        url TEXT NOT NULL,
        source TEXT NOT NULL,
        published_at TIMESTAMPTZ NOT NULL,
        tickers JSONB NOT NULL DEFAULT '[]'::jsonb,
        sentiment TEXT NOT NULL CHECK (sentiment IN ('bullish', 'neutral', 'bearish')),
        sentiment_score DOUBLE PRECISION NOT NULL,
        sentiment_confidence DOUBLE PRECISION NOT NULL,
        impact_tag TEXT NOT NULL,
        cluster_id TEXT,
        is_investor_news BOOLEAN NOT NULL DEFAULT FALSE,
        image_url TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_news_published_desc
        ON news_articles (published_at DESC);
      CREATE INDEX IF NOT EXISTS idx_news_cluster_id
        ON news_articles (cluster_id);
      CREATE INDEX IF NOT EXISTS idx_news_tickers_gin
        ON news_articles USING GIN (tickers);

      CREATE TABLE IF NOT EXISTS sentiment_snapshots (
        symbol TEXT PRIMARY KEY REFERENCES tickers(symbol) ON DELETE CASCADE,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS funds (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        cik CHAR(10) NOT NULL,
        manager TEXT NOT NULL,
        aum_billions DOUBLE PRECISION NOT NULL,
        strategy TEXT NOT NULL,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS institutional_holdings (
        id TEXT PRIMARY KEY,
        fund_id TEXT NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
        fund_name TEXT NOT NULL,
        fund_cik CHAR(10) NOT NULL,
        symbol TEXT NOT NULL,
        company_name TEXT,
        action TEXT NOT NULL CHECK (action IN ('NEW', 'INCREASED', 'HELD', 'REDUCED', 'EXITED')),
        shares BIGINT NOT NULL,
        shares_change BIGINT NOT NULL,
        shares_change_pct DOUBLE PRECISION NOT NULL,
        value_usd_thousands DOUBLE PRECISION NOT NULL,
        value_usd DOUBLE PRECISION NOT NULL,
        portfolio_pct DOUBLE PRECISION NOT NULL,
        report_period TEXT NOT NULL,
        filing_date TEXT NOT NULL,
        filing_type TEXT NOT NULL CHECK (filing_type IN ('13F-HR', '13D', '13G')),
        edgar_url TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_inst_symbol ON institutional_holdings (symbol);
      CREATE INDEX IF NOT EXISTS idx_inst_fund ON institutional_holdings (fund_id);

      CREATE TABLE IF NOT EXISTS insider_trades (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        insider_name TEXT NOT NULL,
        role TEXT NOT NULL,
        transaction_type TEXT NOT NULL CHECK (transaction_type IN ('BUY', 'SELL', 'GRANT', 'OPTION_EXERCISE')),
        shares BIGINT NOT NULL,
        price_usd DOUBLE PRECISION NOT NULL,
        total_value_usd DOUBLE PRECISION NOT NULL,
        shares_owned_after BIGINT,
        transaction_date TEXT NOT NULL,
        filing_date TEXT NOT NULL,
        form_type TEXT NOT NULL DEFAULT 'Form 4',
        is_notable BOOLEAN NOT NULL DEFAULT FALSE,
        notable_reason TEXT,
        edgar_url TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_insider_symbol_date
        ON insider_trades (symbol, transaction_date DESC);

      CREATE TABLE IF NOT EXISTS congress_trades (
        id TEXT PRIMARY KEY,
        politician TEXT NOT NULL,
        chamber TEXT NOT NULL CHECK (chamber IN ('House', 'Senate')),
        party TEXT NOT NULL CHECK (party IN ('D', 'R', 'I')),
        state TEXT,
        symbol TEXT NOT NULL,
        asset_description TEXT,
        transaction_type TEXT NOT NULL CHECK (transaction_type IN ('PURCHASE', 'SALE', 'EXCHANGE')),
        amount_range TEXT NOT NULL,
        amount_min_usd DOUBLE PRECISION NOT NULL,
        amount_max_usd DOUBLE PRECISION NOT NULL,
        trade_date TEXT NOT NULL,
        disclosure_date TEXT NOT NULL,
        is_notable BOOLEAN NOT NULL DEFAULT FALSE,
        source_url TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_congress_symbol_date
        ON congress_trades (symbol, disclosure_date DESC);

      CREATE TABLE IF NOT EXISTS analyst_consensus (
        symbol TEXT PRIMARY KEY REFERENCES tickers(symbol) ON DELETE CASCADE,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT,
        is_guest BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS user_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        settings JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS watchlist_items (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        notes TEXT,
        PRIMARY KEY (user_id, symbol)
      );

      CREATE TABLE IF NOT EXISTS alert_rules (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        type TEXT NOT NULL,
        threshold DOUBLE PRECISION,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        channels JSONB NOT NULL DEFAULT '["in_app"]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_triggered_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_alert_rules_user ON alert_rules (user_id);

      CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        read BOOLEAN NOT NULL DEFAULT FALSE,
        metadata JSONB
      );
      CREATE INDEX IF NOT EXISTS idx_alert_events_user_time
        ON alert_events (user_id, triggered_at DESC);

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('web_push', 'fcm')),
        endpoint_or_token TEXT NOT NULL,
        payload_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions (user_id);
    `);

    // Enable TimescaleDB hypertables when extension is present
    await this.pool.query(`
      DO $$
      BEGIN
        CREATE EXTENSION IF NOT EXISTS timescaledb;
        PERFORM create_hypertable('ohlcv_daily', 'date', if_not_exists => TRUE);
        PERFORM create_hypertable('quotes', 'updated_at', if_not_exists => TRUE);
      EXCEPTION
        WHEN OTHERS THEN
          NULL;
      END
      $$;
    `);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async healthCheck(): Promise<{
    ok: boolean;
    engine: 'postgres' | 'sqlite';
    latencyMs: number;
  }> {
    const start = performance.now();
    try {
      await this.pool.query('SELECT 1');
      return {
        ok: true,
        engine: 'postgres',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      };
    } catch {
      return {
        ok: false,
        engine: 'postgres',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      };
    }
  }

  async upsertTickers(tickers: readonly CompanyProfile[]): Promise<void> {
    if (tickers.length === 0) return;
    await this.withTransaction(async (client) => {
      for (const t of tickers) {
        await client.query(
          `INSERT INTO tickers (
            symbol, name, sector, industry, cik, description, aliases,
            baseline_price, market_cap_billions, pe_ratio, dividend_yield,
            fifty_two_week_low, fifty_two_week_high, next_earnings_date,
            logo_url, is_benchmark, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW())
          ON CONFLICT (symbol) DO UPDATE SET
            name = EXCLUDED.name,
            sector = EXCLUDED.sector,
            industry = EXCLUDED.industry,
            cik = EXCLUDED.cik,
            description = EXCLUDED.description,
            aliases = EXCLUDED.aliases,
            baseline_price = EXCLUDED.baseline_price,
            market_cap_billions = EXCLUDED.market_cap_billions,
            pe_ratio = EXCLUDED.pe_ratio,
            dividend_yield = EXCLUDED.dividend_yield,
            fifty_two_week_low = EXCLUDED.fifty_two_week_low,
            fifty_two_week_high = EXCLUDED.fifty_two_week_high,
            next_earnings_date = EXCLUDED.next_earnings_date,
            logo_url = EXCLUDED.logo_url,
            is_benchmark = EXCLUDED.is_benchmark,
            updated_at = NOW()`,
          [
            t.symbol.toUpperCase(),
            t.name,
            t.sector,
            t.industry,
            t.cik.trim().padStart(10, '0'),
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
            Boolean(t.isBenchmark),
          ],
        );
      }
    });
  }

  async getTickers(): Promise<CompanyProfile[]> {
    const res = await this.pool.query(
      'SELECT * FROM tickers ORDER BY is_benchmark ASC, market_cap_billions DESC',
    );
    return res.rows.map((r) => ({
      symbol: String(r.symbol),
      name: String(r.name),
      sector: String(r.sector),
      industry: String(r.industry),
      cik: String(r.cik).trim(),
      description: String(r.description),
      aliases: parseJsonValue<string[]>(r.aliases, []),
      baselinePrice: Number(r.baseline_price),
      marketCapBillions: Number(r.market_cap_billions),
      peRatio: r.pe_ratio != null ? Number(r.pe_ratio) : null,
      dividendYield: Number(r.dividend_yield),
      fiftyTwoWeekLow: Number(r.fifty_two_week_low),
      fiftyTwoWeekHigh: Number(r.fifty_two_week_high),
      nextEarningsDate: r.next_earnings_date
        ? String(r.next_earnings_date)
        : null,
      ...(r.logo_url ? { logoUrl: String(r.logo_url) } : {}),
      ...(r.is_benchmark ? { isBenchmark: true } : {}),
    }));
  }

  async upsertQuotes(quotes: readonly Quote[]): Promise<void> {
    if (quotes.length === 0) return;
    await this.withTransaction(async (client) => {
      for (const q of quotes) {
        await client.query(
          `INSERT INTO quotes (
            symbol, price_usd, price_cad, change_usd, change_cad, change_pct,
            previous_close_usd, open_usd, high_usd, low_usd, volume, avg_volume,
            market_cap_billions, fx_rate, is_stale, source, sparkline, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb, $18::timestamptz
          )`,
          [
            q.symbol.toUpperCase(),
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
            Boolean(q.isStale),
            q.source,
            q.sparkline ? JSON.stringify(q.sparkline) : null,
            q.updatedAt,
          ],
        );
      }
    });
  }

  private mapQuoteRow(r: Record<string, unknown>): Quote {
    return {
      symbol: String(r.symbol),
      ...(r.company_name ? { name: String(r.company_name) } : {}),
      priceUsd: Number(r.price_usd),
      priceCad: Number(r.price_cad),
      changeUsd: Number(r.change_usd),
      changeCad: Number(r.change_cad),
      changePct: Number(r.change_pct),
      previousCloseUsd: Number(r.previous_close_usd),
      openUsd: Number(r.open_usd),
      highUsd: Number(r.high_usd),
      lowUsd: Number(r.low_usd),
      volume: Number(r.volume),
      ...(r.avg_volume != null ? { avgVolume: Number(r.avg_volume) } : {}),
      ...(r.market_cap_billions != null
        ? { marketCapBillions: Number(r.market_cap_billions) }
        : {}),
      fxRate: Number(r.fx_rate),
      updatedAt: toIso(r.updated_at),
      isStale: Boolean(r.is_stale),
      source: String(r.source),
      ...(r.sparkline
        ? { sparkline: parseJsonValue<number[]>(r.sparkline, []) }
        : {}),
    };
  }

  async getQuote(symbol: string): Promise<Quote | null> {
    const res = await this.pool.query(
      `SELECT q.*, t.name AS company_name
       FROM quotes q
       LEFT JOIN tickers t ON t.symbol = q.symbol
       WHERE q.symbol = $1
       ORDER BY q.updated_at DESC
       LIMIT 1`,
      [symbol.trim().toUpperCase()],
    );
    return res.rows[0] ? this.mapQuoteRow(res.rows[0]) : null;
  }

  async getAllQuotes(): Promise<Quote[]> {
    const res = await this.pool.query(
      `SELECT DISTINCT ON (q.symbol) q.*, t.name AS company_name
       FROM quotes q
       LEFT JOIN tickers t ON t.symbol = q.symbol
       ORDER BY q.symbol ASC, q.updated_at DESC`,
    );
    return res.rows.map((r) => this.mapQuoteRow(r));
  }

  async upsertFxRate(fx: FxRate): Promise<void> {
    await this.pool.query(
      `INSERT INTO fx_rates (pair, base, quote, rate, source, is_stale, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
      [
        fx.pair,
        fx.base,
        fx.quote,
        fx.rate,
        fx.source,
        Boolean(fx.isStale),
        fx.updatedAt,
      ],
    );
  }

  async getLatestFxRate(): Promise<FxRate | null> {
    const res = await this.pool.query(
      'SELECT * FROM fx_rates ORDER BY updated_at DESC, id DESC LIMIT 1',
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      pair: String(r.pair),
      base: 'USD',
      quote: 'CAD',
      rate: Number(r.rate),
      updatedAt: toIso(r.updated_at),
      source: String(r.source),
      isStale: Boolean(r.is_stale),
    };
  }

  async upsertOhlcvBars(
    symbol: string,
    bars: readonly OhlcvBar[],
  ): Promise<void> {
    if (bars.length === 0) return;
    const upper = symbol.trim().toUpperCase();
    const dates = bars.map((b) => b.date);
    const timestamps = bars.map((b) => Math.round(b.timestamp));
    const opens = bars.map((b) => b.open);
    const highs = bars.map((b) => b.high);
    const lows = bars.map((b) => b.low);
    const closes = bars.map((b) => b.close);
    const volumes = bars.map((b) => Math.round(b.volume));

    await this.pool.query(
      `INSERT INTO ohlcv_daily (symbol, date, timestamp, open, high, low, close, volume)
       SELECT $1, d, ts, o, h, l, c, v
       FROM UNNEST(
         $2::date[],
         $3::bigint[],
         $4::double precision[],
         $5::double precision[],
         $6::double precision[],
         $7::double precision[],
         $8::bigint[]
       ) AS u(d, ts, o, h, l, c, v)
       ON CONFLICT (symbol, date) DO UPDATE SET
         timestamp = EXCLUDED.timestamp,
         open = EXCLUDED.open,
         high = EXCLUDED.high,
         low = EXCLUDED.low,
         close = EXCLUDED.close,
         volume = EXCLUDED.volume`,
      [upper, dates, timestamps, opens, highs, lows, closes, volumes],
    );
  }

  async getOhlcvBars(
    symbol: string,
    fromDate?: string,
    toDate?: string,
  ): Promise<OhlcvBar[]> {
    const clauses: string[] = ['symbol = $1'];
    const params: unknown[] = [symbol.trim().toUpperCase()];
    if (fromDate) {
      params.push(fromDate);
      clauses.push(`date >= $${params.length}::date`);
    }
    if (toDate) {
      params.push(toDate);
      clauses.push(`date <= $${params.length}::date`);
    }
    const res = await this.pool.query(
      `SELECT TO_CHAR(date, 'YYYY-MM-DD') AS date, timestamp, open, high, low, close, volume
       FROM ohlcv_daily
       WHERE ${clauses.join(' AND ')}
       ORDER BY date ASC`,
      params,
    );
    return res.rows.map((r) => ({
      date: String(r.date),
      timestamp: Number(r.timestamp),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume),
    }));
  }

  async upsertNewsArticles(articles: readonly NewsArticle[]): Promise<number> {
    if (articles.length === 0) return 0;
    return this.withTransaction(async (client) => {
      let inserted = 0;
      for (const a of articles) {
        const res = await client.query(
          `INSERT INTO news_articles (
            id, title, snippet, url, source, published_at, tickers,
            sentiment, sentiment_score, sentiment_confidence, impact_tag,
            cluster_id, is_investor_news, image_url
          ) VALUES (
            $1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb,
            $8, $9, $10, $11, $12, $13, $14
          )
          ON CONFLICT (id) DO UPDATE SET
            cluster_id = COALESCE(EXCLUDED.cluster_id, news_articles.cluster_id),
            tickers = EXCLUDED.tickers,
            sentiment = EXCLUDED.sentiment,
            sentiment_score = EXCLUDED.sentiment_score,
            sentiment_confidence = EXCLUDED.sentiment_confidence,
            impact_tag = EXCLUDED.impact_tag,
            is_investor_news = EXCLUDED.is_investor_news
          RETURNING (xmax = 0) AS inserted`,
          [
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
            Boolean(a.isInvestorNews),
            a.imageUrl ?? null,
          ],
        );
        if (res.rows[0]?.inserted) {
          inserted += 1;
        }
      }
      return inserted;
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
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters?.symbol) {
      params.push(JSON.stringify([filters.symbol.trim().toUpperCase()]));
      clauses.push(`tickers @> $${params.length}::jsonb`);
    }
    if (filters?.source) {
      params.push(filters.source.trim());
      clauses.push(`LOWER(source) = LOWER($${params.length})`);
    }
    if (filters?.sentiment) {
      params.push(filters.sentiment);
      clauses.push(`sentiment = $${params.length}`);
    }
    if (filters?.impactTag) {
      params.push(filters.impactTag);
      clauses.push(`impact_tag = $${params.length}`);
    }
    if (filters?.isInvestorNews !== undefined) {
      params.push(Boolean(filters.isInvestorNews));
      clauses.push(`is_investor_news = $${params.length}`);
    }
    if (filters?.sinceIso) {
      params.push(filters.sinceIso);
      clauses.push(`published_at > $${params.length}::timestamptz`);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRes = await this.pool.query(
      `SELECT COUNT(*)::int AS cnt FROM news_articles ${where}`,
      params,
    );
    const total = Number(countRes.rows[0]?.cnt ?? 0);

    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 1000));
    const offset = Math.max(0, filters?.offset ?? 0);
    const res = await this.pool.query(
      `SELECT * FROM news_articles ${where}
       ORDER BY published_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    const articles: NewsArticle[] = res.rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      snippet: String(r.snippet),
      url: String(r.url),
      source: String(r.source),
      publishedAt: toIso(r.published_at),
      tickers: parseJsonValue<string[]>(r.tickers, []),
      sentiment: String(r.sentiment) as SentimentLabel,
      sentimentScore: Number(r.sentiment_score),
      sentimentConfidence: Number(r.sentiment_confidence),
      impactTag: String(r.impact_tag) as ImpactTag,
      ...(r.cluster_id ? { clusterId: String(r.cluster_id) } : {}),
      isInvestorNews: Boolean(r.is_investor_news),
      imageUrl: r.image_url ? String(r.image_url) : null,
    }));

    return { articles, total };
  }

  async saveSentimentSnapshot(snapshot: SentimentResponse): Promise<void> {
    await this.pool.query(
      `INSERT INTO sentiment_snapshots (symbol, payload, updated_at)
       VALUES ($1, $2::jsonb, $3::timestamptz)
       ON CONFLICT (symbol) DO UPDATE SET
         payload = EXCLUDED.payload,
         updated_at = EXCLUDED.updated_at`,
      [
        snapshot.symbol.trim().toUpperCase(),
        JSON.stringify(snapshot),
        snapshot.updatedAt,
      ],
    );
  }

  async getSentimentSnapshot(symbol: string): Promise<SentimentResponse | null> {
    const res = await this.pool.query(
      'SELECT payload FROM sentiment_snapshots WHERE symbol = $1',
      [symbol.trim().toUpperCase()],
    );
    if (!res.rows[0]) return null;
    return parseJsonValue<SentimentResponse | null>(res.rows[0].payload, null);
  }

  async upsertFunds(funds: readonly FundProfile[]): Promise<void> {
    if (funds.length === 0) return;
    await this.withTransaction(async (client) => {
      for (const f of funds) {
        await client.query(
          `INSERT INTO funds (id, name, cik, manager, aum_billions, strategy, description)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             cik = EXCLUDED.cik,
             manager = EXCLUDED.manager,
             aum_billions = EXCLUDED.aum_billions,
             strategy = EXCLUDED.strategy,
             description = EXCLUDED.description`,
          [
            f.id,
            f.name,
            f.cik.trim().padStart(10, '0'),
            f.manager,
            f.aumBillions,
            f.strategy,
            f.description,
          ],
        );
      }
    });
  }

  async getFunds(): Promise<FundProfile[]> {
    const res = await this.pool.query(
      'SELECT * FROM funds ORDER BY aum_billions DESC',
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      cik: String(r.cik).trim(),
      manager: String(r.manager),
      aumBillions: Number(r.aum_billions),
      strategy: String(r.strategy),
      description: String(r.description),
    }));
  }

  async upsertInstitutionalHoldings(
    holdings: readonly InstitutionalHolding[],
  ): Promise<void> {
    if (holdings.length === 0) return;
    await this.withTransaction(async (client) => {
      for (const h of holdings) {
        await client.query(
          `INSERT INTO institutional_holdings (
            id, fund_id, fund_name, fund_cik, symbol, company_name, action,
            shares, shares_change, shares_change_pct, value_usd_thousands,
            value_usd, portfolio_pct, report_period, filing_date, filing_type, edgar_url
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
          )
          ON CONFLICT (id) DO UPDATE SET
            action = EXCLUDED.action,
            shares = EXCLUDED.shares,
            shares_change = EXCLUDED.shares_change,
            shares_change_pct = EXCLUDED.shares_change_pct,
            value_usd_thousands = EXCLUDED.value_usd_thousands,
            value_usd = EXCLUDED.value_usd,
            portfolio_pct = EXCLUDED.portfolio_pct,
            report_period = EXCLUDED.report_period,
            filing_date = EXCLUDED.filing_date,
            filing_type = EXCLUDED.filing_type,
            edgar_url = EXCLUDED.edgar_url`,
          [
            h.id,
            h.fundId,
            h.fundName,
            h.fundCik.trim().padStart(10, '0'),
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
          ],
        );
      }
    });
  }

  private mapHoldingRow(r: Record<string, unknown>): InstitutionalHolding {
    return {
      id: String(r.id),
      fundId: String(r.fund_id),
      fundName: String(r.fund_name),
      fundCik: String(r.fund_cik).trim(),
      symbol: String(r.symbol),
      ...(r.company_name ? { companyName: String(r.company_name) } : {}),
      action: String(r.action) as InstitutionalHolding['action'],
      shares: Number(r.shares),
      sharesChange: Number(r.shares_change),
      sharesChangePct: Number(r.shares_change_pct),
      valueUsdThousands: Number(r.value_usd_thousands),
      valueUsd: Number(r.value_usd),
      portfolioPct: Number(r.portfolio_pct),
      reportPeriod: String(r.report_period),
      filingDate: String(r.filing_date),
      filingType: String(r.filing_type) as InstitutionalHolding['filingType'],
      ...(r.edgar_url ? { edgarUrl: String(r.edgar_url) } : {}),
    };
  }

  async getInstitutionalHoldingsBySymbol(
    symbol: string,
  ): Promise<InstitutionalHolding[]> {
    const res = await this.pool.query(
      'SELECT * FROM institutional_holdings WHERE symbol = $1 ORDER BY value_usd DESC',
      [symbol.trim().toUpperCase()],
    );
    return res.rows.map((r) => this.mapHoldingRow(r));
  }

  async getInstitutionalHoldingsByFund(
    fundId: string,
  ): Promise<InstitutionalHolding[]> {
    const res = await this.pool.query(
      'SELECT * FROM institutional_holdings WHERE fund_id = $1 ORDER BY portfolio_pct DESC, value_usd DESC',
      [fundId],
    );
    return res.rows.map((r) => this.mapHoldingRow(r));
  }

  async upsertInsiderTrades(trades: readonly InsiderTrade[]): Promise<void> {
    if (trades.length === 0) return;
    await this.withTransaction(async (client) => {
      for (const t of trades) {
        await client.query(
          `INSERT INTO insider_trades (
            id, symbol, insider_name, role, transaction_type, shares, price_usd,
            total_value_usd, shares_owned_after, transaction_date, filing_date,
            form_type, is_notable, notable_reason, edgar_url
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
          )
          ON CONFLICT (id) DO UPDATE SET
            is_notable = EXCLUDED.is_notable,
            notable_reason = EXCLUDED.notable_reason,
            shares_owned_after = COALESCE(EXCLUDED.shares_owned_after, insider_trades.shares_owned_after)`,
          [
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
            Boolean(t.isNotable),
            t.notableReason ?? null,
            t.edgarUrl ?? null,
          ],
        );
      }
    });
  }

  async getInsiderTrades(filters?: {
    symbol?: string;
    notableOnly?: boolean;
    limit?: number;
  }): Promise<InsiderTrade[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters?.symbol) {
      params.push(filters.symbol.trim().toUpperCase());
      clauses.push(`symbol = $${params.length}`);
    }
    if (filters?.notableOnly) {
      clauses.push('is_notable = TRUE');
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 1000));
    const res = await this.pool.query(
      `SELECT * FROM insider_trades ${where}
       ORDER BY transaction_date DESC, filing_date DESC
       LIMIT $${params.length + 1}`,
      [...params, limit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      symbol: String(r.symbol),
      insiderName: String(r.insider_name),
      role: String(r.role),
      transactionType: String(
        r.transaction_type,
      ) as InsiderTrade['transactionType'],
      shares: Number(r.shares),
      priceUsd: Number(r.price_usd),
      totalValueUsd: Number(r.total_value_usd),
      ...(r.shares_owned_after != null
        ? { sharesOwnedAfter: Number(r.shares_owned_after) }
        : {}),
      transactionDate: String(r.transaction_date),
      filingDate: String(r.filing_date),
      formType: 'Form 4',
      isNotable: Boolean(r.is_notable),
      ...(r.notable_reason ? { notableReason: String(r.notable_reason) } : {}),
      ...(r.edgar_url ? { edgarUrl: String(r.edgar_url) } : {}),
    }));
  }

  async upsertCongressTrades(trades: readonly CongressTrade[]): Promise<void> {
    if (trades.length === 0) return;
    await this.withTransaction(async (client) => {
      for (const c of trades) {
        await client.query(
          `INSERT INTO congress_trades (
            id, politician, chamber, party, state, symbol, asset_description,
            transaction_type, amount_range, amount_min_usd, amount_max_usd,
            trade_date, disclosure_date, is_notable, source_url
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
          )
          ON CONFLICT (id) DO UPDATE SET
            is_notable = EXCLUDED.is_notable,
            source_url = COALESCE(EXCLUDED.source_url, congress_trades.source_url)`,
          [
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
            Boolean(c.isNotable),
            c.sourceUrl ?? null,
          ],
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
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters?.symbol) {
      params.push(filters.symbol.trim().toUpperCase());
      clauses.push(`symbol = $${params.length}`);
    }
    if (filters?.chamber) {
      params.push(filters.chamber);
      clauses.push(`chamber = $${params.length}`);
    }
    if (filters?.politician) {
      params.push(`%${filters.politician.trim()}%`);
      clauses.push(`politician ILIKE $${params.length}`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 100, 1000));
    const res = await this.pool.query(
      `SELECT * FROM congress_trades ${where}
       ORDER BY disclosure_date DESC, trade_date DESC
       LIMIT $${params.length + 1}`,
      [...params, limit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      politician: String(r.politician),
      chamber: String(r.chamber) as CongressTrade['chamber'],
      party: String(r.party) as CongressTrade['party'],
      ...(r.state ? { state: String(r.state) } : {}),
      symbol: String(r.symbol),
      ...(r.asset_description
        ? { assetDescription: String(r.asset_description) }
        : {}),
      transactionType: String(
        r.transaction_type,
      ) as CongressTrade['transactionType'],
      amountRange: String(r.amount_range),
      amountMinUsd: Number(r.amount_min_usd),
      amountMaxUsd: Number(r.amount_max_usd),
      tradeDate: String(r.trade_date),
      disclosureDate: String(r.disclosure_date),
      isNotable: Boolean(r.is_notable),
      ...(r.source_url ? { sourceUrl: String(r.source_url) } : {}),
    }));
  }

  async upsertAnalystConsensus(consensus: AnalystConsensus): Promise<void> {
    await this.pool.query(
      `INSERT INTO analyst_consensus (symbol, payload, updated_at)
       VALUES ($1, $2::jsonb, $3::timestamptz)
       ON CONFLICT (symbol) DO UPDATE SET
         payload = EXCLUDED.payload,
         updated_at = EXCLUDED.updated_at`,
      [
        consensus.symbol.trim().toUpperCase(),
        JSON.stringify(consensus),
        consensus.updatedAt,
      ],
    );
  }

  async getAnalystConsensus(symbol: string): Promise<AnalystConsensus | null> {
    const res = await this.pool.query(
      'SELECT payload FROM analyst_consensus WHERE symbol = $1',
      [symbol.trim().toUpperCase()],
    );
    if (!res.rows[0]) return null;
    return parseJsonValue<AnalystConsensus | null>(res.rows[0].payload, null);
  }

  private mapUserRow(r: Record<string, unknown>): StoredUserRecord {
    return {
      id: String(r.id),
      email: r.email ? String(r.email) : null,
      displayName: String(r.display_name),
      isGuest: Boolean(r.is_guest),
      createdAt: toIso(r.created_at),
      passwordHash: r.password_hash ? String(r.password_hash) : null,
    };
  }

  async getOrCreateGuestUser(guestId: string): Promise<AuthUser> {
    const existing = await this.getUserById(guestId);
    if (existing) {
      const { passwordHash: _omit, ...authUser } = existing;
      return authUser;
    }
    await this.pool.query(
      `INSERT INTO users (id, email, display_name, password_hash, is_guest)
       VALUES ($1, NULL, 'Guest', NULL, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [guestId],
    );
    const created = await this.getUserById(guestId);
    if (!created) {
      return {
        id: guestId,
        email: null,
        displayName: 'Guest',
        isGuest: true,
        createdAt: new Date().toISOString(),
      };
    }
    const { passwordHash: _omit, ...authUser } = created;
    return authUser;
  }

  async getUserById(userId: string): Promise<StoredUserRecord | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE id = $1', [
      userId,
    ]);
    return res.rows[0] ? this.mapUserRow(res.rows[0]) : null;
  }

  async getUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM users WHERE LOWER(email) = LOWER($1)',
      [email.trim().toLowerCase()],
    );
    return res.rows[0] ? this.mapUserRow(res.rows[0]) : null;
  }

  async createUser(input: {
    id: string;
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<AuthUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const res = await this.pool.query(
      `INSERT INTO users (id, email, display_name, password_hash, is_guest)
       VALUES ($1, $2, $3, $4, FALSE)
       RETURNING *`,
      [input.id, normalizedEmail, input.displayName, input.passwordHash],
    );
    const { passwordHash: _omit, ...authUser } = this.mapUserRow(res.rows[0]);
    return authUser;
  }

  async getUserSettings(userId: string): Promise<UserSettings | null> {
    const res = await this.pool.query(
      'SELECT settings FROM user_settings WHERE user_id = $1',
      [userId],
    );
    if (!res.rows[0]) return null;
    return parseJsonValue<UserSettings | null>(res.rows[0].settings, null);
  }

  async upsertUserSettings(
    userId: string,
    settings: UserSettings,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO user_settings (user_id, settings, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         settings = EXCLUDED.settings,
         updated_at = NOW()`,
      [userId, JSON.stringify(settings)],
    );
  }

  async getWatchlist(userId: string): Promise<WatchlistItem[]> {
    const res = await this.pool.query(
      'SELECT * FROM watchlist_items WHERE user_id = $1 ORDER BY sort_order ASC, added_at ASC',
      [userId],
    );
    return res.rows.map((r) => ({
      symbol: String(r.symbol),
      sortOrder: Number(r.sort_order),
      addedAt: toIso(r.added_at),
      ...(r.notes ? { notes: String(r.notes) } : {}),
    }));
  }

  async replaceWatchlist(
    userId: string,
    items: readonly WatchlistItem[],
  ): Promise<void> {
    await this.withTransaction(async (client) => {
      await client.query('DELETE FROM watchlist_items WHERE user_id = $1', [
        userId,
      ]);
      for (const item of items) {
        await client.query(
          `INSERT INTO watchlist_items (user_id, symbol, sort_order, added_at, notes)
           VALUES ($1, $2, $3, $4::timestamptz, $5)`,
          [
            userId,
            item.symbol.trim().toUpperCase(),
            item.sortOrder,
            item.addedAt,
            item.notes ?? null,
          ],
        );
      }
    });
  }

  async getAlertRules(userId?: string): Promise<AlertRule[]> {
    const res = userId
      ? await this.pool.query(
          'SELECT * FROM alert_rules WHERE user_id = $1 ORDER BY created_at DESC',
          [userId],
        )
      : await this.pool.query(
          'SELECT * FROM alert_rules ORDER BY created_at DESC',
        );
    return res.rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      symbol: String(r.symbol),
      type: String(r.type) as AlertRuleType,
      threshold: r.threshold != null ? Number(r.threshold) : null,
      enabled: Boolean(r.enabled),
      channels: parseJsonValue<AlertChannel[]>(r.channels, ['in_app']),
      createdAt: toIso(r.created_at),
      lastTriggeredAt: r.last_triggered_at
        ? toIso(r.last_triggered_at)
        : null,
    }));
  }

  async upsertAlertRule(rule: AlertRule): Promise<void> {
    await this.pool.query(
      `INSERT INTO alert_rules (
        id, user_id, symbol, type, threshold, enabled, channels, created_at, last_triggered_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::timestamptz, $9::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        symbol = EXCLUDED.symbol,
        type = EXCLUDED.type,
        threshold = EXCLUDED.threshold,
        enabled = EXCLUDED.enabled,
        channels = EXCLUDED.channels,
        last_triggered_at = EXCLUDED.last_triggered_at`,
      [
        rule.id,
        rule.userId,
        rule.symbol.trim().toUpperCase(),
        rule.type,
        rule.threshold ?? null,
        Boolean(rule.enabled),
        JSON.stringify(rule.channels),
        rule.createdAt,
        rule.lastTriggeredAt ?? null,
      ],
    );
  }

  async deleteAlertRule(userId: string, ruleId: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM alert_rules WHERE id = $1 AND user_id = $2',
      [ruleId, userId],
    );
  }

  async saveAlertEvent(event: AlertEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO alert_events (
        id, rule_id, user_id, symbol, type, title, message, triggered_at, read, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9, $10::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        read = EXCLUDED.read,
        metadata = EXCLUDED.metadata`,
      [
        event.id,
        event.ruleId,
        event.userId,
        event.symbol.trim().toUpperCase(),
        event.type,
        event.title,
        event.message,
        event.triggeredAt,
        Boolean(event.read),
        event.metadata ? JSON.stringify(event.metadata) : null,
      ],
    );
  }

  async getAlertEvents(userId: string, limit = 100): Promise<AlertEvent[]> {
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const res = await this.pool.query(
      'SELECT * FROM alert_events WHERE user_id = $1 ORDER BY triggered_at DESC LIMIT $2',
      [userId, safeLimit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      ruleId: String(r.rule_id),
      userId: String(r.user_id),
      symbol: String(r.symbol),
      type: String(r.type) as AlertRuleType,
      title: String(r.title),
      message: String(r.message),
      triggeredAt: toIso(r.triggered_at),
      read: Boolean(r.read),
      ...(r.metadata
        ? { metadata: parseJsonValue<Record<string, unknown>>(r.metadata, {}) }
        : {}),
    }));
  }

  async markAlertRead(userId: string, eventId: string): Promise<void> {
    await this.pool.query(
      'UPDATE alert_events SET read = TRUE WHERE id = $1 AND user_id = $2',
      [eventId, userId],
    );
  }

  async savePushSubscription(record: PushSubscriptionRecord): Promise<void> {
    await this.withTransaction(async (client) => {
      await client.query(
        'DELETE FROM push_subscriptions WHERE user_id = $1 AND kind = $2 AND endpoint_or_token = $3',
        [record.userId, record.kind, record.endpointOrToken],
      );
      await client.query(
        `INSERT INTO push_subscriptions (
          id, user_id, kind, endpoint_or_token, payload_json, created_at
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)`,
        [
          record.id,
          record.userId,
          record.kind,
          record.endpointOrToken,
          record.payloadJson,
          record.createdAt,
        ],
      );
    });
  }

  async getPushSubscriptions(
    userId: string,
  ): Promise<PushSubscriptionRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC',
      [userId],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      kind: String(r.kind) as PushSubscriptionRecord['kind'],
      endpointOrToken: String(r.endpoint_or_token),
      payloadJson:
        typeof r.payload_json === 'string'
          ? r.payload_json
          : JSON.stringify(r.payload_json),
      createdAt: toIso(r.created_at),
    }));
  }
}
