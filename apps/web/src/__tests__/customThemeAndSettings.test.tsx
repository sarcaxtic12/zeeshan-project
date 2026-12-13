// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUSTOM_THEME_STARTERS } from '../design-system/tokens';
import { SettingsPage } from '../features/settings';
import { resetAuthForTests, seedAuthForTests } from '../hooks/useAuth';
import { resetPreferencesForTests } from '../hooks/useTheme';
import { clearApiCache } from '../lib/api';
import {
  CUSTOM_THEME_CSS_VARS,
  autoBalanceCustomTheme,
  buildCustomThemeVariables,
  deriveAutoSurfaceFromCanvas,
  evaluateCustomThemeContrast,
  isDarkHex,
  normalizeHexColor,
} from '../lib/customTheme';

function installMatchMedia(options?: {
  prefersDark?: boolean;
  isDesktop?: boolean;
}) {
  const prefersDark = options?.prefersDark ?? false;
  const isDesktop = options?.isDesktop ?? false;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('min-width: 1024px')
        ? isDesktop
        : query.includes('dark')
          ? prefersDark
          : false,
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

describe('Custom 3-Tier Theme Engine & Labeled Settings Menu', () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
    installMatchMedia({ prefersDark: false, isDesktop: false });
    clearApiCache();
    resetAuthForTests();
    resetPreferencesForTests();
    seedAuthForTests({
      id: 'usr_studio_1',
      username: 'studio_user',
      role: 'user',
      status: 'approved',
      createdAt: '2026-12-01T00:00:00.000Z',
      lastLoginAt: '2026-12-09T00:00:00.000Z',
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('generates all 51 CSS variables with translucent dock in standard contrast, opaque dock in high contrast, polarity adaptation, and CVD blue/orange palette', () => {
    const darkPalette = {
      canvas: '#0D1321',
      surface: '#1A2438',
      accent: '#38BDF8',
    };
    const lightPalette = {
      canvas: '#F4F6FA',
      surface: '#FFFFFF',
      accent: '#1D4ED8',
    };

    const darkStandard = buildCustomThemeVariables(darkPalette, {
      contrastLevel: 'standard',
      colorblindPalette: 'default',
    });

    expect(Object.keys(darkStandard.vars)).toHaveLength(
      CUSTOM_THEME_CSS_VARS.length,
    );
    for (const cssVar of CUSTOM_THEME_CSS_VARS) {
      expect(darkStandard.vars[cssVar]).toBeDefined();
      expect(darkStandard.vars[cssVar].length).toBeGreaterThan(0);
    }
    expect(darkStandard.isDark).toBe(true);
    expect(darkStandard.metaThemeColor).toBe('#0D1321');
    expect(darkStandard.statusBarStyle).toBe('default');

    // Control toolbar stays translucent (< 0.6 alpha) in standard contrast
    const rgbaMatch = /rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([0-9.]+)\s*\)/.exec(
      darkStandard.vars['--control-toolbar-bg'],
    );
    expect(rgbaMatch).not.toBeNull();
    expect(Number(rgbaMatch![1])).toBeLessThan(0.6);

    // High contrast turns control toolbar completely opaque
    const darkHighContrast = buildCustomThemeVariables(darkPalette, {
      contrastLevel: 'high',
      colorblindPalette: 'default',
    });
    expect(darkHighContrast.vars['--control-toolbar-bg']).toBe('#1A2438');

    // Light polarity adapts cleanly
    const lightStandard = buildCustomThemeVariables(lightPalette, {
      contrastLevel: 'standard',
      colorblindPalette: 'default',
    });
    expect(lightStandard.isDark).toBe(false);
    expect(lightStandard.statusBarStyle).toBe('default');
    expect(isDarkHex(lightPalette.canvas)).toBe(false);
    expect(isDarkHex(darkPalette.canvas)).toBe(true);

    // Colorblind-safe blue/orange overrides gain/loss away from green/red
    const darkCvd = buildCustomThemeVariables(darkPalette, {
      contrastLevel: 'standard',
      colorblindPalette: 'blue_orange',
    });
    expect(darkCvd.vars['--gain']).not.toBe(darkStandard.vars['--gain']);
    expect(darkCvd.vars['--loss']).not.toBe(darkStandard.vars['--loss']);
  });

  it('evaluates and auto-balances low-contrast custom themes to WCAG AA while keeping all starter palettes passing', () => {
    for (const starter of CUSTOM_THEME_STARTERS) {
      const report = evaluateCustomThemeContrast(starter);
      expect(report.grade).not.toBe('WARN');
      expect(report.ratios.textOnCanvas).toBeGreaterThanOrEqual(4.5);
      expect(report.ratios.textOnSurface).toBeGreaterThanOrEqual(4.5);
      expect(report.ratios.accentFgOnAccent).toBeGreaterThanOrEqual(4.5);
    }

    // Broken low-contrast combination: dark canvas + mismatched bright surface + dark accent
    const broken = {
      canvas: '#121212',
      surface: '#EEEEEE',
      accent: '#1E293B',
    };
    const before = evaluateCustomThemeContrast(broken);
    expect(before.grade).toBe('WARN');
    expect(before.issues.length).toBeGreaterThan(0);

    const balanced = autoBalanceCustomTheme(broken);
    const after = evaluateCustomThemeContrast(balanced);
    expect(after.grade).not.toBe('WARN');
    expect(after.issues).toHaveLength(0);
    expect(after.ratios.textOnCanvas).toBeGreaterThanOrEqual(4.5);
    expect(after.ratios.textOnSurface).toBeGreaterThanOrEqual(4.5);
    expect(after.ratios.accentFgOnAccent).toBeGreaterThanOrEqual(4.5);
    expect(after.ratios.accentOnSurface).toBeGreaterThanOrEqual(3.0);

    // Auto-derived surface preserves subtle elevation on dark and light canvases
    expect(normalizeHexColor(deriveAutoSurfaceFromCanvas('#000000'))).not.toBe(
      '#000000',
    );
    expect(normalizeHexColor(deriveAutoSurfaceFromCanvas('#F7F8FA'))).toBe(
      '#FFFFFF',
    );
  });

  it('opens ThemeCustomizerSheet, live-previews custom hex changes, reverts cleanly on Cancel, and persists on Apply', async () => {
    const putPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/settings') && method === 'PUT') {
        putPayloads.push(
          JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        );
        return jsonResponse({ ok: true });
      }
      if (url.includes('/api/noise-blocklist')) {
        return jsonResponse({ entries: [] });
      }
      return jsonResponse({});
    });

    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    // Navigate to Appearance & Theme section
    fireEvent.click(screen.getByTestId('settings-menu-appearance'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('daylight');

    // Open Theme Studio
    fireEvent.click(screen.getByTestId('open-theme-customizer-btn'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Theme Studio/i }),
    ).toBeInTheDocument();

    // Live preview immediately sets data-theme="custom" without firing PUT /api/settings
    expect(document.documentElement.getAttribute('data-theme')).toBe('custom');
    expect(putPayloads).toHaveLength(0);

    // Enter a custom Canvas hex, then switch to Accent tier and enter custom Accent hex
    const hexInput = screen.getByLabelText('Hex color code');
    fireEvent.change(hexInput, { target: { value: '#0B132B' } });
    expect(
      document.documentElement.style.getPropertyValue('--surface-canvas'),
    ).toBe('#0B132B');

    // Cancel reverts DOM cleanly back to daylight and strips custom inline CSS vars
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe(
        'daylight',
      );
    });
    expect(
      document.documentElement.style.getPropertyValue('--surface-canvas'),
    ).toBe('');
    expect(putPayloads).toHaveLength(0);

    // Re-open, configure Canvas / Surface / Accent, and Apply Theme
    fireEvent.click(screen.getByTestId('open-theme-customizer-btn'));
    fireEvent.change(screen.getByLabelText('Hex color code'), {
      target: { value: '#0B132B' },
    });
    fireEvent.click(screen.getByRole('radio', { name: /Surface/i }));
    fireEvent.change(screen.getByLabelText('Hex color code'), {
      target: { value: '#1C2541' },
    });
    fireEvent.click(screen.getByRole('radio', { name: /Accent/i }));
    fireEvent.change(screen.getByLabelText('Hex color code'), {
      target: { value: '#5BC0BE' },
    });

    fireEvent.click(screen.getByTestId('apply-custom-theme-btn'));

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('custom');
      expect(localStorage.getItem('meridian:theme')).toBe('custom');
      expect(putPayloads.some((p) => p.theme === 'custom')).toBe(true);
    });

    const appliedPayload = putPayloads.find((p) => p.theme === 'custom');
    expect(appliedPayload?.customTheme).toEqual({
      canvas: '#0B132B',
      surface: '#1C2541',
      accent: '#5BC0BE',
    });
    expect(
      document.documentElement.style.getPropertyValue('--accent'),
    ).toBe('#5BC0BE');
  });

  it('navigates all 5 labeled Settings sections cleanly on desktop and mobile with zero lost controls', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/noise-blocklist')) {
        return jsonResponse({
          entries: [
            {
              id: 'nb-1',
              kind: 'domain',
              pattern: 'clickbait.example',
              reason: 'Noise',
              hitCount: 2,
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }
      return jsonResponse({});
    });

    // Desktop master-detail rail
    installMatchMedia({ prefersDark: false, isDesktop: true });
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    // Account is active by default
    expect(
      screen.getByRole('heading', { name: /Profile & Username/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Log Out/i })).toBeInTheDocument();

    // Appearance & Theme
    fireEvent.click(screen.getByTestId('settings-menu-appearance'));
    expect(
      screen.getByTestId('open-theme-customizer-btn'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: /High Contrast/i }),
    ).toBeInTheDocument();

    // Market & Charts
    fireEvent.click(screen.getByTestId('settings-menu-market'));
    expect(
      screen.getByLabelText(/Default Chart Timeframe/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: /50 & 200-Day Averages/i }),
    ).toBeInTheDocument();

    // Alerts & Filters
    fireEvent.click(screen.getByTestId('settings-menu-alerts'));
    expect(
      await screen.findByText('clickbait.example'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /In-App Alerts & Quiet Hours/i }),
    ).toBeInTheDocument();

    // App & Connection
    fireEvent.click(screen.getByTestId('settings-menu-system'));
    expect(
      screen.getByRole('heading', { name: /^Install App$/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Custom backend API base URL/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Clear Offline Cache/i }),
    ).toBeInTheDocument();

    // Mobile back-to-menu drill-down flow
    cleanup();
    installMatchMedia({ prefersDark: false, isDesktop: false });
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: /Profile & Username/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('settings-menu-market'));
    expect(
      screen.getByLabelText(/Default Chart Timeframe/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('settings-back-btn'));
    expect(
      screen.getByTestId('settings-menu-appearance'),
    ).toBeInTheDocument();
  });
});
