// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AmbientMistCanvas,
  GlassFilterDefs,
  LiquidGlassEngine,
  QualityTierController,
  SPRING_PRESETS,
  computeDropletDeformation,
  computeFresnelEdgeOpacity,
  computeSurfaceOptics,
  contrastRatio,
  createSpringState,
  getDampingRatio,
  liquidGlassEngine,
  qualityTierController,
  resolveGlassContrast,
  simulateSpring,
  stepSpring,
} from '../engine/liquidGlass';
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

function mockMatchMedia(prefersReducedMotion = false) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion')
        ? prefersReducedMotion
        : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('Meridian V2 — Custom Native Liquid Glass Mini-Engine & Organic Glass UI', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.();
    } catch {
      // ignore when node --no-experimental-webstorage is not active
    }
    mockMatchMedia(false);
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    qualityTierController.resetForTests({
      preference: 'auto',
      prefersReducedMotion: false,
      initialAutoTier: 'ultra',
    });
    liquidGlassEngine.resetForTests();
  });

  afterEach(() => {
    cleanup();
    liquidGlassEngine.resetForTests();
    vi.restoreAllMocks();
  });

  describe('Damped Harmonic Oscillator (spring.ts)', () => {
    it('converges all 4 presets (droplet, vessel, snappy, sheet) to exact target and settles cleanly', () => {
      const presets = ['droplet', 'vessel', 'snappy', 'sheet'] as const;

      for (const preset of presets) {
        expect(SPRING_PRESETS[preset]).toBeDefined();
        const trajectory = simulateSpring(0, 100, preset, 1.5, 1 / 60);
        const finalState = trajectory[trajectory.length - 1];

        expect(finalState.settled).toBe(true);
        expect(finalState.position).toBe(100);
        expect(finalState.velocity).toBe(0);
      }
    });

    it('produces underdamped liquid overshoot for droplet preset before settling at target', () => {
      const zeta = getDampingRatio('droplet');
      expect(zeta).toBeLessThan(1);

      const frames = simulateSpring(0, 100, 'droplet', 1.2, 1 / 120);
      const maxPosition = Math.max(...frames.map((f) => f.position));

      // Underdamped oscillator must overshoot 100 before settling back to 100
      expect(maxPosition).toBeGreaterThan(101.5);
      const last = frames[frames.length - 1];
      expect(last.settled).toBe(true);
      expect(last.position).toBe(100);
      expect(last.velocity).toBe(0);
    });

    it('remains numerically stable via RK4 sub-stepping even under large frame dt spikes', () => {
      let state = createSpringState(0, 250);
      state = stepSpring(state, 'snappy', 0.25); // 250ms lag spike
      expect(Number.isFinite(state.position)).toBe(true);
      expect(Number.isFinite(state.velocity)).toBe(true);

      for (let i = 0; i < 60; i++) {
        state = stepSpring(state, 'snappy', 1 / 60);
      }
      expect(state.settled).toBe(true);
      expect(state.position).toBe(250);
    });
  });

  describe('LiquidGlassEngine Auto-Sleep & Batched DOM Optics (engine.ts & optics.ts)', () => {
    it('schedules rAF while springs move and auto-sleeps with zero rAF callbacks once settled', () => {
      const rafCallbacks: FrameRequestCallback[] = [];
      const rafSpy = vi
        .spyOn(window, 'requestAnimationFrame')
        .mockImplementation((cb: FrameRequestCallback) => {
          rafCallbacks.push(cb);
          return rafCallbacks.length;
        });

      const engine = new LiquidGlassEngine();
      let latestPos = 0;
      const handle = engine.registerSpring(
        'test-pill',
        0,
        'snappy',
        (state) => {
          latestPos = state.position;
        },
      );

      // Initially settled -> engine is sleeping
      expect(engine.isSleeping()).toBe(true);
      expect(rafSpy).not.toHaveBeenCalled();

      // Trigger target motion -> wakes engine and schedules exactly 1 rAF
      handle.setTarget(120);
      expect(engine.isSleeping()).toBe(false);
      expect(rafSpy).toHaveBeenCalledTimes(1);

      // Step frames until spring settles
      let now = 16.67;
      let safetyCount = 0;
      while (!engine.isSleeping() && safetyCount < 180) {
        const nextCb = rafCallbacks.shift();
        expect(nextCb).toBeDefined();
        nextCb!(now);
        now += 16.67;
        safetyCount += 1;
      }

      expect(engine.isSleeping()).toBe(true);
      expect(latestPos).toBe(120);
      expect(rafCallbacks.length).toBe(0);

      // Verify zero additional rAF calls are scheduled after settle
      const callsAtSettle = rafSpy.mock.calls.length;
      handle.setTarget(120); // same target -> no-op
      expect(rafSpy.mock.calls.length).toBe(callsAtSettle);

      engine.resetForTests();
    });

    it('immediately pauses rAF loop when document.hidden === true and schedules zero callbacks while hidden', () => {
      let pendingRafId: number | null = null;
      const rafSpy = vi
        .spyOn(window, 'requestAnimationFrame')
        .mockImplementation(() => {
          pendingRafId = 42;
          return 42;
        });
      const cancelSpy = vi
        .spyOn(window, 'cancelAnimationFrame')
        .mockImplementation(() => {
          pendingRafId = null;
        });

      const engine = new LiquidGlassEngine();
      const handle = engine.registerSpring('orb-scale', 1, 'droplet', () => {});

      handle.setTarget(1.25);
      expect(engine.isSleeping()).toBe(false);
      expect(rafSpy).toHaveBeenCalledTimes(1);

      // Simulate tab hidden
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(cancelSpy).toHaveBeenCalledWith(42);
      expect(pendingRafId).toBeNull();
      expect(engine.isSleeping()).toBe(true);

      // Calling wake() or setTarget() while hidden must NOT schedule rAF
      const callsWhileHidden = rafSpy.mock.calls.length;
      handle.setTarget(1.5);
      engine.wake();
      expect(rafSpy.mock.calls.length).toBe(callsWhileHidden);
      expect(engine.isSleeping()).toBe(true);

      // Tab becomes visible again -> resumes pending spring work
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => false,
      });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(engine.isSleeping()).toBe(false);
      expect(rafSpy.mock.calls.length).toBe(callsWhileHidden + 1);

      engine.resetForTests();
    });

    it('computes Fresnel specular optics, bounded <=3px orb magnetism, and droplet squash-stretch', () => {
      const rect = { left: 100, top: 100, width: 80, height: 80 };
      const pointer = {
        x: 165,
        y: 120,
        smoothX: 165,
        smoothY: 120,
        vx: 900,
        vy: 120,
        speed: 908,
        active: true,
        pointerType: 'mouse' as const,
        scrollY: 0,
        scrollVelocity: 0,
        viewportWidth: 1280,
        viewportHeight: 800,
      };

      const optics = computeSurfaceOptics(rect, pointer, {
        magnetismPx: 5, // even if caller passes 5, optics clamps <= 3px!
        maxTiltDeg: 2,
      });

      expect(optics.px).toBeGreaterThan(0.5);
      expect(optics.highlightAlpha).toBeGreaterThan(0.22);
      expect(optics.rimAngleDeg).toBeGreaterThanOrEqual(0);
      expect(optics.rimAngleDeg).toBeLessThan(360);
      expect(Math.hypot(optics.magnetX, optics.magnetY)).toBeLessThanOrEqual(
        3.001,
      );

      const deform = computeDropletDeformation(900, 50);
      expect(deform.stretchX).toBeGreaterThan(1.1);
      expect(deform.stretchX).toBeLessThanOrEqual(1.28);
      expect(deform.stretchY).toBeLessThan(1);
      // Area preservation: stretchX * stretchY^2 === 1
      expect(deform.stretchX * deform.stretchY * deform.stretchY).toBeCloseTo(
        1,
        2,
      );

      expect(computeDropletDeformation(0, 0)).toEqual({
        stretchX: 1,
        stretchY: 1,
        speed: 0,
      });
      expect(computeFresnelEdgeOpacity(1)).toBeCloseTo(1, 3);
    });

    it('guarantees WCAG AA (>= 4.5:1) contrast across Daylight Mist and Twilight Slate', () => {
      const daylightVessel = resolveGlassContrast({
        theme: 'daylight',
        surface: 'vessel',
        tone: 'neutral',
      });
      const daylightWell = resolveGlassContrast({
        theme: 'daylight',
        surface: 'readingWell',
        tone: 'gain',
      });
      const twilightVessel = resolveGlassContrast({
        theme: 'twilight',
        surface: 'vessel',
        tone: 'neutral',
      });
      const twilightLoss = resolveGlassContrast({
        theme: 'twilight',
        surface: 'readingWell',
        tone: 'loss',
      });

      expect(daylightVessel.passesAA).toBe(true);
      expect(daylightVessel.contrastRatio).toBeGreaterThanOrEqual(4.5);
      expect(daylightWell.passesAA).toBe(true);
      expect(twilightVessel.passesAA).toBe(true);
      expect(twilightVessel.contrastRatio).toBeGreaterThanOrEqual(4.5);
      expect(twilightLoss.passesAA).toBe(true);
      expect(contrastRatio('#182230', '#EDF2F7')).toBeGreaterThan(10);
    });
  });

  describe('QualityTier Runtime Governor (qualityTier.ts)', () => {
    it('immediately resolves to reduced tier when prefers-reduced-motion is active', () => {
      mockMatchMedia(true);
      const controller = new QualityTierController({ skipStorage: true });
      expect(controller.getEffectiveTier()).toBe('reduced');
      expect(controller.getSnapshot().prefersReducedMotion).toBe(true);
      controller.dispose();
    });

    it('auto-steps down ultra -> balanced -> reduced when 3 consecutive seconds average >22ms/frame', () => {
      const controller = new QualityTierController({ skipStorage: true });
      controller.resetForTests({
        preference: 'auto',
        prefersReducedMotion: false,
        initialAutoTier: 'ultra',
      });

      expect(controller.getEffectiveTier()).toBe('ultra');

      // 2 slow seconds (25ms/frame) -> should NOT step down yet
      let clock = 0;
      for (let sec = 0; sec < 2; sec++) {
        for (let f = 0; f < 40; f++) {
          clock += 25;
          controller.recordFrame(25, clock);
        }
      }
      expect(controller.getEffectiveTier()).toBe('ultra');

      // 1 fast second (16ms/frame) -> resets consecutive slow-second counter
      for (let f = 0; f < 64; f++) {
        clock += 16;
        controller.recordFrame(16, clock);
      }
      expect(controller.getEffectiveTier()).toBe('ultra');

      // Now 3 consecutive slow seconds (25ms/frame) -> steps down ultra -> balanced
      for (let sec = 0; sec < 3; sec++) {
        for (let f = 0; f < 40; f++) {
          clock += 25;
          controller.recordFrame(25, clock);
        }
      }
      expect(controller.getEffectiveTier()).toBe('balanced');
      expect(controller.getSnapshot().autoSteppedDown).toBe(true);
      expect(document.documentElement.getAttribute('data-glass-quality')).toBe(
        'balanced',
      );

      // Another 3 consecutive slow seconds (28ms/frame) -> steps down balanced -> reduced
      for (let sec = 0; sec < 3; sec++) {
        for (let f = 0; f < 36; f++) {
          clock += 28;
          controller.recordFrame(28, clock);
        }
      }
      expect(controller.getEffectiveTier()).toBe('reduced');
      expect(document.documentElement.getAttribute('data-glass-quality')).toBe(
        'reduced',
      );

      controller.dispose();
    });
  });

  describe('BubbleMarketMap Deterministic Circle-Packing & Organic Glass Components', () => {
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

      render(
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
    });

    it('renders GlassFilterDefs, AmbientMistCanvas tiering, GlassVessel readingWell, GlassOrb AI pulse, GlassPillDock, GlassSheet, GlassBadge, and GlassButton', () => {
      const onDockSelect = vi.fn();
      const onSheetClose = vi.fn();

      render(
        <div>
          <GlassFilterDefs />
          <AmbientMistCanvas marketMood="bullish" />
          <GlassPillDock
            items={[
              { id: 'overview', label: 'Overview', badgeCount: 2 },
              { id: 'radar', label: 'Critical Radar', badgeCount: 5, badgeTone: 'loss' },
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
              { value: '1Y', label: '1Y' },
            ]}
            value="1D"
            onChange={() => {}}
          />
          <GlassBadge variant="severity" value="CRITICAL" />
          <GlassBadge variant="relevancy" value={94} />
          <GlassBadge variant="surprise" value="genuine_surprise" />
          <GlassBadge variant="provenance" value="live" />
          <GlassBadge variant="entity" value="Jensen Huang → NVDA" />
          <GlassButton variant="primary">Run Triage</GlassButton>
          <GlassSheet isOpen title="Gemini Catalyst Lens" onClose={onSheetClose}>
            <p>Sheet body content</p>
          </GlassSheet>
        </div>,
      );

      // Verify SVG optical filter definitions exist
      const filterSvg = screen.getByTestId('glass-filter-defs');
      expect(filterSvg.querySelector('#lg-refract-subtle')).not.toBeNull();
      expect(filterSvg.querySelector('#lg-goo-droplet')).not.toBeNull();
      expect(filterSvg.querySelector('#lg-specular-rim')).not.toBeNull();

      // Verify AmbientMistCanvas renders on ultra tier and unmounts on reduced tier
      expect(screen.getByTestId('ambient-mist-canvas')).toBeInTheDocument();
      act(() => {
        qualityTierController.setPreference('reduced');
      });
      expect(screen.queryByTestId('ambient-mist-canvas')).toBeNull();
      act(() => {
        qualityTierController.setPreference('auto');
      });

      // Verify Calm Reading Well inside GlassVessel
      expect(screen.getByTestId('calm-reading-well')).toHaveTextContent(
        'Crisp Chart Plot',
      );

      // Verify GlassOrb progress & Live AI Analysis Pulse loading orb
      expect(screen.getByTestId('glass-orb')).toHaveTextContent('94%');
      expect(screen.getByTestId('glass-orb-pulse-bead')).toBeInTheDocument();
      expect(screen.getByTestId('glass-orb-loading')).toHaveAttribute(
        'aria-busy',
        'true',
      );

      // Verify semantic badges
      expect(screen.getByText('CRITICAL')).toBeInTheDocument();
      expect(screen.getByText('94% Match')).toBeInTheDocument();
      expect(screen.getByText('Genuine Surprise')).toBeInTheDocument();
      expect(screen.getByText('Live')).toBeInTheDocument();
      expect(screen.getByText('Jensen Huang → NVDA')).toBeInTheDocument();

      // Verify GlassSheet Escape key close
      expect(screen.getByTestId('glass-sheet')).toHaveTextContent(
        'Gemini Catalyst Lens',
      );
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onSheetClose).toHaveBeenCalledTimes(1);
    });
  });
});
