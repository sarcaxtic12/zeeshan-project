import '@testing-library/jest-dom/vitest';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ChartCatalystMarker,
  CompareResponse,
  FundProfile,
  HistoryResponse,
  InsiderTrade,
  InstitutionalHolding,
  NewsCluster,
  NewsTriageRecord,
  Sec8kFilingEvent,
  SentimentResponse,
} from '@meridian/shared';
import { HistoricalChart } from '../components/charts/HistoricalChart';
import { SentimentPanel } from '../components/charts/SentimentPanel';
import { NewsCard } from '../components/news/NewsCard';
import { NewsFeed } from '../components/news/NewsFeed';
import { FundPortfolioChart } from '../components/smartMoney/FundPortfolioChart';
import { InsiderTable } from '../components/smartMoney/InsiderTable';
import { InstitutionalTable } from '../components/smartMoney/InstitutionalTable';
import { Sec8kTable } from '../components/smartMoney/Sec8kTable';
import { ScreenContextProvider } from '../lib/contextBus';
import { clearApiCache } from '../lib/api';
import { FundProfilePage } from '../pages/FundProfilePage';
import { NewsPage } from '../pages/NewsPage';
import { SmartMoneyPage } from '../pages/SmartMoneyPage';

afterEach(() => {
  cleanup();
  clearApiCache();
  vi.restoreAllMocks();
});

const SAMPLE_CATALYSTS: ChartCatalystMarker[] = [
  {
    id: 'cat-8k-1',
    date: '2025-06-15',
    symbol: 'NVDA',
    kind: 'sec_8k',
    severity: 'CRITICAL',
    title: 'SEC 8-K Item 5.02 — Executive Governance Filing',
    summary: 'Material corporate filing disclosed on EDGAR.',
  },
];

const SAMPLE_HISTORY: HistoryResponse = {
  symbol: 'NVDA',
  range: '1Y',
  interval: '1d',
  currency: 'USD',
  fxRate: 1.38,
  provenance: 'live',
  asOf: '2025-11-01T20:00:00Z',
  bars: [
    {
      date: '2025-01-02',
      timestamp: 1735776000000,
      open: 100,
      high: 104,
      low: 99,
      close: 102,
      volume: 42_000_000,
      sma50: 100,
      sma200: 95,
    },
    {
      date: '2025-03-15',
      timestamp: 1742000000000,
      open: 120,
      high: 124,
      low: 118,
      close: 120,
      volume: 55_000_000,
      sma50: 110,
      sma200: 100,
    },
    {
      date: '2025-06-15',
      timestamp: 1749945600000,
      open: 98,
      high: 100,
      low: 88,
      close: 90,
      volume: 68_000_000,
      sma50: 104,
      sma200: 102,
    },
    {
      date: '2025-11-01',
      timestamp: 1761955200000,
      open: 132,
      high: 145,
      low: 131,
      close: 142,
      volume: 49_500_000,
      sma50: 125,
      sma200: 112,
    },
  ],
  stats: {
    range: '1Y',
    totalReturnPct: 39.22,
    cagrPct: 39.22,
    maxDrawdown: {
      maxDrawdownPct: -25.0,
      peakDate: '2025-03-15',
      peakPrice: 120,
      troughDate: '2025-06-15',
      troughPrice: 90,
      peakIndex: 1,
      troughIndex: 2,
    },
    volatilityAnnualizedPct: 34.5,
    periodHigh: 145,
    periodLow: 88,
    startPrice: 102,
    endPrice: 142,
  },
  drawdowns: [
    {
      maxDrawdownPct: -25.0,
      peakDate: '2025-03-15',
      peakPrice: 120,
      troughDate: '2025-06-15',
      troughPrice: 90,
      peakIndex: 1,
      troughIndex: 2,
    },
  ],
  catalysts: SAMPLE_CATALYSTS,
  updatedAt: '2025-11-01T20:00:00Z',
};

describe('HistoricalChart (Liquid Glass Calm Reading Well & Catalyst Bubbles)', () => {
  it('renders range pills, dual currency readout, drawdown badge, clickable catalyst bubble, and mode toggles', () => {
    const onRangeChange = vi.fn();
    const onModeChange = vi.fn();
    const onSelectCatalyst = vi.fn();
    const { container } = render(
      <HistoricalChart
        symbol="NVDA"
        history={SAMPLE_HISTORY}
        range="1Y"
        onRangeChange={onRangeChange}
        mode="line"
        onModeChange={onModeChange}
        primaryCurrency="USD"
        fxRate={1.38}
        showDrawdowns={true}
        onSelectCatalyst={onSelectCatalyst}
      />,
    );

    // Wrapped inside Calm Reading Well for zero optical distortion
    expect(screen.getByTestId('calm-reading-well')).toBeInTheDocument();

    // Range pills present & clickable
    for (const r of ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX']) {
      expect(screen.getByRole('button', { name: r })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: '5Y' }));
    expect(onRangeChange).toHaveBeenCalledWith('5Y');

    // Mode toggle
    fireEvent.click(screen.getByRole('button', { name: /Candlestick/i }));
    expect(onModeChange).toHaveBeenCalledWith('candlestick');

    // Clickable Catalyst Event Bubble
    const catalystMarker = screen.getByTestId('catalyst-marker-cat-8k-1');
    fireEvent.click(catalystMarker);
    expect(onSelectCatalyst).toHaveBeenCalledWith(SAMPLE_CATALYSTS[0]);
    expect(screen.getByTestId('active-catalyst-card')).toHaveTextContent(
      'SEC 8-K Item 5.02',
    );

    // Drawdown shaded badge & summary visible
    expect(screen.getAllByText(/▼ -25\.0%/i).length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('svg')).toBeTruthy();

    // Key stats bar + USD/CAD dual readout
    expect(screen.getByText(/Total Return \(1Y\)/i)).toBeInTheDocument();
    expect(screen.getByText(/34\.50%/)).toBeInTheDocument();
    expect(screen.getByText(/\$142\.00/)).toBeInTheDocument();
    expect(screen.getByText(/CA\$195\.96/)).toBeInTheDocument();
  });

  it('supports Compare normalized % overlay and crosshair hover tooltip', () => {
    const onToggleCompareSymbol = vi.fn();
    const compareData: CompareResponse = {
      range: '1Y',
      symbols: ['NVDA', '^GSPC'],
      provenance: 'live',
      asOf: '2025-11-01T20:00:00Z',
      series: [
        {
          symbol: 'NVDA',
          name: 'NVIDIA Corp.',
          points: [
            {
              date: '2025-01-02',
              timestamp: 1735776000000,
              pctReturn: 0,
              closeUsd: 102,
            },
            {
              date: '2025-11-01',
              timestamp: 1761955200000,
              pctReturn: 39.22,
              closeUsd: 142,
            },
          ],
          totalReturnPct: 39.22,
        },
        {
          symbol: '^GSPC',
          name: 'S&P 500',
          isBenchmark: true,
          points: [
            {
              date: '2025-01-02',
              timestamp: 1735776000000,
              pctReturn: 0,
              closeUsd: 5800,
            },
            {
              date: '2025-11-01',
              timestamp: 1761955200000,
              pctReturn: 14.5,
              closeUsd: 6641,
            },
          ],
          totalReturnPct: 14.5,
        },
      ],
      updatedAt: '2025-11-01T20:00:00Z',
    };

    const { container } = render(
      <HistoricalChart
        symbol="NVDA"
        history={SAMPLE_HISTORY}
        range="1Y"
        onRangeChange={vi.fn()}
        primaryCurrency="USD"
        fxRate={1.38}
        compareSymbols={['^GSPC']}
        compareData={compareData}
        onToggleCompareSymbol={onToggleCompareSymbol}
      />,
    );

    expect(screen.getByText(/Normalized % Overlay/i)).toBeInTheDocument();
    expect(screen.getAllByText(/▲ \+39\.22%/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/▲ \+14\.50%/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Compare \(1\)/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /Remove \^GSPC from comparison/i }),
    );
    expect(onToggleCompareSymbol).toHaveBeenCalledWith('^GSPC');

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).toBeTruthy();
    if (svg) {
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 780,
        height: 300,
        right: 780,
        bottom: 300,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      fireEvent.mouseMove(svg, { clientX: 600 });
      expect(screen.getByRole('tooltip')).toBeInTheDocument();
    }
  });

  it('transitions cleanly from loading skeleton to populated history without React hooks order errors or SVG gradients', () => {
    const onRangeChange = vi.fn();
    const { container, rerender } = render(
      <HistoricalChart
        symbol="NVDA"
        history={null}
        range="1Y"
        onRangeChange={onRangeChange}
        primaryCurrency="USD"
        fxRate={1.38}
        isLoading={true}
      />,
    );

    expect(
      screen.getByRole('status', { name: /Loading NVDA historical chart/i }),
    ).toBeInTheDocument();

    rerender(
      <HistoricalChart
        symbol="NVDA"
        history={SAMPLE_HISTORY}
        range="1Y"
        onRangeChange={onRangeChange}
        primaryCurrency="USD"
        fxRate={1.38}
        isLoading={false}
      />,
    );

    expect(screen.getByText(/Total Return \(1Y\)/i)).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeTruthy();
    expect(container.querySelector('linearGradient')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'SMA 50' }));
    fireEvent.click(screen.getByRole('button', { name: 'SMA 200' }));

    rerender(
      <HistoricalChart
        symbol="NVDA"
        history={null}
        range="5Y"
        onRangeChange={onRangeChange}
        primaryCurrency="USD"
        fxRate={1.38}
        isLoading={true}
      />,
    );
    expect(
      screen.getByRole('status', { name: /Loading NVDA historical chart/i }),
    ).toBeInTheDocument();
  });
});

describe('SentimentPanel (Verified News Sentiment)', () => {
  it('renders SentimentPanel gauge, breakdown, event reaction, and disclaimer', () => {
    const sentiment: SentimentResponse = {
      symbol: 'NVDA',
      overallScore: 0.62,
      overallLabel: 'bullish',
      confidence: 0.85,
      mentionCount24h: 4280,
      provenance: 'live',
      asOf: '2025-11-01T18:00:00Z',
      breakdown: [
        {
          source: 'News',
          score: 0.66,
          label: 'bullish',
          bullishPct: 72,
          neutralPct: 18,
          bearishPct: 10,
          mentionCount: 140,
          updatedAt: '2025-11-01T12:00:00Z',
        },
      ],
      timeline: [
        {
          timestamp: '2025-10-30T16:00:00Z',
          date: '2025-10-30',
          sentimentScore: 0.35,
          priceUsd: 136,
          mentionVolume: 1200,
        },
        {
          timestamp: '2025-11-01T16:00:00Z',
          date: '2025-11-01',
          sentimentScore: 0.62,
          priceUsd: 142,
          mentionVolume: 4280,
        },
      ],
      eventReactions: [
        {
          id: 'er-1',
          symbol: 'NVDA',
          eventType: 'Earnings',
          title: 'Q3 Earnings Beat',
          eventDate: '2025-10-29',
          preSentimentScore: 0.25,
          postSentimentScore: 0.72,
          sentimentSwing: 0.47,
          priceBeforeUsd: 132,
          priceAfterUsd: 142,
          priceReactionPct: 7.58,
          summary: 'Revenue exceeded consensus estimates by 9%.',
        },
      ],
      disclaimer: 'Verified news sentiment only, not financial advice.',
      updatedAt: '2025-11-01T18:00:00Z',
    };

    render(
      <SentimentPanel
        symbol="NVDA"
        sentiment={sentiment}
        primaryCurrency="USD"
        fxRate={1.38}
      />,
    );

    expect(screen.getByText(/Q3 Earnings Beat/)).toBeInTheDocument();
    expect(screen.getByText(/▲ \+7\.58%/)).toBeInTheDocument();
    expect(
      screen.getByText('Verified news sentiment only, not financial advice.'),
    ).toBeInTheDocument();
  });
});

describe('NewsFeed & NewsCard (Live AI Analysis Pulse + Verified Clusters)', () => {
  const cluster: NewsCluster = {
    clusterId: 'cl-1',
    representativeArticle: {
      id: 'art-1',
      title: 'NVIDIA Unveils Next-Gen Rubin Architecture Roadmap',
      snippet:
        'CEO detailed new rack-scale architecture for next-generation AI clusters.',
      url: 'https://finance.yahoo.com/nvda-rubin',
      source: 'Yahoo Finance',
      publishedAt: new Date(Date.now() - 120_000).toISOString(),
      tickers: ['NVDA', 'AVGO'],
      sentiment: 'bullish',
      sentimentScore: 0.78,
      sentimentConfidence: 0.91,
      impactTag: 'Product',
      clusterId: 'cl-1',
    },
    sourcesCount: 4,
    sources: ['Yahoo Finance', 'CNBC', 'MarketWatch', 'Reuters'],
    articles: [
      {
        id: 'art-1',
        title: 'NVIDIA Unveils Next-Gen Rubin Architecture Roadmap',
        snippet: 'Rack-scale roadmap unveiled.',
        url: 'https://finance.yahoo.com/nvda-rubin',
        source: 'Yahoo Finance',
        publishedAt: new Date(Date.now() - 120_000).toISOString(),
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.78,
        sentimentConfidence: 0.91,
        impactTag: 'Product',
      },
      {
        id: 'art-2',
        title: 'Nvidia accelerates Rubin chip schedule',
        snippet: 'Supply chain commentary.',
        url: 'https://cnbc.com/nvda-rubin',
        source: 'CNBC',
        publishedAt: new Date(Date.now() - 180_000).toISOString(),
        tickers: ['NVDA'],
        sentiment: 'bullish',
        sentimentScore: 0.72,
        sentimentConfidence: 0.88,
        impactTag: 'Product',
      },
    ],
    tickers: ['NVDA', 'AVGO'],
    sentiment: 'bullish',
    sentimentScore: 0.78,
    sentimentConfidence: 0.91,
    impactTag: 'Product',
    latestPublishedAt: new Date(Date.now() - 120_000).toISOString(),
  };

  it('renders "Reported by N sources" cluster badge, expandable outlet links, and "N new stories" pill', () => {
    const onLoadPendingNew = vi.fn();
    render(
      <NewsFeed
        clusters={[cluster]}
        pendingNewCount={3}
        onLoadPendingNew={onLoadPendingNew}
      />,
    );

    const newStoriesBtn = screen.getByRole('button', {
      name: /3 new stories — Tap to load/i,
    });
    expect(newStoriesBtn).toBeInTheDocument();
    fireEvent.click(newStoriesBtn);
    expect(onLoadPendingNew).toHaveBeenCalledTimes(1);

    const clusterBadge = screen.getByRole('button', {
      name: /Reported by 4 sources/i,
    });
    expect(clusterBadge).toBeInTheDocument();
    fireEvent.click(clusterBadge);

    expect(screen.getByText(/Outlet Coverage/i)).toBeInTheDocument();
    const cnbcLink = screen.getByRole('link', { name: /CNBC/i });
    expect(cnbcLink).toHaveAttribute('href', 'https://cnbc.com/nvda-rubin');
  });

  it('morphs NewsCard Live AI Analysis Pulse from pending orbital spinner to scored intelligence badges', () => {
    const onFeedback = vi.fn();
    const baseTriage: NewsTriageRecord = {
      id: 'tr-1',
      clusterKey: 'cl-jensen',
      articleId: 'art-jensen',
      headline: 'Board Opens Governance Inquiry Involving Jensen Huang',
      source: 'Reuters',
      url: 'https://reuters.com/jensen-inquiry',
      analysisStatus: 'pending',
      stageReached: 1,
      localScore: 88,
      severity: 'HIGH',
      relevancyScore: 95,
      surpriseFactor: 'unknown',
      timeHorizon: 'unknown',
      sourceCount: 3,
      catalystType: 'executive_conduct',
      impactDirection: 'uncertain',
      confidence: 0,
      affectedTickers: ['NVDA'],
      matchedEntities: ['Jensen Huang (CEO → NVDA)'],
      whyItMatters: null,
      priceContext: null,
      modelUsed: null,
      dispatchedToDiscord: false,
      userFeedback: null,
      createdAt: new Date().toISOString(),
    };

    const { rerender } = render(
      <NewsCard triage={baseTriage} onFeedback={onFeedback} />,
    );

    expect(screen.getByTestId('glass-orb-loading')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.getByText(/Analyzing with Gemini/i)).toBeInTheDocument();

    const completed: NewsTriageRecord = {
      ...baseTriage,
      analysisStatus: 'complete',
      stageReached: 3,
      severity: 'CRITICAL',
      impactDirection: 'bearish',
      surpriseFactor: 'genuine_surprise',
      timeHorizon: 'intraday',
      confidence: 0.94,
      whyItMatters:
        'Founder-CEO governance review creates immediate key-man risk for NVDA.',
      modelUsed: 'gemini-2.5-flash-lite',
      dispatchedToDiscord: true,
    };

    rerender(<NewsCard triage={completed} onFeedback={onFeedback} />);

    expect(screen.queryByTestId('glass-orb-loading')).toBeNull();
    expect(screen.getByText('CRITICAL')).toBeInTheDocument();
    expect(screen.getByText('Bearish')).toBeInTheDocument();
    expect(screen.getByText('95% Match')).toBeInTheDocument();
    expect(screen.getByText('Genuine Surprise')).toBeInTheDocument();
    expect(
      screen.getByText(/immediate key-man risk for NVDA/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /False Alarm/i }));
    expect(onFeedback).toHaveBeenCalledWith('tr-1', 'false_alarm');
  });
});

describe('Smart Money UI Tables & Charts (SEC 8-K, Form 4 Insiders, 13F Funds — Zero Congress)', () => {
  const holdings: InstitutionalHolding[] = [
    {
      id: 'ih-1',
      fundId: 'berkshire-hathaway',
      fundName: 'Berkshire Hathaway',
      fundCik: '0001067983',
      symbol: 'AAPL',
      action: 'INCREASED',
      shares: 400_000_000,
      sharesChange: 12_000_000,
      sharesChangePct: 3.09,
      valueUsdThousands: 90_000_000,
      valueUsd: 90_000_000_000,
      portfolioPct: 28.4,
      reportPeriod: '2025-09-30',
      filingDate: '2025-11-14',
      filingType: '13F-HR',
    },
  ];

  it('renders InstitutionalTable with prominent 45-day lag notice and clickable fund link', () => {
    const onSelectFund = vi.fn();
    render(
      <InstitutionalTable
        holdings={holdings}
        lagNotice="SEC Form 13F filings are delayed up to 45 days after quarter-end."
        onSelectFund={onSelectFund}
      />,
    );

    expect(
      screen.getByText(
        /SEC Form 13F filings are delayed up to 45 days after quarter-end\./i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('INCREASED')).toBeInTheDocument();

    const fundLink = screen.getByRole('link', { name: /Berkshire Hathaway/i });
    expect(fundLink).toHaveAttribute(
      'href',
      '/smart-money/funds/berkshire-hathaway',
    );
    fireEvent.click(fundLink);
    expect(onSelectFund).toHaveBeenCalledWith('berkshire-hathaway');
  });

  it('renders Sec8kTable decoded items, InsiderTable Cluster Buy badge, and FundPortfolioChart', () => {
    const sec8k: Sec8kFilingEvent = {
      id: '0001045810-25-000101',
      symbol: 'NVDA',
      cik: '0001045810',
      companyName: 'NVIDIA Corporation',
      itemCodes: ['5.02'],
      itemLabels: ['Departure/Election of Directors or Principal Officers'],
      severity: 'CRITICAL',
      filingDate: '2025-10-28',
      acceptedAt: '2025-10-28T20:15:00Z',
      edgarUrl: 'https://www.sec.gov/Archives/edgar/data/1045810/0001.htm',
      summary: 'Officer governance disclosure.',
      provenance: 'live',
      asOf: '2025-10-28T20:15:00Z',
    };
    const insider: InsiderTrade = {
      id: 'in-1',
      symbol: 'NVDA',
      insiderName: 'Colette Kress',
      role: 'EVP & CFO',
      transactionType: 'BUY',
      shares: 15_000,
      priceUsd: 140,
      totalValueUsd: 2_100_000,
      transactionDate: '2025-10-25',
      filingDate: '2025-10-27',
      formType: 'Form 4',
      isNotable: true,
      isClusterBuy: true,
      notableReason: 'Cluster Insider Buy',
    };
    const fund: FundProfile = {
      id: 'berkshire-hathaway',
      name: 'Berkshire Hathaway',
      cik: '0001067983',
      manager: 'Warren Buffett',
      aumBillions: 315,
      strategy: 'Value Investing',
      description: 'Concentrated quality compounders.',
    };

    render(
      <div>
        <Sec8kTable events={[sec8k]} />
        <InsiderTable trades={[insider]} />
        <FundPortfolioChart fund={fund} holdings={holdings} />
      </div>,
    );

    expect(screen.getByText(/Item 5\.02/i)).toBeInTheDocument();
    expect(screen.getByText('Cluster Buy')).toBeInTheDocument();
    expect(
      screen.getByText(/Portfolio Concentration — Berkshire Hathaway/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Map/i }));
    expect(
      screen.getByRole('button', { name: /AAPL, 28\.40% of portfolio/i }),
    ).toBeInTheDocument();
  });
});

describe('V2 NewsPage, SmartMoneyPage, and FundProfilePage smoke tests', () => {
  const sampleFund: FundProfile = {
    id: 'berkshire-hathaway',
    name: 'Berkshire Hathaway',
    cik: '0001067983',
    manager: 'Warren Buffett',
    aumBillions: 315,
    strategy: 'Value Investing',
    description: 'Concentrated long-term compounders.',
    latestReportPeriod: '2025-09-30',
    latestFilingDate: '2025-11-14',
    lagNotice:
      'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
    provenance: 'live',
    asOf: '2025-11-14T20:00:00Z',
    holdings: [
      {
        id: 'ih-1',
        fundId: 'berkshire-hathaway',
        fundName: 'Berkshire Hathaway',
        fundCik: '0001067983',
        symbol: 'AAPL',
        action: 'HELD',
        shares: 300_000_000,
        sharesChange: 0,
        sharesChangePct: 0,
        valueUsdThousands: 68_000_000,
        valueUsd: 68_000_000_000,
        portfolioPct: 24.5,
        reportPeriod: '2025-09-30',
        filingDate: '2025-11-14',
        filingType: '13F-HR',
      },
    ],
  };

  function mockFetchRouter() {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      let payload: unknown = {};
      if (url.includes('/api/triage/feed')) {
        payload = {
          items: [
            {
              id: 'tr-page-1',
              clusterKey: 'cl-fed',
              articleId: 'art-page-1',
              headline: 'Markets Digest Fed Policy Minutes',
              source: 'Reuters',
              url: 'https://example.com/fed-minutes',
              analysisStatus: 'complete',
              stageReached: 3,
              localScore: 76,
              severity: 'HIGH',
              relevancyScore: 84,
              surpriseFactor: 'developing',
              timeHorizon: 'multi_day',
              sourceCount: 3,
              catalystType: 'macro_shock',
              impactDirection: 'bullish',
              confidence: 0.88,
              affectedTickers: ['AAPL'],
              matchedEntities: ['FOMC'],
              whyItMatters: 'Rate commentary shifted yields lower.',
              priceContext: null,
              modelUsed: 'gemini-2.5-flash-lite',
              dispatchedToDiscord: false,
              userFeedback: null,
              createdAt: new Date().toISOString(),
            },
          ],
          provenance: 'live',
          asOf: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } else if (url.includes('/api/news')) {
        payload = {
          clusters: [],
          provenance: 'live',
          asOf: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } else if (url.includes('/api/smart-money/funds/berkshire-hathaway')) {
        payload = sampleFund;
      } else if (url.includes('/api/smart-money/funds')) {
        payload = {
          funds: [sampleFund],
          lagNotice: sampleFund.lagNotice,
          provenance: 'live',
          asOf: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } else if (url.includes('/api/smart-money/8k')) {
        payload = {
          events: [],
          provenance: 'live',
          asOf: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } else if (url.includes('/api/smart-money/insiders')) {
        payload = {
          trades: [],
          provenance: 'live',
          asOf: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } else if (url.includes('/api/market/tickers')) {
        payload = {
          quotes: [],
          fx: {
            pair: 'USD/CAD',
            base: 'USD',
            quote: 'CAD',
            rate: 1.38,
            updatedAt: new Date().toISOString(),
            asOf: new Date().toISOString(),
            provenance: 'live',
            source: 'test',
            isStale: false,
          },
          provenance: 'live',
          asOf: new Date().toISOString(),
        };
      }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  }

  it('renders V2 NewsPage Critical Intelligence Radar with scored triage cards', async () => {
    mockFetchRouter();
    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/news']}>
          <NewsPage />
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText('Markets Digest Fed Policy Minutes'),
      ).toBeInTheDocument();
    });
  });

  it('renders V2 SmartMoneyPage (without Congress) and FundProfilePage with 45-day 13F lag notice', async () => {
    mockFetchRouter();
    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/smart-money?tab=FUNDS']}>
          <SmartMoneyPage />
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Berkshire Hathaway')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Congressional/i)).toBeNull();

    cleanup();
    mockFetchRouter();

    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/funds/berkshire-hathaway']}>
          <Routes>
            <Route path="/funds/:fundId" element={<FundProfilePage />} />
          </Routes>
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Portfolio Concentration — Berkshire Hathaway/i),
      ).toBeInTheDocument();
    });
    expect(
      screen.getAllByText(/delayed up to 45 days after quarter-end/i).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
