import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMockApi } from './fixtures/mockApi';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOTS_DIR = path.resolve(__dirname, '..', 'test-results', 'screenshots');

const TAB_EXPECTATIONS = [
  { id: 'home', expectedTitle: 'Meridian — Homepage' },
  { id: 'news', expectedTitle: 'Meridian — News' },
  { id: 'portfolio', expectedTitle: 'Meridian — Portfolio' },
  { id: 'smart-money', expectedTitle: 'Meridian — Smart Money' },
  { id: 'watchlist', expectedTitle: 'Meridian — Watchlist & Alerts' },
  { id: 'settings', expectedTitle: 'Meridian — Settings' },
] as const;

test.describe('Pill Navigation Bar, Translucency, Motion & Homepage Customization', () => {
  test('mobile bottom dock expands only active label without clipping across all 6 tabs & moves indicator', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Mobile bottom dock test');

    await installMockApi(page, { theme: 'obsidian' });
    await page.addInitScript(() => {
      localStorage.setItem('meridian:theme', 'obsidian');
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main');
    await page.waitForSelector('[data-testid="glass-dock-track-bottom"]');
    await page.waitForTimeout(250);

    mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, 'mobile-390-homepage-obsidian.png'),
      fullPage: false,
    });

    // Check control toolbar blur(18px) & translucency (~0.50 alpha) vs opaque content layer
    const elevationMetrics = await page.evaluate(() => {
      const dockNav = document.querySelector<HTMLElement>(
        '[data-testid="glass-pill-dock-mobile"] .control-toolbar-surface',
      );
      const card = document.querySelector<HTMLElement>('[data-layer="content"]');
      if (!dockNav || !card) return null;
      const dockStyle = window.getComputedStyle(dockNav);
      const cardStyle = window.getComputedStyle(card);
      const bg = dockStyle.backgroundColor;
      const rgbaMatch = /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+\s*(?:[,/]\s*([\d.]+))?\s*\)/i.exec(
        bg,
      );
      const alpha = rgbaMatch?.[1] !== undefined ? Number(rgbaMatch[1]) : 1;
      const dockClipPath = dockStyle.clipPath || 'none';
      const ancestorBackdropRoots: Array<{
        tag: string;
        testId: string | null;
        clipPath: string;
        opacity: string;
        filter: string;
        maskImage: string;
      }> = [];
      let ancestor: HTMLElement | null = dockNav.parentElement;
      while (ancestor && ancestor !== document.documentElement) {
        const st = window.getComputedStyle(ancestor);
        const clipPath = st.clipPath || 'none';
        const opacity = st.opacity || '1';
        const filter = st.filter || 'none';
        const maskImage =
          st.maskImage || st.getPropertyValue('-webkit-mask-image') || 'none';
        if (
          clipPath !== 'none' ||
          opacity !== '1' ||
          filter !== 'none' ||
          (maskImage !== 'none' && maskImage !== '')
        ) {
          ancestorBackdropRoots.push({
            tag: ancestor.tagName.toLowerCase(),
            testId: ancestor.getAttribute('data-testid'),
            clipPath,
            opacity,
            filter,
            maskImage,
          });
        }
        ancestor = ancestor.parentElement;
      }

      return {
        backdropFilter:
          dockStyle.backdropFilter ||
          dockStyle.getPropertyValue('-webkit-backdrop-filter'),
        alpha,
        dockClipPath,
        ancestorBackdropRoots,
        cardBackdrop:
          cardStyle.backdropFilter ||
          cardStyle.getPropertyValue('-webkit-backdrop-filter'),
      };
    });

    expect(elevationMetrics).not.toBeNull();
    expect(elevationMetrics?.backdropFilter).toContain('blur(18px)');
    expect(elevationMetrics?.alpha).toBeLessThan(0.6);
    expect(elevationMetrics?.dockClipPath).toBe('none');
    expect(elevationMetrics?.ancestorBackdropRoots).toEqual([]);
    expect(elevationMetrics?.cardBackdrop).toBe('none');

    let previousClipPath = '';

    for (const tab of TAB_EXPECTATIONS) {
      const btn = page.locator(
        `[data-testid="glass-dock-track-bottom"] [data-pill-id="${tab.id}"]`,
      );
      await btn.click();
      await page.waitForTimeout(360);

      await expect(page).toHaveTitle(tab.expectedTitle);

      const audit = await page.evaluate((activeId) => {
        const track = document.querySelector<HTMLElement>(
          '[data-testid="glass-dock-track-bottom"]',
        );
        if (!track) return null;
        const trackRect = track.getBoundingClientRect();
        const indicator = track.querySelector<HTMLElement>(
          '[data-testid="sliding-pill-indicator"]',
        );
        const clipPath = indicator?.style.clipPath ?? '';

        const items = Array.from(
          track.querySelectorAll<HTMLElement>('[data-pill-id]'),
        ).map((el) => {
          const wrap = el.querySelector<HTMLElement>('.pill-tab-label-wrap');
          const inner = el.querySelector<HTMLElement>('.pill-tab-label-inner > span');
          const elRect = el.getBoundingClientRect();
          const wrapRect = wrap?.getBoundingClientRect();
          return {
            id: el.dataset.pillId,
            expanded: wrap?.getAttribute('data-expanded'),
            ariaHidden: wrap?.getAttribute('aria-hidden'),
            wrapWidth: wrapRect?.width ?? 0,
            textOverflow: inner ? inner.scrollWidth > inner.clientWidth + 2 : false,
            outsideTrack:
              elRect.left < trackRect.left - 1 || elRect.right > trackRect.right + 1,
          };
        });

        return {
          clipPath,
          viewportOverflow:
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth + 1,
          items,
        };
      }, tab.id);

      expect(audit).not.toBeNull();
      expect(audit?.viewportOverflow).toBe(false);
      if (previousClipPath) {
        expect(audit?.clipPath).not.toBe(previousClipPath);
      }
      previousClipPath = audit?.clipPath ?? '';

      for (const item of audit!.items) {
        expect(item.outsideTrack).toBe(false);
        if (item.id === tab.id) {
          expect(item.expanded).toBe('true');
          expect(item.ariaHidden).toBe('false');
          expect(item.wrapWidth).toBeGreaterThan(10);
          expect(item.textOverflow).toBe(false);
        } else {
          expect(item.expanded).toBe('false');
          expect(item.ariaHidden).toBe('true');
          expect(item.wrapWidth).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  test('homepage AppCustomizationSheet toggles sections, persists across reload, and resets defaults', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('desktop-1440'), 'Run customization roundtrip on desktop-1440');

    await installMockApi(page);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="overview-markets-strip"]');

    const customizeBtn = page.getByRole('button', { name: /Customize/i });
    await customizeBtn.click();

    await expect(
      page.getByTestId('homepage-customization-sheet'),
    ).toBeVisible();

    await page.getByTestId('customizer-toggle-markets').click();
    await expect(page.getByTestId('overview-markets-strip')).toHaveCount(0);

    await page.getByTestId('homepage-customization-sheet-done').click();
    await page.waitForTimeout(250);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main');
    await expect(page.getByTestId('overview-markets-strip')).toHaveCount(0);

    await page.getByRole('button', { name: /Customize/i }).click();
    await page.getByTestId('homepage-customization-sheet-reset').click();
    await expect(page.getByTestId('overview-markets-strip')).toBeVisible();
  });

  test('mobile cold load on Homepage and Settings keeps window.scrollY === 0 (no scroll-yank)', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Mobile 390x844 cold-load scroll check');

    await installMockApi(page, { adminUser: true });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="overview-markets-strip"]');
    await page.waitForTimeout(400);

    const homeScrollY = await page.evaluate(() => window.scrollY);
    expect(homeScrollY).toBe(0);

    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main');
    await page.waitForSelector('[data-scrollable-pill-shell]');
    await page.waitForTimeout(400);

    const settingsScrollY = await page.evaluate(() => window.scrollY);
    expect(settingsScrollY).toBe(0);
  });

  test('mobile News and Settings/Admin segmented & tab pill capsules have zero page-level horizontal overflow', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Mobile 390x844 pill capsule overflow check');

    await installMockApi(page, { adminUser: true });

    for (const route of ['/news', '/settings', '/settings?tab=admin']) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main');
      await page.waitForSelector('[data-scrollable-pill-shell]');
      await page.waitForTimeout(300);

      const layoutAudit = await page.evaluate(() => {
        const innerWidth = window.innerWidth;
        const scrollWidth = document.documentElement.scrollWidth;
        const shells = Array.from(
          document.querySelectorAll<HTMLElement>('[data-scrollable-pill-shell]'),
        ).map((el) => {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return {
            left: rect.left,
            right: rect.right,
            width: rect.width,
            overflowX: style.overflowX,
            overflowY: style.overflowY,
          };
        });
        return { innerWidth, scrollWidth, shells };
      });

      expect(layoutAudit.scrollWidth, `Route ${route} horizontal overflow`).toBeLessThanOrEqual(
        layoutAudit.innerWidth + 1,
      );
      expect(layoutAudit.shells.length, `Route ${route} has ScrollablePillShell`).toBeGreaterThan(0);
      for (const shell of layoutAudit.shells) {
        expect(shell.overflowX).toBe('hidden');
        expect(shell.left).toBeGreaterThanOrEqual(-1);
        expect(shell.right).toBeLessThanOrEqual(layoutAudit.innerWidth + 1);
      }
    }
  });
});

