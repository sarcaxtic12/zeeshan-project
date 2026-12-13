import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import { installMockApi } from '../fixtures/mockApi';

test.describe('Journey 05 — Service Worker, Offline Probe, 410 Non-HTML & Preload Recovery (AC-15, AC-20, AC-21)', () => {
  test('Chromium persistent SW activates, preserves 410 Gone JSON on /api/* denylist, and surfaces offline banner', async ({
    browserName,
  }, testInfo) => {
    expect(browserName).toBe('chromium');

    const baseURL =
      (testInfo.project.use.baseURL as string | undefined) ||
      process.env.E2E_BASE_URL ||
      'http://127.0.0.1:4173';
    const viewport = testInfo.project.use.viewport ?? { width: 1440, height: 900 };
    const tmpUserDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'meridian-sw-e2e-'),
    );

    const prevSwEvents = process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS;
    process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

    const context = await chromium.launchPersistentContext(tmpUserDataDir, {
      headless: true,
      serviceWorkers: 'allow',
      viewport,
    });

    try {
      await installMockApi(context);
      const page = context.pages()[0] ?? (await context.newPage());

      await page.goto(`${baseURL}/`, { waitUntil: 'networkidle' });
      await expect(page.getByTestId('story-card').first()).toBeVisible();

      // Explicitly wait for Service Worker activation
      const swState = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        return reg.active?.state ?? null;
      });
      expect(swState).toBe('activated');

      // Reload once so the active Service Worker controls the document
      await page.reload({ waitUntil: 'networkidle' });
      const hasController = await page.evaluate(() =>
        Boolean(navigator.serviceWorker.controller),
      );
      expect(hasController).toBe(true);

      // AC-20: Navigation to retired /api/* must NOT fall back to index.html; must return 410 JSON
      const retiredRes = await page.goto(`${baseURL}/api/smart-money/funds`, {
        waitUntil: 'domcontentloaded',
      });
      expect(retiredRes).not.toBeNull();
      expect(retiredRes!.status()).toBe(410);
      const contentType = retiredRes!.headers()['content-type'] ?? '';
      expect(contentType.toLowerCase()).toContain('application/json');
      const bodyText = await retiredRes!.text();
      expect(bodyText.toLowerCase()).not.toContain('<!doctype html');
      expect(bodyText).toContain('endpoint_retired');

      // Return to app and simulate offline condition -> verified offline banner appears
      await page.goto(`${baseURL}/`, { waitUntil: 'networkidle' });
      await expect(page.getByTestId('story-card').first()).toBeVisible();

      await context.setOffline(true);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'));
      });

      const offlineBanner = page.getByTestId('offline-banner');
      await expect(offlineBanner).toBeVisible();
      await expect(offlineBanner).toContainText(/Offline/i);

      await context.setOffline(false);
    } finally {
      await context.close();
      if (prevSwEvents === undefined) {
        delete process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS;
      } else {
        process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = prevSwEvents;
      }
      await fs.rm(tmpUserDataDir, { recursive: true, force: true });
    }
  });

  test('legacy route redirect shows one-time toast, migrateLocalStorage() prunes stale keys, and vite:preloadError reloads once', async ({
    page,
  }) => {
    await installMockApi(page, { theme: 'twilight' });

    // Seed stale v1 localStorage keys on first document load only
    await page.addInitScript(() => {
      if (sessionStorage.getItem('__e2e_seeded_v1_storage') === '1') return;
      sessionStorage.setItem('__e2e_seeded_v1_storage', '1');
      localStorage.setItem('meridian:storage_version', '1');
      localStorage.setItem('meridian:watchlist', '["NVDA"]');
      localStorage.setItem('meridian:serverUnlockToken', 'stale-token');
      localStorage.setItem('meridian:cache:overview', '{"old":true}');
      localStorage.setItem('meridian:alwaysBlackSystemBars', 'true');
      localStorage.setItem('meridian:theme', 'twilight');
      localStorage.setItem(
        'meridian:customTheme',
        JSON.stringify({ canvas: '#0F1115', surface: '#181B22', accent: '#3B82F6' }),
      );
    });

    await page.goto('/smart-money', { waitUntil: 'networkidle' });

    // Redirects to /stocks and shows one-time migration toast
    await expect(page).toHaveURL(/\/stocks$/);
    await expect(
      page.getByText(/Smart Money & 13F treemaps were retired/i),
    ).toBeVisible();

    // AC-21: Stale v1 keys pruned, storage_version upgraded to '2', allowed v2 keys preserved
    const storageSnapshot = await page.evaluate(() => ({
      version: localStorage.getItem('meridian:storage_version'),
      watchlist: localStorage.getItem('meridian:watchlist'),
      unlockToken: localStorage.getItem('meridian:serverUnlockToken'),
      legacyCache: localStorage.getItem('meridian:cache:overview'),
      blackBars: localStorage.getItem('meridian:alwaysBlackSystemBars'),
      theme: localStorage.getItem('meridian:theme'),
      customTheme: localStorage.getItem('meridian:customTheme'),
    }));

    expect(storageSnapshot.version).toBe('2');
    expect(storageSnapshot.watchlist).toBeNull();
    expect(storageSnapshot.unlockToken).toBeNull();
    expect(storageSnapshot.legacyCache).toBeNull();
    expect(storageSnapshot.blackBars).toBeNull();
    expect(storageSnapshot.theme).toBe('twilight');
    expect(storageSnapshot.customTheme).toContain('#0F1115');

    // AC-20: vite:preloadError triggers a single reload and guards against reload loops within 30s
    await page.evaluate(() => {
      sessionStorage.removeItem('meridian:preloadReloadedAt');
      (window as unknown as { __preloadMarker?: number }).__preloadMarker = 42;
    });

    const reloadPromise = page.waitForEvent('load');
    await page.evaluate(() => {
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
    });
    await reloadPromise;

    const afterFirstReload = await page.evaluate(() => ({
      marker: (window as unknown as { __preloadMarker?: number }).__preloadMarker ?? null,
      reloadedAt: sessionStorage.getItem('meridian:preloadReloadedAt'),
    }));
    expect(afterFirstReload.marker).toBeNull();
    expect(afterFirstReload.reloadedAt).not.toBeNull();

    // Second vite:preloadError within 30s must NOT trigger a reload loop
    let secondNavigations = 0;
    const onNav = () => {
      secondNavigations += 1;
    };
    page.on('framenavigated', onNav);

    const secondResult = await page.evaluate(async () => {
      (window as unknown as { __preloadMarker?: number }).__preloadMarker = 99;
      const ev = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(ev);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return {
        defaultPrevented: ev.defaultPrevented,
        marker: (window as unknown as { __preloadMarker?: number }).__preloadMarker,
      };
    });

    page.off('framenavigated', onNav);
    expect(secondResult.defaultPrevented).toBe(true);
    expect(secondResult.marker).toBe(99);
    expect(secondNavigations).toBe(0);
  });
});
