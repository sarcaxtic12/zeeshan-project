import http, { type IncomingMessage } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type express from 'express';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AdminActivityLogsResponse,
  AdminUsersResponse,
  AuthSessionResponse,
  UnlockStatus,
  UserAccount,
} from '@meridian/shared';
import { authorizeWebSocketUpgrade, createApp } from '../app.js';
import { loadConfig, type AppConfig } from '../config.js';
import { SESSION_COOKIE_NAME } from '../routes/auth.js';
import { UNLOCK_COOKIE_NAME } from '../routes/owner.js';
import {
  classifyRequestOrigin,
  getRateLimitClientKey,
  timingSafeSecretEquals,
} from '../utils/security.js';

function makeTestConfig(overrides?: Partial<AppConfig>): AppConfig {
  const base = loadConfig();
  return {
    ...base,
    nodeEnv: 'test',
    sqlitePath: ':memory:',
    serveStaticWeb: false,
    serverAccessToken: 'test-funnel-passphrase-2026',
    adminUsername: 'owner_admin',
    adminSecret: 'super-secret-admin-key-999',
    maxPendingUsers: 25,
    activityLogMaxRows: 5000,
    activityLogRetentionDays: 30,
    discord: {
      botToken: undefined,
      guildId: undefined,
      ownerUserId: undefined,
      channelCritical: undefined,
      channelWatchlist: undefined,
      channelFilings: undefined,
      channelHealth: undefined,
    },
    ...overrides,
  };
}

async function dispatchExpress<T = Record<string, unknown>>(
  app: express.Express,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
    remoteAddress?: string;
  },
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  body: T;
}> {
  return await new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket & PassThrough;
    Object.assign(socket, {
      remoteAddress: opts.remoteAddress ?? '127.0.0.1',
      encrypted: false,
    });

    const req = new http.IncomingMessage(socket);
    req.method = opts.method;
    req.url = opts.path;

    const payload =
      opts.body !== undefined ? JSON.stringify(opts.body) : '';
    const lowerHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      lowerHeaders[k.toLowerCase()] = v;
    }
    if (opts.body !== undefined) {
      lowerHeaders['content-type'] = 'application/json';
      lowerHeaders['content-length'] = String(Buffer.byteLength(payload));
    }
    req.headers = lowerHeaders;

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);

    res.assignSocket(socket);

    const recordChunk = (chunk: unknown): void => {
      if (chunk === undefined || chunk === null) return;
      chunks.push(
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'),
      );
    };

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      recordChunk(chunk);
      return (originalWrite as (...args: unknown[]) => boolean)(
        chunk,
        ...rest,
      );
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk !== 'function') recordChunk(chunk);
      const out = (originalEnd as (...args: unknown[]) => http.ServerResponse)(
        chunk,
        ...rest,
      );
      const rawText = Buffer.concat(chunks).toString('utf8');
      const headerEnd = rawText.indexOf('\r\n\r\n');
      const bodyText =
        rawText.startsWith('HTTP/1.1 ') && headerEnd >= 0
          ? rawText.slice(headerEnd + 4)
          : rawText;
      const outHeaders: Record<string, string | string[] | undefined> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) {
        outHeaders[k.toLowerCase()] = v as string | string[] | undefined;
      }
      let parsedBody: unknown = {};
      if (bodyText) {
        try {
          parsedBody = JSON.parse(bodyText);
        } catch {
          parsedBody = bodyText;
        }
      }
      resolve({
        status: res.statusCode,
        headers: outHeaders,
        text: bodyText,
        body: parsedBody as T,
      });
      return out;
    }) as typeof res.end;

    res.on('error', reject);
    app(req, res);
    queueMicrotask(() => {
      if (payload.length > 0) req.push(payload);
      req.push(null);
    });
  });
}

function extractCookiePair(
  headers: Record<string, string | string[] | undefined>,
  cookieName: string,
): { cookiePair: string; fullHeader: string } {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const matchHeader = list.find((h) => h.includes(`${cookieName}=`)) ?? '';
  const cookiePair = matchHeader.split(';')[0] ?? '';
  return { cookiePair, fullHeader: matchHeader };
}

function makeFakeIncomingMessage(opts: {
  remoteAddress: string;
  headers?: Record<string, string>;
  url?: string;
}): http.IncomingMessage {
  const socket = new PassThrough() as unknown as Socket & PassThrough;
  Object.assign(socket, { remoteAddress: opts.remoteAddress });
  const req = new http.IncomingMessage(socket);
  req.url = opts.url ?? '/ws';
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    lower[k.toLowerCase()] = v;
  }
  req.headers = lower;
  return req;
}

describe('Meridian Remote Funnel Gate, Admin Governance, Waitlist & Activity Logs', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('classifies direct LAN vs loopback vs Funnel/proxied/external accurately and resists header spoofing', async () => {
    // 1. Direct RFC-1918 LAN (even with spoofed X-Forwarded-* or Tailscale-Funnel-Request)
    const spoofedLanReq = makeFakeIncomingMessage({
      remoteAddress: '::ffff:10.0.0.55',
      headers: {
        'X-Forwarded-For': '198.51.100.9',
        'X-Forwarded-Proto': 'https',
        'Tailscale-Funnel-Request': '?1',
        Host: 'meridian-host.tail1234.ts.net:8443',
      },
    });
    expect(classifyRequestOrigin(spoofedLanReq)).toMatchObject({
      kind: 'direct-lan',
      accessContext: 'lan',
      isProxied: false,
      socketIp: '10.0.0.55',
    });

    // 2. Direct loopback without forwarding headers
    const directLoopback = makeFakeIncomingMessage({
      remoteAddress: '127.0.0.1',
      headers: { Host: '127.0.0.1:4100' },
    });
    expect(classifyRequestOrigin(directLoopback)).toMatchObject({
      kind: 'direct-loopback',
      accessContext: 'lan',
      isProxied: false,
    });

    // 3. Loopback with Funnel header or forwarding headers or *.ts.net Host -> remote
    const funnelReq = makeFakeIncomingMessage({
      remoteAddress: '127.0.0.1',
      headers: {
        'Tailscale-Funnel-Request': '?1',
        'X-Forwarded-For': '203.0.113.10',
        'X-Forwarded-Proto': 'https',
        Host: 'meridian-host.tail1234.ts.net:8443',
      },
    });
    expect(classifyRequestOrigin(funnelReq)).toMatchObject({
      kind: 'funnel-or-proxied',
      accessContext: 'remote',
      isProxied: true,
    });

    const hostOnlyRemote = makeFakeIncomingMessage({
      remoteAddress: '::1',
      headers: { Host: 'meridian-host.tail1234.ts.net:8443' },
    });
    expect(classifyRequestOrigin(hostOnlyRemote)).toMatchObject({
      kind: 'funnel-or-proxied',
      accessContext: 'remote',
      isProxied: true,
    });

    // 4. External socket IP -> external remote
    const externalReq = makeFakeIncomingMessage({
      remoteAddress: '198.51.100.22',
    });
    expect(classifyRequestOrigin(externalReq)).toMatchObject({
      kind: 'external',
      accessContext: 'remote',
      isProxied: false,
    });

    // 5. Express integration: LAN bypasses gate & ignores spoofed X-Forwarded-Proto, while Funnel is locked
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    const lanStatus = await dispatchExpress<UnlockStatus>(created.app, {
      method: 'GET',
      path: '/api/unlock/status',
      remoteAddress: '192.168.1.44',
      headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '8.8.8.8' },
    });
    expect(lanStatus.status).toBe(200);
    expect(lanStatus.body).toEqual({
      gateEnabled: true,
      unlocked: true,
      bypassedOnLan: true,
      accessContext: 'lan',
    });

    const lanSettings = await dispatchExpress(created.app, {
      method: 'GET',
      path: '/api/settings',
      remoteAddress: '10.0.0.99',
    });
    expect(lanSettings.status).toBe(200);

    const funnelStatus = await dispatchExpress<UnlockStatus>(created.app, {
      method: 'GET',
      path: '/api/unlock/status',
      remoteAddress: '127.0.0.1',
      headers: {
        'Tailscale-Funnel-Request': '?1',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.50',
      },
    });
    expect(funnelStatus.status).toBe(200);
    expect(funnelStatus.body).toEqual({
      gateEnabled: true,
      unlocked: false,
      bypassedOnLan: false,
      accessContext: 'remote',
    });

    // Trailing slash on /api/unlock/status/ stays exempt from remote gate
    const funnelStatusTrailing = await dispatchExpress<UnlockStatus>(
      created.app,
      {
        method: 'GET',
        path: '/api/unlock/status/',
        remoteAddress: '127.0.0.1',
        headers: {
          'Tailscale-Funnel-Request': '?1',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-For': '203.0.113.50',
        },
      },
    );
    expect(funnelStatusTrailing.status).toBe(200);
    expect(funnelStatusTrailing.body).toEqual({
      gateEnabled: true,
      unlocked: false,
      bypassedOnLan: false,
      accessContext: 'remote',
    });

    const funnelBlocked = await dispatchExpress<{ code: string }>(created.app, {
      method: 'GET',
      path: '/api/settings',
      remoteAddress: '127.0.0.1',
      headers: {
        'Tailscale-Funnel-Request': '?1',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.50',
      },
    });
    expect(funnelBlocked.status).toBe(401);
    expect(funnelBlocked.body.code).toBe('LOCKED');
    expect(funnelBlocked.headers['cache-control']).toBe('no-store');
  });

  it('verifies secrets in constant time and enforces IPv6 /56 rate limits on /api/unlock and /api/auth/login', async () => {
    expect(timingSafeSecretEquals('secret-abc', 'secret-abc')).toBe(true);
    expect(timingSafeSecretEquals('secret-ab', 'secret-abc')).toBe(false);
    expect(timingSafeSecretEquals('secret-abcd', 'secret-abc')).toBe(false);
    expect(timingSafeSecretEquals('', 'secret-abc')).toBe(false);
    expect(timingSafeSecretEquals('secret-abc', '')).toBe(false);
    expect(timingSafeSecretEquals('a'.repeat(513), 'a'.repeat(513))).toBe(false);

    // IPv6 /56 subnet normalization groups rotated host suffixes into one bucket
    const reqV6A = makeFakeIncomingMessage({
      remoteAddress: '2001:db8:85a3:0100::1',
    });
    const reqV6B = makeFakeIncomingMessage({
      remoteAddress: '2001:db8:85a3:01ff::dead:beef',
    });
    expect(getRateLimitClientKey(reqV6A)).toBe('2001:0db8:85a3:0100::/56');
    expect(getRateLimitClientKey(reqV6B)).toBe('2001:0db8:85a3:0100::/56');

    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // 10 failed unlock attempts from same IPv6 /56 -> 11th returns 429 RATE_LIMITED
    for (let i = 0; i < 10; i++) {
      const res = await dispatchExpress<{ code: string }>(created.app, {
        method: 'POST',
        path: '/api/unlock',
        remoteAddress: '127.0.0.1',
        headers: {
          'Tailscale-Funnel-Request': '?1',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-For': `2001:db8:85a3:0100::${i + 1}`,
        },
        body: { passphrase: 'wrong-passphrase' },
      });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_ACCESS_TOKEN');
    }

    const throttledUnlock = await dispatchExpress<{ code: string }>(created.app, {
      method: 'POST',
      path: '/api/unlock',
      remoteAddress: '127.0.0.1',
      headers: {
        'Tailscale-Funnel-Request': '?1',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '2001:db8:85a3:01ff::9999',
      },
      body: { passphrase: 'test-funnel-passphrase-2026' },
    });
    expect(throttledUnlock.status).toBe(429);
    expect(throttledUnlock.body.code).toBe('RATE_LIMITED');

    // 20 login attempts from another IP -> 21st returns 429 RATE_LIMITED
    for (let i = 0; i < 20; i++) {
      const res = await dispatchExpress<{ code: string }>(created.app, {
        method: 'POST',
        path: '/api/auth/login',
        remoteAddress: '10.0.0.77',
        body: { username: 'nonexistent_user' },
      });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    }

    const throttledLogin = await dispatchExpress<{ code: string }>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      remoteAddress: '10.0.0.77',
      body: { username: 'owner_admin', adminSecret: 'super-secret-admin-key-999' },
    });
    expect(throttledLogin.status).toBe(429);
    expect(throttledLogin.body.code).toBe('RATE_LIMITED');
  });

  it('enforces admin login with anti-enumeration, syncs configured admin, and caps pending waitlist', async () => {
    const created = await createApp({
      config: makeTestConfig({ maxPendingUsers: 3 }),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // Registering configured ADMIN_USERNAME (even different case) fails with 409 USERNAME_TAKEN
    const regAdmin = await dispatchExpress<{ code: string }>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'OWNER_ADMIN' },
    });
    expect(regAdmin.status).toBe(409);
    expect(regAdmin.body.code).toBe('USERNAME_TAKEN');

    // Admin login without secret or with wrong secret returns uniform 401 INVALID_CREDENTIALS
    const adminNoSecret = await dispatchExpress<{ error: string; code: string }>(
      created.app,
      {
        method: 'POST',
        path: '/api/auth/login',
        body: { username: 'owner_admin' },
      },
    );
    const adminWrongSecret = await dispatchExpress<{
      error: string;
      code: string;
    }>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'owner_admin', adminSecret: 'wrong-key' },
    });
    const unknownUser = await dispatchExpress<{ error: string; code: string }>(
      created.app,
      {
        method: 'POST',
        path: '/api/auth/login',
        body: { username: 'never_registered' },
      },
    );
    expect(adminNoSecret.status).toBe(401);
    expect(adminWrongSecret.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(adminNoSecret.body).toEqual(unknownUser.body);
    expect(adminWrongSecret.body).toEqual(unknownUser.body);

    // Valid admin login succeeds and upserts admin with role='admin', status='approved'
    const adminLogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: {
        username: 'owner_admin',
        adminSecret: 'super-secret-admin-key-999',
      },
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.authenticated).toBe(true);
    expect(adminLogin.body.user?.role).toBe('admin');
    expect(adminLogin.body.user?.status).toBe('approved');
    const adminCookie = extractCookiePair(
      adminLogin.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    // Waitlist cap (maxPendingUsers = 3)
    const createdIds: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const r = await dispatchExpress<AuthSessionResponse>(created.app, {
        method: 'POST',
        path: '/api/auth/register',
        body: { username: `waitlist_${i}` },
      });
      expect(r.status).toBe(201);
      expect(r.body.user?.status).toBe('pending');
      createdIds.push(r.body.user!.id);
    }

    // Non-admin user sending adminSecret is rejected uniformly
    const nonAdminWithSecret = await dispatchExpress<{ code: string }>(
      created.app,
      {
        method: 'POST',
        path: '/api/auth/login',
        body: { username: 'waitlist_1', adminSecret: 'super-secret-admin-key-999' },
      },
    );
    expect(nonAdminWithSecret.status).toBe(401);
    expect(nonAdminWithSecret.body.code).toBe('INVALID_CREDENTIALS');

    // 4th pending registration rejected with 429 WAITLIST_FULL
    const capHit = await dispatchExpress<{ code: string }>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'waitlist_4' },
    });
    expect(capHit.status).toBe(429);
    expect(capHit.body.code).toBe('WAITLIST_FULL');

    // Approving one frees a waitlist slot
    const approveRes = await dispatchExpress<{ ok: boolean; user: UserAccount }>(
      created.app,
      {
        method: 'POST',
        path: `/api/admin/users/${createdIds[0]}/approve`,
        headers: { Cookie: adminCookie },
      },
    );
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.user.status).toBe('approved');

    const nowAllowed = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'waitlist_4' },
    });
    expect(nowAllowed.status).toBe(201);
  });

  it('enforces admin CRUD, self-protection, non-admin 403, and /api + /ws gating for pending/suspended/remote users', async () => {
    const cfg = makeTestConfig();
    const created = await createApp({
      config: cfg,
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // Unauthenticated /api/admin/users -> 401 AUTH_REQUIRED
    const unauthAdmin = await dispatchExpress<{ code: string }>(created.app, {
      method: 'GET',
      path: '/api/admin/users',
    });
    expect(unauthAdmin.status).toBe(401);
    expect(unauthAdmin.body.code).toBe('AUTH_REQUIRED');

    // Admin signs in
    const adminLogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: {
        username: 'owner_admin',
        adminSecret: 'super-secret-admin-key-999',
      },
    });
    const adminId = adminLogin.body.user!.id;
    const adminCookie = extractCookiePair(
      adminLogin.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    // Register a regular user (starts pending)
    const regUser = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'alice_dev' },
    });
    const aliceId = regUser.body.user!.id;
    const aliceCookie = extractCookiePair(
      regUser.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    // Pending user blocked on /api/settings (403 ACCOUNT_PENDING) and /ws (403 ACCOUNT_PENDING)
    const pendingSettings = await dispatchExpress<{ code: string }>(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: { Cookie: aliceCookie },
    });
    expect(pendingSettings.status).toBe(403);
    expect(pendingSettings.body.code).toBe('ACCOUNT_PENDING');

    const pendingWs = await authorizeWebSocketUpgrade(
      makeFakeIncomingMessage({
        remoteAddress: '127.0.0.1',
        headers: { Cookie: aliceCookie },
      }),
      cfg,
      created.services.storage,
    );
    expect(pendingWs).toMatchObject({
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_PENDING',
    });

    // Remote Funnel /ws tests: bad origin (403), locked (401), unlocked without session (401)
    const badOriginWs = await authorizeWebSocketUpgrade(
      makeFakeIncomingMessage({
        remoteAddress: '127.0.0.1',
        headers: { Origin: 'https://evil.example.com' },
      }),
      cfg,
      created.services.storage,
    );
    expect(badOriginWs).toMatchObject({
      allowed: false,
      statusCode: 403,
      code: 'ORIGIN_NOT_ALLOWED',
    });

    const remoteHeaders = {
      'Tailscale-Funnel-Request': '?1',
      'X-Forwarded-Proto': 'https',
      'X-Forwarded-For': '203.0.113.88',
    };
    const lockedWs = await authorizeWebSocketUpgrade(
      makeFakeIncomingMessage({
        remoteAddress: '127.0.0.1',
        headers: remoteHeaders,
      }),
      cfg,
      created.services.storage,
    );
    expect(lockedWs).toMatchObject({
      allowed: false,
      statusCode: 401,
      code: 'LOCKED',
    });

    const unlockRes = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/unlock',
      headers: remoteHeaders,
      body: { passphrase: 'test-funnel-passphrase-2026' },
    });
    const unlockCookie = extractCookiePair(
      unlockRes.headers,
      UNLOCK_COOKIE_NAME,
    ).cookiePair;

    const remoteUnauthWs = await authorizeWebSocketUpgrade(
      makeFakeIncomingMessage({
        remoteAddress: '127.0.0.1',
        headers: { ...remoteHeaders, Cookie: unlockCookie },
      }),
      cfg,
      created.services.storage,
    );
    expect(remoteUnauthWs).toMatchObject({
      allowed: false,
      statusCode: 401,
      code: 'AUTH_REQUIRED',
    });

    // Direct LAN /ws without session allowed (local smoke/LAN compatibility)
    const lanWs = await authorizeWebSocketUpgrade(
      makeFakeIncomingMessage({ remoteAddress: '10.0.0.55' }),
      cfg,
      created.services.storage,
    );
    expect(lanWs.allowed).toBe(true);

    // Admin lists users
    const listRes = await dispatchExpress<AdminUsersResponse>(created.app, {
      method: 'GET',
      path: '/api/admin/users',
      headers: { Cookie: adminCookie },
    });
    expect(listRes.status).toBe(200);
    expect(listRes.headers['cache-control']).toBe('no-store');
    expect(listRes.body.pendingCount).toBe(1);
    expect(listRes.body.maxPendingUsers).toBe(25);
    expect(listRes.body.users.find((u) => u.id === aliceId)?.activeSessionCount).toBe(1);

    // Approve Alice -> she can access /api/settings & remote /ws, but NOT /api/admin/users (403 ADMIN_REQUIRED)
    await dispatchExpress(created.app, {
      method: 'POST',
      path: `/api/admin/users/${aliceId}/approve`,
      headers: { Cookie: adminCookie },
    });

    const aliceSettings = await dispatchExpress(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: { Cookie: aliceCookie },
    });
    expect(aliceSettings.status).toBe(200);

    const aliceRemoteWs = await authorizeWebSocketUpgrade(
      makeFakeIncomingMessage({
        remoteAddress: '127.0.0.1',
        headers: {
          ...remoteHeaders,
          Cookie: `${unlockCookie}; ${aliceCookie}`,
        },
      }),
      cfg,
      created.services.storage,
    );
    expect(aliceRemoteWs.allowed).toBe(true);

    const aliceAdminDenied = await dispatchExpress<{ code: string }>(
      created.app,
      {
        method: 'GET',
        path: '/api/admin/users',
        headers: { Cookie: aliceCookie },
      },
    );
    expect(aliceAdminDenied.status).toBe(403);
    expect(aliceAdminDenied.body.code).toBe('ADMIN_REQUIRED');

    // Force-logout revokes Alice's active session immediately
    const forceLogout = await dispatchExpress<{
      ok: boolean;
      revokedSessions: number;
    }>(created.app, {
      method: 'POST',
      path: `/api/admin/users/${aliceId}/force-logout`,
      headers: { Cookie: adminCookie },
    });
    expect(forceLogout.status).toBe(200);
    expect(forceLogout.body.revokedSessions).toBe(1);

    const aliceMeAfterForce = await dispatchExpress<AuthSessionResponse>(
      created.app,
      {
        method: 'GET',
        path: '/api/auth/me',
        headers: { Cookie: aliceCookie },
      },
    );
    expect(aliceMeAfterForce.body.authenticated).toBe(false);

    // Alice logs back in, then admin suspends her -> session revoked + subsequent login gets 403 ACCOUNT_SUSPENDED
    const aliceRelogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'alice_dev' },
    });
    expect(aliceRelogin.status).toBe(200);

    const suspendRes = await dispatchExpress<{
      ok: boolean;
      user: UserAccount;
      revokedSessions: number;
    }>(created.app, {
      method: 'POST',
      path: `/api/admin/users/${aliceId}/suspend`,
      headers: { Cookie: adminCookie },
    });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.user.status).toBe('suspended');
    expect(suspendRes.body.revokedSessions).toBe(1);

    const aliceReloginSuspended = await dispatchExpress<AuthSessionResponse>(
      created.app,
      {
        method: 'POST',
        path: '/api/auth/login',
        body: { username: 'alice_dev' },
      },
    );
    const aliceSuspendedCookie = extractCookiePair(
      aliceReloginSuspended.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;
    const suspendedSettings = await dispatchExpress<{ code: string }>(
      created.app,
      {
        method: 'GET',
        path: '/api/settings',
        headers: { Cookie: aliceSuspendedCookie },
      },
    );
    expect(suspendedSettings.status).toBe(403);
    expect(suspendedSettings.body.code).toBe('ACCOUNT_SUSPENDED');

    const suspendedWs = await authorizeWebSocketUpgrade(
      makeFakeIncomingMessage({
        remoteAddress: '127.0.0.1',
        headers: { Cookie: aliceSuspendedCookie },
      }),
      cfg,
      created.services.storage,
    );
    expect(suspendedWs).toMatchObject({
      allowed: false,
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
    });

    // Self-protection: admin cannot suspend, force-logout, or delete self
    const selfSuspend = await dispatchExpress<{ code: string }>(created.app, {
      method: 'POST',
      path: `/api/admin/users/${adminId}/suspend`,
      headers: { Cookie: adminCookie },
    });
    expect(selfSuspend.status).toBe(400);
    expect(selfSuspend.body.code).toBe('CANNOT_MODIFY_SELF');

    const selfForceLogout = await dispatchExpress<{ code: string }>(
      created.app,
      {
        method: 'POST',
        path: `/api/admin/users/${adminId}/force-logout`,
        headers: { Cookie: adminCookie },
      },
    );
    expect(selfForceLogout.status).toBe(400);
    expect(selfForceLogout.body.code).toBe('CANNOT_MODIFY_SELF');

    const selfDelete = await dispatchExpress<{ code: string }>(created.app, {
      method: 'DELETE',
      path: `/api/admin/users/${adminId}`,
      headers: { Cookie: adminCookie },
    });
    expect(selfDelete.status).toBe(400);
    expect(selfDelete.body.code).toBe('CANNOT_MODIFY_SELF');

    // Delete Alice removes user + user-scoped data cleanly
    await created.services.storage.upsertPortfolioPosition(
      {
        id: 'pos-alice-nvda',
        symbol: 'NVDA',
        shares: 5,
        avgCost: 100,
        costCurrency: 'USD',
        notes: null,
        updatedAt: new Date().toISOString(),
      },
      aliceId,
    );
    const delAlice = await dispatchExpress<{ ok: boolean; deletedUserId: string }>(
      created.app,
      {
        method: 'DELETE',
        path: `/api/admin/users/${aliceId}`,
        headers: { Cookie: adminCookie },
      },
    );
    expect(delAlice.status).toBe(200);
    expect(delAlice.body.deletedUserId).toBe(aliceId);
    expect(await created.services.storage.getUserById(aliceId)).toBeNull();
    expect(await created.services.storage.getPortfolioPositions(aliceId)).toEqual(
      [],
    );
  });

  it('records & scrubs activity_logs, supports admin filtering, and prunes by 5,000-row cap and 30-day retention', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // Admin signs in and performs mutations
    const adminLogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: {
        username: 'owner_admin',
        adminSecret: 'super-secret-admin-key-999',
      },
    });
    const adminCookie = extractCookiePair(
      adminLogin.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    await dispatchExpress(created.app, {
      method: 'PUT',
      path: '/api/settings',
      headers: { Cookie: adminCookie },
      body: { theme: 'twilight' },
    });
    await dispatchExpress(created.app, {
      method: 'PUT',
      path: '/api/portfolio/NVDA',
      headers: { Cookie: adminCookie },
      body: { shares: 10, avgCost: 130, costCurrency: 'USD' },
    });

    // Verify secret scrubbing & metadata truncation <= 1024 bytes
    await created.services.storage.recordActivityLog({
      eventType: 'login',
      userId: adminLogin.body.user!.id,
      username: 'owner_admin',
      ip: '127.0.0.1',
      route: 'POST /api/auth/login',
      statusCode: 200,
      metadata: {
        adminSecret: 'DO_NOT_LEAK',
        passphrase: 'ALSO_DO_NOT_LEAK',
        token: 'SECRET_TOKEN',
        safeField: 'visible',
        hugeBlob: 'x'.repeat(2000),
      },
    });

    const logsRes = await dispatchExpress<AdminActivityLogsResponse>(
      created.app,
      {
        method: 'GET',
        path: '/api/admin/logs?username=owner_admin&limit=20',
        headers: { Cookie: adminCookie },
      },
    );
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.retentionDays).toBe(30);
    expect(logsRes.body.maxRows).toBe(5000);
    expect(logsRes.body.logs.some((l) => l.eventType === 'settings_mutation')).toBe(
      true,
    );
    expect(logsRes.body.logs.some((l) => l.eventType === 'portfolio_mutation')).toBe(
      true,
    );

    const scrubbedLog = logsRes.body.logs[0]!;
    const serializedMeta = JSON.stringify(scrubbedLog.metadata);
    expect(serializedMeta).not.toContain('DO_NOT_LEAK');
    expect(serializedMeta).not.toContain('SECRET_TOKEN');
    expect(Buffer.byteLength(serializedMeta, 'utf8')).toBeLessThanOrEqual(1024);

    // Filter by eventType
    const filtered = await dispatchExpress<AdminActivityLogsResponse>(
      created.app,
      {
        method: 'GET',
        path: '/api/admin/logs?eventType=portfolio_mutation',
        headers: { Cookie: adminCookie },
      },
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.logs.length).toBeGreaterThanOrEqual(1);
    expect(
      filtered.body.logs.every((l) => l.eventType === 'portfolio_mutation'),
    ).toBe(true);

    // Retention pruning: insert 1 old row (>30d) + 30 fresh rows, prune to maxRows=10, retentionDays=30
    const oldIso = new Date(Date.now() - 45 * 86_400_000).toISOString();
    await created.services.storage.recordActivityLog({
      eventType: 'login',
      username: 'ancient_user',
      createdAt: oldIso,
    });
    for (let i = 0; i < 30; i++) {
      await created.services.storage.recordActivityLog({
        eventType: 'watchlist_mutation',
        username: `burst_${i}`,
      });
    }

    const prunedCount = await created.services.storage.pruneActivityLogs(10, 30);
    expect(prunedCount).toBeGreaterThanOrEqual(21);

    const afterPrune = await created.services.storage.listActivityLogs({
      limit: 100,
    });
    expect(afterPrune.total).toBe(10);
    expect(
      afterPrune.logs.some((l) => l.username === 'ancient_user'),
    ).toBe(false);

    // Nightly maintenance also prunes aged activity logs (>30 days)
    await created.services.storage.recordActivityLog({
      eventType: 'logout',
      username: 'stale_nightly_user',
      createdAt: oldIso,
    });
    const nightly = await created.services.storage.runNightlyMaintenance();
    expect((nightly.prunedActivityLogs ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('supports self-service DELETE /api/auth/me for regular users (approved/pending), blocks admins (403), and requires auth (401)', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // 1. Unauthenticated DELETE /api/auth/me -> 401 AUTH_REQUIRED
    const unauthDel = await dispatchExpress<{ code: string }>(created.app, {
      method: 'DELETE',
      path: '/api/auth/me',
    });
    expect(unauthDel.status).toBe(401);
    expect(unauthDel.body.code).toBe('AUTH_REQUIRED');

    // 2. Admin signs in and attempts self-delete -> 403 ADMIN_DELETE_FORBIDDEN, account intact
    const adminLogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: {
        username: 'owner_admin',
        adminSecret: 'super-secret-admin-key-999',
      },
    });
    expect(adminLogin.status).toBe(200);
    const adminId = adminLogin.body.user!.id;
    const adminCookie = extractCookiePair(
      adminLogin.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    const adminSelfDel = await dispatchExpress<{ code: string; error: string }>(
      created.app,
      {
        method: 'DELETE',
        path: '/api/auth/me',
        headers: { Cookie: adminCookie },
      },
    );
    expect(adminSelfDel.status).toBe(403);
    expect(adminSelfDel.body.code).toBe('ADMIN_DELETE_FORBIDDEN');
    expect(await created.services.storage.getUserById(adminId)).not.toBeNull();

    // 3. Pending regular user registers and self-deletes -> 200, deletes user + session + clears cookie + logs account_deleted
    const pendingReg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'pending_self_del' },
    });
    expect(pendingReg.status).toBe(201);
    const pendingId = pendingReg.body.user!.id;
    const pendingCookie = extractCookiePair(
      pendingReg.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    const pendingDel = await dispatchExpress<{
      ok: boolean;
      deletedUserId: string;
    }>(created.app, {
      method: 'DELETE',
      path: '/api/auth/me',
      headers: { Cookie: pendingCookie },
    });
    expect(pendingDel.status).toBe(200);
    expect(pendingDel.body).toEqual({ ok: true, deletedUserId: pendingId });
    const pendingClearedCookie = extractCookiePair(
      pendingDel.headers,
      SESSION_COOKIE_NAME,
    ).fullHeader;
    expect(pendingClearedCookie).toContain('Max-Age=0');
    expect(pendingClearedCookie).not.toContain('; Secure');
    expect(await created.services.storage.getUserById(pendingId)).toBeNull();

    // 4. Approved regular user with scoped portfolio data self-deletes -> 200, removes user + scoped data + logs account_deleted
    const approvedReg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'approved_self_del' },
    });
    const approvedId = approvedReg.body.user!.id;
    const approvedCookie = extractCookiePair(
      approvedReg.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    await dispatchExpress(created.app, {
      method: 'POST',
      path: `/api/admin/users/${approvedId}/approve`,
      headers: { Cookie: adminCookie },
    });
    await created.services.storage.upsertPortfolioPosition(
      {
        id: 'pos-self-del-nvda',
        symbol: 'NVDA',
        shares: 4,
        avgCost: 120,
        costCurrency: 'USD',
        notes: null,
        updatedAt: new Date().toISOString(),
      },
      approvedId,
    );

    const approvedDel = await dispatchExpress<{
      ok: boolean;
      deletedUserId: string;
    }>(created.app, {
      method: 'DELETE',
      path: '/api/auth/me',
      headers: { Cookie: approvedCookie },
    });
    expect(approvedDel.status).toBe(200);
    expect(approvedDel.body).toEqual({ ok: true, deletedUserId: approvedId });
    expect(await created.services.storage.getUserById(approvedId)).toBeNull();
    expect(
      await created.services.storage.getPortfolioPositions(approvedId),
    ).toEqual([]);

    // Old session cookie is now invalid
    const meAfterDel = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Cookie: approvedCookie },
    });
    expect(meAfterDel.body.authenticated).toBe(false);

    // Activity logs recorded account_deleted for both regular users
    const logsRes = await dispatchExpress<AdminActivityLogsResponse>(
      created.app,
      {
        method: 'GET',
        path: '/api/admin/logs?eventType=account_deleted',
        headers: { Cookie: adminCookie },
      },
    );
    expect(logsRes.status).toBe(200);
    const deletedUsernames = logsRes.body.logs.map((l) => l.username);
    expect(deletedUsernames).toContain('pending_self_del');
    expect(deletedUsernames).toContain('approved_self_del');
    expect(logsRes.body.logs.every((l) => l.route === '/api/auth/me')).toBe(true);
    expect(logsRes.body.logs.every((l) => l.statusCode === 200)).toBe(true);
  });

  it('disconnects active WS and SSE connections on force-logout, suspend, logout, and delete', async () => {
    const cfg = makeTestConfig();
    const created = await createApp({
      config: cfg,
      disableLiveNetwork: true,
      disableDiscord: true,
    });

    const server = http.createServer(created.app);
    server.on('upgrade', (req, socket, head) => {
      void (async () => {
        try {
          const auth = await authorizeWebSocketUpgrade(
            req,
            cfg,
            created.services.storage,
          );
          if (!auth.allowed) {
            socket.destroy();
            return;
          }
          created.wss.handleUpgrade(req, socket, head, (ws) => {
            (
              req as IncomingMessage & { meridianUserId?: string | null }
            ).meridianUserId = auth.user?.id ?? null;
            created.wss.emit('connection', ws, req);
          });
        } catch {
          socket.destroy();
        }
      })();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as AddressInfo).port;

    const openSockets: WebSocket[] = [];
    const openSseReqs: http.ClientRequest[] = [];

    cleanups.push(async () => {
      for (const ws of openSockets) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
      for (const req of openSseReqs) {
        try {
          req.destroy();
        } catch {
          // ignore
        }
      }
      await created.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    });

    const openWs = (cookie?: string): Promise<WebSocket> =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/ws`,
          cookie ? { headers: { Cookie: cookie } } : undefined,
        );
        openSockets.push(ws);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      });

    const waitWsClose = (
      ws: WebSocket,
    ): Promise<{ code: number; reason: string }> =>
      new Promise((resolve) => {
        ws.once('close', (code, reason) => {
          resolve({ code, reason: reason.toString('utf8') });
        });
      });

    const openSse = (
      cookie: string,
    ): Promise<{ res: http.IncomingMessage; ended: Promise<void> }> =>
      new Promise((resolve, reject) => {
        const req = http.get(
          `http://127.0.0.1:${port}/api/stream`,
          { headers: { Cookie: cookie } },
          (res) => {
            const ended = new Promise<void>((resEnd) => {
              res.once('end', () => resEnd());
              res.once('close', () => resEnd());
            });
            res.resume();
            resolve({ res, ended });
          },
        );
        openSseReqs.push(req);
        req.once('error', reject);
      });

    // Sign in as admin + register & approve regular user
    const adminLogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: {
        username: 'owner_admin',
        adminSecret: 'super-secret-admin-key-999',
      },
    });
    const adminCookie = extractCookiePair(
      adminLogin.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    const reg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'realtime_user' },
    });
    const userId = reg.body.user!.id;
    let userCookie = extractCookiePair(
      reg.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    await dispatchExpress(created.app, {
      method: 'POST',
      path: `/api/admin/users/${userId}/approve`,
      headers: { Cookie: adminCookie },
    });

    // Unauthenticated LAN WS stays untouched when user connections are revoked
    const anonWs = await openWs();
    const userWs1 = await openWs(userCookie);
    const userSse1 = await openSse(userCookie);
    expect(created.realtime.getClientCount()).toBe(3);

    // 1. Admin force-logout disconnects user WS (4001) + SSE, leaves anon WS open
    const ws1Closed = waitWsClose(userWs1);
    const forceRes = await dispatchExpress(created.app, {
      method: 'POST',
      path: `/api/admin/users/${userId}/force-logout`,
      headers: { Cookie: adminCookie },
    });
    expect(forceRes.status).toBe(200);
    await expect(ws1Closed).resolves.toEqual({
      code: 4001,
      reason: 'Session revoked',
    });
    await userSse1.ended;
    expect(created.realtime.getClientCount()).toBe(1);
    expect(anonWs.readyState).toBe(WebSocket.OPEN);

    // 2. User self-logout disconnects user's active WS & SSE
    const relogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'realtime_user' },
    });
    userCookie = extractCookiePair(
      relogin.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    const userWs2 = await openWs(userCookie);
    const userSse2 = await openSse(userCookie);
    expect(created.realtime.getClientCount()).toBe(3);

    const ws2Closed = waitWsClose(userWs2);
    const logoutRes = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { Cookie: userCookie },
    });
    expect(logoutRes.status).toBe(200);
    await expect(ws2Closed).resolves.toEqual({
      code: 4001,
      reason: 'Session revoked',
    });
    await userSse2.ended;
    expect(created.realtime.getClientCount()).toBe(1);

    // 3. Admin suspend disconnects user's active WS
    const relogin2 = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'realtime_user' },
    });
    userCookie = extractCookiePair(
      relogin2.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    const userWs3 = await openWs(userCookie);
    const ws3Closed = waitWsClose(userWs3);
    const suspendRes = await dispatchExpress(created.app, {
      method: 'POST',
      path: `/api/admin/users/${userId}/suspend`,
      headers: { Cookie: adminCookie },
    });
    expect(suspendRes.status).toBe(200);
    await expect(ws3Closed).resolves.toEqual({
      code: 4001,
      reason: 'Session revoked',
    });
    expect(created.realtime.getClientCount()).toBe(1);

    // 4. User self-delete disconnects active WS
    await dispatchExpress(created.app, {
      method: 'POST',
      path: `/api/admin/users/${userId}/approve`,
      headers: { Cookie: adminCookie },
    });
    const relogin3 = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'realtime_user' },
    });
    userCookie = extractCookiePair(
      relogin3.headers,
      SESSION_COOKIE_NAME,
    ).cookiePair;

    const userWs4 = await openWs(userCookie);
    const ws4Closed = waitWsClose(userWs4);
    const delSelfRes = await dispatchExpress(created.app, {
      method: 'DELETE',
      path: '/api/auth/me',
      headers: { Cookie: userCookie },
    });
    expect(delSelfRes.status).toBe(200);
    await expect(ws4Closed).resolves.toEqual({
      code: 4001,
      reason: 'Session revoked',
    });
    expect(created.realtime.getClientCount()).toBe(1);
    expect(anonWs.readyState).toBe(WebSocket.OPEN);
  });
});
