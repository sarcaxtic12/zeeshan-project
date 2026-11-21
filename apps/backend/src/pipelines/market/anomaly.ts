import crypto from 'node:crypto';
import {
  evaluatePriceAnomaly,
  normalizeTickerSymbol,
  type PriceAnomalyEvent,
  type Quote,
} from '@meridian/shared';

interface QuoteSample {
  timestampMs: number;
  priceUsd: number;
  volume: number;
  avgVolume?: number;
}

interface AnomalyCooldownState {
  triggeredAtMs: number;
  pctMoveAtTrigger: number;
}

export interface AnomalyDetectorOptions {
  windowMinutes?: number;
  cooldownMinutes?: number;
  defaultPctThreshold?: number;
  defaultRelVolThreshold?: number;
}

/**
 * Rolling 15-minute intraday price & relative-volume anomaly detector.
 * Powers Vector E of the Meridian V2 Critical News Sentinel.
 */
export class AnomalyDetector {
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly defaultPctThreshold: number;
  private readonly defaultRelVolThreshold: number;
  private readonly historyBySymbol = new Map<string, QuoteSample[]>();
  private readonly recentMovesBySymbol = new Map<string, number[]>();
  private readonly cooldownBySymbol = new Map<string, AnomalyCooldownState>();

  constructor(options?: AnomalyDetectorOptions) {
    const windowMinutes = options?.windowMinutes ?? 15;
    this.windowMs = Math.max(1, windowMinutes) * 60_000;
    this.cooldownMs = Math.max(1, options?.cooldownMinutes ?? 30) * 60_000;
    this.defaultPctThreshold = options?.defaultPctThreshold ?? 2.5;
    this.defaultRelVolThreshold = options?.defaultRelVolThreshold ?? 3.0;
  }

  ingestQuotes(
    quotes: readonly Quote[],
    thresholds?: {
      pctThreshold?: number;
      relVolThreshold?: number;
      nowMs?: number;
    },
  ): PriceAnomalyEvent[] {
    const nowMs = thresholds?.nowMs ?? Date.now();
    const pctThreshold =
      thresholds?.pctThreshold ?? this.defaultPctThreshold;
    const relVolThreshold =
      thresholds?.relVolThreshold ?? this.defaultRelVolThreshold;
    const windowMinutes = Math.round(this.windowMs / 60_000);
    const events: PriceAnomalyEvent[] = [];

    for (const q of quotes) {
      if (
        !Number.isFinite(q.priceUsd) ||
        q.priceUsd <= 0 ||
        q.isStale ||
        q.provenance === 'unavailable'
      ) {
        continue;
      }

      const symbol = normalizeTickerSymbol(q.symbol);
      let samples = this.historyBySymbol.get(symbol);
      if (!samples) {
        samples = [];
        this.historyBySymbol.set(symbol, samples);
      }

      // Prune samples older than rolling window
      const cutoffMs = nowMs - this.windowMs;
      while (samples.length > 0 && samples[0].timestampMs < cutoffMs) {
        samples.shift();
      }

      samples.push({
        timestampMs: nowMs,
        priceUsd: q.priceUsd,
        volume: q.volume,
        avgVolume: q.avgVolume,
      });

      const anchor = samples[0];
      const baselineStartPrice =
        samples.length >= 2
          ? anchor.priceUsd
          : q.previousCloseUsd > 0
            ? q.previousCloseUsd
            : q.priceUsd;

      let recentMoves = this.recentMovesBySymbol.get(symbol);
      if (!recentMoves) {
        recentMoves = [];
        this.recentMovesBySymbol.set(symbol, recentMoves);
      }

      const evalResult = evaluatePriceAnomaly({
        priceStartUsd: baselineStartPrice,
        priceCurrentUsd: q.priceUsd,
        currentVolume: q.volume,
        averageVolume: q.avgVolume ?? anchor.avgVolume ?? 0,
        recentPctMoves: recentMoves,
        pctThreshold,
        relVolThreshold,
      });

      recentMoves.push(evalResult.pctMove);
      if (recentMoves.length > 30) {
        recentMoves.shift();
      }

      if (!evalResult.isAnomaly || !evalResult.triggeredBy) {
        continue;
      }

      // Check per-symbol cooldown (allow re-trigger only if move expanded by >= 1.5% more)
      const lastTrigger = this.cooldownBySymbol.get(symbol);
      if (lastTrigger && nowMs - lastTrigger.triggeredAtMs < this.cooldownMs) {
        const additionalMove =
          Math.abs(evalResult.pctMove) -
          Math.abs(lastTrigger.pctMoveAtTrigger);
        if (additionalMove < 1.5) {
          continue;
        }
      }

      this.cooldownBySymbol.set(symbol, {
        triggeredAtMs: nowMs,
        pctMoveAtTrigger: evalResult.pctMove,
      });

      const nowIso = new Date(nowMs).toISOString();
      events.push({
        id: `anom-${symbol.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}`,
        symbol,
        windowMinutes,
        priceStartUsd: baselineStartPrice,
        priceCurrentUsd: q.priceUsd,
        pctMove: evalResult.pctMove,
        relativeVolume: evalResult.relativeVolume,
        zScore: evalResult.zScore,
        direction: evalResult.direction,
        triggeredBy: evalResult.triggeredBy,
        detectedAt: nowIso,
        asOf: q.asOf || q.updatedAt || nowIso,
        provenance: q.provenance ?? 'live',
      });
    }

    return events;
  }

  reset(): void {
    this.historyBySymbol.clear();
    this.recentMovesBySymbol.clear();
    this.cooldownBySymbol.clear();
  }
}
