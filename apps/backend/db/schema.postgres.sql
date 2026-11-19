-- =============================================================================
-- Meridian — PostgreSQL + TimescaleDB Production Schema
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS timescaledb;

-- Config-driven Top 100 equities + ^GSPC benchmark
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

-- Historical daily OHLCV time-series (TimescaleDB hypertable)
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

SELECT create_hypertable('ohlcv_daily', 'date', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS idx_ohlcv_daily_symbol_date_desc ON ohlcv_daily (symbol, date DESC);

-- Live quote snapshots time-series (TimescaleDB hypertable)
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

SELECT create_hypertable('quotes', 'updated_at', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS idx_quotes_symbol_updated_desc ON quotes (symbol, updated_at DESC);

-- Live USD/CAD FX rate history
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
CREATE INDEX IF NOT EXISTS idx_fx_rates_updated_desc ON fx_rates (updated_at DESC);

-- Multi-source financial news & deduplication clusters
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
CREATE INDEX IF NOT EXISTS idx_news_published_desc ON news_articles (published_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_cluster_id ON news_articles (cluster_id);
CREATE INDEX IF NOT EXISTS idx_news_tickers_gin ON news_articles USING GIN (tickers);

-- Aggregated per-ticker sentiment snapshots
CREATE TABLE IF NOT EXISTS sentiment_snapshots (
  symbol TEXT PRIMARY KEY REFERENCES tickers(symbol) ON DELETE CASCADE,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Marquee institutional 13F funds
CREATE TABLE IF NOT EXISTS funds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cik CHAR(10) NOT NULL,
  manager TEXT NOT NULL,
  aum_billions DOUBLE PRECISION NOT NULL,
  strategy TEXT NOT NULL,
  description TEXT NOT NULL
);

-- SEC 13F-HR / 13D / 13G institutional holdings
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

-- SEC Form 4 insider transactions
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
CREATE INDEX IF NOT EXISTS idx_insider_symbol_date ON insider_trades (symbol, transaction_date DESC);

-- U.S. House & Senate STOCK Act disclosures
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
CREATE INDEX IF NOT EXISTS idx_congress_symbol_date ON congress_trades (symbol, disclosure_date DESC);

-- Wall Street analyst consensus & recent rating changes
CREATE TABLE IF NOT EXISTS analyst_consensus (
  symbol TEXT PRIMARY KEY REFERENCES tickers(symbol) ON DELETE CASCADE,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Optional user accounts (guest sessions also supported)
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
CREATE INDEX IF NOT EXISTS idx_alert_events_user_time ON alert_events (user_id, triggered_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('web_push', 'fcm')),
  endpoint_or_token TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions (user_id);
