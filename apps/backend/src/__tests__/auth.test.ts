import fs from 'node:fs';
import http from 'node:http';
import type { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import type express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import {
  TOP_12_BELLWETHERS,
  type AppSettings,
  type AuthSessionResponse,
  type PortfolioSummary,
  type WatchlistItem,
} from '@meridian/shared';
import { createApp, isOriginAllowed } from '../app.js';
import { createMarketDataAdapter } from '../adapters/market/index.js';
import { loadConfig, type AppConfig } from '../config.js';
import { hashSessionToken, SESSION_COOKIE_NAME } from '../routes/auth.js';
import { DEFAULT_USER_ID, SqliteStorage } from '../storage/sqlite.js';

function makeTestConfig(overrides?: Partial<AppConfig>): AppConfig {
  const base = loadConfig();
  return {
    ...base,
    nodeEnv: 'test',
    sqlitePath: ':memory:',
    serveStaticWeb: false,
    serverAccessToken: undefined,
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
      resolve({
        status: res.statusCode,
        headers: outHeaders,
        text: bodyText,
        body: (bodyText ? JSON.parse(bodyText) : {}) as T,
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

function getSetCookieHeader(
  headers: Record<string, string | string[] | undefined>,
): string {
  const raw = headers['set-cookie'];
  if (Array.isArray(raw)) return raw.join('; ');
  return String(raw ?? '');
}

function extractSessionCookiePair(
  headers: Record<string, string | string[] | undefined>,
): { cookiePair: string; rawToken: string; fullHeader: string } {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const matchHeader = list.find((h) => h.includes(`${SESSION_COOKIE_NAME}=`)) ?? '';
  const cookiePair = matchHeader.split(';')[0] ?? '';
  const eqIdx = cookiePair.indexOf('=');
  const rawToken =
    eqIdx >= 0 ? decodeURIComponent(cookiePair.slice(eqIdx + 1)) : '';
  return { cookiePair, rawToken, fullHeader: matchHeader };
}

describe('Meridian Username-Only Auth & Per-User SQLite Isolation', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('returns unauthenticated on GET /api/auth/me without a session cookie', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    const me = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'GET',
      path: '/api/auth/me',
    });
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ authenticated: false, user: null });
  });

  it('registers user with HttpOnly session cookie, seeds Top 12 + settings, rejects duplicates (case-insensitive) and invalid usernames', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // Invalid usernames -> 400
    for (const bad of ['', 'a', 'bad user!', 'user@email.com']) {
      const badRes = await dispatchExpress<{ error: string; code: string }>(
        created.app,
        {
          method: 'POST',
          path: '/api/auth/register',
          body: { username: bad },
        },
      );
      expect(badRes.status).toBe(400);
      expect(badRes.body.code).toBe('INVALID_USERNAME');
    }

    // Valid registration -> 201 + pending waitlist status + HttpOnly meridian_session cookie
    const reg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'Alex' },
    });
    expect(reg.status).toBe(201);
    expect(reg.body.authenticated).toBe(true);
    expect(reg.body.user?.username).toBe('Alex');
    expect(reg.body.user?.role).toBe('user');
    expect(reg.body.user?.status).toBe('pending');
    expect(reg.body.user?.id).toMatch(/^usr_/);

    const { cookiePair, fullHeader } = extractSessionCookiePair(reg.headers);
    expect(fullHeader).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(fullHeader).toContain('HttpOnly');
    expect(cookiePair).toContain(`${SESSION_COOKIE_NAME}=`);

    // Pending user is blocked from protected routes until approved
    const pendingWl = await dispatchExpress<{ error: string; code: string }>(
      created.app,
      {
        method: 'GET',
        path: '/api/watchlist',
        headers: { Cookie: cookiePair },
      },
    );
    expect(pendingWl.status).toBe(403);
    expect(pendingWl.body.code).toBe('ACCOUNT_PENDING');

    // Approve user -> sees seeded Top 12 watchlist + default settings
    await created.services.storage.updateUserStatus(reg.body.user!.id, 'approved');

    const wl = await dispatchExpress<{ items: WatchlistItem[] }>(created.app, {
      method: 'GET',
      path: '/api/watchlist',
      headers: { Cookie: cookiePair },
    });
    expect(wl.status).toBe(200);
    expect(wl.body.items.map((i) => i.symbol)).toEqual(
      expect.arrayContaining([...TOP_12_BELLWETHERS]),
    );
    expect(wl.body.items).toHaveLength(TOP_12_BELLWETHERS.length);

    const settings = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: { Cookie: cookiePair },
    });
    expect(settings.status).toBe(200);
    expect(settings.body.theme).toBe('daylight');

    // Duplicate registration (exact & case-insensitive) -> 409
    const dup = await dispatchExpress<{ error: string; code: string }>(
      created.app,
      {
        method: 'POST',
        path: '/api/auth/register',
        body: { username: 'alex' },
      },
    );
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('USERNAME_TAKEN');
  });

  it('logs in case-insensitively (200), rejects unknown user with uniform 401 INVALID_CREDENTIALS, and invalidates SQLite session on logout', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // Unknown user -> uniform 401 INVALID_CREDENTIALS (zero enumeration)
    const missing = await dispatchExpress<{ error: string; code: string }>(
      created.app,
      {
        method: 'POST',
        path: '/api/auth/login',
        body: { username: 'nobody_here' },
      },
    );
    expect(missing.status).toBe(401);
    expect(missing.body.code).toBe('INVALID_CREDENTIALS');

    // Register Alex
    const reg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'Alex' },
    });
    expect(reg.status).toBe(201);

    // Login with different casing -> 200
    const login = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: '  alex  ' },
    });
    expect(login.status).toBe(200);
    expect(login.body.authenticated).toBe(true);
    expect(login.body.user?.username).toBe('Alex');

    const { cookiePair, rawToken } = extractSessionCookiePair(login.headers);
    expect(rawToken.length).toBeGreaterThan(10);

    // Cookie authenticates /api/auth/me
    const meAuth = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Cookie: cookiePair },
    });
    expect(meAuth.status).toBe(200);
    expect(meAuth.body.authenticated).toBe(true);
    expect(meAuth.body.user?.username).toBe('Alex');

    // Session exists in SQLite
    const tokenHash = hashSessionToken(rawToken);
    expect(await created.services.storage.getSessionUser(tokenHash)).not.toBeNull();

    // Logout deletes session in SQLite and clears cookie
    const logout = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { Cookie: cookiePair },
    });
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ authenticated: false, user: null });
    expect(getSetCookieHeader(logout.headers)).toContain('Max-Age=0');

    // SQLite session row is gone
    expect(await created.services.storage.getSessionUser(tokenHash)).toBeNull();

    // Old cookie no longer authenticates
    const meAfterLogout = await dispatchExpress<AuthSessionResponse>(
      created.app,
      {
        method: 'GET',
        path: '/api/auth/me',
        headers: { Cookie: cookiePair },
      },
    );
    expect(meAfterLogout.status).toBe(200);
    expect(meAfterLogout.body).toEqual({ authenticated: false, user: null });
  });

  it('isolates watchlist, portfolio positions, and theme settings per user in SQLite', async () => {
    const cfg = makeTestConfig();
    const baseMarketAdapter = createMarketDataAdapter(cfg, {
      disableLiveNetwork: true,
    });
    const created = await createApp({
      config: cfg,
      disableLiveNetwork: true,
      disableDiscord: true,
      marketAdapter: {
        ...baseMarketAdapter,
        lookupCustomSymbol: async (symbol) => ({
          profile: {
            symbol,
            name: 'Shopify Inc.',
            sector: 'Technology',
            industry: 'Software - Application',
            cik: '',
            description: 'Commerce platform.',
            aliases: ['Shopify'],
            baselinePrice: 110,
            marketCapBillions: 140,
            peRatio: 70,
            dividendYield: 0,
            fiftyTwoWeekLow: 70,
            fiftyTwoWeekHigh: 120,
            nextEarningsDate: null,
            exchange: 'TSX',
            currency: 'CAD',
            isCustom: true,
          },
          quote: {
            symbol,
            name: 'Shopify Inc.',
            priceUsd: 110,
            changeUsd: 1.5,
            changePct: 1.38,
            previousCloseUsd: 108.5,
            openUsd: 109,
            highUsd: 111,
            lowUsd: 108,
            volume: 2_000_000,
            currency: 'CAD',
            nativePrice: 151.8,
            updatedAt: '2026-11-28T00:00:00.000Z',
            isStale: false,
            isDelayed: false,
            source: 'test-mock',
          },
          bars: [],
        }),
      },
    });
    cleanups.push(() => created.close());

    // User A registers, gets approved, and customizes watchlist, portfolio, and theme
    const regA = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'user_alpha' },
    });
    expect(regA.status).toBe(201);
    await created.services.storage.updateUserStatus(regA.body.user!.id, 'approved');
    const cookieA = extractSessionCookiePair(regA.headers).cookiePair;

    const addCustomA = await dispatchExpress<{ items: WatchlistItem[] }>(
      created.app,
      {
        method: 'POST',
        path: '/api/watchlist/add-custom',
        headers: { Cookie: cookieA },
        body: { symbol: 'SHOP.TO' },
      },
    );
    expect(addCustomA.status).toBe(201);
    expect(addCustomA.body.items.some((i) => i.symbol === 'SHOP.TO')).toBe(
      true,
    );

    const putPosA = await dispatchExpress<{ summary: PortfolioSummary }>(
      created.app,
      {
        method: 'PUT',
        path: '/api/portfolio/NVDA',
        headers: { Cookie: cookieA },
        body: { shares: 25, avgCost: 120, costCurrency: 'USD' },
      },
    );
    expect(putPosA.status).toBe(200);
    expect(putPosA.body.summary.positions).toHaveLength(1);

    const putSettingsA = await dispatchExpress<AppSettings>(created.app, {
      method: 'PUT',
      path: '/api/settings',
      headers: { Cookie: cookieA },
      body: { theme: 'twilight' },
    });
    expect(putSettingsA.status).toBe(200);
    expect(putSettingsA.body.theme).toBe('twilight');

    // User B registers, gets approved, and sees fresh isolated defaults
    const regB = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      body: { username: 'user_beta' },
    });
    expect(regB.status).toBe(201);
    await created.services.storage.updateUserStatus(regB.body.user!.id, 'approved');
    const cookieB = extractSessionCookiePair(regB.headers).cookiePair;

    const wlB = await dispatchExpress<{ items: WatchlistItem[] }>(created.app, {
      method: 'GET',
      path: '/api/watchlist',
      headers: { Cookie: cookieB },
    });
    expect(wlB.status).toBe(200);
    expect(wlB.body.items.some((i) => i.symbol === 'SHOP.TO')).toBe(false);
    expect(wlB.body.items).toHaveLength(TOP_12_BELLWETHERS.length);

    const portB = await dispatchExpress<PortfolioSummary>(created.app, {
      method: 'GET',
      path: '/api/portfolio',
      headers: { Cookie: cookieB },
    });
    expect(portB.status).toBe(200);
    expect(portB.body.positions).toHaveLength(0);

    const settingsB = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: { Cookie: cookieB },
    });
    expect(settingsB.status).toBe(200);
    expect(settingsB.body.theme).toBe('daylight');

    // User A logs back in and retains SHOP.TO, portfolio position, and twilight
    const loginA2 = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'user_alpha' },
    });
    expect(loginA2.status).toBe(200);
    const cookieA2 = extractSessionCookiePair(loginA2.headers).cookiePair;

    const wlA2 = await dispatchExpress<{ items: WatchlistItem[] }>(
      created.app,
      {
        method: 'GET',
        path: '/api/watchlist',
        headers: { Cookie: cookieA2 },
      },
    );
    expect(wlA2.body.items.some((i) => i.symbol === 'SHOP.TO')).toBe(true);

    const portA2 = await dispatchExpress<PortfolioSummary>(created.app, {
      method: 'GET',
      path: '/api/portfolio',
      headers: { Cookie: cookieA2 },
    });
    expect(portA2.body.positions).toHaveLength(1);
    expect(portA2.body.positions[0]?.position.symbol).toBe('NVDA');
    expect(portA2.body.positions[0]?.position.shares).toBe(25);

    const settingsA2 = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: { Cookie: cookieA2 },
    });
    expect(settingsA2.body.theme).toBe('twilight');
  });

  it('non-destructively migrates legacy V2 SQLite schema (without user_id) to default user and supports new users', async () => {
    const tmpDbPath = path.join(
      os.tmpdir(),
      `meridian-legacy-mig-${Date.now()}-${Math.random().toString(36).slice(2)}.db`,
    );

    const cleanupFiles = () => {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(`${tmpDbPath}${suffix}`);
        } catch {
          // ignore
        }
      }
    };

    // Build legacy single-owner V2 schema without user_id columns
    const legacyDb = new DatabaseSync(tmpDbPath);
    const now = '2026-11-20T12:00:00.000Z';
    legacyDb.exec(`
      CREATE TABLE app_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        theme TEXT NOT NULL DEFAULT 'daylight',
        glass_quality TEXT NOT NULL DEFAULT 'auto',
        primary_currency TEXT NOT NULL DEFAULT 'CAD',
        default_chart_range TEXT NOT NULL DEFAULT '1Y',
        show_moving_averages INTEGER NOT NULL DEFAULT 1,
        show_drawdowns INTEGER NOT NULL DEFAULT 0,
        show_catalyst_markers INTEGER NOT NULL DEFAULT 1,
        discord_alert_profile TEXT NOT NULL DEFAULT 'high_signal',
        discord_categories_json TEXT NOT NULL DEFAULT '{"executive":true,"sec_8k":true,"anomaly":true,"supply_chain":true,"macro":true,"insiders":true,"earnings":true}',
        quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
        quiet_hours_start_et TEXT NOT NULL DEFAULT '23:00',
        quiet_hours_end_et TEXT NOT NULL DEFAULT '07:00',
        quiet_hours_allow_critical INTEGER NOT NULL DEFAULT 1,
        anomaly_pct_threshold REAL NOT NULL DEFAULT 2.5,
        anomaly_rel_vol_threshold REAL NOT NULL DEFAULT 3.0,
        updated_at TEXT NOT NULL
      );
      INSERT INTO app_settings (id, theme, primary_currency, updated_at)
      VALUES (1, 'twilight', 'USD', '${now}');

      CREATE TABLE watchlist (
        symbol TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        is_custom INTEGER NOT NULL DEFAULT 0,
        alert_sensitivity TEXT NOT NULL DEFAULT 'normal',
        added_at TEXT NOT NULL
      );
      INSERT INTO watchlist (symbol, sort_order, notes, is_custom, alert_sensitivity, added_at)
      VALUES ('SHOP.TO', 0, 'Canadian core hold', 1, 'siren', '${now}');

      CREATE TABLE portfolio_positions (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL UNIQUE,
        shares REAL NOT NULL,
        avg_cost REAL NOT NULL,
        cost_currency TEXT NOT NULL DEFAULT 'USD',
        notes TEXT,
        updated_at TEXT NOT NULL
      );
      INSERT INTO portfolio_positions (id, symbol, shares, avg_cost, cost_currency, notes, updated_at)
      VALUES ('pos-msft', 'MSFT', 15, 410, 'USD', 'Legacy position', '${now}');

      CREATE TABLE custom_watch_topics (
        id TEXT PRIMARY KEY,
        query TEXT NOT NULL,
        linked_tickers TEXT NOT NULL DEFAULT '[]',
        severity_boost INTEGER NOT NULL DEFAULT 20,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      INSERT INTO custom_watch_topics (id, query, linked_tickers, severity_boost, enabled, created_at)
      VALUES ('topic-1', 'Blackwell CoWoS', '["NVDA"]', 25, 1, '${now}');

      CREATE TABLE alert_rules (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        type TEXT NOT NULL,
        threshold REAL,
        enabled INTEGER NOT NULL DEFAULT 1,
        notify_discord INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        last_triggered_at TEXT
      );
      INSERT INTO alert_rules (id, symbol, type, threshold, enabled, notify_discord, created_at)
      VALUES ('rule-legacy-1', 'NVDA', 'price_above', 175, 1, 1, '${now}');

      CREATE TABLE alert_events (
        id TEXT PRIMARY KEY,
        rule_id TEXT,
        triage_id TEXT,
        symbol TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        discord_message_id TEXT,
        discord_channel_id TEXT,
        is_read INTEGER NOT NULL DEFAULT 0,
        triggered_at TEXT NOT NULL
      );
      INSERT INTO alert_events (id, rule_id, symbol, severity, title, body, is_read, triggered_at)
      VALUES ('evt-legacy-1', 'rule-legacy-1', 'NVDA', 'HIGH', 'NVDA crossed 175', 'Legacy alert survived', 0, '${now}');

      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        created_at TEXT NOT NULL,
        last_login_at TEXT NOT NULL
      );
      INSERT INTO users (id, username, created_at, last_login_at)
      VALUES ('usr_legacy_001', 'legacy_owner', '${now}', '${now}');
    `);
    legacyDb.close();

    const storage = new SqliteStorage(tmpDbPath);
    cleanups.push(async () => {
      await storage.close();
      cleanupFiles();
    });

    await storage.init();

    // Pre-existing users survive non-destructively with role='user' and status='approved'
    const migratedUser = await storage.getUserByUsername('legacy_owner');
    expect(migratedUser).not.toBeNull();
    expect(migratedUser?.role).toBe('user');
    expect(migratedUser?.status).toBe('approved');

    // All legacy rows survive under DEFAULT_USER_ID ('default')
    const defaultSettings = await storage.getAppSettings(DEFAULT_USER_ID);
    expect(defaultSettings.theme).toBe('twilight');
    expect(defaultSettings.primaryCurrency).toBe('USD');

    const defaultWatchlist = await storage.getWatchlist(DEFAULT_USER_ID);
    expect(defaultWatchlist.some((w) => w.symbol === 'SHOP.TO')).toBe(true);

    const defaultPositions = await storage.getPortfolioPositions(DEFAULT_USER_ID);
    expect(defaultPositions).toHaveLength(1);
    expect(defaultPositions[0]?.symbol).toBe('MSFT');
    expect(defaultPositions[0]?.shares).toBe(15);

    const defaultTopics = await storage.getCustomWatchTopics(DEFAULT_USER_ID);
    expect(defaultTopics).toHaveLength(1);
    expect(defaultTopics[0]?.query).toBe('Blackwell CoWoS');

    const defaultRules = await storage.getAlertRules(undefined, DEFAULT_USER_ID);
    expect(defaultRules).toHaveLength(1);
    expect(defaultRules[0]?.id).toBe('rule-legacy-1');

    const defaultEvents = await storage.getAlertEvents(100, DEFAULT_USER_ID);
    expect(defaultEvents).toHaveLength(1);
    expect(defaultEvents[0]?.id).toBe('evt-legacy-1');

    // New user created on migrated DB receives isolated fresh state
    const freshUser = await storage.createUser('migrated_new_user');
    const freshSettings = await storage.getAppSettings(freshUser.id);
    expect(freshSettings.theme).toBe('daylight');

    const freshWatchlist = await storage.getWatchlist(freshUser.id);
    expect(freshWatchlist).toHaveLength(TOP_12_BELLWETHERS.length);
    expect(freshWatchlist.some((w) => w.symbol === 'SHOP.TO')).toBe(false);

    expect(await storage.getPortfolioPositions(freshUser.id)).toEqual([]);
    expect(await storage.getCustomWatchTopics(freshUser.id)).toEqual([]);
    expect(await storage.getAlertRules(undefined, freshUser.id)).toEqual([]);
    expect(await storage.getAlertEvents(100, freshUser.id)).toEqual([]);
  });

  it('sets Secure + Cache-Control: no-store for loopback reverse-proxy HTTPS, omits Secure for direct LAN HTTP even with spoofed X-Forwarded-Proto', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // 1. Loopback proxy (e.g., Tailscale Serve on 127.0.0.1) forwarding HTTPS
    const proxyReg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      remoteAddress: '127.0.0.1',
      headers: { 'X-Forwarded-Proto': 'https' },
      body: { username: 'proxy_user' },
    });
    expect(proxyReg.status).toBe(201);
    expect(proxyReg.headers['cache-control']).toBe('no-store');
    const proxyRegCookie = extractSessionCookiePair(proxyReg.headers);
    expect(proxyRegCookie.fullHeader).toContain('HttpOnly');
    expect(proxyRegCookie.fullHeader).toContain('SameSite=Lax');
    expect(proxyRegCookie.fullHeader).toContain('; Secure');

    const proxyLogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'X-Forwarded-Proto': 'https' },
      body: { username: 'proxy_user' },
    });
    expect(proxyLogin.status).toBe(200);
    expect(proxyLogin.headers['cache-control']).toBe('no-store');
    const proxyLoginCookie = extractSessionCookiePair(proxyLogin.headers);
    expect(proxyLoginCookie.fullHeader).toContain('; Secure');

    const proxyLogout = await dispatchExpress<AuthSessionResponse>(
      created.app,
      {
        method: 'POST',
        path: '/api/auth/logout',
        remoteAddress: '127.0.0.1',
        headers: {
          Cookie: proxyLoginCookie.cookiePair,
          'X-Forwarded-Proto': 'https',
        },
      },
    );
    expect(proxyLogout.status).toBe(200);
    expect(proxyLogout.headers['cache-control']).toBe('no-store');
    const proxyLogoutHeader = getSetCookieHeader(proxyLogout.headers);
    expect(proxyLogoutHeader).toContain('Max-Age=0');
    expect(proxyLogoutHeader).toContain('; Secure');

    // 2. Direct LAN HTTP client (10.0.0.55) with spoofed X-Forwarded-Proto must NOT get Secure cookie
    const lanLogin = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      remoteAddress: '10.0.0.55',
      headers: { 'X-Forwarded-Proto': 'https' },
      body: { username: 'proxy_user' },
    });
    expect(lanLogin.status).toBe(200);
    const lanLoginCookie = extractSessionCookiePair(lanLogin.headers);
    expect(lanLoginCookie.fullHeader).toContain('HttpOnly');
    expect(lanLoginCookie.fullHeader).toContain('SameSite=Lax');
    expect(lanLoginCookie.fullHeader).not.toContain('; Secure');

    const lanMe = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'GET',
      path: '/api/auth/me',
      remoteAddress: '10.0.0.55',
      headers: { Cookie: lanLoginCookie.cookiePair },
    });
    expect(lanMe.status).toBe(200);
    expect(lanMe.headers['cache-control']).toBe('no-store');
    expect(lanMe.body.authenticated).toBe(true);
  });

  it('validates CORS and WebSocket origins strictly without prefix bypasses', () => {
    const allowed = ['http://127.0.0.1:4100', 'http://localhost:4100'];
    const publicBaseUrl = 'https://meridian-host.tail1234.ts.net:8443';

    expect(
      isOriginAllowed('http://10.0.0.50:4100', allowed, publicBaseUrl),
    ).toBe(true);
    expect(
      isOriginAllowed(
        'https://meridian-host.tail1234.ts.net:8443',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(true);
    // ARCH-08: When PUBLIC_BASE_URL is configured, wildcard *.ts.net origins (different port or host) are rejected
    expect(
      isOriginAllowed(
        'https://meridian-host.tail1234.ts.net',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(false);
    expect(
      isOriginAllowed(
        'https://other-host.tail9999.ts.net',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(false);
    // When PUBLIC_BASE_URL is NOT configured, https://*.ts.net remains allowed
    expect(
      isOriginAllowed('https://meridian-host.tail1234.ts.net', allowed),
    ).toBe(true);

    // Rejects prefix bypass, non-HTTPS ts.net, and arbitrary origins
    expect(
      isOriginAllowed(
        'https://meridian-host.tail1234.ts.net:8443.evil.com',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(false);
    expect(
      isOriginAllowed(
        'https://meridian-host.tail1234.ts.net.evil.com',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(false);
    expect(
      isOriginAllowed(
        'http://meridian-host.tail1234.ts.net:8443',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(false);
    expect(isOriginAllowed('https://evil.com', allowed, publicBaseUrl)).toBe(
      false,
    );
  });

  it('rejects revoked or invalid session cookies on LAN with 401 AUTH_REQUIRED while allowing unauthenticated LAN requests', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    const reg = await dispatchExpress<AuthSessionResponse>(created.app, {
      method: 'POST',
      path: '/api/auth/register',
      remoteAddress: '10.0.0.55',
      body: { username: 'lan_revoked_user' },
    });
    expect(reg.status).toBe(201);
    await created.services.storage.updateUserStatus(
      reg.body.user!.id,
      'approved',
    );
    const cookiePair = extractSessionCookiePair(reg.headers).cookiePair;

    // Valid cookie succeeds on LAN
    const okRes = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
      remoteAddress: '10.0.0.55',
      headers: { Cookie: cookiePair },
    });
    expect(okRes.status).toBe(200);

    // Revoke session in storage -> same LAN cookie must fail with 401 AUTH_REQUIRED (never fall back to DEFAULT_USER_ID)
    await created.services.storage.deleteUserSessions(reg.body.user!.id);

    const revokedRes = await dispatchExpress<{ error: string; code: string }>(
      created.app,
      {
        method: 'GET',
        path: '/api/settings',
        remoteAddress: '10.0.0.55',
        headers: { Cookie: cookiePair },
      },
    );
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual({
      error: 'Your session expired. Please sign in again.',
      code: 'AUTH_REQUIRED',
    });
    expect(revokedRes.headers['cache-control']).toBe('no-store');
    expect(revokedRes.headers['pragma']).toBe('no-cache');
    expect(getSetCookieHeader(revokedRes.headers)).toContain('Max-Age=0');

    // Arbitrary expired/bogus session cookie on LAN also fails with 401 AUTH_REQUIRED
    const bogusRes = await dispatchExpress<{ error: string; code: string }>(
      created.app,
      {
        method: 'GET',
        path: '/api/watchlist',
        remoteAddress: '10.0.0.55',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=expired_or_bogus_token` },
      },
    );
    expect(bogusRes.status).toBe(401);
    expect(bogusRes.body.code).toBe('AUTH_REQUIRED');
    expect(getSetCookieHeader(bogusRes.headers)).toContain('Max-Age=0');

    // /api/auth/me stays exempt and returns unauthenticated: false
    const meWithRevoked = await dispatchExpress<AuthSessionResponse>(
      created.app,
      {
        method: 'GET',
        path: '/api/auth/me',
        remoteAddress: '10.0.0.55',
        headers: { Cookie: cookiePair },
      },
    );
    expect(meWithRevoked.status).toBe(200);
    expect(meWithRevoked.body).toEqual({ authenticated: false, user: null });

    // Unauthenticated LAN request (NO session cookie/header) still passes through cleanly
    const unauthLan = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
      remoteAddress: '10.0.0.55',
    });
    expect(unauthLan.status).toBe(200);
  });

  it('blocks stale role=admin rows from passwordless login after ADMIN_USERNAME is rotated', async () => {
    const created = await createApp({
      config: makeTestConfig({
        adminUsername: 'current_admin',
        adminSecret: 'super-secret-admin-key-999',
      }),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // Simulate a legacy/rotated admin account still marked role='admin' in SQLite
    const staleAdmin =
      await created.services.storage.upsertAdminUser('rotated_old_admin');
    expect(staleAdmin.role).toBe('admin');

    const noSecretLogin = await dispatchExpress<{
      error: string;
      code: string;
    }>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: { username: 'rotated_old_admin' },
    });
    expect(noSecretLogin.status).toBe(401);
    expect(noSecretLogin.body.code).toBe('INVALID_CREDENTIALS');

    const withSecretLogin = await dispatchExpress<{
      error: string;
      code: string;
    }>(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      body: {
        username: 'rotated_old_admin',
        adminSecret: 'super-secret-admin-key-999',
      },
    });
    expect(withSecretLogin.status).toBe(401);
    expect(withSecretLogin.body.code).toBe('INVALID_CREDENTIALS');
  });
});
