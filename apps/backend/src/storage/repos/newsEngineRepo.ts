import type { SQLInputValue } from 'node:sqlite';
import {
  normalizeTickerSymbol,
  type AnalysisStatus,
  type CatalystType,
  type CriticalSeverity,
  type DataProvenance,
  type GeminiQuotaBucket,
  type ImpactDirection,
  type ImpactTag,
  type NewsArticle,
  type NewsTriageRecord,
  type SentimentLabel,
  type SentimentResponse,
  type SurpriseFactor,
  type TimeHorizon,
  type TriagePriceContext,
  type TriageUserFeedback,
} from '@meridian/shared';
import type {
  AlertCooldownRecord,
  FeedEtagRecord,
  GeminiQuotaUsageRecord,
} from '../../types/container.js';
import {
  asBool,
  asNullableString,
  asNumber,
  asString,
  parseJson,
  type SqliteDbContext,
} from '../db.js';

export class NewsEngineRepo {
  constructor(private readonly ctx: SqliteDbContext) {}

  async upsertNewsArticles(articles: readonly NewsArticle[]): Promise<number> {
    if (articles.length === 0) return 0;
    return this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
    const row = db
      .prepare('SELECT * FROM news_articles WHERE id = ?')
      .get(id);
    return row ? this.mapNewsArticleRow(row) : null;
  }

  async getNewsArticlesByClusterId(clusterId: string): Promise<NewsArticle[]> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
      userFeedback,
      createdAt: asString(r.created_at),
    };
  }

  async upsertTriageRecord(record: NewsTriageRecord): Promise<void> {
    const db = this.ctx.getDb();
    db.prepare(`
      INSERT INTO news_triage_log (
        id, cluster_key, article_id, headline, source, url,
        analysis_status, stage_reached, local_score, severity,
        relevancy_score, surprise_factor, time_horizon, source_count,
        catalyst_type, impact_direction, confidence, affected_tickers,
        matched_entities, why_it_matters, price_context_json, model_used,
        user_feedback, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      record.userFeedback ?? null,
      record.createdAt,
    );
  }

  async getTriageRecordById(id: string): Promise<NewsTriageRecord | null> {
    const db = this.ctx.getDb();
    const row = db
      .prepare('SELECT * FROM news_triage_log WHERE id = ?')
      .get(id);
    return row ? this.mapTriageRow(row) : null;
  }

  async reconcileStalePendingTriageRows(): Promise<number> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
    db.prepare(
      'UPDATE news_triage_log SET user_feedback = ? WHERE id = ?',
    ).run(feedback, id);
    return this.getTriageRecordById(id);
  }

  async getAlertCooldown(
    clusterKey: string,
  ): Promise<AlertCooldownRecord | null> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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


  async recordGeminiQuotaUsage(
    entry: Omit<GeminiQuotaUsageRecord, 'id'>,
  ): Promise<void> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
    const row = db
      .prepare(
        "SELECT COALESCE(SUM(requests), 0) AS total FROM gemini_quota_usage WHERE created_at >= ? AND bucket IN ('triage', 'anomaly_search')",
      )
      .get(sinceIsoUtc);
    return asNumber(row?.total, 0);
  }
}
