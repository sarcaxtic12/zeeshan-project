import path from 'node:path';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import type {
  ActivityEventType,
  AdminActivityLogsResponse,
  AdminHostHealthResponse,
  AdminUsersResponse,
  ServerHealthMetrics,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import type { HostHealthService } from '../services/hostHealthService.js';
import type { StorageAdapter } from '../types/container.js';
import { getRequestClientIp } from '../utils/security.js';

const fanSpeedSchema = z.object({
  level: z.enum(['auto', 'off', 'low', 'medium', 'high']),
});

const serviceControlSchema = z.object({
  unit: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9@_.-]+\.service$/),
  action: z.enum(['restart', 'stop', 'kill']),
});

const restartSchema = z.object({
  confirm: z.literal('RESTART'),
});

const rebootSchema = z.object({
  confirm: z.literal('REBOOT'),
});

const shutdownSchema = z.object({
  confirm: z.literal('SHUTDOWN'),
});

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

function recordAdminActivitySafe(
  storage: StorageAdapter,
  req: Request,
  eventType: ActivityEventType,
  statusCode: number,
  metadata?: Record<string, unknown>,
): void {
  void storage
    .recordActivityLog({
      eventType,
      userId: req.user?.id ?? null,
      username: req.user?.username ?? null,
      ip: getRequestClientIp(req),
      route: `${req.method} ${req.originalUrl || req.path}`,
      statusCode,
      metadata,
    })
    .catch(() => {
      // Non-fatal
    });
}

export interface AdminRouterDeps {
  storage: StorageAdapter;
  config: AppConfig;
  realtimeHub?: { disconnectUser(userId: string): number };
  hostHealth?: HostHealthService;
  getServerHealth?: () => Promise<ServerHealthMetrics>;
  onBackupCreated?: (info: { filename: string; sizeBytes: number }) => Promise<unknown>;
}

export function createAdminRouter(deps: AdminRouterDeps): Router {
  const router = Router();
  const {
    storage,
    config,
    realtimeHub,
    hostHealth,
    getServerHealth,
    onBackupCreated,
  } = deps;

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Require an authenticated, approved administrator on every /api/admin/* route
  router.use((req, res, next) => {
    if (!req.user) {
      res.status(401).json({
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    if (req.user.role !== 'admin' || req.user.status !== 'approved') {
      res.status(403).json({
        error: 'Administrator privileges required.',
        code: 'ADMIN_REQUIRED',
      });
      return;
    }
    next();
  });

  // GET /api/admin/users
  router.get(
    '/users',
    asyncHandler(async (_req, res) => {
      const users = await storage.listUsersWithSessionCounts();
      const pendingCount = users.filter((u) => u.status === 'pending').length;
      const payload: AdminUsersResponse = {
        users,
        pendingCount,
        maxPendingUsers: config.maxPendingUsers,
      };
      res.json(payload);
    }),
  );

  // POST /api/admin/users/:id/approve
  router.post(
    '/users/:id/approve',
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid user id', code: 'INVALID_USER_ID' });
        return;
      }

      const target = await storage.getUserById(id);
      if (!target) {
        res.status(404).json({ error: 'User not found.', code: 'USER_NOT_FOUND' });
        return;
      }

      const updated = await storage.updateUserStatus(id, 'approved');
      recordAdminActivitySafe(storage, req, 'admin_approve', 200, {
        targetUserId: id,
        targetUsername: target.username,
      });

      res.json({ ok: true, user: updated ?? target });
    }),
  );

  // POST /api/admin/users/:id/suspend
  router.post(
    '/users/:id/suspend',
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid user id', code: 'INVALID_USER_ID' });
        return;
      }

      if (id === req.user?.id) {
        res.status(400).json({
          error: 'You cannot suspend your own administrator account.',
          code: 'CANNOT_MODIFY_SELF',
        });
        return;
      }

      const target = await storage.getUserById(id);
      if (!target) {
        res.status(404).json({ error: 'User not found.', code: 'USER_NOT_FOUND' });
        return;
      }

      const updated = await storage.updateUserStatus(id, 'suspended');
      const revokedSessions = await storage.deleteUserSessions(id);
      realtimeHub?.disconnectUser(id);
      recordAdminActivitySafe(storage, req, 'admin_suspend', 200, {
        targetUserId: id,
        targetUsername: target.username,
        revokedSessions,
      });

      res.json({
        ok: true,
        user: updated ?? target,
        revokedSessions,
      });
    }),
  );

  // POST /api/admin/users/:id/force-logout
  router.post(
    '/users/:id/force-logout',
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid user id', code: 'INVALID_USER_ID' });
        return;
      }

      if (id === req.user?.id) {
        res.status(400).json({
          error: 'You cannot force-logout your own administrator account.',
          code: 'CANNOT_MODIFY_SELF',
        });
        return;
      }

      const target = await storage.getUserById(id);
      if (!target) {
        res.status(404).json({ error: 'User not found.', code: 'USER_NOT_FOUND' });
        return;
      }

      const revokedSessions = await storage.deleteUserSessions(id);
      realtimeHub?.disconnectUser(id);
      recordAdminActivitySafe(storage, req, 'admin_force_logout', 200, {
        targetUserId: id,
        targetUsername: target.username,
        revokedSessions,
      });

      res.json({
        ok: true,
        revokedSessions,
      });
    }),
  );

  // DELETE /api/admin/users/:id
  router.delete(
    '/users/:id',
    asyncHandler(async (req, res) => {
      const id = req.params.id?.trim();
      if (!id) {
        res.status(400).json({ error: 'Invalid user id', code: 'INVALID_USER_ID' });
        return;
      }

      if (id === req.user?.id) {
        res.status(400).json({
          error: 'You cannot delete your own administrator account.',
          code: 'CANNOT_MODIFY_SELF',
        });
        return;
      }

      const target = await storage.getUserById(id);
      if (!target) {
        res.status(404).json({ error: 'User not found.', code: 'USER_NOT_FOUND' });
        return;
      }

      await storage.deleteUserAndData(id);
      realtimeHub?.disconnectUser(id);
      recordAdminActivitySafe(storage, req, 'admin_delete_user', 200, {
        targetUserId: id,
        targetUsername: target.username,
      });

      res.json({
        ok: true,
        deletedUserId: id,
      });
    }),
  );

  // GET /api/admin/logs
  router.get(
    '/logs',
    asyncHandler(async (req, res) => {
      const eventType =
        typeof req.query.eventType === 'string' && req.query.eventType.trim()
          ? req.query.eventType.trim()
          : undefined;
      const username =
        typeof req.query.username === 'string' && req.query.username.trim()
          ? req.query.username.trim()
          : undefined;
      const rawLimit =
        typeof req.query.limit === 'string'
          ? Number.parseInt(req.query.limit, 10)
          : 50;
      const rawOffset =
        typeof req.query.offset === 'string'
          ? Number.parseInt(req.query.offset, 10)
          : 0;

      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(rawLimit, 200))
        : 50;
      const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;

      const { logs, total } = await storage.listActivityLogs({
        eventType,
        username,
        limit,
        offset,
      });

      const payload: AdminActivityLogsResponse = {
        logs,
        total,
        retentionDays: config.activityLogRetentionDays,
        maxRows: config.activityLogMaxRows,
      };
      res.json(payload);
    }),
  );

  // GET /api/admin/server/health — Live host hardware, services, processes & Meridian health
  router.get(
    '/server/health',
    asyncHandler(async (_req, res) => {
      if (!hostHealth || !getServerHealth) {
        res.status(503).json({
          error: 'Host health monitoring is not initialized.',
          code: 'HOST_HEALTH_UNAVAILABLE',
        });
        return;
      }

      const [appMetrics, hostSnap, svcData, topProcesses, capabilities, currentFanMode] =
        await Promise.all([
          getServerHealth(),
          hostHealth.collectHardwareSnapshot(),
          hostHealth.collectServices(),
          hostHealth.collectTopProcesses(15),
          hostHealth.checkCapabilities(),
          hostHealth.syncFanModeFromHelper(),
        ]);

      const payload: AdminHostHealthResponse = {
        app: appMetrics,
        host: hostSnap,
        averages24h: hostHealth.getAverages24h(),
        services: svcData.services,
        runningServicesCount: svcData.runningServicesCount,
        topProcesses,
        capabilities,
        currentFanMode,
        checkedAt: new Date().toISOString(),
      };
      res.json(payload);
    }),
  );

  // POST /api/admin/server/fan — Dell fan speed control via sandboxed host helper
  router.post(
    '/server/fan',
    asyncHandler(async (req, res) => {
      const parsed = fanSpeedSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid fan level. Allowed: auto, off, low, medium, high.',
          code: 'INVALID_FAN_LEVEL',
        });
        return;
      }
      if (!hostHealth) {
        res.status(503).json({
          error: 'Host control service is not available.',
          code: 'HOST_CONTROL_UNAVAILABLE',
        });
        return;
      }
      const result = await hostHealth.executeHostControl({
        action: 'fan',
        level: parsed.data.level,
      });
      recordAdminActivitySafe(
        storage,
        req,
        'admin_fan_speed',
        result.ok ? 200 : 503,
        { level: parsed.data.level, ok: result.ok },
      );
      res.status(result.ok ? 200 : 503).json(result);
    }),
  );

  // POST /api/admin/server/service — Restart / Stop / Kill allowed systemd service
  router.post(
    '/server/service',
    asyncHandler(async (req, res) => {
      const parsed = serviceControlSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Valid .service unit name and action (restart, stop, kill) required.',
          code: 'INVALID_SERVICE_ACTION',
        });
        return;
      }

      const normalizedBaseUnit = parsed.data.unit
        .trim()
        .replace(/\.service$/i, '')
        .split('@')[0]
        .toLowerCase();
      const PROTECTED_CRITICAL_UNITS = new Set([
        'sshd',
        'ssh',
        'pihole-ftl',
        'tailscaled',
        'meridian-host-helper',
        'networkmanager',
        'networking',
        'docker',
        'smbd',
      ]);
      if (
        PROTECTED_CRITICAL_UNITS.has(normalizedBaseUnit) ||
        normalizedBaseUnit.startsWith('systemd-')
      ) {
        recordAdminActivitySafe(storage, req, 'admin_service_control', 403, {
          unit: parsed.data.unit,
          op: parsed.data.action,
          ok: false,
          reason: 'PROTECTED_SERVICE_UNIT',
        });
        res.status(403).json({
          error: `Unit "${parsed.data.unit}" is a protected critical system service and cannot be modified.`,
          code: 'PROTECTED_SERVICE_UNIT',
        });
        return;
      }

      if (!hostHealth) {
        res.status(503).json({
          error: 'Host control service is not available.',
          code: 'HOST_CONTROL_UNAVAILABLE',
        });
        return;
      }
      const result = await hostHealth.executeHostControl({
        action: 'service_control',
        unit: parsed.data.unit,
        op: parsed.data.action,
      });
      recordAdminActivitySafe(
        storage,
        req,
        'admin_service_control',
        result.ok ? 200 : 503,
        { unit: parsed.data.unit, op: parsed.data.action, ok: result.ok },
      );
      res.status(result.ok ? 200 : 503).json(result);
    }),
  );

  // POST /api/admin/server/backup — Admin-only SQLite hot backup
  router.post(
    '/server/backup',
    asyncHandler(async (req, res) => {
      const backup = await storage.createHotBackup();
      const filename = path.basename(backup.filePath);
      if (onBackupCreated) {
        void onBackupCreated({ filename, sizeBytes: backup.sizeBytes }).catch(
          () => {},
        );
      }
      recordAdminActivitySafe(storage, req, 'admin_backup', 200, {
        filename,
        sizeBytes: backup.sizeBytes,
      });
      res.json({
        ok: true,
        filename,
        sizeBytes: backup.sizeBytes,
        createdAt: backup.createdAt,
      });
    }),
  );

  // POST /api/admin/server/restart-meridian
  router.post(
    '/server/restart-meridian',
    asyncHandler(async (req, res) => {
      const parsed = restartSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Confirmation string "RESTART" is required.',
          code: 'CONFIRMATION_REQUIRED',
        });
        return;
      }
      if (!hostHealth) {
        res.status(503).json({
          error: 'Host control service is not available.',
          code: 'HOST_CONTROL_UNAVAILABLE',
        });
        return;
      }
      const result = await hostHealth.executeHostControl({
        action: 'restart_meridian',
      });
      recordAdminActivitySafe(
        storage,
        req,
        'admin_service_restart',
        result.ok ? 200 : 503,
        { service: 'meridian.service', ok: result.ok },
      );
      res.status(result.ok ? 200 : 503).json(result);
    }),
  );

  // POST /api/admin/server/reboot
  router.post(
    '/server/reboot',
    asyncHandler(async (req, res) => {
      const parsed = rebootSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Confirmation string "REBOOT" is required.',
          code: 'CONFIRMATION_REQUIRED',
        });
        return;
      }
      if (!hostHealth) {
        res.status(503).json({
          error: 'Host control service is not available.',
          code: 'HOST_CONTROL_UNAVAILABLE',
        });
        return;
      }
      const result = await hostHealth.executeHostControl({ action: 'reboot' });
      recordAdminActivitySafe(
        storage,
        req,
        'admin_system_reboot',
        result.ok ? 200 : 503,
        { ok: result.ok },
      );
      res.status(result.ok ? 200 : 503).json(result);
    }),
  );

  // POST /api/admin/server/shutdown
  router.post(
    '/server/shutdown',
    asyncHandler(async (req, res) => {
      const parsed = shutdownSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Confirmation string "SHUTDOWN" is required.',
          code: 'CONFIRMATION_REQUIRED',
        });
        return;
      }
      if (!hostHealth) {
        res.status(503).json({
          error: 'Host control service is not available.',
          code: 'HOST_CONTROL_UNAVAILABLE',
        });
        return;
      }
      const result = await hostHealth.executeHostControl({ action: 'shutdown' });
      recordAdminActivitySafe(
        storage,
        req,
        'admin_system_shutdown',
        result.ok ? 200 : 503,
        { ok: result.ok },
      );
      res.status(result.ok ? 200 : 503).json(result);
    }),
  );

  return router;
}
