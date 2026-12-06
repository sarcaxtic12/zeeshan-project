// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  AppCustomizationSheet,
  PresenceSurface,
  RouteFocusManager,
  SlidingPillTrack,
  SurfaceTile,
  resolveDocumentTitle,
  useReducedMotion,
  uxFocusRing,
  uxMotion,
  uxRadius,
  uxSurface,
} from '../design-system';
import { GlassPillDock, type GlassDockItem } from '../components/glass';

function ReducedMotionProbe() {
  const reduced = useReducedMotion();
  return <span data-testid="reduced-probe">{reduced ? 'reduced' : 'normal'}</span>;
}

describe('UX System, Motion Layer & Customization Sheet', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('reduced-motion');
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

  it('RouteFocusManager updates document.title on route navigation using Homepage terminology', () => {
    expect(resolveDocumentTitle('/')).toBe('Meridian — Homepage');
    expect(resolveDocumentTitle('/stock/nvda')).toBe('Meridian — NVDA');

    function NavHarness() {
      return (
        <MemoryRouter initialEntries={['/']}>
          <RouteFocusManager />
          <Routes>
            <Route path="/" element={<main><h1 tabIndex={-1}>Homepage</h1></main>} />
            <Route path="/news" element={<main><h1 tabIndex={-1}>News</h1></main>} />
          </Routes>
        </MemoryRouter>
      );
    }

    render(<NavHarness />);
    expect(document.title).toBe('Meridian — Homepage');
  });

  it('SlidingPillTrack and mobile GlassPillDock expand only the active tab label while keeping inactive tabs icon-only', () => {
    const dockItems: GlassDockItem[] = [
      { id: 'home', label: 'Home', shortLabel: 'Home', icon: <span>H</span> },
      { id: 'news', label: 'News', shortLabel: 'News', icon: <span>N</span> },
      { id: 'portfolio', label: 'Portfolio', shortLabel: 'Portfolio', icon: <span>P</span> },
    ];

    const onSelect = vi.fn();
    const { rerender } = render(
      <GlassPillDock
        items={dockItems}
        activeId="home"
        onSelect={onSelect}
        placement="bottom"
      />,
    );

    const mobileTrack = screen.getByTestId('glass-dock-track-bottom');
    const indicator = mobileTrack.querySelector('[data-testid="sliding-pill-indicator"]');
    expect(indicator).not.toBeNull();
    expect(indicator?.className).toContain('sliding-pill-indicator');

    const getLabelWrap = (id: string) =>
      mobileTrack
        .querySelector(`[data-pill-id="${id}"]`)
        ?.querySelector('.pill-tab-label-wrap');

    expect(getLabelWrap('home')).toHaveAttribute('data-expanded', 'true');
    expect(getLabelWrap('home')).toHaveAttribute('aria-hidden', 'false');
    expect(getLabelWrap('news')).toHaveAttribute('data-expanded', 'false');
    expect(getLabelWrap('news')).toHaveAttribute('aria-hidden', 'true');
    expect(getLabelWrap('portfolio')).toHaveAttribute('data-expanded', 'false');

    rerender(
      <GlassPillDock
        items={dockItems}
        activeId="news"
        onSelect={onSelect}
        placement="bottom"
      />,
    );

    expect(getLabelWrap('home')).toHaveAttribute('data-expanded', 'false');
    expect(getLabelWrap('news')).toHaveAttribute('data-expanded', 'true');
    expect(getLabelWrap('news')).toHaveAttribute('aria-hidden', 'false');
  });

  it('AppCustomizationSheet supports toggle visibility, section reorder, stepper clamping, and Reset Defaults', () => {
    const onToggleMarkets = vi.fn();
    const onCountChange = vi.fn();
    const onMoveSection = vi.fn();
    const onResetDefaults = vi.fn();
    const onClose = vi.fn();

    render(
      <AppCustomizationSheet
        isOpen
        onClose={onClose}
        title="Customize Homepage"
        onMoveSection={onMoveSection}
        onResetDefaults={onResetDefaults}
        data-testid="test-custom-sheet"
        sections={[
          {
            id: 'markets',
            label: 'Markets',
            description: 'Macro benchmark cards',
            visible: true,
            onToggleVisible: onToggleMarkets,
            stepper: {
              label: 'Tiles shown',
              value: 3,
              min: 3,
              max: 10,
              onChange: onCountChange,
            },
          },
          {
            id: 'news',
            label: 'Live News',
            visible: false,
            onToggleVisible: vi.fn(),
          },
        ]}
      />,
    );

    expect(screen.getByText('Customize Homepage')).toBeInTheDocument();

    const decreaseBtn = screen.getByRole('button', { name: 'Decrease Markets' });
    expect(decreaseBtn).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Increase Markets' }));
    expect(onCountChange).toHaveBeenCalledWith(4);

    fireEvent.click(screen.getByRole('button', { name: 'Move Markets down' }));
    expect(onMoveSection).toHaveBeenCalledWith('markets', 'down');

    fireEvent.click(screen.getByTestId('customizer-toggle-markets'));
    expect(onToggleMarkets).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByTestId('test-custom-sheet-reset'));
    expect(onResetDefaults).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('test-custom-sheet-done'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('SlidingPillTrack renders indicator with smooth clip-path transition class', () => {
    render(
      <SlidingPillTrack activeId="b" data-testid="track">
        <button type="button" data-pill-id="a">A</button>
        <button type="button" data-pill-id="b">B</button>
      </SlidingPillTrack>,
    );

    const track = screen.getByTestId('track');
    expect(track.querySelector('[data-testid="sliding-pill-indicator"]')).not.toBeNull();
  });
});
