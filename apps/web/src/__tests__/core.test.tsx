// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {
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
import { seedLiveQuotesForTests } from '../hooks/useLiveQuotes';
import { apiGet, clearApiCache, setAuthToken } from '../lib/api';
import { ScreenContextProvider } from '../lib/contextBus';
import {
  formatCountdown,
  formatDualPrice,
  formatMarketCap,
  formatRelativeSeconds,
  formatSignedPercent,
  formatVolume,
} from '../lib/format';
import { SettingsPage } from '../pages/SettingsPage';
import { StockDetailPage } from '../pages/StockDetailPage';
import { WatchlistAlertsPage } from '../pages/WatchlistAlertsPage';

function installMatchMedia(prefersLight = false, isStandalone = false) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('standalone')
        ? isStandalone
        : query.includes('light')
          ? prefersLight
          : !prefersLight,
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

describe('Meridian Frontend Core', () => {
  beforeEach(() => {
    localStorage.clear();
    clearApiCache();
    installMatchMedia(false);
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', '#0B0C0E');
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

    // Default 10 shares -> $1,250.00 USD / CA$1,750.00
    expect(screen.getByTestId('calc-shares')).toHaveTextContent('10 NVDA');
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$1,250.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$1,750.00');

    // Update shares to 20 -> $2,500.00 USD / CA$3,500.00
    const input = screen.getByLabelText('Number of NVDA shares');
    fireEvent.change(input, { target: { value: '20' } });
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$2,500.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$3,500.00');

    // Switch to Amount mode -> default $1,000 USD -> 8 shares
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }));
    expect(screen.getByTestId('calc-shares')).toHaveTextContent('8 NVDA');
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$1,000.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$1,400.00');

    // Toggle input currency to CAD -> CA$1,400 -> $1,000 USD -> 8 shares
    fireEvent.click(
      screen.getByRole('button', { name: /Toggle input currency/i }),
    );
    const amountInput = screen.getByLabelText('Dollar amount in CAD');
    fireEvent.change(amountInput, { target: { value: '3500' } });
    expect(screen.getByTestId('calc-usd')).toHaveTextContent('$2,500.00');
    expect(screen.getByTestId('calc-cad')).toHaveTextContent('CA$3,500.00');
    expect(screen.getByTestId('calc-shares')).toHaveTextContent('20 NVDA');
  });

  it('switches 3-way theme toggle (System / Dark / Light) and updates DOM tokens & localStorage', async () => {
    installMatchMedia(true); // OS prefers light when System is selected
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));

    render(
      <MemoryRouter>
        <ScreenContextProvider>
          <SettingsPage />
        </ScreenContextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    // Default starts on dark
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Click Light
    fireEvent.click(screen.getByRole('button', { name: /Light Daylight/i }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('meridian:theme')).toBe('light');
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe('#F5F3EE');

    // Click System (OS prefers light -> resolves light)
    fireEvent.click(screen.getByRole('button', { name: /System Match OS/i }));
    expect(localStorage.getItem('meridian:theme')).toBe('system');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Click Dark
    fireEvent.click(
      screen.getByRole('button', { name: /Dark Institutional/i }),
    );
    expect(localStorage.getItem('meridian:theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute('content'),
    ).toBe('#0B0C0E');
  });

  it('filters tickers and 13F funds in CommandPalette and displays market status & FX in AppShell', () => {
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
        source: 'BoC',
        isStale: false,
      },
    );

    render(
      <MemoryRouter initialEntries={['/']}>
        <ScreenContextProvider>
          <AppShell>
            <div>Dashboard Content</div>
          </AppShell>
        </ScreenContextProvider>
      </MemoryRouter>,
    );

    // Market status & FX rate visible in AppShell top bar + non-truncating search label
    expect(screen.getByTestId('market-status-badge')).toBeInTheDocument();
    expect(screen.getByTestId('fx-rate-badge')).toHaveTextContent(
      '1.3842 CAD',
    );
    expect(screen.getByText('Search tickers or funds…')).toBeInTheDocument();

    // Open CommandPalette with Ctrl+K
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const searchInput = screen.getByLabelText(
      'Search tickers, funds, or politicians',
    );
    expect(searchInput).toBeInTheDocument();

    // Filter to Berkshire Hathaway 13F fund
    fireEvent.change(searchInput, { target: { value: 'Berkshire' } });
    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getByText('Berkshire Hathaway')).toBeInTheDocument();

    // Filter to NVDA
    fireEvent.change(searchInput, { target: { value: 'NVDA' } });
    expect(within(listbox).getByText('NVDA')).toBeInTheDocument();
    expect(within(listbox).getByText('$142.50')).toBeInTheDocument();

    // Close via Escape key
    fireEvent.keyDown(searchInput, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Standalone CommandPalette close callback test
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

    // Simulate offline failure
    fetchMock.mockRejectedValueOnce(new Error('Network offline'));

    const cached = await apiGet<{ priceUsd: number; symbol: string }>(
      '/api/market/tickers/AAPL',
    );
    expect(cached).toEqual({ priceUsd: 199.5, symbol: 'AAPL' });
  });

  it('renders WatchlistAlertsPage with pinned equities and creates a new alert rule', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/user/alerts') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            rule: {
              id: 'rule-99',
              userId: 'guest',
              symbol: 'NVDA',
              type: 'price_above',
              threshold: 165,
              enabled: true,
              channels: ['in_app', 'web_push'],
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
        <ScreenContextProvider>
          <WatchlistAlertsPage />
        </ScreenContextProvider>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: /Watchlist & Alerts/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Reorder NVDA')).toBeInTheDocument();

    const thresholdInput = screen.getByLabelText('Target Price (USD)');
    fireEvent.change(thresholdInput, { target: { value: '165' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'Create Alert Rule' }),
    );

    await waitFor(() => {
      expect(screen.getByText('Alert created for NVDA.')).toBeInTheDocument();
    });
    expect(screen.getByText('Active Rules (1)')).toBeInTheDocument();
    expect(screen.getByText('Threshold: $165')).toBeInTheDocument();
  });

  it('unwraps backend wrapper objects for /api/user/settings and /api/user/me', async () => {
    setAuthToken('test-jwt-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/user/settings')) {
        return new Response(
          JSON.stringify({
            settings: {
              theme: 'light',
              primaryCurrency: 'CAD',
              defaultChartRange: '5Y',
              showMovingAverages: false,
              showDrawdowns: true,
              pushNotificationsEnabled: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/user/me')) {
        return new Response(
          JSON.stringify({
            user: {
              id: 'user-1',
              email: 'analyst@meridian.dev',
              displayName: 'Lead Analyst',
              isGuest: false,
              createdAt: '2026-11-18T00:00:00.000Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    await syncPreferencesFromServer();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('meridian:primaryCurrency')).toBe('CAD');

    render(
      <MemoryRouter>
        <ScreenContextProvider>
          <SettingsPage />
        </ScreenContextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Signed in as Lead Analyst')).toBeInTheDocument();
    });
    expect(screen.getByText('analyst@meridian.dev')).toBeInTheDocument();
    setAuthToken(null);
  });

  it('formats dual currency, volume, market cap, relative seconds, and countdowns cleanly', () => {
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

  it('expands StockDetailPage 52W bounds to include live spot price above static metadata', async () => {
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
            bars: [
              { date: '2026-01-02', open: 90, high: 95, low: 82, close: 92, volume: 1000 },
              { date: '2026-11-20', open: 161, high: 166, low: 160, close: 165, volume: 1000 },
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
              baselinePrice: 138,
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
        return new Response(JSON.stringify({ clusters: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MemoryRouter initialEntries={['/stock/NVDA']}>
        <ScreenContextProvider>
          <Routes>
            <Route path="/stock/:symbol" element={<StockDetailPage />} />
          </Routes>
        </ScreenContextProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/52W High \$166\.00/)).toBeInTheDocument();
    });
    expect(screen.getByText(/52W Low \$82\.00/)).toBeInTheDocument();
  });

  it('renders Install App (Home Screen) PWA section in SettingsPage and handles install prompt', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({}), { status: 200 }),
    );
    const promptMock = vi.fn().mockResolvedValue(undefined);
    const installEvent = Object.assign(new Event('beforeinstallprompt'), {
      prompt: promptMock,
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    });

    render(
      <MemoryRouter>
        <ScreenContextProvider>
          <SettingsPage />
        </ScreenContextProvider>
      </MemoryRouter>,
    );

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
});
