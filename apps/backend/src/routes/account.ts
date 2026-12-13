import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import {
  AccountImportRequestSchema,
  DEFAULT_APP_SETTINGS,
  type AccountExportV1,
} from '@meridian/shared';
import type { AppConfig } from '../config.js';
import { DEFAULT_USER_ID } from '../storage/db.js';
import type { StorageAdapter } from '../types/container.js';
import { buildAccountCsvExport } from '../utils/csvExport.js';
import {
  canonicalizeUsername,
  validateAndCanonicalizeUsername,
} from '../utils/precis.js';
import {
  getRequestClientIp,
  isConfiguredAdminUsername,
} from '../utils/security.js';
import { clearSessionCookie, extractIpPrefix } from './auth.js';

const STEP_UP_MAX_AGE_MS = 10 * 60 * 1000;

const ChangeUsernameBodySchema = z.object({
  username: z.string().trim().min(1).max(64),
});

const DeleteAccountBodySchema = z.object({
  confirmUsername: z.string().trim().min(1).max(64),
});

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export interface AccountRouterDeps {
  storage: StorageAdapter;
  config: AppConfig;
  realtimeHub?: {
    disconnectUser(userId: string): number;
    disconnectSession(tokenHash: string): number;
  };
}

export function createAccountRouter(deps: AccountRouterDeps): Router {
  const router = Router();
  const { storage, config, realtimeHub } = deps;

  function requireAuthenticatedSession(
    req: Request,
    res: Response,
  ): { userId: string; username: string; tokenHash: string } | null {
    if (
      !req.user ||
      !req.sessionTokenHash ||
      req.user.id === DEFAULT_USER_ID
    ) {
      res.status(401).json({
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
      });
      return null;
    }
    return {
      userId: req.user.id,
      username: req.user.username,
      tokenHash: req.sessionTokenHash,
    };
  }

  async function requireFreshStepUp(
    tokenHash: string,
    res: Response,
  ): Promise<boolean> {
    const meta = await storage.getSessionMeta?.(tokenHash);
    if (!meta) {
      res.status(401).json({
        error: 'Your session expired. Please sign in again.',
        code: 'AUTH_REQUIRED',
      });
      return false;
    }
    const reauthMs = Date.parse(meta.lastReauthAt);
    if (!Number.isFinite(reauthMs) || Date.now() - reauthMs > STEP_UP_MAX_AGE_MS) {
      res.status(403).json({
        error: 'Please re-authenticate before performing this sensitive action.',
        code: 'STEP_UP_REQUIRED',
      });
      return false;
    }
    return true;
  }

  // PATCH /api/account/username (AC-02 / AC-03)
  router.patch(
    '/account/username',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      const parsed = ChangeUsernameBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid username payload.',
          code: 'INVALID_USERNAME',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const validated = validateAndCanonicalizeUsername(parsed.data.username);
      if (!validated.ok) {
        res.status(400).json({
          error: validated.message,
          code: validated.code,
        });
        return;
      }

      if (
        isConfiguredAdminUsername(validated.display, config) &&
        canonicalizeUsername(session.username) !== validated.canonical
      ) {
        res.status(409).json({
          error: 'That username is already taken.',
          code: 'USERNAME_TAKEN',
        });
        return;
      }

      const result = await storage.changeUsername?.({
        userId: session.userId,
        newDisplay: validated.display,
        newCanonical: validated.canonical,
        ipPrefix: extractIpPrefix(req),
      });
      if (!result) {
        res.status(501).json({ error: 'Username changes are not supported.' });
        return;
      }

      if (!result.ok) {
        const statusCode =
          result.code === 'RENAME_COOLDOWN'
            ? 429
            : result.code === 'USERNAME_TAKEN'
              ? 409
              : result.code === 'RESERVED_USERNAME'
                ? 400
                : 404;
        res.status(statusCode).json({
          error: result.message,
          code: result.code,
          ...(result.nextAllowedAt ? { nextAllowedAt: result.nextAllowedAt } : {}),
        });
        return;
      }

      await storage
        .recordActivityLog({
          eventType: 'username_changed',
          userId: session.userId,
          username: result.user.username,
          ip: getRequestClientIp(req),
          route: 'PATCH /api/account/username',
          statusCode: 200,
          metadata: { previousUsername: result.previousUsername },
        })
        .catch(() => {
          // Non-fatal activity log failure
        });

      res.status(200).json({ user: result.user });
    }),
  );

  // GET /api/sessions (AC-05)
  router.get(
    '/sessions',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      const sessions =
        (await storage.listUserSessions?.(session.userId, session.tokenHash)) ??
        [];
      res.status(200).json({ sessions });
    }),
  );

  // DELETE /api/sessions/:publicId (AC-05 / AC-06)
  router.delete(
    '/sessions/:publicId',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      const publicId = req.params.publicId?.trim() ?? '';
      if (!/^[a-f0-9]{16,64}$/i.test(publicId)) {
        res.status(404).json({
          error: 'Session not found.',
          code: 'SESSION_NOT_FOUND',
        });
        return;
      }

      const result = await storage.revokeSessionByPublicId?.(
        session.userId,
        publicId,
      );
      if (!result?.revoked || !result.tokenHash) {
        res.status(404).json({
          error: 'Session not found.',
          code: 'SESSION_NOT_FOUND',
        });
        return;
      }

      realtimeHub?.disconnectSession(result.tokenHash);
      if (result.tokenHash === session.tokenHash) {
        clearSessionCookie(req, res);
        res.setHeader('Clear-Site-Data', '"cache", "cookies"');
      }

      await storage
        .recordActivityLog({
          eventType: 'session_revoked',
          userId: session.userId,
          username: session.username,
          ip: getRequestClientIp(req),
          route: 'DELETE /api/sessions/:publicId',
          statusCode: 200,
          metadata: { publicId },
        })
        .catch(() => {
          // Non-fatal activity log failure
        });

      res.status(200).json({ ok: true, revokedPublicId: publicId });
    }),
  );

  // POST /api/sessions/revoke-others (AC-05 / AC-06 — step-up gated)
  router.post(
    '/sessions/revoke-others',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      const stepUpOk = await requireFreshStepUp(session.tokenHash, res);
      if (!stepUpOk) return;

      const result = await storage.revokeOtherSessions?.(
        session.userId,
        session.tokenHash,
      );
      const hashes = result?.revokedTokenHashes ?? [];
      for (const hash of hashes) {
        realtimeHub?.disconnectSession(hash);
      }

      await storage
        .recordActivityLog({
          eventType: 'sessions_revoked_others',
          userId: session.userId,
          username: session.username,
          ip: getRequestClientIp(req),
          route: 'POST /api/sessions/revoke-others',
          statusCode: 200,
          metadata: { revokedCount: hashes.length },
        })
        .catch(() => {
          // Non-fatal activity log failure
        });

      res.status(200).json({ ok: true, revokedCount: hashes.length });
    }),
  );

  // DELETE /api/account (AC-08 — step-up + typed confirmation + atomic cascade)
  router.delete(
    '/account',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      if (
        req.user?.role === 'admin' ||
        isConfiguredAdminUsername(session.username, config)
      ) {
        res.status(403).json({
          error: 'Admin accounts cannot be self-deleted.',
          code: 'ADMIN_DELETE_FORBIDDEN',
        });
        return;
      }

      const stepUpOk = await requireFreshStepUp(session.tokenHash, res);
      if (!stepUpOk) return;

      const parsed = DeleteAccountBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Please type your username to confirm account deletion.',
          code: 'CONFIRMATION_REQUIRED',
        });
        return;
      }

      const providedCanonical = canonicalizeUsername(parsed.data.confirmUsername);
      const actualCanonical = canonicalizeUsername(session.username);
      if (!providedCanonical || providedCanonical !== actualCanonical) {
        res.status(400).json({
          error: 'Confirmation username does not match your account.',
          code: 'CONFIRMATION_MISMATCH',
        });
        return;
      }

      const deleted = await storage.deleteUserSelfService?.(
        session.userId,
        extractIpPrefix(req),
      );
      if (!deleted?.deleted) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      realtimeHub?.disconnectUser(session.userId);
      clearSessionCookie(req, res);
      res.setHeader('Clear-Site-Data', '"cache", "cookies"');

      await storage
        .recordActivityLog({
          eventType: 'account_deleted',
          userId: session.userId,
          username: session.username,
          ip: getRequestClientIp(req),
          route: 'DELETE /api/account',
          statusCode: 200,
        })
        .catch(() => {
          // Non-fatal activity log failure
        });

      res.status(200).json({ ok: true, deletedUserId: session.userId });
    }),
  );

  // GET /api/account/export.json (AC-09)
  router.get(
    '/account/export.json',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      const [settings, watchlist, portfolio, watchTopics, alertRules] =
        await Promise.all([
          storage.getAppSettings(session.userId),
          storage.getWatchlist(session.userId),
          storage.getPortfolioPositions(session.userId),
          storage.getCustomWatchTopics(session.userId),
          storage.getAlertRules(undefined, session.userId),
        ]);

      const exportDoc: AccountExportV1 = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        username: session.username,
        settings: {
          theme: settings.theme,
          customTheme: settings.customTheme ?? null,
          contrastLevel: settings.contrastLevel ?? 'standard',
          colorblindPalette: settings.colorblindPalette ?? 'default',
          density: settings.density ?? 'comfortable',
          reducedMotionOverride: Boolean(settings.reducedMotionOverride),
          primaryCurrency: settings.primaryCurrency,
          defaultChartRange: settings.defaultChartRange,
          alertMinTier:
            settings.alertMinTier ??
            DEFAULT_APP_SETTINGS.alertMinTier ??
            'corroborated',
          quietHoursEnabled: settings.quietHoursEnabled,
          quietHoursStartEt: settings.quietHoursStartEt,
          quietHoursEndEt: settings.quietHoursEndEt,
          quietHoursAllowCritical: settings.quietHoursAllowCritical,
        },
        watchlist,
        portfolio,
        watchTopics,
        alertRules,
      };

      res.setHeader(
        'Content-Disposition',
        'attachment; filename="meridian-account-export-v1.json"',
      );
      res.status(200).json(exportDoc);
    }),
  );

  // GET /api/account/export.csv (AC-09 — RFC 4180 + OWASP WSTG formula neutralization)
  router.get(
    '/account/export.csv',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      const [watchlist, portfolio, watchTopics, alertRules] = await Promise.all([
        storage.getWatchlist(session.userId),
        storage.getPortfolioPositions(session.userId),
        storage.getCustomWatchTopics(session.userId),
        storage.getAlertRules(undefined, session.userId),
      ]);

      const csv = buildAccountCsvExport({
        watchlist,
        portfolio,
        watchTopics,
        alertRules,
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="meridian-account-export.csv"',
      );
      res.status(200).send(csv);
    }),
  );

  // POST /api/account/import (AC-09 — Zod 4 discriminated union + dryRun + idempotent upserts)
  router.post(
    '/account/import',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const session = requireAuthenticatedSession(req, res);
      if (!session) return;

      const parsed = AccountImportRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid account import payload.',
          code: 'INVALID_IMPORT_PAYLOAD',
          details: z.flattenError(parsed.error),
        });
        return;
      }

      const summary = await storage.importAccountData?.(
        session.userId,
        parsed.data.payload as AccountExportV1,
        parsed.data.dryRun,
      );
      if (!summary) {
        res.status(501).json({ error: 'Account import is not supported.' });
        return;
      }

      if (!parsed.data.dryRun) {
        await storage
          .recordActivityLog({
            eventType: 'account_imported',
            userId: session.userId,
            username: session.username,
            ip: getRequestClientIp(req),
            route: 'POST /api/account/import',
            statusCode: 200,
            metadata: {
              addedWatchlist: summary.addedWatchlist,
              addedPositions: summary.addedPositions,
              addedTopics: summary.addedTopics,
              addedAlertRules: summary.addedAlertRules,
            },
          })
          .catch(() => {
            // Non-fatal activity log failure
          });
      }

      res.status(200).json({ summary });
    }),
  );

  return router;
}
