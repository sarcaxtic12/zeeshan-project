// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BubbleMarketMap,
  GlassBadge,
  GlassButton,
  GlassOrb,
  GlassPillDock,
  GlassSegmentedPill,
  GlassSheet,
  GlassVessel,
  computePackedBubbles,
  type BubbleMarketItem,
} from '../components/glass';
import { resetAuthForTests, seedAuthForTests } from '../hooks/useAuth';
import { AccessStatusPage } from '../pages/AccessStatusPage';
import { LoginPage } from '../pages/LoginPage';
import { UnlockPage } from '../pages/UnlockPage';

const SAMPLE_MARKET_BUBBLES: BubbleMarketItem[] = [
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    sector: 'Technology',
    marketCapBillions: 3420,
    priceUsd: 141.8,
    priceCad: 195.68,
    changePct: 3.15,
    isWatchlist: true,
    isPortfolio: true,
    provenance: 'live',
  },
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    sector: 'Technology',
    marketCapBillions: 3380,
    priceUsd: 228.4,
    priceCad: 315.19,
    changePct: 0.85,
    isWatchlist: true,
    provenance: 'live',
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corporation',
    sector: 'Technology',
    marketCapBillions: 3120,
    priceUsd: 425.1,
    priceCad: 586.64,
    changePct: -0.45,
    isWatchlist: true,
    provenance: 'live',
  },
  {
    symbol: 'AMZN',
    name: 'Amazon.com, Inc.',
    sector: 'Consumer Discretionary',
    marketCapBillions: 2150,
    priceUsd: 208.3,
    priceCad: 287.45,
    changePct: 1.62,
    isWatchlist: false,
    provenance: 'live',
  },
  {
    symbol: 'GOOGL',
    name: 'Alphabet Inc.',
    sector: 'Communication Services',
    marketCapBillions: 2190,
    priceUsd: 179.5,
    priceCad: 247.71,
    changePct: -1.18,
    isWatchlist: false,
    provenance: 'live',
  },
  {
    symbol: 'META',
    name: 'Meta Platforms, Inc.',
    sector: 'Communication Services',
    marketCapBillions: 1480,
    priceUsd: 589.0,
    priceCad: 812.82,
    changePct: 2.04,
    isWatchlist: true,
    provenance: 'live',
  },
  {
    symbol: 'TSLA',
    name: 'Tesla, Inc.',
    sector: 'Consumer Discretionary',
    marketCapBillions: 1050,
    priceUsd: 332.0,
    priceCad: 458.16,
    changePct: -2.74,
    isWatchlist: true,
    provenance: 'live',
  },
  {
    symbol: 'AVGO',
    name: 'Broadcom Inc.',
    sector: 'Technology',
    marketCapBillions: 820,
    priceUsd: 176.2,
    priceCad: 243.16,
    changePct: 1.12,
    isWatchlist: false,
    provenance: 'live',
  },
  {
    symbol: 'BRK-B',
    name: 'Berkshire Hathaway Inc.',
    sector: 'Financials',
    marketCapBillions: 1010,
    priceUsd: 468.9,
    priceCad: 647.08,
    changePct: 0.04,
    isWatchlist: false,
    provenance: 'live',
  },
  {
    symbol: 'JPM',
    name: 'JPMorgan Chase & Co.',
    sector: 'Financials',
    marketCapBillions: 690,
    priceUsd: 242.1,
    priceCad: 334.1,
    changePct: 0.92,
    isWatchlist: false,
    provenance: 'live',
  },
  {
    symbol: 'LLY',
    name: 'Eli Lilly and Company',
    sector: 'Healthcare',
    marketCapBillions: 740,
    priceUsd: 785.0,
    priceCad: 1083.3,
    changePct: -1.42,
    isWatchlist: false,
    provenance: 'live',
  },
  {
    symbol: 'AMD',
    name: 'Advanced Micro Devices, Inc.',
    sector: 'Technology',
    marketCapBillions: 230,
    priceUsd: 139.4,
    priceCad: 192.37,
    changePct: 2.55,
    isWatchlist: true,
    provenance: 'live',
  },
];

describe('Meridian Flat 2D Pill UI & BubbleMarketMap', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.();
    } catch {
      // ignore when node --no-experimental-webstorage is not active
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe('BubbleMarketMap Deterministic Circle-Packing', () => {
    it('packs circles deterministically with zero overlaps across All, Watchlist, and Sector modes', () => {
      const modes = ['all', 'watchlist', 'sector'] as const;

      for (const mode of modes) {
        const runA = computePackedBubbles(SAMPLE_MARKET_BUBBLES, {
          width: 880,
          height: 500,
          mode,
        });
        const runB = computePackedBubbles(SAMPLE_MARKET_BUBBLES, {
          width: 880,
          height: 500,
          mode,
        });

        // 1. Strict determinism
        expect(runA).toEqual(runB);
        expect(runA.length).toBe(SAMPLE_MARKET_BUBBLES.length);

        // 2. Square-root market cap radius hierarchy: NVDA ($3420B) > AMD ($230B)
        const nvda = runA.find((n) => n.item.symbol === 'NVDA')!;
        const amd = runA.find((n) => n.item.symbol === 'AMD')!;
        expect(nvda.radius).toBeGreaterThan(amd.radius);
        expect(amd.radius).toBeGreaterThanOrEqual(20);

        // 3. Pairwise non-overlap invariant for every single bubble pair
        for (let i = 0; i < runA.length; i++) {
          for (let j = i + 1; j < runA.length; j++) {
            const a = runA[i];
            const b = runA[j];
            const centerDist = Math.hypot(a.x - b.x, a.y - b.y);
            const minAllowed = a.radius + b.radius - 0.5;
            expect(centerDist).toBeGreaterThanOrEqual(minAllowed);
          }
        }
      }
    });

    it('renders BubbleMarketMap, switches All / Watchlist / Sector modes, and handles hover & selection', () => {
      const onSelect = vi.fn();
      const onModeChange = vi.fn();

      const { container } = render(
        <BubbleMarketMap
          items={SAMPLE_MARKET_BUBBLES}
          onSelect={onSelect}
          onModeChange={onModeChange}
          primaryCurrency="USD"
          fxRate={1.38}
        />,
      );

      expect(screen.getByTestId('bubble-market-map')).toBeInTheDocument();
      const nvdaBubble = screen.getByTestId('market-bubble-NVDA');
      expect(nvdaBubble).toHaveTextContent('NVDA');

      // Hover NVDA -> reveals floating inspection pill
      fireEvent.mouseEnter(nvdaBubble);
      expect(screen.getByTestId('bubble-hover-pill')).toHaveTextContent(
        'NVIDIA Corporation',
      );

      // Click NVDA -> invokes onSelect with item
      fireEvent.click(nvdaBubble);
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect.mock.calls[0][0].symbol).toBe('NVDA');

      // Switch to Watchlist mode -> filters out non-watchlist items like AMZN
      fireEvent.click(screen.getByRole('tab', { name: 'Watchlist' }));
      expect(onModeChange).toHaveBeenCalledWith('watchlist');
      expect(screen.getByTestId('market-bubble-NVDA')).toBeInTheDocument();
      expect(screen.queryByTestId('market-bubble-AMZN')).toBeNull();

      // Switch to Sector mode -> renders sector summary badges
      fireEvent.click(screen.getByRole('tab', { name: 'Sector' }));
      expect(onModeChange).toHaveBeenCalledWith('sector');
      expect(
        screen.getByTestId('bubble-map-sector-legend'),
      ).toHaveTextContent('Technology');

      // Verify strict Layer 1 vs Layer 2 boundary on Content Layer
      expect(container.querySelector('.lg-droplet')).toBeNull();
      expect(container.querySelector('.lg-specular-layer')).toBeNull();
      expect(container.querySelector('.lg-specular-rim')).toBeNull();
      const contentCards = container.querySelectorAll('[data-layer="content"]');
      contentCards.forEach((node) => {
        expect(node.outerHTML).not.toContain('backdrop-blur');
        expect(node.outerHTML).not.toContain('backdrop-filter');
      });
      expect(container.innerHTML).not.toContain('backdrop-blur');
    });
  });

  describe('Flat 2D Pill Primitives', () => {
    it('renders GlassVessel readingWell, GlassOrb progress & loading spinner, GlassPillDock, GlassSegmentedPill, GlassSheet, GlassBadge, and GlassButton with zero legacy glass classes', () => {
      const onDockSelect = vi.fn();
      const onSegmentChange = vi.fn();
      const onButtonClick = vi.fn();
      const onSheetClose = vi.fn();

      const { container } = render(
        <div>
          <GlassPillDock
            items={[
              { id: 'overview', label: 'Overview', badgeCount: 2 },
              {
                id: 'radar',
                label: 'Critical Radar',
                badgeCount: 5,
                badgeTone: 'loss',
              },
            ]}
            activeId="overview"
            onSelect={onDockSelect}
          />
          <GlassVessel readingWell header={<span>Chart Header</span>}>
            <div>Crisp Chart Plot</div>
          </GlassVessel>
          <GlassOrb
            label="94%"
            sublabel="Quota"
            progress={94}
            tone="gain"
            pulseBead="gain"
          />
          <GlassOrb loading loadingLabel="Analyzing NVDA 8-K with Gemini..." />
          <GlassSegmentedPill
            options={[
              { value: '1D', label: '1D' },
              { value: '1W', label: '1W' },
              { value: '1Y', label: '1Y' },
            ]}
            value="1D"
            onChange={onSegmentChange}
          />
          <GlassBadge variant="severity" value="CRITICAL" />
          <GlassBadge variant="relevancy" value={94} />
          <GlassBadge variant="surprise" value="genuine_surprise" />
          <GlassBadge variant="provenance" value="live" />
          <GlassBadge variant="entity" value="Jensen Huang → NVDA" />
          <GlassButton variant="primary" onClick={onButtonClick}>
            Run Triage
          </GlassButton>
          <GlassButton variant="glass" loading>
            Loading Triage
          </GlassButton>
          <GlassSheet isOpen title="Gemini Catalyst Lens" onClose={onSheetClose}>
            <p>Sheet body content</p>
          </GlassSheet>
        </div>,
      );

      // Verify Calm Reading Well inside GlassVessel
      expect(screen.getByTestId('calm-reading-well')).toHaveTextContent(
        'Crisp Chart Plot',
      );

      // Verify GlassOrb progress & loading spinner
      expect(screen.getByTestId('glass-orb')).toHaveTextContent('94%');
      expect(screen.getByTestId('glass-orb-pulse-bead')).toBeInTheDocument();
      expect(screen.getByTestId('glass-orb-loading')).toHaveAttribute(
        'aria-busy',
        'true',
      );

      // Verify GlassPillDock active pill & click
      const topTrack = screen.getByTestId('glass-dock-track-top');
      const overviewBtn = within(topTrack).getByRole('button', {
        name: /Overview/i,
      });
      const radarBtn = within(topTrack).getByRole('button', {
        name: /Critical Radar/i,
      });
      expect(overviewBtn).toHaveAttribute('aria-current', 'page');
      expect(radarBtn).not.toHaveAttribute('aria-current');
      fireEvent.click(radarBtn);
      expect(onDockSelect).toHaveBeenCalledTimes(1);
      expect(onDockSelect.mock.calls[0][0]).toBe('radar');

      // Verify GlassSegmentedPill tab selection & keyboard navigation
      const tab1D = screen.getByRole('tab', { name: '1D' });
      const tab1W = screen.getByRole('tab', { name: '1W' });
      const tab1Y = screen.getByRole('tab', { name: '1Y' });
      expect(tab1D).toHaveAttribute('aria-selected', 'true');
      expect(tab1W).toHaveAttribute('aria-selected', 'false');

      fireEvent.click(tab1Y);
      expect(onSegmentChange).toHaveBeenCalledWith('1Y');

      fireEvent.keyDown(tab1D, { key: 'ArrowRight' });
      expect(onSegmentChange).toHaveBeenCalledWith('1W');

      fireEvent.keyDown(tab1D, { key: 'ArrowLeft' });
      expect(onSegmentChange).toHaveBeenCalledWith('1Y');

      // Verify semantic badges
      expect(screen.getByText('CRITICAL')).toBeInTheDocument();
      expect(screen.getByText('94% Match')).toBeInTheDocument();
      expect(screen.getByText('Genuine Surprise')).toBeInTheDocument();
      expect(screen.getByText('Live')).toBeInTheDocument();
      expect(screen.getByText('Jensen Huang → NVDA')).toBeInTheDocument();

      // Verify GlassButton click & loading state
      const runBtn = screen.getByRole('button', { name: 'Run Triage' });
      fireEvent.click(runBtn);
      expect(onButtonClick).toHaveBeenCalledTimes(1);
      const loadingBtn = screen.getByRole('button', { name: 'Loading Triage' });
      expect(loadingBtn).toBeDisabled();
      expect(loadingBtn).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByTestId('glass-button-spinner')).toBeInTheDocument();

      // Verify GlassSheet Escape key close
      expect(screen.getByTestId('glass-sheet')).toHaveTextContent(
        'Gemini Catalyst Lens',
      );
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onSheetClose).toHaveBeenCalledTimes(1);

      // Verify NO legacy liquid glass or backdrop-blur classes are rendered anywhere
      expect(container.querySelector('.lg-droplet')).toBeNull();
      expect(container.querySelector('.lg-specular-layer')).toBeNull();
      expect(container.querySelector('.lg-specular-rim')).toBeNull();
      expect(container.innerHTML).not.toContain('backdrop-blur');
      expect(document.body.querySelector('.lg-droplet')).toBeNull();
      expect(document.body.querySelector('.lg-specular-layer')).toBeNull();
      expect(document.body.querySelector('.lg-specular-rim')).toBeNull();
      expect(document.body.innerHTML).not.toContain('backdrop-blur');
    });

    it('renders UnlockPage, LoginPage, and AccessStatusPage strictly as Flat 2D Pill UI with zero blur or glass classes', () => {
      resetAuthForTests();
      const { container, rerender } = render(<UnlockPage />);
      expect(container.innerHTML).not.toContain('backdrop-blur');
      expect(container.innerHTML).not.toContain('backdrop-filter');
      expect(container.querySelector('.lg-droplet')).toBeNull();
      expect(container.querySelector('.lg-specular-layer')).toBeNull();
      expect(container.querySelector('.lg-specular-rim')).toBeNull();

      rerender(<LoginPage />);
      expect(container.innerHTML).not.toContain('backdrop-blur');
      expect(container.innerHTML).not.toContain('backdrop-filter');
      expect(container.querySelector('.lg-droplet')).toBeNull();

      seedAuthForTests({
        id: 'usr_waitlist_1',
        username: 'waitlist_user',
        role: 'user',
        status: 'pending',
        createdAt: '2026-11-28T00:00:00.000Z',
        lastLoginAt: '2026-11-28T00:00:00.000Z',
      });
      rerender(<AccessStatusPage />);
      expect(container.innerHTML).not.toContain('backdrop-blur');
      expect(container.innerHTML).not.toContain('backdrop-filter');
      expect(container.querySelector('.lg-droplet')).toBeNull();
      resetAuthForTests();
    });
  });
});
