import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  APP_BUILD_SHA,
  APP_RELEASED_AT,
  APP_VERSION,
  type FeedFreshnessEntry,
  type GeminiQuotaStatus,
  type ServerHealthMetrics,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import { getNextPacificMidnight, getPacificDateString } from '../ai/quotaGovernor.js';
import type {
  DiscordBotService,
  OwnerStateService,
  QuotaGovernor,
  StorageAdapter,
} from '../types/container.js';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

async function measureEventLoopLagMs(): Promise<number> {
  const start = performance.now();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const elapsed = performance.now() - start;
  return Number(Math.max(0, elapsed).toFixed(2));
}

function buildFallbackQuotaStatus(config: AppConfig): GeminiQuotaStatus {
  const now = new Date();
  const nextMidnight = getNextPacificMidnight(now);
  const totalCap =
    config.gemini.dailyCapTriage + config.gemini.dailyCapChat;
  return {
    datePt: getPacificDateString(now),
    resetsAtIso: nextMidnight.resetsAtIso,
    resetCountdownSec: nextMidnight.resetCountdownSec,
    triageModel: config.gemini.triageModel,
    chatModel: config.gemini.chatModel,
    triageUsedToday: 0,
    triageCapDaily: config.gemini.dailyCapTriage,
    chatUsedToday: 0,
    chatCapDaily: config.gemini.dailyCapChat,
    totalUsedToday: 0,
    totalCapDaily: totalCap,
    rpmUsedLastMinute: 0,
    maxRpm: config.gemini.maxRpm,
    triageRemainingPct: 100,
    chatRemainingPct: 100,
    chatPausedForTriageProtection: false,
    rateLimitErrorsToday: 0,
    updatedAt: now.toISOString(),
  };
}

export interface ServerHealthDeps {
  config: AppConfig;
  storage: StorageAdapter;
  ownerState: OwnerStateService;
  quotaGovernor?: QuotaGovernor;
  discord?: DiscordBotService & {
    isEnabled?: () => boolean;
    sendBackupNotification?: (info: {
      filename: string;
      sizeBytes: number;
    }) => Promise<unknown>;
  };
  getFeedFreshness?: () => FeedFreshnessEntry[];
}

export async function collectServerHealthMetrics(
  deps: ServerHealthDeps,
): Promise<ServerHealthMetrics> {
  const [dbHealth, trackedSymbols, quota, eventLoopLagMs] = await Promise.all([
    deps.storage.healthCheck(),
    deps.ownerState.getActiveTrackedSymbols().catch(() => []),
    deps.quotaGovernor
      ? deps.quotaGovernor
          .getStatus()
          .catch(() => buildFallbackQuotaStatus(deps.config))
      : Promise.resolve(buildFallbackQuotaStatus(deps.config)),
    measureEventLoopLagMs(),
  ]);

  const mem = process.memoryUsage();
  const load = os.loadavg();
  const discordEnabled =
    typeof deps.discord?.isEnabled === 'function'
      ? deps.discord.isEnabled()
      : Boolean(deps.config.discord.botToken);
  const discordConnected = deps.discord ? deps.discord.isConnected() : false;
  const discordLatencyMs = deps.discord ? deps.discord.getLatencyMs() : null;

  return {
    ok: dbHealth.ok,
    appVersion: APP_VERSION,
    buildSha: APP_BUILD_SHA,
    releasedAt: APP_RELEASED_AT,
    uptimeSec: Math.round(process.uptime()),
    nodeVersion: process.version,
    memoryRssBytes: mem.rss,
    memoryHeapUsedBytes: mem.heapUsed,
    memoryHeapTotalBytes: mem.heapTotal,
    cpuLoadAvg1m: Number((load[0] ?? 0).toFixed(2)),
    eventLoopLagMs,
    dbOk: dbHealth.ok,
    dbSizeBytes: dbHealth.dbSizeBytes,
    lastBackupAt: dbHealth.lastBackupAt,
    lastBackupFile: dbHealth.lastBackupFile,
    discordEnabled,
    discordConnected,
    discordLatencyMs,
    trackedTickersCount: trackedSymbols.length,
    feeds: deps.getFeedFreshness ? deps.getFeedFreshness() : [],
    quota,
    checkedAt: new Date().toISOString(),
  };
}

export function createServerRouter(deps: ServerHealthDeps): Router {
  const router = Router();

  // GET /api/server/health -> ServerHealthMetrics
  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const metrics = await collectServerHealthMetrics(deps);
      res.status(metrics.ok ? 200 : 503).json(metrics);
    }),
  );

  // GET /api/server/quota -> GeminiQuotaStatus
  router.get(
    '/quota',
    asyncHandler(async (_req, res) => {
      const quota = deps.quotaGovernor
        ? await deps.quotaGovernor.getStatus()
        : buildFallbackQuotaStatus(deps.config);
      res.json(quota);
    }),
  );

  // POST /api/server/backup -> trigger atomic SQLite VACUUM INTO hot backup
  router.post(
    '/backup',
    asyncHandler(async (_req, res) => {
      const backup = await deps.storage.createHotBackup();
      const filename = path.basename(backup.filePath);

      if (deps.discord?.sendBackupNotification) {
        void deps.discord
          .sendBackupNotification({
            filename,
            sizeBytes: backup.sizeBytes,
          })
          .catch(() => {
            // Non-fatal
          });
      }

      res.json({
        ok: true,
        filename,
        path: backup.filePath,
        sizeBytes: backup.sizeBytes,
        createdAt: backup.createdAt,
      });
    }),
  );

  return router;
}
