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
import type { AdminUserSummary } from '@meridian/shared';
import { createTestRouter } from '../App';
import { resetAlertsForLogout } from '../hooks/useAlerts';
import { resetAuthForTests, seedAuthForTests } from '../hooks/useAuth';
import { resetPreferencesForTests } from '../hooks/useTheme';
import { resetWatchlistForLogout } from '../hooks/useWatchlist';
import { clearApiCache } from '../lib/api';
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

const ADMIN_USER = {
  id: 'usr_admin_1',
  username: 'owner_admin',
  role: 'admin' as const,
  status: 'approved' as const,
  createdAt: '2026-11-28T10:00:00.000Z',
  lastLoginAt: '2026-11-28T12:00:00.000Z',
};

const REGULAR_USER = {
  id: 'usr_regular_1',
  username: 'alice',
  role: 'user' as const,
  status: 'approved' as const,
  createdAt: '2026-11-28T10:05:00.000Z',
  lastLoginAt: '2026-11-28T11:55:00.000Z',
};

function renderAppAt(route: string) {
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={createTestRouter([route])} />
    </QueryClientProvider>,
  );
}

describe('Meridian Admin Console & Role Gating', () => {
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

  it('hides Admin nav pill and Settings Admin Portal option for non-admin users, and redirects /admin to /', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/market/overview')) {
        return jsonResponse({ tickers: [], quotes: [], provenance: 'live' });
      }
      if (url.includes('/api/macro')) {
        return jsonResponse({ items: [], provenance: 'live' });
      }
      if (url.includes('/api/triage/feed')) {
        return jsonResponse({ items: [], provenance: 'live' });
      }
      if (url.includes('/api/calendar')) {
        return jsonResponse({ events: [], provenance: 'live' });
      }
      return jsonResponse({});
    });

    seedAuthForTests(REGULAR_USER);
    renderAppAt('/admin');

    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    expect(
      within(primaryNav).queryByRole('link', { name: /Admin/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('admin-page')).not.toBeInTheDocument();

    // Navigating to /settings must not expose the Admin Portal menu option
    fireEvent.click(within(primaryNav).getByRole('link', { name: /Settings/i }));
    expect(
      await screen.findByTestId('settings-delete-account-btn'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('settings-admin-switcher'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: /Admin Portal/i }),
    ).not.toBeInTheDocument();
  });

  it('keeps 4-tab Primary nav (no standalone Admin tab), redirects /admin to /settings?tab=admin, embeds Admin Portal in Settings, and hides Delete Account for admins', async () => {
    const calledEndpoints: Array<{ method: string; url: string }> = [];

    let usersState: AdminUserSummary[] = [
      { ...ADMIN_USER, activeSessionCount: 2 },
      {
        id: 'usr_pending_1',
        username: 'bob_waitlist',
        role: 'user' as const,
        status: 'pending' as const,
        createdAt: '2026-11-28T11:00:00.000Z',
        lastLoginAt: '2026-11-28T11:00:00.000Z',
        activeSessionCount: 1,
      },
      {
        ...REGULAR_USER,
        activeSessionCount: 1,
      },
    ];

    const sampleLogs = [
      {
        id: 102,
        createdAt: '2026-11-28T12:10:00.000Z',
        eventType: 'admin_approve',
        userId: ADMIN_USER.id,
        username: 'owner_admin',
        ip: '10.0.0.42',
        route: '/api/admin/users/usr_pending_1/approve',
        statusCode: 200,
        metadata: { targetUsername: 'bob_waitlist' },
      },
      {
        id: 101,
        createdAt: '2026-11-28T12:05:00.000Z',
        eventType: 'register',
        userId: 'usr_pending_1',
        username: 'bob_waitlist',
        ip: '203.0.113.10',
        route: '/api/auth/register',
        statusCode: 201,
        metadata: { status: 'pending' },
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calledEndpoints.push({ method, url });

      if (url.includes('/api/admin/users/usr_pending_1/approve') && method === 'POST') {
        usersState = usersState.map((u) =>
          u.id === 'usr_pending_1' ? { ...u, status: 'approved' as const } : u,
        );
        return jsonResponse({ ok: true, user: usersState[1] });
      }
      if (url.includes('/api/admin/users/usr_regular_1/suspend') && method === 'POST') {
        usersState = usersState.map((u) =>
          u.id === 'usr_regular_1'
            ? { ...u, status: 'suspended' as const, activeSessionCount: 0 }
            : u,
        );
        return jsonResponse({ ok: true, user: usersState[2], revokedSessions: 1 });
      }
      if (url.includes('/api/admin/users/usr_pending_1/force-logout') && method === 'POST') {
        usersState = usersState.map((u) =>
          u.id === 'usr_pending_1' ? { ...u, activeSessionCount: 0 } : u,
        );
        return jsonResponse({ ok: true, revokedSessions: 1 });
      }
      if (url.includes('/api/admin/users/usr_regular_1') && method === 'DELETE') {
        usersState = usersState.filter((u) => u.id !== 'usr_regular_1');
        return jsonResponse({ ok: true, deletedUserId: 'usr_regular_1' });
      }
      if (url.includes('/api/admin/users') && method === 'GET') {
        return jsonResponse({
          users: usersState,
          pendingCount: usersState.filter((u) => u.status === 'pending').length,
          maxPendingUsers: 25,
        });
      }
      if (url.includes('/api/admin/logs') && method === 'GET') {
        const parsedUrl = new URL(url, 'http://localhost');
        const ev = parsedUrl.searchParams.get('eventType');
        const uname = parsedUrl.searchParams.get('username');
        const filtered = sampleLogs.filter((l) => {
          if (ev && l.eventType !== ev) return false;
          if (uname && !l.username?.toLowerCase().includes(uname.toLowerCase())) {
            return false;
          }
          return true;
        });
        return jsonResponse({
          logs: filtered,
          total: filtered.length,
          retentionDays: 30,
          maxRows: 5000,
        });
      }
      return jsonResponse({});
    });

    seedAuthForTests(ADMIN_USER);
    const { container } = renderAppAt('/admin');

    // Primary nav must NOT have a standalone Admin link; Settings link is active
    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    expect(
      within(primaryNav).queryByRole('link', { name: /Admin/i }),
    ).not.toBeInTheDocument();
    const settingsNavLink = within(primaryNav).getByRole('link', {
      name: /Settings/i,
    });
    expect(settingsNavLink).toHaveAttribute('aria-current', 'page');

    // Settings menu switcher shows Settings | Admin Portal with Admin Portal active
    const switcher = screen.getByTestId('settings-admin-switcher');
    expect(
      within(switcher).getByRole('tab', { name: /Admin Portal/i }),
    ).toHaveAttribute('aria-selected', 'true');

    // Summary stats & user rows loaded
    expect(await screen.findByTestId('admin-user-row-bob_waitlist')).toBeInTheDocument();
    expect(screen.getByTestId('stat-total-users')).toHaveTextContent('3');
    expect(screen.getByTestId('stat-pending-users')).toHaveTextContent('1 / 25');
    expect(screen.getByTestId('stat-approved-users')).toHaveTextContent('2');
    expect(screen.getByTestId('stat-active-sessions')).toHaveTextContent('4');

    // Self-protection: admin's own row disables Suspend, Force Logout, Delete
    const selfRow = screen.getByTestId('admin-user-row-owner_admin');
    expect(within(selfRow).getByRole('button', { name: 'Suspend' })).toBeDisabled();
    expect(
      within(selfRow).getByRole('button', { name: 'Force Logout' }),
    ).toBeDisabled();
    expect(within(selfRow).getByRole('button', { name: 'Delete' })).toBeDisabled();

    // Approve pending user
    const bobRow = screen.getByTestId('admin-user-row-bob_waitlist');
    fireEvent.click(within(bobRow).getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(
        calledEndpoints.some(
          (c) =>
            c.method === 'POST' &&
            c.url.includes('/api/admin/users/usr_pending_1/approve'),
        ),
      ).toBe(true);
    });

    // Force logout bob
    fireEvent.click(
      within(screen.getByTestId('admin-user-row-bob_waitlist')).getByRole(
        'button',
        { name: 'Force Logout' },
      ),
    );
    await waitFor(() => {
      expect(
        calledEndpoints.some(
          (c) =>
            c.method === 'POST' &&
            c.url.includes('/api/admin/users/usr_pending_1/force-logout'),
        ),
      ).toBe(true);
    });

    // Suspend alice
    const aliceRow = screen.getByTestId('admin-user-row-alice');
    fireEvent.click(within(aliceRow).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => {
      expect(
        calledEndpoints.some(
          (c) =>
            c.method === 'POST' &&
            c.url.includes('/api/admin/users/usr_regular_1/suspend'),
        ),
      ).toBe(true);
    });

    // Delete alice with inline confirm
    fireEvent.click(
      within(screen.getByTestId('admin-user-row-alice')).getByRole('button', {
        name: 'Delete',
      }),
    );
    fireEvent.click(
      within(screen.getByTestId('admin-user-row-alice')).getByRole('button', {
        name: 'Confirm Delete',
      }),
    );
    await waitFor(() => {
      expect(
        screen.queryByTestId('admin-user-row-alice'),
      ).not.toBeInTheDocument();
    });

    // Switch to Activity Logs tab & test filters
    fireEvent.click(screen.getByRole('tab', { name: /Activity Logs/i }));
    expect(await screen.findByTestId('retention-badge')).toHaveTextContent(
      'Max 5,000 rows · 30d',
    );
    expect(screen.getByTestId('activity-log-row-102')).toBeInTheDocument();
    expect(screen.getByTestId('activity-log-row-101')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by event type'), {
      target: { value: 'register' },
    });
    await waitFor(() => {
      expect(
        screen.queryByTestId('activity-log-row-102'),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('activity-log-row-101')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Filter logs by username'), {
      target: { value: 'bob_waitlist' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      expect(
        calledEndpoints.some(
          (c) =>
            c.url.includes('/api/admin/logs') &&
            c.url.includes('eventType=register') &&
            c.url.includes('username=bob_waitlist'),
        ),
      ).toBe(true);
    });

    // Switching back to Settings tab shows Account card WITHOUT Delete Account for admin
    fireEvent.click(within(switcher).getByRole('tab', { name: /^Settings$/i }));
    expect(
      await screen.findByRole('heading', { name: /Profile & Username/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('@owner_admin').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.queryByTestId('settings-delete-account-btn'),
    ).not.toBeInTheDocument();

    // Flat 2D Pill UI invariant check
    expect(container.querySelector('.lg-droplet')).toBeNull();
    expect(container.querySelector('.lg-specular-layer')).toBeNull();
    expect(container.querySelector('.lg-specular-rim')).toBeNull();
    expect(container.innerHTML).not.toContain('backdrop-blur');
    expect(container.innerHTML).not.toContain('backdrop-filter');
  });

  it('allows regular users to self-delete their account via step-up reauth + DELETE /api/account and logs them out', async () => {
    let reauthCalled = false;
    let deleteAccountCalled = false;
    let legacyDeleteCalled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/auth/reauth') && method === 'POST') {
        reauthCalled = true;
        return jsonResponse(
          { ok: true, reauthenticatedAt: new Date().toISOString() },
          200,
        );
      }
      if (url.includes('/api/account') && method === 'DELETE') {
        deleteAccountCalled = true;
        return jsonResponse({ ok: true, deletedUserId: REGULAR_USER.id }, 200);
      }
      if (url.includes('/api/auth/me') && method === 'DELETE') {
        legacyDeleteCalled = true;
        return jsonResponse({ error: 'Retired' }, 410);
      }
      return jsonResponse({});
    });

    seedAuthForTests(REGULAR_USER);
    renderAppAt('/settings?section=account');

    const deleteBtn = await screen.findByTestId('settings-delete-account-btn');
    fireEvent.click(deleteBtn);

    fireEvent.click(await screen.findByTestId('delete-reauth-btn'));
    await screen.findByTestId('delete-reauth-verified-badge');

    fireEvent.change(screen.getByTestId('settings-delete-confirm-input'), {
      target: { value: REGULAR_USER.username },
    });

    const confirmBtn = screen.getByTestId(
      'settings-confirm-delete-account-btn',
    );
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(reauthCalled).toBe(true);
      expect(deleteAccountCalled).toBe(true);
      expect(legacyDeleteCalled).toBe(false);
      expect(screen.getByLabelText('Username')).toBeInTheDocument();
    });
  });
});
