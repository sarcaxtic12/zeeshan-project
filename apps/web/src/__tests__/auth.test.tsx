// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { resetAlertsForLogout } from '../hooks/useAlerts';
import { resetAuthForTests } from '../hooks/useAuth';
import { resetPortfolioForLogout } from '../hooks/usePortfolio';
import { resetPreferencesForTests } from '../hooks/useTheme';
import { resetWatchlistForLogout } from '../hooks/useWatchlist';
import { clearApiCache } from '../lib/api';
import { ScreenContextProvider } from '../lib/contextBus';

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

function buildAuthenticatedFetchMock(
  handlers?: Partial<{
    onRegister: (username: string) => Response;
    onLogin: (username: string) => Response;
    onLogout: () => Response;
  }>,
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url.includes('/api/auth/me')) {
      return jsonResponse({ authenticated: false, user: null });
    }
    if (url.includes('/api/auth/register') && method === 'POST') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        username?: string;
      };
      const username = parsed.username ?? 'user';
      if (handlers?.onRegister) {
        return handlers.onRegister(username);
      }
      return jsonResponse(
        {
          authenticated: true,
          user: {
            id: 'usr_reg_1',
            username,
            createdAt: '2026-11-28T00:00:00.000Z',
            lastLoginAt: '2026-11-28T00:00:00.000Z',
          },
        },
        201,
      );
    }
    if (url.includes('/api/auth/login') && method === 'POST') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        username?: string;
      };
      const username = parsed.username ?? 'user';
      if (handlers?.onLogin) {
        return handlers.onLogin(username);
      }
      return jsonResponse(
        {
          authenticated: true,
          user: {
            id: 'usr_login_1',
            username,
            createdAt: '2026-11-28T00:00:00.000Z',
            lastLoginAt: '2026-11-28T00:00:00.000Z',
          },
        },
        200,
      );
    }
    if (url.includes('/api/auth/logout') && method === 'POST') {
      if (handlers?.onLogout) {
        return handlers.onLogout();
      }
      return jsonResponse({ authenticated: false, user: null }, 200);
    }
    if (url.includes('/api/settings')) {
      return jsonResponse({});
    }
    if (url.includes('/api/watchlist')) {
      return jsonResponse({ items: [] });
    }
    if (url.includes('/api/portfolio')) {
      return jsonResponse({
        positions: [],
        totalCostBasisUsd: 0,
        totalCostBasisCad: 0,
        totalMarketValueUsd: 0,
        totalMarketValueCad: 0,
        totalUnrealizedGainUsd: 0,
        totalUnrealizedGainCad: 0,
        totalUnrealizedGainPct: 0,
        totalDayChangeUsd: 0,
        totalDayChangeCad: 0,
        totalDayChangePct: 0,
        fxRate: 1.38,
        pricedPositionsCount: 0,
        totalPositionsCount: 0,
        provenance: 'live',
        asOf: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    if (url.includes('/api/alerts')) {
      return jsonResponse({ rules: [], events: [] });
    }
    if (url.includes('/api/market/overview')) {
      return jsonResponse({
        tickers: [],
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
      });
    }
    if (url.includes('/api/macro')) {
      return jsonResponse({
        items: [],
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
      });
    }
    if (url.includes('/api/triage/feed')) {
      return jsonResponse({ items: [], provenance: 'live' });
    }
    if (url.includes('/api/calendar')) {
      return jsonResponse({ events: [], provenance: 'live' });
    }
    return jsonResponse({});
  });
}

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <ScreenContextProvider>
        <App />
      </ScreenContextProvider>
    </MemoryRouter>,
  );
}

describe('Meridian Username-Only Frontend Auth Gate', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.();
    } catch {
      // ignore
    }
    clearApiCache();
    installMatchMedia();
    resetAuthForTests();
    resetWatchlistForLogout();
    resetPortfolioForLogout();
    resetAlertsForLogout();
    resetPreferencesForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders LoginPage with Log In / Create Account tabs and username input when unauthenticated', () => {
    buildAuthenticatedFetchMock();
    renderApp();

    expect(
      screen.getByRole('tab', { name: 'Log In' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Create Account' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toHaveAttribute(
      'id',
      'username-input',
    );
    expect(screen.queryByTestId('header-logout-btn')).not.toBeInTheDocument();
  });

  it('registers with just a username and enters AppShell directly with no extra setup', async () => {
    const fetchSpy = buildAuthenticatedFetchMock();
    renderApp();

    fireEvent.click(screen.getByRole('tab', { name: 'Create Account' }));
    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'Zeeshan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

    expect(await screen.findByTestId('header-logout-btn')).toBeInTheDocument();
    expect(screen.getByTestId('header-username-pill')).toHaveTextContent(
      '@Zeeshan',
    );
    expect(
      fetchSpy.mock.calls.some((call) =>
        String(call[0]).includes('/api/auth/register'),
      ),
    ).toBe(true);
  });

  it('logs in with existing username and returns to LoginPage when Log Out is clicked', async () => {
    const fetchSpy = buildAuthenticatedFetchMock();
    renderApp();

    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'Zeeshan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }));

    const logoutBtn = await screen.findByTestId('header-logout-btn');
    expect(screen.getByTestId('header-username-pill')).toHaveTextContent(
      '@Zeeshan',
    );

    fireEvent.click(logoutBtn);

    await waitFor(() => {
      expect(screen.getByLabelText('Username')).toBeInTheDocument();
      expect(
        screen.queryByTestId('header-logout-btn'),
      ).not.toBeInTheDocument();
    });
    expect(
      fetchSpy.mock.calls.some((call) =>
        String(call[0]).includes('/api/auth/logout'),
      ),
    ).toBe(true);
  });

  it('renders inline errors cleanly on 404 (USER_NOT_FOUND) and 409 (USERNAME_TAKEN)', async () => {
    buildAuthenticatedFetchMock({
      onLogin: (username) =>
        jsonResponse(
          {
            error: `No account found for "${username}".`,
            code: 'USER_NOT_FOUND',
          },
          404,
        ),
      onRegister: (username) =>
        jsonResponse(
          {
            error: `Username "${username}" is already taken.`,
            code: 'USERNAME_TAKEN',
          },
          409,
        ),
    });

    renderApp();

    // 404 on Log In
    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'missing_user' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }));

    const loginAlert = await screen.findByRole('alert');
    expect(loginAlert).toHaveTextContent('No account found for "missing_user".');
    expect(
      screen.getByRole('button', { name: 'Create Account instead' }),
    ).toBeInTheDocument();

    // Switch via inline helper button -> clears error, then test 409 on Create Account
    fireEvent.click(
      screen.getByRole('button', { name: 'Create Account instead' }),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'Zeeshan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

    const regAlert = await screen.findByRole('alert');
    expect(regAlert).toHaveTextContent('Username "Zeeshan" is already taken.');
    expect(
      screen.getByRole('button', { name: 'Switch to Log In' }),
    ).toBeInTheDocument();
  });
});
