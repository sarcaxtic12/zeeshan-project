// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Quote } from '@meridian/shared';
import { createTestRouter } from '../App';
import { DualPrice } from '../components/common/DualPrice';
import { AppSheet } from '../design-system';
import { StocksPage } from '../features/stocks';
import { useAlerts, resetAlertsForLogout } from '../hooks/useAlerts';
import {
  resetAuthForTests,
  seedAuthForTests,
  seedUnlockStatusForTests,
  useAuth,
} from '../hooks/useAuth';
import {
  dispatchWsFrameForTests,
  resetLiveQuotesForTests,
  setWsInstanceForTests,
  useLiveQuotes,
  useQuote,
} from '../hooks/useLiveQuotes';
import {
  tickMarketClockForTests,
  useMarketClock,
} from '../hooks/useMarketClock';
import { fetchReleaseOrHealthInfo } from '../hooks/usePwaUpdate';
import { resetPreferencesForTests } from '../hooks/useTheme';
import { resetWatchlistForLogout, useWatchlist } from '../hooks/useWatchlist';
import {
  NO_LOCAL_CACHE_PREFIXES,
  apiGet,
  apiPost,
  clearApiCache,
  setApiBaseUrlOverride,
  validateApiBaseUrl,
} from '../lib/api';
import {
  computeDaysUntil,
  formatDualPrice,
  safeExternalHref,
} from '../lib/format';
import { queryClient } from '../lib/queryClient';

function installMatchMedia() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeQuote(symbol: string, priceUsd: number): Quote {
  return {
    symbol,
    name: symbol,
    priceUsd,
    priceCad: null,
    changeUsd: 1,
    changeCad: null,
    changePct: 1,
    openUsd: priceUsd - 1,
    highUsd: priceUsd + 2,
    lowUsd: priceUsd - 2,
    previousCloseUsd: priceUsd - 1,
    volume: 1_000_000,
    fxRate: null,
    updatedAt: new Date().toISOString(),
    asOf: new Date().toISOString(),
    provenance: 'live',
    source: 'yahoo',
    isStale: false,
  };
}

describe('Architecture Hardening Regression Suite (ARCH-07..ARCH-25)', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.();
    } catch {
      // ignore
    }
    clearApiCache();
    setApiBaseUrlOverride(null);
    queryClient.clear();
    installMatchMedia();
    resetAuthForTests();
    resetWatchlistForLogout();
    resetAlertsForLogout();
    resetPreferencesForTests();
    resetLiveQuotesForTests();
  });

  afterEach(() => {
    setWsInstanceForTests(null);
    cleanup();
    vi.restoreAllMocks();
  });

  it('ARCH-07: denies localStorage caching for private endpoints even when skipCache is omitted', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/portfolio')) {
        return jsonResponse({
          totalMarketValueUsd: 12345,
          positions: [],
        });
      }
      if (url.includes('/api/settings')) {
        return jsonResponse({ theme: 'dark' });
      }
      return jsonResponse({ tickers: [] });
    });

    expect(NO_LOCAL_CACHE_PREFIXES).toContain('/api/portfolio');
    expect(NO_LOCAL_CACHE_PREFIXES).toContain('/api/settings');
    expect(NO_LOCAL_CACHE_PREFIXES).toContain('/api/admin');
    expect(NO_LOCAL_CACHE_PREFIXES).toContain('/api/account');
    expect(NO_LOCAL_CACHE_PREFIXES).toContain('/api/sessions');

    await apiGet('/api/portfolio');
    await apiGet('/api/settings');
    await apiGet('/api/market/overview');

    expect(localStorage.getItem('meridian:cache:/api/portfolio')).toBeNull();
    expect(localStorage.getItem('meridian:cache:/api/settings')).toBeNull();
    expect(localStorage.getItem('meridian:cache:/api/market/overview')).toBeNull();
  });

  it('ARCH-07: clears singleton queryClient on login, logout, and 401 AUTH_REQUIRED transitions', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/auth/login') && init?.method === 'POST') {
        return jsonResponse({
          authenticated: true,
          user: { id: 'u2', username: 'alice', role: 'user', status: 'approved' },
        });
      }
      if (url.includes('/api/auth/logout') && init?.method === 'POST') {
        return jsonResponse({ authenticated: false, user: null });
      }
      if (url.includes('/api/portfolio')) {
        return jsonResponse({ error: 'Sign in required', code: 'AUTH_REQUIRED' }, 401);
      }
      return jsonResponse({});
    });

    let authApi: ReturnType<typeof useAuth> | null = null;
    const Harness: React.FC = () => {
      authApi = useAuth();
      return null;
    };
    render(<Harness />);

    queryClient.setQueryData(['home', 'command-center'], { secret: 'user-a' });
    expect(queryClient.getQueryData(['home', 'command-center'])).toBeDefined();

    await act(async () => {
      await authApi!.login('alice');
    });
    expect(queryClient.getQueryData(['home', 'command-center'])).toBeUndefined();

    queryClient.setQueryData(['home', 'command-center'], { secret: 'user-b' });
    await act(async () => {
      await authApi!.logout();
    });
    expect(queryClient.getQueryData(['home', 'command-center'])).toBeUndefined();

    queryClient.setQueryData(['home', 'command-center'], { secret: 'stale' });
    await expect(apiGet('/api/portfolio')).rejects.toThrow();
    expect(queryClient.getQueryData(['home', 'command-center'])).toBeUndefined();
  });

  it('ARCH-13: AppSheet preserves input focus when parent re-renders with new inline onClose', async () => {
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb) => {
        cb(0);
        return 1;
      });

    const SheetHost: React.FC = () => {
      const [tick, setTick] = useState(0);
      const [text, setText] = useState('');
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Tick {tick}
          </button>
          <AppSheet
            isOpen={true}
            onClose={() => {
              void tick;
            }}
            title="Add Holding"
          >
            <input
              aria-label="Ticker symbol"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </AppSheet>
        </div>
      );
    };

    render(<SheetHost />);

    const input = screen.getByLabelText('Ticker symbol');
    input.focus();
    expect(document.activeElement).toBe(input);

    // Trigger several parent re-renders (creating a new inline onClose every time)
    const tickBtn = screen.getByRole('button', { name: /Tick/i });
    fireEvent.click(tickBtn);
    fireEvent.click(tickBtn);

    expect(document.activeElement).toBe(input);
    rafSpy.mockRestore();
  });

  it('ARCH-13: isolated useMarketClock ticks do not re-render useLiveQuotes or useQuote subscribers', () => {
    let clockRenders = 0;
    let liveRenders = 0;
    let nvdaRenders = 0;

    const ClockPill: React.FC = () => {
      clockRenders += 1;
      const { marketStatus } = useMarketClock();
      return <span data-testid="clock-pill">{marketStatus.label}</span>;
    };

    const LiveConsumer: React.FC = () => {
      liveRenders += 1;
      const { isConnected } = useLiveQuotes({ autoConnect: false });
      return <span data-testid="live-conn">{String(isConnected)}</span>;
    };

    const NvdaConsumer: React.FC = () => {
      nvdaRenders += 1;
      const { quote } = useQuote('NVDA');
      return <span data-testid="nvda-price">{quote?.priceUsd ?? '—'}</span>;
    };

    render(
      <>
        <ClockPill />
        <LiveConsumer />
        <NvdaConsumer />
      </>,
    );

    const initialLive = liveRenders;
    const initialNvda = nvdaRenders;
    const initialClock = clockRenders;

    act(() => {
      tickMarketClockForTests(Date.now() + 1000);
      tickMarketClockForTests(Date.now() + 2000);
    });

    expect(clockRenders).toBeGreaterThan(initialClock);
    expect(liveRenders).toBe(initialLive);
    expect(nvdaRenders).toBe(initialNvda);

    // Unrelated symbol tick (AAPL) must not re-render useQuote('NVDA')
    act(() => {
      dispatchWsFrameForTests({
        type: 'quote',
        timestamp: new Date().toISOString(),
        data: [makeQuote('AAPL', 210)],
      });
    });
    expect(nvdaRenders).toBe(initialNvda);

    // NVDA tick MUST update useQuote('NVDA')
    act(() => {
      dispatchWsFrameForTests({
        type: 'quote',
        timestamp: new Date().toISOString(),
        data: [makeQuote('NVDA', 142.5)],
      });
    });
    expect(nvdaRenders).toBe(initialNvda + 1);
    expect(screen.getByTestId('nvda-price')).toHaveTextContent('142.5');
  });

  it('ARCH-14: hoisted mandatory update gate blocks unauthenticated LoginPage and fetchReleaseOrHealthInfo uses buildApiUrl', async () => {
    setApiBaseUrlOverride('https://meridian.example.ts.net');
    const seenUrls: string[] = [];
    const customFetch = vi.fn(async (input: RequestInfo | URL) => {
      seenUrls.push(String(input));
      return jsonResponse({
        currentServerVersion: '99.0.0',
        releaseType: 'major',
        releasedAt: '2026-12-01T00:00:00Z',
        buildSha: 'abc1234',
        minSupportedVersion: '99.0.0',
        latestRelease: {
          version: '99.0.0',
          releaseType: 'major',
          releasedAt: '2026-12-01T00:00:00Z',
          forceUpdate: true,
          summary: 'Mandatory schema upgrade',
          markdown: '### Breaking Changes',
        },
        releases: [],
      });
    }) as unknown as typeof fetch;

    const info = await fetchReleaseOrHealthInfo({ fetchFn: customFetch });
    expect(seenUrls[0]).toBe('https://meridian.example.ts.net/api/release');
    expect(info?.currentServerVersion).toBe('99.0.0');
    setApiBaseUrlOverride(null);

    // Now test hoisted mandatory update blocking unauthenticated user on App root
    seedUnlockStatusForTests({ gateEnabled: false, unlocked: true });
    seedAuthForTests(null);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/release')) {
        return jsonResponse({
          currentServerVersion: '99.0.0',
          releaseType: 'major',
          releasedAt: '2026-12-01T00:00:00Z',
          buildSha: 'abc1234',
          minSupportedVersion: '99.0.0',
          latestRelease: {
            version: '99.0.0',
            releaseType: 'major',
            releasedAt: '2026-12-01T00:00:00Z',
            forceUpdate: true,
            summary: 'Breaking update required',
            markdown: '### Upgrade',
          },
          releases: [],
        });
      }
      return jsonResponse({});
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createTestRouter(['/'])} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mandatory-update-notice')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Sign In/i })).toBeNull();
  });

  it('ARCH-18: null FX rate displays "—" honestly without hardcoded 1.38 or NaN', () => {
    const dual = formatDualPrice(100, null, 'CAD');
    expect(dual.priceCad).toBeNull();
    expect(dual.cad).toBe('—');
    expect(dual.usd).toBe('$100.00');
    expect(dual.primary).toBe('—');
    expect(dual.secondary).toBe('$100.00');

    render(<DualPrice priceUsd={100} fxRate={null} primaryCurrency="CAD" />);
    expect(screen.getByTestId('dual-price-primary')).toHaveTextContent('—');
    expect(screen.getByTestId('dual-price-secondary')).toHaveTextContent(
      '$100.00',
    );
    expect(document.body.textContent).not.toContain('1.38');
    expect(document.body.textContent).not.toContain('NaN');
  });

  it('ARCH-22: ref-counts WS symbol subscriptions, sends unsubscribe at zero, enforces apiMutate timeout, and filters useAlerts state_sync', async () => {
    const sentFrames: Array<{ type: string; symbols: string[] }> = [];
    setWsInstanceForTests({
      readyState: 1,
      send: (raw: string) => {
        sentFrames.push(JSON.parse(raw) as { type: string; symbols: string[] });
      },
      close: () => {},
    });

    const Sub: React.FC<{ sym: string }> = ({ sym }) => {
      useLiveQuotes({ symbols: [sym], autoConnect: false });
      return null;
    };

    const { unmount: unmountA } = render(<Sub sym="NVDA" />);
    const { unmount: unmountB } = render(<Sub sym="NVDA" />);

    expect(sentFrames).toEqual([{ type: 'subscribe', symbols: ['NVDA'] }]);

    // Unmounting first subscriber keeps ref-count at 1 — no unsubscribe yet
    unmountA();
    expect(sentFrames).toHaveLength(1);

    // Unmounting second subscriber drops ref-count to 0 — sends unsubscribe
    unmountB();
    expect(sentFrames).toEqual([
      { type: 'subscribe', symbols: ['NVDA'] },
      { type: 'unsubscribe', symbols: ['NVDA'] },
    ]);

    // apiMutate timeout test
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    await expect(
      apiPost('/api/test-timeout', { ok: true }, { timeoutMs: 25 }),
    ).rejects.toThrow();

    // useAlerts state_sync domain filter test
    let alertFetchCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/api/alerts')) {
        alertFetchCount += 1;
        return jsonResponse({ rules: [], events: [] });
      }
      return jsonResponse({});
    });

    const AlertsProbe: React.FC = () => {
      useAlerts();
      return null;
    };
    render(<AlertsProbe />);

    act(() => {
      dispatchWsFrameForTests({
        type: 'state_sync',
        domain: 'watchlist',
        timestamp: new Date().toISOString(),
      });
      dispatchWsFrameForTests({
        type: 'state_sync',
        domain: 'portfolio',
        timestamp: new Date().toISOString(),
      });
    });
    expect(alertFetchCount).toBe(0);

    act(() => {
      dispatchWsFrameForTests({
        type: 'state_sync',
        domain: 'alerts',
        timestamp: new Date().toISOString(),
      });
    });
    await waitFor(() => {
      expect(alertFetchCount).toBe(1);
    });
  });

  it('ARCH-23: StocksPage rejects failed PUT honestly without claiming local save, and useWatchlist handles empty list', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/portfolio') && init?.method === 'PUT') {
        return jsonResponse({ error: 'Database write rejected' }, 500);
      }
      if (url.includes('/api/portfolio')) {
        return jsonResponse({
          positions: [],
          totalMarketValueUsd: 0,
          totalMarketValueCad: null,
          totalCostBasisUsd: 0,
          totalCostBasisCad: null,
          totalUnrealizedGainUsd: 0,
          totalUnrealizedGainCad: null,
          totalUnrealizedGainPct: 0,
          totalDayChangeUsd: 0,
          totalDayChangeCad: null,
          totalDayChangePct: 0,
          fxRate: null,
          pricedPositionsCount: 0,
          totalPositionsCount: 0,
          provenance: 'live',
          asOf: new Date().toISOString(),
        });
      }
      if (url.includes('/api/watchlist') && init?.method === 'PUT') {
        return jsonResponse({ items: [] });
      }
      return jsonResponse({});
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/stocks']}>
          <StocksPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const addBtn = await screen.findByRole('button', { name: /^Add Position$/i });
    fireEvent.click(addBtn);

    const symbolInput = screen.getByLabelText(/Stock or ETF Symbol/i);
    fireEvent.change(symbolInput, { target: { value: 'NVDA' } });

    const saveBtn = screen.getByRole('button', { name: /Save Position/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByText(/Database write rejected/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Saved NVDA on this device/i)).toBeNull();

    // Also verify useWatchlist can empty the last remaining symbol without resurrecting defaults
    let wlApi: ReturnType<typeof useWatchlist> | null = null;
    const WatchlistProbe: React.FC = () => {
      wlApi = useWatchlist();
      return <span data-testid="wl-count">{wlApi.items.length}</span>;
    };
    render(<WatchlistProbe />);

    await act(async () => {
      wlApi!.reorderWatchlist([]);
    });
    await waitFor(() => {
      expect(screen.getByTestId('wl-count')).toHaveTextContent('0');
    });
  });

  it('ARCH-24: normalizes share-class tickers (BRK.B -> BRK-B) across useQuote and useWatchlist while preserving .TO', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/api/watchlist') && init?.method === 'PUT') {
        const parsed = JSON.parse(String(init.body)) as { items: unknown[] };
        return jsonResponse({ items: parsed.items });
      }
      return jsonResponse({});
    });

    let wlApi: ReturnType<typeof useWatchlist> | null = null;
    const TickerProbe: React.FC = () => {
      const { quote } = useQuote('BRK.B');
      wlApi = useWatchlist();
      return (
        <div>
          <span data-testid="brk-price">{quote?.priceUsd ?? '—'}</span>
          <span data-testid="brk-watched">{String(wlApi.isWatched('BRK.B'))}</span>
          <span data-testid="xeqt-watched">{String(wlApi.isWatched('xeqt.to'))}</span>
        </div>
      );
    };

    render(<TickerProbe />);

    act(() => {
      dispatchWsFrameForTests({
        type: 'quote',
        timestamp: new Date().toISOString(),
        data: [makeQuote('BRK-B', 455.25)],
      });
    });
    expect(screen.getByTestId('brk-price')).toHaveTextContent('455.25');

    await act(async () => {
      wlApi!.addSymbol('BRK.B');
      wlApi!.addSymbol('xeqt.to');
    });

    expect(screen.getByTestId('brk-watched')).toHaveTextContent('true');
    expect(screen.getByTestId('xeqt-watched')).toHaveTextContent('true');
    expect(wlApi!.symbols).toContain('BRK-B');
    expect(wlApi!.symbols).toContain('XEQT.TO');
  });

  it('ARCH-25: safeExternalHref and validateApiBaseUrl enforce http(s) allowlists and computeDaysUntil works cleanly', () => {
    expect(safeExternalHref('https://www.sec.gov/Archives/edgar/doc.htm')).toBe(
      'https://www.sec.gov/Archives/edgar/doc.htm',
    );
    expect(safeExternalHref('http://example.com/news')).toBe(
      'http://example.com/news',
    );
    expect(safeExternalHref('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(safeExternalHref('vbscript:msgbox(1)')).toBeUndefined();
    expect(safeExternalHref('/relative/path')).toBeUndefined();
    expect(safeExternalHref('')).toBeUndefined();
    expect(safeExternalHref(null)).toBeUndefined();

    expect(validateApiBaseUrl('')).toEqual({ valid: true, normalized: '' });
    expect(validateApiBaseUrl('https://meridian.tailnet.ts.net/')).toEqual({
      valid: true,
      normalized: 'https://meridian.tailnet.ts.net',
    });
    expect(validateApiBaseUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateApiBaseUrl('https://evil.test/steal?x=1').valid).toBe(false);
    expect(validateApiBaseUrl('not-a-url').valid).toBe(false);

    const fixedNow = Date.parse('2026-05-01T13:30:00Z');
    expect(computeDaysUntil('2026-05-06', fixedNow)).toBe(5);
    expect(computeDaysUntil('2026-04-20', fixedNow)).toBe(0);
  });
});
