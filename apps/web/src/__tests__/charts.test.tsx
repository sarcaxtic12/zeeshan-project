import '@testing-library/jest-dom/vitest';
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ChartCatalystMarker,
  CompareResponse,
  HistoryResponse,
  InsiderTrade,
  Sec8kFilingEvent,
} from '@meridian/shared';
import { HistoricalChart } from '../components/charts/HistoricalChart';
import { InsiderTable } from '../components/smartMoney/InsiderTable';
import { Sec8kTable } from '../components/smartMoney/Sec8kTable';
import { clearApiCache } from '../lib/api';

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

    // Range pills present & clickable (AppPillSegmentedControl -> role="radio")
    for (const r of ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'MAX']) {
      expect(screen.getByRole('radio', { name: r })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('radio', { name: '5Y' }));
    expect(onRangeChange).toHaveBeenCalledWith('5Y');

    // Mode toggle (AppPillSegmentedControl -> role="radio")
    fireEvent.click(screen.getByRole('radio', { name: /Candlestick/i }));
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

describe('SEC Filings & Insider Tables (SEC 8-K, Form 4 Insiders)', () => {
  it('renders Sec8kTable decoded items and InsiderTable Cluster Buy badge', () => {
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

    render(
      <div>
        <Sec8kTable events={[sec8k]} />
        <InsiderTable trades={[insider]} />
      </div>,
    );

    expect(screen.getByText(/Item 5\.02/i)).toBeInTheDocument();
    expect(screen.getByText('Cluster Buy')).toBeInTheDocument();
  });
});
