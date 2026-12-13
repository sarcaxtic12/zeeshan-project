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
  canonicalizeUsername,
  validateAndCanonicalizeUsername,
} from '../utils/precis.js';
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

export function clearSessionCookie(req: Request, res: Response): void {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`,
  );
}

export function extractIpPrefix(req: Request): string | null {
  const raw = getRequestClientIp(req)?.trim() ?? '';
  if (!raw) return null;
  const cleaned = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  const ipv4Parts = cleaned.split('.');
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d{1,3}$/.test(p))) {
    if (cleaned === '127.0.0.1') return '127.0.0.1';
    return `${ipv4Parts[0]}.${ipv4Parts[1]}.${ipv4Parts[2]}.0/24`;
  }
  if (cleaned.includes(':')) {
    if (cleaned === '::1') return '::1';
    const groups = cleaned.split(':').filter(Boolean);
    return `${groups.slice(0, 3).join(':')}::/48`;
  }
  return null;
}

function unquoteClientHint(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^"+|"+$/g, '').trim();
}

export function extractSessionClientMetadata(req: Request): {
  deviceLabel: string;
  browserLabel: string;
  ipPrefix: string | null;
} {
  const chPlatform = unquoteClientHint(req.header('sec-ch-ua-platform'));
  const chMobile = req.header('sec-ch-ua-mobile')?.trim() === '?1';
  const chModel = unquoteClientHint(req.header('sec-ch-ua-model'));
  const chUa = req.header('sec-ch-ua') ?? '';
  const ua = req.header('user-agent') ?? '';

  let browserLabel = 'Unknown browser';
  if (chUa) {
    const brandMatches = Array.from(
      chUa.matchAll(/"([^"]+)"\s*;\s*v="([^"]+)"/g),
    );
    const preferred = brandMatches.find(
      (m) => !/not.?a.?brand|chromium/i.test(m[1] ?? ''),
    ) ?? brandMatches[0];
    if (preferred?.[1]) {
      browserLabel = preferred[2]
        ? `${preferred[1]} ${preferred[2]}`
        : preferred[1];
    }
  } else if (ua) {
    if (/Edg\//i.test(ua)) browserLabel = 'Edge';
    else if (/Firefox\//i.test(ua)) browserLabel = 'Firefox';
    else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browserLabel = 'Chrome';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserLabel = 'Safari';
  }

  let deviceLabel = 'Unknown device';
  if (chModel) {
    deviceLabel = chPlatform ? `${chModel} (${chPlatform})` : chModel;
  } else if (chPlatform) {
    deviceLabel = chMobile ? `${chPlatform} Mobile` : `${chPlatform} Desktop`;
  } else if (ua) {
    if (/iPhone/i.test(ua)) deviceLabel = 'iPhone';
    else if (/iPad/i.test(ua)) deviceLabel = 'iPad';
    else if (/Android/i.test(ua)) deviceLabel = 'Android Mobile';
    else if (/Windows/i.test(ua)) deviceLabel = 'Windows Desktop';
    else if (/Macintosh|Mac OS X/i.test(ua)) deviceLabel = 'macOS Desktop';
    else if (/Linux/i.test(ua)) deviceLabel = 'Linux Desktop';
  }

  return {
    deviceLabel: deviceLabel.slice(0, 80),
    browserLabel: browserLabel.slice(0, 80),
    ipPrefix: extractIpPrefix(req),
  };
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
  realtimeHub?: {
    disconnectUser(userId: string): number;
    disconnectSession?(tokenHash: string): number;
  };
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
      const validated = validateAndCanonicalizeUsername(rawUsername);

      if (!validated.ok) {
        if (validated.code === 'RESERVED_USERNAME') {
          recordAuthActivitySafe(storage, req, 'register_rejected', 400, {
            username: rawUsername.trim(),
            metadata: { reason: 'reserved_username' },
          });
          res.status(400).json({
            error: validated.message,
            code: 'RESERVED_USERNAME',
          });
          return;
        }
        res.status(400).json({
          error:
            'Username must be 2–32 characters (letters, numbers, ".", "_", or "-").',
          code: 'INVALID_USERNAME',
        });
        return;
      }

      const username = validated.display;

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

      const reservedCheck =
        await storage.isUsernameReservedOrQuarantined?.(validated.canonical);
      if (reservedCheck?.blocked) {
        recordAuthActivitySafe(storage, req, 'register_rejected', 409, {
          username,
          metadata: { reason: reservedCheck.reason ?? 'reserved_username' },
        });
        res.status(409).json({
          error: 'That username is reserved or currently unavailable.',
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
      const clientMeta = extractSessionClientMetadata(req);
      await storage.createSession({
        tokenHash,
        userId: user.id,
        expiresAt,
        ...clientMeta,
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
        const clientMeta = extractSessionClientMetadata(req);
        await storage.createSession({
          tokenHash,
          userId: user.id,
          expiresAt,
          ...clientMeta,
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
      const clientMeta = extractSessionClientMetadata(req);
      await storage.createSession({
        tokenHash,
        userId: user.id,
        expiresAt,
        ...clientMeta,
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

  // Step-up re-authentication for sensitive account/session operations (AC-05 / AC-08)
  router.post(
    '/reauth',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      if (!req.user || !req.sessionTokenHash) {
        res.status(401).json({
          error: 'Authentication required.',
          code: 'AUTH_REQUIRED',
        });
        return;
      }

      const rawUsername =
        typeof req.body?.username === 'string' ? req.body.username : '';
      const rawAdminSecret =
        typeof req.body?.adminSecret === 'string' ? req.body.adminSecret : '';

      const providedCanonical = canonicalizeUsername(rawUsername);
      const actualCanonical = canonicalizeUsername(req.user.username);
      const usernameMatches =
        providedCanonical !== null &&
        actualCanonical !== null &&
        providedCanonical === actualCanonical;

      const isAdmin =
        req.user.role === 'admin' ||
        isConfiguredAdminUsername(req.user.username, config);

      let secretOk = true;
      if (isAdmin && config.adminSecret.trim().length > 0) {
        secretOk = timingSafeSecretEquals(rawAdminSecret, config.adminSecret);
      } else {
        constantTimeSecretDummyCheck(rawAdminSecret);
      }

      if (!usernameMatches || !secretOk) {
        recordAuthActivitySafe(storage, req, 'login_rejected', 401, {
          userId: req.user.id,
          username: req.user.username,
          metadata: { reason: 'reauth_failed' },
        });
        res.status(401).json({
          error: 'Re-authentication failed. Please verify your credentials.',
          code: 'INVALID_CREDENTIALS',
        });
        return;
      }

      const reauthenticatedAt =
        (await storage.touchSessionReauth?.(req.sessionTokenHash)) ??
        new Date().toISOString();
      recordAuthActivitySafe(storage, req, 'reauth_success', 200, {
        userId: req.user.id,
        username: req.user.username,
      });
      res.status(200).json({
        ok: true,
        reauthenticatedAt,
      });
    }),
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const priorUser = req.user ?? null;
      let tokenHashToRevoke = req.sessionTokenHash ?? null;
      if (!tokenHashToRevoke) {
        const cookies = parseCookies(req.headers.cookie);
        const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
        const headerToken = req.header('x-meridian-session')?.trim();
        const rawToken = cookieToken || headerToken || '';
        if (rawToken) {
          tokenHashToRevoke = hashSessionToken(rawToken);
        }
      }

      if (tokenHashToRevoke) {
        await storage.deleteSession(tokenHashToRevoke);
        if (realtimeHub?.disconnectSession) {
          realtimeHub.disconnectSession(tokenHashToRevoke);
        } else if (priorUser?.id) {
          realtimeHub?.disconnectUser(priorUser.id);
        }
      }

      clearSessionCookie(req, res);
      res.setHeader('Clear-Site-Data', '"cache", "cookies"');
      recordAuthActivitySafe(storage, req, 'logout', 204, {
        userId: priorUser?.id ?? null,
        username: priorUser?.username ?? null,
      });
      res.status(204).end();
    }),
  );

  return router;
}
