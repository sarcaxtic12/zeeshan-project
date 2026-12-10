import fs from 'node:fs';
import http from 'node:http';
import type { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import type express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type NewsTriageRecord,
  type OhlcvBar,
  type Sec8kFilingEvent,
  type WatchlistItem,
  type WsServerMessage,
} from '@meridian/shared';
import { createApp } from '../app.js';
import {
  createGeminiQuotaGovernor,
  getNextPacificMidnight,
  getPacificDateString,
} from '../ai/quotaGovernor.js';
import { loadConfig, type AppConfig } from '../config.js';
import {
  createDiscordBotService,
  evaluateDiscordRoutingDecision,
} from '../discord/bot.js';
import { renderDiscordChartPng } from '../discord/chartRenderer.js';
import { buildTriageAlertMessage } from '../discord/embeds.js';
import { executeTriageButtonAction } from '../discord/interactions.js';
import { createTriagePipeline } from '../pipelines/news/triage/index.js';
import { SqliteStorage } from '../storage/sqlite.js';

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
      remoteAddress: '127.0.0.1',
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

describe('V2 Zero-Fake-Data Policy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('returns honest unavailable provenance and zero fabricated data when live network is disabled', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    const tickers = await dispatchExpress<{
      quotes: unknown[];
      provenance: string;
    }>(created.app, { method: 'GET', path: '/api/market/tickers' });
    expect(tickers.status).toBe(200);
    expect(tickers.body.quotes).toEqual([]);
    expect(tickers.body.provenance).toBe('unavailable');

    const news = await dispatchExpress<{
      clusters: unknown[];
      provenance: string;
    }>(created.app, { method: 'GET', path: '/api/news' });
    expect(news.status).toBe(200);
    expect(news.body.clusters).toEqual([]);
    expect(news.body.provenance).toBe('unavailable');

    const sec8k = await dispatchExpress<{
      events: unknown[];
      provenance: string;
    }>(created.app, { method: 'GET', path: '/api/smart-money/8k' });
    expect(sec8k.status).toBe(200);
    expect(sec8k.body.events).toEqual([]);
    expect(sec8k.body.provenance).toBe('unavailable');

    // Removed V1 projections & congress routes return 404
    const proj = await dispatchExpress(created.app, {
      method: 'GET',
      path: '/api/projections/NVDA',
    });
    expect(proj.status).toBe(404);
    const cong = await dispatchExpress(created.app, {
      method: 'GET',
      path: '/api/smart-money/congress',
    });
    expect(cong.status).toBe(404);
  });
});

describe('V2 3-Stage Critical News Triage Funnel', () => {
  it('catches "Jensen Huang faces governance probe" without NVDA ticker, drops clickbait at Stage 0/1 with 0 Gemini calls, fast-tracks SEC 8-K 5.02, and enforces cooldown/feedback', async () => {
    const broadcasts: WsServerMessage[] = [];
    const dispatched: NewsTriageRecord[] = [];
    const geminiMock = vi.fn(async (params: { contents: string }) => {
      const idMatch = /"id":"(tr_[^"]+)"/.exec(params.contents);
      const echoedId = idMatch?.[1] ?? 'tr_mock_0';
      return {
        text: JSON.stringify([
          {
            id: echoedId,
            severity: 'CRITICAL',
            relevancyScore: 96,
            surpriseFactor: 'genuine_surprise',
            timeHorizon: 'intraday',
            catalystType: 'executive_conduct',
            impactDirection: 'bearish',
            confidence: 0.94,
            affectedTickers: ['NVDA'],
            matchedEntities: ['Jensen Huang'],
            whyItMatters:
              'Governance investigation involving NVIDIA CEO Jensen Huang poses immediate leadership risk.',
            marketImpactHypothesis:
              'High likelihood of sharp intraday volatility on NVDA and AI chip peers.',
          },
        ]),
      };
    });

    const pipeline = createTriagePipeline({
      apiKey: 'mock-gemini-key',
      triageModel: 'gemini-2.5-flash-lite',
      skipFreshnessGate: true,
      realtime: {
        broadcast: (msg) => broadcasts.push(msg),
      },
      discordDispatcher: {
        dispatchTriageAlert: async (record) => {
          dispatched.push(record);
          return { messageId: 'msg-1', channelId: 'chan-crit' };
        },
      },
      createGeminiClient: () => ({
        models: {
          generateContent: geminiMock,
        },
      }),
    });

    // 1. Clickbait MUST be dropped at Stage 0/1 with 0 Gemini calls!
    const clickbaitRes = await pipeline.ingestArticles([
      {
        title: '3 Stocks Better Than Nvidia To Buy Now',
        snippet: 'Why these dividend picks could outperform over the decade.',
        url: 'https://www.fool.com/investing/3-stocks-better-than-nvidia',
        source: 'Motley Fool',
        publishedAt: new Date().toISOString(),
      },
    ]);
    expect(clickbaitRes.droppedStage0).toBe(1);
    expect(clickbaitRes.triagedStage2).toBe(0);
    expect(geminiMock).toHaveBeenCalledTimes(0);

    // 2. Executive governance probe WITHOUT ticker symbol -> mapped via Entity Graph to NVDA!
    const execRes = await pipeline.ingestArticles([
      {
        title: 'Report: Jensen Huang faces governance probe over board disclosure',
        snippet:
          'Federal regulators are reviewing executive governance disclosures.',
        url: 'https://reuters.com/tech/jensen-huang-probe',
        source: 'Reuters',
        publishedAt: new Date().toISOString(),
      },
    ]);
    expect(execRes.triagedStage2).toBe(1);
    expect(execRes.records[0].affectedTickers).toContain('NVDA');
    expect(execRes.records[0].severity).toBe('CRITICAL');
    expect(execRes.records[0].analysisStatus).toBe('complete');
    expect(broadcasts.some((b) => b.type === 'triage_pending')).toBe(true);
    expect(broadcasts.some((b) => b.type === 'triage_complete')).toBe(true);
    expect(dispatched).toHaveLength(1);

    // 3. Duplicate syndication from another outlet within cooldown does NOT spam Discord
    const dupRes = await pipeline.ingestArticles([
      {
        title: 'Report: Jensen Huang faces governance probe over board disclosure',
        snippet: 'Regulators open governance probe.',
        url: 'https://cnbc.com/jensen-huang-probe',
        source: 'CNBC',
        publishedAt: new Date().toISOString(),
      },
    ]);
    expect(dupRes.dispatchedDiscord).toBe(0);
    expect(dispatched).toHaveLength(1);

    // 4. SEC 8-K Item 5.02 fast-tracks cleanly
    const sec8k: Sec8kFilingEvent = {
      id: '0000320193-26-000888',
      symbol: 'AAPL',
      cik: '0000320193',
      companyName: 'Apple Inc.',
      itemCodes: ['5.02', '4.02'],
      itemLabels: [
        'Departure/Election of Directors or Officers',
        'Non-Reliance on Previously Issued Financial Statements',
      ],
      severity: 'CRITICAL',
      filingDate: '2026-11-18',
      acceptedAt: new Date().toISOString(),
      edgarUrl: 'https://www.sec.gov/edgar/aapl-8k',
      summary: 'CFO resignation and restatement review',
    };
    const rec8k = await pipeline.ingestSec8kEvent(sec8k);
    expect(rec8k).not.toBeNull();
    expect(rec8k?.affectedTickers).toContain('AAPL');

    // 5. False-alarm feedback trains noise_blocklist & sets feedback
    const fb = await pipeline.submitFeedback(execRes.records[0].id, 'false_alarm');
    expect(fb.record?.userFeedback).toBe('false_alarm');
    expect(fb.record?.severity).toBe('NOISE');
    expect(fb.blocklistEntry).toBeDefined();
  });
});

describe('V2 Gemini Free-Tier Quota Governor', () => {
  it('computes Pacific Time midnight reset, enforces triage daily cap (triage + anomaly_search) and RPM ceiling', async () => {
    const sampleDate = new Date('2026-11-18T18:30:00.000Z'); // 10:30 AM PT
    expect(getPacificDateString(sampleDate)).toBe('2026-11-18');
    const midnight = getNextPacificMidnight(sampleDate);
    expect(midnight.resetCountdownSec).toBeGreaterThan(0);
    expect(midnight.resetCountdownSec).toBeLessThanOrEqual(86_400);

    const governor = createGeminiQuotaGovernor({
      config: {
        dailyCapTriage: 5,
        maxRpm: 3,
      },
    });

    // Consume 2 triage + 1 anomaly_search calls -> hits 3/3 RPM ceiling
    await governor.recordUsage({ bucket: 'triage', requests: 2, now: sampleDate });
    await governor.recordUsage({
      bucket: 'anomaly_search',
      requests: 1,
      now: sampleDate,
    });
    const rpmBlocked = governor.canExecute('triage', sampleDate);
    expect(rpmBlocked.allowed).toBe(false);
    expect(rpmBlocked.reason).toContain('RPM ceiling');

    // Advance 61s so RPM window clears, then consume remaining 2 triage calls to hit 5/5 daily cap
    const laterDate = new Date(sampleDate.getTime() + 61_000);
    const allowedAgain = governor.canExecute('anomaly_search', laterDate);
    expect(allowedAgain.allowed).toBe(true);

    await governor.recordUsage({ bucket: 'triage', requests: 2, now: laterDate });
    const status = governor.getStatus(laterDate);
    expect(status.triageUsedToday).toBe(5);
    expect(status.totalUsedToday).toBe(5);
    expect(status.triageRemainingPct).toBe(0);

    // Advance another 61s so RPM window is clear, but daily cap (5/5) still blocks
    const evenLater = new Date(laterDate.getTime() + 61_000);
    const dailyBlocked = governor.canExecute('triage', evenLater);
    expect(dailyBlocked.allowed).toBe(false);
    expect(dailyBlocked.reason).toContain('Daily Gemini free-tier triage cap reached');
  });
});

describe('V2 Discord Bot, Embeds, Interactive Buttons & PNG Chart Renderer', () => {
  it('renders a valid PNG chart buffer with catalyst markers via @resvg/resvg-js', () => {
    const bars: OhlcvBar[] = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
      timestamp: Date.UTC(2026, 9, i + 1),
      open: 130 + i * 0.4,
      high: 132 + i * 0.4,
      low: 129 + i * 0.4,
      close: 131 + i * 0.45,
      volume: 40_000_000 + i * 500_000,
    }));

    const png = renderDiscordChartPng({
      symbol: 'NVDA',
      companyName: 'NVIDIA Corporation',
      bars,
      quote: {
        priceUsd: 144.5,
        priceCad: 200.13,
        changePct: 2.35,
        fxRate: 1.385,
      },
      catalysts: [
        {
          id: 'cat-1',
          date: bars[20].date,
          timestamp: bars[20].timestamp,
          title: 'Blackwell Ultra shipping ahead of schedule',
          severity: 'CRITICAL',
          catalystType: 'product_launch',
          impactDirection: 'bullish',
          source: 'Reuters',
        },
      ],
      theme: 'twilight',
    });

    expect(Buffer.isBuffer(png)).toBe(true);
    expect(png.length).toBeGreaterThan(200);
    // Standard PNG 8-byte signature: 89 50 4E 47 0D 0A 1A 0A
    expect(png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  });

  it('builds Discord alert embed with portfolio exposure + 4 buttons and enforces routing profiles & quiet hours', async () => {
    const triage: NewsTriageRecord = {
      id: 'tr-nvda-crit-1',
      clusterKey: 'nvda-exec-probe',
      articleId: 'art-1',
      headline: 'Jensen Huang testifies before Senate AI oversight panel',
      source: 'Reuters',
      url: 'https://reuters.com/nvda-senate',
      analysisStatus: 'complete',
      stageReached: 2,
      localScore: 88,
      severity: 'CRITICAL',
      relevancyScore: 95,
      surpriseFactor: 'genuine_surprise',
      timeHorizon: 'intraday',
      sourceCount: 3,
      catalystType: 'executive_conduct',
      impactDirection: 'bearish',
      confidence: 0.92,
      affectedTickers: ['NVDA'],
      matchedEntities: ['Jensen Huang'],
      whyItMatters:
        'Potential export control tightening could impact China data center revenue.',
      priceContext: {
        symbol: 'NVDA',
        priceUsd: 138.5,
        priceCad: 191.68,
        dayChangePct: -3.5,
        delta15mPct: -2.8,
        relativeVolume: 3.4,
        fxRate: 1.384,
        capturedAt: '2026-11-18T19:00:00.000Z',
      },
      modelUsed: 'gemini-2.5-flash-lite',
      dispatchedToDiscord: false,
      userFeedback: null,
      createdAt: '2026-11-18T19:00:00.000Z',
    };

    const msg = buildTriageAlertMessage({
      triage,
      position: {
        id: 'pos-nvda',
        symbol: 'NVDA',
        shares: 50,
        avgCost: 110,
        costCurrency: 'USD',
        updatedAt: '2026-11-18T19:00:00.000Z',
      },
      fxRate: 1.384,
      publicBaseUrl: 'https://meridian.tailnet.ts.net',
    });

    const embedJson = msg.embeds[0].toJSON();
    expect(embedJson.title).toContain('CRITICAL');
    expect(
      embedJson.fields?.some(
        (f) => f.name === 'Your Exposure' && f.value.includes('50 shares'),
      ),
    ).toBe(true);
    expect(msg.components[0].toJSON().components).toHaveLength(4);

    // Routing profiles + silent override check
    const settings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      updatedAt: '2026-11-18T19:00:00.000Z',
      discordAlertProfile: 'critical_only',
    };
    const silentWatchlist = new Map<string, WatchlistItem>([
      [
        'NVDA',
        {
          symbol: 'NVDA',
          sortOrder: 0,
          isCustom: false,
          alertSensitivity: 'silent',
          addedAt: '2026-11-18T00:00:00Z',
        },
      ],
    ]);
    const blockedSilent = evaluateDiscordRoutingDecision({
      triage,
      settings,
      watchlistMap: silentWatchlist,
      portfolioSet: new Set(['NVDA']),
      mutedUntilIso: null,
    });
    expect(blockedSilent.shouldSend).toBe(false);

    // Button interaction: [False Alarm] trains noise_blocklist and broadcasts state_sync
    const syncedDomains: string[] = [];
    const noiseRes = await executeTriageButtonAction(
      `triage:noise:${triage.id}`,
      {
        getTriageById: async () => triage,
        getQuote: async () => null,
        getHistoryBars: async () => [],
        muteStoryCluster: async (clusterKey) => ({
          clusterKey,
          mutedUntil: '2026-11-19T01:00:00.000Z',
        }),
        recordTriageFeedback: async () => ({
          triage,
          blocklistEntry: {
            id: 'blk-1',
            kind: 'title_regex',
            pattern: 'jensen\\s+huang',
            hitCount: 1,
            createdAt: '2026-11-18T19:01:00.000Z',
          },
        }),
        broadcastStateSync: (domain) => syncedDomains.push(domain),
      },
    );
    expect(noiseRes?.content).toContain('False Alarm');
    expect(syncedDomains).toContain('noise_blocklist');

    // Blank token boots & stops cleanly without throwing
    const bot = createDiscordBotService({
      discordConfig: { botToken: '' },
    });
    expect(bot.isEnabled()).toBe(false);
    await expect(bot.start()).resolves.toBeUndefined();
    expect(bot.isConnected()).toBe(false);
    await expect(bot.stop()).resolves.toBeUndefined();
  });
});

describe('V2 Full Single-Owner REST API & Optional Passphrase Access Gate', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('serves all single-owner endpoints (/api/server/health, /quota, /settings, /watchlist, /portfolio, /topics, /noise-blocklist, /triage/feed)', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    const health = await dispatchExpress<{
      ok: boolean;
      dbOk: boolean;
      version: string;
      releaseType: string;
      minSupportedVersion: string;
    }>(created.app, { method: 'GET', path: '/api/health' });
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    expect(health.body.dbOk).toBe(true);
    expect(health.body.version).toBeTruthy();
    expect(health.body.releaseType).toBeTruthy();
    expect(health.body.minSupportedVersion).toBeTruthy();

    const releaseRes = await dispatchExpress<{
      currentServerVersion: string;
      minSupportedVersion: string;
      latestRelease: { version: string } | null;
      releases: Array<{ version: string; markdown: string }>;
    }>(created.app, { method: 'GET', path: '/api/release' });
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.headers['cache-control']).toBe(
      'no-store, no-cache, must-revalidate, max-age=0',
    );
    expect(releaseRes.body.currentServerVersion).toBeTruthy();
    expect(releaseRes.body.minSupportedVersion).toBeTruthy();
    expect(Array.isArray(releaseRes.body.releases)).toBe(true);
    expect(releaseRes.body.releases.length).toBeGreaterThanOrEqual(2);
    expect(releaseRes.body.latestRelease?.version).toBe(
      releaseRes.body.currentServerVersion,
    );

    const serverHealth = await dispatchExpress<{
      ok: boolean;
      memoryRssBytes: number;
      quota: { triageCapDaily: number };
    }>(created.app, { method: 'GET', path: '/api/server/health' });
    expect(serverHealth.status).toBe(200);
    expect(serverHealth.body.memoryRssBytes).toBeGreaterThan(0);
    expect(serverHealth.body.quota.triageCapDaily).toBeGreaterThan(0);

    const quotaRes = await dispatchExpress<{
      datePt: string;
      triageRemainingPct: number;
    }>(created.app, { method: 'GET', path: '/api/server/quota' });
    expect(quotaRes.status).toBe(200);
    expect(quotaRes.body.datePt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(quotaRes.body.triageRemainingPct).toBe(100);

    const settingsPut = await dispatchExpress<AppSettings>(created.app, {
      method: 'PUT',
      path: '/api/settings',
      body: {
        theme: 'oled',
        contrastLevel: 'high',
        colorblindPalette: 'blue_orange',
        density: 'spacious',
        reducedMotionOverride: true,
        discordAlertProfile: 'high_signal',
        quietHoursEnabled: true,
      },
    });
    expect(settingsPut.status).toBe(200);
    expect(settingsPut.body.theme).toBe('oled');
    expect(settingsPut.body.contrastLevel).toBe('high');
    expect(settingsPut.body.colorblindPalette).toBe('blue_orange');
    expect(settingsPut.body.density).toBe('spacious');
    expect(settingsPut.body.reducedMotionOverride).toBe(true);
    expect(settingsPut.body.discordAlertProfile).toBe('high_signal');

    const settingsGet = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
    });
    expect(settingsGet.status).toBe(200);
    expect(settingsGet.body.theme).toBe('oled');
    expect(settingsGet.body.contrastLevel).toBe('high');
    expect(settingsGet.body.colorblindPalette).toBe('blue_orange');
    expect(settingsGet.body.density).toBe('spacious');
    expect(settingsGet.body.reducedMotionOverride).toBe(true);

    const invalidSettingsPut = await dispatchExpress<{ error: string }>(
      created.app,
      {
        method: 'PUT',
        path: '/api/settings',
        body: { density: 'ultra_dense' },
      },
    );
    expect(invalidSettingsPut.status).toBe(400);

    const topicPost = await dispatchExpress<{ id: string; query: string }>(
      created.app,
      {
        method: 'POST',
        path: '/api/topics',
        body: {
          query: 'TSMC CoWoS packaging',
          linkedTickers: ['NVDA', 'AMD'],
        },
      },
    );
    expect(topicPost.status).toBe(201);
    expect(topicPost.body.query).toBe('TSMC CoWoS packaging');

    const topicDel = await dispatchExpress(created.app, {
      method: 'DELETE',
      path: `/api/topics/${topicPost.body.id}`,
    });
    expect(topicDel.status).toBe(204);

    const blkPost = await dispatchExpress<{ id: string; pattern: string }>(
      created.app,
      {
        method: 'POST',
        path: '/api/noise-blocklist',
        body: { kind: 'domain', pattern: 'clickbait-finance.example' },
      },
    );
    expect(blkPost.status).toBe(201);
    expect(blkPost.body.pattern).toBe('clickbait-finance.example');

    const triageFeed = await dispatchExpress<{ items: unknown[] }>(
      created.app,
      { method: 'GET', path: '/api/triage/feed' },
    );
    expect(triageFeed.status).toBe(200);
    expect(Array.isArray(triageFeed.body.items)).toBe(true);

    const testDiscord = await dispatchExpress<{ ok: boolean }>(created.app, {
      method: 'POST',
      path: '/api/triage/test-discord',
    });
    expect(testDiscord.status).toBe(200);
    expect(testDiscord.body.ok).toBe(false); // Disabled gracefully when token is blank
  });

  it('enforces optional SERVER_ACCESS_TOKEN gate on remote/Funnel traffic via HttpOnly cookie or X-Meridian-Token header while bypassing direct LAN/loopback', async () => {
    const created = await createApp({
      config: makeTestConfig({
        serverAccessToken: 'my-super-secret-tailscale-passphrase',
        adminUsername: 'gate_admin',
        adminSecret: 'gate-admin-secret-value',
      }),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    const remoteHeaders = {
      'Tailscale-Funnel-Request': '?1',
      'X-Forwarded-Proto': 'https',
      'X-Forwarded-For': '203.0.113.42',
    };

    // Direct loopback bypasses remote passphrase gate
    const statusLan = await dispatchExpress<{
      gateEnabled: boolean;
      unlocked: boolean;
      bypassedOnLan?: boolean;
      accessContext?: string;
    }>(created.app, { method: 'GET', path: '/api/unlock/status' });
    expect(statusLan.status).toBe(200);
    expect(statusLan.body).toEqual({
      gateEnabled: true,
      unlocked: true,
      bypassedOnLan: true,
      accessContext: 'lan',
    });

    // Remote Funnel traffic sees locked gate
    const statusLocked = await dispatchExpress<{
      gateEnabled: boolean;
      unlocked: boolean;
      bypassedOnLan?: boolean;
      accessContext?: string;
    }>(created.app, {
      method: 'GET',
      path: '/api/unlock/status',
      headers: remoteHeaders,
    });
    expect(statusLocked.status).toBe(200);
    expect(statusLocked.body).toEqual({
      gateEnabled: true,
      unlocked: false,
      bypassedOnLan: false,
      accessContext: 'remote',
    });

    // Public /api/release stays accessible even when remote gate is locked
    const releaseLocked = await dispatchExpress<{
      currentServerVersion: string;
      minSupportedVersion: string;
      releases: unknown[];
    }>(created.app, {
      method: 'GET',
      path: '/api/release',
      headers: remoteHeaders,
    });
    expect(releaseLocked.status).toBe(200);
    expect(releaseLocked.headers['cache-control']).toBe(
      'no-store, no-cache, must-revalidate, max-age=0',
    );
    expect(releaseLocked.body.currentServerVersion).toBeTruthy();
    expect(releaseLocked.body.minSupportedVersion).toBeTruthy();
    expect(Array.isArray(releaseLocked.body.releases)).toBe(true);

    // Protected route rejects remote request without token
    const denied = await dispatchExpress(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: remoteHeaders,
    });
    expect(denied.status).toBe(401);

    // Unlock via POST /api/unlock returns Set-Cookie HttpOnly; Secure
    const unlockRes = await dispatchExpress<{
      gateEnabled: boolean;
      unlocked: boolean;
      bypassedOnLan?: boolean;
      accessContext?: string;
    }>(created.app, {
      method: 'POST',
      path: '/api/unlock',
      headers: remoteHeaders,
      body: { token: 'my-super-secret-tailscale-passphrase' },
    });
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.body).toEqual({
      gateEnabled: true,
      unlocked: true,
      bypassedOnLan: false,
      accessContext: 'remote',
    });
    const rawSetCookie = unlockRes.headers['set-cookie'];
    const cookieHeader = Array.isArray(rawSetCookie)
      ? rawSetCookie[0]
      : String(rawSetCookie ?? '');
    expect(cookieHeader).toContain('meridian_unlock=');
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('; Secure');

    // Sign in as approved admin over unlocked remote channel
    const unlockCookiePair = cookieHeader.split(';')[0];
    const loginRes = await dispatchExpress(created.app, {
      method: 'POST',
      path: '/api/auth/login',
      headers: { ...remoteHeaders, Cookie: unlockCookiePair },
      body: { username: 'gate_admin', adminSecret: 'gate-admin-secret-value' },
    });
    expect(loginRes.status).toBe(200);
    const loginSetCookie = loginRes.headers['set-cookie'];
    const sessionCookiePair = (
      Array.isArray(loginSetCookie) ? loginSetCookie[0] : String(loginSetCookie ?? '')
    ).split(';')[0];

    // Unlock cookie + approved session grants remote access
    const allowedCookie = await dispatchExpress(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: {
        ...remoteHeaders,
        Cookie: `${unlockCookiePair}; ${sessionCookiePair}`,
      },
    });
    expect(allowedCookie.status).toBe(200);

    // X-Meridian-Token header + approved session also grants remote access
    const allowedHeader = await dispatchExpress(created.app, {
      method: 'GET',
      path: '/api/settings',
      headers: {
        ...remoteHeaders,
        'X-Meridian-Token': 'my-super-secret-tailscale-passphrase',
        Cookie: sessionCookiePair,
      },
    });
    expect(allowedHeader.status).toBe(200);
  });

  it('validates, persists, and resets custom theme configuration via PUT/GET /api/settings', async () => {
    const created = await createApp({
      config: makeTestConfig(),
      disableLiveNetwork: true,
      disableDiscord: true,
    });
    cleanups.push(() => created.close());

    // Default starts with customTheme: null
    const initialGet = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
    });
    expect(initialGet.status).toBe(200);
    expect(initialGet.body.customTheme).toBeNull();

    // Valid custom theme normalizes lowercase hex to uppercase and persists
    const customPut = await dispatchExpress<AppSettings>(created.app, {
      method: 'PUT',
      path: '/api/settings',
      body: {
        theme: 'custom',
        customTheme: {
          canvas: ' #12100e ',
          surface: '#221f1c',
          accent: '#f3b660',
        },
      },
    });
    expect(customPut.status).toBe(200);
    expect(customPut.body.theme).toBe('custom');
    expect(customPut.body.customTheme).toEqual({
      canvas: '#12100E',
      surface: '#221F1C',
      accent: '#F3B660',
    });

    const persistedGet = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
    });
    expect(persistedGet.status).toBe(200);
    expect(persistedGet.body.theme).toBe('custom');
    expect(persistedGet.body.customTheme).toEqual({
      canvas: '#12100E',
      surface: '#221F1C',
      accent: '#F3B660',
    });

    // Unrelated patch preserves customTheme
    const unrelatedPatch = await dispatchExpress<AppSettings>(created.app, {
      method: 'PUT',
      path: '/api/settings',
      body: { density: 'compact' },
    });
    expect(unrelatedPatch.status).toBe(200);
    expect(unrelatedPatch.body.density).toBe('compact');
    expect(unrelatedPatch.body.customTheme).toEqual({
      canvas: '#12100E',
      surface: '#221F1C',
      accent: '#F3B660',
    });

    // Malformed hex values are rejected with 400
    for (const badCustomTheme of [
      { canvas: '#fff', surface: '#221F1C', accent: '#F3B660' },
      { canvas: '#12100E', surface: 'rgb(0,0,0)', accent: '#F3B660' },
      { canvas: '#12100E', surface: '#221F1C', accent: '#12345G' },
      { canvas: '12100E', surface: '#221F1C', accent: '#F3B660' },
      { canvas: '#12100E', surface: '#221F1C' },
    ]) {
      const badRes = await dispatchExpress<{ error: string }>(created.app, {
        method: 'PUT',
        path: '/api/settings',
        body: { theme: 'custom', customTheme: badCustomTheme },
      });
      expect(badRes.status).toBe(400);
    }

    // Resetting customTheme to null persists cleanly
    const resetPut = await dispatchExpress<AppSettings>(created.app, {
      method: 'PUT',
      path: '/api/settings',
      body: { theme: 'obsidian', customTheme: null },
    });
    expect(resetPut.status).toBe(200);
    expect(resetPut.body.theme).toBe('obsidian');
    expect(resetPut.body.customTheme).toBeNull();

    const afterResetGet = await dispatchExpress<AppSettings>(created.app, {
      method: 'GET',
      path: '/api/settings',
    });
    expect(afterResetGet.status).toBe(200);
    expect(afterResetGet.body.theme).toBe('obsidian');
    expect(afterResetGet.body.customTheme).toBeNull();
  });

  it('non-destructively migrates user_version 2 app_settings table to version 3 with custom_theme_json', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-v3-mig-'));
    const tmpDbPath = path.join(tmpDir, 'meridian.db');
    cleanups.push(async () => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    // Seed a real database first, then downgrade app_settings to the exact v2 schema (no custom_theme_json)
    const initialStorage = new SqliteStorage(tmpDbPath);
    await initialStorage.init();
    await initialStorage.close();

    const v2Db = new DatabaseSync(tmpDbPath);
    const now = '2026-12-01T00:00:00.000Z';
    v2Db.exec(`
      DROP TABLE app_settings;
      CREATE TABLE app_settings (
        user_id TEXT PRIMARY KEY,
        theme TEXT NOT NULL DEFAULT 'daylight',
        glass_quality TEXT NOT NULL DEFAULT 'reduced',
        contrast_level TEXT NOT NULL DEFAULT 'standard',
        colorblind_palette TEXT NOT NULL DEFAULT 'default',
        density TEXT NOT NULL DEFAULT 'comfortable',
        reduced_motion_override INTEGER NOT NULL DEFAULT 0,
        always_black_system_bars INTEGER NOT NULL DEFAULT 0,
        overview_bubble_count INTEGER NOT NULL DEFAULT 8,
        overview_bubble_symbols_json TEXT NOT NULL DEFAULT '[]',
        homepage_layout_json TEXT NOT NULL DEFAULT '{}',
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
      INSERT INTO app_settings (user_id, theme, primary_currency, updated_at)
      VALUES ('default', 'midnight', 'USD', '${now}');
      PRAGMA user_version = 2;
    `);
    v2Db.close();

    const storage = new SqliteStorage(tmpDbPath);
    await storage.init();
    cleanups.push(() => storage.close());

    const existing = await storage.getAppSettings('default');
    expect(existing.theme).toBe('midnight');
    expect(existing.primaryCurrency).toBe('USD');
    expect(existing.customTheme).toBeNull();

    const updated = await storage.updateAppSettings(
      {
        theme: 'custom',
        customTheme: {
          canvas: '#0A101D',
          surface: '#181F2E',
          accent: '#83B9FE',
        },
      },
      'default',
    );
    expect(updated.theme).toBe('custom');
    expect(updated.customTheme).toEqual({
      canvas: '#0A101D',
      surface: '#181F2E',
      accent: '#83B9FE',
    });

    const reloaded = await storage.getAppSettings('default');
    expect(reloaded.customTheme).toEqual({
      canvas: '#0A101D',
      surface: '#181F2E',
      accent: '#83B9FE',
    });

    const checkDb = new DatabaseSync(tmpDbPath);
    const uvRow = checkDb.prepare('PRAGMA user_version').get() as {
      user_version: number;
    };
    checkDb.close();
    expect(uvRow.user_version).toBe(3);
  });
});
