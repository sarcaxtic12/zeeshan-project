import type { SQLInputValue } from 'node:sqlite';
import {
  normalizeTickerSymbol,
  type DataProvenance,
  type FundProfile,
  type InsiderTrade,
  type InstitutionalHolding,
  type Sec8kFilingEvent,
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

export class FilingsRepo {
  constructor(private readonly ctx: SqliteDbContext) {}

  async upsertFunds(funds: readonly FundProfile[]): Promise<void> {
    if (funds.length === 0) return;
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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
    return this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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

}
