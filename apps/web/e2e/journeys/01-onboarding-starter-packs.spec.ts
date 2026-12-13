import { expect, test } from '@playwright/test';
import { installMockApi } from '../fixtures/mockApi';

test.describe('Journey 01 — Onboarding, Starter Packs & Sample Mode (AC-17)', () => {
  test('empty workspace shows starter packs, zero unsolicited install/push prompts, and Sample Mode preview/clear cycle', async ({
    page,
  }) => {
    await installMockApi(page, { emptyPortfolio: true });

    await page.goto('/stocks', { waitUntil: 'networkidle' });

    const emptyState = page.getByTestId('empty-portfolio-state');
    await expect(emptyState).toBeVisible();
    await expect(
      emptyState.getByRole('heading', { name: /Track your stocks in CAD & USD/i }),
    ).toBeVisible();
    await expect(
      emptyState.getByRole('button', { name: /Import Account JSON/i }),
    ).toBeVisible();

    // All three starter packs render
    await expect(page.getByTestId('starter-pack-canadian-core-etfs')).toBeVisible();
    await expect(page.getByTestId('starter-pack-us-tech-leaders')).toBeVisible();
    await expect(page.getByTestId('starter-pack-balanced-us-ca')).toBeVisible();

    // AC-17: Zero unsolicited first-launch install or push notification dialogs
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByText(/enable push notifications|allow notifications|install meridian now/i),
    ).toHaveCount(0);

    // Activate Sample Mode via "Preview Pack" on Canadian Core ETFs
    const caPack = page.getByTestId('starter-pack-canadian-core-etfs');
    await caPack.getByRole('button', { name: /Preview Pack/i }).click();

    const sampleBanner = page.getByTestId('sample-mode-banner');
    await expect(sampleBanner).toBeVisible();
    await expect(page.getByTestId('sample-mode-badge')).toContainText(/Sample Mode/i);

    const storedSample = await page.evaluate(() =>
      localStorage.getItem('meridian:sampleMode'),
    );
    expect(storedSample).not.toBeNull();
    expect(storedSample).toContain('Canadian Core ETFs');
    expect(storedSample).toContain('XEQT.TO');

    // Clear Sample Mode returns to clean empty state and removes localStorage key
    await sampleBanner.getByRole('button', { name: /^Clear$/i }).click();
    await expect(sampleBanner).toHaveCount(0);
    await expect(emptyState).toBeVisible();

    const clearedSample = await page.evaluate(() =>
      localStorage.getItem('meridian:sampleMode'),
    );
    expect(clearedSample).toBeNull();
  });

  test('saving a starter pack populates the real watchlist with Canadian ETFs', async ({
    page,
  }) => {
    await installMockApi(page, { emptyPortfolio: true });

    await page.goto('/stocks', { waitUntil: 'networkidle' });
    const caPack = page.getByTestId('starter-pack-canadian-core-etfs');
    await expect(caPack).toBeVisible();

    await caPack.getByRole('button', { name: /Save to Watchlist/i }).click();

    await expect(page.getByTestId('watchlist-row-XEQT.TO')).toBeVisible();
    await expect(page.getByTestId('watchlist-row-VFV.TO')).toBeVisible();
    await expect(page.getByTestId('watchlist-row-SHOP.TO')).toBeVisible();
  });
});
