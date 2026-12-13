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
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRouter } from '../App';
import { resetAlertsForLogout } from '../hooks/useAlerts';
import {
  resetAuthForTests,
  seedAuthForTests,
  seedUnlockStatusForTests,
} from '../hooks/useAuth';
import { resetPreferencesForTests } from '../hooks/useTheme';
import { resetWatchlistForLogout } from '../hooks/useWatchlist';
import { apiGet, clearApiCache, SW_API_CACHE_NAME } from '../lib/api';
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

function buildAuthFetchMock(
  handlers?: Partial<{
    onUnlockStatus: () => Response;
    onUnlock: (passphrase: string) => Response;
    onMe: () => Response;
    onRegister: (username: string) => Response;
    onLogin: (username: string, adminSecret?: string) => Response;
    onLogout: () => Response;
  }>,
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url.includes('/api/unlock/status')) {
      if (handlers?.onUnlockStatus) return handlers.onUnlockStatus();
      return jsonResponse({ gateEnabled: false, unlocked: true });
    }
    if (url.includes('/api/unlock') && method === 'POST') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        passphrase?: string;
        token?: string;
      };
      if (handlers?.onUnlock) {
        return handlers.onUnlock(parsed.passphrase ?? parsed.token ?? '');
      }
      return jsonResponse({
        gateEnabled: true,
        unlocked: true,
        accessContext: 'remote',
      });
    }
    if (url.includes('/api/auth/me')) {
      if (handlers?.onMe) return handlers.onMe();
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
            role: 'user',
            status: 'pending',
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
        adminSecret?: string;
      };
      const username = parsed.username ?? 'user';
      if (handlers?.onLogin) {
        return handlers.onLogin(username, parsed.adminSecret);
      }
      return jsonResponse(
        {
          authenticated: true,
          user: {
            id: 'usr_login_1',
            username,
            role: parsed.adminSecret ? 'admin' : 'user',
            status: 'approved',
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

function renderApp(initialEntries: string[] = ['/']) {
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={createTestRouter(initialEntries)} />
    </QueryClientProvider>,
  );
}

describe('Meridian Unlock Gate, Waitlist Approval & Auth Flows', () => {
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
    queryClient.clear();
    resetAlertsForLogout();
    resetPreferencesForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders UnlockPage when remote gate is locked, handles 401/429, and unlocks into LoginPage without storing raw passphrase in localStorage', async () => {
    let attempts = 0;
    buildAuthFetchMock({
      onUnlock: (passphrase) => {
        attempts += 1;
        if (passphrase === 'wrong') {
          return jsonResponse(
            {
              error: 'Invalid access passphrase.',
              code: 'INVALID_ACCESS_TOKEN',
              gateEnabled: true,
              unlocked: false,
            },
            401,
          );
        }
        if (passphrase === 'throttled') {
          return jsonResponse(
            { error: 'Too many requests', code: 'RATE_LIMITED' },
            429,
          );
        }
        return jsonResponse({
          gateEnabled: true,
          unlocked: true,
          accessContext: 'remote',
        });
      },
    });

    seedUnlockStatusForTests({
      gateEnabled: true,
      unlocked: false,
      accessContext: 'remote',
    });

    renderApp();

    expect(screen.getByTestId('unlock-page')).toBeInTheDocument();
    const passInput = screen.getByLabelText('Access Passphrase');
    expect(passInput).toHaveAttribute('id', 'unlock-passphrase-input');
    expect(passInput).toHaveAttribute('type', 'password');

    // Invalid passphrase -> 401 inline alert
    fireEvent.change(passInput, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock Workspace/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Wrong access passphrase. Try again.',
    );

    // Rate limited -> 429 inline alert
    fireEvent.change(passInput, { target: { value: 'throttled' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock Workspace/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Too many unlock attempts/i,
    );

    // Valid passphrase -> transitions to LoginPage & never writes token to localStorage
    fireEvent.change(passInput, { target: { value: 'correct-secret' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock Workspace/i }));

    expect(await screen.findByLabelText('Username')).toBeInTheDocument();
    expect(attempts).toBe(3);
    expect(localStorage.getItem('meridian:serverUnlockToken')).toBeNull();
  });

  it('bypasses UnlockPage seamlessly on LAN when unlocked is true', () => {
    buildAuthFetchMock();
    seedUnlockStatusForTests({
      gateEnabled: true,
      unlocked: true,
      bypassedOnLan: true,
      accessContext: 'lan',
    });

    renderApp();

    expect(screen.queryByTestId('unlock-page')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Log In' })).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Create Account' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toHaveAttribute(
      'id',
      'username-input',
    );
  });

  it('places newly registered users on AccessStatusPage (Pending Admin Approval) and enters AppShell once approved', async () => {
    let approved = false;
    buildAuthFetchMock({
      onMe: () =>
        jsonResponse({
          authenticated: true,
          user: {
            id: 'usr_reg_1',
            username: 'Alex',
            role: 'user',
            status: approved ? 'approved' : 'pending',
            createdAt: '2026-11-28T00:00:00.000Z',
            lastLoginAt: '2026-11-28T00:00:00.000Z',
          },
        }),
    });

    renderApp();

    fireEvent.click(screen.getByRole('tab', { name: 'Create Account' }));
    expect(
      screen.getByText(/join the Meridian waitlist pending admin approval/i),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'Alex' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

    expect(
      await screen.findByRole('heading', { name: /Pending Admin Approval/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('status-username-pill')).toHaveTextContent(
      '@Alex',
    );
    expect(screen.queryByTestId('header-logout-btn')).not.toBeInTheDocument();

    // Admin approves -> clicking Check Status enters AppShell
    approved = true;
    fireEvent.click(screen.getByRole('button', { name: /Check Status/i }));

    expect(
      await screen.findByRole('navigation', { name: 'Primary' }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('header-logout-btn')).not.toBeInTheDocument();
  });

  it('keeps AccessStatusPage mounted and renders status-check-feedback when clicking Check Status while still pending', async () => {
    buildAuthFetchMock({
      onMe: () =>
        jsonResponse({
          authenticated: true,
          user: {
            id: 'usr_reg_2',
            username: 'Alex',
            role: 'user',
            status: 'pending',
            createdAt: '2026-11-28T00:00:00.000Z',
            lastLoginAt: '2026-11-28T00:00:00.000Z',
          },
        }),
    });

    seedAuthForTests({
      id: 'usr_reg_2',
      username: 'Alex',
      role: 'user',
      status: 'pending',
      createdAt: '2026-11-28T00:00:00.000Z',
      lastLoginAt: '2026-11-28T00:00:00.000Z',
    });

    renderApp();

    expect(screen.getByTestId('access-status-page')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Check Status/i }));

    const feedback = await screen.findByTestId('status-check-feedback');
    expect(feedback).toHaveTextContent(/still pending approval/i);
    expect(screen.getByTestId('access-status-page')).toBeInTheDocument();
  });

  it('renders Access Suspended screen for suspended accounts and allows logging out', async () => {
    buildAuthFetchMock({
      onLogin: (username) =>
        jsonResponse({
          authenticated: true,
          user: {
            id: 'usr_susp_1',
            username,
            role: 'user',
            status: 'suspended',
            createdAt: '2026-11-28T00:00:00.000Z',
            lastLoginAt: '2026-11-28T00:00:00.000Z',
          },
        }),
    });

    renderApp();

    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'blocked_user' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }));

    expect(
      await screen.findByRole('heading', { name: /Access Suspended/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Log Out/i }));
    expect(await screen.findByLabelText('Username')).toBeInTheDocument();
  });

  it('supports optional Admin Sign In key toggle, logs in approved users, and purges caches on logout', async () => {
    const deleteCacheMock = vi.fn().mockResolvedValue(true);
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      writable: true,
      value: { delete: deleteCacheMock },
    });

    let capturedSecret: string | undefined;
    const fetchSpy = buildAuthFetchMock({
      onLogin: (username, adminSecret) => {
        capturedSecret = adminSecret;
        return jsonResponse({
          authenticated: true,
          user: {
            id: 'usr_admin_1',
            username,
            role: 'admin',
            status: 'approved',
            createdAt: '2026-11-28T00:00:00.000Z',
            lastLoginAt: '2026-11-28T00:00:00.000Z',
          },
        });
      },
    });

    renderApp();

    expect(
      screen.queryByLabelText('Admin Access Key'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Admin Sign In/i }));
    const adminKeyInput = screen.getByLabelText('Admin Access Key');
    expect(adminKeyInput).toHaveAttribute('id', 'admin-secret-input');

    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'owner_admin' },
    });
    fireEvent.change(adminKeyInput, {
      target: { value: 'top-secret-admin-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }));

    const primaryNav = await screen.findByRole('navigation', {
      name: 'Primary',
    });
    expect(primaryNav).toBeInTheDocument();
    expect(capturedSecret).toBe('top-secret-admin-key');
    expect(screen.queryByTestId('header-logout-btn')).not.toBeInTheDocument();

    // Navigate to Settings -> Account to click Log Out
    fireEvent.click(within(primaryNav).getByRole('link', { name: /Settings/i }));
    const logoutBtn = await screen.findByRole('button', { name: 'Log Out' });

    localStorage.setItem('meridian:cache:/api/market/tickers', '{"data":{}}');
    localStorage.setItem('meridian:theme', 'twilight');
    localStorage.setItem('meridian:primaryCurrency', 'CAD');
    fireEvent.click(logoutBtn);

    await waitFor(() => {
      expect(screen.getByLabelText('Username')).toBeInTheDocument();
    });
    expect(
      localStorage.getItem('meridian:cache:/api/market/tickers'),
    ).toBeNull();
    expect(localStorage.getItem('meridian:theme')).toBeNull();
    expect(localStorage.getItem('meridian:primaryCurrency')).toBeNull();
    expect(deleteCacheMock).toHaveBeenCalledWith(SW_API_CACHE_NAME);
    expect(
      fetchSpy.mock.calls.some((call) =>
        String(call[0]).includes('/api/auth/logout'),
      ),
    ).toBe(true);
  });

  it('renders neutral INVALID_CREDENTIALS, 409 USERNAME_TAKEN, and 429 WAITLIST_FULL inline errors cleanly', async () => {
    buildAuthFetchMock({
      onLogin: () =>
        jsonResponse(
          { error: 'Invalid credentials.', code: 'INVALID_CREDENTIALS' },
          401,
        ),
      onRegister: (username) => {
        if (username === 'full_waitlist') {
          return jsonResponse(
            { error: 'Waitlist full.', code: 'WAITLIST_FULL' },
            429,
          );
        }
        return jsonResponse(
          {
            error: `Username "${username}" is already taken.`,
            code: 'USERNAME_TAKEN',
          },
          409,
        );
      },
    });

    renderApp();

    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'missing_user' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }));

    const loginAlert = await screen.findByRole('alert');
    expect(loginAlert).toHaveTextContent(
      /couldn't find that username/i,
    );
    expect(
      screen.getByRole('button', { name: 'Create Account instead' }),
    ).toBeInTheDocument();

    // Switch to Create Account -> 409 USERNAME_TAKEN
    fireEvent.click(screen.getByRole('tab', { name: 'Create Account' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'Alex' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

    const regAlert = await screen.findByRole('alert');
    expect(regAlert).toHaveTextContent('Username "Alex" is already taken.');
    expect(
      screen.getByRole('button', { name: 'Switch to Log In' }),
    ).toBeInTheDocument();

    // 429 WAITLIST_FULL
    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'full_waitlist' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /waitlist is currently full/i,
    );
  });

  it('purges caches and transitions to UnlockPage when a protected API call returns 401 LOCKED', async () => {
    const deleteCacheMock = vi.fn().mockResolvedValue(true);
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      writable: true,
      value: { delete: deleteCacheMock },
    });

    seedAuthForTests({
      id: 'usr_ok_1',
      username: 'trader1',
      role: 'user',
      status: 'approved',
      createdAt: '2026-11-28T00:00:00.000Z',
      lastLoginAt: '2026-11-28T00:00:00.000Z',
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(
        { error: 'Workspace locked', code: 'LOCKED', gateEnabled: true, unlocked: false },
        401,
      ),
    );

    renderApp();
    localStorage.setItem('meridian:cache:/api/news', '{"data":{}}');

    await expect(apiGet('/api/market/tickers')).rejects.toThrow();

    expect(await screen.findByTestId('unlock-page')).toBeInTheDocument();
    expect(localStorage.getItem('meridian:cache:/api/news')).toBeNull();
    expect(deleteCacheMock).toHaveBeenCalledWith(SW_API_CACHE_NAME);
  });
});
