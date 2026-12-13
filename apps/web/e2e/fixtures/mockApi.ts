import type { Page } from '@playwright/test';

export type MockApiTarget = Pick<Page, 'route' | 'unroute' | 'addInitScript'>;

export interface MockApiOptions {
  chaos?: boolean;
  locked?: boolean;
  unauthenticated?: boolean;
  pendingApproval?: boolean;
  adminUser?: boolean;
  theme?: string;
  emptyPortfolio?: boolean;
  username?: string;
}

const NOW_ISO = '2026-12-12T15:30:00.000Z';

function buildHistoryBars(chaos: boolean) {
  const base = chaos ? 999_999_900 : 120;
  return [
    {
      date: '2026-01-02',
      timestamp: 1767312000000,
      open: base * 0.85,
      high: base * 0.9,
      low: base * 0.82,
      close: base * 0.88,
      volume: 42_000_000,
      sma50: base * 0.86,
      sma200: base * 0.8,
    },
    {
      date: '2026-04-15',
      timestamp: 1776211200000,
      open: base * 0.95,
      high: base * 1.02,
      low: base * 0.91,
      close: base * 0.99,
      volume: 55_000_000,
      sma50: base * 0.92,
      sma200: base * 0.84,
    },
    {
      date: '2026-07-15',
      timestamp: 1784073600000,
      open: base * 0.82,
      high: base * 0.86,
      low: base * 0.75,
      close: base * 0.78,
      volume: 64_000_000,
      sma50: base * 0.88,
      sma200: base * 0.85,
    },
    {
      date: '2026-12-01',
      timestamp: 1796083200000,
      open: base * 0.98,
      high: base * 1.05,
      low: base * 0.96,
      close: base,
      volume: 49_500_000,
      sma50: base * 0.94,
      sma200: base * 0.88,
    },
  ];
}

export function buildVerifiedStories(chaos: boolean) {
  const longHeadline = chaos
    ? 'EXTRAORDINARILY LONG STRESS TEST HEADLINE FOR OVERFLOW VERIFICATION ACROSS MOBILE VIEWPORTS AND 200 PERCENT ZOOM WITHOUT TRUNCATION BREAKAGE IN CARDS'
    : 'NVIDIA Files SEC 8-K Detailing Next-Generation Datacenter Supply Expansion';

  const nvdaCluster = {
    clusterId: 'clu_nvda_8k_01',
    headline: longHeadline,
    firstSeenAt: '2026-12-12T14:02:00.000Z',
    lastSeenAt: '2026-12-12T14:18:00.000Z',
    wireAnchorAt: '2026-12-12T14:02:00.000Z',
    verificationScore: 9.2,
    roundedScore: 9,
    verificationTier: 'confirmed' as const,
    paywallLimited: false,
    audit: {
      rawScore: 9.2,
      finalScore: 9.2,
      roundedScore: 9,
      tier: 'confirmed' as const,
      basePoints: 1.0 as const,
      regulatoryPoints: 5.5,
      wirePoints: 0.5,
      independentEditorialPoints: 2.2,
      secondaryPoints: 0.0,
      penalties: {
        circularLoop: 0,
        anonymousOnly: 0,
        promoOrLawfirmWire: 0,
      },
      appliedCaps: [] as string[],
      paywallLimited: false,
      independentCount: 3,
      syndicationCollapsedCount: 2,
      contributions: [
        {
          articleId: 'art_sec_1',
          sourceName: 'SEC EDGAR 8-K',
          domain: 'sec.gov',
          tier: 'PRIMARY_REGULATORY' as const,
          alpha: 1.0,
          baseWeight: 5.5,
          rankDecay: 1.0,
          pointsAdded: 5.5,
          independenceNote: 'INDEPENDENT_FULLTEXT' as const,
        },
        {
          articleId: 'art_wire_1',
          sourceName: 'GlobeNewswire',
          domain: 'globenewswire.com',
          tier: 'ISSUER_WIRE' as const,
          alpha: 1.0,
          baseWeight: 0.5,
          rankDecay: 1.0,
          pointsAdded: 0.5,
          independenceNote: 'INDEPENDENT_FULLTEXT' as const,
        },
        {
          articleId: 'art_reuters_1',
          sourceName: 'Reuters',
          domain: 'reuters.com',
          tier: 'EDITORIAL_T1' as const,
          alpha: 1.0,
          baseWeight: 3.2,
          rankDecay: 0.6875,
          pointsAdded: 2.2,
          independenceNote: 'INDEPENDENT_FULLTEXT' as const,
        },
      ],
    },
    sources: [
      {
        sourceId: 'S1',
        articleId: 'art_sec_1',
        sourceName: 'SEC 8-K',
        domain: 'sec.gov',
        url: 'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000101',
        tier: 'PRIMARY_REGULATORY' as const,
        extractionStatus: 'FULL_TEXT' as const,
        publishedAt: '2026-12-12T14:02:00.000Z',
        verbatimPassage:
          'Item 8.01 Other Events: NVIDIA Corporation entered into expanded multi-year advanced packaging supply commitments for fiscal 2027.',
      },
      {
        sourceId: 'S2',
        articleId: 'art_reuters_1',
        sourceName: 'Reuters',
        domain: 'reuters.com',
        url: 'https://www.reuters.com/technology/nvidia-packaging-capacity-2026-12-12/',
        tier: 'EDITORIAL_T1' as const,
        extractionStatus: 'FULL_TEXT' as const,
        publishedAt: '2026-12-12T14:08:00.000Z',
        verbatimPassage:
          'Independent supply-chain checks confirm packaging throughput increases beginning in the second quarter.',
      },
    ],
    confirmedFacts: [
      {
        statement:
          'NVIDIA filed Form 8-K confirming multi-year advanced packaging supply commitments for fiscal 2027.',
        sourceIds: ['S1'],
      },
      {
        statement:
          'Reuters independently corroborated packaging throughput expansion starting next quarter.',
        sourceIds: ['S2'],
      },
    ],
    unverifiedOrSpeculativeClaims: [
      {
        statement:
          'Unconfirmed social posts estimate an additional 40% margin lift from the new packaging tier.',
        sourceIds: ['S2'],
        forceDemotedReason: 'Overstated certainty relative to source evidence',
      },
    ],
    calmActionFraming:
      'Markets are actively digesting the filing during regular trading hours; review position sizing against your long-term plan rather than reacting to intraday volatility.',
    impacts: [
      {
        symbol: 'NVDA',
        hopCount: 0 as const,
        exposureScore: 0.92,
        pathLabels: ['Direct Filing'],
        mechanismSummary:
          'Direct issuer filing regarding datacenter supply commitments.',
        marketSession: 'RTH' as const,
        timingState: 'ACTIVELY_REACTING' as const,
        priceNative: chaos ? 999_999_999.99 : 142.5,
        priceCurrency: 'USD' as const,
        priceCad: (chaos ? 999_999_999.99 : 142.5) * 1.3842,
        deltaSinceWirePct: chaos ? -99.99 : 2.34,
        intradayZScore: 2.1,
        relativeVolume: 1.8,
        quoteLagSec: 12,
        quoteDelayWarning: false,
        peadWatch: false,
      },
      {
        symbol: 'XEQT.TO',
        hopCount: 2 as const,
        exposureScore: 0.44,
        pathLabels: ['US Tech', 'XTOT 31.3%'],
        mechanismSummary:
          '44.65% unhedged US equity look-through exposure (XTOT/ITOT).',
        marketSession: 'RTH' as const,
        timingState: 'LIKELY_PRICED_IN' as const,
        priceNative: 34.33,
        priceCurrency: 'CAD' as const,
        priceCad: 34.33,
        deltaSinceWirePct: 0.42,
        intradayZScore: 0.6,
        relativeVolume: 1.1,
        quoteLagSec: 15,
        quoteDelayWarning: false,
        peadWatch: false,
      },
    ],
    aiDisclosure: 'ai_synthesized' as const,
  };

  const bocCluster = {
    clusterId: 'clu_boc_rate_02',
    headline:
      'Bank of Canada Holds Policy Rate Steady Amid Moderating Core Inflation',
    firstSeenAt: '2026-12-12T13:00:00.000Z',
    lastSeenAt: '2026-12-12T13:20:00.000Z',
    wireAnchorAt: '2026-12-12T13:00:00.000Z',
    verificationScore: 7.4,
    roundedScore: 7,
    verificationTier: 'corroborated' as const,
    paywallLimited: true,
    audit: {
      rawScore: 7.4,
      finalScore: 7.4,
      roundedScore: 7,
      tier: 'corroborated' as const,
      basePoints: 1.0 as const,
      regulatoryPoints: 0,
      wirePoints: 4.0,
      independentEditorialPoints: 2.4,
      secondaryPoints: 0,
      penalties: {
        circularLoop: 0,
        anonymousOnly: 0,
        promoOrLawfirmWire: 0,
      },
      appliedCaps: ['no_regulatory_cap_8_5'],
      paywallLimited: true,
      independentCount: 2,
      syndicationCollapsedCount: 0,
      contributions: [
        {
          articleId: 'art_boc_1',
          sourceName: 'Bank of Canada',
          domain: 'bankofcanada.ca',
          tier: 'ISSUER_WIRE' as const,
          alpha: 1.0,
          baseWeight: 4.0,
          rankDecay: 1.0,
          pointsAdded: 4.0,
          independenceNote: 'INDEPENDENT_FULLTEXT' as const,
        },
        {
          articleId: 'art_globe_1',
          sourceName: 'Financial Post',
          domain: 'financialpost.com',
          tier: 'EDITORIAL_T2' as const,
          alpha: 0.85,
          baseWeight: 1.8,
          rankDecay: 1.0,
          pointsAdded: 2.4,
          independenceNote: 'PAYWALL_STUB_FIRST' as const,
        },
      ],
    },
    sources: [
      {
        sourceId: 'S1',
        articleId: 'art_boc_1',
        sourceName: 'Bank of Canada',
        domain: 'bankofcanada.ca',
        url: 'https://www.bankofcanada.ca/2026/12/fad-press-release/',
        tier: 'ISSUER_WIRE' as const,
        extractionStatus: 'FULL_TEXT' as const,
        publishedAt: '2026-12-12T13:00:00.000Z',
        verbatimPassage:
          'The Bank of Canada today held its target for the overnight rate steady while monitoring core inflation trends.',
      },
      {
        sourceId: 'S2',
        articleId: 'art_globe_1',
        sourceName: 'Financial Post',
        domain: 'financialpost.com',
        url: 'https://financialpost.com/news/economy/boc-rate-hold',
        tier: 'EDITORIAL_T2' as const,
        extractionStatus: 'PAYWALL_STUB' as const,
        publishedAt: '2026-12-12T13:12:00.000Z',
        verbatimPassage: null,
      },
    ],
    confirmedFacts: [
      {
        statement:
          'The Bank of Canada kept its overnight policy rate unchanged in its scheduled announcement.',
        sourceIds: ['S1'],
      },
    ],
    unverifiedOrSpeculativeClaims: [],
    calmActionFraming:
      'Rate decision aligns closely with market consensus; Canadian bond and USD/CAD moves remain orderly.',
    impacts: [
      {
        symbol: 'VFV.TO',
        hopCount: 1 as const,
        exposureScore: 0.55,
        pathLabels: ['USD/CAD FX'],
        mechanismSummary:
          '100% USD-unhedged S&P 500 exposure sensitive to USD/CAD shifts.',
        marketSession: 'RTH' as const,
        timingState: 'LIKELY_PRICED_IN' as const,
        priceNative: 148.2,
        priceCurrency: 'CAD' as const,
        priceCad: 148.2,
        deltaSinceWirePct: 0.18,
        intradayZScore: 0.4,
        relativeVolume: 1.0,
        quoteLagSec: 20,
        quoteDelayWarning: false,
        peadWatch: false,
      },
    ],
    aiDisclosure: 'deterministic_extractive' as const,
  };

  return [nvdaCluster, bocCluster];
}

export async function installMockApi(page: MockApiTarget, opts: MockApiOptions = {}) {
  const chaos = Boolean(opts.chaos);

  // Stub WebSocket and expose a test hook for pushing live WS messages deterministically
  await page.addInitScript(() => {
    const instances: MockWebSocket[] = [];
    class MockWebSocket {
      readyState = 1;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      constructor() {
        instances.push(this);
        setTimeout(() => {
          this.onopen?.(new Event('open'));
        }, 10);
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    const w = window as unknown as {
      WebSocket: typeof MockWebSocket;
      __meridianTestPushWsMessage?: (payload: unknown) => void;
    };
    w.WebSocket = MockWebSocket;
    w.__meridianTestPushWsMessage = (payload: unknown) => {
      const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
      for (const ws of instances) {
        if (ws.readyState === 1) {
          ws.onmessage?.(new MessageEvent('message', { data }));
        }
      }
    };
  });

  const fx = {
    pair: 'USD/CAD',
    base: 'USD',
    quote: 'CAD',
    rate: 1.3842,
    updatedAt: NOW_ISO,
    asOf: NOW_ISO,
    provenance: chaos ? 'cached' : 'live',
    source: 'Yahoo FX',
    isStale: chaos,
  };

  const nvdaPrice = chaos ? 999_999_999.99 : 142.5;
  const nvdaDelta = chaos ? -99.99 : 2.34;
  const verifiedStories = buildVerifiedStories(chaos);

  const quotes = [
    {
      symbol: 'NVDA',
      name: 'NVIDIA Corporation',
      priceUsd: nvdaPrice,
      priceCad: nvdaPrice * fx.rate,
      changeUsd: chaos ? -450_000.12 : 3.25,
      changeCad: (chaos ? -450_000.12 : 3.25) * fx.rate,
      changePct: nvdaDelta,
      previousCloseUsd: nvdaPrice - 3.25,
      openUsd: nvdaPrice - 2,
      highUsd: nvdaPrice + 1.5,
      lowUsd: nvdaPrice - 4,
      volume: 54_200_000,
      fxRate: fx.rate,
      updatedAt: NOW_ISO,
      asOf: NOW_ISO,
      provenance: chaos ? 'cached' : 'live',
      isStale: chaos,
      source: 'test',
      sparkline: [135, 138, 137, 140, 142.5],
    },
    {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      priceUsd: chaos ? 0 : 228.4,
      priceCad: chaos ? 0 : 228.4 * fx.rate,
      changeUsd: chaos ? 0 : 1.1,
      changeCad: chaos ? 0 : 1.1 * fx.rate,
      changePct: chaos ? 0 : 0.48,
      previousCloseUsd: 227.3,
      openUsd: 227.5,
      highUsd: 229.1,
      lowUsd: 226.8,
      volume: 38_100_000,
      fxRate: fx.rate,
      updatedAt: NOW_ISO,
      asOf: NOW_ISO,
      provenance: chaos ? 'unavailable' : 'live',
      isStale: false,
      source: 'test',
      sparkline: [224, 226, 225, 227, 228.4],
    },
    {
      symbol: 'XEQT.TO',
      name: 'iShares Core Equity ETF Portfolio',
      priceUsd: 24.8,
      priceCad: 34.33,
      changeUsd: 0.1,
      changeCad: 0.14,
      changePct: 0.41,
      previousCloseUsd: 24.7,
      openUsd: 24.72,
      highUsd: 24.9,
      lowUsd: 24.65,
      volume: 1_450_000,
      fxRate: fx.rate,
      updatedAt: NOW_ISO,
      asOf: NOW_ISO,
      provenance: 'live',
      isStale: false,
      source: 'test',
      sparkline: [24.2, 24.4, 24.5, 24.7, 24.8],
    },
  ];

  // Stateful per-page mock state
  let isAuthenticated = !opts.unauthenticated;
  let currentUsername = opts.username ?? (opts.adminUser ? 'owner_admin' : 'trader_e2e');
  let renameCount = 0;
  let hasRecentReauth = false;

  let sessions = [
    {
      publicId: 'sess_current_01',
      isCurrent: true,
      deviceLabel: 'Windows Desktop',
      browserLabel: 'Chromium 132',
      ipPrefix: '192.168.1.0/24',
      createdAt: '2026-12-10T09:00:00.000Z',
      lastActiveAt: NOW_ISO,
      expiresAt: '2027-01-10T09:00:00.000Z',
    },
    {
      publicId: 'sess_phone_02',
      isCurrent: false,
      deviceLabel: 'Pixel 7 (Android)',
      browserLabel: 'Firefox Mobile',
      ipPrefix: '192.168.1.0/24',
      createdAt: '2026-12-11T12:15:00.000Z',
      lastActiveAt: '2026-12-12T10:00:00.000Z',
      expiresAt: '2027-01-11T12:15:00.000Z',
    },
    {
      publicId: 'sess_tablet_03',
      isCurrent: false,
      deviceLabel: 'iPad Safari',
      browserLabel: 'Safari 18',
      ipPrefix: '100.64.0.0/16',
      createdAt: '2026-12-11T18:30:00.000Z',
      lastActiveAt: '2026-12-12T08:45:00.000Z',
      expiresAt: '2027-01-11T18:30:00.000Z',
    },
  ];

  let watchlistItems = opts.emptyPortfolio
    ? []
    : [
        { symbol: 'NVDA', sortOrder: 0, isCustom: false, alertSensitivity: 'siren', addedAt: NOW_ISO },
        { symbol: 'AAPL', sortOrder: 1, isCustom: false, alertSensitivity: 'normal', addedAt: NOW_ISO },
      ];

  let portfolioPositions = opts.emptyPortfolio
    ? []
    : [
        {
          id: 'pos-NVDA',
          symbol: 'NVDA',
          shares: 100,
          avgCost: 120,
          costCurrency: 'USD' as const,
          updatedAt: NOW_ISO,
        },
      ];

  let currentSettings: Record<string, unknown> = {
    theme: opts.theme ?? 'daylight',
    customTheme: null,
    contrastLevel: 'standard',
    colorblindPalette: 'default',
    density: 'comfortable',
    reducedMotionOverride: false,
    primaryCurrency: 'USD',
    defaultChartRange: '1Y',
    showMovingAverages: true,
    showDrawdowns: true,
    showCatalystMarkers: true,
    alertMinTier: 'corroborated',
    quietHoursEnabled: false,
    quietHoursStartEt: '23:00',
    quietHoursEndEt: '07:00',
    quietHoursAllowCritical: true,
    anomalyPctThreshold: 2.5,
    anomalyRelVolThreshold: 3.0,
    updatedAt: NOW_ISO,
  };

  function buildPortfolioSummary() {
    const priced = portfolioPositions.map((pos) => {
      const q = quotes.find((item) => item.symbol === pos.symbol) ?? quotes[0];
      const mkt = chaos ? 999_999_999.99 : pos.shares * q.priceUsd;
      const costUsd =
        pos.costCurrency === 'CAD'
          ? (pos.shares * pos.avgCost) / fx.rate
          : pos.shares * pos.avgCost;
      const gain = chaos ? -12_500_000.5 : mkt - costUsd;
      return {
        position: pos,
        currentPriceUsd: q.priceUsd,
        currentPriceCad: q.priceCad,
        costBasisUsd: costUsd,
        costBasisCad: costUsd * fx.rate,
        marketValueUsd: mkt,
        marketValueCad: mkt * fx.rate,
        unrealizedGainUsd: gain,
        unrealizedGainCad: gain * fx.rate,
        unrealizedGainPct: costUsd > 0 ? (gain / costUsd) * 100 : 0,
        dayChangeUsd: chaos ? -100_000 : pos.shares * q.changeUsd,
        dayChangeCad: (chaos ? -100_000 : pos.shares * q.changeUsd) * fx.rate,
        dayChangePct: q.changePct,
        weightPct: 100 / Math.max(1, portfolioPositions.length),
        provenance: chaos ? 'cached' : 'live',
      };
    });

    const totalCostBasisUsd = priced.reduce((sum, p) => sum + p.costBasisUsd, 0);
    const totalMarketValueUsd = priced.reduce((sum, p) => sum + p.marketValueUsd, 0);
    const totalUnrealizedGainUsd = priced.reduce((sum, p) => sum + p.unrealizedGainUsd, 0);
    const totalDayChangeUsd = priced.reduce((sum, p) => sum + p.dayChangeUsd, 0);

    return {
      positions: priced,
      totalCostBasisUsd,
      totalCostBasisCad: totalCostBasisUsd * fx.rate,
      totalMarketValueUsd,
      totalMarketValueCad: totalMarketValueUsd * fx.rate,
      totalUnrealizedGainUsd,
      totalUnrealizedGainCad: totalUnrealizedGainUsd * fx.rate,
      totalUnrealizedGainPct:
        totalCostBasisUsd > 0 ? (totalUnrealizedGainUsd / totalCostBasisUsd) * 100 : 0,
      totalDayChangeUsd,
      totalDayChangeCad: totalDayChangeUsd * fx.rate,
      totalDayChangePct: priced.length > 0 ? nvdaDelta : 0,
      fxRate: fx.rate,
      pricedPositionsCount: priced.length,
      totalPositionsCount: priced.length,
      provenance: chaos ? 'cached' : 'live',
      asOf: NOW_ISO,
      updatedAt: NOW_ISO,
    };
  }

  await page.unroute('**/api/**');
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();

    const json = (
      body: unknown,
      status = 200,
      headers: Record<string, string> = {},
    ) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers,
        body: JSON.stringify(body),
      });

    if (p === '/api/health') {
      if (method === 'HEAD') {
        return route.fulfill({ status: 200, body: '' });
      }
      return json({
        ok: true,
        dbOk: true,
        version: '5.1.0',
        minSupportedVersion: '5.0.0',
        releaseType: 'minor',
        asOf: NOW_ISO,
      });
    }

    if (p === '/api/release') {
      return json({
        currentVersion: '5.1.0',
        latestVersion: '5.1.0',
        minSupportedVersion: '5.0.0',
        releaseType: 'minor',
        mandatory: false,
        releases: [],
      });
    }

    if (p === '/api/unlock/status') {
      return json({
        gateEnabled: Boolean(opts.locked),
        unlocked: !opts.locked,
        bypassedOnLan: !opts.locked,
        accessContext: opts.locked ? 'remote' : 'lan',
      });
    }

    if (p === '/api/auth/me') {
      if (!isAuthenticated) {
        return json({ authenticated: false, user: null });
      }
      return json({
        authenticated: true,
        user: {
          id: 'usr_e2e_1',
          username: currentUsername,
          role: opts.adminUser ? 'admin' : 'user',
          status: opts.pendingApproval ? 'pending' : 'approved',
          createdAt: NOW_ISO,
          lastLoginAt: NOW_ISO,
        },
      });
    }

    if (p === '/api/auth/logout' && method === 'POST') {
      isAuthenticated = false;
      return route.fulfill({
        status: 204,
        headers: {
          'Clear-Site-Data': '"cache", "cookies"',
          'Cache-Control': 'no-store',
        },
        body: '',
      });
    }

    if (p === '/api/auth/reauth' && method === 'POST') {
      hasRecentReauth = true;
      return json({ ok: true, reauthenticatedAt: NOW_ISO });
    }

    if (p === '/api/auth/me' && method === 'DELETE') {
      return json(
        {
          error: 'endpoint_retired',
          message: 'Use DELETE /api/account instead.',
        },
        410,
        { 'Cache-Control': 'no-store' },
      );
    }

    // Account & Sessions (AC-03, AC-05, AC-08, AC-09)
    if (p === '/api/account/username' && method === 'PATCH') {
      const body = JSON.parse(route.request().postData() || '{}') as {
        username?: string;
      };
      if (renameCount >= 1) {
        return json(
          {
            error: 'Usernames can be changed once every 30 days.',
            code: 'RENAME_COOLDOWN',
            nextAllowedAt: '2027-01-11T15:30:00.000Z',
          },
          429,
        );
      }
      renameCount += 1;
      currentUsername = String(body.username ?? currentUsername).trim();
      return json({
        user: {
          id: 'usr_e2e_1',
          username: currentUsername,
          role: opts.adminUser ? 'admin' : 'user',
          status: 'approved',
          createdAt: NOW_ISO,
          lastLoginAt: NOW_ISO,
        },
      });
    }

    if (p === '/api/sessions' && method === 'GET') {
      return json({ sessions });
    }

    if (p === '/api/sessions/revoke-others' && method === 'POST') {
      if (!hasRecentReauth) {
        return json(
          {
            error: 'STEP_UP_REQUIRED',
            code: 'STEP_UP_REQUIRED',
            message: 'Recent re-authentication required.',
          },
          403,
        );
      }
      const before = sessions.length;
      sessions = sessions.filter((s) => s.isCurrent);
      return json({ ok: true, revokedCount: before - sessions.length });
    }

    if (p.startsWith('/api/sessions/') && method === 'DELETE') {
      if (!hasRecentReauth) {
        return json(
          {
            error: 'STEP_UP_REQUIRED',
            code: 'STEP_UP_REQUIRED',
            message: 'Recent re-authentication required.',
          },
          403,
        );
      }
      const publicId = decodeURIComponent(p.slice('/api/sessions/'.length));
      sessions = sessions.filter((s) => s.publicId !== publicId);
      return json({ ok: true, revokedPublicId: publicId });
    }

    if (p === '/api/account/export.json' && method === 'GET') {
      return json({
        schemaVersion: 1,
        exportedAt: NOW_ISO,
        username: currentUsername,
        settings: {
          theme: currentSettings.theme,
          contrastLevel: currentSettings.contrastLevel,
          colorblindPalette: currentSettings.colorblindPalette,
          density: currentSettings.density,
          reducedMotionOverride: currentSettings.reducedMotionOverride,
          primaryCurrency: currentSettings.primaryCurrency,
          defaultChartRange: currentSettings.defaultChartRange,
          alertMinTier: currentSettings.alertMinTier,
          quietHoursEnabled: currentSettings.quietHoursEnabled,
          quietHoursStartEt: currentSettings.quietHoursStartEt,
          quietHoursEndEt: currentSettings.quietHoursEndEt,
          quietHoursAllowCritical: currentSettings.quietHoursAllowCritical,
        },
        watchlist: watchlistItems,
        portfolio: portfolioPositions,
        watchTopics: [],
        alertRules: [],
      });
    }

    if (p === '/api/account/export.csv' && method === 'GET') {
      const csv = [
        'type,symbol,shares,avg_cost,currency,notes',
        'position,NVDA,100,120,USD,"\'=SUM(A1:A2)"',
      ].join('\r\n');
      return route.fulfill({
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        headers: {
          'Content-Disposition': 'attachment; filename="meridian-export.csv"',
          'Cache-Control': 'no-store',
        },
        body: csv,
      });
    }

    if (p === '/api/account/import' && method === 'POST') {
      const body = JSON.parse(route.request().postData() || '{}') as {
        dryRun?: boolean;
        payload?: {
          watchlist?: typeof watchlistItems;
          portfolio?: typeof portfolioPositions;
        };
      };
      const incomingWatchlist = body.payload?.watchlist ?? [];
      const incomingPortfolio = body.payload?.portfolio ?? [];
      const existingSyms = new Set(watchlistItems.map((w) => w.symbol));
      const addedWatchlist = incomingWatchlist.filter(
        (w) => !existingSyms.has(w.symbol),
      ).length;
      const updatedWatchlist = incomingWatchlist.length - addedWatchlist;

      const existingPosSyms = new Set(portfolioPositions.map((pos) => pos.symbol));
      const addedPositions = incomingPortfolio.filter(
        (pos) => !existingPosSyms.has(pos.symbol),
      ).length;
      const updatedPositions = incomingPortfolio.length - addedPositions;

      if (!body.dryRun) {
        for (const item of incomingWatchlist) {
          if (!existingSyms.has(item.symbol)) {
            watchlistItems = [...watchlistItems, item];
            existingSyms.add(item.symbol);
          }
        }
        for (const pos of incomingPortfolio) {
          if (!existingPosSyms.has(pos.symbol)) {
            portfolioPositions = [...portfolioPositions, pos];
            existingPosSyms.add(pos.symbol);
          }
        }
      }

      return json({
        summary: {
          dryRun: Boolean(body.dryRun),
          addedWatchlist,
          updatedWatchlist,
          addedPositions,
          updatedPositions,
          addedTopics: 0,
          addedAlertRules: 0,
          settingsUpdated: true,
        },
      });
    }

    if (p === '/api/account' && method === 'DELETE') {
      const body = JSON.parse(route.request().postData() || '{}') as {
        confirmUsername?: string;
      };
      if (!hasRecentReauth) {
        return json(
          { error: 'STEP_UP_REQUIRED', code: 'STEP_UP_REQUIRED', message: 'Re-auth required.' },
          403,
        );
      }
      if (body.confirmUsername?.trim().toLowerCase() !== currentUsername.toLowerCase()) {
        return json(
          { error: 'CONFIRM_MISMATCH', code: 'CONFIRM_MISMATCH', message: 'Username confirmation mismatch.' },
          400,
        );
      }
      isAuthenticated = false;
      return json({ ok: true, deletedUserId: 'usr_e2e_1' });
    }

    // Verified Feed & Verification Check
    if (p === '/api/feed/verified') {
      const tier = url.searchParams.get('tier');
      const symbol = url.searchParams.get('symbol')?.toUpperCase();
      let items = verifiedStories;
      if (tier && tier !== 'all') {
        items = items.filter((s) => s.verificationTier === tier);
      }
      if (symbol) {
        items = items.filter((s) =>
          s.impacts.some((imp) => imp.symbol.toUpperCase() === symbol),
        );
      }
      return json({
        items,
        total: items.length,
        circuits: [
          {
            sourceId: 'sec-edgar',
            name: 'SEC EDGAR',
            tier: 'PRIMARY_REGULATORY',
            state: 'CLOSED',
            consecutiveFailures: 0,
            lastSuccessAt: NOW_ISO,
          },
        ],
        asOf: NOW_ISO,
      });
    }

    if (p.startsWith('/api/feed/verified/')) {
      const clusterId = decodeURIComponent(p.slice('/api/feed/verified/'.length));
      const found = verifiedStories.find((s) => s.clusterId === clusterId);
      if (!found) {
        return json({ error: 'Cluster not found' }, 404);
      }
      return json({ cluster: found });
    }

    if (p === '/api/verify/check' && method === 'POST') {
      const body = JSON.parse(route.request().postData() || '{}') as {
        input?: string;
        title?: string;
      };
      const rawInput = (body.input ?? '').trim();
      const lower = rawInput.toLowerCase();
      const matched = verifiedStories[0];

      if (lower.startsWith('http://') || lower.startsWith('https://')) {
        return json({
          mode: 'url_inspected',
          matchedCluster: matched,
          inspectedUrl: {
            canonicalUrl: rawInput,
            domain: new URL(rawInput).hostname,
            sourceTier: 'EDITORIAL_T1',
            extractionStatus: 'FULL_TEXT',
            title: body.title || matched.headline,
            excerpt: matched.sources[1].verbatimPassage,
            robotsAllowed: true,
            ssrfBlockedReason: null,
          },
          verificationTier: matched.verificationTier,
          verificationScore: matched.verificationScore,
          roundedScore: matched.roundedScore,
          audit: matched.audit,
          relatedSources: matched.sources,
          impacts: matched.impacts,
          checkedAt: NOW_ISO,
        });
      }

      if (lower.includes('nvda') || lower.includes('nvidia') || lower.includes('packaging')) {
        return json({
          mode: 'claim_matched',
          matchedCluster: matched,
          verificationTier: matched.verificationTier,
          verificationScore: matched.verificationScore,
          roundedScore: matched.roundedScore,
          audit: matched.audit,
          relatedSources: matched.sources,
          impacts: matched.impacts,
          checkedAt: NOW_ISO,
        });
      }

      return json({
        mode: 'uncorroborated_claim',
        matchedCluster: null,
        verificationTier: 'unverified_disputed',
        verificationScore: 1.0,
        roundedScore: 1,
        audit: {
          rawScore: 1.0,
          finalScore: 1.0,
          roundedScore: 1,
          tier: 'unverified_disputed',
          basePoints: 1.0,
          regulatoryPoints: 0,
          wirePoints: 0,
          independentEditorialPoints: 0,
          secondaryPoints: 0,
          penalties: {
            circularLoop: 0,
            anonymousOnly: 0,
            promoOrLawfirmWire: 0,
          },
          appliedCaps: ['no_independent_sources_cap_2_5'],
          paywallLimited: false,
          independentCount: 0,
          syndicationCollapsedCount: 0,
          contributions: [],
        },
        relatedSources: [],
        impacts: [],
        checkedAt: NOW_ISO,
      });
    }

    // Retired 410 Gone endpoints
    if (
      p === '/api/smart-money/funds' ||
      p.startsWith('/api/smart-money/funds/') ||
      p.startsWith('/api/sentiment/') ||
      p.startsWith('/api/news/sentiment/') ||
      p === '/api/triage/test-discord'
    ) {
      return json(
        {
          error: 'endpoint_retired',
          message: 'This endpoint has been retired from Meridian.',
        },
        410,
        { 'Cache-Control': 'no-store' },
      );
    }

    if (p === '/api/settings') {
      if (method === 'PUT') {
        const patch = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
        currentSettings = {
          ...currentSettings,
          ...patch,
          updatedAt: NOW_ISO,
        };
      }
      return json({ settings: currentSettings });
    }

    if (p === '/api/market/fx') {
      return json({ fx });
    }

    if (p === '/api/market/status') {
      return json({
        session: 'open',
        isOpen: true,
        label: 'Market Open',
        countdownSec: 7200,
        asOf: NOW_ISO,
      });
    }

    if (p === '/api/market/tickers' || p === '/api/market/overview') {
      return json({
        tickers: [
          {
            symbol: 'NVDA',
            name: 'NVIDIA Corporation',
            sector: 'Technology',
            industry: 'Semiconductors',
            cik: '0001045810',
            description: 'Accelerated computing.',
            aliases: ['Nvidia'],
            marketCapBillions: 3420,
            peRatio: 45.2,
            dividendYield: 0.03,
            fiftyTwoWeekLow: 85,
            fiftyTwoWeekHigh: 150,
            isTop12: true,
          },
          {
            symbol: 'AAPL',
            name: 'Apple Inc.',
            sector: 'Technology',
            industry: 'Consumer Tech',
            cik: '0000320193',
            description: 'Consumer electronics.',
            aliases: ['Apple'],
            marketCapBillions: 3380,
            peRatio: 32.1,
            dividendYield: 0.44,
            fiftyTwoWeekLow: 164,
            fiftyTwoWeekHigh: 237,
            isTop12: true,
          },
          {
            symbol: 'XEQT.TO',
            name: 'iShares Core Equity ETF Portfolio',
            sector: 'ETF',
            industry: 'Asset Allocation',
            cik: null,
            description: 'Canadian all-equity ETF.',
            aliases: ['XEQT'],
            marketCapBillions: 6,
            peRatio: null,
            dividendYield: 2.1,
            fiftyTwoWeekLow: 27,
            fiftyTwoWeekHigh: 35,
            isTop12: false,
          },
        ],
        quotes,
        fx,
        provenance: chaos ? 'cached' : 'live',
        asOf: NOW_ISO,
      });
    }

    if (p === '/api/macro') {
      return json({
        items: [
          {
            symbol: '^GSPC',
            label: 'S&P 500',
            shortLabel: 'SPX',
            category: 'index',
            unit: 'pts',
            price: 6012.4,
            change: 24.5,
            changePct: chaos ? -12.34 : 0.41,
            provenance: chaos ? 'cached' : 'live',
            updatedAt: NOW_ISO,
          },
          {
            symbol: '^VIX',
            label: 'Volatility Index',
            shortLabel: 'VIX',
            category: 'vol',
            unit: 'pts',
            price: 14.2,
            change: -0.6,
            changePct: -4.05,
            provenance: 'live',
            updatedAt: NOW_ISO,
          },
        ],
        fx,
        provenance: 'live',
      });
    }

    if (p === '/api/calendar') {
      return json({
        events: [
          {
            id: 'cal-1',
            kind: 'earnings',
            symbol: 'NVDA',
            title: 'NVDA Q4 Earnings',
            eventDate: '2026-12-18',
            importance: 'HIGH',
            source: 'calendar',
            updatedAt: NOW_ISO,
          },
        ],
        provenance: 'live',
      });
    }

    if (p.startsWith('/api/market/tickers/') && !p.includes('/history')) {
      const sym = decodeURIComponent(p.slice('/api/market/tickers/'.length)).toUpperCase();
      const matchedQuote = quotes.find((q) => q.symbol === sym) ?? quotes[0];
      return json({
        profile: {
          symbol: sym,
          name: matchedQuote.name,
          sector: 'Technology',
          industry: 'Semiconductors',
          cik: sym === 'NVDA' ? '0001045810' : null,
          description: `${matchedQuote.name} market intelligence profile.`,
          aliases: [sym],
          marketCapBillions: 3420,
          peRatio: 45.2,
          dividendYield: 0.03,
          fiftyTwoWeekLow: 85,
          fiftyTwoWeekHigh: 150,
          nextEarningsDate: '2026-12-18',
        },
        quote: matchedQuote,
        provenance: chaos ? 'cached' : 'live',
      });
    }

    if (p.includes('/history')) {
      return json({
        symbol: 'NVDA',
        range: '1Y',
        interval: '1d',
        currency: 'USD',
        fxRate: fx.rate,
        provenance: chaos ? 'cached' : 'live',
        asOf: NOW_ISO,
        bars: buildHistoryBars(chaos),
        stats: {
          range: '1Y',
          totalReturnPct: chaos ? -85.25 : 39.22,
          cagrPct: 39.22,
          maxDrawdown: {
            maxDrawdownPct: -25.0,
            peakDate: '2026-04-15',
            peakPrice: 120,
            troughDate: '2026-07-15',
            troughPrice: 90,
            peakIndex: 1,
            troughIndex: 2,
          },
          volatilityAnnualizedPct: 34.5,
          periodHigh: 150,
          periodLow: 82,
          startPrice: 102,
          endPrice: nvdaPrice,
        },
        drawdowns: [
          {
            maxDrawdownPct: -25.0,
            peakDate: '2026-04-15',
            peakPrice: 120,
            troughDate: '2026-07-15',
            troughPrice: 90,
            peakIndex: 1,
            troughIndex: 2,
          },
        ],
        catalysts: [
          {
            id: 'cat-1',
            date: '2026-07-15',
            symbol: 'NVDA',
            kind: 'sec_8k',
            severity: 'CRITICAL',
            title: 'SEC Form 8-K Filing',
            summary: 'Material disclosure filed.',
          },
        ],
        updatedAt: NOW_ISO,
      });
    }

    if (p === '/api/watchlist') {
      if (method === 'PUT') {
        const body = JSON.parse(route.request().postData() || '{}') as {
          items?: typeof watchlistItems;
        };
        if (Array.isArray(body.items)) {
          watchlistItems = body.items;
        }
      }
      return json({ items: watchlistItems });
    }

    if (p === '/api/watchlist/add-custom' && method === 'POST') {
      const body = JSON.parse(route.request().postData() || '{}') as {
        symbol?: string;
        alertSensitivity?: string;
      };
      const sym = String(body.symbol ?? '').trim().toUpperCase();
      const existing = watchlistItems.find((w) => w.symbol === sym);
      const item = existing ?? {
        symbol: sym,
        sortOrder: watchlistItems.length,
        isCustom: true,
        alertSensitivity: body.alertSensitivity ?? 'normal',
        addedAt: NOW_ISO,
      };
      if (!existing && sym) {
        watchlistItems = [...watchlistItems, item];
      }
      return json({ item, items: watchlistItems });
    }

    if (p === '/api/portfolio') {
      return json(buildPortfolioSummary());
    }

    if (p === '/api/portfolio/positions' && method === 'POST') {
      const body = JSON.parse(route.request().postData() || '{}') as {
        symbol: string;
        shares: number;
        avgCost: number;
        costCurrency?: 'USD' | 'CAD';
      };
      const sym = body.symbol.toUpperCase();
      const nextPos = {
        id: `pos-${sym}`,
        symbol: sym,
        shares: Number(body.shares),
        avgCost: Number(body.avgCost),
        costCurrency: body.costCurrency ?? ('USD' as const),
        updatedAt: NOW_ISO,
      };
      portfolioPositions = [
        ...portfolioPositions.filter((pos) => pos.symbol !== sym),
        nextPos,
      ];
      return json({ position: nextPos, portfolio: buildPortfolioSummary() });
    }

    if (p.startsWith('/api/portfolio/positions/') && method === 'DELETE') {
      const id = decodeURIComponent(p.slice('/api/portfolio/positions/'.length));
      portfolioPositions = portfolioPositions.filter(
        (pos) => pos.id !== id && pos.symbol !== id,
      );
      return json({ ok: true, portfolio: buildPortfolioSummary() });
    }

    if (p === '/api/alerts') {
      return json({
        rules: [
          {
            id: 'rule-1',
            symbol: 'NVDA',
            type: 'price_above',
            threshold: 160,
            enabled: true,
            createdAt: NOW_ISO,
          },
        ],
        events: [],
      });
    }

    if (p === '/api/topics') {
      return json({
        topics: [
          {
            id: 'top-1',
            query: 'CoWoS packaging',
            linkedTickers: ['NVDA'],
            severityBoost: 20,
            enabled: true,
            createdAt: NOW_ISO,
          },
        ],
      });
    }

    if (p === '/api/noise-blocklist') {
      return json({
        entries: [
          {
            id: 'nb-1',
            kind: 'domain',
            pattern: 'fool.com',
            reason: 'Listicles',
            hitCount: 3,
            createdAt: NOW_ISO,
          },
        ],
      });
    }

    if (p === '/api/smart-money/8k') {
      return json({
        events: [
          {
            id: '0001045810-26-000101',
            symbol: 'NVDA',
            cik: '0001045810',
            companyName: 'NVIDIA Corporation',
            itemCodes: ['8.01'],
            itemLabels: ['Other Events'],
            severity: 'CRITICAL',
            filingDate: '2026-12-12',
            acceptedAt: NOW_ISO,
            edgarUrl: 'https://www.sec.gov',
            summary: 'Expanded multi-year packaging supply commitments.',
            provenance: 'live',
            asOf: NOW_ISO,
          },
        ],
        provenance: 'live',
      });
    }

    if (p === '/api/smart-money/insiders') {
      return json({ trades: [], provenance: 'live' });
    }

    if (p.startsWith('/api/smart-money/tickers/')) {
      return json({
        symbol: 'NVDA',
        sec8k: [],
        insiders: [],
        institutional: [],
        provenance: 'live',
      });
    }

    if (p === '/api/server/health') {
      return json({
        ok: true,
        appVersion: '5.1.0',
        uptimeSec: 3600,
        nodeVersion: 'v22.14.0',
        memoryRssBytes: 120 * 1024 * 1024,
        memoryHeapUsedBytes: 64 * 1024 * 1024,
        memoryHeapTotalBytes: 96 * 1024 * 1024,
        cpuLoadAvg1m: 0.25,
        eventLoopLagMs: 1.5,
        dbOk: true,
        dbSizeBytes: 12 * 1024 * 1024,
        lastBackupAt: NOW_ISO,
        lastBackupFile: 'meridian.db',
        memoryCapBytes: 2 * 1024 * 1024 * 1024,
        trackedTickersCount: 12,
        feeds: [
          {
            name: 'Market Quotes',
            lastSuccessAt: NOW_ISO,
            lastErrorAt: null,
            consecutiveErrors: 0,
            status: 'healthy',
          },
        ],
        feedCircuits: [],
        quota: {
          datePt: '2026-12-12',
          resetsAtIso: NOW_ISO,
          resetCountdownSec: 18000,
          triageModel: 'gemini-3.5-flash-lite',
          triageUsedToday: 12,
          triageCapDaily: 400,
          totalUsedToday: 12,
          totalCapDaily: 400,
          rpmUsedLastMinute: 0,
          maxRpm: 10,
          triageRemainingPct: 97,
          rateLimitErrorsToday: 0,
          updatedAt: NOW_ISO,
        },
        checkedAt: NOW_ISO,
      });
    }

    if (p === '/api/admin/users') {
      return json({
        users: [
          {
            id: 'usr_e2e_1',
            username: currentUsername,
            role: opts.adminUser ? 'admin' : 'user',
            status: 'approved',
            createdAt: NOW_ISO,
            lastLoginAt: NOW_ISO,
            activeSessionCount: sessions.length,
          },
        ],
      });
    }

    if (p === '/api/admin/logs') {
      return json({ logs: [] });
    }

    if (p === '/api/admin/server/health') {
      return json({
        app: {
          ok: true,
          appVersion: '5.1.0',
          uptimeSec: 3600,
          nodeVersion: 'v22.14.0',
          memoryRssBytes: 420 * 1024 * 1024,
          memoryHeapUsedBytes: 160 * 1024 * 1024,
          memoryHeapTotalBytes: 256 * 1024 * 1024,
          memoryCapBytes: 2 * 1024 * 1024 * 1024,
          dbOk: true,
          dbSizeBytes: 12 * 1024 * 1024,
          feedCircuits: [],
        },
        host: null,
      });
    }

    return json({ ok: true });
  });
}
