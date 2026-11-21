import {
  getMarketStatus,
  type MarketStatusInfo,
  type ServerHealthMetrics,
} from '@meridian/shared';
import type { EmbedBuilder } from 'discord.js';
import { buildServerHealthEmbed } from './embeds.js';

export const WATCHDOG_RAM_LIMIT_BYTES = 350 * 1024 * 1024; // 350 MB (matches systemd MemoryMax=350M)
export const WATCHDOG_RAM_SUSTAINED_MS = 5 * 60 * 1000; // 5 minutes sustained
export const WATCHDOG_FEED_STALE_MS = 20 * 60 * 1000; // 20 minutes during active market hours
export const WATCHDOG_QUOTA_WARN_RATIO = 0.8; // 80% daily quota warning
export const WATCHDOG_ALERT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes between identical watchdog alerts

export interface DiscordWatchdogDeps {
  getServerHealth(): Promise<ServerHealthMetrics>;
  getMarketStatusInfo?(): MarketStatusInfo;
  sendHealthEmbed(embed: EmbedBuilder): Promise<{
    sent: boolean;
    channelId?: string;
    messageId?: string;
  }>;
  checkIntervalMs?: number;
}

/**
 * Broken-Laptop Health Watchdog (`apps/backend/src/discord/watchdog.ts`)
 *
 * - Posts a single clean startup status embed to `#server-health`.
 * - Tracks RAM RSS (`>350 MB` sustained for 5m), feed staleness (`>20m` during
 *   active market hours), and Gemini Free-Tier Quota (`>=80%` used).
 * - Only pings `#server-health` on genuine problems (never spams daily OKs).
 */
export class DiscordWatchdog {
  private readonly deps: DiscordWatchdogDeps;
  private timer: ReturnType<typeof setInterval> | null = null;
  private highRamSinceMs: number | null = null;
  private lastQuotaWarnDatePt: string | null = null;
  private readonly lastAlertAtByKey = new Map<string, number>();

  constructor(deps: DiscordWatchdogDeps) {
    this.deps = deps;
  }

  public start(): void {
    if (this.timer) return;
    const intervalMs = this.deps.checkIntervalMs ?? 60_000;
    this.timer = setInterval(() => {
      void this.evaluateHealth().catch((err) => {
        console.error('[discord:watchdog] Health check error:', err);
      });
    }, intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async notifyStartup(): Promise<{
    sent: boolean;
    channelId?: string;
    messageId?: string;
  }> {
    const health = await this.deps.getServerHealth();
    const embed = buildServerHealthEmbed({
      health,
      isStartup: true,
    });
    return this.deps.sendHealthEmbed(embed);
  }

  /**
   * Evaluates current server health metrics and returns any newly triggered
   * problem reasons. Dispatches a warning embed to `#server-health` only when
   * at least one problem is active and outside its cooldown window.
   */
  public async evaluateHealth(nowMs = Date.now()): Promise<{
    reasons: string[];
    notified: boolean;
  }> {
    const health = await this.deps.getServerHealth();
    const marketStatus =
      this.deps.getMarketStatusInfo?.() ?? getMarketStatus(new Date(nowMs));

    const candidateAlerts: Array<{ key: string; message: string }> = [];

    // 1. Sustained RAM > 350 MB for >= 5 minutes
    if (health.memoryRssBytes > WATCHDOG_RAM_LIMIT_BYTES) {
      if (this.highRamSinceMs === null) {
        this.highRamSinceMs = nowMs;
      }
      const sustainedMs = nowMs - this.highRamSinceMs;
      if (sustainedMs >= WATCHDOG_RAM_SUSTAINED_MS) {
        const rssMb = (health.memoryRssBytes / (1024 * 1024)).toFixed(1);
        candidateAlerts.push({
          key: 'high_ram',
          message: `Node RAM RSS is ${rssMb} MB (exceeding 350 MB Ubuntu coexistence ceiling for ${Math.round(sustainedMs / 60_000)}m).`,
        });
      }
    } else {
      this.highRamSinceMs = null;
    }

    // 2. Feed staleness (>20 minutes without quote or news success during active market hours)
    if (marketStatus.session === 'open' && marketStatus.isTradingDay) {
      for (const feed of health.feeds) {
        const isCriticalStream =
          feed.name === 'yahoo' ||
          feed.name === 'quotes' ||
          feed.name === 'rss' ||
          feed.name === 'news';
        if (!isCriticalStream) continue;

        if (!feed.lastSuccessAt) {
          if (health.uptimeSec * 1000 > WATCHDOG_FEED_STALE_MS) {
            candidateAlerts.push({
              key: `stale_feed:${feed.name}`,
              message: `No successful ${feed.name} fetch since startup (${Math.round(health.uptimeSec / 60)}m elapsed during active market hours).`,
            });
          }
          continue;
        }

        const ageMs = nowMs - Date.parse(feed.lastSuccessAt);
        if (Number.isFinite(ageMs) && ageMs > WATCHDOG_FEED_STALE_MS) {
          candidateAlerts.push({
            key: `stale_feed:${feed.name}`,
            message: `Feed "${feed.name}" has not succeeded for ${Math.round(ageMs / 60_000)} minutes during active market hours (check Wi-Fi or upstream rate limit).`,
          });
        }
      }
    }

    // 3. Gemini Free-Tier Quota >= 80% used (warn once per Pacific Time date)
    const triageRatio =
      health.quota.triageCapDaily > 0
        ? health.quota.triageUsedToday / health.quota.triageCapDaily
        : 0;
    const totalRatio =
      health.quota.totalCapDaily > 0
        ? health.quota.totalUsedToday / health.quota.totalCapDaily
        : 0;

    if (
      (triageRatio >= WATCHDOG_QUOTA_WARN_RATIO ||
        totalRatio >= WATCHDOG_QUOTA_WARN_RATIO) &&
      this.lastQuotaWarnDatePt !== health.quota.datePt
    ) {
      this.lastQuotaWarnDatePt = health.quota.datePt;
      candidateAlerts.push({
        key: `quota_80:${health.quota.datePt}`,
        message: `Gemini Free-Tier daily quota reached ${Math.round(Math.max(triageRatio, totalRatio) * 100)}% (${health.quota.totalUsedToday}/${health.quota.totalCapDaily} RPD for ${health.quota.datePt} PT). Stage-1 heuristic fallback is armed if needed.`,
      });
    }

    // Filter by per-alert cooldown
    const actionableReasons: string[] = [];
    for (const item of candidateAlerts) {
      const lastSent = this.lastAlertAtByKey.get(item.key) ?? 0;
      if (nowMs - lastSent >= WATCHDOG_ALERT_COOLDOWN_MS) {
        this.lastAlertAtByKey.set(item.key, nowMs);
        actionableReasons.push(item.message);
      }
    }

    if (actionableReasons.length === 0) {
      return { reasons: [], notified: false };
    }

    const embed = buildServerHealthEmbed({
      health,
      alertReasons: actionableReasons,
    });
    const res = await this.deps.sendHealthEmbed(embed);
    return { reasons: actionableReasons, notified: res.sent };
  }

  public async reportRuntimeIssue(
    reason: string,
    key = 'runtime_error',
    nowMs = Date.now(),
  ): Promise<boolean> {
    const lastSent = this.lastAlertAtByKey.get(key) ?? 0;
    if (nowMs - lastSent < WATCHDOG_ALERT_COOLDOWN_MS) {
      return false;
    }
    this.lastAlertAtByKey.set(key, nowMs);
    const health = await this.deps.getServerHealth();
    const embed = buildServerHealthEmbed({
      health,
      alertReasons: [reason],
    });
    const res = await this.deps.sendHealthEmbed(embed);
    return res.sent;
  }
}

export function createDiscordWatchdog(
  deps: DiscordWatchdogDeps,
): DiscordWatchdog {
  return new DiscordWatchdog(deps);
}
