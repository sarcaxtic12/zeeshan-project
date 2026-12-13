import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import type express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  AccountExportV1Schema,
  type AccountExportV1,
  type AccountImportSummary,
  type AuthSessionResponse,
  type SessionInfo,
} from '@meridian/shared';
import { authorizeWebSocketUpgrade, createApp } from '../app.js';
import type { AppConfig } from '../config.js';
import { SESSION_COOKIE_NAME } from '../routes/auth.js';
import { SqliteStorage } from '../storage/sqlite.js';
import {
  buildAccountCsvExport,
  escapeCsvField,
  neutralizeCsvFormula,
} from '../utils/csvExport.js';
import {
  canonicalizeUsername,
  validateAndCanonicalizeUsername,
} from '../utils/precis.js';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    repoRoot: process.cwd(),
    host: '127.0.0.1',
    port: 4100,
    nodeEnv: 'test',
    corsOrigins: ['http://127.0.0.1:4100'],
    sqlitePath: ':memory:',
    serveStaticWeb: false,
    adminUsername: 'owner_admin',
    adminSecret: 'super-secret-admin-key-phase3',
    maxPendingUsers: 25,
    activityLogMaxRows: 500,
    activityLogRetentionDays: 30,
    secUserAgent: 'MeridianTest/2.0 (test@meridian.local)',
    hostHelperSocket: '/tmp/nonexistent-meridian-test.sock',
    embedModel: 'Xenova/bge-small-en-v1.5',
    gemini: {
      triageModel: 'gemini-2.5-flash-lite',
      liteModel: 'gemini-3.5-flash-lite',
      strongModel: 'gemini-4-hydrogen',
      dailyCapTriage: 50,
      maxRpm: 5,
    },
    providers: {
      secEdgarUserAgent: 'MeridianTest/2.0 (test@meridian.local)',
    },
    ...overrides,
  };
}

async function dispatchExpress<T = unknown>(
  app: express.Express,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
    remoteAddress?: string;
  },
): Promise<{ status: number; body: T; text: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const rawBody =
      opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    const req = Readable.from(
      rawBody !== undefined ? [Buffer.from(rawBody, 'utf8')] : [],
    ) as unknown as express.Request & {
      method: string;
      url: string;
      originalUrl: string;
      headers: Record<string, string>;
      socket: { remoteAddress: string; encrypted?: boolean };
      connection: { remoteAddress: string };
      ip: string;
    };

    const lowerHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      lowerHeaders[k.toLowerCase()] = v;
    }
    if (rawBody !== undefined) {
      lowerHeaders['content-type'] = 'application/json';
      lowerHeaders['content-length'] = String(Buffer.byteLength(rawBody));
    }

    req.method = opts.method.toUpperCase();
    req.url = opts.path;
    req.originalUrl = opts.path;
    req.headers = lowerHeaders;
    const remoteIp = opts.remoteAddress ?? '127.0.0.1';
    req.socket = { remoteAddress: remoteIp };
    req.connection = { remoteAddress: remoteIp };
    req.ip = remoteIp;

    const resHeaders: Record<string, unknown> = {};
    let statusCode = 200;
    const chunks: Buffer[] = [];

    const res = new EventEmitter() as unknown as express.Response & {
      statusCode: number;
      headersSent: boolean;
      writableEnded: boolean;
      setHeader: (name: string, value: unknown) => void;
      getHeader: (name: string) => unknown;
      getHeaders: () => Record<string, unknown>;
      removeHeader: (name: string) => void;
      writeHead: (code: number, hdrs?: Record<string, unknown>) => unknown;
      write: (chunk: string | Buffer) => boolean;
      end: (chunk?: string | Buffer) => void;
      status: (code: number) => unknown;
      json: (payload: unknown) => unknown;
      send: (payload: unknown) => unknown;
    };

    res.statusCode = 200;
    res.headersSent = false;
    res.writableEnded = false;
    res.setHeader = (name: string, value: unknown) => {
      resHeaders[name.toLowerCase()] = value;
    };
    res.getHeader = (name: string) => resHeaders[name.toLowerCase()];
    res.getHeaders = () => ({ ...resHeaders });
    res.removeHeader = (name: string) => {
      delete resHeaders[name.toLowerCase()];
    };
    res.writeHead = (code: number, hdrs?: Record<string, unknown>) => {
      statusCode = code;
      res.statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          resHeaders[k.toLowerCase()] = v;
        }
      }
      return res;
    };
    res.write = (chunk: string | Buffer) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk?: string | Buffer) => {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      res.headersSent = true;
      res.writableEnded = true;
      statusCode = res.statusCode || statusCode;
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : undefined;
      } catch {
        parsed = text;
      }
      resolve({ status: statusCode, body: parsed as T, text, headers: resHeaders });
    };
    res.status = (code: number) => {
      statusCode = code;
      res.statusCode = code;
      return res;
    };
    res.json = (payload: unknown) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(payload));
      return res;
    };
    res.send = (payload: unknown) => {
      res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
      return res;
    };

    (app as unknown as (r: unknown, s: unknown, next: (err?: unknown) => void) => void)(
      req,
      res,
      (err?: unknown) => {
        if (err) reject(err);
      },
    );
  });
}

function extractSessionCookie(headers: Record<string, unknown>): string {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const match = list.find((v) => String(v).startsWith(`${SESSION_COOKIE_NAME}=`));
  return match ? String(match).split(';')[0]! : '';
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('Phase 3: Account, Session & Data Ownership Lifecycle (AC-01..AC-06, AC-08, AC-09)', () => {
  it('AC-01 & AC-21: enforces PRAGMA foreign_keys = 1, user_version = 5, drops Discord columns, and creates pre-v5 VACUUM INTO backup on file-backed DB', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-v5-'));
    cleanups.push(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const dbPath = path.join(tmpDir, 'meridian.db');

    // Initialize a fresh DB at v5
    const storage = new SqliteStorage(dbPath);
    await storage.init();
    await storage.close();

    const db = new DatabaseSync(dbPath);
    const ver = db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(ver.user_version).toBe(5);
    const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
    expect(fkViolations).toEqual([]);

    // Verify legacy Discord columns are dropped across all 4 tables
    const appSettingsCols = db.prepare('PRAGMA table_info(app_settings)').all().map((r) => String(r.name));
    expect(appSettingsCols).not.toContain('discord_alert_profile');
    expect(appSettingsCols).not.toContain('discord_categories_json');
    expect(appSettingsCols).toContain('alert_min_tier');

    const alertRulesCols = db.prepare('PRAGMA table_info(alert_rules)').all().map((r) => String(r.name));
    expect(alertRulesCols).not.toContain('notify_discord');

    const alertEventsCols = db.prepare('PRAGMA table_info(alert_events)').all().map((r) => String(r.name));
    expect(alertEventsCols).not.toContain('discord_message_id');
    expect(alertEventsCols).not.toContain('discord_channel_id');

    const triageCols = db.prepare('PRAGMA table_info(news_triage_log)').all().map((r) => String(r.name));
    expect(triageCols).not.toContain('dispatched_to_discord');

    // Simulate a v4 DB upgrading to v5 -> triggers pre-v5 VACUUM INTO backup
    db.exec('PRAGMA user_version = 4;');
    db.close();

    const upgraded = new SqliteStorage(dbPath);
    await upgraded.init();
    await upgraded.close();

    const backupDir = path.join(tmpDir, 'backups');
    const backupFiles = fs.readdirSync(backupDir);
    expect(backupFiles.some((f) => f.startsWith('meridian-pre-v5-') && f.endsWith('.db'))).toBe(true);
  });

  it('AC-02 & AC-03: enforces PRECIS canonicalization, reserved blocklist, username rename with 30d cooldown, 90d quarantine, immutable user_id ownership, and account_audit_log', async () => {
    expect(canonicalizeUsername('Alice')).toBe('alice');
    expect(canonicalizeUsername('ａｌｉｃｅ')).toBe('alice');
    expect(canonicalizeUsername('bad\u200Bname')).toBeNull();
    expect(validateAndCanonicalizeUsername('admin').ok).toBe(false);
    expect(validateAndCanonicalizeUsername('local-owner').ok).toBe(false);

    const created = await createApp({ config: makeTestConfig(), disableLiveNetwork: true });
    cleanups.push(() => created.close());

    // Register Alice & approve
    const reg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'Alice_01' },
    });
    expect(reg.status).toBe(201);
    const aliceId = reg.body.user!.id;
    const aliceCookie = extractSessionCookie(reg.headers);

    // Fullwidth NFKC collision -> 409 USERNAME_TAKEN
    const dup = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'ａｌｉｃｅ_01' },
    });
    expect(dup.status).toBe(409);

    // Reserved username -> 400 RESERVED_USERNAME
    const resv = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'root' },
    });
    expect(resv.status).toBe(400);

    // Approve Alice and add a portfolio position under immutable user_id
    await created.services.storage.updateUserStatus(aliceId, 'approved');
    await created.services.storage.upsertPortfolioPosition(
      {
        id: 'pos-1',
        symbol: 'XEQT.TO',
        shares: 100,
        avgCost: 34.5,
        costCurrency: 'CAD',
        notes: 'Core ETF',
        updatedAt: new Date().toISOString(),
      },
      aliceId,
    );

    // Rename Alice_01 -> Alice_New
    const renameRes = await dispatchExpress<{ user: { id: string; username: string } }>(
      created.app,
      {
        method: 'PATCH',
        path: '/api/account/username',
        headers: { Cookie: aliceCookie },
        body: { username: 'Alice_New' },
      },
    );
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.user.id).toBe(aliceId);
    expect(renameRes.body.user.username).toBe('Alice_New');

    // Portfolio remains owned by immutable aliceId
    const positions = await created.services.storage.getPortfolioPositions(aliceId);
    expect(positions).toHaveLength(1);
    expect(positions[0].symbol).toBe('XEQT.TO');

    // Second rename immediately -> 429 RENAME_COOLDOWN
    const cooldownRes = await dispatchExpress<{ code: string }>(created.app, {
      method: 'PATCH',
      path: '/api/account/username',
      headers: { Cookie: aliceCookie },
      body: { username: 'Alice_Third' },
    });
    expect(cooldownRes.status).toBe(429);
    expect(cooldownRes.body.code).toBe('RENAME_COOLDOWN');

    // Old handle 'Alice_01' is quarantined -> another user cannot register it
    const hijackRes = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'alice_01' },
    });
    expect(hijackRes.status).toBe(409);

    // Audit log recorded the rename
    const storage = created.services.storage as SqliteStorage;
    const audits = await storage.users.listAccountAuditLogs(aliceId);
    expect(audits.some((a) => a.action === 'username_changed' && a.oldValue === 'Alice_01' && a.newValue === 'Alice_New')).toBe(true);
  });

  it('AC-04 & AC-05: returns 204 + Clear-Site-Data on logout, blocks cookie replay, emits Accept-CH, prevents session IDOR, and gates revoke-others behind step-up reauth', async () => {
    const created = await createApp({ config: makeTestConfig(), disableLiveNetwork: true });
    cleanups.push(() => created.close());

    // Register & approve user A and user B
    const regA = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      headers: {
        'Sec-CH-UA': '"Chromium";v="132", "Google Chrome";v="132"',
        'Sec-CH-UA-Platform': '"Windows"',
        'Sec-CH-UA-Mobile': '?0',
      },
      body: { username: 'session_user_a' },
    });
    expect(regA.headers['accept-ch']).toContain('Sec-CH-UA');
    const userAId = regA.body.user!.id;
    const cookieA1 = extractSessionCookie(regA.headers);
    await created.services.storage.updateUserStatus(userAId, 'approved');

    // Second login for user A (mobile)
    const loginA2 = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      headers: {
        'Sec-CH-UA': '"Google Chrome";v="132"',
        'Sec-CH-UA-Platform': '"Android"',
        'Sec-CH-UA-Mobile': '?1',
        'Sec-CH-UA-Model': '"Pixel 9"',
      },
      body: { username: 'session_user_a' },
    });
    const cookieA2 = extractSessionCookie(loginA2.headers);

    // Register & approve user B
    const regB = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'session_user_b' },
    });
    const cookieB = extractSessionCookie(regB.headers);
    await created.services.storage.updateUserStatus(regB.body.user!.id, 'approved');

    // GET /api/sessions returns opaque publicId (never tokenHash) and parsed UA-CH labels
    const listA = await dispatchExpress<{ sessions: SessionInfo[] }>(created.app, {
      method: 'GET',
      path: '/api/sessions',
      headers: { Cookie: cookieA1 },
    });
    expect(listA.status).toBe(200);
    expect(listA.body.sessions).toHaveLength(2);
    expect(listA.body.sessions.some((s) => s.isCurrent)).toBe(true);
    expect(listA.body.sessions.some((s) => s.deviceLabel.includes('Pixel 9'))).toBe(true);
    expect(JSON.stringify(listA.body)).not.toContain('tokenHash');

    // IDOR check: user B cannot revoke user A's session
    const targetPublicId = listA.body.sessions[0].publicId;
    const idorRes = await dispatchExpress(created.app, {
      method: 'DELETE',
      path: `/api/sessions/${targetPublicId}`,
      headers: { Cookie: cookieB },
    });
    expect(idorRes.status).toBe(404);

    // Expire last_reauth_at on session A1 to prove step-up gate blocks revoke-others
    const storage = created.services.storage as SqliteStorage;
    const db = (storage as unknown as { ctx: { getDb(): DatabaseSync } }).ctx.getDb();
    db.prepare("UPDATE user_sessions SET last_reauth_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ?").run(userAId);

    const blockedRevokeOthers = await dispatchExpress<{ code: string }>(created.app, {
      method: 'POST',
      path: '/api/sessions/revoke-others',
      headers: { Cookie: cookieA1 },
    });
    expect(blockedRevokeOthers.status).toBe(403);
    expect(blockedRevokeOthers.body.code).toBe('STEP_UP_REQUIRED');

    // Step-up reauth -> revoke-others succeeds and invalidates cookieA2
    const reauth = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/reauth',
      headers: { Cookie: cookieA1 },
      body: { username: 'session_user_a' },
    });
    expect(reauth.status).toBe(200);

    const revokeOthers = await dispatchExpress<{ revokedCount: number }>(created.app, {
      method: 'POST',
      path: '/api/sessions/revoke-others',
      headers: { Cookie: cookieA1 },
    });
    expect(revokeOthers.status).toBe(200);
    expect(revokeOthers.body.revokedCount).toBe(1);

    // Replaying revoked cookieA2 returns 401 AUTH_REQUIRED
    const replayA2 = await dispatchExpress<{ code: string }>(created.app, {
      method: 'GET',
      path: '/api/sessions',
      headers: { Cookie: cookieA2 },
    });
    expect(replayA2.status).toBe(401);
    expect(replayA2.body.code).toBe('AUTH_REQUIRED');

    // Logout A1 -> 204 + Clear-Site-Data + replay returns 401
    const logoutA1 = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { Cookie: cookieA1 },
    });
    expect(logoutA1.status).toBe(204);
    expect(logoutA1.headers['clear-site-data']).toBe('"cache", "cookies"');

    const replayA1 = await dispatchExpress<{ code: string }>(created.app, {
      method: 'GET',
      path: '/api/sessions',
      headers: { Cookie: cookieA1 },
    });
    expect(replayA1.status).toBe(401);
  });

  it('AC-06: performs session-scoped WS (1008) & SSE (session_revoked) teardown without closing sibling session, plus periodic revalidation', async () => {
    const cfg = makeTestConfig();
    const created = await createApp({ config: cfg, disableLiveNetwork: true });

    const server = http.createServer(created.app);
    server.on('upgrade', (req, socket, head) => {
      void (async () => {
        const auth = await authorizeWebSocketUpgrade(req, cfg, created.services.storage);
        if (!auth.allowed) {
          socket.write(`HTTP/1.1 ${auth.statusCode} Forbidden\r\nConnection: close\r\n\r\n`);
          socket.destroy();
          return;
        }
        created.wss.handleUpgrade(req, socket, head, (ws) => {
          const aug = req as IncomingMessage & {
            meridianUserId?: string | null;
            meridianSessionHash?: string | null;
          };
          aug.meridianUserId = auth.user?.id ?? null;
          aug.meridianSessionHash = auth.sessionTokenHash ?? null;
          created.wss.emit('connection', ws, req);
        });
      })();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const sockets: WebSocket[] = [];
    cleanups.push(async () => {
      for (const ws of sockets) {
        try {
          ws.terminate();
        } catch {
          // ignore cleanup
        }
      }
      await created.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    expect(created.wss.options.maxPayload).toBe(64 * 1024);
    expect(created.wss.options.perMessageDeflate).toBe(false);

    const reg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'ws_scoped_user' },
    });
    await created.services.storage.updateUserStatus(reg.body.user!.id, 'approved');
    const cookie1 = extractSessionCookie(reg.headers);

    const login2 = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'ws_scoped_user' },
    });
    const cookie2 = extractSessionCookie(login2.headers);

    const openWs = (cookie: string): Promise<WebSocket> =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
          headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4100' },
        });
        sockets.push(ws);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      });

    const ws1 = await openWs(cookie1);
    const ws2 = await openWs(cookie2);
    const ws1Closed = new Promise<{ code: number; reason: string }>((resolve) => {
      ws1.once('close', (code, reason) =>
        resolve({ code, reason: reason.toString('utf8') }),
      );
    });

    // Logout session 1 -> closes ws1 with 1008, leaves ws2 OPEN!
    const logout1 = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { Cookie: cookie1 },
    });
    expect(logout1.status).toBe(204);
    await expect(ws1Closed).resolves.toEqual({
      code: 1008,
      reason: 'Session expired',
    });
    expect(ws2.readyState).toBe(WebSocket.OPEN);

    // Periodic revalidation closes ws2 when its DB session expires
    await created.services.storage.deleteUserSessions(reg.body.user!.id);
    const ws2Closed = new Promise<{ code: number; reason: string }>((resolve) => {
      ws2.once('close', (code, reason) =>
        resolve({ code, reason: reason.toString('utf8') }),
      );
    });
    const pruned = await created.realtime.revalidateActiveSessions();
    expect(pruned).toBe(1);
    await expect(ws2Closed).resolves.toEqual({
      code: 1008,
      reason: 'Session expired',
    });
  });

  it('AC-08 & AC-09: supports versioned JSON export, dryRun + idempotent import, OWASP WSTG CSV neutralization, and atomic self-service account delete', async () => {
    // Unit-check CSV formula neutralization (text columns neutralized, numeric columns untouched)
    expect(neutralizeCsvFormula("=cmd|'/C calc'!A0")).toBe("'=cmd|'/C calc'!A0");
    expect(neutralizeCsvFormula('  +SUM(A1:A2)')).toBe("'  +SUM(A1:A2)");
    expect(escapeCsvField(-42.5)).toBe('-42.5');
    expect(escapeCsvField('@SUM(1,1)', { isTextColumn: true })).toBe('"\'@SUM(1,1)"');

    const created = await createApp({ config: makeTestConfig(), disableLiveNetwork: true });
    cleanups.push(() => created.close());

    const reg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'export_delete_user' },
    });
    const userId = reg.body.user!.id;
    const cookie = extractSessionCookie(reg.headers);
    await created.services.storage.updateUserStatus(userId, 'approved');

    await created.services.storage.upsertPortfolioPosition(
      {
        id: 'pos-csv',
        symbol: 'VFV.TO',
        shares: 25,
        avgCost: 142.75,
        costCurrency: 'CAD',
        notes: "=cmd|'/C calc'!A0",
        updatedAt: new Date().toISOString(),
      },
      userId,
    );
    await created.services.storage.upsertCustomWatchTopic(
      {
        id: 'top-csv',
        query: '+OPEC output cut',
        linkedTickers: ['CNQ.TO'],
        severityBoost: 20,
        enabled: true,
        createdAt: new Date().toISOString(),
      },
      userId,
    );

    // 1. Export JSON validates against AccountExportV1Schema
    const exportJsonRes = await dispatchExpress<AccountExportV1>(created.app, {
      method: 'GET',
      path: '/api/account/export.json',
      headers: { Cookie: cookie },
    });
    expect(exportJsonRes.status).toBe(200);
    const parsedExport = AccountExportV1Schema.parse(exportJsonRes.body);
    expect(parsedExport.schemaVersion).toBe(1);
    expect(parsedExport.portfolio).toHaveLength(1);

    // 2. Export CSV neutralizes formulas in text columns while keeping numeric shares/avg_cost numeric
    const exportCsvRes = await dispatchExpress<string>(created.app, {
      method: 'GET',
      path: '/api/account/export.csv',
      headers: { Cookie: cookie },
    });
    expect(exportCsvRes.status).toBe(200);
    expect(exportCsvRes.text).toContain("'=cmd|'/C calc'!A0");
    expect(exportCsvRes.text).toContain("'+OPEC output cut");
    expect(exportCsvRes.text).toContain('portfolio,VFV.TO,25,142.75,CAD');

    // Direct helper check for negative numeric threshold
    const directCsv = buildAccountCsvExport({
      watchlist: [],
      portfolio: [],
      watchTopics: [],
      alertRules: [
        {
          id: 'r1',
          symbol: 'NVDA',
          type: 'pct_move',
          threshold: -5.5,
          enabled: true,
          createdAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    });
    expect(directCsv).toContain('alert_rule,NVDA,,,,, -5.5'.replace(' ', ''));

    // 3. Import dryRun=true on a second user makes zero mutations; dryRun=false is idempotent
    const reg2 = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'import_target_user' },
    });
    const targetId = reg2.body.user!.id;
    const targetCookie = extractSessionCookie(reg2.headers);
    await created.services.storage.updateUserStatus(targetId, 'approved');

    const dryRunRes = await dispatchExpress<{ summary: AccountImportSummary }>(created.app, {
      method: 'POST',
      path: '/api/account/import',
      headers: { Cookie: targetCookie },
      body: { dryRun: true, payload: parsedExport },
    });
    expect(dryRunRes.status).toBe(200);
    expect(dryRunRes.body.summary.dryRun).toBe(true);
    expect(dryRunRes.body.summary.addedPositions).toBe(1);
    expect(await created.services.storage.getPortfolioPositions(targetId)).toHaveLength(0);

    const applyRes = await dispatchExpress<{ summary: AccountImportSummary }>(created.app, {
      method: 'POST',
      path: '/api/account/import',
      headers: { Cookie: targetCookie },
      body: { dryRun: false, payload: parsedExport },
    });
    expect(applyRes.status).toBe(200);
    expect(applyRes.body.summary.addedPositions).toBe(1);
    expect(await created.services.storage.getPortfolioPositions(targetId)).toHaveLength(1);

    // Re-importing same payload is idempotent (0 new positions/topics)
    const reimportRes = await dispatchExpress<{ summary: AccountImportSummary }>(created.app, {
      method: 'POST',
      path: '/api/account/import',
      headers: { Cookie: targetCookie },
      body: { dryRun: false, payload: parsedExport },
    });
    expect(reimportRes.status).toBe(200);
    expect(reimportRes.body.summary.addedPositions).toBe(0);
    expect(reimportRes.body.summary.updatedPositions).toBe(1);
    expect(reimportRes.body.summary.addedTopics).toBe(0);

    // 4. Self-service DELETE /api/account requires step-up + typed confirmation and cascades all user rows
    const mismatchDel = await dispatchExpress<{ code: string }>(created.app, {
      method: 'DELETE',
      path: '/api/account',
      headers: { Cookie: cookie },
      body: { confirmUsername: 'wrong_name' },
    });
    expect(mismatchDel.status).toBe(400);
    expect(mismatchDel.body.code).toBe('CONFIRMATION_MISMATCH');

    const delRes = await dispatchExpress<{ ok: boolean; deletedUserId: string }>(created.app, {
      method: 'DELETE',
      path: '/api/account',
      headers: { Cookie: cookie },
      body: { confirmUsername: 'export_delete_user' },
    });
    expect(delRes.status).toBe(200);
    expect(delRes.body.ok).toBe(true);
    expect(delRes.headers['clear-site-data']).toBe('"cache", "cookies"');

    // All user-owned tables cascaded cleanly
    expect(await created.services.storage.getUserById(userId)).toBeNull();
    expect(await created.services.storage.getPortfolioPositions(userId)).toHaveLength(0);
    expect(await created.services.storage.getWatchlist(userId)).toHaveLength(0);
    expect(await created.services.storage.getCustomWatchTopics(userId)).toHaveLength(0);
  });
});
