import crypto from 'node:crypto';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  isValidUsername,
  normalizeUsername,
  type AuthSessionResponse,
  type UserAccount,
} from '@meridian/shared';
import type { StorageAdapter } from '../types/container.js';

export const SESSION_COOKIE_NAME = 'meridian_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

declare global {
  namespace Express {
    interface Request {
      user?: UserAccount | null;
      sessionTokenHash?: string | null;
    }
  }
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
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

export function createSessionMiddleware(storage: StorageAdapter) {
  return asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
    const headerToken = req.header('x-meridian-session')?.trim();
    const rawToken = cookieToken || headerToken || '';

    if (!rawToken) {
      req.user = null;
      req.sessionTokenHash = null;
      next();
      return;
    }

    const tokenHash = hashSessionToken(rawToken);
    const user = await storage.getSessionUser(tokenHash);
    if (user) {
      req.user = user;
      req.sessionTokenHash = tokenHash;
    } else {
      req.user = null;
      req.sessionTokenHash = null;
    }
    next();
  });
}

export interface AuthRouterDeps {
  storage: StorageAdapter;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const { storage } = deps;

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/me', (req, res) => {
    const payload: AuthSessionResponse = {
      authenticated: Boolean(req.user),
      user: req.user ?? null,
    };
    res.json(payload);
  });

  router.post(
    '/register',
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

      const existing = await storage.getUserByUsername(username);
      if (existing) {
        res.status(409).json({
          error: `Username "${existing.username}" is already taken.`,
          code: 'USERNAME_TAKEN',
        });
        return;
      }

      let user: UserAccount;
      try {
        user = await storage.createUser(username);
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        if (message.toLowerCase().includes('unique')) {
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
      const payload: AuthSessionResponse = {
        authenticated: true,
        user,
      };
      res.status(201).json(payload);
    }),
  );

  router.post(
    '/login',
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

      const existing = await storage.getUserByUsername(username);
      if (!existing) {
        res.status(404).json({
          error: `No account found for "${username}".`,
          code: 'USER_NOT_FOUND',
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

      clearSessionCookie(req, res);
      const payload: AuthSessionResponse = {
        authenticated: false,
        user: null,
      };
      res.status(200).json(payload);
    }),
  );

  return router;
}
