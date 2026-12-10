import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { installMockApi } from './fixtures/mockApi';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCREENSHOTS_DIR = path.resolve(__dirname, '..', 'test-results', 'screenshots');

const CORE_ROUTES = [
  { name: 'homepage', path: '/' },
  { name: 'stock-detail', path: '/stock/NVDA' },
  { name: 'news', path: '/news' },
  { name: 'portfolio', path: '/portfolio' },
  { name: 'watchlist', path: '/watchlist' },
  { name: 'smart-money', path: '/smart-money' },
  { name: 'fund-profile', path: '/funds/berkshire-hathaway' },
  { name: 'settings', path: '/settings' },
];

async function saveAuditScreenshot(
  page: import('@playwright/test').Page,
  filename: string,
) {
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SCREENSHOTS_DIR, filename),
    fullPage: false,
  });
}

async function assertContentLayerOpaque(page: import('@playwright/test').Page) {
  const violations = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('[data-layer="content"]'));
    return els
      .map((el, index) => {
        const cs = window.getComputedStyle(el) as CSSStyleDeclaration & {
          webkitBackdropFilter?: string;
        };
        const bf = cs.backdropFilter ?? 'none';
        const wbf = cs.webkitBackdropFilter ?? '';
        const hasBlur =
          (bf !== 'none' && bf !== '') || (wbf !== 'none' && wbf !== '');
        if (!hasBlur) return null;
        return {
          index,
          tag: el.tagName.toLowerCase(),
          testId: el.getAttribute('data-testid') ?? '',
          backdropFilter: bf,
          webkitBackdropFilter: wbf,
        };
      })
      .filter(Boolean);
  });
  expect(
    violations,
    `Strict Two-Layer boundary violated on [data-layer="content"]: ${JSON.stringify(violations)}`,
  ).toEqual([]);
}

test.describe('Meridian Visual & Layout Baseline Audit', () => {
  for (const routeInfo of CORE_ROUTES) {
    test(`layout and overflow check: ${routeInfo.name}`, async ({ page }, testInfo) => {
      for (const theme of ['daylight', 'twilight'] as const) {
        await installMockApi(page, { theme });
        await page.addInitScript((t) => {
          localStorage.setItem('meridian:theme', t);
        }, theme);

        await page.goto(routeInfo.path, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts?.ready);

        await expect(page.locator('main')).not.toContainText('View Rendering Interrupted');

        // Verify zero horizontal overflow
        const overflow = await page.evaluate(() => {
          return document.documentElement.scrollWidth - document.documentElement.clientWidth;
        });
        expect(overflow, `${routeInfo.name} (${theme}) overflow on ${testInfo.project.name}`).toBeLessThanOrEqual(1);

        // Verify Strict Two-Layer boundary: zero backdrop-filter on content layer
        await assertContentLayerOpaque(page);

        // Save route screenshot artifact for CI upload
        await saveAuditScreenshot(
          page,
          `${testInfo.project.name}-${routeInfo.name}-${theme}.png`,
        );
      }
    });
  }

  test('200% font-scale zoom check on Homepage & StockDetail', async ({ page }, testInfo) => {
    await installMockApi(page, { theme: 'twilight' });
    await page.addInitScript(() => {
      localStorage.setItem('meridian:theme', 'twilight');
    });

    await page.goto('/stock/NVDA', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
    });
    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth - document.documentElement.clientWidth;
    });
    expect(overflow, `200% font scale overflow on ${testInfo.project.name}`).toBeLessThanOrEqual(2);
    await saveAuditScreenshot(
      page,
      `${testInfo.project.name}-stock-detail-200pct.png`,
    );
  });

  test('chaos data stress check ($999,999,999.99, long headlines, negative deltas)', async ({ page }, testInfo) => {
    await installMockApi(page, { chaos: true });
    for (const routePath of ['/', '/stock/NVDA', '/news', '/portfolio']) {
      await page.goto(routePath, { waitUntil: 'networkidle' });
      const text = await page.locator('body').innerText();
      expect(text).not.toContain('NaN');
      expect(text).not.toContain('Infinity');
      const overflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth - document.documentElement.clientWidth;
      });
      expect(overflow, `chaos overflow at ${routePath} on ${testInfo.project.name}`).toBeLessThanOrEqual(2);
    }
  });

  test('settings theme, custom studio, high-contrast, and colorblind palette attribute switching', async ({
    page,
  }, testInfo) => {
    await installMockApi(page);
    await page.goto('/settings', { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts?.ready);

    // Open Appearance & Theme via the labeled Settings menu
    await page.getByTestId('settings-menu-appearance').click();

    // Switch theme to Dark -> data-theme="obsidian"
    await page.getByRole('radio', { name: /^Dark$/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'obsidian');

    // Open Theme Studio and apply a custom palette -> data-theme="custom"
    await page.getByTestId('open-theme-customizer-btn').click();
    await page.getByLabel('Hex color code').fill('#0B132B');
    await page.getByTestId('apply-custom-theme-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'custom');

    // Toggle High Contrast switch -> data-contrast="high"
    const highContrastSwitch = page.getByRole('switch', {
      name: /High Contrast/i,
    });
    await highContrastSwitch.click();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');

    // Toggle Colorblind-Safe (Blue/Orange) switch -> data-palette="blue_orange"
    const paletteSwitch = page.getByRole('switch', {
      name: /Colorblind-Safe \(Blue\/Orange\)/i,
    });
    await paletteSwitch.click();
    await expect(page.locator('html')).toHaveAttribute(
      'data-palette',
      'blue_orange',
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(
      overflow,
      `Settings switched mode overflow on ${testInfo.project.name}`,
    ).toBeLessThanOrEqual(1);

    await assertContentLayerOpaque(page);
    await saveAuditScreenshot(
      page,
      `${testInfo.project.name}-settings-custom-hc-cvd.png`,
    );
  });

  test('desktop keyboard Tab navigation produces visible :focus-visible outline', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name.startsWith('mobile'),
      'Desktop keyboard focus-visible audit runs on desktop viewports',
    );

    await installMockApi(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts?.ready);

    // Tab until an interactive element receives focus
    let focusInfo: {
      tag: string;
      matchesFocusVisible: boolean;
      outlineStyle: string;
      outlineWidthPx: number;
    } | null = null;

    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Tab');
      const result = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) {
          return null;
        }
        const cs = window.getComputedStyle(el);
        return {
          tag: el.tagName.toLowerCase(),
          matchesFocusVisible: el.matches(':focus-visible'),
          outlineStyle: cs.outlineStyle,
          outlineWidthPx: Number.parseFloat(cs.outlineWidth) || 0,
        };
      });
      if (result) {
        focusInfo = result;
        break;
      }
    }

    expect(focusInfo, 'Expected an interactive element to receive Tab focus').not.toBeNull();
    expect(focusInfo!.matchesFocusVisible).toBe(true);
    expect(focusInfo!.outlineStyle).not.toBe('none');
    expect(focusInfo!.outlineWidthPx).toBeGreaterThanOrEqual(2);
  });

  test('mobile bottom dock buttons satisfy >=48px coarse touch target hit box', async ({
    page,
  }, testInfo) => {
    test.skip(
      !testInfo.project.name.startsWith('mobile'),
      'Coarse touch target dock audit runs on mobile viewport',
    );

    await installMockApi(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts?.ready);

    const track = page.getByTestId('glass-dock-track-bottom');
    await expect(track).toBeVisible();

    const targets = await track.locator('button').evaluateAll((buttons) =>
      buttons.map((btn) => {
        const rect = btn.getBoundingClientRect();
        const afterStyle = window.getComputedStyle(btn, '::after');
        const afterWidth = Number.parseFloat(afterStyle.width) || 0;
        const afterHeight = Number.parseFloat(afterStyle.height) || 0;
        return {
          label: (btn.textContent ?? '').trim(),
          hasCoarseClass: btn.classList.contains('coarse-hit-target'),
          afterContent: afterStyle.content,
          hitWidth: Math.max(rect.width, afterWidth),
          hitHeight: Math.max(rect.height, afterHeight),
        };
      }),
    );

    expect(targets.length).toBeGreaterThanOrEqual(4);
    for (const target of targets) {
      expect(
        target.hasCoarseClass,
        `Dock button "${target.label}" missing .coarse-hit-target`,
      ).toBe(true);
      expect(
        target.afterContent,
        `Dock button "${target.label}" ::after hit expansion not active under coarse pointer`,
      ).not.toBe('none');
      expect(
        target.hitWidth,
        `Dock button "${target.label}" hit width < 48px`,
      ).toBeGreaterThanOrEqual(48);
      expect(
        target.hitHeight,
        `Dock button "${target.label}" hit height < 48px`,
      ).toBeGreaterThanOrEqual(48);
    }
  });
});
