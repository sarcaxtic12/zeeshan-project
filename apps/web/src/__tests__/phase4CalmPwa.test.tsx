// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerifiedStoryCluster } from '@meridian/shared';
import { PrivacyValue } from '../components/common/PrivacyValue';
import { StoryCard } from '../components/feed/StoryCard';
import { StoryDetailDrawer } from '../components/feed/StoryDetailDrawer';
import { VerificationBadge } from '../components/feed/VerificationBadge';
import { AppSheet } from '../design-system';
import { SettingsAccountSection } from '../features/settings/SettingsAccountSection';
import { VerifyPage } from '../features/verify';
import { resetAuthForTests, seedAuthForTests } from '../hooks/useAuth';
import { setPrivacyMode } from '../hooks/usePrivacyMode';
import { queryClient } from '../lib/queryClient';
import {
  LOGOUT_STORAGE_FALLBACK_KEY,
  subscribeLogoutBroadcast,
} from '../lib/sessionBroadcast';
import {
  MERIDIAN_V2_STORAGE_ALLOWLIST,
  STORAGE_SCHEMA_VERSION_KEY,
  TARGET_STORAGE_SCHEMA_VERSION,
  migrateLocalStorage,
} from '../lib/storageMigration';
import {
  createGlobalShortcutListener,
  setShortcutsDisabled,
} from '../shortcuts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeStory(
  overrides: Partial<VerifiedStoryCluster> = {},
): VerifiedStoryCluster {
  const now = new Date().toISOString();
  return {
    clusterId: 'cl-nvda-1',
    headline: 'NVIDIA expands rack-scale Blackwell shipments',
    calmActionFraming: 'Review supplier guidance before making changes.',
    aiDisclosure: 'ai_synthesized',
    verificationTier: 'confirmed',
    verificationScore: 9.2,
    roundedScore: 9,
    paywallLimited: false,
    firstSeenAt: now,
    lastSeenAt: now,
    wireAnchorAt: now,
    confirmedFacts: [
      {
        statement: 'Multiple filings confirm higher Q4 shipment cadence.',
        sourceIds: ['src-reuters'],
      },
    ],
    unverifiedOrSpeculativeClaims: [
      {
        statement: 'Unconfirmed rumor of Q2 price hike.',
        sourceIds: ['src-blog'],
      },
    ],
    impacts: [
      {
        symbol: 'NVDA',
        hopCount: 0,
        exposureScore: 0.92,
        pathLabels: ['Direct issuer'],
        mechanismSummary: 'Direct revenue impact',
        marketSession: 'RTH',
        timingState: 'ACTIVELY_REACTING',
        priceNative: 142.5,
        priceCurrency: 'USD',
        priceCad: 197.25,
        deltaSinceWirePct: 2.3,
        intradayZScore: 1.5,
        relativeVolume: 1.4,
        quoteLagSec: 5,
        quoteDelayWarning: false,
        peadWatch: false,
      },
    ],
    sources: [
      {
        sourceId: 'src-reuters',
        articleId: 'art-1',
        sourceName: 'Reuters',
        domain: 'reuters.com',
        tier: 'EDITORIAL_T1',
        url: 'https://reuters.com/nvda-blackwell',
        publishedAt: now,
        extractionStatus: 'FULL_TEXT',
        verbatimPassage: 'Shipments accelerated across hyperscale customers in Q4.',
      },
    ],
    audit: {
      rawScore: 9.2,
      finalScore: 9.2,
      roundedScore: 9,
      tier: 'confirmed',
      basePoints: 1.0,
      regulatoryPoints: 4.0,
      wirePoints: 2.2,
      independentEditorialPoints: 2.0,
      secondaryPoints: 0,
      penalties: {
        circularLoop: 0,
        anonymousOnly: 0,
        promoOrLawfirmWire: 0,
      },
      appliedCaps: [],
      paywallLimited: false,
      independentCount: 2,
      syndicationCollapsedCount: 0,
      contributions: [],
    },
    ...overrides,
  };
}

describe('Phase 4 Calm Shell, Epistemic UX, Verify & PWA Ergonomics', () => {
  beforeEach(() => {
    localStorage.clear();
    queryClient.clear();
    setPrivacyMode(false);
    setShortcutsDisabled(false);
    resetAuthForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('AC-21: migrateLocalStorage preserves all 16 v2 allowlisted keys and prunes legacy keys', () => {
    for (const key of MERIDIAN_V2_STORAGE_ALLOWLIST) {
      localStorage.setItem(key, 'keep-me');
    }
    localStorage.setItem('meridian:alwaysBlackSystemBars', 'true');
    localStorage.setItem('meridian:appSettings', '{"legacy":true}');
    localStorage.setItem('meridian:watchlist', '["NVDA"]');
    localStorage.setItem('meridian:serverUnlockToken', 'secret');
    localStorage.setItem('meridian:cache:/api/market/overview', '{}');
    localStorage.setItem('unrelated_external_key', 'untouched');

    const result = migrateLocalStorage();

    expect(result.version).toBe(TARGET_STORAGE_SCHEMA_VERSION);
    expect(localStorage.getItem(STORAGE_SCHEMA_VERSION_KEY)).toBe(
      TARGET_STORAGE_SCHEMA_VERSION,
    );
    for (const key of MERIDIAN_V2_STORAGE_ALLOWLIST) {
      if (key === STORAGE_SCHEMA_VERSION_KEY) continue;
      expect(localStorage.getItem(key)).toBe('keep-me');
    }
    expect(localStorage.getItem('meridian:alwaysBlackSystemBars')).toBeNull();
    expect(localStorage.getItem('meridian:appSettings')).toBeNull();
    expect(localStorage.getItem('meridian:watchlist')).toBeNull();
    expect(localStorage.getItem('meridian:serverUnlockToken')).toBeNull();
    expect(
      localStorage.getItem('meridian:cache:/api/market/overview'),
    ).toBeNull();
    expect(localStorage.getItem('unrelated_external_key')).toBe('untouched');
  });

  it('AC-18: VerificationBadge and StoryCard render non-P&L epistemic tokens, source chips ABOVE summary, immediate AI disclosure, and zero raw LLM metadata', () => {
    const tiers = [
      { tier: 'confirmed' as const, label: 'Confirmed', varName: '--epistemic-confirmed-fg' },
      { tier: 'corroborated' as const, label: 'Corroborated', varName: '--epistemic-corroborated-fg' },
      { tier: 'single_source' as const, label: 'Single Source', varName: '--epistemic-single-fg' },
      { tier: 'unverified_disputed' as const, label: 'Unverified / Disputed', varName: '--epistemic-unverified-fg' },
    ];

    const { rerender } = render(
      <VerificationBadge tier="confirmed" roundedScore={9.2} />,
    );
    for (const item of tiers) {
      rerender(<VerificationBadge tier={item.tier} roundedScore={8} />);
      const badge = screen.getByTestId('verification-badge');
      expect(badge).toHaveTextContent(`${item.label} · 8/10`);
      expect(badge.style.color).toContain(item.varName);
      expect(badge.style.color).not.toContain('--gain');
      expect(badge.style.color).not.toContain('--loss');
    }

    cleanup();
    const story = makeStory();
    const { container } = render(
      <MemoryRouter>
        <StoryCard story={story} onOpenStory={vi.fn()} />
      </MemoryRouter>,
    );

    const sourceChip = screen.getByRole('button', { name: /Reuters/i });
    const summaryEl = screen.getByText(
      /Multiple filings confirm higher Q4 shipment cadence\./i,
    );
    // Source chip must appear BEFORE the summary in DOM order
    expect(
      Boolean(
        sourceChip.compareDocumentPosition(summaryEl) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Immediate AI disclosure visible without tapping
    expect(screen.getByText(/AI Summary/i)).toBeInTheDocument();

    // Zero raw LLM metadata leaks
    const html = container.innerHTML;
    expect(html).not.toContain('modelUsed');
    expect(html).not.toContain('stageReached');
    expect(html).not.toContain('localScore');
    expect(html).not.toContain('gemini-');
  });

  it('AC-18: StoryDetailDrawer separates Confirmed facts vs. Unverified claims and shows verbatim quote preview', () => {
    const story = makeStory();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <StoryDetailDrawer
            storyId={story.clusterId}
            initialStory={story}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      screen.getByText(/Multiple filings confirm higher Q4 shipment cadence\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Unconfirmed rumor of Q2 price hike\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Shipments accelerated across hyperscale customers in Q4\./i),
    ).toBeInTheDocument();
  });

  it('AC-14: PrivacyValue masks personal amounts with aria-hidden + .sr-only and zero aria-label on spans', () => {
    const { container, rerender } = render(
      <PrivacyValue srLabel="Total holdings hidden">$42,500.00</PrivacyValue>,
    );
    expect(container.textContent).toContain('$42,500.00');

    act(() => {
      setPrivacyMode(true);
    });
    rerender(
      <PrivacyValue srLabel="Total holdings hidden">$42,500.00</PrivacyValue>,
    );

    expect(container.textContent).not.toContain('$42,500.00');
    const maskedVisual = container.querySelector('[aria-hidden="true"]');
    const srText = container.querySelector('.sr-only');
    expect(maskedVisual?.textContent).toBe('••••••');
    expect(srText?.textContent).toBe('Total holdings hidden');
    // WCAG: never put aria-label on generic <span> or <div>
    expect(container.querySelector('span[aria-label]')).toBeNull();
    expect(container.querySelector('div[aria-label]')).toBeNull();
  });

  it('AC-19: VerifyPage consumes Android share_target query params and submits to POST /api/verify/check', async () => {
    let postedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/verify/check') && init?.method === 'POST') {
        postedBody = JSON.parse(String(init.body ?? '{}')) as Record<
          string,
          unknown
        >;
        return jsonResponse({
          mode: 'url_inspected',
          matchedCluster: null,
          inspectedUrl: {
            canonicalUrl: 'https://example.com/post',
            domain: 'example.com',
            sourceTier: 'UNVERIFIED_SOCIAL',
            extractionStatus: 'FULL_TEXT',
            title: 'Fed cut',
            excerpt: 'Emergency cut tomorrow',
            robotsAllowed: true,
          },
          verificationTier: 'unverified_disputed',
          verificationScore: 3.1,
          roundedScore: 3,
          audit: {
            rawScore: 3.1,
            finalScore: 3.1,
            roundedScore: 3,
            tier: 'unverified_disputed',
            basePoints: 1.0,
            regulatoryPoints: 0,
            wirePoints: 0,
            independentEditorialPoints: 0,
            secondaryPoints: 2.1,
            penalties: {
              circularLoop: 0,
              anonymousOnly: 0,
              promoOrLawfirmWire: 0,
            },
            appliedCaps: [],
            paywallLimited: false,
            independentCount: 1,
            syndicationCollapsedCount: 0,
            contributions: [],
          },
          relatedSources: [],
          impacts: [],
          checkedAt: new Date().toISOString(),
        });
      }
      return jsonResponse({});
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter
          initialEntries={[
            '/verify?title=Fed+cut&text=Emergency+cut+tomorrow&url=https://example.com/post',
          ]}
        >
          <VerifyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const textarea = screen.getByRole('textbox');
    expect((textarea as HTMLTextAreaElement).value).toContain(
      'https://example.com/post',
    );

    fireEvent.click(screen.getByRole('button', { name: /Verify/i }));

    await waitFor(() => {
      expect(postedBody).not.toBeNull();
    });
    expect(JSON.stringify(postedBody)).toContain('https://example.com/post');
  });

  it('Phase 3 follow-up: SettingsAccountSection deletes via POST /api/auth/reauth + DELETE /api/account (never DELETE /api/auth/me)', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, url });
      if (url.includes('/api/auth/reauth') && method === 'POST') {
        return jsonResponse({
          ok: true,
          reauthenticatedAt: new Date().toISOString(),
        });
      }
      if (url.includes('/api/account') && method === 'DELETE') {
        return jsonResponse({ ok: true, deletedUserId: 'usr_1' });
      }
      if (url.includes('/api/sessions')) {
        return jsonResponse({ sessions: [] });
      }
      return jsonResponse({});
    });

    seedAuthForTests({
      id: 'usr_1',
      username: 'calm_user',
      role: 'user',
      status: 'approved',
      createdAt: '2026-12-01T00:00:00Z',
      lastLoginAt: '2026-12-01T00:00:00Z',
    });

    render(
      <MemoryRouter>
        <SettingsAccountSection />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('settings-delete-account-btn'));
    fireEvent.click(await screen.findByTestId('delete-reauth-btn'));
    await screen.findByTestId('delete-reauth-verified-badge');

    fireEvent.change(screen.getByTestId('settings-delete-confirm-input'), {
      target: { value: 'calm_user' },
    });
    fireEvent.click(screen.getByTestId('settings-confirm-delete-account-btn'));

    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'DELETE' && c.url.includes('/api/account'),
        ),
      ).toBe(true);
    });
    expect(
      calls.some(
        (c) => c.method === 'DELETE' && c.url.includes('/api/auth/me'),
      ),
    ).toBe(false);
  });

  it('AC-22: shortcuts suppress single-key presses inside inputs/contenteditable and when disabled', () => {
    const onOpenSearch = vi.fn();
    const onTogglePrivacy = vi.fn();
    const onNavigate = vi.fn();
    const listener = createGlobalShortcutListener({
      onOpenSearch,
      onTogglePrivacy,
      onNavigate,
    });

    const input = document.createElement('input');
    document.body.appendChild(input);

    // Suppressed inside <input>
    listener({
      key: 'p',
      target: input,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(onTogglePrivacy).not.toHaveBeenCalled();

    // Works on document.body when enabled
    listener({
      key: 'p',
      target: document.body,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(onTogglePrivacy).toHaveBeenCalledTimes(1);

    // Suppressed when disabled in Settings
    setShortcutsDisabled(true);
    listener({
      key: '/',
      target: document.body,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(onOpenSearch).not.toHaveBeenCalled();

    input.remove();
  });

  it('AC-20: subscribeLogoutBroadcast invokes callback on cross-tab storage fallback event', () => {
    const onLogout = vi.fn();
    const unsub = subscribeLogoutBroadcast(onLogout);

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: LOGOUT_STORAGE_FALLBACK_KEY,
        newValue: JSON.stringify({
          type: 'LOGOUT',
          reason: 'other_tab',
          at: Date.now() + 100,
          senderId: 'tab_remote_other',
        }),
      }),
    );

    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(onLogout.mock.calls[0][0].reason).toBe('other_tab');
    unsub();
  });

  it('AC-10: AppSheet closes on Escape and integrates with CloseWatcher when supported', () => {
    const onClose = vi.fn();
    let capturedWatcher: { onclose: (() => void) | null; destroy: ReturnType<typeof vi.fn> } | null = null;
    class FakeCloseWatcher {
      onclose: (() => void) | null = null;
      destroy = vi.fn();
      constructor() {
        capturedWatcher = this;
      }
    }
    Object.defineProperty(window, 'CloseWatcher', {
      configurable: true,
      writable: true,
      value: FakeCloseWatcher,
    });

    render(
      <AppSheet isOpen={true} onClose={onClose} title="Story Details">
        <div>Drawer body</div>
      </AppSheet>,
    );

    expect(capturedWatcher).not.toBeNull();
    act(() => {
      capturedWatcher?.onclose?.();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    Reflect.deleteProperty(window, 'CloseWatcher');
  });
});
