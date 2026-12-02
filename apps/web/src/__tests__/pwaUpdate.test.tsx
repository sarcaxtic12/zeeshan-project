import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  AppSnackbarHost,
  dismissSnackbar,
} from '../design-system';
import {
  PWA_RELOAD_ATTEMPT_KEY,
  PWA_UPDATED_TO_KEY,
  clearWorkboxPrecaches,
  usePwaUpdate,
  type RegisterSwFn,
  type RegisterSwOptions,
  type UsePwaUpdateOptions,
} from '../hooks/usePwaUpdate';

function TestHost({ options }: { options?: UsePwaUpdateOptions }) {
  usePwaUpdate(options);
  return <AppSnackbarHost />;
}

describe('usePwaUpdate & PWA auto-update', () => {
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

  it('triggers SW registration.update() on initial registration, visibilitychange, focus, and online', async () => {
    const updateMock = vi.fn().mockResolvedValue(undefined);
    const registration = { update: updateMock } as unknown as ServiceWorkerRegistration;
    let capturedOpts: RegisterSwOptions | undefined;

    const registerSwFn: RegisterSwFn = (opts) => {
      capturedOpts = opts;
      opts?.onRegisteredSW?.('/sw.js', registration);
      return vi.fn().mockResolvedValue(undefined);
    };

    const fetchFn = vi.fn().mockResolvedValue({
      json: async () => ({ version: '2.0.0' }),
    } as Response);

    render(
      <TestHost
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          currentVersion: '2.0.0',
        }}
      />,
    );

    // Flush setupServiceWorker microtask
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

  it('auto-updates on server version mismatch during open/resume, clears only workbox precaches, and respects reload loop guard', async () => {
    const deleteMock = vi.fn().mockResolvedValue(true);
    const cacheStorage = {
      keys: vi
        .fn()
        .mockResolvedValue([
          'workbox-precache-v2-https://meridian.local/',
          'meridian-v2-api-cache',
        ]),
      delete: deleteMock,
    } as unknown as CacheStorage;

    localStorage.setItem('meridian:theme', 'daylight');

    const updateMock = vi.fn().mockResolvedValue(undefined);
    const registration = { update: updateMock } as unknown as ServiceWorkerRegistration;
    const registerSwFn: RegisterSwFn = (opts) => {
      opts?.onRegisteredSW?.('/sw.js', registration);
      return vi.fn().mockResolvedValue(undefined);
    };

    const fetchFn = vi.fn().mockResolvedValue({
      json: async () => ({ version: '2.1.0' }),
    } as Response);
    const reloadFn = vi.fn();

    const { unmount } = render(
      <TestHost
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          cacheStorage,
          reloadFn,
          currentVersion: '2.0.0',
          swNeedRefreshGraceMs: 500,
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(500);
      await Promise.resolve();
    });

    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledWith(
      'workbox-precache-v2-https://meridian.local/',
    );
    expect(localStorage.getItem('meridian:theme')).toBe('daylight');
    expect(sessionStorage.getItem(PWA_RELOAD_ATTEMPT_KEY)).toBe('2.1.0');
    expect(sessionStorage.getItem(PWA_UPDATED_TO_KEY)).toBe('2.1.0');
    expect(reloadFn).toHaveBeenCalledTimes(1);

    unmount();

    // Second mount for the SAME target version must NOT auto-reload (loop guard)
    const reloadFn2 = vi.fn();
    render(
      <TestHost
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          cacheStorage,
          reloadFn: reloadFn2,
          currentVersion: '2.0.0',
          swNeedRefreshGraceMs: 500,
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(500);
      await Promise.resolve();
    });

    expect(reloadFn2).not.toHaveBeenCalled();
    expect(screen.getByText('New version available')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('shows "Update Now" snackbar mid-session and activates waiting SW on click', async () => {
    let nowMs = 1_000_000;
    let capturedOpts: RegisterSwOptions | undefined;
    const updateSwMock = vi.fn().mockResolvedValue(undefined);

    const registerSwFn: RegisterSwFn = (opts) => {
      capturedOpts = opts;
      return updateSwMock;
    };

    const fetchFn = vi.fn().mockResolvedValue({
      json: async () => ({ version: '2.2.0' }),
    } as Response);

    render(
      <TestHost
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          currentVersion: '2.0.0',
          nowFn: () => nowMs,
          swNeedRefreshGraceMs: 1500,
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    // Advance beyond 10s open window so session is mid-session
    nowMs += 30_000;

    act(() => {
      capturedOpts?.onNeedRefresh?.();
    });

    expect(screen.getByText('New version v2.2.0 available')).toBeTruthy();
    const updateBtn = screen.getByRole('button', { name: 'Update Now' });
    fireEvent.click(updateBtn);

    expect(sessionStorage.getItem(PWA_UPDATED_TO_KEY)).toBe('2.2.0');
    expect(updateSwMock).toHaveBeenCalledWith(true);
  });

  it('displays post-update "Updated to v..." toast once on startup and clears sessionStorage', async () => {
    sessionStorage.setItem(PWA_UPDATED_TO_KEY, '2.3.0');

    const registerSwFn: RegisterSwFn = () => vi.fn().mockResolvedValue(undefined);
    const fetchFn = vi.fn().mockResolvedValue({
      json: async () => ({ version: '2.3.0' }),
    } as Response);

    render(
      <TestHost
        options={{
          registerSwFn,
          fetchFn: fetchFn as unknown as typeof fetch,
          currentVersion: '2.3.0',
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('Updated to v2.3.0')).toBeTruthy();
    expect(sessionStorage.getItem(PWA_UPDATED_TO_KEY)).toBeNull();
  });

  it('clearWorkboxPrecaches only deletes caches matching workbox-precache', async () => {
    const deleteMock = vi.fn().mockResolvedValue(true);
    const cacheStorage = {
      keys: vi
        .fn()
        .mockResolvedValue([
          'workbox-precache-v2-a',
          'WORKBOX-PRECACHE-v2-b',
          'meridian-v2-api-cache',
        ]),
      delete: deleteMock,
    } as unknown as CacheStorage;

    const deletedCount = await clearWorkboxPrecaches(cacheStorage);
    expect(deletedCount).toBe(2);
    expect(deleteMock).toHaveBeenCalledWith('workbox-precache-v2-a');
    expect(deleteMock).toHaveBeenCalledWith('WORKBOX-PRECACHE-v2-b');
    expect(deleteMock).not.toHaveBeenCalledWith('meridian-v2-api-cache');
  });
});
