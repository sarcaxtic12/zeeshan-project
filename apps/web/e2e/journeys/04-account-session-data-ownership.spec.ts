import { expect, test, type Page } from '@playwright/test';
import { installMockApi } from '../fixtures/mockApi';

async function openAccountSection(page: Page) {
  await page.goto('/settings', { waitUntil: 'networkidle' });
  const section = page.getByTestId('settings-account-section');
  if (!(await section.isVisible())) {
    await page.getByTestId('settings-menu-account').click();
  }
  await expect(section).toBeVisible();
}

test.describe('Journey 04 — Account Lifecycle, Sessions, Cross-Tab Logout & Data Portability (AC-03..AC-09)', () => {
  test('username rename updates handle and enforces 30-day cooldown on second attempt', async ({
    page,
  }) => {
    await installMockApi(page);
    await openAccountSection(page);

    await expect(page.getByTestId('account-username-display')).toContainText(
      '@trader_e2e',
    );

    const input = page.getByTestId('settings-username-input');
    const saveBtn = page.getByTestId('settings-save-username-btn');

    await input.fill('investor_ca');
    await saveBtn.click();
    await expect(page.getByTestId('account-username-display')).toContainText(
      '@investor_ca',
    );

    // Second rename within 30 days hits RENAME_COOLDOWN
    await input.fill('investor_ca2');
    await saveBtn.click();
    await expect(page.getByTestId('settings-rename-error')).toContainText(/30 days/i);
  });

  test('active sessions list enforces step-up reauth before revoking a single session and revoking other devices', async ({
    page,
  }) => {
    await installMockApi(page);
    await openAccountSection(page);

    await expect(page.getByTestId('session-row-sess_current_01')).toBeVisible();
    await expect(page.getByTestId('session-row-sess_phone_02')).toBeVisible();
    await expect(page.getByTestId('session-row-sess_tablet_03')).toBeVisible();

    // Revoking phone session requires step-up re-authentication
    await page.getByTestId('revoke-session-sess_phone_02').click();
    const stepUpPanel = page.getByTestId('session-step-up-panel');
    await expect(stepUpPanel).toBeVisible();

    await page.getByTestId('session-step-up-confirm-btn').click();
    await expect(page.getByTestId('session-row-sess_phone_02')).toHaveCount(0);

    // Sign out remaining other devices
    await page.getByTestId('revoke-other-sessions-btn').click();
    await expect(page.getByTestId('session-row-sess_tablet_03')).toHaveCount(0);
    await expect(page.getByTestId('session-row-sess_current_01')).toBeVisible();
  });

  test('account JSON/CSV export and dry-run JSON import preview + confirm', async ({
    page,
  }) => {
    await installMockApi(page);
    await openAccountSection(page);

    const jsonExportPromise = page.waitForResponse(
      (res) => res.url().includes('/api/account/export.json') && res.status() === 200,
    );
    await page.getByTestId('export-json-btn').click();
    const jsonRes = await jsonExportPromise;
    const exported = (await jsonRes.json()) as { schemaVersion: number; username: string };
    expect(exported.schemaVersion).toBe(1);
    expect(exported.username).toBe('trader_e2e');

    const csvExportPromise = page.waitForResponse(
      (res) => res.url().includes('/api/account/export.csv') && res.status() === 200,
    );
    await page.getByTestId('export-csv-btn').click();
    const csvRes = await csvExportPromise;
    const csvBody = await csvRes.text();
    expect(csvBody).toContain("'=SUM(A1:A2)");

    // Dry-run import preview -> Confirm Import
    const importPayload = {
      schemaVersion: 1,
      exportedAt: '2026-12-12T15:30:00.000Z',
      username: 'trader_e2e',
      settings: {
        theme: 'daylight',
        customTheme: null,
        contrastLevel: 'standard',
        colorblindPalette: 'default',
        density: 'comfortable',
        reducedMotionOverride: false,
        primaryCurrency: 'CAD',
        defaultChartRange: '1Y',
        alertMinTier: 'corroborated',
        quietHoursEnabled: false,
        quietHoursStartEt: '23:00',
        quietHoursEndEt: '07:00',
        quietHoursAllowCritical: true,
      },
      watchlist: [
        {
          symbol: 'SHOP.TO',
          sortOrder: 2,
          isCustom: true,
          alertSensitivity: 'normal',
          addedAt: '2026-12-12T15:30:00.000Z',
        },
      ],
      portfolio: [],
      watchTopics: [],
      alertRules: [],
    };

    await page.getByTestId('import-json-file-input').setInputFiles({
      name: 'meridian-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(importPayload), 'utf-8'),
    });

    const preview = page.getByTestId('import-dry-run-preview');
    await expect(preview).toBeVisible();
    await expect(preview).toContainText(/Dry-Run Preview/i);

    const confirmResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/account/import') &&
        res.request().method() === 'POST' &&
        res.status() === 200,
    );
    await page.getByTestId('confirm-import-btn').click();
    await confirmResPromise;
    await expect(preview).toHaveCount(0);
  });

  test('multi-tab BroadcastChannel logout returns 204 and transitions both tabs to /login', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ baseURL });
    try {
      const page1 = await context.newPage();
      const page2 = await context.newPage();
      await installMockApi(page1);
      await installMockApi(page2);

      await openAccountSection(page1);
      await page2.goto('/', { waitUntil: 'networkidle' });
      await expect(page2.getByTestId('story-card').first()).toBeVisible();

      const logoutResponsePromise = page1.waitForResponse(
        (res) =>
          res.url().includes('/api/auth/logout') &&
          res.request().method() === 'POST',
      );
      await page1.getByTestId('settings-logout-btn').click();
      const logoutRes = await logoutResponsePromise;
      expect(logoutRes.status()).toBe(204);

      // Both tabs transition to /login and show the Login form
      await expect(page1).toHaveURL(/\/login/);
      await expect(page1.getByRole('button', { name: /^Log In$/i }).first()).toBeVisible();

      await expect(page2).toHaveURL(/\/login/);
      await expect(page2.getByRole('button', { name: /^Log In$/i }).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('self-service account deletion requires step-up verification and typed username confirmation', async ({
    page,
  }) => {
    await installMockApi(page);
    await openAccountSection(page);

    await page.getByTestId('settings-delete-account-btn').click();
    await expect(page.getByTestId('settings-delete-account-panel')).toBeVisible();

    await page.getByTestId('delete-reauth-btn').click();
    await expect(page.getByTestId('delete-reauth-verified-badge')).toBeVisible();

    await page.getByTestId('settings-delete-confirm-input').fill('trader_e2e');

    const deletePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/account') &&
        res.request().method() === 'DELETE' &&
        res.status() === 200,
    );
    await page.getByTestId('settings-confirm-delete-account-btn').click();
    await deletePromise;

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('button', { name: /^Log In$/i }).first()).toBeVisible();
  });
});
