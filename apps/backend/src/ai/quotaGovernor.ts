import type {
  GeminiQuotaBucket,
  GeminiQuotaStatus,
  WsServerMessage,
} from '@meridian/shared';

export interface QuotaUsageRecordInput {
  datePt: string;
  minuteBucket: string;
  bucket: GeminiQuotaBucket;
  model: string;
  requests: number;
  promptTokens: number;
  outputTokens: number;
  hadRateLimitError: boolean;
  createdAt: string;
}

export interface QuotaUsageAggregateRow {
  bucket: GeminiQuotaBucket;
  model: string;
  requests: number;
  promptTokens: number;
  outputTokens: number;
  rateLimitErrors: number;
}

export interface QuotaStorageLike {
  recordGeminiQuotaUsage?: (entry: QuotaUsageRecordInput) => Promise<void> | void;
  getGeminiQuotaUsageByDate?: (
    datePt: string,
  ) => Promise<QuotaUsageAggregateRow[]> | QuotaUsageAggregateRow[];
  getGeminiQuotaRpmCount?: (
    sinceMinuteBucket: string,
  ) => Promise<number> | number;
}

export interface QuotaRealtimeLike {
  broadcast: (message: WsServerMessage) => void;
}

export interface QuotaGovernorConfig {
  triageModel?: string;
  chatModel?: string;
  dailyCapTriage?: number;
  dailyCapChat?: number;
  maxRpm?: number;
}

export interface GeminiQuotaExtendedStatus extends GeminiQuotaStatus {
  resetsAtPt: string;
  warningLevel: 'normal' | 'elevated' | 'critical';
  buckets: Record<
    GeminiQuotaBucket,
    {
      requests: number;
      promptTokens: number;
      outputTokens: number;
      rateLimitErrors: number;
    }
  >;
}

export interface QuotaCheckResult {
  allowed: boolean;
  model: string;
  reason?: string;
  retryAfterMs?: number;
  status: GeminiQuotaExtendedStatus;
}

const PT_TIMEZONE = 'America/Los_Angeles';

const ptPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: PT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface PtParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getPtParts(date: Date): PtParts {
  const parts = ptPartsFormatter.formatToParts(date);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value);
        break;
      case 'month':
        month = Number(part.value);
        break;
      case 'day':
        day = Number(part.value);
        break;
      case 'hour':
        hour = Number(part.value) % 24;
        break;
      case 'minute':
        minute = Number(part.value);
        break;
      case 'second':
        second = Number(part.value);
        break;
      default:
        break;
    }
  }
  return { year, month, day, hour, minute, second };
}

/**
 * Return YYYY-MM-DD in America/Los_Angeles (Pacific Time).
 * Google AI Studio resets daily RPD limits at midnight Pacific Time.
 */
export function getPacificDateString(now: Date = new Date()): string {
  const pt = getPtParts(now);
  const m = String(pt.month).padStart(2, '0');
  const d = String(pt.day).padStart(2, '0');
  return `${pt.year}-${m}-${d}`;
}

/**
 * Compute exact UTC ISO timestamp and countdown seconds until next midnight America/Los_Angeles.
 */
export function getNextPacificMidnight(now: Date = new Date()): {
  resetsAtIso: string;
  resetsAtPt: string;
  resetCountdownSec: number;
} {
  const pt = getPtParts(now);
  const nextDayUtc = new Date(Date.UTC(pt.year, pt.month - 1, pt.day + 1));
  const targetYear = nextDayUtc.getUTCFullYear();
  const targetMonth = nextDayUtc.getUTCMonth() + 1;
  const targetDay = nextDayUtc.getUTCDate();

  // Iteratively converge on 00:00:00 America/Los_Angeles (handles PST UTC-8 and PDT UTC-7)
  let utcMs = Date.UTC(targetYear, targetMonth - 1, targetDay, 8, 0, 0);
  const targetWallMs = Date.UTC(targetYear, targetMonth - 1, targetDay, 0, 0, 0);

  for (let i = 0; i < 3; i++) {
    const actual = getPtParts(new Date(utcMs));
    const actualWallMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const diff = targetWallMs - actualWallMs;
    if (diff === 0) break;
    utcMs += diff;
  }

  const resetsAtDate = new Date(utcMs);
  const resetCountdownSec = Math.max(
    0,
    Math.round((resetsAtDate.getTime() - now.getTime()) / 1000),
  );
  const nextDatePt = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;

  return {
    resetsAtIso: resetsAtDate.toISOString(),
    resetsAtPt: `${nextDatePt} 00:00:00 PT`,
    resetCountdownSec,
  };
}

export function getUtcMinuteBucket(now: Date = new Date()): string {
  return now.toISOString().slice(0, 16);
}

function isTriagePriorityBucket(bucket: GeminiQuotaBucket): boolean {
  return bucket === 'triage' || bucket === 'anomaly_search';
}

export interface GeminiQuotaGovernorOptions {
  config?: QuotaGovernorConfig;
  storage?: QuotaStorageLike;
  realtime?: QuotaRealtimeLike;
}

export class GeminiQuotaGovernor {
  private readonly triageModel: string;
  private readonly chatModel: string;
  private readonly dailyCapTriage: number;
  private readonly dailyCapChat: number;
  private readonly maxRpm: number;
  private readonly storage?: QuotaStorageLike;
  private readonly realtime?: QuotaRealtimeLike;

  private currentDatePt: string;
  private bucketTotals: Record<
    GeminiQuotaBucket,
    {
      requests: number;
      promptTokens: number;
      outputTokens: number;
      rateLimitErrors: number;
    }
  >;
  private recentRequestTimestamps: Array<{
    timestampMs: number;
    bucket: GeminiQuotaBucket;
  }> = [];
  private hydratedDatePt: string | null = null;

  constructor(options: GeminiQuotaGovernorOptions = {}) {
    const cfg = options.config ?? {};
    this.triageModel = cfg.triageModel?.trim() || 'gemini-2.5-flash-lite';
    this.chatModel = cfg.chatModel?.trim() || 'gemini-2.5-flash';
    this.dailyCapTriage =
      typeof cfg.dailyCapTriage === 'number' && cfg.dailyCapTriage > 0
        ? Math.round(cfg.dailyCapTriage)
        : 400;
    this.dailyCapChat =
      typeof cfg.dailyCapChat === 'number' && cfg.dailyCapChat > 0
        ? Math.round(cfg.dailyCapChat)
        : 150;
    this.maxRpm =
      typeof cfg.maxRpm === 'number' && cfg.maxRpm > 0
        ? Math.round(cfg.maxRpm)
        : 10;
    this.storage = options.storage;
    this.realtime = options.realtime;

    this.currentDatePt = getPacificDateString();
    this.bucketTotals = this.createEmptyBuckets();
  }

  private createEmptyBuckets(): Record<
    GeminiQuotaBucket,
    {
      requests: number;
      promptTokens: number;
      outputTokens: number;
      rateLimitErrors: number;
    }
  > {
    return {
      triage: { requests: 0, promptTokens: 0, outputTokens: 0, rateLimitErrors: 0 },
      anomaly_search: {
        requests: 0,
        promptTokens: 0,
        outputTokens: 0,
        rateLimitErrors: 0,
      },
      chat: { requests: 0, promptTokens: 0, outputTokens: 0, rateLimitErrors: 0 },
      discord_cmd: {
        requests: 0,
        promptTokens: 0,
        outputTokens: 0,
        rateLimitErrors: 0,
      },
    };
  }

  private ensureDateRollover(now: Date): void {
    const datePt = getPacificDateString(now);
    if (datePt !== this.currentDatePt) {
      this.currentDatePt = datePt;
      this.bucketTotals = this.createEmptyBuckets();
      this.hydratedDatePt = null;
    }
  }

  private pruneSlidingWindow(nowMs: number): void {
    const cutoff = nowMs - 60_000;
    while (
      this.recentRequestTimestamps.length > 0 &&
      this.recentRequestTimestamps[0]!.timestampMs <= cutoff
    ) {
      this.recentRequestTimestamps.shift();
    }
  }

  async hydrateFromStorage(now: Date = new Date()): Promise<void> {
    this.ensureDateRollover(now);
    if (!this.storage?.getGeminiQuotaUsageByDate) {
      return;
    }
    if (this.hydratedDatePt === this.currentDatePt) {
      return;
    }
    try {
      const rows = await this.storage.getGeminiQuotaUsageByDate(
        this.currentDatePt,
      );
      if (Array.isArray(rows) && rows.length > 0) {
        const fresh = this.createEmptyBuckets();
        for (const row of rows) {
          const b = fresh[row.bucket];
          if (b) {
            b.requests += Number(row.requests ?? 0);
            b.promptTokens += Number(row.promptTokens ?? 0);
            b.outputTokens += Number(row.outputTokens ?? 0);
            b.rateLimitErrors += Number(row.rateLimitErrors ?? 0);
          }
        }
        // Merge by taking max so any in-flight requests recorded before hydration are preserved
        for (const key of Object.keys(fresh) as GeminiQuotaBucket[]) {
          this.bucketTotals[key].requests = Math.max(
            this.bucketTotals[key].requests,
            fresh[key].requests,
          );
          this.bucketTotals[key].promptTokens = Math.max(
            this.bucketTotals[key].promptTokens,
            fresh[key].promptTokens,
          );
          this.bucketTotals[key].outputTokens = Math.max(
            this.bucketTotals[key].outputTokens,
            fresh[key].outputTokens,
          );
          this.bucketTotals[key].rateLimitErrors = Math.max(
            this.bucketTotals[key].rateLimitErrors,
            fresh[key].rateLimitErrors,
          );
        }
      }
      this.hydratedDatePt = this.currentDatePt;
    } catch {
      // Fall back cleanly to in-memory counters
    }
  }

  getModelForBucket(bucket: GeminiQuotaBucket): string {
    return isTriagePriorityBucket(bucket) ? this.triageModel : this.chatModel;
  }

  getStatus(now: Date = new Date()): GeminiQuotaExtendedStatus {
    this.ensureDateRollover(now);
    const nowMs = now.getTime();
    this.pruneSlidingWindow(nowMs);

    const triageUsedToday =
      this.bucketTotals.triage.requests +
      this.bucketTotals.anomaly_search.requests;
    const chatUsedToday =
      this.bucketTotals.chat.requests + this.bucketTotals.discord_cmd.requests;
    const totalUsedToday = triageUsedToday + chatUsedToday;
    const totalCapDaily = this.dailyCapTriage + this.dailyCapChat;

    const triageRemaining = Math.max(0, this.dailyCapTriage - triageUsedToday);
    const chatRemaining = Math.max(0, this.dailyCapChat - chatUsedToday);

    const triageRemainingPct =
      this.dailyCapTriage > 0
        ? Math.round((triageRemaining / this.dailyCapTriage) * 100)
        : 0;
    const chatRemainingPct =
      this.dailyCapChat > 0
        ? Math.round((chatRemaining / this.dailyCapChat) * 100)
        : 0;

    // 70/30 Triage Priority Protection Rule:
    // Reserve >=70% of capacity for 24/7 critical news triage. Interactive chat pauses if:
    // 1. Chat daily cap is exhausted, OR
    // 2. Triage daily cap is exhausted, OR
    // 3. Combined usage >= 70% of total daily budget AND triage remaining is <= 30% of triage cap
    const combinedRatio = totalCapDaily > 0 ? totalUsedToday / totalCapDaily : 0;
    const chatPausedForTriageProtection =
      chatRemaining <= 0 ||
      triageRemaining <= 0 ||
      (combinedRatio >= 0.7 && triageRemainingPct <= 30);

    const rpmUsedLastMinute = this.recentRequestTimestamps.length;
    const rateLimitErrorsToday =
      this.bucketTotals.triage.rateLimitErrors +
      this.bucketTotals.anomaly_search.rateLimitErrors +
      this.bucketTotals.chat.rateLimitErrors +
      this.bucketTotals.discord_cmd.rateLimitErrors;

    const overallRemainingPct =
      totalCapDaily > 0
        ? Math.round(
            (Math.max(0, totalCapDaily - totalUsedToday) / totalCapDaily) * 100,
          )
        : 0;

    let warningLevel: 'normal' | 'elevated' | 'critical' = 'normal';
    if (
      overallRemainingPct <= 10 ||
      triageRemainingPct <= 10 ||
      chatPausedForTriageProtection
    ) {
      warningLevel = 'critical';
    } else if (
      overallRemainingPct <= 20 ||
      triageRemainingPct <= 20 ||
      chatRemainingPct <= 20
    ) {
      warningLevel = 'elevated';
    }

    const { resetsAtIso, resetsAtPt, resetCountdownSec } =
      getNextPacificMidnight(now);

    return {
      datePt: this.currentDatePt,
      resetsAtIso,
      resetsAtPt,
      resetCountdownSec,
      triageModel: this.triageModel,
      chatModel: this.chatModel,
      triageUsedToday,
      triageCapDaily: this.dailyCapTriage,
      chatUsedToday,
      chatCapDaily: this.dailyCapChat,
      totalUsedToday,
      totalCapDaily,
      rpmUsedLastMinute,
      maxRpm: this.maxRpm,
      triageRemainingPct,
      chatRemainingPct,
      chatPausedForTriageProtection,
      rateLimitErrorsToday,
      warningLevel,
      buckets: {
        triage: { ...this.bucketTotals.triage },
        anomaly_search: { ...this.bucketTotals.anomaly_search },
        chat: { ...this.bucketTotals.chat },
        discord_cmd: { ...this.bucketTotals.discord_cmd },
      },
      updatedAt: now.toISOString(),
    };
  }

  async getQuotaStatus(now: Date = new Date()): Promise<GeminiQuotaExtendedStatus> {
    await this.hydrateFromStorage(now);
    return this.getStatus(now);
  }

  canExecute(bucket: GeminiQuotaBucket, now: Date = new Date()): QuotaCheckResult {
    const status = this.getStatus(now);
    const model = this.getModelForBucket(bucket);
    const isPriority = isTriagePriorityBucket(bucket);

    // 1. Daily RPD cap + 70/30 triage reservation check
    if (isPriority) {
      if (status.triageUsedToday >= status.triageCapDaily) {
        return {
          allowed: false,
          model,
          reason:
            'Daily Gemini free-tier triage cap reached. Heuristic safety net active until midnight PT.',
          retryAfterMs: status.resetCountdownSec * 1000,
          status,
        };
      }
    } else {
      if (status.chatPausedForTriageProtection) {
        return {
          allowed: false,
          model,
          reason:
            'Chat budget paused to preserve critical alert monitoring until midnight PT.',
          retryAfterMs: status.resetCountdownSec * 1000,
          status,
        };
      }
    }

    // 2. Sliding 60-second RPM check (interactive chat yields at 70% of maxRpm so triage always has burst headroom)
    const effectiveRpmCeiling = isPriority
      ? this.maxRpm
      : Math.max(1, Math.floor(this.maxRpm * 0.7));

    if (this.recentRequestTimestamps.length >= effectiveRpmCeiling) {
      const oldestInWindow = this.recentRequestTimestamps[0];
      const retryAfterMs = oldestInWindow
        ? Math.max(250, oldestInWindow.timestampMs + 60_000 - now.getTime())
        : 5000;
      return {
        allowed: false,
        model,
        reason: isPriority
          ? `Gemini free-tier RPM ceiling (${this.maxRpm}/min) reached.`
          : 'Interactive RPM throttled briefly to preserve critical triage headroom.',
        retryAfterMs,
        status,
      };
    }

    return {
      allowed: true,
      model,
      status,
    };
  }

  async checkAndConsume(
    bucket: GeminiQuotaBucket,
    options: {
      model?: string;
      promptTokens?: number;
      outputTokens?: number;
      requests?: number;
      now?: Date;
    } = {},
  ): Promise<QuotaCheckResult> {
    const now = options.now ?? new Date();
    await this.hydrateFromStorage(now);

    const check = this.canExecute(bucket, now);
    if (!check.allowed) {
      return check;
    }

    const updatedStatus = await this.recordUsage({
      bucket,
      model: options.model ?? check.model,
      requests: options.requests ?? 1,
      promptTokens: options.promptTokens ?? 0,
      outputTokens: options.outputTokens ?? 0,
      hadRateLimitError: false,
      now,
    });

    return {
      allowed: true,
      model: options.model ?? check.model,
      status: updatedStatus,
    };
  }

  async recordUsage(entry: {
    bucket: GeminiQuotaBucket;
    model?: string;
    requests?: number;
    promptTokens?: number;
    outputTokens?: number;
    hadRateLimitError?: boolean;
    now?: Date;
  }): Promise<GeminiQuotaExtendedStatus> {
    const now = entry.now ?? new Date();
    await this.hydrateFromStorage(now);

    const requests = Math.max(0, Math.round(entry.requests ?? 1));
    const promptTokens = Math.max(0, Math.round(entry.promptTokens ?? 0));
    const outputTokens = Math.max(0, Math.round(entry.outputTokens ?? 0));
    const hadRateLimitError = Boolean(entry.hadRateLimitError);
    const model = entry.model?.trim() || this.getModelForBucket(entry.bucket);

    const bucketStats = this.bucketTotals[entry.bucket];
    bucketStats.requests += requests;
    bucketStats.promptTokens += promptTokens;
    bucketStats.outputTokens += outputTokens;
    if (hadRateLimitError) {
      bucketStats.rateLimitErrors += 1;
    }

    for (let i = 0; i < requests; i++) {
      this.recentRequestTimestamps.push({
        timestampMs: now.getTime(),
        bucket: entry.bucket,
      });
    }

    if (this.storage?.recordGeminiQuotaUsage) {
      try {
        await this.storage.recordGeminiQuotaUsage({
          datePt: this.currentDatePt,
          minuteBucket: getUtcMinuteBucket(now),
          bucket: entry.bucket,
          model,
          requests,
          promptTokens,
          outputTokens,
          hadRateLimitError,
          createdAt: now.toISOString(),
        });
      } catch {
        // Ignore persistence errors so runtime never crashes
      }
    }

    const status = this.getStatus(now);
    this.broadcastQuotaUpdate(status);
    return status;
  }

  async recordRateLimitError(
    bucket: GeminiQuotaBucket,
    model?: string,
    now: Date = new Date(),
  ): Promise<GeminiQuotaExtendedStatus> {
    return this.recordUsage({
      bucket,
      model,
      requests: 0,
      promptTokens: 0,
      outputTokens: 0,
      hadRateLimitError: true,
      now,
    });
  }

  private broadcastQuotaUpdate(status: GeminiQuotaStatus): void {
    if (!this.realtime) return;
    try {
      this.realtime.broadcast({
        type: 'quota_update',
        timestamp: status.updatedAt,
        data: status,
      });
    } catch {
      // Ignore broadcast errors
    }
  }
}

export function createGeminiQuotaGovernor(
  options?: GeminiQuotaGovernorOptions,
): GeminiQuotaGovernor {
  return new GeminiQuotaGovernor(options);
}
