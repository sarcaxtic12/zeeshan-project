// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  MotionProvider,
  PresenceSurface,
  RouteFocusManager,
  SurfaceTile,
  resolveDocumentTitle,
  useReducedMotion,
  uxFocusRing,
  uxMotion,
  uxRadius,
  uxSurface,
} from '../design-system';
import { AppShell } from '../components/layout/AppShell';
import { queryClient } from '../lib/queryClient';

function ReducedMotionProbe() {
  const reduced = useReducedMotion();
  return <span data-testid="reduced-probe">{reduced ? 'reduced' : 'normal'}</span>;
}

describe('UX System & Motion Layer', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('reduced-motion');
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    document.documentElement.classList.remove('reduced-motion');
    cleanup();
    vi.restoreAllMocks();
  });

  it('uxRadius, uxMotion, uxSurface, and uxFocusRing resolve token-backed semantics with zero raw Tailwind sizes', () => {
    expect(uxRadius('pill')).toBe('rounded-full');
    expect(uxRadius('badge')).toBe('rounded-badge');
    expect(uxRadius('well')).toBe('rounded-well');
    expect(uxRadius('nested')).toBe('rounded-nested');
    expect(uxRadius('card')).toBe('rounded-card');
    expect(uxRadius('sheet', 'top')).toBe('rounded-t-sheet');
    expect(uxRadius('sheet', 'start')).toBe('rounded-s-sheet');

    expect(uxMotion('micro')).not.toContain('transition-all');
    expect(uxMotion('micro')).toContain('--motion-duration-micro');
    expect(uxMotion('drawer')).toContain('--motion-duration-drawer');

    const interactiveCard = uxSurface({
      tier: 'nested',
      padding: 'sm',
      interactive: true,
      pressable: true,
    });
    expect(interactiveCard).toContain('rounded-nested');
    expect(interactiveCard).toContain('bg-[var(--surface-low)]');
    expect(interactiveCard).toContain('pill-hover-surface');
    expect(interactiveCard).toContain('active:scale-[var(--motion-scale-press)]');

    expect(uxFocusRing()).toContain('focus-visible:outline-2');
  });

  it('SurfaceTile emits data-layer="content", concentric radius, and polymorphic tags', () => {
    render(
      <>
        <SurfaceTile data-testid="tile-div" padding="sm">
          Static Content
        </SurfaceTile>
        <SurfaceTile
          as="button"
          data-testid="tile-btn"
          interactive
          pressable
          tone="accent"
        >
          Action Content
        </SurfaceTile>
      </>,
    );

    const divTile = screen.getByTestId('tile-div');
    expect(divTile.tagName).toBe('DIV');
    expect(divTile).toHaveAttribute('data-layer', 'content');
    expect(divTile.className).toContain('rounded-nested');

    const btnTile = screen.getByTestId('tile-btn');
    expect(btnTile.tagName).toBe('BUTTON');
    expect(btnTile).toHaveAttribute('type', 'button');
    expect(btnTile).toHaveAttribute('data-layer', 'content');
    expect(btnTile.className).toContain('bg-[var(--accent-soft)]');
  });

  it('PresenceSurface marks departing subtrees inert during exit and propagates instant enter', () => {
    const { rerender } = render(
      <PresenceSurface
        status="entered"
        variant="modal"
        instantEnter
        data-testid="presence-box"
      >
        Overlay Body
      </PresenceSurface>,
    );

    const box = screen.getByTestId('presence-box');
    expect(box.className).toContain('meridian-presence-modal');
    expect(box).toHaveAttribute('data-presence', 'entered');
    expect(box).toHaveAttribute('data-instant', 'true');
    expect(box.hasAttribute('inert')).toBe(false);

    rerender(
      <PresenceSurface
        status="exiting"
        variant="drawer-bottom"
        data-testid="presence-box"
      >
        Overlay Body
      </PresenceSurface>,
    );

    expect(box.className).toContain('meridian-presence-drawer-bottom');
    expect(box).toHaveAttribute('data-presence', 'exiting');
    expect(box.hasAttribute('inert')).toBe(true);
  });

  it('useReducedMotion tracks :root.reduced-motion reactively', async () => {
    render(<ReducedMotionProbe />);
    expect(screen.getByTestId('reduced-probe')).toHaveTextContent('normal');

    await act(async () => {
      document.documentElement.classList.add('reduced-motion');
    });
    await vi.waitFor(() => {
      expect(screen.getByTestId('reduced-probe')).toHaveTextContent('reduced');
    });
  });

  it('RouteFocusManager updates document.title on calm 4-tab routes', () => {
    expect(resolveDocumentTitle('/')).toBe('Meridian — Verified Feed');
    expect(resolveDocumentTitle('/stocks')).toBe('Meridian — Stocks');
    expect(resolveDocumentTitle('/stocks/nvda')).toBe('Meridian — NVDA');
    expect(resolveDocumentTitle('/verify')).toBe('Meridian — Verify Claim');
    expect(resolveDocumentTitle('/settings')).toBe('Meridian — Settings');

    function NavHarness() {
      return (
        <MemoryRouter initialEntries={['/']}>
          <RouteFocusManager />
          <Routes>
            <Route
              path="/"
              element={
                <main>
                  <h1 tabIndex={-1}>Verified Feed</h1>
                </main>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    }

    render(<NavHarness />);
    expect(document.title).toBe('Meridian — Verified Feed');
  });

  it('renders mobile AppShell bottom navigation with semantic <nav aria-label="Primary">, <a aria-current="page">, and SlidingPillTrack', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/verify']}>
          <MotionProvider>
            <AppShell>
              <h1 tabIndex={-1}>Verify</h1>
            </AppShell>
          </MotionProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.getAttribute('role')).not.toBe('tablist');
    const links = nav.querySelectorAll('a');
    expect(links.length).toBe(4);

    const activeLink = screen.getByRole('link', { name: 'Verify' });
    expect(activeLink).toHaveAttribute('aria-current', 'page');

    const track = screen.getByTestId('mobile-nav-track');
    const indicator = track.querySelector('[data-testid="sliding-pill-indicator"]');
    expect(indicator).not.toBeNull();
  });
});
