import type { Page } from '@playwright/test';

export interface MockApiOptions {
  chaos?: boolean;
  locked?: boolean;
  unauthenticated?: boolean;
  pendingApproval?: boolean;
  adminUser?: boolean;
  theme?: string;
}

const NOW_ISO = '2026-12-01T15:30:00.000Z';

function buildHistoryBars(chaos: boolean) {
  const base = chaos ? 999_999_900 : 120;
  return [
    { date: '2026-01-02', timestamp: 1767312000000, open: base * 0.85, high: base * 0.9, low: base * 0.82, close: base * 0.88, volume: 42_000_000, sma50: base * 0.86, sma200: base * 0.8 },
    { date: '2026-04-15', timestamp: 1776211200000, open: base * 0.95, high: base * 1.02, low: base * 0.91, close: base * 0.99, volume: 55_000_000, sma50: base * 0.92, sma200: base * 0.84 },
    { date: '2026-07-15', timestamp: 1784073600000, open: base * 0.82, high: base * 0.86, low: base * 0.75, close: base * 0.78, volume: 64_000_000, sma50: base * 0.88, sma200: base * 0.85 },
    { date: '2026-12-01', timestamp: 1796083200000, open: base * 0.98, high: base * 1.05, low: base * 0.96, close: base, volume: 49_500_000, sma50: base * 0.94, sma200: base * 0.88 },
  ];
}

export async function installMockApi(page: Page, opts: MockApiOptions = {}) {
  const chaos = Boolean(opts.chaos);

  // Stub WebSocket so preview tests never emit noisy connection errors
  await page.addInitScript(() => {
    class MockWebSocket {
      readyState = 1;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      constructor() {
        setTimeout(() => {
          this.onopen?.(new Event('open'));
        }, 10);
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    (window as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;
  });

  const fx = {
    pair: 'USD/CAD',
    base: 'USD',
    quote: 'CAD',
    rate: 1.3842,
    updatedAt: NOW_ISO,
    asOf: NOW_ISO,
    provenance: chaos ? 'cached' : 'live',
    source: 'BoC',
    isStale: chaos,
  };

  const nvdaPrice = chaos ? 999_999_999.99 : 142.5;
  const nvdaDelta = chaos ? -99.99 : 2.34;
  const longHeadline = chaos
    ? 'EXTRAORDINARILY LONG STRESS TEST HEADLINE FOR OVERFLOW VERIFICATION ACROSS MOBILE VIEWPORTS AND 200 PERCENT ZOOM WITHOUT TRUNCATION BREAKAGE IN CARDS'
    : 'NVIDIA Expands Next-Generation Datacenter Architecture Capacity';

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
  ];

  let currentSettings: Record<string, unknown> = {
    theme: opts.theme ?? 'daylight',
    glassQuality: 'reduced',
    primaryCurrency: 'USD',
    defaultChartRange: '1Y',
    showMovingAverages: true,
    showDrawdowns: true,
    showCatalystMarkers: true,
    overviewBubbleCount: 8,
    overviewBubbleSymbols: [],
    homepageLayout: {
      sectionOrder: [
        'markets',
        'news',
        'portfolio',
        'bubbleMap',
        'events',
        'movers',
        'equities',
      ],
      visible: {
        markets: true,
        news: true,
        portfolio: true,
        bubbleMap: true,
        events: true,
        movers: true,
        equities: true,
      },
      limits: {
        marketsCount: 8,
        newsCount: 2,
        bubbleCount: 8,
        eventsCount: 6,
        moversCount: 4,
        equitiesDefaultFilter: 'focused',
      },
    },
    discordAlertProfile: 'high_signal',
    discordCategories: {
      executive: true,
      sec_8k: true,
      anomaly: true,
      supply_chain: true,
      macro: true,
      insiders: true,
      earnings: true,
    },
    quietHoursEnabled: false,
    quietHoursStartEt: '23:00',
    quietHoursEndEt: '07:00',
    quietHoursAllowCritical: true,
    anomalyPctThreshold: 2.5,
    anomalyRelVolThreshold: 3.0,
    updatedAt: NOW_ISO,
  };

  await page.unroute('**/api/**');
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();

    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (p === '/api/unlock/status') {
      return json({
        gateEnabled: Boolean(opts.locked),
        unlocked: !opts.locked,
        bypassedOnLan: !opts.locked,
        accessContext: opts.locked ? 'remote' : 'lan',
      });
    }

    if (p === '/api/auth/me') {
      if (opts.unauthenticated) {
        return json({ authenticated: false, user: null });
      }
      return json({
        authenticated: true,
        user: {
          id: 'usr_e2e_1',
          username: opts.adminUser ? 'owner_admin' : 'trader_e2e',
          role: opts.adminUser ? 'admin' : 'user',
          status: opts.pendingApproval ? 'pending' : 'approved',
          createdAt: NOW_ISO,
          lastLoginAt: NOW_ISO,
        },
      });
    }

    if (p === '/api/settings') {
      if (method === 'PUT') {
        const patch = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
        const prevLayout = currentSettings.homepageLayout as Record<string, unknown>;
        const patchLayout =
          typeof patch.homepageLayout === 'object' && patch.homepageLayout !== null
            ? (patch.homepageLayout as Record<string, unknown>)
            : null;
        currentSettings = {
          ...currentSettings,
          ...patch,
          ...(patchLayout
            ? {
                homepageLayout: {
                  ...prevLayout,
                  ...patchLayout,
                  visible: {
                    ...(prevLayout.visible as Record<string, unknown>),
                    ...((patchLayout.visible as Record<string, unknown>) ?? {}),
                  },
                  limits: {
                    ...(prevLayout.limits as Record<string, unknown>),
                    ...((patchLayout.limits as Record<string, unknown>) ?? {}),
                  },
                },
              }
            : {}),
          updatedAt: NOW_ISO,
        };
      }
      return json({ settings: currentSettings });
    }

    if (p === '/api/market/overview') {
      return json({
        tickers: [
          { symbol: 'NVDA', name: 'NVIDIA Corporation', sector: 'Technology', industry: 'Semiconductors', cik: '0001045810', description: 'Accelerated computing.', aliases: ['Nvidia'], marketCapBillions: 3420, peRatio: 45.2, dividendYield: 0.03, fiftyTwoWeekLow: 85, fiftyTwoWeekHigh: 150, isTop12: true },
          { symbol: 'AAPL', name: 'Apple Inc.', sector: 'Technology', industry: 'Consumer Tech', cik: '0000320193', description: 'Consumer electronics.', aliases: ['Apple'], marketCapBillions: 3380, peRatio: 32.1, dividendYield: 0.44, fiftyTwoWeekLow: 164, fiftyTwoWeekHigh: 237, isTop12: true },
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
          { symbol: '^GSPC', label: 'S&P 500', shortLabel: 'SPX', category: 'index', unit: 'pts', price: 6012.4, change: 24.5, changePct: chaos ? -12.34 : 0.41, provenance: chaos ? 'cached' : 'live', updatedAt: NOW_ISO },
          { symbol: '^VIX', label: 'Volatility Index', shortLabel: 'VIX', category: 'vol', unit: 'pts', price: 14.2, change: -0.6, changePct: -4.05, provenance: 'live', updatedAt: NOW_ISO },
        ],
        fx,
        provenance: 'live',
      });
    }

    if (p === '/api/calendar') {
      return json({
        events: [
          { id: 'cal-1', kind: 'earnings', symbol: 'NVDA', title: 'NVDA Q4 Earnings', eventDate: '2026-12-18', importance: 'HIGH', source: 'calendar', updatedAt: NOW_ISO },
          { id: 'cal-2', kind: 'macro', title: 'FOMC Rate Decision', eventDate: '2026-12-16', importance: 'CRITICAL', source: 'macro', updatedAt: NOW_ISO },
        ],
        provenance: 'live',
      });
    }

    if (p === '/api/market/tickers/NVDA') {
      return json({
        profile: {
          symbol: 'NVDA',
          name: 'NVIDIA Corporation',
          sector: 'Technology',
          industry: 'Semiconductors',
          cik: '0001045810',
          description: 'Accelerated computing and AI datacenter infrastructure.',
          aliases: ['Nvidia'],
          marketCapBillions: 3420,
          peRatio: 45.2,
          dividendYield: 0.03,
          fiftyTwoWeekLow: 85,
          fiftyTwoWeekHigh: 150,
          nextEarningsDate: '2026-12-18',
        },
        quote: quotes[0],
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
          maxDrawdown: { maxDrawdownPct: -25.0, peakDate: '2026-04-15', peakPrice: 120, troughDate: '2026-07-15', troughPrice: 90, peakIndex: 1, troughIndex: 2 },
          volatilityAnnualizedPct: 34.5,
          periodHigh: 150,
          periodLow: 82,
          startPrice: 102,
          endPrice: nvdaPrice,
        },
        drawdowns: [{ maxDrawdownPct: -25.0, peakDate: '2026-04-15', peakPrice: 120, troughDate: '2026-07-15', troughPrice: 90, peakIndex: 1, troughIndex: 2 }],
        catalysts: [{ id: 'cat-1', date: '2026-07-15', symbol: 'NVDA', kind: 'sec_8k', severity: 'CRITICAL', title: 'SEC Form 8-K Filing', summary: 'Material disclosure filed.' }],
        updatedAt: NOW_ISO,
      });
    }

    if (p.startsWith('/api/news/sentiment/') || p.startsWith('/api/sentiment/')) {
      return json({
        symbol: 'NVDA',
        overallScore: 0.62,
        overallLabel: 'bullish',
        confidence: 0.85,
        mentionCount24h: 4280,
        provenance: 'live',
        asOf: NOW_ISO,
        breakdown: [{ source: 'News', score: 0.66, label: 'bullish', bullishPct: 72, neutralPct: 18, bearishPct: 10, mentionCount: 140, updatedAt: NOW_ISO }],
        timeline: [
          { timestamp: '2026-11-29T16:00:00Z', date: '2026-11-29', sentimentScore: 0.35, priceUsd: 136, mentionVolume: 1200 },
          { timestamp: '2026-12-01T16:00:00Z', date: '2026-12-01', sentimentScore: 0.62, priceUsd: 142.5, mentionVolume: 4280 },
        ],
        eventReactions: [],
        disclaimer: 'News sentiment summary only, not financial advice.',
        updatedAt: NOW_ISO,
      });
    }

    if (p === '/api/triage/feed') {
      return json({
        items: [
          {
            id: 'tr-1',
            clusterKey: 'nvda-capacity',
            articleId: 'art-1',
            headline: longHeadline,
            url: 'https://example.com/news/1',
            source: 'Reuters',
            analysisStatus: 'complete',
            stageReached: 2,
            localScore: 86,
            severity: 'CRITICAL',
            catalystType: 'supply_chain',
            relevancyScore: 95,
            impactDirection: chaos ? 'bearish' : 'bullish',
            surpriseFactor: 'genuine_surprise',
            timeHorizon: 'multi_day',
            sourceCount: 3,
            affectedTickers: ['NVDA'],
            matchedEntities: ['Jensen Huang (CEO → NVDA)'],
            whyItMatters: 'Key datacenter packaging capacity expands for upcoming quarter.',
            marketImpactHypothesis: 'Supports supply availability.',
            priceContext: { symbol: 'NVDA', priceUsd: nvdaPrice, dayChangePct: nvdaDelta, delta15mPct: 1.2 },
            modelUsed: 'gemini-2.5-flash-lite',
            confidence: 0.92,
            dispatchedToDiscord: true,
            userFeedback: null,
            createdAt: NOW_ISO,
          },
        ],
        provenance: 'live',
        asOf: NOW_ISO,
      });
    }

    if (p === '/api/news') {
      return json({ clusters: [], provenance: 'live', asOf: NOW_ISO, updatedAt: NOW_ISO });
    }

    if (p === '/api/watchlist') {
      return json({
        items: [
          { symbol: 'NVDA', sortOrder: 0, isCustom: false, alertSensitivity: 'siren', addedAt: NOW_ISO },
          { symbol: 'AAPL', sortOrder: 1, isCustom: false, alertSensitivity: 'normal', addedAt: NOW_ISO },
        ],
      });
    }

    if (p === '/api/portfolio') {
      const mkt = chaos ? 999_999_999.99 : 14_250;
      const gain = chaos ? -12_500_000.5 : 2_250;
      return json({
        positions: [
          {
            position: { id: 'pos-NVDA', symbol: 'NVDA', shares: 100, avgCost: 120, costCurrency: 'USD', updatedAt: NOW_ISO },
            currentPriceUsd: nvdaPrice,
            currentPriceCad: nvdaPrice * fx.rate,
            costBasisUsd: 12000,
            costBasisCad: 12000 * fx.rate,
            marketValueUsd: mkt,
            marketValueCad: mkt * fx.rate,
            unrealizedGainUsd: gain,
            unrealizedGainCad: gain * fx.rate,
            unrealizedGainPct: chaos ? -50.25 : 18.75,
            dayChangeUsd: chaos ? -100_000 : 325,
            dayChangeCad: (chaos ? -100_000 : 325) * fx.rate,
            dayChangePct: nvdaDelta,
            weightPct: 100,
            provenance: chaos ? 'cached' : 'live',
          },
        ],
        totalCostBasisUsd: 12000,
        totalCostBasisCad: 12000 * fx.rate,
        totalMarketValueUsd: mkt,
        totalMarketValueCad: mkt * fx.rate,
        totalUnrealizedGainUsd: gain,
        totalUnrealizedGainCad: gain * fx.rate,
        totalUnrealizedGainPct: chaos ? -50.25 : 18.75,
        totalDayChangeUsd: chaos ? -100_000 : 325,
        totalDayChangeCad: (chaos ? -100_000 : 325) * fx.rate,
        totalDayChangePct: nvdaDelta,
        fxRate: fx.rate,
        pricedPositionsCount: 1,
        totalPositionsCount: 1,
        provenance: chaos ? 'cached' : 'live',
        asOf: NOW_ISO,
        updatedAt: NOW_ISO,
      });
    }

    if (p === '/api/alerts') {
      return json({
        rules: [{ id: 'rule-1', symbol: 'NVDA', type: 'price_above', threshold: 160, enabled: true, notifyDiscord: true, createdAt: NOW_ISO }],
        events: [],
      });
    }

    if (p === '/api/topics') {
      return json({ topics: [{ id: 'top-1', query: 'CoWoS packaging', linkedTickers: ['NVDA'], severityBoost: 20, enabled: true, createdAt: NOW_ISO }] });
    }

    if (p === '/api/noise-blocklist') {
      return json({ entries: [{ id: 'nb-1', kind: 'domain', pattern: 'fool.com', reason: 'Listicles', hitCount: 3, createdAt: NOW_ISO }] });
    }

    if (p === '/api/smart-money/8k') {
      return json({
        events: [{ id: '0001045810-26-000101', symbol: 'NVDA', cik: '0001045810', companyName: 'NVIDIA Corporation', itemCodes: ['5.02'], itemLabels: ['Leadership Update'], severity: 'CRITICAL', filingDate: '2026-11-28', acceptedAt: NOW_ISO, edgarUrl: 'https://www.sec.gov', summary: 'Governance filing.', provenance: 'live', asOf: NOW_ISO }],
        provenance: 'live',
      });
    }

    if (p === '/api/smart-money/insiders') {
      return json({ trades: [], provenance: 'live' });
    }

    if (p === '/api/smart-money/funds') {
      return json({
        funds: [{ id: 'berkshire-hathaway', name: 'Berkshire Hathaway', cik: '0001067983', manager: 'Warren Buffett', aumBillions: 315, strategy: 'Value Investing', description: 'Concentrated quality compounders.' }],
        lagNotice: 'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
        provenance: 'live',
      });
    }

    if (p.startsWith('/api/smart-money/funds/')) {
      return json({
        id: 'berkshire-hathaway',
        name: 'Berkshire Hathaway',
        cik: '0001067983',
        manager: 'Warren Buffett',
        aumBillions: 315,
        strategy: 'Value Investing',
        description: 'Concentrated quality compounders.',
        latestReportPeriod: '2026-09-30',
        latestFilingDate: '2026-11-14',
        lagNotice: 'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
        provenance: 'live',
        asOf: NOW_ISO,
        holdings: [{ id: 'ih-1', fundId: 'berkshire-hathaway', fundName: 'Berkshire Hathaway', fundCik: '0001067983', symbol: 'AAPL', action: 'HELD', shares: 300_000_000, sharesChange: 0, sharesChangePct: 0, valueUsdThousands: 68_000_000, valueUsd: 68_000_000_000, portfolioPct: 24.5, reportPeriod: '2026-09-30', filingDate: '2026-11-14', filingType: '13F-HR' }],
      });
    }

    if (p.startsWith('/api/smart-money/tickers/')) {
      return json({ symbol: 'NVDA', sec8k: [], insiders: [], institutional: [], provenance: 'live' });
    }

    if (p === '/api/server/health') {
      return json({
        ok: true,
        appVersion: '1.0.0',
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
        discordEnabled: false,
        discordConnected: false,
        discordLatencyMs: null,
        trackedTickersCount: 12,
        feeds: [{ name: 'Market Quotes', lastSuccessAt: NOW_ISO, lastErrorAt: null, consecutiveErrors: 0, status: 'healthy' }],
        quota: { datePt: '2026-12-01', resetsAtIso: NOW_ISO, resetCountdownSec: 18000, triageModel: 'gemini-2.5-flash-lite', triageUsedToday: 12, triageCapDaily: 400, totalUsedToday: 12, totalCapDaily: 400, rpmUsedLastMinute: 0, maxRpm: 10, triageRemainingPct: 97, rateLimitErrorsToday: 0, updatedAt: NOW_ISO },
        checkedAt: NOW_ISO,
      });
    }

    if (p === '/api/server/quota') {
      return json({ datePt: '2026-12-01', resetsAtIso: NOW_ISO, resetCountdownSec: 18000, triageModel: 'gemini-2.5-flash-lite', triageUsedToday: 12, triageCapDaily: 400, totalUsedToday: 12, totalCapDaily: 400, rpmUsedLastMinute: 0, maxRpm: 10, triageRemainingPct: 97, rateLimitErrorsToday: 0, updatedAt: NOW_ISO });
    }

    if (p === '/api/admin/users') {
      return json({ users: [], pendingCount: 0, maxPendingUsers: 25 });
    }

    if (p === '/api/admin/logs') {
      return json({ logs: [], total: 0, retentionDays: 30, maxRows: 5000 });
    }

    return json({});
  });
}
