import type { SQLInputValue } from 'node:sqlite';
import {
  TOP_12_BELLWETHERS,
  normalizeTickerSymbol,
  type CalendarEvent,
  type CalendarEventKind,
  type CalendarImportance,
  type CalendarSource,
  type CompanyProfile,
  type CurrencyCode,
  type DataProvenance,
  type FxRate,
  type MacroCategory,
  type MacroQuote,
  type MacroUnit,
  type OhlcvBar,
  type Quote,
} from '@meridian/shared';
import {
  asBool,
  asNullableNumber,
  asNullableString,
  asNumber,
  asString,
  parseJson,
  type SqliteDbContext,
} from '../db.js';

export class MarketRepo {
  constructor(private readonly ctx: SqliteDbContext) {}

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
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
    const canonical = normalizeTickerSymbol(symbol);
    const row = db
      .prepare('SELECT * FROM companies WHERE symbol = ?')
      .get(canonical);
    return row ? this.mapCompanyRow(row) : null;
  }

  async getTickers(): Promise<CompanyProfile[]> {
    const db = this.ctx.getDb();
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
    return this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
    const canonical = normalizeTickerSymbol(symbol);
    const row = db
      .prepare('SELECT * FROM quotes WHERE symbol = ?')
      .get(canonical);
    return row ? this.mapQuoteRow(row) : null;
  }

  async getAllQuotes(): Promise<Quote[]> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
    const res = db
      .prepare(
        "DELETE FROM ohlcv_daily WHERE data_source NOT IN ('yahoo', 'finnhub')",
      )
      .run();
    return Number(res.changes ?? 0);
  }

  async upsertMacroQuotes(quotes: readonly MacroQuote[]): Promise<void> {
    if (quotes.length === 0) return;
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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


  async upsertCalendarEvents(events: readonly CalendarEvent[]): Promise<void> {
    if (events.length === 0) return;
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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

}
