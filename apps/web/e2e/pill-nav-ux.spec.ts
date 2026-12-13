import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMockApi } from './fixtures/mockApi';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOTS_DIR = path.resolve(__dirname, '..', 'test-results', 'screenshots');

const TAB_EXPECTATIONS = [
  { id: 'feed', label: 'Feed', expectedTitle: 'Meridian — Verified Feed' },
  { id: 'stocks', label: 'Stocks', expectedTitle: 'Meridian — Stocks' },
  { id: 'verify', label: 'Verify', expectedTitle: 'Meridian — Verify Claim' },
  { id: 'settings', label: 'Settings', expectedTitle: 'Meridian — Settings' },
] as const;

test.describe('Pill Navigation Bar, Translucency, Motion & Backdrop-Root Guard', () => {
  test('mobile bottom dock preserves Firefox Backdrop-Root guard & switches all 4 tabs cleanly', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Mobile bottom dock test');

    await installMockApi(page, { theme: 'obsidian' });
    await page.addInitScript(() => {
      localStorage.setItem('meridian:theme', 'obsidian');
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-track')).toBeVisible();
    await expect(page.getByTestId('story-card').first()).toBeVisible();

    mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, 'mobile-390-feed-obsidian.png'),
      fullPage: false,
    });

    // Check control toolbar blur(18px) & translucency (<0.6 alpha), zero ancestor Backdrop-Roots,
    // and opaque content layer (zero backdrop-filter).
    const elevationMetrics = await page.evaluate(() => {
      const dockNav = document.querySelector<HTMLElement>(
        '[data-testid="mobile-nav-dock"] .control-toolbar-surface, [data-testid="mobile-nav-dock"].control-toolbar-surface',
      );
      const card = document.querySelector<HTMLElement>('[data-layer="content"]');
      if (!dockNav || !card) return null;
      const dockStyle = window.getComputedStyle(dockNav);
      const cardStyle = window.getComputedStyle(card);
      const bg = dockStyle.backgroundColor;
      const rgbaMatch =
        /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+\s*(?:[,/]\s*([\d.]+))?\s*\)/i.exec(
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

    for (const tab of TAB_EXPECTATIONS) {
      const link = page.locator(
        `[data-testid="mobile-nav-track"] [data-pill-id="${tab.id}"]`,
      );
      await link.click();
      await expect(page).toHaveTitle(tab.expectedTitle);
      await expect(link).toHaveAttribute('aria-current', 'page');

      const audit = await page.evaluate(() => {
        const track = document.querySelector<HTMLElement>(
          '[data-testid="mobile-nav-track"]',
        );
        if (!track) return null;
        const trackRect = track.getBoundingClientRect();
        const items = Array.from(
          track.querySelectorAll<HTMLElement>('[data-pill-id]'),
        ).map((el) => {
          const elRect = el.getBoundingClientRect();
          return {
            id: el.dataset.pillId,
            ariaCurrent: el.getAttribute('aria-current'),
            outsideTrack:
              elRect.left < trackRect.left - 1 || elRect.right > trackRect.right + 1,
          };
        });

        return {
          viewportOverflow:
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth + 1,
          items,
        };
      });

      expect(audit).not.toBeNull();
      expect(audit?.viewportOverflow).toBe(false);
      expect(audit?.items.length).toBe(4);
      for (const item of audit!.items) {
        expect(item.outsideTrack).toBe(false);
        if (item.id === tab.id) {
          expect(item.ariaCurrent).toBe('page');
        } else {
          expect(item.ariaCurrent).toBeNull();
        }
      }
    }
  });

  test('mobile cold load on Feed and Settings keeps window.scrollY === 0 (no scroll-yank)', async ({
    page,
  }, testInfo) => {
    test.skip(
      !testInfo.project.name.startsWith('mobile'),
      'Mobile 390x844 cold-load scroll check',
    );

    await installMockApi(page, { adminUser: true });

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('story-card').first()).toBeVisible();
    const feedScrollY = await page.evaluate(() => window.scrollY);
    expect(feedScrollY).toBe(0);

    await page.goto('/settings', { waitUntil: 'networkidle' });
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('[data-scrollable-pill-shell]').first()).toBeVisible();
    const settingsScrollY = await page.evaluate(() => window.scrollY);
    expect(settingsScrollY).toBe(0);
  });

  test('mobile Feed, Stocks, and Settings/Admin segmented & tab pill capsules have zero horizontal overflow', async ({
    page,
  }, testInfo) => {
    test.skip(
      !testInfo.project.name.startsWith('mobile'),
      'Mobile 390x844 pill capsule overflow check',
    );

    await installMockApi(page, { adminUser: true });

    for (const route of ['/', '/stocks', '/settings', '/settings?tab=admin']) {
      await page.goto(route, { waitUntil: 'networkidle' });
      await expect(page.locator('main')).toBeVisible();
      await expect(page.locator('[data-scrollable-pill-shell]').first()).toBeVisible();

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

      expect(
        layoutAudit.scrollWidth,
        `Route ${route} horizontal overflow`,
      ).toBeLessThanOrEqual(layoutAudit.innerWidth + 1);
      expect(
        layoutAudit.shells.length,
        `Route ${route} has ScrollablePillShell`,
      ).toBeGreaterThan(0);
      for (const shell of layoutAudit.shells) {
        expect(shell.overflowX).toBe('hidden');
        expect(shell.left).toBeGreaterThanOrEqual(-1);
        expect(shell.right).toBeLessThanOrEqual(layoutAudit.innerWidth + 1);
      }
    }
  });
});
