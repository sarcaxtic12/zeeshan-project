import { expect, test } from '@playwright/test';
import { buildVerifiedStories, installMockApi } from '../fixtures/mockApi';

const PRIMARY_TABS = [
  { label: 'Feed', title: 'Meridian — Verified Feed', path: '/' },
  { label: 'Stocks', title: 'Meridian — Stocks', path: '/stocks' },
  { label: 'Verify', title: 'Meridian — Verify Claim', path: '/verify' },
  { label: 'Settings', title: 'Meridian — Settings', path: '/settings' },
] as const;

test.describe('Journey 02 — Daily Check Ergonomics, Privacy Mode & Scroll Buffer (AC-10..AC-16)', () => {
  test('4-destination Primary navigation uses aria-current="page" with zero role="tablist" and respects elevation/Backdrop-Root rules', async ({
    page,
  }) => {
    await installMockApi(page, { theme: 'obsidian' });
    await page.addInitScript(() => {
      localStorage.setItem('meridian:theme', 'obsidian');
    });

    await page.goto('/', { waitUntil: 'networkidle' });

    const viewportWidth = page.viewportSize()?.width ?? 1440;
    const isMobile = viewportWidth < 768;

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    await expect(primaryNav).toBeVisible();
    await expect(primaryNav.locator('[role="tablist"]')).toHaveCount(0);

    for (const tab of PRIMARY_TABS) {
      const link = primaryNav.getByRole('link', { name: tab.label });
      await link.click();
      await expect(page).toHaveTitle(tab.title);
      await expect(link).toHaveAttribute('aria-current', 'page');
    }

    // Return to Feed to check elevation & Backdrop-Root invariants
    await primaryNav.getByRole('link', { name: 'Feed' }).click();
    await expect(page.getByTestId('story-card').first()).toBeVisible();

    const audit = await page.evaluate((mobile) => {
      const contentBlurViolations = Array.from(
        document.querySelectorAll<HTMLElement>('[data-layer="content"]'),
      ).filter((el) => {
        const cs = window.getComputedStyle(el);
        const bf = cs.backdropFilter || cs.getPropertyValue('-webkit-backdrop-filter') || 'none';
        return bf !== 'none' && bf !== '';
      }).length;

      if (!mobile) {
        const railVisible = Boolean(
          document.querySelector('[data-testid="desktop-nav-rail"]'),
        );
        return { mobile, contentBlurViolations, railVisible };
      }

      const dockNav = document.querySelector<HTMLElement>(
        '[data-testid="mobile-nav-dock"] .control-toolbar-surface, [data-testid="mobile-nav-dock"].control-toolbar-surface',
      );
      if (!dockNav) {
        return { mobile, contentBlurViolations, dockFound: false };
      }
      const dockStyle = window.getComputedStyle(dockNav);
      const ancestorTraps: string[] = [];
      let ancestor: HTMLElement | null = dockNav.parentElement;
      while (ancestor && ancestor !== document.documentElement) {
        const st = window.getComputedStyle(ancestor);
        const clipPath = st.clipPath || 'none';
        const opacity = st.opacity || '1';
        const filter = st.filter || 'none';
        const mask = st.maskImage || st.getPropertyValue('-webkit-mask-image') || 'none';
        if (
          clipPath !== 'none' ||
          opacity !== '1' ||
          filter !== 'none' ||
          (mask !== 'none' && mask !== '')
        ) {
          ancestorTraps.push(ancestor.tagName.toLowerCase());
        }
        ancestor = ancestor.parentElement;
      }

      return {
        mobile,
        contentBlurViolations,
        dockFound: true,
        backdropFilter:
          dockStyle.backdropFilter ||
          dockStyle.getPropertyValue('-webkit-backdrop-filter'),
        dockClipPath: dockStyle.clipPath || 'none',
        ancestorTraps,
      };
    }, isMobile);

    expect(audit.contentBlurViolations).toBe(0);
    if (isMobile) {
      expect(audit.dockFound).toBe(true);
      expect(audit.backdropFilter).toContain('blur(18px)');
      expect(audit.dockClipPath).toBe('none');
      expect(audit.ancestorTraps).toEqual([]);
    } else {
      expect(audit.railVisible).toBe(true);
    }
  });

  test('Privacy Mode masks personal holdings with aria-hidden + sr-only while keeping public prices visible, and USD/CAD badge toggles currency', async ({
    page,
  }) => {
    await installMockApi(page);

    await page.goto('/stocks', { waitUntil: 'networkidle' });

    const totalValue = page.getByTestId('portfolio-total-value');
    await expect(totalValue).toBeVisible();
    await expect(totalValue).toContainText('14,250');

    // Toggle Privacy Mode on
    const privacyBtn = page.getByTestId('privacy-mode-toggle');
    await privacyBtn.click();

    const maskedSpan = totalValue.locator('[data-privacy-masked="true"]');
    await expect(maskedSpan).toBeVisible();
    await expect(maskedSpan.locator('[aria-hidden="true"]')).toHaveText('••••••');
    await expect(maskedSpan.locator('.sr-only')).toContainText(/hidden/i);

    // Public market price on watchlist row remains visible while personal amounts are masked
    const nvdaWatchRow = page.getByTestId('watchlist-row-NVDA');
    await expect(nvdaWatchRow).toBeVisible();
    await expect(nvdaWatchRow).toContainText('142.50');

    // Toggle Privacy Mode off and switch USD <-> CAD via FX badge
    await privacyBtn.click();
    await expect(totalValue).toContainText('14,250');

    const fxBadge = page.getByTestId('fx-rate-badge');
    const beforeCurrencyText = await fxBadge.innerText();
    await fxBadge.click();
    await expect(fxBadge).not.toHaveText(beforeCurrencyText);
  });

  test('?story=<id> Level-2 drawer opens on click, closes on Escape, and closes on browser Back', async ({
    page,
  }) => {
    await installMockApi(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    const headlineBtn = page
      .getByTestId('story-card')
      .first()
      .getByRole('button', { name: /^NVIDIA Files SEC 8-K/i });

    await headlineBtn.click();
    await expect(page).toHaveURL(/\?story=clu_nvda_8k_01/);

    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText(/Verification Nutrition Label/i)).toBeVisible();

    // Close via Escape
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(page).not.toHaveURL(/story=/);

    // Re-open and close via browser Back
    await headlineBtn.click();
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL(/\?story=clu_nvda_8k_01/);

    await page.goBack();
    await expect(drawer).toHaveCount(0);
    await expect(page).not.toHaveURL(/story=/);
  });

  test('scrolled feed buffers live cluster_verified WebSocket updates into sticky "1 new update" pill', async ({
    page,
  }) => {
    await installMockApi(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('story-card').first()).toBeVisible();

    // Ensure enough scroll height and scroll past SCROLL_BUFFER_THRESHOLD_PX (120px)
    await page.evaluate(() => {
      document.body.style.minHeight = '2600px';
      window.scrollTo(0, 420);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(120);

    const baseStory = buildVerifiedStories(false)[0];
    const incomingCluster = {
      ...baseStory,
      clusterId: 'clu_live_push_99',
      headline: 'TSMC Reports Record Q4 Advanced Packaging Wafer Shipments',
      lastSeenAt: '2026-12-12T15:35:00.000Z',
    };

    await page.evaluate((cluster) => {
      const w = window as unknown as {
        __meridianTestPushWsMessage?: (payload: unknown) => void;
      };
      w.__meridianTestPushWsMessage?.({
        type: 'cluster_verified',
        timestamp: '2026-12-12T15:35:00.000Z',
        data: cluster,
      });
    }, incomingCluster);

    const newUpdatesPill = page.getByTestId('new-updates-pill');
    await expect(newUpdatesPill).toBeVisible();
    await expect(newUpdatesPill).toContainText(/1 new update/i);

    await newUpdatesPill.click();
    await expect(newUpdatesPill).toHaveCount(0);
    await expect(page.getByTestId('story-card').first()).toContainText(
      'TSMC Reports Record Q4 Advanced Packaging Wafer Shipments',
    );
  });
});
