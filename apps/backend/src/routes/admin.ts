import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import type {
  ActivityEventType,
  AdminActivityLogsResponse,
  AdminUsersResponse,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import type { StorageAdapter } from '../types/container.js';
import { getRequestClientIp } from '../utils/security.js';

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
}

export function createAdminRouter(deps: AdminRouterDeps): Router {
  const router = Router();
  const { storage, config, realtimeHub } = deps;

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

  return router;
}
