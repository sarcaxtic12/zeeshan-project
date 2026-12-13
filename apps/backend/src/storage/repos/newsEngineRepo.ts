import type { SQLInputValue } from 'node:sqlite';
import {
  normalizeTickerSymbol,
  type AnalysisStatus,
  type CatalystType,
  type CriticalSeverity,
  type DataProvenance,
  type ExtractionStatus,
  type FeedCircuitState,
  type FeedCircuitStatus,
  type GeminiQuotaBucket,
  type ImpactDirection,
  type ImpactTag,
  type MarketSessionState,
  type NewsArticle,
  type NewsTriageRecord,
  type SentimentLabel,
  type SentimentResponse,
  type SourceTier,
  type SurpriseFactor,
  type TimeHorizon,
  type TimingState,
  type TriagePriceContext,
  type TriageUserFeedback,
  type VerificationAuditJson,
  type VerificationTier,
} from '@meridian/shared';
import type {
  AlertCooldownRecord,
  FeedEtagRecord,
  GeminiQuotaUsageRecord,
} from '../../types/container.js';
import {
  asBool,
  asNullableNumber,
  asNullableString,
  asNumber,
  asString,
  parseJson,
  type SqliteDbContext,
} from '../db.js';

export interface FeedSourceRow {
  id: string;
  name: string;
  url: string;
  tier: SourceTier;
  domain: string;
  pollIntervalSec: number;
  etag: string | null;
  lastModified: string | null;
  lastPolledAt: number | null;
  lastSuccessAt: number | null;
  circuitState: FeedCircuitState;
  consecutiveFailures: number;
  circuitOpenUntil: number | null;
  enabled: boolean;
}

export interface RobotsCacheRow {
  origin: string;
  robotsTxt: string;
  crawlDelayMs: number;
  fetchedAt: number;
  expiresAt: number;
}

export interface EngineArticleFlags {
  anonSourcesOnly?: boolean;
  promoOrLawfirmWire?: boolean;
  officialDenial?: boolean;
}

export interface EngineArticleRow {
  id: string;
  canonicalUrl: string;
  rawUrl: string;
  domain: string;
  sourceId: string | null;
  sourceName: string;
  sourceTier: SourceTier;
  extractionStatus: ExtractionStatus;
  title: string;
  normalizedTitle: string;
  wireOriginTag: string | null;
  excerpt: string;
  verbatimPassage: string | null;
  contentSha256: string | null;
  wordCount: number;
  minhashSig: Uint8Array | null;
  embedding: Uint8Array | null;
  outboundLinks: string[];
  flags: EngineArticleFlags;
  entities: string[];
  tickers: string[];
  clusterId: string | null;
  collapsedIntoArticleId: string | null;
  publishedAt: number;
  ingestedAt: number;
}

export interface EventClusterRow {
  id: string;
  partitionKey: string | null;
  canonicalTitle: string;
  firstSeenAt: number;
  lastSeenAt: number;
  wireAnchorAt: number | null;
  anchorEmbedding: Uint8Array | null;
  verificationScore: number;
  verificationTier: VerificationTier;
  verificationAudit: VerificationAuditJson;
  paywallLimited: boolean;
  synthesisJson: string | null;
  synthesisModel: string | null;
  synthesisGeneratedAt: number | null;
  articleCount: number;
  independentSourceCount: number;
  updatedAt: number;
}

export interface ProvenanceEdgeRow {
  clusterId: string;
  fromArticleId: string;
  toArticleId: string | null;
  toDomain: string | null;
  edgeType:
    | 'HYPERLINK_CITE'
    | 'LEXICAL_ATTRIBUTION'
    | 'WIRE_SYNDICATION'
    | 'SOCIAL_ECHO';
  createdAt: number;
}

export interface MacroFactorRow {
  id: string;
  label: string;
  description: string;
  embedding: Uint8Array | null;
  updatedAt: number;
}

export interface TickerProfileRow {
  symbol: string;
  name: string;
  exchange: string;
  currency: 'USD' | 'CAD';
  assetType: 'EQUITY' | 'ETF' | 'INDEX';
  sector: string | null;
  cik: string | null;
  isFxHedged: boolean;
  usWeight: number;
  caWeight: number;
  intlWeight: number;
  emWeight: number;
  updatedAt: number;
}

export interface ExposureEdgeRow {
  sourceKey: string;
  targetSymbol: string;
  edgeKind: 'FACTOR_DIRECT' | 'SUPPLY_CHAIN' | 'ETF_LOOKTHROUGH' | 'FX_UNHEDGED';
  weight: number;
  direction: 'POSITIVE' | 'NEGATIVE' | 'MIXED';
  rationale: string;
}

export interface ClusterMarketImpactRow {
  clusterId: string;
  symbol: string;
  hopCount: 0 | 1 | 2;
  exposureScore: number;
  exposurePath: string[];
  marketSession: MarketSessionState;
  timingState: TimingState;
  quotePrice: number | null;
  quoteCurrency: 'USD' | 'CAD' | null;
  deltaSinceWirePct: number | null;
  intradayZScore: number | null;
  relativeVolume: number | null;
  quoteLagSec: number | null;
  quoteDelayWarning: boolean;
  peadWatch: boolean;
  evaluatedAt: number;
}

export interface ActiveHaltRow {
  symbol: string;
  exchange: string;
  reasonCode: string;
  haltedAt: number;
  resumedAt: number | null;
  sourceUrl: string;
  updatedAt: number;
}

function asNullableBytes(val: unknown): Uint8Array | null {
  if (val instanceof Uint8Array) {
    return val;
  }
  if (ArrayBuffer.isView(val)) {
    return new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
  }
  return null;
}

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

  // ---------------------------------------------------------------------------
  // Phase 2 Verification & Market-Impact Engine Tables (Migration v4)
  // ---------------------------------------------------------------------------

  upsertFeedSource(source: FeedSourceRow): void {
    const db = this.ctx.getDb();
    db.prepare(`
      INSERT INTO feed_sources (
        id, name, url, tier, domain, poll_interval_sec, etag, last_modified,
        last_polled_at, last_success_at, circuit_state, consecutive_failures,
        circuit_open_until, enabled
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        url = excluded.url,
        tier = excluded.tier,
        domain = excluded.domain,
        poll_interval_sec = excluded.poll_interval_sec,
        etag = COALESCE(excluded.etag, feed_sources.etag),
        last_modified = COALESCE(excluded.last_modified, feed_sources.last_modified),
        enabled = excluded.enabled
    `).run(
      source.id,
      source.name,
      source.url,
      source.tier,
      source.domain,
      source.pollIntervalSec,
      source.etag,
      source.lastModified,
      source.lastPolledAt,
      source.lastSuccessAt,
      source.circuitState,
      source.consecutiveFailures,
      source.circuitOpenUntil,
      source.enabled ? 1 : 0,
    );
  }

  listFeedSources(enabledOnly = false): FeedSourceRow[] {
    const db = this.ctx.getDb();
    const rows = db
      .prepare(
        enabledOnly
          ? 'SELECT * FROM feed_sources WHERE enabled = 1 ORDER BY id ASC'
          : 'SELECT * FROM feed_sources ORDER BY id ASC',
      )
      .all();
    return rows.map((r) => ({
      id: asString(r.id),
      name: asString(r.name),
      url: asString(r.url),
      tier: asString(r.tier, 'SECONDARY_TRADE') as SourceTier,
      domain: asString(r.domain),
      pollIntervalSec: asNumber(r.poll_interval_sec, 120),
      etag: asNullableString(r.etag),
      lastModified: asNullableString(r.last_modified),
      lastPolledAt: asNullableNumber(r.last_polled_at),
      lastSuccessAt: asNullableNumber(r.last_success_at),
      circuitState: asString(r.circuit_state, 'CLOSED') as FeedCircuitState,
      consecutiveFailures: asNumber(r.consecutive_failures, 0),
      circuitOpenUntil: asNullableNumber(r.circuit_open_until),
      enabled: asBool(r.enabled),
    }));
  }

  updateFeedCircuitState(input: {
    id: string;
    circuitState: FeedCircuitState;
    consecutiveFailures: number;
    circuitOpenUntil: number | null;
    lastPolledAt: number;
    lastSuccessAt?: number | null;
    etag?: string | null;
    lastModified?: string | null;
  }): void {
    const db = this.ctx.getDb();
    db.prepare(`
      UPDATE feed_sources SET
        circuit_state = ?,
        consecutive_failures = ?,
        circuit_open_until = ?,
        last_polled_at = ?,
        last_success_at = COALESCE(?, last_success_at),
        etag = COALESCE(?, etag),
        last_modified = COALESCE(?, last_modified)
      WHERE id = ?
    `).run(
      input.circuitState,
      Math.max(0, Math.round(input.consecutiveFailures)),
      input.circuitOpenUntil,
      input.lastPolledAt,
      input.lastSuccessAt ?? null,
      input.etag ?? null,
      input.lastModified ?? null,
      input.id,
    );
  }

  getFeedCircuits(): FeedCircuitStatus[] {
    return this.listFeedSources(false).map((s) => ({
      id: s.id,
      name: s.name,
      domain: s.domain,
      tier: s.tier,
      circuitState: s.circuitState,
      consecutiveFailures: s.consecutiveFailures,
      circuitOpenUntil: s.circuitOpenUntil
        ? new Date(s.circuitOpenUntil).toISOString()
        : null,
      lastSuccessAt: s.lastSuccessAt
        ? new Date(s.lastSuccessAt).toISOString()
        : null,
      lastErrorAt:
        s.consecutiveFailures > 0 && s.lastPolledAt
          ? new Date(s.lastPolledAt).toISOString()
          : null,
      lastErrorMessage:
        s.id === 'gdelt-doc' && s.circuitState === 'OPEN'
          ? 'GDELT DOC 2.0 circuit open; batch fallback active'
          : null,
    }));
  }

  getRobotsCache(origin: string): RobotsCacheRow | null {
    const db = this.ctx.getDb();
    const row = db
      .prepare('SELECT * FROM robots_cache WHERE origin = ?')
      .get(origin);
    if (!row) return null;
    return {
      origin: asString(row.origin),
      robotsTxt: asString(row.robots_txt),
      crawlDelayMs: asNumber(row.crawl_delay_ms, 2000),
      fetchedAt: asNumber(row.fetched_at, 0),
      expiresAt: asNumber(row.expires_at, 0),
    };
  }

  upsertRobotsCache(row: RobotsCacheRow): void {
    const db = this.ctx.getDb();
    db.prepare(`
      INSERT INTO robots_cache (origin, robots_txt, crawl_delay_ms, fetched_at, expires_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(origin) DO UPDATE SET
        robots_txt = excluded.robots_txt,
        crawl_delay_ms = excluded.crawl_delay_ms,
        fetched_at = excluded.fetched_at,
        expires_at = excluded.expires_at
    `).run(
      row.origin,
      row.robotsTxt,
      Math.max(2000, Math.round(row.crawlDelayMs)),
      row.fetchedAt,
      row.expiresAt,
    );
  }

  private mapEngineArticleRow(r: Record<string, unknown>): EngineArticleRow {
    return {
      id: asString(r.id),
      canonicalUrl: asString(r.canonical_url),
      rawUrl: asString(r.raw_url),
      domain: asString(r.domain),
      sourceId: asNullableString(r.source_id),
      sourceName: asString(r.source_name),
      sourceTier: asString(r.source_tier, 'SECONDARY_TRADE') as SourceTier,
      extractionStatus: asString(r.extraction_status, 'RSS_ONLY') as ExtractionStatus,
      title: asString(r.title),
      normalizedTitle: asString(r.normalized_title),
      wireOriginTag: asNullableString(r.wire_origin_tag),
      excerpt: asString(r.excerpt),
      verbatimPassage: asNullableString(r.verbatim_passage),
      contentSha256: asNullableString(r.content_sha256),
      wordCount: asNumber(r.word_count, 0),
      minhashSig: asNullableBytes(r.minhash_sig),
      embedding: asNullableBytes(r.embedding),
      outboundLinks: parseJson<string[]>(r.outbound_links_json, []),
      flags: parseJson<EngineArticleFlags>(r.flags_json, {}),
      entities: parseJson<string[]>(r.entities_json, []),
      tickers: parseJson<string[]>(r.tickers_json, []),
      clusterId: asNullableString(r.cluster_id),
      collapsedIntoArticleId: asNullableString(r.collapsed_into_article_id),
      publishedAt: asNumber(r.published_at, 0),
      ingestedAt: asNumber(r.ingested_at, 0),
    };
  }

  upsertEngineArticle(article: EngineArticleRow): void {
    const db = this.ctx.getDb();
    db.prepare(`
      INSERT INTO articles (
        id, canonical_url, raw_url, domain, source_id, source_name, source_tier,
        extraction_status, title, normalized_title, wire_origin_tag, excerpt,
        verbatim_passage, content_sha256, word_count, minhash_sig, embedding,
        outbound_links_json, flags_json, entities_json, tickers_json,
        cluster_id, collapsed_into_article_id, published_at, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(canonical_url) DO UPDATE SET
        extraction_status = excluded.extraction_status,
        title = excluded.title,
        normalized_title = excluded.normalized_title,
        wire_origin_tag = COALESCE(excluded.wire_origin_tag, articles.wire_origin_tag),
        excerpt = excluded.excerpt,
        verbatim_passage = COALESCE(excluded.verbatim_passage, articles.verbatim_passage),
        content_sha256 = COALESCE(excluded.content_sha256, articles.content_sha256),
        word_count = MAX(excluded.word_count, articles.word_count),
        minhash_sig = COALESCE(excluded.minhash_sig, articles.minhash_sig),
        embedding = COALESCE(excluded.embedding, articles.embedding),
        outbound_links_json = excluded.outbound_links_json,
        flags_json = excluded.flags_json,
        entities_json = excluded.entities_json,
        tickers_json = excluded.tickers_json,
        cluster_id = COALESCE(excluded.cluster_id, articles.cluster_id),
        collapsed_into_article_id = COALESCE(excluded.collapsed_into_article_id, articles.collapsed_into_article_id)
    `).run(
      article.id,
      article.canonicalUrl,
      article.rawUrl,
      article.domain,
      article.sourceId,
      article.sourceName,
      article.sourceTier,
      article.extractionStatus,
      article.title,
      article.normalizedTitle,
      article.wireOriginTag,
      article.excerpt,
      article.verbatimPassage,
      article.contentSha256,
      article.wordCount,
      article.minhashSig,
      article.embedding,
      JSON.stringify(article.outboundLinks),
      JSON.stringify(article.flags),
      JSON.stringify(article.entities),
      JSON.stringify(article.tickers.map((t) => normalizeTickerSymbol(t))),
      article.clusterId,
      article.collapsedIntoArticleId,
      article.publishedAt,
      article.ingestedAt,
    );
  }

  getEngineArticleByUrl(canonicalUrl: string): EngineArticleRow | null {
    const db = this.ctx.getDb();
    const row = db
      .prepare('SELECT * FROM articles WHERE canonical_url = ?')
      .get(canonicalUrl);
    return row ? this.mapEngineArticleRow(row) : null;
  }

  findArticleBySha256(contentSha256: string): EngineArticleRow | null {
    const db = this.ctx.getDb();
    const row = db
      .prepare('SELECT * FROM articles WHERE content_sha256 = ? ORDER BY published_at ASC LIMIT 1')
      .get(contentSha256);
    return row ? this.mapEngineArticleRow(row) : null;
  }

  getEngineArticlesByCluster(clusterId: string): EngineArticleRow[] {
    const db = this.ctx.getDb();
    const rows = db
      .prepare('SELECT * FROM articles WHERE cluster_id = ? ORDER BY published_at ASC')
      .all(clusterId);
    return rows.map((r) => this.mapEngineArticleRow(r));
  }

  listRecentEngineArticles(sinceMs: number, limit = 500): EngineArticleRow[] {
    const db = this.ctx.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM articles WHERE ingested_at >= ? ORDER BY ingested_at DESC LIMIT ?',
      )
      .all(sinceMs, Math.max(1, Math.min(limit, 2000)));
    return rows.map((r) => this.mapEngineArticleRow(r));
  }

  private mapEventClusterRow(r: Record<string, unknown>): EventClusterRow {
    const fallbackAudit: VerificationAuditJson = {
      rawScore: 1,
      finalScore: 1,
      roundedScore: 1,
      tier: 'unverified_disputed',
      basePoints: 1.0,
      regulatoryPoints: 0,
      wirePoints: 0,
      independentEditorialPoints: 0,
      secondaryPoints: 0,
      penalties: { circularLoop: 0, anonymousOnly: 0, promoOrLawfirmWire: 0 },
      appliedCaps: [],
      paywallLimited: false,
      independentCount: 0,
      syndicationCollapsedCount: 0,
      contributions: [],
    };
    return {
      id: asString(r.id),
      partitionKey: asNullableString(r.partition_key),
      canonicalTitle: asString(r.canonical_title),
      firstSeenAt: asNumber(r.first_seen_at, 0),
      lastSeenAt: asNumber(r.last_seen_at, 0),
      wireAnchorAt: asNullableNumber(r.wire_anchor_at),
      anchorEmbedding: asNullableBytes(r.anchor_embedding),
      verificationScore: asNumber(r.verification_score, 1),
      verificationTier: asString(
        r.verification_tier,
        'unverified_disputed',
      ) as VerificationTier,
      verificationAudit: parseJson<VerificationAuditJson>(
        r.verification_audit_json,
        fallbackAudit,
      ),
      paywallLimited: asBool(r.paywall_limited),
      synthesisJson: asNullableString(r.synthesis_json),
      synthesisModel: asNullableString(r.synthesis_model),
      synthesisGeneratedAt: asNullableNumber(r.synthesis_generated_at),
      articleCount: asNumber(r.article_count, 1),
      independentSourceCount: asNumber(r.independent_source_count, 1),
      updatedAt: asNumber(r.updated_at, 0),
    };
  }

  upsertEventCluster(cluster: EventClusterRow): void {
    const db = this.ctx.getDb();
    db.prepare(`
      INSERT INTO event_clusters (
        id, partition_key, canonical_title, first_seen_at, last_seen_at,
        wire_anchor_at, anchor_embedding, verification_score, verification_tier,
        verification_audit_json, paywall_limited, synthesis_json, synthesis_model,
        synthesis_generated_at, article_count, independent_source_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        partition_key = COALESCE(excluded.partition_key, event_clusters.partition_key),
        canonical_title = excluded.canonical_title,
        first_seen_at = MIN(event_clusters.first_seen_at, excluded.first_seen_at),
        last_seen_at = MAX(event_clusters.last_seen_at, excluded.last_seen_at),
        wire_anchor_at = COALESCE(excluded.wire_anchor_at, event_clusters.wire_anchor_at),
        anchor_embedding = COALESCE(excluded.anchor_embedding, event_clusters.anchor_embedding),
        verification_score = excluded.verification_score,
        verification_tier = excluded.verification_tier,
        verification_audit_json = excluded.verification_audit_json,
        paywall_limited = excluded.paywall_limited,
        synthesis_json = COALESCE(excluded.synthesis_json, event_clusters.synthesis_json),
        synthesis_model = COALESCE(excluded.synthesis_model, event_clusters.synthesis_model),
        synthesis_generated_at = COALESCE(excluded.synthesis_generated_at, event_clusters.synthesis_generated_at),
        article_count = excluded.article_count,
        independent_source_count = excluded.independent_source_count,
        updated_at = excluded.updated_at
    `).run(
      cluster.id,
      cluster.partitionKey,
      cluster.canonicalTitle,
      cluster.firstSeenAt,
      cluster.lastSeenAt,
      cluster.wireAnchorAt,
      cluster.anchorEmbedding,
      cluster.verificationScore,
      cluster.verificationTier,
      JSON.stringify(cluster.verificationAudit),
      cluster.paywallLimited ? 1 : 0,
      cluster.synthesisJson,
      cluster.synthesisModel,
      cluster.synthesisGeneratedAt,
      cluster.articleCount,
      cluster.independentSourceCount,
      cluster.updatedAt,
    );
  }

  getEventClusterById(clusterId: string): EventClusterRow | null {
    const db = this.ctx.getDb();
    const row = db
      .prepare('SELECT * FROM event_clusters WHERE id = ?')
      .get(clusterId);
    return row ? this.mapEventClusterRow(row) : null;
  }

  listRecentClustersWithEmbeddings(sinceMs: number, limit = 2000): EventClusterRow[] {
    const db = this.ctx.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM event_clusters WHERE last_seen_at >= ? ORDER BY last_seen_at DESC LIMIT ?',
      )
      .all(sinceMs, Math.max(1, Math.min(limit, 2000)));
    return rows.map((r) => this.mapEventClusterRow(r));
  }

  listEventClusters(filters?: {
    tier?: VerificationTier;
    symbol?: string;
    limit?: number;
  }): EventClusterRow[] {
    const db = this.ctx.getDb();
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filters?.tier) {
      clauses.push('ec.verification_tier = ?');
      params.push(filters.tier);
    }
    if (filters?.symbol) {
      const sym = normalizeTickerSymbol(filters.symbol);
      clauses.push(
        `EXISTS (SELECT 1 FROM cluster_market_impacts cmi WHERE cmi.cluster_id = ec.id AND UPPER(cmi.symbol) = ?)`,
      );
      params.push(sym);
    }
    const whereClause =
      clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(filters?.limit ?? 50, 200));
    const rows = db
      .prepare(
        `SELECT ec.* FROM event_clusters ec ${whereClause} ORDER BY ec.last_seen_at DESC LIMIT ?`,
      )
      .all(...params, limit);
    return rows.map((r) => this.mapEventClusterRow(r));
  }

  replaceClusterProvenanceEdges(
    clusterId: string,
    edges: readonly ProvenanceEdgeRow[],
  ): void {
    this.ctx.withTransaction((db) => {
      db.prepare('DELETE FROM provenance_edges WHERE cluster_id = ?').run(
        clusterId,
      );
      const insert = db.prepare(`
        INSERT INTO provenance_edges (
          cluster_id, from_article_id, to_article_id, to_domain, edge_type, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const e of edges) {
        insert.run(
          clusterId,
          e.fromArticleId,
          e.toArticleId,
          e.toDomain,
          e.edgeType,
          e.createdAt,
        );
      }
    });
  }

  seedExposureGraph(
    factors: readonly MacroFactorRow[],
    profiles: readonly TickerProfileRow[],
    edges: readonly ExposureEdgeRow[],
  ): void {
    this.ctx.withTransaction((db) => {
      const upsertFactor = db.prepare(`
        INSERT INTO macro_factors (id, label, description, embedding, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          label = excluded.label,
          description = excluded.description,
          embedding = COALESCE(excluded.embedding, macro_factors.embedding),
          updated_at = excluded.updated_at
      `);
      for (const f of factors) {
        upsertFactor.run(f.id, f.label, f.description, f.embedding, f.updatedAt);
      }

      const upsertProfile = db.prepare(`
        INSERT INTO ticker_profiles (
          symbol, name, exchange, currency, asset_type, sector, cik,
          is_fx_hedged, us_weight, ca_weight, intl_weight, em_weight, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol) DO UPDATE SET
          name = excluded.name,
          exchange = excluded.exchange,
          currency = excluded.currency,
          asset_type = excluded.asset_type,
          sector = excluded.sector,
          cik = COALESCE(excluded.cik, ticker_profiles.cik),
          is_fx_hedged = excluded.is_fx_hedged,
          us_weight = excluded.us_weight,
          ca_weight = excluded.ca_weight,
          intl_weight = excluded.intl_weight,
          em_weight = excluded.em_weight,
          updated_at = excluded.updated_at
      `);
      for (const p of profiles) {
        upsertProfile.run(
          normalizeTickerSymbol(p.symbol),
          p.name,
          p.exchange,
          p.currency,
          p.assetType,
          p.sector,
          p.cik,
          p.isFxHedged ? 1 : 0,
          p.usWeight,
          p.caWeight,
          p.intlWeight,
          p.emWeight,
          p.updatedAt,
        );
      }

      const upsertEdge = db.prepare(`
        INSERT INTO exposure_edges (source_key, target_symbol, edge_kind, weight, direction, rationale)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_key, target_symbol, edge_kind) DO UPDATE SET
          weight = excluded.weight,
          direction = excluded.direction,
          rationale = excluded.rationale
      `);
      for (const e of edges) {
        upsertEdge.run(
          e.sourceKey,
          normalizeTickerSymbol(e.targetSymbol),
          e.edgeKind,
          e.weight,
          e.direction,
          e.rationale,
        );
      }
    });
  }

  listMacroFactors(): MacroFactorRow[] {
    const db = this.ctx.getDb();
    const rows = db.prepare('SELECT * FROM macro_factors ORDER BY id ASC').all();
    return rows.map((r) => ({
      id: asString(r.id),
      label: asString(r.label),
      description: asString(r.description),
      embedding: asNullableBytes(r.embedding),
      updatedAt: asNumber(r.updated_at, 0),
    }));
  }

  listTickerProfiles(): TickerProfileRow[] {
    const db = this.ctx.getDb();
    const rows = db
      .prepare('SELECT * FROM ticker_profiles ORDER BY symbol ASC')
      .all();
    return rows.map((r) => ({
      symbol: asString(r.symbol),
      name: asString(r.name),
      exchange: asString(r.exchange),
      currency: asString(r.currency, 'USD') as 'USD' | 'CAD',
      assetType: asString(r.asset_type, 'EQUITY') as 'EQUITY' | 'ETF' | 'INDEX',
      sector: asNullableString(r.sector),
      cik: asNullableString(r.cik),
      isFxHedged: asBool(r.is_fx_hedged),
      usWeight: asNumber(r.us_weight, 0),
      caWeight: asNumber(r.ca_weight, 0),
      intlWeight: asNumber(r.intl_weight, 0),
      emWeight: asNumber(r.em_weight, 0),
      updatedAt: asNumber(r.updated_at, 0),
    }));
  }

  listAllExposureEdges(): ExposureEdgeRow[] {
    const db = this.ctx.getDb();
    const rows = db.prepare('SELECT * FROM exposure_edges ORDER BY id ASC').all();
    return rows.map((r) => ({
      sourceKey: asString(r.source_key),
      targetSymbol: asString(r.target_symbol),
      edgeKind: asString(r.edge_kind, 'FACTOR_DIRECT') as ExposureEdgeRow['edgeKind'],
      weight: asNumber(r.weight, 0),
      direction: asString(r.direction, 'MIXED') as ExposureEdgeRow['direction'],
      rationale: asString(r.rationale),
    }));
  }

  upsertClusterMarketImpacts(
    clusterId: string,
    impacts: readonly ClusterMarketImpactRow[],
  ): void {
    this.ctx.withTransaction((db) => {
      const stmt = db.prepare(`
        INSERT INTO cluster_market_impacts (
          cluster_id, symbol, hop_count, exposure_score, exposure_path_json,
          market_session, timing_state, quote_price, quote_currency,
          delta_since_wire_pct, intraday_z_score, relative_volume,
          quote_lag_sec, quote_delay_warning, pead_watch, evaluated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cluster_id, symbol) DO UPDATE SET
          hop_count = excluded.hop_count,
          exposure_score = excluded.exposure_score,
          exposure_path_json = excluded.exposure_path_json,
          market_session = excluded.market_session,
          timing_state = excluded.timing_state,
          quote_price = excluded.quote_price,
          quote_currency = excluded.quote_currency,
          delta_since_wire_pct = excluded.delta_since_wire_pct,
          intraday_z_score = excluded.intraday_z_score,
          relative_volume = excluded.relative_volume,
          quote_lag_sec = excluded.quote_lag_sec,
          quote_delay_warning = excluded.quote_delay_warning,
          pead_watch = excluded.pead_watch,
          evaluated_at = excluded.evaluated_at
      `);
      for (const imp of impacts) {
        stmt.run(
          clusterId,
          normalizeTickerSymbol(imp.symbol),
          imp.hopCount,
          imp.exposureScore,
          JSON.stringify(imp.exposurePath),
          imp.marketSession,
          imp.timingState,
          imp.quotePrice,
          imp.quoteCurrency,
          imp.deltaSinceWirePct,
          imp.intradayZScore,
          imp.relativeVolume,
          imp.quoteLagSec,
          imp.quoteDelayWarning ? 1 : 0,
          imp.peadWatch ? 1 : 0,
          imp.evaluatedAt,
        );
      }
    });
  }

  getClusterMarketImpacts(clusterId: string): ClusterMarketImpactRow[] {
    const db = this.ctx.getDb();
    const rows = db
      .prepare(
        'SELECT * FROM cluster_market_impacts WHERE cluster_id = ? ORDER BY exposure_score DESC',
      )
      .all(clusterId);
    return rows.map((r) => ({
      clusterId: asString(r.cluster_id),
      symbol: asString(r.symbol),
      hopCount: (asNumber(r.hop_count, 0) as 0 | 1 | 2),
      exposureScore: asNumber(r.exposure_score, 0),
      exposurePath: parseJson<string[]>(r.exposure_path_json, []),
      marketSession: asString(r.market_session, 'CLOSED') as MarketSessionState,
      timingState: asString(
        r.timing_state,
        'MARKET_CLOSED_PENDING_OPEN',
      ) as TimingState,
      quotePrice: asNullableNumber(r.quote_price),
      quoteCurrency:
        r.quote_currency === 'USD' || r.quote_currency === 'CAD'
          ? r.quote_currency
          : null,
      deltaSinceWirePct: asNullableNumber(r.delta_since_wire_pct),
      intradayZScore: asNullableNumber(r.intraday_z_score),
      relativeVolume: asNullableNumber(r.relative_volume),
      quoteLagSec: asNullableNumber(r.quote_lag_sec),
      quoteDelayWarning: asBool(r.quote_delay_warning),
      peadWatch: asBool(r.pead_watch),
      evaluatedAt: asNumber(r.evaluated_at, 0),
    }));
  }

  upsertActiveHalt(halt: ActiveHaltRow): void {
    const db = this.ctx.getDb();
    db.prepare(`
      INSERT INTO active_halts (symbol, exchange, reason_code, halted_at, resumed_at, source_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(symbol) DO UPDATE SET
        exchange = excluded.exchange,
        reason_code = excluded.reason_code,
        halted_at = excluded.halted_at,
        resumed_at = excluded.resumed_at,
        source_url = excluded.source_url,
        updated_at = excluded.updated_at
    `).run(
      normalizeTickerSymbol(halt.symbol),
      halt.exchange,
      halt.reasonCode,
      halt.haltedAt,
      halt.resumedAt,
      halt.sourceUrl,
      halt.updatedAt,
    );
  }

  getActiveHalt(symbol: string): ActiveHaltRow | null {
    const db = this.ctx.getDb();
    const row = db
      .prepare('SELECT * FROM active_halts WHERE symbol = ? AND resumed_at IS NULL')
      .get(normalizeTickerSymbol(symbol));
    if (!row) return null;
    return {
      symbol: asString(row.symbol),
      exchange: asString(row.exchange),
      reasonCode: asString(row.reason_code),
      haltedAt: asNumber(row.halted_at, 0),
      resumedAt: asNullableNumber(row.resumed_at),
      sourceUrl: asString(row.source_url),
      updatedAt: asNumber(row.updated_at, 0),
    };
  }

  getQuotaCount(provider: string, windowKey: string): number {
    const db = this.ctx.getDb();
    const row = db
      .prepare(
        'SELECT request_count FROM api_quota_ledger WHERE provider = ? AND window_key = ?',
      )
      .get(provider, windowKey);
    return asNumber(row?.request_count, 0);
  }

  incrementQuotaLedger(
    provider: string,
    windowKey: string,
    had429 = false,
  ): number {
    const db = this.ctx.getDb();
    const now = Date.now();
    db.prepare(`
      INSERT INTO api_quota_ledger (provider, window_key, request_count, error_429_count, updated_at)
      VALUES (?, ?, 1, ?, ?)
      ON CONFLICT(provider, window_key) DO UPDATE SET
        request_count = api_quota_ledger.request_count + 1,
        error_429_count = api_quota_ledger.error_429_count + ?,
        updated_at = excluded.updated_at
    `).run(provider, windowKey, had429 ? 1 : 0, now, had429 ? 1 : 0);
    return this.getQuotaCount(provider, windowKey);
  }
}
