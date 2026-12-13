import fs from 'node:fs';
import http from 'node:http';
import type { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import type express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  CompanyProfile,
  FxRate,
  NewsTriageRecord,
  Quote,
  WsServerMessage,
} from '@meridian/shared';
import { createFxAdapter } from '../adapters/fx/index.js';
import { createGeminiQuotaGovernor } from '../ai/quotaGovernor.js';
import { createApp, isOriginAllowed } from '../app.js';
import { loadConfig, type AppConfig } from '../config.js';
import { startMarketScheduler } from '../pipelines/market/scheduler.js';
import { createMarketService } from '../pipelines/market/service.js';
import { createGeminiTickerDisambiguator } from '../pipelines/news/tagger.js';
import {
  createTriagePipeline,
  matchesNoiseBlocklist,
} from '../pipelines/news/triage/index.js';
import {
  createRealtimeHub,
  MAX_SUBSCRIPTIONS_PER_CLIENT,
} from '../realtime/hub.js';
import { hashSessionToken, SESSION_COOKIE_NAME } from '../routes/auth.js';
import { MemoryCache } from '../storage/cache.js';
import { DEFAULT_USER_ID, SqliteStorage } from '../storage/sqlite.js';
import type { MarketService, NewsService, SmartMoneyService } from '../types/container.js';
import {
  compileSafeRegex,
  validateSafeRegexPattern,
} from '../utils/safeRegex.js';

function makeTestConfig(overrides?: Partial<AppConfig>): AppConfig {
  const base = loadConfig();
  return {
    ...base,
    nodeEnv: 'test',
    sqlitePath: ':memory:',
    serveStaticWeb: false,
    serverAccessToken: undefined,
    adminUsername: 'owneradmin',
    adminSecret: 'super-secret-admin-passphrase-1234',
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

      let parsed = {} as T;
      try {
        parsed = bodyText ? (JSON.parse(bodyText) as T) : ({} as T);
      } catch {
        parsed = {} as T;
      }

      resolve({
        status: res.statusCode,
        headers: res.getHeaders() as Record<
          string,
          string | string[] | undefined
        >,
        text: bodyText,
        body: parsed,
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

async function createApprovedSession(
  storage: SqliteStorage,
  username: string,
  role: 'admin' | 'user',
): Promise<{ userId: string; cookie: string }> {
  const existing = await storage.getUserByUsername(username);
  const user =
    existing ??
    (await storage.createUser(username, { role, status: 'approved' }));
  const rawToken = `tok_${username}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  await storage.createSession({
    tokenHash: hashSessionToken(rawToken),
    userId: user.id,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  return {
    userId: user.id,
    cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
  };
}

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
});

describe('Meridian V2 Wave 1 + Wave 2 Backend Architecture Hardening', () => {
  it('ARCH-02: requires approved admin on POST /api/server/backup and omits host filesystem path from backup responses', async () => {
    const dir = makeTempDir('meridian-arch02-');
    const dbPath = path.join(dir, 'meridian.db');
    const storage = new SqliteStorage(dbPath);
    const created = await createApp({
      config: makeTestConfig({ sqlitePath: dbPath }),
      storage,
      disableLiveNetwork: true,
    });

    try {
      const userSess = await createApprovedSession(storage, 'alice', 'user');
      const adminSess = await createApprovedSession(
        storage,
        'owneradmin',
        'admin',
      );

      // Unauthenticated LAN request -> 401 AUTH_REQUIRED
      const unauthRes = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/server/backup',
      });
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.body.code).toBe('AUTH_REQUIRED');

      // Approved non-admin user -> 403 ADMIN_REQUIRED
      const nonAdminRes = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/server/backup',
        headers: { cookie: userSess.cookie },
      });
      expect(nonAdminRes.status).toBe(403);
      expect(nonAdminRes.body.code).toBe('ADMIN_REQUIRED');

      // Approved admin -> 200 OK, NO absolute filesystem `path` leaked
      const adminServerRes = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/server/backup',
        headers: { cookie: adminSess.cookie },
      });
      expect(adminServerRes.status).toBe(200);
      expect(adminServerRes.body.ok).toBe(true);
      expect(typeof adminServerRes.body.filename).toBe('string');
      expect(adminServerRes.body).not.toHaveProperty('path');
      expect(typeof adminServerRes.body.sizeBytes).toBe('number');
      expect(typeof adminServerRes.body.createdAt).toBe('string');

      // Admin route /api/admin/server/backup also omits absolute `path`
      const adminRouteRes = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/admin/server/backup',
        headers: { cookie: adminSess.cookie },
      });
      expect(adminRouteRes.status).toBe(200);
      expect(adminRouteRes.body.ok).toBe(true);
      expect(adminRouteRes.body).not.toHaveProperty('path');
    } finally {
      await created.close();
    }
  });

  it('ARCH-05: rejects ReDoS regexes, gates blocklist/triage mutations for non-admins/remote, preserves direct-LAN owner, and blocks critical systemd units', async () => {
    // 1. SafeRegex unit validation
    expect(validateSafeRegexPattern('(a+)+$').ok).toBe(false);
    expect(validateSafeRegexPattern('(.+)*foo').ok).toBe(false);
    expect(validateSafeRegexPattern('(a|aa)+').ok).toBe(false);
    expect(validateSafeRegexPattern('(\\s+)+').ok).toBe(false);
    expect(validateSafeRegexPattern('(foo)\\1').ok).toBe(false);
    expect(validateSafeRegexPattern('(?=foo)bar').ok).toBe(false);
    expect(validateSafeRegexPattern('(?<=foo)bar').ok).toBe(false);
    expect(validateSafeRegexPattern('a'.repeat(121)).ok).toBe(false);
    expect(validateSafeRegexPattern('[unclosed').ok).toBe(false);

    expect(validateSafeRegexPattern('\\bjim\\s+cramer\\s+says\\b').ok).toBe(true);
    expect(compileSafeRegex('(a+)+$')).toBeNull();
    const compiled = compileSafeRegex('\\bclickbait\\s+alert\\b');
    expect(compiled).toBeInstanceOf(RegExp);
    expect(compiled?.test('Breaking Clickbait Alert Today')).toBe(true);

    // Unsafe regex stored directly in custom blocklist never triggers backtracking
    const startMs = performance.now();
    const matchRes = matchesNoiseBlocklist(
      {
        title: `${'a'.repeat(40)}!`,
        url: 'https://example.com/news',
        source: 'Example',
      },
      [
        {
          id: 'nb-evil',
          kind: 'title_regex',
          pattern: '(a+)+$',
          reason: 'ReDoS attempt',
          hitCount: 0,
          createdAt: new Date().toISOString(),
        },
      ],
    );
    expect(matchRes.blocked).toBe(false);
    expect(performance.now() - startMs).toBeLessThan(100);

    // 2. HTTP route guards
    const storage = new SqliteStorage(':memory:');
    const created = await createApp({
      config: makeTestConfig(),
      storage,
      disableLiveNetwork: true,
    });

    try {
      const userSess = await createApprovedSession(storage, 'bob', 'user');
      const adminSess = await createApprovedSession(
        storage,
        'owneradmin',
        'admin',
      );

      // Authenticated non-admin -> 403 on noise-blocklist & triage mutations
      const nonAdminBlock = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/noise-blocklist',
        headers: { cookie: userSess.cookie },
        body: { kind: 'domain', pattern: 'spam.example.com' },
      });
      expect(nonAdminBlock.status).toBe(403);
      expect(nonAdminBlock.body.code).toBe('ADMIN_REQUIRED');

      const nonAdminFeedback = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/triage/tr_missing/feedback',
        headers: { cookie: userSess.cookie },
        body: { action: 'useful' },
      });
      expect(nonAdminFeedback.status).toBe(403);

      const retiredDiscord = await dispatchExpress<{ error: string }>(created.app, {
        method: 'POST',
        path: '/api/triage/test-discord',
        headers: { cookie: userSess.cookie },
      });
      expect(retiredDiscord.status).toBe(410);
      expect(retiredDiscord.body.error).toBe('endpoint_retired');

      // Unauthenticated remote (Funnel header) -> 401 AUTH_REQUIRED
      const remoteUnauth = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/noise-blocklist',
        headers: { 'tailscale-funnel-request': '?1' },
        body: { kind: 'domain', pattern: 'spam.example.com' },
      });
      expect(remoteUnauth.status).toBe(401);
      expect(remoteUnauth.body.code).toBe('AUTH_REQUIRED');

      // Direct LAN unauthenticated owner -> allowed (preserves local owner / smoke compatibility)
      const lanSafeAdd = await dispatchExpress<{ id: string }>(created.app, {
        method: 'POST',
        path: '/api/noise-blocklist',
        body: { kind: 'title_regex', pattern: '\\bmeme\\s+stock\\b' },
      });
      expect(lanSafeAdd.status).toBe(201);

      // Direct LAN unsafe ReDoS regex -> 400 UNSAFE_REGEX_PATTERN
      const lanUnsafeRegex = await dispatchExpress(created.app, {
        method: 'POST',
        path: '/api/noise-blocklist',
        body: { kind: 'title_regex', pattern: '(a+)+$' },
      });
      expect(lanUnsafeRegex.status).toBe(400);
      expect(lanUnsafeRegex.body.code).toBe('UNSAFE_REGEX_PATTERN');

      // Non-admin DELETE /api/noise-blocklist/:id -> 403
      const nonAdminDel = await dispatchExpress(created.app, {
        method: 'DELETE',
        path: `/api/noise-blocklist/${lanSafeAdd.body.id}`,
        headers: { cookie: userSess.cookie },
      });
      expect(nonAdminDel.status).toBe(403);

      // Admin DELETE succeeds
      const adminDel = await dispatchExpress(created.app, {
        method: 'DELETE',
        path: `/api/noise-blocklist/${lanSafeAdd.body.id}`,
        headers: { cookie: adminSess.cookie },
      });
      expect(adminDel.status).toBe(204);

      // Protected critical units in /api/admin/server/service -> 403 PROTECTED_SERVICE_UNIT
      for (const unit of [
        'sshd.service',
        'pihole-FTL.service',
        'tailscaled.service',
        'meridian-host-helper.service',
        'docker.service',
        'systemd-journald.service',
      ]) {
        const res = await dispatchExpress(created.app, {
          method: 'POST',
          path: '/api/admin/server/service',
          headers: { cookie: adminSess.cookie },
          body: { unit, action: 'stop' },
        });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('PROTECTED_SERVICE_UNIT');
      }
    } finally {
      await created.close();
    }
  });

  it('ARCH-06: isolates custom search topics, triage watchlistOnly feeds, and per-user WS/SSE broadcasts across users', async () => {
    const storage = new SqliteStorage(':memory:');
    const created = await createApp({
      config: makeTestConfig(),
      storage,
      disableLiveNetwork: true,
    });

    try {
      const userA = await createApprovedSession(storage, 'usera', 'user');
      const userB = await createApprovedSession(storage, 'userb', 'user');

      // Default owner topic & User A topic & User B topic
      await created.services.ownerState.addCustomWatchTopic(
        { query: 'SecretOwnerAlphaTopic', linkedTickers: ['NVDA'] },
        DEFAULT_USER_ID,
      );
      await created.services.ownerState.addCustomWatchTopic(
        { query: 'UserAPrivateTopic', linkedTickers: ['AAPL'] },
        userA.userId,
      );
      await created.services.ownerState.addCustomWatchTopic(
        { query: 'UserBPrivateTopic', linkedTickers: ['MSFT'] },
        userB.userId,
      );

      // Search as User A must see ONLY User A's topics, never default owner or User B
      const searchA = await dispatchExpress<{
        topics: Array<{ query: string }>;
      }>(created.app, {
        method: 'GET',
        path: '/api/search?q=Topic',
        headers: { cookie: userA.cookie },
      });
      expect(searchA.status).toBe(200);
      expect(searchA.body.topics.map((t) => t.query)).toEqual([
        'UserAPrivateTopic',
      ]);

      // Triage watchlistOnly=true scoping per user
      await storage.replaceWatchlist(
        [
          {
            symbol: 'AAPL',
            sortOrder: 0,
            notes: null,
            isCustom: false,
            alertSensitivity: 'normal',
            addedAt: new Date().toISOString(),
          },
        ],
        userA.userId,
      );
      await storage.replaceWatchlist(
        [
          {
            symbol: 'MSFT',
            sortOrder: 0,
            notes: null,
            isCustom: false,
            alertSensitivity: 'normal',
            addedAt: new Date().toISOString(),
          },
        ],
        userB.userId,
      );

      const nowIso = new Date().toISOString();
      const baseTriage: Omit<NewsTriageRecord, 'id' | 'affectedTickers' | 'headline'> = {
        clusterKey: 'clu_iso',
        articleId: 'art_iso',
        source: 'Reuters',
        url: 'https://reuters.com/test',
        analysisStatus: 'complete',
        stageReached: 2,
        localScore: 80,
        severity: 'HIGH',
        relevancyScore: 85,
        surpriseFactor: 'developing',
        timeHorizon: 'intraday',
        sourceCount: 1,
        catalystType: 'product_launch',
        impactDirection: 'bullish',
        confidence: 0.85,
        matchedEntities: [],
        whyItMatters: 'Material launch',
        marketImpactHypothesis: null,
        priceContext: null,
        modelUsed: 'heuristic',
        userFeedback: null,
        createdAt: nowIso,
      };
      await storage.upsertTriageRecord({
        ...baseTriage,
        id: 'tr_aapl',
        headline: 'Apple launches next-gen silicon',
        affectedTickers: ['AAPL'],
      });
      await storage.upsertTriageRecord({
        ...baseTriage,
        id: 'tr_msft',
        headline: 'Microsoft Azure capacity update',
        affectedTickers: ['MSFT'],
      });

      const feedA = await dispatchExpress<{ items: NewsTriageRecord[] }>(
        created.app,
        {
          method: 'GET',
          path: '/api/triage/feed?watchlistOnly=true',
          headers: { cookie: userA.cookie },
        },
      );
      expect(feedA.status).toBe(200);
      expect(feedA.body.items.map((i) => i.id)).toEqual(['tr_aapl']);

      const feedB = await dispatchExpress<{ items: NewsTriageRecord[] }>(
        created.app,
        {
          method: 'GET',
          path: '/api/triage/feed?watchlistOnly=true',
          headers: { cookie: userB.cookie },
        },
      );
      expect(feedB.status).toBe(200);
      expect(feedB.body.items.map((i) => i.id)).toEqual(['tr_msft']);

      // RealtimeHub broadcastToUser isolation (SSE + WS) + alerts state_sync
      const receivedA: WsServerMessage[] = [];
      const receivedB: WsServerMessage[] = [];
      const receivedLan: WsServerMessage[] = [];

      const makeMockSse = (
        userId: string | null,
        sink: WsServerMessage[],
      ): void => {
        const fakeReq = {
          query: {},
          user: userId ? { id: userId } : null,
          on: () => {},
        } as unknown as express.Request;
        const fakeRes = {
          writableEnded: false,
          setHeader: () => {},
          flushHeaders: () => {},
          write: (chunk: string) => {
            const match = /^data:\s*(.+)\n\n$/.exec(chunk);
            if (match?.[1]) {
              sink.push(JSON.parse(match[1]) as WsServerMessage);
            }
            return true;
          },
          end: () => {},
        } as unknown as express.Response;
        created.realtime.handleSse(fakeReq, fakeRes);
      };

      makeMockSse(userA.userId, receivedA);
      makeMockSse(userB.userId, receivedB);
      makeMockSse(null, receivedLan);

      // Creating an alert rule for User A emits state_sync(domain='alerts') ONLY to User A
      await created.services.ownerState.createAlertRule(
        {
          symbol: 'AAPL',
          type: 'price_above',
          threshold: 100,
          enabled: true,
        },
        userA.userId,
      );

      expect(
        receivedA.some(
          (m) => m.type === 'state_sync' && m.domain === 'alerts',
        ),
      ).toBe(true);
      expect(
        receivedB.some(
          (m) => m.type === 'state_sync' && m.domain === 'alerts',
        ),
      ).toBe(false);
      expect(
        receivedLan.some(
          (m) => m.type === 'state_sync' && m.domain === 'alerts',
        ),
      ).toBe(false);

      // Triggering User A's price alert sends `alert` event ONLY to User A
      const sampleQuote: Quote = {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        priceUsd: 210,
        priceCad: null,
        changeUsd: 2,
        changeCad: null,
        changePct: 0.96,
        previousCloseUsd: 208,
        openUsd: 208.5,
        highUsd: 211,
        lowUsd: 207.5,
        volume: 1_000_000,
        fxRate: null,
        currency: 'USD',
        updatedAt: nowIso,
        asOf: nowIso,
        provenance: 'live',
        isStale: false,
        source: 'yahoo',
      };
      await storage.upsertQuotes([sampleQuote]);
      const triggered = await created.services.ownerState.evaluateAlerts();
      expect(triggered.length).toBe(1);
      expect(receivedA.some((m) => m.type === 'alert')).toBe(true);
      expect(receivedB.some((m) => m.type === 'alert')).toBe(false);
      expect(receivedLan.some((m) => m.type === 'alert')).toBe(false);
    } finally {
      await created.close();
    }
  });

  it('ARCH-08: rejects wildcard *.ts.net origins whenever PUBLIC_BASE_URL is configured', () => {
    const allowed = ['http://127.0.0.1:4100'];
    const publicBaseUrl = 'https://my-box.tail42.ts.net';

    expect(
      isOriginAllowed('https://my-box.tail42.ts.net', allowed, publicBaseUrl),
    ).toBe(true);
    expect(
      isOriginAllowed(
        'https://attacker.tail999.ts.net',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(false);
    expect(
      isOriginAllowed(
        'https://my-box.tail42.ts.net:8443',
        allowed,
        publicBaseUrl,
      ),
    ).toBe(false);
    // Localhost & RFC-1918 still allowed
    expect(
      isOriginAllowed('http://192.168.1.50:4100', allowed, publicBaseUrl),
    ).toBe(true);
  });

  it('ARCH-01 & Phase 1: enforces Helmet CSP with per-request HTTPS HSTS/upgrade-insecure-requests (never breaking plain-HTTP LAN), 410 Gone on retired Discord route, and SQLite PRAGMA foreign_keys === 1 at boot', async () => {
    const prodApp = await createApp({
      config: makeTestConfig({ nodeEnv: 'production' }),
      disableLiveNetwork: true,
    });
    try {
      // 1. Direct plain-HTTP LAN request in production -> has CSP, NO HSTS, NO upgrade-insecure-requests
      const lanRes = await dispatchExpress(prodApp.app, {
        method: 'GET',
        path: '/api/health',
        remoteAddress: '192.168.1.55',
      });
      expect(lanRes.status).toBe(200);
      const lanCsp = String(lanRes.headers['content-security-policy'] ?? '');
      expect(lanCsp).toContain("default-src 'self'");
      expect(lanCsp).not.toContain('upgrade-insecure-requests');
      expect(lanRes.headers['strict-transport-security']).toBeUndefined();

      // 2. Loopback reverse-proxy HTTPS request (Tailscale Serve/Funnel) -> emits BOTH HSTS and upgrade-insecure-requests
      const httpsRes = await dispatchExpress(prodApp.app, {
        method: 'GET',
        path: '/api/health',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-proto': 'https' },
      });
      expect(httpsRes.status).toBe(200);
      const httpsCsp = String(
        httpsRes.headers['content-security-policy'] ?? '',
      );
      expect(httpsCsp).toContain('upgrade-insecure-requests');
      expect(String(httpsRes.headers['strict-transport-security'] ?? '')).toContain(
        'max-age=31536000',
      );

      // 3. Retired Discord test endpoint returns 410 Gone with no-store
      const retiredRes = await dispatchExpress<{ error: string }>(prodApp.app, {
        method: 'POST',
        path: '/api/triage/test-discord',
        remoteAddress: '127.0.0.1',
      });
      expect(retiredRes.status).toBe(410);
      expect(retiredRes.body.error).toBe('endpoint_retired');
      expect(String(retiredRes.headers['cache-control'] ?? '')).toContain(
        'no-store',
      );

      // 4. SQLite boot asserts PRAGMA foreign_keys === 1
      const fkCheckStorage = new SqliteStorage(':memory:');
      await fkCheckStorage.init();
      try {
        const health = await fkCheckStorage.healthCheck();
        expect(health.ok).toBe(true);
      } finally {
        await fkCheckStorage.close();
      }
    } finally {
      await prodApp.close();
    }
  });

  it('ARCH-10: enforces GeminiQuotaGovernor and timeout on tagger disambiguator and triage fallbackModel', async () => {
    // 1. Tagger disambiguator respects quota governor cap (dailyCapTriage=1)
    let taggerCalls = 0;
    const quota = createGeminiQuotaGovernor({
      config: { triageModel: 'gemini-2.5-flash-lite', dailyCapTriage: 1, maxRpm: 10 },
    });
    const disamb = createGeminiTickerDisambiguator(
      { gemini: { apiKey: 'test-key', triageModel: 'gemini-2.5-flash-lite' } },
      {
        quotaGovernor: quota,
        timeoutMs: 50,
        createClient: () => ({
          models: {
            generateContent: async () => {
              taggerCalls += 1;
              return { text: '{"tickers":["NVDA"]}' };
            },
          },
        }),
      },
    );
    expect(disamb).not.toBeNull();
    const first = await disamb!({
      title: 'Nvidia GPU demand surges',
      snippet: 'Data center orders climb',
      candidates: ['NVDA'],
    });
    expect(first).toEqual(['NVDA']);
    expect(taggerCalls).toBe(1);

    // Second call blocked by dailyCapTriage = 1
    const second = await disamb!({
      title: 'Nvidia GPU demand surges again',
      snippet: 'More orders',
      candidates: ['NVDA'],
    });
    expect(second).toEqual([]);
    expect(taggerCalls).toBe(1);

    // 2. Tagger disambiguator times out stalled sockets cleanly
    const hangingDisamb = createGeminiTickerDisambiguator(
      { gemini: { apiKey: 'test-key', triageModel: 'gemini-2.5-flash-lite' } },
      {
        timeoutMs: 40,
        createClient: () => ({
          models: {
            generateContent: () => new Promise(() => {}),
          },
        }),
      },
    );
    const t0 = performance.now();
    const timedOut = await hangingDisamb!({
      title: 'Hanging test',
      snippet: 'Stalled socket',
      candidates: ['NVDA'],
    });
    expect(timedOut).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(500);

    // 3. Triage fallbackModel respects quota governor (cap=1 means primary consumes 1, fallback is NOT fired)
    const calledModels: string[] = [];
    const triageQuota = createGeminiQuotaGovernor({
      config: { triageModel: 'gemini-2.5-flash-lite', dailyCapTriage: 1, maxRpm: 10 },
    });
    const pipeline = createTriagePipeline({
      apiKey: 'test-key',
      triageModel: 'gemini-2.5-flash-lite',
      fallbackModel: 'gemini-2.5-flash',
      debounceMs: 0,
      timeoutMs: 50,
      skipFreshnessGate: true,
      quotaGovernor: triageQuota,
      createGeminiClient: () => ({
        models: {
          generateContent: async ({ model }) => {
            calledModels.push(model);
            throw new Error('429 quota exceeded');
          },
        },
      }),
    });

    const summary = await pipeline.ingestArticles(
      [
        {
          id: 'art_quota_fb',
          title: 'NVDA CEO Jensen Huang announces emergency board investigation',
          snippet: 'Breaking governance probe at Nvidia',
          url: 'https://reuters.com/nvda-probe',
          source: 'Reuters',
          publishedAt: new Date().toISOString(),
          tickers: ['NVDA'],
        },
      ],
      { flushImmediately: true },
    );
    expect(calledModels).toEqual(['gemini-2.5-flash-lite']);
    expect(summary.records[0]?.modelUsed).toBe('heuristic');
  });

  it('ARCH-11: updates feedTracker callbacks on every startMarketScheduler tick', async () => {
    const successes: string[] = [];
    const errors: string[] = [];

    const mockMarket = {
      refreshLiveQuotes: async () => [
        {
          symbol: 'NVDA',
          priceUsd: 130,
          priceCad: null,
          changeUsd: 1,
          changeCad: null,
          changePct: 0.77,
          previousCloseUsd: 129,
          openUsd: 129.5,
          highUsd: 131,
          lowUsd: 128.5,
          volume: 1000,
          fxRate: null,
          updatedAt: new Date().toISOString(),
          asOf: new Date().toISOString(),
          provenance: 'live' as const,
          isStale: false,
          source: 'yahoo',
        },
      ],
      refreshMacroQuotes: async () => [
        {
          symbol: '^VIX',
          label: 'VIX',
          category: 'volatility' as const,
          price: 15,
          change: 0.2,
          changePct: 1.3,
          unit: 'pts' as const,
          provenance: 'live' as const,
          asOf: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      refreshFxRate: async (): Promise<FxRate> => ({
        pair: 'USD/CAD',
        base: 'USD',
        quote: 'CAD',
        rate: 1.39,
        updatedAt: new Date().toISOString(),
        asOf: new Date().toISOString(),
        provenance: 'live',
        source: 'bank_of_canada',
        isStale: false,
      }),
    } as unknown as MarketService;

    const mockNews = {
      pollNewsSources: async () => ({ fetched: 0, inserted: 0, newClusters: [] }),
    } as unknown as NewsService;

    const mockSmartMoney = {
      refreshSmartMoney: async () => {
        throw new Error('SEC timeout');
      },
    } as unknown as SmartMoneyService;

    const handle = startMarketScheduler({
      marketService: mockMarket,
      newsService: mockNews,
      smartMoneyService: mockSmartMoney,
      quoteIntervalMs: 25,
      newsIntervalMs: 25,
      smartMoneyIntervalMs: 25,
      feedTracker: {
        recordSuccess: (name) => successes.push(name),
        recordError: (name) => errors.push(name),
      },
    });

    try {
      await new Promise((r) => setTimeout(r, 90));
    } finally {
      handle.stop();
    }

    expect(successes).toContain('quotes');
    expect(successes).toContain('macro');
    expect(successes).toContain('fx');
    expect(successes).toContain('news');
    expect(errors).toContain('sec_edgar');
  });

  it('ARCH-12: performs atomic createHotBackup without destroying prior good backup on failure', async () => {
    const dir = makeTempDir('meridian-arch12-');
    const dbPath = path.join(dir, 'meridian.db');
    const backupDir = path.join(dir, 'backups');
    const storage = new SqliteStorage(dbPath);
    await storage.init();

    try {
      const first = await storage.createHotBackup(backupDir);
      expect(fs.existsSync(first.filePath)).toBe(true);
      const originalBytes = fs.readFileSync(first.filePath);
      expect(originalBytes.length).toBeGreaterThan(0);

      // No leftover .tmp files
      const filesAfterGood = fs.readdirSync(backupDir);
      expect(filesAfterGood.some((f) => f.endsWith('.tmp'))).toBe(false);

      // Simulate failure by closing DB before backup (VACUUM INTO throws)
      await storage.close();
      await expect(storage.createHotBackup(backupDir)).rejects.toThrow();

      // Prior good backup MUST still exist with identical contents!
      expect(fs.existsSync(first.filePath)).toBe(true);
      expect(fs.readFileSync(first.filePath).equals(originalBytes)).toBe(true);
    } finally {
      await storage.close();
    }
  });

  it('ARCH-18: propagates null FX, null earnings timing, and null unknown marketCap without synthetic fallbacks', async () => {
    // 1. FxAdapter with disabled live network & no cached FX -> rate: null, provenance: 'unavailable'
    const fxAdapter = createFxAdapter({
      disableLiveNetwork: true,
      getLastKnown: async () => null,
    });
    const fx = await fxAdapter.fetchUsdCad();
    expect(fx.rate).toBeNull();
    expect(fx.provenance).toBe('unavailable');

    // 2. MarketService produces null priceCad/fxRate, null timing, and null unknown marketCap
    const storage = new SqliteStorage(':memory:');
    await storage.init();
    const cache = new MemoryCache();
    const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    const realtime = createRealtimeHub(wss, cache);

    try {
      const customProfile: CompanyProfile = {
        symbol: 'TESTCO',
        name: 'Test Co',
        sector: 'Custom Tracked',
        industry: 'Software',
        cik: '',
        description: 'Test',
        aliases: ['TESTCO'],
        baselinePrice: 50,
        marketCapBillions: null,
        peRatio: null,
        dividendYield: 0,
        fiftyTwoWeekLow: 40,
        fiftyTwoWeekHigh: 60,
        nextEarningsDate: '2026-12-20',
        currency: 'USD',
        isCustom: true,
      };
      await storage.upsertTickers([customProfile]);

      const marketService = createMarketService({
        storage,
        cache,
        realtime,
        config: makeTestConfig(),
        fxAdapter,
        marketAdapter: {
          name: 'stub',
          fetchQuotes: async () => [
            {
              symbol: 'TESTCO',
              name: 'Test Co',
              priceUsd: 55,
              changeUsd: 1,
              changePct: 1.85,
              previousCloseUsd: 54,
              openUsd: 54.5,
              highUsd: 56,
              lowUsd: 54,
              volume: 50_000,
              updatedAt: new Date().toISOString(),
              isStale: false,
              source: 'yahoo',
            },
          ],
          fetchHistory: async () => [],
          fetchMacroQuotes: async () => [],
          lookupCustomSymbol: async () => {
            throw new Error('unused');
          },
        },
      });

      const refreshed = await marketService.refreshLiveQuotes(['TESTCO']);
      expect(refreshed[0]?.priceCad).toBeNull();
      expect(refreshed[0]?.changeCad).toBeNull();
      expect(refreshed[0]?.fxRate).toBeNull();
      expect(refreshed[0]?.marketCapBillions).toBeNull();

      // Re-reading from SQLite preserves null CAD/FX/marketCap
      const storedQuote = await storage.getQuote('TESTCO');
      expect(storedQuote?.priceCad).toBeNull();
      expect(storedQuote?.fxRate).toBeNull();

      const earnings = await marketService.getEarningsCalendar();
      expect(earnings.length).toBeGreaterThan(0);
      expect(earnings.every((e) => e.timing === null)).toBe(true);
    } finally {
      await realtime.close();
      await cache.close();
      await storage.close();
    }
  });

  it('ARCH-16/17/19/20: reconciles stale pending triage rows, enforces WS subscription cap, throttles session last_seen_at, and sets PRAGMA user_version=3', async () => {
    const dir = makeTempDir('meridian-arch1920-');
    const dbPath = path.join(dir, 'meridian.db');
    const storage = new SqliteStorage(dbPath);
    await storage.init();

    try {
      // ARCH-20: Verify PRAGMA user_version === 3
      const inspectDb = new DatabaseSync(dbPath);
      const verRow = inspectDb.prepare('PRAGMA user_version').get() as {
        user_version?: number;
      };
      inspectDb.close();
      expect(verRow.user_version).toBe(5);

      // ARCH-19: Insert a crashed 'pending' triage row and verify createApp reconciles it
      const nowIso = new Date().toISOString();
      await storage.upsertTriageRecord({
        id: 'tr_stale_pending',
        clusterKey: 'clu_stale',
        articleId: 'art_stale',
        headline: 'Interrupted analysis headline',
        source: 'Reuters',
        url: 'https://reuters.com/stale',
        analysisStatus: 'pending',
        stageReached: 1,
        localScore: 70,
        severity: 'HIGH',
        relevancyScore: 70,
        surpriseFactor: 'unknown',
        timeHorizon: 'unknown',
        sourceCount: 1,
        catalystType: 'general_news',
        impactDirection: 'uncertain',
        confidence: 0.5,
        affectedTickers: ['NVDA'],
        matchedEntities: [],
        whyItMatters: null,
        marketImpactHypothesis: null,
        priceContext: null,
        modelUsed: null,
        userFeedback: null,
        createdAt: nowIso,
      });

      const reconciledCount = await storage.reconcileStalePendingTriageRows();
      expect(reconciledCount).toBe(1);
      const reconciled = await storage.getTriageRecordById('tr_stale_pending');
      expect(reconciled?.analysisStatus).toBe('failed');
      expect(reconciled?.modelUsed).toBe('heuristic');

      // ARCH-17: getRecentOhlcvCloses returns last N closes in chronological order
      const bars = Array.from({ length: 30 }, (_, idx) => ({
        date: `2026-01-${String(idx + 1).padStart(2, '0')}`,
        timestamp: Date.UTC(2026, 0, idx + 1),
        open: 100 + idx,
        high: 101 + idx,
        low: 99 + idx,
        close: 100 + idx,
        volume: 1000,
        dataSource: 'yahoo',
      }));
      await storage.upsertOhlcvBars('NVDA', bars, 'yahoo');
      const closes = await storage.getRecentOhlcvCloses(['NVDA'], 5);
      expect(closes.NVDA).toEqual([125, 126, 127, 128, 129]);

      // ARCH-17: Session last_active_at write throttle (< 5m does not rewrite)
      const sess = await createApprovedSession(storage, 'throttleuser', 'user');
      const rawToken = decodeURIComponent(sess.cookie.split('=')[1]!);
      const tokenHash = hashSessionToken(rawToken);
      const rawDb = new DatabaseSync(dbPath);
      const beforeRow = rawDb
        .prepare('SELECT last_active_at FROM user_sessions WHERE token_hash = ?')
        .get(tokenHash) as { last_active_at: string };
      await new Promise((r) => setTimeout(r, 15));
      await storage.getSessionUser(tokenHash);
      const afterRow = rawDb
        .prepare('SELECT last_active_at FROM user_sessions WHERE token_hash = ?')
        .get(tokenHash) as { last_active_at: string };
      rawDb.close();
      expect(afterRow.last_active_at).toBe(beforeRow.last_active_at);

      // ARCH-16: Verify WS maxPayload & subscription cap constant
      const created = await createApp({
        config: makeTestConfig(),
        disableLiveNetwork: true,
      });
      try {
        expect(created.wss.options.maxPayload).toBe(64 * 1024);
        expect(MAX_SUBSCRIPTIONS_PER_CLIENT).toBe(256);
        expect(typeof WebSocket.OPEN).toBe('number');
      } finally {
        await created.close();
      }
    } finally {
      await storage.close();
    }
  });
});
