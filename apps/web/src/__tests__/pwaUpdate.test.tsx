import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  APP_VERSION,
  type ReleaseEntry,
  type ReleaseInfoResponse,
} from '@meridian/shared';
import { AppSnackbarHost, dismissSnackbar } from '../design-system';
import { AppShell } from '../components/layout/AppShell';
import { UpdatePromptModal } from '../components/layout/UpdatePromptModal';
import {
  PWA_UPDATED_TO_KEY,
  SNOOZE_DURATION_MS,
  SW_ACTIVATE_TIMEOUT_MS,
  buildCacheBustUrl,
  clearWorkboxPrecaches,
  purgeAllPwaCaches,
  usePwaUpdate,
  type PwaUpdateState,
  type RegisterSwFn,
  type RegisterSwOptions,
  type UsePwaUpdateOptions,
} from '../hooks/usePwaUpdate';

function makeReleaseEntry(
  overrides: Partial<ReleaseEntry> & { version: string },
): ReleaseEntry {
  return {
    tag: `v${overrides.version}`,
    releaseType: overrides.releaseType ?? 'minor',
    releasedAt: overrides.releasedAt ?? '2026-12-02T10:00:00.000Z',
    buildSha: overrides.buildSha ?? 'abc1234',
    forceUpdate: overrides.forceUpdate ?? false,
    summary: overrides.summary ?? `Release ${overrides.version} summary`,
    sections: overrides.sections ?? {
      breaking: [],
      features: [`Feature in ${overrides.version}`],
      fixes: [],
      other: [],
    },
    markdown:
      overrides.markdown ??
      `### What's New\n- Feature in ${overrides.version}\n`,
    ...overrides,
  };
}

function makeReleaseInfo(
  overrides: Partial<ReleaseInfoResponse>,
): ReleaseInfoResponse {
  const currentServerVersion = overrides.currentServerVersion ?? '2.2.0';
  const latestRelease =
    overrides.latestRelease !== undefined
      ? overrides.latestRelease
      : makeReleaseEntry({
          version: currentServerVersion,
          releaseType: overrides.releaseType ?? 'minor',
          forceUpdate: overrides.releaseType === 'major',
        });
  return {
    currentServerVersion,
    releaseType: overrides.releaseType ?? 'minor',
    releasedAt: '2026-12-02T10:00:00.000Z',
    buildSha: 'abc1234',
    minSupportedVersion: overrides.minSupportedVersion ?? '2.0.0',
    latestRelease,
    releases:
      overrides.releases ?? (latestRelease ? [latestRelease] : []),
  };
}

function HookHarness({
  options,
  onState,
}: {
  options?: UsePwaUpdateOptions;
  onState?: (state: PwaUpdateState) => void;
}) {
  const state = usePwaUpdate(options);
  onState?.(state);
  return (
    <>
      <UpdatePromptModal
        isOpen={state.isModalOpen}
        isMandatory={state.isMandatory}
        isUpdating={state.isUpdating}
        currentVersion={state.currentVersion}
        targetVersion={state.targetVersion}
        latestRelease={state.latestRelease}
        earlierReleases={state.earlierReleases}
        onApplyUpdate={state.applyUpdate}
        onSnooze={state.snoozeUpdate}
      />
      <AppSnackbarHost />
    </>
  );
}

describe('usePwaUpdate, UpdatePromptModal & AppShell update gate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    act(() => {
      dismissSnackbar();
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('triggers SW registration.update() on registration, visibilitychange, focus, and online', async () => {
    const updateMock = vi.fn().mockResolvedValue(undefined);
    const registration = {
      update: updateMock,
    } as unknown as ServiceWorkerRegistration;
    let capturedOpts: RegisterSwOptions | undefined;

    const registerSwFn: RegisterSwFn = (opts) => {
      capturedOpts = opts;
      opts?.onRegisteredSW?.('/sw.js', registration);
      return vi.fn().mockResolvedValue(undefined);
    };

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          makeReleaseInfo({
            currentServerVersion: '2.0.0',
            latestRelease: makeReleaseEntry({ version: '2.0.0' }),
          }),
        ),
        { status: 200 },
      ),
    );

    render(
      <HookHarness
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          currentVersion: '2.0.0',
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(capturedOpts?.immediate).toBe(true);
    expect(updateMock).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
    });

    expect(updateMock).toHaveBeenCalledTimes(4);
  });

  it('opens minor update popup, supports "Maybe later" 15m snooze, and reopens on visibilitychange resume', async () => {
    const releaseInfo = makeReleaseInfo({
      currentServerVersion: '2.2.0',
      releaseType: 'minor',
      minSupportedVersion: '2.0.0',
      latestRelease: makeReleaseEntry({
        version: '2.2.0',
        releaseType: 'minor',
        summary: 'Added interactive release notes modal',
      }),
    });

    const fetchFn = vi.fn().mockImplementation(async (input) => {
      if (String(input).includes('/api/release')) {
        return new Response(JSON.stringify(releaseInfo), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const registerSwFn: RegisterSwFn = () => vi.fn().mockResolvedValue(undefined);

    const latestStateRef: { current: PwaUpdateState | null } = { current: null };

    render(
      <HookHarness
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          currentVersion: '2.1.0',
        }}
        onState={(s) => {
          latestStateRef.current = s;
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latestStateRef.current?.updateAvailable).toBe(true);
    expect(latestStateRef.current?.isMandatory).toBe(false);
    expect(latestStateRef.current?.isModalOpen).toBe(true);
    expect(screen.getByText('Update Available')).toBeTruthy();
    expect(screen.getByTestId('update-version-delta').textContent).toContain(
      'v2.1.0 → v2.2.0',
    );
    expect(
      screen.getByText('Added interactive release notes modal'),
    ).toBeTruthy();

    // Dismiss with "Maybe later" -> snoozes for 15m
    fireEvent.click(screen.getByTestId('update-maybe-later-btn'));

    expect(latestStateRef.current?.isModalOpen).toBe(false);
    expect(latestStateRef.current?.isSnoozed).toBe(true);

    // After 15 minutes, modal reopens
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SNOOZE_DURATION_MS);
    });

    expect(latestStateRef.current?.isSnoozed).toBe(false);
    expect(latestStateRef.current?.isModalOpen).toBe(true);

    // Snooze again, then simulate app resume via visibilitychange -> visible
    fireEvent.click(screen.getByTestId('update-maybe-later-btn'));
    expect(latestStateRef.current?.isModalOpen).toBe(false);
    expect(latestStateRef.current?.isSnoozed).toBe(true);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });

    expect(latestStateRef.current?.isSnoozed).toBe(false);
    expect(latestStateRef.current?.isModalOpen).toBe(true);
  });

  it('expands "Read more" to show markdown notes and collapsible "Earlier releases"', async () => {
    const v230 = makeReleaseEntry({
      version: '2.3.0',
      releaseType: 'minor',
      summary: 'Watchlist presets & alerts polish',
      markdown: "### What's New\n- Watchlist presets\n### Fixes & Improvements\n- Faster sync",
    });
    const v220 = makeReleaseEntry({
      version: '2.2.0',
      releaseType: 'minor',
      summary: 'Interactive update popup',
      markdown: "### What's New\n- Release notes sheet",
    });
    const v200 = makeReleaseEntry({
      version: '2.0.0',
      releaseType: 'major',
      summary: 'Pill-First UI overhaul',
      markdown: '### Breaking Changes\n- New Pill-First UI',
    });

    const releaseInfo = makeReleaseInfo({
      currentServerVersion: '2.3.0',
      releaseType: 'minor',
      minSupportedVersion: '2.0.0',
      latestRelease: v230,
      releases: [v230, v220, v200],
    });

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(releaseInfo), { status: 200 }),
    );
    const registerSwFn: RegisterSwFn = () => vi.fn().mockResolvedValue(undefined);

    render(
      <HookHarness
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          currentVersion: '2.1.0',
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Initially compact (sm)
    expect(screen.getByTestId('glass-sheet').className).toContain('max-w-sm');
    expect(screen.queryByTestId('update-release-notes-expanded')).toBeNull();

    // Expand via "Read more"
    fireEvent.click(screen.getByTestId('update-read-more-btn'));
    await act(async () => {
      await vi.dynamicImportSettled();
      await Promise.resolve();
    });

    expect(screen.getByTestId('glass-sheet').className).toContain('max-w-4xl');
    expect(screen.getByTestId('update-release-notes-expanded')).toBeTruthy();
    expect(screen.getByText('Watchlist presets')).toBeTruthy();
    expect(screen.getByText('Faster sync')).toBeTruthy();

    // Only v2.2.0 is strictly newer than 2.1.0 and not latest (v2.3.0)
    const earlierToggle = screen.getByTestId('earlier-releases-toggle');
    expect(earlierToggle.textContent).toContain('Earlier releases (1)');
    expect(earlierToggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(earlierToggle);
    expect(earlierToggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('earlier-releases-list')).toBeTruthy();
    expect(screen.getByText('v2.2.0')).toBeTruthy();
    expect(screen.queryByText('v2.0.0')).toBeNull();

    // Collapse back via "Show less"
    fireEvent.click(screen.getByTestId('update-read-more-btn'));
    expect(screen.getByTestId('glass-sheet').className).toContain('max-w-sm');
  });

  it('wires AppShell top-bar "Update" pill buttons for minor updates and hard-locks workspace on mandatory major updates', async () => {
    const minorInfo = makeReleaseInfo({
      currentServerVersion: '99.1.0',
      releaseType: 'minor',
      minSupportedVersion: APP_VERSION,
      latestRelease: makeReleaseEntry({
        version: '99.1.0',
        releaseType: 'minor',
        summary: 'Same-major minor release',
      }),
    });

    // Wait: 99.1.0 vs APP_VERSION (2.x) has serverMajor > clientMajor so isMandatory would be true.
    // Construct a true same-major minor version (e.g. bump minor of APP_VERSION):
    const [maj, min] = APP_VERSION.split('.').map(Number);
    const nextMinorVersion = `${maj}.${(min || 0) + 1}.0`;
    const sameMajorMinorInfo = makeReleaseInfo({
      currentServerVersion: nextMinorVersion,
      releaseType: 'minor',
      minSupportedVersion: APP_VERSION,
      latestRelease: makeReleaseEntry({
        version: nextMinorVersion,
        releaseType: 'minor',
        summary: 'Same-major minor release',
      }),
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        if (String(input).includes('/api/release')) {
          return new Response(JSON.stringify(sameMajorMinorInfo), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell>
          <div data-testid="workspace-content">Dashboard Content</div>
        </AppShell>
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Workspace is rendered, Update button in desktop & mobile headers, modal open
    expect(screen.getByTestId('workspace-content')).toBeTruthy();
    expect(screen.getByTestId('header-update-btn')).toBeTruthy();
    expect(screen.getByTestId('mobile-header-update-btn')).toBeTruthy();
    expect(screen.getByTestId('update-prompt-modal')).toBeTruthy();

    // Snooze via "Maybe later" -> modal closes, top-bar "Update" pill button reopens it
    fireEvent.click(screen.getByTestId('update-maybe-later-btn'));
    expect(screen.queryByTestId('update-prompt-modal')).toBeNull();

    fireEvent.click(screen.getByTestId('header-update-btn'));
    expect(screen.getByTestId('update-prompt-modal')).toBeTruthy();

    unmount();

    // Now simulate mandatory major update (e.g. 99.0.0)
    fetchSpy.mockImplementation(async (input) => {
      if (String(input).includes('/api/release')) {
        return new Response(
          JSON.stringify({
            ...minorInfo,
            currentServerVersion: '99.0.0',
            releaseType: 'major',
            minSupportedVersion: '99.0.0',
            latestRelease: makeReleaseEntry({
              version: '99.0.0',
              releaseType: 'major',
              forceUpdate: true,
              summary: 'Breaking major release',
            }),
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell>
          <div data-testid="workspace-content">Dashboard Content</div>
        </AppShell>
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Hard-locked: workspace & nav chrome omitted, non-dismissible modal shown
    expect(screen.queryByTestId('workspace-content')).toBeNull();
    expect(screen.queryByTestId('header-update-btn')).toBeNull();
    expect(screen.getByText('Required Major Update')).toBeTruthy();
    expect(screen.getByTestId('mandatory-update-notice')).toBeTruthy();
    expect(screen.queryByTestId('update-maybe-later-btn')).toBeNull();
    expect(screen.queryByLabelText('Close sheet')).toBeNull();

    // Backdrop click & Escape do NOT dismiss mandatory modal
    fireEvent.click(screen.getByTestId('glass-sheet-backdrop'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('update-prompt-modal')).toBeTruthy();
  });

  it('purges all CacheStorage buckets, preserves localStorage, calls updateSW(true) with fallback guard on "Update Now", and shows post-reload toast', async () => {
    const deleteMock = vi.fn().mockResolvedValue(true);
    const cacheStorage = {
      keys: vi
        .fn()
        .mockResolvedValue([
          'workbox-precache-v2-https://meridian.local/',
          'meridian-v2-api-cache',
          'vite-chunk-runtime-cache',
        ]),
      delete: deleteMock,
    } as unknown as CacheStorage;

    localStorage.setItem('meridian:theme', 'daylight');

    const updateSwMock = vi.fn().mockResolvedValue(undefined);
    let capturedOpts: RegisterSwOptions | undefined;
    const registerSwFn: RegisterSwFn = (opts) => {
      capturedOpts = opts;
      return updateSwMock;
    };

    const releaseInfo = makeReleaseInfo({
      currentServerVersion: '2.4.0',
      releaseType: 'minor',
      latestRelease: makeReleaseEntry({ version: '2.4.0' }),
    });
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(releaseInfo), { status: 200 }),
    );
    const reloadFn = vi.fn();

    const { unmount } = render(
      <HookHarness
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          cacheStorage,
          reloadFn,
          currentVersion: '2.3.0',
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Simulate SW onNeedRefresh firing
    await act(async () => {
      capturedOpts?.onNeedRefresh?.();
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('update-now-btn'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(deleteMock).toHaveBeenCalledTimes(3);
    expect(deleteMock).toHaveBeenCalledWith(
      'workbox-precache-v2-https://meridian.local/',
    );
    expect(deleteMock).toHaveBeenCalledWith('meridian-v2-api-cache');
    expect(deleteMock).toHaveBeenCalledWith('vite-chunk-runtime-cache');
    expect(localStorage.getItem('meridian:theme')).toBe('daylight');
    expect(sessionStorage.getItem(PWA_UPDATED_TO_KEY)).toBe('2.4.0');
    expect(updateSwMock).toHaveBeenCalledWith(true);

    // If waiting worker activation does not reload within 1500ms, fallback guard triggers reloadFn
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SW_ACTIVATE_TIMEOUT_MS);
    });
    expect(reloadFn).toHaveBeenCalledTimes(1);

    unmount();

    // Post-reload startup displays "Updated to v2.4.0" toast once and clears sessionStorage
    const fetchSame = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          makeReleaseInfo({
            currentServerVersion: '2.4.0',
            latestRelease: makeReleaseEntry({ version: '2.4.0' }),
          }),
        ),
        { status: 200 },
      ),
    );

    render(
      <HookHarness
        options={{
          registerSwFn: () => vi.fn().mockResolvedValue(undefined),
          fetchFn: fetchSame as unknown as typeof fetch,
          currentVersion: '2.4.0',
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('Updated to v2.4.0')).toBeTruthy();
    expect(sessionStorage.getItem(PWA_UPDATED_TO_KEY)).toBeNull();
  });

  it('purgeAllPwaCaches and clearWorkboxPrecaches alias delete every CacheStorage bucket (precache + runtime)', async () => {
    const deleteMock = vi.fn().mockResolvedValue(true);
    const cacheStorage = {
      keys: vi
        .fn()
        .mockResolvedValue([
          'workbox-precache-v2-a',
          'WORKBOX-PRECACHE-v2-b',
          'meridian-v2-api-cache',
          'meridian-runtime-chunks',
        ]),
      delete: deleteMock,
    } as unknown as CacheStorage;

    const purgedCount = await purgeAllPwaCaches(cacheStorage);
    expect(purgedCount).toBe(4);
    expect(deleteMock).toHaveBeenCalledWith('workbox-precache-v2-a');
    expect(deleteMock).toHaveBeenCalledWith('WORKBOX-PRECACHE-v2-b');
    expect(deleteMock).toHaveBeenCalledWith('meridian-v2-api-cache');
    expect(deleteMock).toHaveBeenCalledWith('meridian-runtime-chunks');

    deleteMock.mockClear();
    const aliasCount = await clearWorkboxPrecaches(cacheStorage);
    expect(aliasCount).toBe(4);
    expect(deleteMock).toHaveBeenCalledTimes(4);
  });

  it('unregisters stale Service Workers and triggers reload when /api/release detects a newer version without a waiting SW', async () => {
    const deleteMock = vi.fn().mockResolvedValue(true);
    const cacheStorage = {
      keys: vi
        .fn()
        .mockResolvedValue([
          'workbox-precache-v2-stale',
          'meridian-v2-api-cache',
        ]),
      delete: deleteMock,
    } as unknown as CacheStorage;

    const regUpdateMock = vi.fn().mockResolvedValue(undefined);
    const unregisterOne = vi.fn().mockResolvedValue(true);
    const unregisterTwo = vi.fn().mockResolvedValue(true);
    const activeRegistration = {
      update: regUpdateMock,
      unregister: unregisterOne,
    } as unknown as ServiceWorkerRegistration;
    const staleRegistration = {
      update: vi.fn().mockResolvedValue(undefined),
      unregister: unregisterTwo,
    } as unknown as ServiceWorkerRegistration;

    const getRegistrationsMock = vi
      .fn()
      .mockResolvedValue([activeRegistration, staleRegistration]);

    const updateSwMock = vi.fn().mockResolvedValue(undefined);
    const registerSwFn: RegisterSwFn = (opts) => {
      opts?.onRegisteredSW?.('/sw.js', activeRegistration);
      return updateSwMock;
    };

    const releaseInfo = makeReleaseInfo({
      currentServerVersion: '2.5.0',
      releaseType: 'minor',
      latestRelease: makeReleaseEntry({ version: '2.5.0' }),
    });
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(releaseInfo), { status: 200 }),
    );
    const reloadFn = vi.fn();

    render(
      <HookHarness
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          cacheStorage,
          serviceWorker: { getRegistrations: getRegistrationsMock },
          reloadFn,
          currentVersion: '2.4.0',
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // onNeedRefresh never fired (common on Firefox Android); clicking Update Now must purge caches,
    // check registration.update(), unregister stale SWs, and trigger reloadFn
    await act(async () => {
      fireEvent.click(screen.getByTestId('update-now-btn'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(deleteMock).toHaveBeenCalledTimes(2);
    expect(regUpdateMock).toHaveBeenCalled();
    expect(updateSwMock).not.toHaveBeenCalled();
    expect(getRegistrationsMock).toHaveBeenCalledTimes(1);
    expect(unregisterOne).toHaveBeenCalledTimes(1);
    expect(unregisterTwo).toHaveBeenCalledTimes(1);
    expect(reloadFn).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(PWA_UPDATED_TO_KEY)).toBe('2.5.0');
  });

  it('strips transient _v cache-bust query param on boot via history.replaceState while preserving path, params, and hash', async () => {
    const initialHref = window.location.href;
    window.history.replaceState(
      { fromTest: true },
      '',
      '/settings?tab=admin&_v=2.5.0#logs',
    );
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState');

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          makeReleaseInfo({
            currentServerVersion: '2.5.0',
            latestRelease: makeReleaseEntry({ version: '2.5.0' }),
          }),
        ),
        { status: 200 },
      ),
    );

    render(
      <HookHarness
        options={{
          registerSwFn: () => vi.fn().mockResolvedValue(undefined),
          fetchFn: fetchFn as unknown as typeof fetch,
          currentVersion: '2.5.0',
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(replaceStateSpy).toHaveBeenCalledWith(
      { fromTest: true },
      '',
      '/settings?tab=admin#logs',
    );
    expect(window.location.pathname).toBe('/settings');
    expect(window.location.search).toBe('?tab=admin');
    expect(window.location.hash).toBe('#logs');

    // Verify buildCacheBustUrl appends _v while preserving existing path, query, and hash
    expect(
      buildCacheBustUrl('https://meridian.local/settings?tab=admin#logs', '2.6.0'),
    ).toBe('https://meridian.local/settings?tab=admin&_v=2.6.0#logs');

    // Restore original URL for subsequent tests
    const restored = new URL(initialHref);
    window.history.replaceState(
      null,
      '',
      `${restored.pathname}${restored.search}${restored.hash}`,
    );
  });
});
