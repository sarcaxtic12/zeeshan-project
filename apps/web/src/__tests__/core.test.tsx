// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DualPrice } from '../components/common/DualPrice';
import { ErrorBoundary } from '../components/common/ErrorBoundary';
import { PositionCalculator } from '../components/common/PositionCalculator';
import { Sparkline } from '../components/common/Sparkline';
import { AppShell } from '../components/layout/AppShell';
import { CommandPalette } from '../components/layout/CommandPalette';
import {
  resetPreferencesForTests,
  syncPreferencesFromServer,
} from '../hooks/useTheme';
import {
  dispatchWsFrameForTests,
  seedLiveQuotesForTests,
} from '../hooks/useLiveQuotes';
import { apiGet, clearApiCache } from '../lib/api';
import {
  formatBytes,
  formatCountdown,
  formatDualPrice,
  formatMarketCap,
  formatProvenanceLabel,
  formatRelativeSeconds,
  formatSignedPercent,
  formatVolume,
} from '../lib/format';
import { NewsPage } from '../features/news';
import { PortfolioPage } from '../features/portfolio';
import { SettingsPage } from '../features/settings';
import { StockDetailPage } from '../features/stock-detail';
import { WatchlistAlertsPage } from '../features/watchlist';

function installMatchMedia(prefersDark = false, isStandalone = false) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('standalone')
        ? isStandalone
        : query.includes('dark')
          ? prefersDark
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

describe('Meridian V2 Frontend Core', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.();
    } catch {
      // ignore
    }
    clearApiCache();
    installMatchMedia(false);
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', '#F7F8FA');
    resetPreferencesForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders DualPrice with USD and CAD side-by-side and swaps primary currency', () => {
    const { rerender } = render(
      <DualPrice
        priceUsd={100}
        fxRate={1.4}
        primaryCurrency="USD"
        changePct={2.5}
        changeUsd={2.5}
        flashDirection="up"
        isStale
      />,
    );

    const primary = screen.getByTestId('dual-price-primary');
    const secondary = screen.getByTestId('dual-price-secondary');
    expect(primary).toHaveTextContent('$100.00');
    expect(primary).toHaveTextContent('USD');
    expect(secondary).toHaveTextContent('CA$140.00');
    expect(secondary).toHaveTextContent('CAD');
    expect(screen.getByText('▲')).toBeInTheDocument();
    expect(screen.getByText(/\+2\.50%/)).toBeInTheDocument();
    expect(screen.getByText('Delayed')).toBeInTheDocument();

    rerender(
      <DualPrice
        priceUsd={100}
        fxRate={1.4}
        primaryCurrency="CAD"
        changePct={-1.25}
        changeUsd={-1.25}
      />,
    );

    expect(screen.getByTestId('dual-price-primary')).toHaveTextContent(
      'CA$140.00',
    );
    expect(screen.getByTestId('dual-price-primary')).toHaveTextContent('CAD');
    expect(screen.getByTestId('dual-price-secondary')).toHaveTextContent(
      '$100.00',
    );
    expect(screen.getByText('▼')).toBeInTheDocument();
    expect(screen.getByText(/-1\.25%/)).toBeInTheDocument();
  });

  it('calculates dual-currency share totals and amount-to-shares in PositionCalculator', () => {
    render(
      <PositionCalculator
        symbol="NVDA"
        priceUsd={125}
        fxRate={1.4}
        primaryCurrency="USD"
      />,
    );

    expect(screen.getByTestId('calc-shares')).toHaveTextContent('10 NVDA');
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$1,250.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$1,750.00');

    const input = screen.getByLabelText('Number of NVDA shares');
    fireEvent.change(input, { target: { value: '20' } });
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$2,500.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$3,500.00');

    fireEvent.click(screen.getByRole('radio', { name: 'Amount' }));
    expect(screen.getByTestId('calc-shares')).toHaveTextContent('8 NVDA');
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$1,000.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$1,400.00');

    fireEvent.click(
      screen.getByRole('button', { name: /Toggle input currency/i }),
    );
    const amountInput = screen.getByLabelText('Dollar amount in CAD');
    fireEvent.change(amountInput, { target: { value: '3500' } });
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$2,500.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$3,500.00');
    expect(screen.getByTestId('calc-shares')).toHaveTextContent('20 NVDA');
  });

  it('defaults to Daylight Mist light theme, switches theme modes via Appearance menu, and keeps SettingsPage clean without login/register buttons', async () => {
    installMatchMedia(false); // OS prefers light
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    // V2 Light-First default starts on Daylight Mist
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'daylight',
    );
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe('#F7F8FA');

    // SettingsPage stays clean without Sign In / Create Account buttons
    expect(screen.queryByRole('button', { name: /Sign In/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Create Account/i })).toBeNull();

    // Open Appearance & Theme section from labeled Settings menu
    fireEvent.click(screen.getByTestId('settings-menu-appearance'));

    // Switch to Dark (Warm Obsidian)
    fireEvent.click(screen.getByRole('radio', { name: /^Dark$/i }));
    expect(localStorage.getItem('meridian:theme')).toBe('obsidian');
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'obsidian',
    );
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe('#000000');

    // Switch to System (OS prefers light -> resolves daylight)
    fireEvent.click(screen.getByRole('radio', { name: /^System$/i }));
    expect(localStorage.getItem('meridian:theme')).toBe('system');
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'daylight',
    );

    // Switch to Custom
    fireEvent.click(screen.getByRole('radio', { name: /^Custom$/i }));
    expect(localStorage.getItem('meridian:theme')).toBe('custom');
    expect(document.documentElement.getAttribute('data-theme')).toBe('custom');

    // Switch back to Light (Daylight Mist)
    fireEvent.click(screen.getByRole('radio', { name: /^Light$/i }));
    expect(localStorage.getItem('meridian:theme')).toBe('daylight');
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'daylight',
    );
  });

  it('syncs all theme-color, color-scheme, and apple status-bar meta tags across Light, Dark, and Custom themes', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    // Simulate index.html dual media-query theme-color tags + color-scheme + apple status bar
    document.head
      .querySelectorAll('meta[name="theme-color"], meta[name="color-scheme"], meta[name="apple-mobile-web-app-status-bar-style"]')
      .forEach((el) => el.remove());

    const lightMeta = document.createElement('meta');
    lightMeta.setAttribute('name', 'theme-color');
    lightMeta.setAttribute('media', '(prefers-color-scheme: light)');
    lightMeta.setAttribute('content', '#F7F8FA');

    const darkMeta = document.createElement('meta');
    darkMeta.setAttribute('name', 'theme-color');
    darkMeta.setAttribute('media', '(prefers-color-scheme: dark)');
    darkMeta.setAttribute('content', '#0F1115');

    const colorSchemeMeta = document.createElement('meta');
    colorSchemeMeta.setAttribute('name', 'color-scheme');
    colorSchemeMeta.setAttribute('content', 'light dark');

    const appleMeta = document.createElement('meta');
    appleMeta.setAttribute('name', 'apple-mobile-web-app-status-bar-style');
    appleMeta.setAttribute('content', 'default');

    document.head.append(lightMeta, darkMeta, colorSchemeMeta, appleMeta);
    resetPreferencesForTests();

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('settings-menu-appearance'));

    fireEvent.click(screen.getByRole('radio', { name: /^Dark$/i }));
    expect(lightMeta.getAttribute('content')).toBe('#000000');
    expect(darkMeta.getAttribute('content')).toBe('#000000');
    expect(colorSchemeMeta.getAttribute('content')).toBe('dark');
    expect(appleMeta.getAttribute('content')).toBe('black-translucent');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(18, 16, 14)');

    fireEvent.click(screen.getByRole('radio', { name: /^Light$/i }));
    expect(lightMeta.getAttribute('content')).toBe('#F7F8FA');
    expect(darkMeta.getAttribute('content')).toBe('#F7F8FA');
    expect(colorSchemeMeta.getAttribute('content')).toBe('light');
    expect(appleMeta.getAttribute('content')).toBe('default');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(247, 248, 250)');
  });

  it('filters tickers, 13F funds, and C-suite executives (Jensen Huang -> NVDA) in CommandPalette and displays V2 telemetry orbs in AppShell', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({}), { status: 200 }),
    );
    seedLiveQuotesForTests(
      [
        {
          symbol: 'NVDA',
          priceUsd: 142.5,
          priceCad: 197.25,
          changeUsd: 3.2,
          changeCad: 4.43,
          changePct: 2.3,
          previousCloseUsd: 139.3,
          openUsd: 140.0,
          highUsd: 144.0,
          lowUsd: 139.5,
          volume: 42000000,
          fxRate: 1.3842,
          updatedAt: new Date().toISOString(),
          asOf: new Date().toISOString(),
          provenance: 'live',
          isStale: false,
          source: 'test',
        },
      ],
      {
        pair: 'USD/CAD',
        base: 'USD',
        quote: 'CAD',
        rate: 1.3842,
        updatedAt: '2026-11-18T21:19:00.000Z',
        asOf: '2026-11-18T21:19:00.000Z',
        provenance: 'live',
        source: 'BoC',
        isStale: false,
      },
    );

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell>
          <div>Dashboard Content</div>
        </AppShell>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('market-status-badge')).toBeInTheDocument();
    expect(screen.getByTestId('fx-rate-badge')).toHaveTextContent(
      '1.3842 CAD',
    );
    expect(screen.getByTestId('gemini-quota-orb')).toBeInTheDocument();
    expect(screen.queryByTestId('server-pulse-orb')).toBeNull();

    // Open CommandPalette with Ctrl+K
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const searchInput = screen.getByLabelText(
      'Search tickers, executives, macro, or 13F funds',
    );
    expect(searchInput).toBeInTheDocument();

    // Filter to C-suite executive Jensen Huang -> NVDA
    fireEvent.change(searchInput, { target: { value: 'Jensen Huang' } });
    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getByText(/Jensen Huang → NVDA/)).toBeInTheDocument();

    // Filter to Berkshire Hathaway 13F fund
    fireEvent.change(searchInput, { target: { value: 'Berkshire' } });
    expect(within(listbox).getByText('Berkshire Hathaway')).toBeInTheDocument();

    // Filter to NVDA
    fireEvent.change(searchInput, { target: { value: 'NVDA' } });
    expect(within(listbox).getByText('NVDA')).toBeInTheDocument();
    expect(within(listbox).getAllByText('$142.50').length).toBeGreaterThanOrEqual(
      1,
    );

    // Close via Escape key
    fireEvent.keyDown(searchInput, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <CommandPalette isOpen onClose={onClose} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText('Close search palette'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('falls back to localStorage cache when network fails during apiGet', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ priceUsd: 199.5, symbol: 'AAPL' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const first = await apiGet<{ priceUsd: number; symbol: string }>(
      '/api/market/tickers/AAPL',
    );
    expect(first.priceUsd).toBe(199.5);

    fetchMock.mockRejectedValueOnce(new Error('Network offline'));

    const cached = await apiGet<{ priceUsd: number; symbol: string }>(
      '/api/market/tickers/AAPL',
    );
    expect(cached).toEqual({ priceUsd: 199.5, symbol: 'AAPL' });
  });

  it('renders V2 WatchlistAlertsPage and creates a new single-owner alert rule via /api/alerts', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/alerts') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            rule: {
              id: 'rule-99',
              symbol: 'NVDA',
              type: 'price_above',
              threshold: 165,
              enabled: true,
              notifyDiscord: true,
              createdAt: new Date().toISOString(),
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(
      <MemoryRouter initialEntries={['/watchlist']}>
        <WatchlistAlertsPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: /Watchlist & Alerts/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Reorder NVDA')).toBeInTheDocument();

    const thresholdInput = screen.getByLabelText('Target Price (USD)');
    fireEvent.change(thresholdInput, { target: { value: '165' } });
    fireEvent.click(
      screen.getByRole('button', { name: /Create Alert Rule/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/Alert created for NVDA/i)).toBeInTheDocument();
    });
  });

  it('syncs single-owner V2 settings from /api/settings', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/settings')) {
        return new Response(
          JSON.stringify({
            settings: {
              theme: 'twilight',
              glassQuality: 'balanced',
              primaryCurrency: 'CAD',
              defaultChartRange: '5Y',
              showMovingAverages: false,
              showDrawdowns: true,
              showCatalystMarkers: true,
              updatedAt: '2026-11-20T00:00:00.000Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    await syncPreferencesFromServer();
    expect(document.documentElement.getAttribute('data-theme')).toBe(
      'twilight',
    );
    expect(localStorage.getItem('meridian:primaryCurrency')).toBe('CAD');
  });

  it('applies local-first OLED, high-contrast, CVD Blue/Orange, and density attributes via useTheme and persists them natively to PUT /api/settings', async () => {
    const putBodies: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/settings') && init?.method === 'PUT') {
        putBodies.push(String(init.body ?? ''));
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const { useTheme } = await import('../hooks/useTheme');
    const Probe: React.FC = () => {
      const {
        setTheme,
        setContrastLevel,
        setColorblindPalette,
        setDensity,
      } = useTheme();
      return (
        <div>
          <button type="button" onClick={() => setTheme('oled')}>
            Set OLED
          </button>
          <button type="button" onClick={() => setContrastLevel('high')}>
            Set High Contrast
          </button>
          <button
            type="button"
            onClick={() => setColorblindPalette('blue_orange')}
          >
            Set CVD
          </button>
          <button type="button" onClick={() => setDensity('compact')}>
            Set Compact
          </button>
        </div>
      );
    };

    render(<Probe />);
    fireEvent.click(screen.getByRole('button', { name: 'Set OLED' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set High Contrast' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set CVD' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set Compact' }));

    expect(document.documentElement.getAttribute('data-theme')).toBe('oled');
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe('#000000');
    expect(document.documentElement.getAttribute('data-contrast')).toBe('high');
    expect(document.documentElement.getAttribute('data-palette')).toBe(
      'blue_orange',
    );
    expect(document.documentElement.getAttribute('data-density')).toBe(
      'compact',
    );
    expect(localStorage.getItem('meridian:theme')).toBe('oled');
    // Backend PUT natively persists OLED and accessibility fields without downgrading
    expect(putBodies.length).toBeGreaterThanOrEqual(4);
    const parsedPuts = putBodies.map(
      (b) => JSON.parse(b) as Record<string, unknown>,
    );
    expect(parsedPuts.some((p) => p.theme === 'oled')).toBe(true);
    expect(parsedPuts.some((p) => p.contrastLevel === 'high')).toBe(true);
    expect(parsedPuts.some((p) => p.colorblindPalette === 'blue_orange')).toBe(
      true,
    );
    expect(parsedPuts.some((p) => p.density === 'compact')).toBe(true);
  });

  it('formats dual currency, volume, market cap, provenance, bytes, and countdowns cleanly', () => {
    const dual = formatDualPrice(100, 1.3842, 'USD');
    expect(dual.usd).toBe('$100.00');
    expect(dual.cad).toBe('CA$138.42');
    expect(formatSignedPercent(2.345, { withArrow: true })).toBe('▲ +2.35%');
    expect(formatSignedPercent(-0.42, { withArrow: true })).toBe('▼ -0.42%');
    expect(formatVolume(48_250_000)).toBe('48.25M');
    expect(formatMarketCap(3420)).toBe('$3.42T');
    expect(formatMarketCap(485.2)).toBe('$485.2B');
    expect(formatCountdown(3665)).toBe('01:01:05');
    expect(formatRelativeSeconds(1000, 16_000)).toBe('15s ago');
    expect(formatProvenanceLabel('live')).toBe('Live');
    expect(formatProvenanceLabel('unavailable')).toBe('Unavailable');
    expect(formatBytes(142 * 1024 * 1024)).toBe('142.0 MB');
  });

  it('renders Sparkline without SVG gradients and recovers cleanly in ErrorBoundary', () => {
    const { container } = render(
      <Sparkline data={[100, 102, 101, 106]} label="NVDA trend" />,
    );
    expect(container.querySelector('linearGradient')).toBeNull();
    expect(container.querySelectorAll('path').length).toBeGreaterThanOrEqual(2);

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldThrow = true;
    const MaybeBroken: React.FC = () => {
      if (shouldThrow) {
        throw new Error('Chart render glitch');
      }
      return <div>Recovered Workspace</div>;
    };

    render(
      <ErrorBoundary>
        <MaybeBroken />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'View Rendering Interrupted',
    );
    expect(screen.getByText('Chart render glitch')).toBeInTheDocument();

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: /Retry View/i }));
    expect(screen.getByText('Recovered Workspace')).toBeInTheDocument();
    errSpy.mockRestore();
  });

  it('expands StockDetailPage 52W bounds to include live spot price and displays Entity Watch', async () => {
    seedLiveQuotesForTests(
      [
        {
          symbol: 'NVDA',
          priceUsd: 165.0,
          priceCad: 228.0,
          changeUsd: 4.5,
          changeCad: 6.2,
          changePct: 2.8,
          previousCloseUsd: 160.5,
          openUsd: 161.0,
          highUsd: 166.0,
          lowUsd: 160.0,
          volume: 55_000_000,
          fxRate: 1.3818,
          updatedAt: new Date().toISOString(),
          asOf: new Date().toISOString(),
          provenance: 'live',
          isStale: false,
          source: 'test',
        },
      ],
      {
        pair: 'USD/CAD',
        base: 'USD',
        quote: 'CAD',
        rate: 1.3818,
        updatedAt: '2026-11-20T14:00:00.000Z',
        asOf: '2026-11-20T14:00:00.000Z',
        provenance: 'live',
        source: 'BoC',
        isStale: false,
      },
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/market/tickers/NVDA/history')) {
        return new Response(
          JSON.stringify({
            symbol: 'NVDA',
            range: '1Y',
            provenance: 'live',
            asOf: '2026-11-20T14:00:00.000Z',
            bars: [
              {
                date: '2026-01-02',
                timestamp: 1767312000000,
                open: 90,
                high: 95,
                low: 82,
                close: 92,
                volume: 1000,
              },
              {
                date: '2026-11-20',
                timestamp: 1795132800000,
                open: 161,
                high: 166,
                low: 160,
                close: 165,
                volume: 1000,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/market/tickers/NVDA')) {
        return new Response(
          JSON.stringify({
            profile: {
              symbol: 'NVDA',
              name: 'NVIDIA Corporation',
              sector: 'Technology',
              industry: 'Semiconductors',
              cik: '0001045810',
              description: 'Accelerated computing.',
              aliases: ['Nvidia'],
              marketCapBillions: 3400,
              peRatio: 45,
              dividendYield: 0.03,
              fiftyTwoWeekLow: 85,
              fiftyTwoWeekHigh: 150,
              nextEarningsDate: '2026-11-25',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/news')) {
        return new Response(
          JSON.stringify({
            clusters: [],
            provenance: 'live',
            asOf: new Date().toISOString(),
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MemoryRouter initialEntries={['/stock/NVDA']}>
        <Routes>
          <Route path="/stock/:symbol" element={<StockDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/52W High \$166\.00/)).toBeInTheDocument();
    });
    expect(screen.getByText(/52W Low \$82\.00/)).toBeInTheDocument();
    // Entity Graph executive watch visible for NVDA
    expect(screen.getByText(/Jensen Huang/)).toBeInTheDocument();
  });

  it('renders Install App (Home Screen) PWA section in SettingsPage and handles install prompt', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({}), { status: 200 }),
    );
    const promptMock = vi.fn().mockResolvedValue(undefined);
    const installEvent = Object.assign(new Event('beforeinstallprompt'), {
      prompt: promptMock,
      userChoice: Promise.resolve({
        outcome: 'accepted' as const,
        platform: 'web',
      }),
    });

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('settings-menu-system'));

    expect(
      screen.getByRole('heading', { name: /Install App \(Home Screen\)/i }),
    ).toBeInTheDocument();

    fireEvent(window, installEvent);

    const installBtn = await screen.findByRole('button', {
      name: /Install Meridian/i,
    });
    fireEvent.click(installBtn);

    await waitFor(() => {
      expect(promptMock).toHaveBeenCalledTimes(1);
    });
  });

  it('displays honest — on Gemini Quota orb before quota_update and morphs live triage_pending -> triage_complete on NewsPage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [],
          clusters: [],
          provenance: 'live',
          asOf: new Date().toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(
      <MemoryRouter initialEntries={['/news']}>
        <AppShell>
          <NewsPage />
        </AppShell>
      </MemoryRouter>,
    );

    // Before quota_update arrives, orb shows honest — (not fake 94%)
    const quotaOrb = screen.getByTestId('gemini-quota-orb');
    expect(quotaOrb).toHaveTextContent('—');
    expect(quotaOrb).not.toHaveTextContent('94%');

    // Live quota_update updates orb immediately
    act(() => {
      dispatchWsFrameForTests({
        type: 'quota_update',
        timestamp: new Date().toISOString(),
        data: {
          datePt: '2026-11-21',
          resetsAtIso: '2026-11-22T08:00:00.000Z',
          resetCountdownSec: 18000,
          triageModel: 'gemini-2.5-flash-lite',
          triageUsedToday: 28,
          triageCapDaily: 100,
          totalUsedToday: 28,
          totalCapDaily: 100,
          rpmUsedLastMinute: 2,
          maxRpm: 15,
          triageRemainingPct: 72,
          rateLimitErrorsToday: 0,
          updatedAt: new Date().toISOString(),
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('gemini-quota-orb')).toHaveTextContent('72%');
    });

    // Live triage_pending shows orbital spinner immediately on NewsPage
    act(() => {
      dispatchWsFrameForTests({
        type: 'triage_pending',
        timestamp: new Date().toISOString(),
        data: {
          id: 'tr-live-pulse-1',
          clusterKey: 'tsmc-cowos-nvda',
          articleId: 'art-live-pulse-1',
          headline: 'TSMC announces emergency CoWoS expansion for NVIDIA Blackwell',
          url: 'https://example.com/tsmc-cowos',
          source: 'Reuters',
          analysisStatus: 'pending',
          stageReached: 1,
          localScore: 86,
          severity: 'HIGH',
          catalystType: 'supply_chain',
          relevancyScore: 0,
          impactDirection: 'uncertain',
          surpriseFactor: 'unknown',
          timeHorizon: 'unknown',
          sourceCount: 1,
          affectedTickers: ['NVDA'],
          matchedEntities: ['TSMC (Foundry -> NVDA)'],
          whyItMatters: null,
          marketImpactHypothesis: null,
          priceContext: null,
          modelUsed: null,
          confidence: 0,
          dispatchedToDiscord: false,
          userFeedback: null,
          createdAt: new Date().toISOString(),
        },
      });
    });

    expect(
      await screen.findByTestId('triage-pending-spinner-tr-live-pulse-1'),
    ).toBeInTheDocument();

    // Live triage_complete morphs the exact same card into scored pills
    act(() => {
      dispatchWsFrameForTests({
        type: 'triage_complete',
        timestamp: new Date().toISOString(),
        data: {
          id: 'tr-live-pulse-1',
          clusterKey: 'tsmc-cowos-nvda',
          articleId: 'art-live-pulse-1',
          headline: 'TSMC announces emergency CoWoS expansion for NVIDIA Blackwell',
          url: 'https://example.com/tsmc-cowos',
          source: 'Reuters',
          analysisStatus: 'complete',
          stageReached: 2,
          localScore: 86,
          severity: 'CRITICAL',
          catalystType: 'supply_chain',
          relevancyScore: 95,
          impactDirection: 'bullish',
          surpriseFactor: 'genuine_surprise',
          timeHorizon: 'multi_day',
          sourceCount: 3,
          affectedTickers: ['NVDA'],
          matchedEntities: ['TSMC (Foundry -> NVDA)'],
          whyItMatters: 'Removes primary packaging bottleneck for NVDA datacenter GPUs.',
          marketImpactHypothesis: 'Positive gross margin & shipment upside',
          priceContext: null,
          modelUsed: 'gemini-2.5-flash-lite',
          confidence: 0.93,
          dispatchedToDiscord: true,
          userFeedback: null,
          createdAt: new Date().toISOString(),
        },
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByTestId('triage-pending-spinner-tr-live-pulse-1'),
      ).not.toBeInTheDocument();
      expect(screen.getByText(/95% Match/i)).toBeInTheDocument();
      expect(
        screen.getByText(/Removes primary packaging bottleneck/i),
      ).toBeInTheDocument();
    });
  });

  it('refreshes PortfolioPage, WatchlistAlertsPage, and SettingsPage live on WebSocket state_sync frames', async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/portfolio')) {
        return new Response(
          JSON.stringify({
            positions: [],
            totalMarketValueUsd: 0,
            totalMarketValueCad: 0,
            totalCostBasisUsd: 0,
            totalCostBasisCad: 0,
            totalUnrealizedGainUsd: 0,
            totalUnrealizedGainCad: 0,
            totalUnrealizedGainPct: 0,
            totalDayChangeUsd: 0,
            totalDayChangeCad: 0,
            totalDayChangePct: 0,
            totalPositionsCount: 0,
            fxRate: 1.38,
            provenance: 'live',
            asOf: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/noise-blocklist')) {
        return new Response(
          JSON.stringify({
            entries: [
              {
                id: 'nb-1',
                kind: 'domain',
                pattern: 'fool.com',
                reason: 'Clickbait domain',
                hitCount: 3,
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ topics: [], events: [], items: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(
      <MemoryRouter initialEntries={['/portfolio']}>
        <PortfolioPage />
        <WatchlistAlertsPage />
        <SettingsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('settings-menu-alerts'));

    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('/api/portfolio'))).toBe(true);
      expect(requestedUrls.some((u) => u.includes('/api/topics'))).toBe(true);
      expect(requestedUrls.some((u) => u.includes('/api/noise-blocklist'))).toBe(
        true,
      );
      expect(screen.getByText('fool.com')).toBeInTheDocument();
    });

    const countBefore = {
      portfolio: requestedUrls.filter((u) => u.includes('/api/portfolio')).length,
      topics: requestedUrls.filter((u) => u.includes('/api/topics')).length,
      blocklist: requestedUrls.filter((u) => u.includes('/api/noise-blocklist'))
        .length,
    };

    act(() => {
      dispatchWsFrameForTests({
        type: 'state_sync',
        domain: 'portfolio',
        timestamp: new Date().toISOString(),
      });
      dispatchWsFrameForTests({
        type: 'state_sync',
        domain: 'topics',
        timestamp: new Date().toISOString(),
      });
      dispatchWsFrameForTests({
        type: 'state_sync',
        domain: 'noise_blocklist',
        timestamp: new Date().toISOString(),
      });
    });

    await waitFor(() => {
      expect(
        requestedUrls.filter((u) => u.includes('/api/portfolio')).length,
      ).toBeGreaterThan(countBefore.portfolio);
      expect(
        requestedUrls.filter((u) => u.includes('/api/topics')).length,
      ).toBeGreaterThan(countBefore.topics);
      expect(
        requestedUrls.filter((u) => u.includes('/api/noise-blocklist')).length,
      ).toBeGreaterThan(countBefore.blocklist);
    });
  });

  it('syncs oled theme and accessibility settings bidirectionally with /api/settings without downgrading oled', async () => {
    const putPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/settings') && method === 'PUT') {
        putPayloads.push(
          JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        );
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/settings') && method === 'GET') {
        return new Response(
          JSON.stringify({
            theme: 'oled',
            contrastLevel: 'high',
            colorblindPalette: 'blue_orange',
            density: 'spacious',
            reducedMotionOverride: true,
            primaryCurrency: 'CAD',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // 1. Inbound sync from GET /api/settings hydrates all 5 UI/a11y fields including legacy oled
    await act(async () => {
      await syncPreferencesFromServer();
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('oled');
    expect(document.documentElement.getAttribute('data-contrast')).toBe('high');
    expect(document.documentElement.getAttribute('data-palette')).toBe(
      'blue_orange',
    );
    expect(document.documentElement.getAttribute('data-density')).toBe(
      'spacious',
    );
    expect(document.documentElement.classList.contains('reduced-motion')).toBe(
      true,
    );

    // 2. Outbound PUT /api/settings sends theme + a11y fields from Appearance & Theme section
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('settings-menu-appearance'));
    fireEvent.click(screen.getByRole('radio', { name: /^Custom$/i }));
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
    fireEvent.click(screen.getByRole('switch', { name: /High Contrast/i }));
    fireEvent.click(
      screen.getByRole('switch', { name: /Colorblind-Safe \(Blue\/Orange\)/i }),
    );
    fireEvent.click(
      screen.getByRole('switch', { name: /Reduce motion animations/i }),
    );

    await waitFor(() => {
      expect(putPayloads.some((p) => p.theme === 'custom')).toBe(true);
      expect(putPayloads.some((p) => p.density === 'compact')).toBe(true);
      expect(putPayloads.some((p) => p.contrastLevel === 'standard')).toBe(
        true,
      );
      expect(putPayloads.some((p) => p.colorblindPalette === 'default')).toBe(
        true,
      );
      expect(putPayloads.some((p) => p.reducedMotionOverride === false)).toBe(
        true,
      );
    });
  });
});
