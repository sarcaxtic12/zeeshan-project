import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_HOMEPAGE_LAYOUT,
  HOMEPAGE_SECTION_IDS,
  normalizeHomepageLayout,
  normalizeTickerSymbol,
  type AlertEvent,
  type AlertEventSeverity,
  type AlertRule,
  type AlertRuleType,
  type AppSettings,
  type ChartRange,
  type ColorblindPalette,
  type ContrastLevel,
  type CurrencyCode,
  type CustomWatchTopic,
  type GlassQualityTier,
  type HomepageLayoutConfig,
  type HomepageSectionId,
  type InformationDensity,
  type NoiseBlocklistEntry,
  type NoiseBlocklistKind,
  type PortfolioPosition,
  type ThemeMode,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';
import {
  DEFAULT_USER_ID,
  asBool,
  asNullableNumber,
  asNullableString,
  asNumber,
  asString,
  clampBubbleCount,
  normalizeBubbleSymbols,
  normalizeCustomThemeConfig,
  parseJson,
  type SqliteDbContext,
} from '../db.js';

export class OwnerStateRepo {
  constructor(private readonly ctx: SqliteDbContext) {}

  private mapAppSettingsRow(r: Record<string, unknown>): AppSettings {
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
    const db = this.ctx.getDb();
    return this.getAppSettingsSync(db, userId);
  }

  async updateAppSettings(
    patch: Partial<AppSettings>,
    userId = DEFAULT_USER_ID,
  ): Promise<AppSettings> {
    return this.ctx.withTransaction((db) => {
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
        updatedAt: new Date().toISOString(),
      };

      db.prepare(`
        INSERT INTO app_settings (
          user_id, theme, custom_theme_json, glass_quality, contrast_level, colorblind_palette,
          density, reduced_motion_override, always_black_system_bars,
          overview_bubble_count, overview_bubble_symbols_json, homepage_layout_json,
          primary_currency, default_chart_range,
          show_moving_averages, show_drawdowns, show_catalyst_markers,
          quiet_hours_enabled,
          quiet_hours_start_et, quiet_hours_end_et, quiet_hours_allow_critical,
          anomaly_pct_threshold, anomaly_rel_vol_threshold, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    const db = this.ctx.getDb();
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
    this.ctx.withTransaction((db) => {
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
    db.prepare(
      'DELETE FROM portfolio_positions WHERE user_id = ? AND symbol = ?',
    ).run(userId, normalizeTickerSymbol(symbol));
  }

  async getCustomWatchTopics(
    userId = DEFAULT_USER_ID,
  ): Promise<CustomWatchTopic[]> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
    db.prepare(
      'DELETE FROM custom_watch_topics WHERE id = ? AND user_id = ?',
    ).run(id, userId);
  }

  async getNoiseBlocklist(): Promise<NoiseBlocklistEntry[]> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
    db.prepare(
      'UPDATE noise_blocklist SET hit_count = hit_count + 1 WHERE id = ?',
    ).run(id);
  }

  async deleteNoiseBlocklistEntry(id: string): Promise<void> {
    const db = this.ctx.getDb();
    db.prepare('DELETE FROM noise_blocklist WHERE id = ?').run(id);
  }

  private mapAlertRuleRow(r: Record<string, unknown>): AlertRule {
    return {
      id: asString(r.id),
      symbol: normalizeTickerSymbol(asString(r.symbol)),
      type: asString(r.type) as AlertRuleType,
      threshold: asNullableNumber(r.threshold),
      enabled: asBool(r.enabled),
      createdAt: asString(r.created_at),
      lastTriggeredAt: asNullableString(r.last_triggered_at),
    };
  }

  async getAlertRules(
    symbol?: string,
    userId = DEFAULT_USER_ID,
  ): Promise<AlertRule[]> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
    const canonical = normalizeTickerSymbol(rule.symbol);
    db.prepare(`
      INSERT INTO alert_rules (
        id, user_id, symbol, type, threshold, enabled, created_at, last_triggered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        symbol = excluded.symbol,
        type = excluded.type,
        threshold = excluded.threshold,
        enabled = excluded.enabled,
        last_triggered_at = COALESCE(excluded.last_triggered_at, alert_rules.last_triggered_at)
    `).run(
      rule.id,
      userId,
      canonical,
      rule.type,
      rule.threshold ?? null,
      rule.enabled ? 1 : 0,
      rule.createdAt,
      rule.lastTriggeredAt ?? null,
    );
    return { ...rule, symbol: canonical };
  }

  async deleteAlertRule(
    ruleId: string,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.ctx.getDb();
    db.prepare('DELETE FROM alert_rules WHERE id = ? AND user_id = ?').run(
      ruleId,
      userId,
    );
  }

  async saveAlertEvent(
    event: AlertEvent,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.ctx.getDb();
    db.prepare(`
      INSERT INTO alert_events (
        id, user_id, rule_id, triage_id, symbol, severity, title, body,
        is_read, triggered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        is_read = excluded.is_read
    `).run(
      event.id,
      userId,
      event.ruleId ?? null,
      event.triageId ?? null,
      normalizeTickerSymbol(event.symbol),
      event.severity,
      event.title,
      event.body,
      event.isRead ? 1 : 0,
      event.triggeredAt,
    );
  }

  async getAlertEvents(
    limit = 100,
    userId = DEFAULT_USER_ID,
  ): Promise<AlertEvent[]> {
    const db = this.ctx.getDb();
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
      isRead: asBool(r.is_read),
      triggeredAt: asString(r.triggered_at),
    }));
  }

  async markAlertRead(
    eventId: string,
    userId = DEFAULT_USER_ID,
  ): Promise<void> {
    const db = this.ctx.getDb();
    db.prepare(
      'UPDATE alert_events SET is_read = 1 WHERE id = ? AND user_id = ?',
    ).run(eventId, userId);
  }

  async getAllTrackedSymbolsFromUsers(): Promise<string[]> {
    const db = this.ctx.getDb();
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
    const db = this.ctx.getDb();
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

}
