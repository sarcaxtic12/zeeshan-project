import type { IncomingMessage } from 'node:http';
import { WebSocketServer } from 'ws';
import type { UserAccount } from '@meridian/shared';
import type { AppConfig } from '../config.js';
import { SESSION_COOKIE_NAME, hashSessionToken } from '../routes/auth.js';
import { isRequestUnlocked } from '../routes/owner.js';
import type { StorageAdapter } from '../types/container.js';
import {
  classifyRequestOrigin,
  getRequestClientIp,
  parseCookies,
} from '../utils/security.js';
import { isOriginAllowed } from './securityMiddleware.js';

export type WebSocketUpgradeAuthResult =
  | {
      allowed: true;
      user: UserAccount | null;
      sessionTokenHash: string | null;
    }
  | {
      allowed: false;
      statusCode: 401 | 403;
      reason: string;
      code: string;
    };

export function createWebSocketServer(): WebSocketServer {
  return new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    perMessageDeflate: false,
  });
}

export async function authorizeWebSocketUpgrade(
  req: IncomingMessage,
  cfg: AppConfig,
  storage: StorageAdapter,
): Promise<WebSocketUpgradeAuthResult> {
  if (!isOriginAllowed(req.headers.origin, cfg.corsOrigins, cfg.publicBaseUrl)) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Forbidden',
      code: 'ORIGIN_NOT_ALLOWED',
    };
  }

  const origin = classifyRequestOrigin(req);
  if (!isRequestUnlocked(req, cfg)) {
    void storage
      .recordActivityLog({
        eventType: 'access_blocked',
        userId: null,
        username: null,
        ip: getRequestClientIp(req),
        route: 'WS /ws',
        statusCode: 401,
        metadata: { reason: 'LOCKED', accessContext: origin.accessContext },
      })
      .catch(() => undefined);
    return {
      allowed: false,
      statusCode: 401,
      reason: 'Unauthorized',
      code: 'LOCKED',
    };
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
  const rawHeader = req.headers['x-meridian-session'];
  const headerToken =
    typeof rawHeader === 'string'
      ? rawHeader.trim()
      : Array.isArray(rawHeader) && typeof rawHeader[0] === 'string'
        ? rawHeader[0].trim()
        : '';
  const rawToken = cookieToken || headerToken || '';

  if (rawToken) {
    const tokenHash = hashSessionToken(rawToken);
    const user = await storage.getSessionUser(tokenHash);
    if (!user) {
      void storage
        .recordActivityLog({
          eventType: 'access_blocked',
          userId: null,
          username: null,
          ip: getRequestClientIp(req),
          route: 'WS /ws',
          statusCode: 401,
          metadata: {
            reason: 'AUTH_REQUIRED',
            sessionExpired: true,
            accessContext: origin.accessContext,
          },
        })
        .catch(() => undefined);
      return {
        allowed: false,
        statusCode: 401,
        reason: 'Session expired',
        code: 'AUTH_REQUIRED',
      };
    }

    if (user.status !== 'approved') {
      const code =
        user.status === 'suspended' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_PENDING';
      void storage
        .recordActivityLog({
          eventType: 'access_blocked',
          userId: user.id,
          username: user.username,
          ip: getRequestClientIp(req),
          route: 'WS /ws',
          statusCode: 403,
          metadata: { reason: code, status: user.status },
        })
        .catch(() => undefined);
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Forbidden',
        code,
      };
    }

    return { allowed: true, user, sessionTokenHash: tokenHash };
  }

  if (origin.accessContext === 'remote') {
    void storage
      .recordActivityLog({
        eventType: 'access_blocked',
        userId: null,
        username: null,
        ip: getRequestClientIp(req),
        route: 'WS /ws',
        statusCode: 401,
        metadata: {
          reason: 'AUTH_REQUIRED',
          accessContext: origin.accessContext,
        },
      })
      .catch(() => undefined);
    return {
      allowed: false,
      statusCode: 401,
      reason: 'Unauthorized',
      code: 'AUTH_REQUIRED',
    };
  }

  return { allowed: true, user: null, sessionTokenHash: null };
}
