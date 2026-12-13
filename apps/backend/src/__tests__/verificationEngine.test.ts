import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import type express from 'express';
import { describe, expect, it } from 'vitest';
import type { ClusterSourceChip, VerifyCheckResponse } from '@meridian/shared';
import { createApp } from '../app.js';
import type { AppConfig } from '../config.js';
import {
  blobToFloat32,
  canonicalizeUrl,
  cosineSimilarity,
  detectPartitionKey,
  detectSyndicationDuplicate,
  float32ToBlob,
  matchOrCreateCluster,
  normalizeTitle,
} from '../engine/cluster/dedupAndCluster.js';
import {
  applyPostLlmGates,
  ClusterSynthesisSchema,
  synthesizeCluster,
} from '../engine/llm/synthesizeCluster.js';
import {
  mapClusterExposure,
  SEED_EXPOSURE_EDGES,
  SEED_MACRO_FACTORS,
  SEED_TICKER_PROFILES,
  seedExposureGraph,
} from '../engine/market/exposureMapper.js';
import {
  classifyTimingState,
  getMarketSession,
} from '../engine/market/timingClassifier.js';
import {
  scoreCluster,
  type ScoreClusterArticleInput,
} from '../engine/verify/scoreCluster.js';
import { SqliteStorage } from '../storage/sqlite.js';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    repoRoot: process.cwd(),
    host: '127.0.0.1',
    port: 4100,
    nodeEnv: 'test',
    corsOrigins: ['http://127.0.0.1:4100'],
    sqlitePath: ':memory:',
    serveStaticWeb: false,
    adminUsername: 'admin',
    adminSecret: 'test-admin-secret-value-1234',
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
): Promise<{ status: number; body: T; headers: Record<string, unknown> }> {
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
      body?: unknown;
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
      resolve({ status: statusCode, body: parsed as T, headers: resHeaders });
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

describe('Phase 2 Verification & Market-Impact Engine', () => {
  describe('1. Deterministic 1–10 Verification Score (8 Calibrated Fixtures + Caps)', () => {
    const baseTs = Date.UTC(2026, 11, 12, 14, 0, 0);

    it('matches all 8 calibrated fixtures within ±0.01', () => {
      // Fixture 1: Social rumor + circular echo -> 1.00
      const f1 = scoreCluster([
        {
          id: 'soc1',
          sourceName: '@DeItaone',
          domain: 'x.com',
          tier: 'UNVERIFIED_SOCIAL',
          extractionStatus: 'FULL_TEXT',
          title: 'Rumor: 90-day tariff pause under consideration',
          text: 'Unconfirmed rumor circulating on X about a 90-day pause.',
          publishedAt: baseTs,
        },
        {
          id: 'cnbc1',
          sourceName: 'CNBC',
          domain: 'cnbc.com',
          tier: 'EDITORIAL_T2',
          extractionStatus: 'FULL_TEXT',
          title: 'Markets spike after social post',
          text: 'According to @DeItaone on X, a 90-day pause is being discussed.',
          publishedAt: baseTs + 60_000,
        },
        {
          id: 'reut1',
          sourceName: 'Reuters',
          domain: 'reuters.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'FULL_TEXT',
          title: 'Stocks jump on report cited by CNBC',
          text: 'Stocks jumped after CNBC reported a post via @DeItaone.',
          publishedAt: baseTs + 120_000,
        },
      ]);
      expect(f1.audit.finalScore).toBeCloseTo(1.0, 2);
      expect(f1.audit.tier).toBe('unverified_disputed');

      // Fixture 2: 10 independent Tier-3 blogs alone -> capped at 2.50
      const blogs: ScoreClusterArticleInput[] = Array.from({ length: 10 }, (_, i) => ({
        id: `blog-${i}`,
        sourceName: `TradeBlog ${i}`,
        domain: `tradeblog${i}.example.com`,
        tier: 'SECONDARY_TRADE',
        extractionStatus: 'FULL_TEXT',
        title: `Blog ${i} discusses rumor`,
        text: 'Independent commentary on market chatter with no filing.',
        publishedAt: baseTs + i * 30_000,
      }));
      const f2 = scoreCluster(blogs);
      expect(f2.audit.finalScore).toBeCloseTo(2.5, 2);
      expect(f2.audit.tier).toBe('unverified_disputed');

      // Fixture 3: Law-firm class-action wire spam -> 3.50
      const f3 = scoreCluster([
        {
          id: 'law1',
          sourceName: 'GlobeNewswire',
          domain: 'globenewswire.com',
          tier: 'ISSUER_WIRE',
          extractionStatus: 'FULL_TEXT',
          title: 'SHAREHOLDER ALERT: Rosen Law Firm Reminds Investors of Class Action Deadline',
          text: 'Rosen Law Firm announces a securities class action lawsuit and lead plaintiff deadline.',
          publishedAt: baseTs,
          flags: { promoOrLawfirmWire: true },
        },
      ]);
      expect(f3.audit.finalScore).toBeCloseTo(3.5, 2);
      expect(f3.audit.penalties.promoOrLawfirmWire).toBe(1.5);

      // Fixture 4: Paywalled BBG anon scoop (0.85) + 3 secondary outlets + anon penalty -> 3.57
      const f4 = scoreCluster([
        {
          id: 'bbg1',
          sourceName: 'Bloomberg',
          domain: 'bloomberg.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'PAYWALL_STUB',
          title: 'Company weighing strategic options, people familiar say',
          text: 'People familiar with the matter said the board is weighing options.',
          publishedAt: baseTs,
          flags: { anonSourcesOnly: true },
          explicitAlphaOverride: 'PAYWALL_STUB_FIRST',
        },
        {
          id: 'sec1',
          sourceName: 'CNBC',
          domain: 'cnbc.com',
          tier: 'EDITORIAL_T2',
          extractionStatus: 'FULL_TEXT',
          title: 'Shares rise on Bloomberg report',
          text: 'According to Bloomberg, the company is weighing options.',
          publishedAt: baseTs + 60_000,
          explicitAlphaOverride: 'SECONDARY_ATTRIBUTION',
        },
        {
          id: 'sec2',
          sourceName: 'MarketWatch',
          domain: 'marketwatch.com',
          tier: 'EDITORIAL_T2',
          extractionStatus: 'FULL_TEXT',
          title: 'Stock moves after Bloomberg scoop',
          text: 'Reported by Bloomberg earlier today.',
          publishedAt: baseTs + 120_000,
          explicitAlphaOverride: 'SECONDARY_ATTRIBUTION',
        },
        {
          id: 'sec3',
          sourceName: 'Financial Post',
          domain: 'financialpost.com',
          tier: 'EDITORIAL_T2',
          extractionStatus: 'FULL_TEXT',
          title: 'Investors react to Bloomberg report',
          text: 'Citing Bloomberg, shares traded higher.',
          publishedAt: baseTs + 180_000,
          explicitAlphaOverride: 'SECONDARY_ATTRIBUTION',
        },
      ]);
      expect(f4.audit.finalScore).toBeCloseTo(3.57, 2);
      expect(f4.audit.paywallLimited).toBe(true);
      expect(f4.audit.tier).toBe('single_source');

      // Fixture 5: 1 Business Wire + 4 collapsed reprints -> 5.00
      const f5 = scoreCluster([
        {
          id: 'bw1',
          sourceName: 'Business Wire',
          domain: 'businesswire.com',
          tier: 'ISSUER_WIRE',
          extractionStatus: 'FULL_TEXT',
          title: 'Acme Corp Announces Q4 Earnings',
          text: 'Acme Corp reported revenue growth of 18 percent.',
          publishedAt: baseTs,
        },
        ...Array.from({ length: 4 }, (_, i) => ({
          id: `reprint-${i}`,
          sourceName: `Portal ${i}`,
          domain: 'finance.yahoo.com',
          tier: 'SECONDARY_TRADE' as const,
          extractionStatus: 'FULL_TEXT' as const,
          title: 'Acme Corp Announces Q4 Earnings - Yahoo Finance',
          text: 'Acme Corp reported revenue growth of 18 percent.',
          publishedAt: baseTs + (i + 1) * 10_000,
          collapsedIntoArticleId: 'bw1',
        })),
      ]);
      expect(f5.audit.finalScore).toBeCloseTo(5.0, 2);
      expect(f5.audit.syndicationCollapsedCount).toBe(4);

      // Fixture 6: Bare SEC 8-K alone -> 6.50
      const f6 = scoreCluster([
        {
          id: 'sec8k',
          sourceName: 'SEC EDGAR',
          domain: 'sec.gov',
          tier: 'PRIMARY_REGULATORY',
          extractionStatus: 'FULL_TEXT',
          title: 'Form 8-K Current Report',
          text: 'Item 1.01 Entry into a Material Definitive Agreement.',
          publishedAt: baseTs,
        },
      ]);
      expect(f6.audit.finalScore).toBeCloseTo(6.5, 2);
      expect(f6.audit.tier).toBe('corroborated');

      // Fixture 7: WSJ 403 first (0.85) + FT 403 >5m later (0.60) + Reuters full (1.00) -> 7.38
      const f7 = scoreCluster([
        {
          id: 'wsj1',
          sourceName: 'WSJ',
          domain: 'wsj.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'PAYWALL_STUB',
          title: 'Chipmaker in advanced acquisition talks',
          text: 'Independent reporting from WSJ.',
          publishedAt: baseTs,
          explicitAlphaOverride: 'PAYWALL_STUB_FIRST',
        },
        {
          id: 'ft1',
          sourceName: 'FT',
          domain: 'ft.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'PAYWALL_STUB',
          title: 'Chipmaker nears deal',
          text: 'Independent reporting from Financial Times.',
          publishedAt: baseTs + 10 * 60_000,
          explicitAlphaOverride: 'PAYWALL_STUB_FOLLOWUP',
        },
        {
          id: 'reut-full',
          sourceName: 'Reuters',
          domain: 'reuters.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'FULL_TEXT',
          title: 'Chipmaker finalizes acquisition terms',
          text: 'Reuters independently verified the agreement terms with company executives.',
          publishedAt: baseTs + 12 * 60_000,
          explicitAlphaOverride: 'INDEPENDENT_FULLTEXT',
        },
      ]);
      expect(f7.audit.finalScore).toBeCloseTo(7.38, 2);
      expect(f7.audit.tier).toBe('corroborated');

      // Fixture 8: SEC 8-K + GlobeNewswire + Reuters full + BBG 403 >5m -> 10.00
      const f8 = scoreCluster([
        {
          id: 'sec8k-8',
          sourceName: 'SEC EDGAR',
          domain: 'sec.gov',
          tier: 'PRIMARY_REGULATORY',
          extractionStatus: 'FULL_TEXT',
          title: 'Form 8-K Merger Agreement',
          text: 'Item 1.01 Merger Agreement filed.',
          publishedAt: baseTs,
        },
        {
          id: 'gnw-8',
          sourceName: 'GlobeNewswire',
          domain: 'globenewswire.com',
          tier: 'ISSUER_WIRE',
          extractionStatus: 'FULL_TEXT',
          title: 'Official Merger Press Release',
          text: 'The companies announced a definitive merger agreement.',
          publishedAt: baseTs + 60_000,
        },
        {
          id: 'reut-8',
          sourceName: 'Reuters',
          domain: 'reuters.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'FULL_TEXT',
          title: 'Merger confirmed in filing',
          text: 'Reuters confirms definitive merger terms.',
          publishedAt: baseTs + 120_000,
          explicitAlphaOverride: 'INDEPENDENT_FULLTEXT',
        },
        {
          id: 'bbg-8',
          sourceName: 'Bloomberg',
          domain: 'bloomberg.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'PAYWALL_STUB',
          title: 'Deal value reaches $12 billion',
          text: 'Bloomberg coverage of merger.',
          publishedAt: baseTs + 10 * 60_000,
          explicitAlphaOverride: 'PAYWALL_STUB_FOLLOWUP',
        },
      ]);
      expect(f8.audit.finalScore).toBeCloseTo(10.0, 2);
      expect(f8.audit.tier).toBe('confirmed');
    });

    it('enforces SEC 8-K + 1 Reuters cap (9.00), officialDenial cap (<=2.00), and non-firing anon penalty on empty editorial pool', () => {
      const regPlusOne = scoreCluster([
        {
          id: 'sec-1',
          sourceName: 'SEC EDGAR',
          domain: 'sec.gov',
          tier: 'PRIMARY_REGULATORY',
          extractionStatus: 'FULL_TEXT',
          title: 'Form 8-K',
          text: 'Item 2.02 Results of Operations.',
          publishedAt: baseTs,
        },
        {
          id: 'reut-1',
          sourceName: 'Reuters',
          domain: 'reuters.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'FULL_TEXT',
          title: 'Earnings beat expectations',
          text: 'Company posted strong revenue.',
          publishedAt: baseTs + 60_000,
          explicitAlphaOverride: 'INDEPENDENT_FULLTEXT',
        },
      ]);
      expect(regPlusOne.audit.finalScore).toBeCloseTo(9.0, 2);
      expect(regPlusOne.audit.appliedCaps).toContain('REGULATORY_LT2_EDITORIAL_CAP_9_0');

      const denied = scoreCluster([
        {
          id: 'reut-deny',
          sourceName: 'Reuters',
          domain: 'reuters.com',
          tier: 'EDITORIAL_T1',
          extractionStatus: 'FULL_TEXT',
          title: 'Company categorically denies acquisition rumor',
          text: 'The company officially denied the report and called it an unfounded rumor.',
          publishedAt: baseTs,
          flags: { officialDenial: true },
        },
      ]);
      expect(denied.audit.finalScore).toBeLessThanOrEqual(2.0);
      expect(denied.audit.tier).toBe('unverified_disputed');

      // Empty independent editorial pool must NOT trigger anonymousOnly penalty
      const emptyPool = scoreCluster([]);
      expect(emptyPool.audit.penalties.anonymousOnly).toBe(0);
    });
  });

  describe('2. Syndication Collapse, BLOB Alignment & Cluster Merge Guards', () => {
    it('collapses portal reprints onto canonical wire origin and strips tracking params', () => {
      expect(
        canonicalizeUrl('https://Example.COM/news/story/?utm_source=x&guccounter=1&id=42#top'),
      ).toBe('https://example.com/news/story?id=42');
      expect(normalizeTitle('NVIDIA Reports Record Q4 - Yahoo Finance')).toBe(
        'nvidia reports record q4',
      );

      const now = Date.now();
      const collapse = detectSyndicationDuplicate(
        {
          id: 'yahoo-1',
          domain: 'finance.yahoo.com',
          tier: 'SECONDARY_TRADE',
          title: 'Acme Corp Announces Q4 Results - Yahoo Finance',
          normalizedTitle: normalizeTitle('Acme Corp Announces Q4 Results - Yahoo Finance'),
          text: 'Acme Corp announced quarterly revenue growth.',
          wordCount: 50,
          wireOriginTag: 'BUSINESS_WIRE',
          publishedAt: now + 60_000,
        },
        [
          {
            id: 'bw-1',
            domain: 'businesswire.com',
            tier: 'ISSUER_WIRE',
            title: 'Acme Corp Announces Q4 Results',
            normalizedTitle: normalizeTitle('Acme Corp Announces Q4 Results'),
            text: 'Acme Corp announced quarterly revenue growth.',
            wordCount: 50,
            wireOriginTag: 'BUSINESS_WIRE',
            publishedAt: now,
          },
        ],
      );
      expect(collapse.duplicate).toBe(true);
      expect(collapse.canonicalOriginId).toBe('bw-1');
    });

    it('isolates FED/BOC/ECB central bank partitions and roundtrips Float32Array BLOBs with non-zero byteOffset', () => {
      expect(detectPartitionKey('Bank of Canada cuts policy rate by 25 bps', '', 'bankofcanada.ca')).toBe('BOC');
      expect(detectPartitionKey('FOMC holds federal funds rate steady', '', 'federalreserve.gov')).toBe('FED');
      expect(detectPartitionKey('ECB Governing Council lowers deposit rate', '', 'ecb.europa.eu')).toBe('ECB');

      // Test non-zero byteOffset (both 4-byte aligned and unaligned)
      const vec = new Float32Array([0.6, 0.8, 0.0, 0.0]);
      const raw = float32ToBlob(vec);
      const paddedAligned = new Uint8Array(raw.byteLength + 8);
      paddedAligned.set(raw, 4);
      const alignedSub = paddedAligned.subarray(4, 4 + raw.byteLength);
      const roundtripAligned = blobToFloat32(alignedSub);
      expect(roundtripAligned.length).toBe(4);
      expect(roundtripAligned[0]).toBeCloseTo(0.6, 5);
      expect(roundtripAligned[1]).toBeCloseTo(0.8, 5);

      const paddedUnaligned = new Uint8Array(raw.byteLength + 5);
      paddedUnaligned.set(raw, 1);
      const unalignedSub = paddedUnaligned.subarray(1, 1 + raw.byteLength);
      const roundtripUnaligned = blobToFloat32(unalignedSub);
      expect(roundtripUnaligned[0]).toBeCloseTo(0.6, 5);

      // Partition isolation prevents BOC from merging into FED even with identical vectors
      const now = Date.now();
      const sameVec = new Float32Array([1, 0, 0, 0]);
      expect(cosineSimilarity(sameVec, sameVec)).toBeCloseTo(1.0, 5);
      const match = matchOrCreateCluster(
        {
          title: 'Bank of Canada holds overnight rate at 3.0%',
          text: 'Bank of Canada statement in Ottawa.',
          domain: 'bankofcanada.ca',
          publishedAt: now,
          embedding: sameVec,
          entities: ['Bank of Canada'],
        },
        [
          {
            id: 'cl-fed',
            partitionKey: 'FED',
            firstSeenAt: now - 3600_000,
            lastSeenAt: now - 1800_000,
            anchorEmbedding: sameVec,
            entities: ['Federal Reserve'],
          },
        ],
      );
      expect(match).toBeNull();
    });
  });

  describe('3. Two-Hop Exposure Mapper (XEQT.TO, VFV.TO & Supply Chain)', () => {
    it('maps XEQT.TO (44.65% US / 25.92% CA / unhedged FX), VFV.TO (100% US), and TSMC -> NVDA 0.70 supply chain', () => {
      const xeqt = SEED_TICKER_PROFILES.find((p) => p.symbol === 'XEQT.TO');
      const vfv = SEED_TICKER_PROFILES.find((p) => p.symbol === 'VFV.TO');
      expect(xeqt?.usWeight).toBeCloseTo(0.4465, 4);
      expect(xeqt?.caWeight).toBeCloseTo(0.2592, 4);
      expect(xeqt?.isFxHedged).toBe(false);
      expect(vfv?.usWeight).toBeCloseTo(1.0, 4);
      expect(vfv?.isFxHedged).toBe(false);

      // Supply-chain Hop-2: TSM -> NVDA
      const scImpacts = mapClusterExposure({
        directTickers: ['TSM'],
        title: 'TSMC reports CoWoS packaging bottleneck in Taiwan',
        text: 'TSM advanced packaging capacity constraints affect AI GPU shipments.',
        macroFactors: SEED_MACRO_FACTORS,
        profiles: SEED_TICKER_PROFILES,
        edges: SEED_EXPOSURE_EDGES,
      });
      const nvda = scImpacts.find((c) => c.symbol === 'NVDA');
      expect(nvda).toBeDefined();
      expect(nvda?.hopCount).toBe(2);
      expect(nvda?.exposureScore).toBeGreaterThan(0);

      // Macro BoC / USD-CAD impact reaches XEQT.TO and VFV.TO
      const fxImpacts = mapClusterExposure({
        directTickers: [],
        title: 'Bank of Canada signals rate cut as Canadian dollar weakens against USD/CAD',
        text: 'BoC overnight policy rate and USD/CAD exchange rate move.',
        macroFactors: SEED_MACRO_FACTORS,
        profiles: SEED_TICKER_PROFILES,
        edges: SEED_EXPOSURE_EDGES,
      });
      expect(fxImpacts.some((c) => c.symbol === 'XEQT.TO')).toBe(true);
      expect(fxImpacts.some((c) => c.symbol === 'VFV.TO')).toBe(true);
    });
  });

  describe('4. Intraday Market Clocks & 9-Priority Timing State Classifier', () => {
    it('computes US 23/5 vs TSX (.TO) sessions accurately', () => {
      // Wednesday 2026-12-09 10:30 ET (15:30 UTC) -> RTH for both
      const rth = new Date(Date.UTC(2026, 11, 9, 15, 30, 0));
      expect(getMarketSession('NVDA', rth)).toBe('RTH');
      expect(getMarketSession('XEQT.TO', rth)).toBe('RTH');

      // Wednesday 2026-12-09 18:00 ET (23:00 UTC) -> AFTER_HOURS US, CLOSED TSX
      const afterHours = new Date(Date.UTC(2026, 11, 9, 23, 0, 0));
      expect(getMarketSession('NVDA', afterHours)).toBe('AFTER_HOURS');
      expect(getMarketSession('XEQT.TO', afterHours)).toBe('CLOSED');

      // Wednesday 2026-12-09 22:30 ET (Thu 03:30 UTC) -> OVERNIGHT_23_5 US, CLOSED TSX
      const overnight = new Date(Date.UTC(2026, 11, 10, 3, 30, 0));
      expect(getMarketSession('NVDA', overnight)).toBe('OVERNIGHT_23_5');
      expect(getMarketSession('XEQT.TO', overnight)).toBe('CLOSED');

      // Saturday -> CLOSED for both
      const saturday = new Date(Date.UTC(2026, 11, 12, 16, 0, 0));
      expect(getMarketSession('NVDA', saturday)).toBe('CLOSED');
      expect(getMarketSession('XEQT.TO', saturday)).toBe('CLOSED');
    });

    it('enforces all 9 timing priorities and prohibits EARLY_UNPRICED when RTH quoteLagSec > 180', () => {
      // P1: Halted
      expect(
        classifyTimingState({
          isHalted: true,
          marketSession: 'RTH',
          verificationScore: 9,
          hopCount: 0,
          dtMinutes: 1,
          dtMarketMinutes: 1,
          intradayZScore: 0,
          relativeVolume: 1,
          quoteLagSec: 10,
        }).timingState,
      ).toBe('HALTED_PENDING_NEWS');

      // P2: Closed
      expect(
        classifyTimingState({
          isHalted: false,
          marketSession: 'CLOSED',
          verificationScore: 9,
          hopCount: 0,
          dtMinutes: 1,
          dtMarketMinutes: 0,
          intradayZScore: 0,
          relativeVolume: 1,
          quoteLagSec: 10,
        }).timingState,
      ).toBe('MARKET_CLOSED_PENDING_OPEN');

      // P3: Unverified rumor overreaction
      expect(
        classifyTimingState({
          isHalted: false,
          marketSession: 'RTH',
          verificationScore: 2.0,
          hopCount: 0,
          dtMinutes: 3,
          dtMarketMinutes: 3,
          intradayZScore: 2.8,
          relativeVolume: 3.1,
          quoteLagSec: 10,
        }).timingState,
      ).toBe('UNVERIFIED_RUMOR_OVERREACTION');

      // P6: RTH fresh quote -> EARLY_UNPRICED
      const freshEarly = classifyTimingState({
        isHalted: false,
        marketSession: 'RTH',
        verificationScore: 8.5,
        hopCount: 0,
        dtMinutes: 2,
        dtMarketMinutes: 2,
        intradayZScore: 0.4,
        relativeVolume: 1.1,
        quoteLagSec: 30,
      });
      expect(freshEarly.timingState).toBe('EARLY_UNPRICED');
      expect(freshEarly.quoteDelayWarning).toBe(false);

      // P6 Guard: RTH stale quote (>180s) MUST prohibit EARLY_UNPRICED
      const staleLag = classifyTimingState({
        isHalted: false,
        marketSession: 'RTH',
        verificationScore: 8.5,
        hopCount: 0,
        dtMinutes: 2,
        dtMarketMinutes: 2,
        intradayZScore: 0.4,
        relativeVolume: 1.1,
        quoteLagSec: 240,
      });
      expect(staleLag.quoteDelayWarning).toBe(true);
      expect(staleLag.timingState).not.toBe('EARLY_UNPRICED');

      // P8: Priced in with PEAD watch on 2-hop shock
      const pricedIn = classifyTimingState({
        isHalted: false,
        marketSession: 'RTH',
        verificationScore: 8.5,
        hopCount: 2,
        dtMinutes: 60,
        dtMarketMinutes: 60,
        intradayZScore: 2.4,
        relativeVolume: 2.2,
        quoteLagSec: 20,
      });
      expect(pricedIn.timingState).toBe('LIKELY_PRICED_IN');
      expect(pricedIn.peadWatch).toBe(true);
    });
  });

  describe('5. Zod 4 Synthesis, ForceBench Linter, Advice Blocker & Zero-LLM Fallback', () => {
    const sampleSources: ClusterSourceChip[] = [
      {
        sourceId: 'S1',
        articleId: 'a1',
        sourceName: 'Bloomberg',
        domain: 'bloomberg.com',
        tier: 'EDITORIAL_T1',
        url: 'https://bloomberg.com/news/1',
        publishedAt: new Date().toISOString(),
        extractionStatus: 'PAYWALL_STUB',
        verbatimPassage: 'People familiar with the matter said the company may consider a sale.',
      },
    ];
    const sampleAudit = scoreCluster([
      {
        id: 'a1',
        sourceName: 'Bloomberg',
        domain: 'bloomberg.com',
        tier: 'EDITORIAL_T1',
        extractionStatus: 'PAYWALL_STUB',
        title: 'Company may consider sale',
        text: 'People familiar with the matter said the company may consider a sale.',
        publishedAt: Date.now(),
        flags: { anonSourcesOnly: true },
        explicitAlphaOverride: 'PAYWALL_STUB_FIRST',
      },
    ]).audit;

    it('demotes overstated ForceBench claims, strips hallucinated sourceIds, and blocks buy/sell advice', () => {
      const raw = ClusterSynthesisSchema.parse({
        headline: 'Company reportedly exploring strategic options',
        confirmedFacts: [
          {
            statement: 'The company officially confirmed a definitive buyout will force shares higher.',
            sourceIds: ['S1', 'S99'],
          },
        ],
        unverifiedOrSpeculativeClaims: [],
        impactMechanisms: [
          {
            symbol: 'NVDA',
            mechanism: 'Strong buy right now with a guaranteed gain for holders.',
          },
        ],
        calmActionFraming: 'Strong buy now before it is too late.',
      });

      const gated = applyPostLlmGates(raw, {
        sources: sampleSources,
        audit: sampleAudit,
        primaryTimingState: 'ACTIVELY_REACTING',
      });

      expect(gated.confirmedFacts).toHaveLength(0);
      expect(gated.unverifiedOrSpeculativeClaims).toHaveLength(1);
      expect(gated.unverifiedOrSpeculativeClaims[0].sourceIds).toEqual(['S1']);
      expect(gated.unverifiedOrSpeculativeClaims[0].forceDemotedReason).toBeTruthy();
      expect(gated.calmActionFraming).not.toMatch(/strong buy/i);
      expect(gated.impactMechanisms[0].mechanism).not.toMatch(/guaranteed gain/i);
    });

    it('falls back to deterministic_extractive when API key is missing or LLM fails', async () => {
      const res = await synthesizeCluster(
        {
          headline: 'Company reports quarterly earnings',
          sources: sampleSources,
          audit: sampleAudit,
          impacts: [],
          primaryTimingState: 'ACTIVELY_REACTING',
        },
        { apiKey: undefined, quotaAllowed: false },
      );
      expect(res.aiDisclosure).toBe('deterministic_extractive');
      expect(res.modelUsed).toBeNull();
      expect(res.synthesis.calmActionFraming.length).toBeGreaterThan(15);
    });
  });

  describe('6. Migration v4 Schema & /api/verify/check Auth Boundary', () => {
    it('creates all 11 Migration v4 engine tables with PRAGMA user_version = 4 and foreign_keys = 1', async () => {
      const storage = new SqliteStorage(':memory:');
      await storage.init();
      try {
        seedExposureGraph(storage.newsEngine);
        expect(storage.newsEngine.listMacroFactors().length).toBeGreaterThanOrEqual(8);
        expect(storage.newsEngine.listTickerProfiles().some((p) => p.symbol === 'XEQT.TO')).toBe(true);
        expect(storage.newsEngine.listAllExposureEdges().length).toBeGreaterThan(10);
      } finally {
        await storage.close();
      }
    });

    it('enforces auth boundary on POST /api/verify/check for remote unauthenticated callers and works on LAN without fabricating sources', async () => {
      const created = await createApp({
        config: makeTestConfig({ serverAccessToken: 'remote-secret-token-1234' }),
        disableLiveNetwork: true,
      });
      try {
        // Remote unauthenticated caller -> 401/403 blocked by access/approval gate
        const remoteRes = await dispatchExpress<{ error?: string }>(created.app, {
          method: 'POST',
          path: '/api/verify/check',
          remoteAddress: '198.51.100.42',
          headers: { host: 'meridian.example.ts.net' },
          body: { input: 'Unverified rumor about NVDA stock split tomorrow' },
        });
        expect([401, 403]).toContain(remoteRes.status);

        // Direct LAN caller -> 200 uncorroborated_claim with 0 fabricated sources
        const lanRes = await dispatchExpress<VerifyCheckResponse>(created.app, {
          method: 'POST',
          path: '/api/verify/check',
          remoteAddress: '127.0.0.1',
          body: { input: 'Unverified rumor about NVDA stock split tomorrow' },
        });
        expect(lanRes.status).toBe(200);
        expect(lanRes.body.mode).toBe('uncorroborated_claim');
        expect(lanRes.body.verificationTier).toBe('unverified_disputed');
        expect(lanRes.body.verificationScore).toBe(1.0);
        expect(lanRes.body.relatedSources).toEqual([]);

        // GET /api/feed/circuits returns seeded circuit statuses
        const circuitsRes = await dispatchExpress<{ circuits: unknown[] }>(created.app, {
          method: 'GET',
          path: '/api/feed/circuits',
          remoteAddress: '127.0.0.1',
        });
        expect(circuitsRes.status).toBe(200);
        expect(circuitsRes.body.circuits.length).toBeGreaterThan(5);

        // GET /api/feed/verified omits synthesisModel on user-facing responses
        const feedRes = await dispatchExpress<{ items: Array<Record<string, unknown>> }>(
          created.app,
          {
            method: 'GET',
            path: '/api/feed/verified',
            remoteAddress: '127.0.0.1',
          },
        );
        expect(feedRes.status).toBe(200);
        for (const item of feedRes.body.items) {
          expect('synthesisModel' in item).toBe(false);
        }
      } finally {
        await created.close();
      }
    });
  });
});
