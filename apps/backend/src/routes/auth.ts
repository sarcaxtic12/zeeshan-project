import crypto from 'node:crypto';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  isValidUsername,
  normalizeUsername,
  type ActivityEventType,
  type AuthSessionResponse,
  type UserAccount,
} from '@meridian/shared';
import { config as defaultConfig, type AppConfig } from '../config.js';
import type { StorageAdapter } from '../types/container.js';
import {
  classifyRequestOrigin,
  constantTimeSecretDummyCheck,
  getRateLimitClientKey,
  getRequestClientIp,
  isConfiguredAdminUsername,
  parseCookies,
  timingSafeSecretEquals,
} from '../utils/security.js';

export const SESSION_COOKIE_NAME = 'meridian_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

declare global {
  namespace Express {
    interface Request {
      user?: UserAccount | null;
      sessionTokenHash?: string | null;
      invalidSessionToken?: boolean;
      accessContext?: 'lan' | 'remote';
    }
  }
}

/**
 * Requires an authenticated, approved administrator (`401 AUTH_REQUIRED` if
 * unauthenticated, `403 ADMIN_REQUIRED` if non-admin or not approved).
 */
export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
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
}

/**
 * Allows either an authenticated, approved administrator OR an unauthenticated
 * direct-LAN owner caller (`accessContext === 'lan' && !req.user`), preserving
 * local owner/smoke compatibility while blocking all non-admin users (`403`)
 * and all unauthenticated remote callers (`401`).
 */
export function requireAdminOrDirectLanOwner(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (req.user) {
    if (req.user.role === 'admin' && req.user.status === 'approved') {
      next();
      return;
    }
    res.status(403).json({
      error: 'Administrator privileges required.',
      code: 'ADMIN_REQUIRED',
    });
    return;
  }

  const accessContext =
    req.accessContext ?? classifyRequestOrigin(req).accessContext;
  if (accessContext === 'lan') {
    next();
    return;
  }

  res.status(401).json({
    error: 'Authentication required.',
    code: 'AUTH_REQUIRED',
  });
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function isHttpsRequest(req: Request): boolean {
  return Boolean(req.secure);
}

function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
): void {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secureAttr}`,
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`,
  );
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

function recordAuthActivitySafe(
  storage: StorageAdapter,
  req: Request,
  eventType: ActivityEventType,
  statusCode: number,
  opts?: {
    userId?: string | null;
    username?: string | null;
    metadata?: Record<string, unknown>;
  },
): void {
  void storage
    .recordActivityLog({
      eventType,
      userId: opts?.userId !== undefined ? opts.userId : (req.user?.id ?? null),
      username:
        opts?.username !== undefined
          ? opts.username
          : (req.user?.username ?? null),
      ip: getRequestClientIp(req),
      route: `${req.method} ${req.originalUrl || req.path}`,
      statusCode,
      metadata: opts?.metadata,
    })
    .catch(() => {
      // Never block auth requests on activity log write failure
    });
}

export function createSessionMiddleware(storage: StorageAdapter) {
  return asyncHandler(
    async (req: Request, _res: Response, next: NextFunction) => {
      req.accessContext = classifyRequestOrigin(req).accessContext;
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
      const headerToken = req.header('x-meridian-session')?.trim();
      const rawToken = cookieToken || headerToken || '';

      if (!rawToken) {
        req.user = null;
        req.sessionTokenHash = null;
        req.invalidSessionToken = false;
        next();
        return;
      }

      const tokenHash = hashSessionToken(rawToken);
      const user = await storage.getSessionUser(tokenHash);
      if (user) {
        req.user = user;
        req.sessionTokenHash = tokenHash;
        req.invalidSessionToken = false;
      } else {
        req.user = null;
        req.sessionTokenHash = null;
        req.invalidSessionToken = true;
      }
      next();
    },
  );
}

const APPROVAL_EXEMPT_PATHS = new Set([
  '/health',
  '/release',
  '/unlock',
  '/unlock/status',
  '/unlock/logout',
  '/auth/me',
  '/auth/login',
  '/auth/register',
  '/auth/logout',
]);

function normalizeSubPath(rawPath: string): string {
  if (!rawPath || rawPath === '/') return '/';
  return rawPath.length > 1 && rawPath.endsWith('/')
    ? rawPath.slice(0, -1)
    : rawPath;
}

export function createApprovalGateMiddleware(
  _cfg: AppConfig,
  storage: StorageAdapter,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const subPath = normalizeSubPath(req.path || '/');
    if (APPROVAL_EXEMPT_PATHS.has(subPath)) {
      next();
      return;
    }

    const origin = classifyRequestOrigin(req);
    if (req.invalidSessionToken) {
      clearSessionCookie(req, res);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      recordAuthActivitySafe(storage, req, 'access_blocked', 401, {
        userId: null,
        username: null,
        metadata: { reason: 'AUTH_REQUIRED', accessContext: origin.accessContext },
      });
      res.status(401).json({
        error: 'Your session expired. Please sign in again.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    if (req.user && req.user.status !== 'approved') {
      const code =
        req.user.status === 'suspended'
          ? 'ACCOUNT_SUSPENDED'
          : 'ACCOUNT_PENDING';
      const error =
        req.user.status === 'suspended'
          ? 'Your account access has been suspended by an administrator.'
          : 'Your account is pending administrator approval.';
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      recordAuthActivitySafe(storage, req, 'access_blocked', 403, {
        userId: req.user.id,
        username: req.user.username,
        metadata: { reason: code, status: req.user.status },
      });
      res.status(403).json({
        error,
        code,
        status: req.user.status,
      });
      return;
    }

    if (origin.accessContext === 'remote' && !req.user) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      recordAuthActivitySafe(storage, req, 'access_blocked', 401, {
        userId: null,
        username: null,
        metadata: { reason: 'AUTH_REQUIRED', accessContext: origin.accessContext },
      });
      res.status(401).json({
        error: 'Authentication required for remote access.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    next();
  };
}

export interface AuthRouterDeps {
  storage: StorageAdapter;
  config?: AppConfig;
  realtimeHub?: { disconnectUser(userId: string): number };
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const { storage, realtimeHub } = deps;
  const config = deps.config ?? defaultConfig;

  const authRateLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, trustProxy: false },
    keyGenerator: (req) => getRateLimitClientKey(req),
    handler: (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      const eventType: ActivityEventType = req.path.includes('register')
        ? 'register_rejected'
        : 'login_rejected';
      recordAuthActivitySafe(storage, req, eventType, 429, {
        metadata: { reason: 'RATE_LIMITED' },
      });
      res.status(429).json({
        error:
          'Too many authentication attempts. Please wait 15 minutes and try again.',
        code: 'RATE_LIMITED',
      });
    },
  });

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  router.get('/me', (req, res) => {
    const payload: AuthSessionResponse = {
      authenticated: Boolean(req.user),
      user: req.user ?? null,
    };
    res.json(payload);
  });

  router.delete(
    '/me',
    asyncHandler(async (req, res) => {
      if (!req.user) {
        res.status(401).json({
          error: 'Authentication required.',
          code: 'AUTH_REQUIRED',
        });
        return;
      }

      if (
        req.user.role === 'admin' ||
        isConfiguredAdminUsername(req.user.username, config)
      ) {
        res.status(403).json({
          error: 'Admin accounts cannot be self-deleted.',
          code: 'ADMIN_DELETE_FORBIDDEN',
        });
        return;
      }

      const deletedUser = req.user;
      await storage.deleteUserAndData(deletedUser.id);
      realtimeHub?.disconnectUser(deletedUser.id);
      clearSessionCookie(req, res);

      await storage
        .recordActivityLog({
          eventType: 'account_deleted',
          userId: deletedUser.id,
          username: deletedUser.username,
          ip: getRequestClientIp(req),
          route: '/api/auth/me',
          statusCode: 200,
        })
        .catch(() => {
          // Never fail account deletion on activity log write failure
        });

      res.status(200).json({
        ok: true,
        deletedUserId: deletedUser.id,
      });
    }),
  );

  router.post(
    '/register',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const rawUsername =
        typeof req.body?.username === 'string' ? req.body.username : '';
      const username = normalizeUsername(rawUsername);

      if (!isValidUsername(username)) {
        res.status(400).json({
          error:
            'Username must be 2–32 characters (letters, numbers, ".", "_", or "-").',
          code: 'INVALID_USERNAME',
        });
        return;
      }

      if (isConfiguredAdminUsername(username, config)) {
        recordAuthActivitySafe(storage, req, 'register_rejected', 409, {
          username,
          metadata: { reason: 'username_taken' },
        });
        res.status(409).json({
          error: 'That username is already taken.',
          code: 'USERNAME_TAKEN',
        });
        return;
      }

      const existing = await storage.getUserByUsername(username);
      if (existing) {
        recordAuthActivitySafe(storage, req, 'register_rejected', 409, {
          username,
          metadata: { reason: 'username_taken' },
        });
        res.status(409).json({
          error: `Username "${existing.username}" is already taken.`,
          code: 'USERNAME_TAKEN',
        });
        return;
      }

      const pendingCount = await storage.countPendingUsers();
      if (pendingCount >= config.maxPendingUsers) {
        recordAuthActivitySafe(storage, req, 'register_rejected', 429, {
          username,
          metadata: {
            reason: 'waitlist_full',
            pendingCount,
            maxPendingUsers: config.maxPendingUsers,
          },
        });
        res.status(429).json({
          error:
            'The access waitlist is currently full. Please contact the administrator or try again later.',
          code: 'WAITLIST_FULL',
        });
        return;
      }

      let user: UserAccount;
      try {
        user = await storage.createUser(username, {
          role: 'user',
          status: 'pending',
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        if (message.toLowerCase().includes('unique')) {
          recordAuthActivitySafe(storage, req, 'register_rejected', 409, {
            username,
            metadata: { reason: 'username_taken' },
          });
          res.status(409).json({
            error: 'That username is already taken.',
            code: 'USERNAME_TAKEN',
          });
          return;
        }
        throw err;
      }

      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashSessionToken(rawToken);
      const expiresAt = new Date(
        Date.now() + SESSION_TTL_SECONDS * 1000,
      ).toISOString();
      await storage.createSession({
        tokenHash,
        userId: user.id,
        expiresAt,
      });

      setSessionCookie(req, res, rawToken);
      recordAuthActivitySafe(storage, req, 'register', 201, {
        userId: user.id,
        username: user.username,
        metadata: { role: user.role, status: user.status },
      });

      const payload: AuthSessionResponse = {
        authenticated: true,
        user,
      };
      res.status(201).json(payload);
    }),
  );

  router.post(
    '/login',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const rawUsername =
        typeof req.body?.username === 'string' ? req.body.username : '';
      const rawAdminSecret =
        typeof req.body?.adminSecret === 'string' ? req.body.adminSecret : '';
      const hasAdminSecret = rawAdminSecret.length > 0;
      const username = normalizeUsername(rawUsername);

      if (!isValidUsername(username)) {
        res.status(400).json({
          error:
            'Username must be 2–32 characters (letters, numbers, ".", "_", or "-").',
          code: 'INVALID_USERNAME',
        });
        return;
      }

      const isAdminCandidate = isConfiguredAdminUsername(username, config);
      const hasConfiguredSecret = config.adminSecret.trim().length > 0;

      // Always execute constant-time HMAC comparison on every login path to prevent enumeration
      let adminSecretMatches = false;
      if (isAdminCandidate && hasConfiguredSecret) {
        adminSecretMatches = timingSafeSecretEquals(
          rawAdminSecret,
          config.adminSecret,
        );
      } else {
        constantTimeSecretDummyCheck(rawAdminSecret);
      }

      if (isAdminCandidate) {
        if (!hasConfiguredSecret || !adminSecretMatches) {
          recordAuthActivitySafe(storage, req, 'login_rejected', 401, {
            userId: null,
            username,
            metadata: { reason: 'invalid_credentials' },
          });
          res.status(401).json({
            error: 'Invalid credentials.',
            code: 'INVALID_CREDENTIALS',
          });
          return;
        }

        const user = await storage.upsertAdminUser(config.adminUsername);
        const rawToken = crypto.randomBytes(32).toString('base64url');
        const tokenHash = hashSessionToken(rawToken);
        const expiresAt = new Date(
          Date.now() + SESSION_TTL_SECONDS * 1000,
        ).toISOString();
        await storage.createSession({
          tokenHash,
          userId: user.id,
          expiresAt,
        });

        setSessionCookie(req, res, rawToken);
        recordAuthActivitySafe(storage, req, 'login', 200, {
          userId: user.id,
          username: user.username,
          metadata: { role: user.role, status: user.status },
        });
        const payload: AuthSessionResponse = {
          authenticated: true,
          user,
        };
        res.status(200).json(payload);
        return;
      }

      const existing = await storage.getUserByUsername(username);
      if (!existing || hasAdminSecret || existing.role === 'admin') {
        recordAuthActivitySafe(storage, req, 'login_rejected', 401, {
          userId: existing?.id ?? null,
          username,
          metadata: { reason: 'invalid_credentials' },
        });
        res.status(401).json({
          error: 'Invalid credentials.',
          code: 'INVALID_CREDENTIALS',
        });
        return;
      }

      await storage.touchUserLastLogin(existing.id);
      const user = (await storage.getUserById(existing.id)) ?? existing;

      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashSessionToken(rawToken);
      const expiresAt = new Date(
        Date.now() + SESSION_TTL_SECONDS * 1000,
      ).toISOString();
      await storage.createSession({
        tokenHash,
        userId: user.id,
        expiresAt,
      });

      setSessionCookie(req, res, rawToken);
      recordAuthActivitySafe(storage, req, 'login', 200, {
        userId: user.id,
        username: user.username,
        metadata: { role: user.role, status: user.status },
      });
      const payload: AuthSessionResponse = {
        authenticated: true,
        user,
      };
      res.status(200).json(payload);
    }),
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const priorUser = req.user ?? null;
      if (req.sessionTokenHash) {
        await storage.deleteSession(req.sessionTokenHash);
      } else {
        const cookies = parseCookies(req.headers.cookie);
        const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
        const headerToken = req.header('x-meridian-session')?.trim();
        const rawToken = cookieToken || headerToken || '';
        if (rawToken) {
          await storage.deleteSession(hashSessionToken(rawToken));
        }
      }

      if (priorUser?.id) {
        realtimeHub?.disconnectUser(priorUser.id);
      }
      clearSessionCookie(req, res);
      recordAuthActivitySafe(storage, req, 'logout', 200, {
        userId: priorUser?.id ?? null,
        username: priorUser?.username ?? null,
      });
      const payload: AuthSessionResponse = {
        authenticated: false,
        user: null,
      };
      res.status(200).json(payload);
    }),
  );

  return router;
}
