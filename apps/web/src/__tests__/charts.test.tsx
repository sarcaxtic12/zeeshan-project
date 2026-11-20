import '@testing-library/jest-dom/vitest';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AnalystConsensus,
  CompareResponse,
  CongressTrade,
  FundProfile,
  HeatmapSector,
  HistoryResponse,
  InsiderTrade,
  InstitutionalHolding,
  LongTermBandPoint,
  NewsCluster,
  SentimentResponse,
  ShortTermTrajectory,
} from '@meridian/shared';
import { HistoricalChart } from '../components/charts/HistoricalChart';
import { LongTermProjectionChart } from '../components/charts/LongTermProjectionChart';
import { SectorHeatmap } from '../components/charts/SectorHeatmap';
import { SentimentPanel } from '../components/charts/SentimentPanel';
import { ShortTermTrajectoryChart } from '../components/charts/ShortTermTrajectoryChart';
import { NewsFeed } from '../components/news/NewsFeed';
import { CongressTable } from '../components/smartMoney/CongressTable';
import { FundPortfolioChart } from '../components/smartMoney/FundPortfolioChart';
import { InsiderTable } from '../components/smartMoney/InsiderTable';
import { InstitutionalTable } from '../components/smartMoney/InstitutionalTable';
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

const SAMPLE_HISTORY: HistoryResponse = {
  symbol: 'NVDA',
  range: '1Y',
  interval: '1d',
  currency: 'USD',
  fxRate: 1.38,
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
  updatedAt: '2025-11-01T20:00:00Z',
};

describe('HistoricalChart', () => {
  it('renders range pills, dual currency readout, drawdown badge, and handles range/mode toggles', () => {
    const onRangeChange = vi.fn();
    const onModeChange = vi.fn();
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
      />,
    );

    // Range pills present & clickable
    for (const r of ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX']) {
      expect(screen.getByRole('button', { name: r })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: '5Y' }));
    expect(onRangeChange).toHaveBeenCalledWith('5Y');

    // Mode toggle
    fireEvent.click(screen.getByRole('button', { name: /Candlestick/i }));
    expect(onModeChange).toHaveBeenCalledWith('candlestick');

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
      series: [
        {
          symbol: 'NVDA',
          name: 'NVIDIA Corp.',
          points: [
            { date: '2025-01-02', timestamp: 1735776000000, pctReturn: 0, closeUsd: 102 },
            { date: '2025-11-01', timestamp: 1761955200000, pctReturn: 39.22, closeUsd: 142 },
          ],
          totalReturnPct: 39.22,
        },
        {
          symbol: '^GSPC',
          name: 'S&P 500',
          isBenchmark: true,
          points: [
            { date: '2025-01-02', timestamp: 1735776000000, pctReturn: 0, closeUsd: 5800 },
            { date: '2025-11-01', timestamp: 1761955200000, pctReturn: 14.5, closeUsd: 6641 },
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
    fireEvent.click(screen.getByRole('button', { name: /Remove \^GSPC from comparison/i }));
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

    // Toggle overlays and transition back to loading to verify unconditional hooks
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

describe('ShortTermTrajectoryChart & LongTermProjectionChart', () => {
  const trajectory: ShortTermTrajectory = {
    symbol: 'NVDA',
    horizonDays: 5,
    direction: 'bullish',
    momentumScore: 0.68,
    expectedMovePct: 4.15,
    driversSummary: 'Strong datacenter demand and positive earnings revisions.',
    points: [
      {
        timestamp: '2025-11-01T16:00:00Z',
        label: 'Now',
        isHistorical: true,
        projectedPriceUsd: 142,
        projectedPriceCad: 195.96,
        lowerBandUsd: 142,
        upperBandUsd: 142,
        lowerBandCad: 195.96,
        upperBandCad: 195.96,
        confidence: 1,
      },
      {
        timestamp: '2025-11-04T16:00:00Z',
        label: '+2D',
        isHistorical: false,
        projectedPriceUsd: 145.5,
        projectedPriceCad: 200.79,
        lowerBandUsd: 140.0,
        upperBandUsd: 151.0,
        lowerBandCad: 193.2,
        upperBandCad: 208.38,
        confidence: 0.72,
      },
      {
        timestamp: '2025-11-07T16:00:00Z',
        label: '+5D',
        isHistorical: false,
        projectedPriceUsd: 147.9,
        projectedPriceCad: 204.1,
        lowerBandUsd: 138.5,
        upperBandUsd: 157.3,
        lowerBandCad: 191.13,
        upperBandCad: 217.07,
        confidence: 0.64,
      },
    ],
    catalysts: [
      {
        id: 'cat-1',
        date: '2025-11-04',
        label: 'Hyperscaler capex update',
        impactTag: 'Earnings',
        sentiment: 'bullish',
        sentimentScore: 0.74,
        articleId: 'art-99',
        articleTitle: 'Cloud Hyperscalers Raise AI Capex Guidance',
        articleUrl: 'https://example.com/art-99',
      },
    ],
  };

  it('renders ShortTermTrajectoryChart with forward label, catalyst trigger, and disclaimer', () => {
    const onSelectCatalyst = vi.fn();
    render(
      <ShortTermTrajectoryChart
        symbol="NVDA"
        trajectory={trajectory}
        primaryCurrency="USD"
        fxRate={1.38}
        disclaimer="Projections are estimates, not financial advice."
        onSelectCatalyst={onSelectCatalyst}
      />,
    );

    expect(
      screen.getByText(/Short-Term News & Momentum Trajectory — Forward Estimate/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Projections are estimates, not financial advice.'),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByText('Cloud Hyperscalers Raise AI Capex Guidance'),
    );
    expect(onSelectCatalyst).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cat-1', articleId: 'art-99' }),
    );
  });

  it('prevents X-axis label collision near the final Day 5 tick on dense ShortTermTrajectoryChart timelines', () => {
    const densePoints = Array.from({ length: 17 }, (_, i) => ({
      timestamp: new Date(1761955200000 + i * 8 * 3600_000).toISOString(),
      label:
        i === 0
          ? 'Now'
          : i === 15
            ? 'D4 +4h'
            : i === 16
              ? 'Day 5'
              : `D${Math.floor(i / 3)} +${(i % 3) * 8}h`,
      isHistorical: i === 0,
      projectedPriceUsd: 142 + i * 0.4,
      projectedPriceCad: (142 + i * 0.4) * 1.38,
      lowerBandUsd: 140 + i * 0.2,
      upperBandUsd: 144 + i * 0.6,
      lowerBandCad: (140 + i * 0.2) * 1.38,
      upperBandCad: (144 + i * 0.6) * 1.38,
      confidence: 0.75,
    }));

    render(
      <ShortTermTrajectoryChart
        symbol="NVDA"
        trajectory={{ ...trajectory, points: densePoints }}
        primaryCurrency="USD"
        fxRate={1.38}
        disclaimer="Projections are estimates, not financial advice."
      />,
    );

    expect(screen.getByText('Now')).toBeInTheDocument();
    expect(screen.getByText('Day 5')).toBeInTheDocument();
    // Index 15 ("D4 +4h") is within ~34px of "Day 5" at default container width and must be skipped
    expect(screen.queryByText('D4 +4h')).toBeNull();
  });

  it('renders LongTermProjectionChart P10/P50/P90 cones, analyst targets, and mandatory disclaimer', () => {
    const bands: LongTermBandPoint[] = [
      {
        date: '2026-02-01',
        monthsAhead: 3,
        p10Usd: 128,
        p50Usd: 150,
        p90Usd: 174,
        p10Cad: 176.64,
        p50Cad: 207,
        p90Cad: 240.12,
      },
      {
        date: '2026-05-01',
        monthsAhead: 6,
        p10Usd: 122,
        p50Usd: 160,
        p90Usd: 196,
        p10Cad: 168.36,
        p50Cad: 220.8,
        p90Cad: 270.48,
      },
      {
        date: '2026-11-01',
        monthsAhead: 12,
        p10Usd: 118,
        p50Usd: 175,
        p90Usd: 228,
        p10Cad: 162.84,
        p50Cad: 241.5,
        p90Cad: 314.64,
      },
    ];
    const consensus: AnalystConsensus = {
      symbol: 'NVDA',
      targetMeanUsd: 172,
      targetHighUsd: 215,
      targetLowUsd: 130,
      impliedUpsidePct: 21.1,
      buyCount: 38,
      holdCount: 5,
      sellCount: 1,
      totalAnalysts: 44,
      consensusLabel: 'Strong Buy',
      recentChanges: [
        {
          id: 'rc-1',
          firm: 'Morgan Stanley',
          action: 'Target Raised',
          ratingFrom: 'Overweight',
          ratingTo: 'Overweight',
          priceTargetUsd: 185,
          date: '2025-10-28',
        },
      ],
      updatedAt: '2025-11-01T12:00:00Z',
    };

    render(
      <LongTermProjectionChart
        symbol="NVDA"
        currentPriceUsd={142}
        bands={bands}
        analystConsensus={consensus}
        primaryCurrency="USD"
        fxRate={1.38}
        disclaimer="Projections are estimates, not financial advice."
      />,
    );

    expect(screen.getAllByText('P10').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('P50').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('P90').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/3M Model Cone/)).toBeInTheDocument();
    expect(screen.getByText(/6M Model Cone/)).toBeInTheDocument();
    expect(screen.getByText(/12M Model Cone/)).toBeInTheDocument();
    expect(screen.getByText(/Strong Buy \(44\)/)).toBeInTheDocument();
    expect(screen.getByText(/Morgan Stanley/)).toBeInTheDocument();
    expect(
      screen.getByText('Projections are estimates, not financial advice.'),
    ).toBeInTheDocument();
  });
});

describe('SentimentPanel & SectorHeatmap', () => {
  it('renders SentimentPanel gauge, breakdown, event reaction, and disclaimer', () => {
    const sentiment: SentimentResponse = {
      symbol: 'NVDA',
      overallScore: 0.62,
      overallLabel: 'bullish',
      confidence: 0.85,
      mentionCount24h: 4280,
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
      disclaimer: 'Projections are estimates, not financial advice.',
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
      screen.getByText('Projections are estimates, not financial advice.'),
    ).toBeInTheDocument();
  });

  it('renders SectorHeatmap tiles and triggers onSelectTicker', () => {
    const sectors: HeatmapSector[] = [
      {
        sector: 'Technology',
        totalMarketCapBillions: 6000,
        avgChangePct: 2.15,
        stocks: [
          {
            symbol: 'NVDA',
            name: 'NVIDIA Corp.',
            sector: 'Technology',
            priceUsd: 142,
            priceCad: 195.96,
            changePct: 3.45,
            marketCapBillions: 3500,
          },
          {
            symbol: 'AAPL',
            name: 'Apple Inc.',
            sector: 'Technology',
            priceUsd: 225,
            priceCad: 310.5,
            changePct: -0.82,
            marketCapBillions: 2500,
          },
        ],
      },
    ];

    const onSelectTicker = vi.fn();
    render(
      <SectorHeatmap
        sectors={sectors}
        primaryCurrency="USD"
        onSelectTicker={onSelectTicker}
      />,
    );

    const nvdaTile = screen.getByRole('button', { name: /NVDA, NVIDIA Corp/i });
    fireEvent.click(nvdaTile);
    expect(onSelectTicker).toHaveBeenCalledWith('NVDA');
    expect(screen.getByText(/▼ -0\.82%/)).toBeInTheDocument();
  });

  it('adds full sector & stock title tooltips and avoids clipping percentage text on small tiles', () => {
    const sectors: HeatmapSector[] = [
      {
        sector: 'Communication Services',
        totalMarketCapBillions: 5000,
        avgChangePct: -1.25,
        stocks: [
          {
            symbol: 'META',
            name: 'Meta Platforms',
            sector: 'Communication Services',
            priceUsd: 590,
            priceCad: 814.2,
            changePct: 1.4,
            marketCapBillions: 4850,
          },
          {
            symbol: 'AMD',
            name: 'Advanced Micro Devices',
            sector: 'Communication Services',
            priceUsd: 120,
            priceCad: 165.6,
            changePct: -11.42,
            marketCapBillions: 150,
          },
        ],
      },
    ];

    render(
      <SectorHeatmap
        sectors={sectors}
        primaryCurrency="USD"
        onSelectTicker={vi.fn()}
      />,
    );

    const amdTile = screen.getByRole('button', { name: /AMD, Advanced Micro Devices/i });
    expect(amdTile).toHaveAttribute('title', expect.stringContaining('AMD'));
    expect(amdTile).toHaveAttribute('title', expect.stringContaining('-11.42%'));
    // Small tile (~3% area) should not render a clipped percentage string
    expect(screen.queryByText(/-11\.42%/)).toBeNull();
  });
});

describe('NewsFeed & NewsCard', () => {
  const cluster: NewsCluster = {
    clusterId: 'cl-1',
    representativeArticle: {
      id: 'art-1',
      title: 'NVIDIA Unveils Next-Gen Rubin Architecture Roadmap',
      snippet: 'CEO detailed new rack-scale architecture for next-generation AI clusters.',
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

    // Sticky "N new stories — Tap to load" pill
    const newStoriesBtn = screen.getByRole('button', {
      name: /3 new stories — Tap to load/i,
    });
    expect(newStoriesBtn).toBeInTheDocument();
    fireEvent.click(newStoriesBtn);
    expect(onLoadPendingNew).toHaveBeenCalledTimes(1);

    // Cluster badge & expandable source credits
    const clusterBadge = screen.getByRole('button', {
      name: /Reported by 4 sources/i,
    });
    expect(clusterBadge).toBeInTheDocument();
    fireEvent.click(clusterBadge);

    expect(screen.getByText(/Outlet Coverage/i)).toBeInTheDocument();
    const cnbcLink = screen.getByRole('link', { name: /CNBC/i });
    expect(cnbcLink).toHaveAttribute('href', 'https://cnbc.com/nvda-rubin');
  });
});

describe('Smart Money UI Tables & Charts', () => {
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

  it('renders InsiderTable notable cluster badge, CongressTable dates, and FundPortfolioChart', () => {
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
      notableReason: 'Cluster Insider Buy',
    };
    const congress: CongressTrade = {
      id: 'cg-1',
      politician: 'Jane Doe',
      chamber: 'Senate',
      party: 'D',
      state: 'CA',
      symbol: 'NVDA',
      transactionType: 'PURCHASE',
      amountRange: '$100,001 - $250,000',
      amountMinUsd: 100_001,
      amountMaxUsd: 250_000,
      tradeDate: '2025-10-01',
      disclosureDate: '2025-10-19',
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
        <InsiderTable trades={[insider]} />
        <CongressTable trades={[congress]} />
        <FundPortfolioChart fund={fund} holdings={holdings} />
      </div>,
    );

    expect(screen.getByText('Cluster Insider Buy')).toBeInTheDocument();
    expect(screen.getByText('Senate')).toBeInTheDocument();
    expect(screen.getByText('$100,001 - $250,000')).toBeInTheDocument();
    expect(screen.getByText(/Portfolio Concentration — Berkshire Hathaway/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Treemap/i }));
    expect(
      screen.getByRole('button', { name: /AAPL, 28\.40% of portfolio/i }),
    ).toBeInTheDocument();
  });
});

describe('NewsPage, SmartMoneyPage, and FundProfilePage smoke tests', () => {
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
    lagNotice: 'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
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
      if (url.includes('/api/news')) {
        payload = {
          clusters: [
            {
              clusterId: 'cl-page-1',
              representativeArticle: {
                id: 'art-page-1',
                title: 'Markets Digest Fed Policy Minutes',
                snippet: 'Equities rallied following policy commentary.',
                url: 'https://example.com/fed-minutes',
                source: 'Reuters',
                publishedAt: new Date().toISOString(),
                tickers: ['AAPL'],
                sentiment: 'bullish',
                sentimentScore: 0.45,
                sentimentConfidence: 0.85,
                impactTag: 'Macro',
              },
              sourcesCount: 2,
              sources: ['Reuters', 'CNBC'],
              articles: [],
              tickers: ['AAPL'],
              sentiment: 'bullish',
              sentimentScore: 0.45,
              sentimentConfidence: 0.85,
              impactTag: 'Macro',
              latestPublishedAt: new Date().toISOString(),
            },
          ],
          total: 1,
          updatedAt: new Date().toISOString(),
        };
      } else if (url.includes('/api/smart-money/funds/berkshire-hathaway')) {
        payload = sampleFund;
      } else if (url.includes('/api/smart-money/funds')) {
        payload = { funds: [sampleFund] };
      } else if (url.includes('/api/smart-money/insiders')) {
        payload = { trades: [] };
      } else if (url.includes('/api/smart-money/congress')) {
        payload = { trades: [] };
      } else if (url.includes('/api/smart-money/alerts')) {
        payload = { alerts: [] };
      } else if (url.includes('/api/market/tickers')) {
        payload = { quotes: [], fx: { pair: 'USD/CAD', base: 'USD', quote: 'CAD', rate: 1.38, updatedAt: new Date().toISOString(), source: 'test', isStale: false } };
      }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  }

  it('renders NewsPage with summary bar and news clusters', async () => {
    mockFetchRouter();
    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/news']}>
          <NewsPage />
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    expect(screen.getByText(/Live Market News Terminal/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getByText('Markets Digest Fed Policy Minutes'),
      ).toBeInTheDocument();
    });
  });

  it('renders SmartMoneyPage and FundProfilePage with 45-day 13F lag notice', async () => {
    mockFetchRouter();
    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/smart-money']}>
          <SmartMoneyPage />
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    expect(screen.getByText(/Smart Money Intelligence/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Berkshire Hathaway')).toBeInTheDocument();
    });

    cleanup();
    mockFetchRouter();

    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/smart-money/funds/berkshire-hathaway']}>
          <Routes>
            <Route
              path="/smart-money/funds/:fundId"
              element={<FundProfilePage />}
            />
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

  it('shows transparent "shown: N of total" label on NewsPage when total exceeds loaded clusters', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/news')) {
        return new Response(
          JSON.stringify({
            clusters: [
              {
                clusterId: 'cl-page-1',
                representativeArticle: {
                  id: 'art-page-1',
                  title: 'Semi Stocks Lead Broad Rally',
                  snippet: 'AI hardware orders lifted semiconductor benchmarks.',
                  url: 'https://example.com/semi',
                  source: 'Reuters',
                  publishedAt: new Date().toISOString(),
                  tickers: ['NVDA'],
                  sentiment: 'bullish',
                  sentimentScore: 0.55,
                  sentimentConfidence: 0.88,
                  impactTag: 'Product',
                },
                sourcesCount: 1,
                sources: ['Reuters'],
                articles: [],
                tickers: ['NVDA'],
                sentiment: 'bullish',
                sentimentScore: 0.55,
                sentimentConfidence: 0.88,
                impactTag: 'Product',
                latestPublishedAt: new Date().toISOString(),
              },
            ],
            total: 245,
            updatedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/news']}>
          <NewsPage />
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText('Sentiment Distribution (shown: 1 of 245)'),
      ).toBeInTheDocument();
    });
  });

  it('formats mega-fund AUM as $X.XXT and deduplicates duplicate 13F holdings on FundProfilePage', async () => {
    const megaFund: FundProfile = {
      id: 'blackrock',
      name: 'BlackRock Inc.',
      cik: '0001364742',
      manager: 'Larry Fink',
      aumBillions: 5310,
      strategy: 'Index & Active Institutional',
      description: 'Global asset manager.',
      latestReportPeriod: '2026-09-30',
      latestFilingDate: '2026-11-15',
      lagNotice: 'SEC Form 13F filings are delayed up to 45 days after quarter-end.',
      holdings: [
        {
          id: 'ih-old',
          fundId: 'blackrock',
          fundName: 'BlackRock Inc.',
          fundCik: '0001364742',
          symbol: 'AAPL',
          action: 'HELD',
          shares: 200_000_000,
          sharesChange: 0,
          sharesChangePct: 0,
          valueUsdThousands: 45_000_000,
          valueUsd: 45_000_000_000,
          portfolioPct: 10.0,
          reportPeriod: '2026-09-30',
          filingDate: '2026-11-13',
          filingType: '13F-HR',
        },
        {
          id: 'ih-new',
          fundId: 'blackrock',
          fundName: 'BlackRock Inc.',
          fundCik: '0001364742',
          symbol: 'AAPL',
          action: 'INCREASED',
          shares: 300_000_000,
          sharesChange: 100_000_000,
          sharesChangePct: 50.0,
          valueUsdThousands: 68_000_000,
          valueUsd: 68_000_000_000,
          portfolioPct: 24.5,
          reportPeriod: '2026-09-30',
          filingDate: '2026-11-15',
          filingType: '13F-HR',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      let payload: unknown = {};
      if (url.includes('/api/smart-money/funds/blackrock')) {
        payload = megaFund;
      } else if (url.includes('/api/smart-money/funds')) {
        payload = { funds: [megaFund] };
      } else if (url.includes('/api/smart-money/insiders')) {
        payload = { trades: [] };
      } else if (url.includes('/api/smart-money/congress')) {
        payload = { trades: [] };
      } else if (url.includes('/api/smart-money/alerts')) {
        payload = { alerts: [] };
      } else if (url.includes('/api/news')) {
        payload = { clusters: [], total: 0, updatedAt: new Date().toISOString() };
      } else if (url.includes('/api/market/tickers')) {
        payload = {
          quotes: [],
          fx: {
            pair: 'USD/CAD',
            base: 'USD',
            quote: 'CAD',
            rate: 1.38,
            updatedAt: new Date().toISOString(),
            source: 'test',
            isStale: false,
          },
        };
      }
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/smart-money']}>
          <SmartMoneyPage />
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('$5.31T AUM')).toBeInTheDocument();
    });

    cleanup();

    render(
      <ScreenContextProvider>
        <MemoryRouter initialEntries={['/smart-money/funds/blackrock']}>
          <Routes>
            <Route
              path="/smart-money/funds/:fundId"
              element={<FundProfilePage />}
            />
          </Routes>
        </MemoryRouter>
      </ScreenContextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('$5.31T')).toBeInTheDocument();
    });
    // Only the latest filing (24.50%) should remain after deduplication
    expect(screen.getAllByText('24.50%').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('10.00%')).toBeNull();
  });
});
