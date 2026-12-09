import {
  DEFAULT_APP_SETTINGS,
  getEasternTimeParts,
  normalizeTickerSymbol,
  type AppSettings,
  type CatalystType,
  type CriticalSeverity,
  type NewsTriageRecord,
  type WatchlistAlertSensitivity,
  type WatchlistItem,
} from '@meridian/shared';

export interface AlertCooldownRecord {
  clusterKey: string;
  lastSeverity: CriticalSeverity;
  lastSentAt: string;
  mutedUntil?: string | null;
  sourceCount: number;
}

export interface CooldownStorageLike {
  getAlertCooldown?: (
    clusterKey: string,
  ) => Promise<AlertCooldownRecord | null> | AlertCooldownRecord | null;
  upsertAlertCooldown?: (
    record: AlertCooldownRecord,
  ) => Promise<void> | void;
}

export interface Stage3RoutingContext {
  settings?: Partial<AppSettings>;
  watchlist?: readonly WatchlistItem[];
  portfolioSymbols?: ReadonlySet<string> | readonly string[];
  now?: Date;
}

export interface Stage3DispatchDecision {
  shouldDispatch: boolean;
  channelKind: 'critical' | 'watchlist' | 'filings' | null;
  mentionOwner: boolean;
  isEscalation: boolean;
  suppressionReason?:
    | 'severity_below_threshold'
    | 'category_disabled'
    | 'ticker_silent'
    | 'quiet_hours'
    | 'muted_by_user'
    | 'cooldown_active';
}

const SEVERITY_RANK: Record<CriticalSeverity, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  NOISE: 0,
};

function parseHhMmToMinutes(hhmm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallback;
  return h * 60 + min;
}

/**
 * Determine if the given timestamp falls inside the owner's Eastern Time Quiet Hours window.
 * Supports overnight spans such as `23:00` -> `07:00` ET.
 */
export function isWithinQuietHoursEt(
  settings: Pick<
    AppSettings,
    'quietHoursEnabled' | 'quietHoursStartEt' | 'quietHoursEndEt'
  >,
  now: Date = new Date(),
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const et = getEasternTimeParts(now);
  const currentMins = et.hour * 60 + et.minute;
  const startMins = parseHhMmToMinutes(settings.quietHoursStartEt, 23 * 60);
  const endMins = parseHhMmToMinutes(settings.quietHoursEndEt, 7 * 60);

  if (startMins === endMins) return false;
  if (startMins < endMins) {
    return currentMins >= startMins && currentMins < endMins;
  }
  // Overnight span (e.g., 23:00 to 07:00)
  return currentMins >= startMins || currentMins < endMins;
}

function isCategoryEnabled(
  catalystType: CatalystType,
  categories: AppSettings['discordCategories'],
): boolean {
  switch (catalystType) {
    case 'executive_conduct':
      return categories.executive;
    case 'sec_8k_material':
      return categories.sec_8k;
    case 'price_anomaly':
      return categories.anomaly;
    case 'supply_chain':
      return categories.supply_chain;
    case 'macro_shock':
      return categories.macro;
    case 'insider_activity':
      return categories.insiders;
    case 'earnings_shock':
      return categories.earnings;
    default:
      return true;
  }
}

const DEFAULT_COOLDOWN_WINDOW_MS = 4 * 60 * 60 * 1000; // 4 hours
const MAX_MEMORY_COOLDOWNS = 500;

/**
 * Stage 3 — Anti-Spam Cooldown, Severity Escalation, Quiet Hours & Customizable Discord Router.
 */
export class Stage3CooldownManager {
  private readonly storage?: CooldownStorageLike;
  private readonly cooldownWindowMs: number;
  private readonly memoryCooldowns = new Map<string, AlertCooldownRecord>();

  constructor(options: {
    storage?: CooldownStorageLike;
    cooldownWindowMs?: number;
  } = {}) {
    this.storage = options.storage;
    this.cooldownWindowMs =
      options.cooldownWindowMs ?? DEFAULT_COOLDOWN_WINDOW_MS;
  }

  private setMemoryCooldown(
    clusterKey: string,
    record: AlertCooldownRecord,
  ): void {
    if (this.memoryCooldowns.has(clusterKey)) {
      this.memoryCooldowns.delete(clusterKey);
    } else if (this.memoryCooldowns.size >= MAX_MEMORY_COOLDOWNS) {
      const oldestKey = this.memoryCooldowns.keys().next().value;
      if (oldestKey !== undefined) {
        this.memoryCooldowns.delete(oldestKey);
      }
    }
    this.memoryCooldowns.set(clusterKey, record);
  }

  async getCooldown(clusterKey: string): Promise<AlertCooldownRecord | null> {
    if (this.storage?.getAlertCooldown) {
      try {
        const stored = await this.storage.getAlertCooldown(clusterKey);
        if (stored) {
          this.setMemoryCooldown(clusterKey, stored);
          return stored;
        }
      } catch {
        // Fallback to in-memory map
      }
    }
    const existing = this.memoryCooldowns.get(clusterKey);
    if (existing) {
      this.setMemoryCooldown(clusterKey, existing);
      return existing;
    }
    return null;
  }

  async saveCooldown(record: AlertCooldownRecord): Promise<void> {
    this.setMemoryCooldown(record.clusterKey, record);
    if (this.storage?.upsertAlertCooldown) {
      try {
        await this.storage.upsertAlertCooldown(record);
      } catch {
        // Ignore storage errors
      }
    }
  }

  /**
   * Mute a story cluster for `durationHours` (default 6h — triggered by Discord `[🔕 Mute Story 6h]`
   * or Web UI `[Mute Story 6h]`).
   */
  async muteCluster(
    clusterKey: string,
    durationHours = 6,
    now: Date = new Date(),
  ): Promise<AlertCooldownRecord> {
    const existing = await this.getCooldown(clusterKey);
    const mutedUntil = new Date(
      now.getTime() + durationHours * 60 * 60 * 1000,
    ).toISOString();

    const updated: AlertCooldownRecord = {
      clusterKey,
      lastSeverity: existing?.lastSeverity ?? 'HIGH',
      lastSentAt: existing?.lastSentAt ?? now.toISOString(),
      mutedUntil,
      sourceCount: existing?.sourceCount ?? 1,
    };
    await this.saveCooldown(updated);
    return updated;
  }

  async evaluateAndRecord(
    record: NewsTriageRecord,
    context: Stage3RoutingContext = {},
  ): Promise<Stage3DispatchDecision> {
    const decision = await this.evaluate(record, context);
    if (decision.shouldDispatch) {
      const nowIso = (context.now ?? new Date()).toISOString();
      const existing = await this.getCooldown(record.clusterKey);
      await this.saveCooldown({
        clusterKey: record.clusterKey,
        lastSeverity: record.severity,
        lastSentAt: nowIso,
        mutedUntil: existing?.mutedUntil ?? null,
        sourceCount: Math.max(record.sourceCount, existing?.sourceCount ?? 1),
      });
    }
    return decision;
  }

  async evaluate(
    record: NewsTriageRecord,
    context: Stage3RoutingContext = {},
  ): Promise<Stage3DispatchDecision> {
    const now = context.now ?? new Date();
    const nowMs = now.getTime();

    const settings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      ...(context.settings ?? {}),
      discordCategories: {
        ...DEFAULT_APP_SETTINGS.discordCategories,
        ...(context.settings?.discordCategories ?? {}),
      },
      updatedAt: context.settings?.updatedAt ?? now.toISOString(),
    };

    // 1. Noise / Low never dispatches to Discord
    if (record.severity === 'NOISE' || record.severity === 'LOW') {
      return {
        shouldDispatch: false,
        channelKind: null,
        mentionOwner: false,
        isEscalation: false,
        suppressionReason: 'severity_below_threshold',
      };
    }

    // 2. Check User Mute on clusterKey
    const existingCooldown = await this.getCooldown(record.clusterKey);
    if (existingCooldown?.mutedUntil) {
      const mutedUntilMs = Date.parse(existingCooldown.mutedUntil);
      if (Number.isFinite(mutedUntilMs) && mutedUntilMs > nowMs) {
        return {
          shouldDispatch: false,
          channelKind: null,
          mentionOwner: false,
          isEscalation: false,
          suppressionReason: 'muted_by_user',
        };
      }
    }

    // 3. Category Toggle Check
    if (!isCategoryEnabled(record.catalystType, settings.discordCategories)) {
      return {
        shouldDispatch: false,
        channelKind: null,
        mentionOwner: false,
        isEscalation: false,
        suppressionReason: 'category_disabled',
      };
    }

    // 4. Per-Stock Sensitivity & Portfolio Check
    const watchlistBySymbol = new Map<string, WatchlistAlertSensitivity>();
    for (const item of context.watchlist ?? []) {
      watchlistBySymbol.set(
        normalizeTickerSymbol(item.symbol),
        item.alertSensitivity ?? 'normal',
      );
    }

    const portfolioSet = new Set<string>();
    for (const sym of context.portfolioSymbols ?? []) {
      portfolioSet.add(normalizeTickerSymbol(sym));
    }

    const tickers = record.affectedTickers.map((t) => normalizeTickerSymbol(t));
    const hasPortfolioMatch = tickers.some((t) => portfolioSet.has(t));
    const sensitivities = tickers
      .map((t) => watchlistBySymbol.get(t))
      .filter((s): s is WatchlistAlertSensitivity => Boolean(s));

    // If every matched watchlist ticker is explicitly set to 'silent' (and not in portfolio), suppress Discord
    if (
      tickers.length > 0 &&
      sensitivities.length > 0 &&
      sensitivities.every((s) => s === 'silent') &&
      !hasPortfolioMatch
    ) {
      return {
        shouldDispatch: false,
        channelKind: null,
        mentionOwner: false,
        isEscalation: false,
        suppressionReason: 'ticker_silent',
      };
    }

    const hasSirenTicker =
      hasPortfolioMatch || sensitivities.some((s) => s === 'siren');

    // 5. Alert Profile Severity Gate
    let profileAllows = false;
    switch (settings.discordAlertProfile) {
      case 'critical_only':
        profileAllows =
          record.severity === 'CRITICAL' ||
          (record.severity === 'HIGH' && hasSirenTicker);
        break;
      case 'high_signal':
      case 'custom':
        profileAllows =
          record.severity === 'CRITICAL' || record.severity === 'HIGH';
        break;
      case 'broad_pulse':
        profileAllows =
          record.severity === 'CRITICAL' ||
          record.severity === 'HIGH' ||
          record.severity === 'MEDIUM';
        break;
      default:
        profileAllows =
          record.severity === 'CRITICAL' || record.severity === 'HIGH';
        break;
    }

    if (!profileAllows) {
      return {
        shouldDispatch: false,
        channelKind: null,
        mentionOwner: false,
        isEscalation: false,
        suppressionReason: 'severity_below_threshold',
      };
    }

    // 6. Quiet Hours ET Check (Suppresses HIGH/MEDIUM during sleep hours; ALWAYS wakes for CRITICAL if allowed)
    if (isWithinQuietHoursEt(settings, now)) {
      const allowCriticalWake =
        record.severity === 'CRITICAL' && settings.quietHoursAllowCritical;
      if (!allowCriticalWake) {
        return {
          shouldDispatch: false,
          channelKind: null,
          mentionOwner: false,
          isEscalation: false,
          suppressionReason: 'quiet_hours',
        };
      }
    }

    // 7. 4-Hour Cluster Anti-Spam Cooldown & Escalation Logic
    let isEscalation = false;
    if (existingCooldown) {
      const lastSentMs = Date.parse(existingCooldown.lastSentAt);
      if (
        Number.isFinite(lastSentMs) &&
        nowMs - lastSentMs < this.cooldownWindowMs
      ) {
        const prevRank = SEVERITY_RANK[existingCooldown.lastSeverity] ?? 0;
        const currRank = SEVERITY_RANK[record.severity] ?? 0;
        const severityEscalated = currRank > prevRank;

        const priceDelta = Math.abs(
          record.priceContext?.delta15mPct ??
            record.priceContext?.dayChangePct ??
            0,
        );
        const majorCorroborationEscalation =
          record.sourceCount >= 3 &&
          record.sourceCount > existingCooldown.sourceCount &&
          priceDelta >= 2.0;

        if (!severityEscalated && !majorCorroborationEscalation) {
          return {
            shouldDispatch: false,
            channelKind: null,
            mentionOwner: false,
            isEscalation: false,
            suppressionReason: 'cooldown_active',
          };
        }
        isEscalation = true;
      }
    }

    // 8. Multi-Channel Severity Routing
    let channelKind: 'critical' | 'watchlist' | 'filings' = 'watchlist';
    if (record.severity === 'CRITICAL') {
      channelKind = 'critical';
    } else if (
      record.catalystType === 'sec_8k_material' ||
      record.catalystType === 'insider_activity'
    ) {
      channelKind = 'filings';
    } else {
      channelKind = 'watchlist';
    }

    return {
      shouldDispatch: true,
      channelKind,
      mentionOwner: record.severity === 'CRITICAL',
      isEscalation,
    };
  }
}
