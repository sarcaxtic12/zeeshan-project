import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  AppPillSegmentedControl,
  AppPillSwitch,
  AppPillTabs,
  AppSheet,
  FlatDataCard,
  MetricRing,
  MotionProvider,
  SlidingPillTrack,
  SurfaceTile,
  uxDensityRow,
  uxDensityStack,
} from '../design-system';
import { AppShell } from '../components/layout/AppShell';
import { queryClient } from '../lib/queryClient';
import { useScrollNavVisibility } from '../hooks/useScrollNavVisibility';

function mockRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}

function createPointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: { clientX: number; pointerId?: number; button?: number; pointerType?: string },
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    button: init.button ?? 0,
  });
  Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'touch' });
  return ev;
}

describe('UX, Density, Sheet Portal & Motion Overhaul', () => {
  it('portals AppSheet into document.body at z-[60] with dvh & overscroll-contain and locks/restores html+body scroll', () => {
    const { container, unmount } = render(
      <AppSheet isOpen={true} onClose={vi.fn()} placement="bottom" title="Customize Homepage">
        <p>Sheet content</p>
      </AppSheet>,
    );

    // Must not render inline inside the local React container (escapes transform stacking contexts)
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.className).toContain('z-[60]');

    const sheet = screen.getByTestId('glass-sheet');
    expect(sheet.className).toContain('max-h-[85dvh]');

    const scrollBody = sheet.querySelector('.overscroll-contain');
    expect(scrollBody).not.toBeNull();
    expect(scrollBody?.className).toContain('touch-pan-y');

    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');

    unmount();
    expect(document.body.style.overflow).toBe('');
    expect(document.documentElement.style.overflow).toBe('');
    cleanup();
  });

  it('wraps both AppPillSegmentedControl and AppPillTabs inside an intact max-w-full overflow-hidden rounded outer capsule with internal horizontal scroll', () => {
    render(
      <MotionProvider>
        <AppPillSegmentedControl
          ariaLabel="Story Filter"
          value="all"
          onChange={vi.fn()}
          options={[
            { value: 'all', label: 'All Stories' },
            { value: 'urgent', label: 'Urgent Only' },
            { value: 'high', label: 'High & Urgent' },
            { value: 'mine', label: 'My Stocks Only' },
          ]}
        />
        <AppPillTabs
          ariaLabel="Settings Sections"
          value="general"
          onChange={vi.fn()}
          options={[
            { value: 'general', label: 'General' },
            { value: 'alerts', label: 'In-App Alerts' },
            { value: 'privacy', label: 'Noise Blocklist' },
            { value: 'admin', label: 'Admin Portal' },
          ]}
        />
      </MotionProvider>,
    );

    const group = screen.getByRole('radiogroup', { name: 'Story Filter' });
    const segmentScrollTrack = group.parentElement;
    const segmentShell = group.closest<HTMLElement>('[data-scrollable-pill-shell]');
    expect(segmentScrollTrack?.className).toContain('max-w-full');
    expect(segmentScrollTrack?.className).toContain('overflow-x-auto');
    expect(segmentShell).not.toBeNull();
    expect(segmentShell?.className).toContain('max-w-full');
    expect(segmentShell?.className).toContain('overflow-hidden');
    expect(segmentShell?.className).toContain('rounded-full');

    const tablist = screen.getByRole('tablist', { name: 'Settings Sections' });
    const tabScrollTrack = tablist.parentElement;
    const tabShell = tablist.closest<HTMLElement>('[data-scrollable-pill-shell]');
    expect(tabScrollTrack?.className).toContain('max-w-full');
    expect(tabScrollTrack?.className).toContain('overflow-x-auto');
    expect(tabShell).not.toBeNull();
    expect(tabShell?.className).toContain('max-w-full');
    expect(tabShell?.className).toContain('overflow-hidden');
    expect(tabShell?.className).toContain('rounded-full');
    cleanup();
  });

  it('never invokes Element.prototype.scrollIntoView when AppPillSegmentedControl re-renders with new inline options arrays', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView',
    );
    const scrollIntoViewSpy = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollIntoViewSpy,
    });

    try {
      const onChange = vi.fn();
      const { rerender } = render(
        <MotionProvider>
          <AppPillSegmentedControl
            ariaLabel="Range Filter"
            value="1Y"
            onChange={onChange}
            options={[
              { value: '1D', label: '1D' },
              { value: '1M', label: '1M' },
              { value: '1Y', label: '1Y' },
              { value: 'MAX', label: 'MAX' },
            ]}
          />
        </MotionProvider>,
      );

      // Simulate 1Hz WebSocket tick re-renders passing brand-new inline options array identities
      for (let tick = 0; tick < 3; tick += 1) {
        rerender(
          <MotionProvider>
            <AppPillSegmentedControl
              ariaLabel="Range Filter"
              value="1Y"
              onChange={onChange}
              options={[
                { value: '1D', label: '1D', count: tick },
                { value: '1M', label: '1M', count: tick + 1 },
                { value: '1Y', label: '1Y', count: tick + 2 },
                { value: 'MAX', label: 'MAX', count: tick + 3 },
              ]}
            />
          </MotionProvider>,
        );
      }

      // Even switching the active value must never call scrollIntoView (vertical scroll-yank guard)
      rerender(
        <MotionProvider>
          <AppPillSegmentedControl
            ariaLabel="Range Filter"
            value="MAX"
            onChange={onChange}
            options={[
              { value: '1D', label: '1D' },
              { value: '1M', label: '1M' },
              { value: '1Y', label: '1Y' },
              { value: 'MAX', label: 'MAX' },
            ]}
          />
        </MotionProvider>,
      );

      expect(scrollIntoViewSpy).toHaveBeenCalledTimes(0);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalDescriptor);
      } else {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
      cleanup();
    }
  });

  it('wires --density-* CSS variables directly into FlatDataCard, SurfaceTile, uxDensityStack, and uxDensityRow', () => {
    const { container } = render(
      <div className={uxDensityStack()}>
        <FlatDataCard padding="md" data-testid="density-card">
          <SurfaceTile padding="sm" data-testid="density-tile" className={uxDensityRow()}>
            Item
          </SurfaceTile>
        </FlatDataCard>
      </div>,
    );

    expect(container.firstElementChild?.className).toContain('gap-[var(--density-section-gap)]');
    expect(screen.getByTestId('density-card').className).toContain('p-[var(--density-card-pad)]');
    expect(screen.getByTestId('density-tile').className).toContain('--density-card-pad');
    expect(screen.getByTestId('density-tile').className).toContain('py-[var(--density-row-py)]');
    cleanup();
  });

  it('supports draggable touch-none mode and rapid activeId updates on SlidingPillTrack', () => {
    const onSelectId = vi.fn();
    const { rerender } = render(
      <MotionProvider>
        <SlidingPillTrack
          activeId="home"
          draggable
          onSelectId={onSelectId}
          data-testid="draggable-track"
        >
          <button type="button" data-pill-id="home">Home</button>
          <button type="button" data-pill-id="news">News</button>
          <button type="button" data-pill-id="settings">Settings</button>
        </SlidingPillTrack>
      </MotionProvider>,
    );

    const track = screen.getByTestId('draggable-track');
    expect(track.style.touchAction).toBe('none');
    expect(screen.getByTestId('sliding-pill-indicator')).toBeInTheDocument();

    // Rapidly switch activeId across tabs without throwing or unmounting indicator
    rerender(
      <MotionProvider>
        <SlidingPillTrack activeId="news" draggable onSelectId={onSelectId} data-testid="draggable-track">
          <button type="button" data-pill-id="home">Home</button>
          <button type="button" data-pill-id="news">News</button>
          <button type="button" data-pill-id="settings">Settings</button>
        </SlidingPillTrack>
      </MotionProvider>,
    );
    rerender(
      <MotionProvider>
        <SlidingPillTrack activeId="settings" draggable onSelectId={onSelectId} data-testid="draggable-track">
          <button type="button" data-pill-id="home">Home</button>
          <button type="button" data-pill-id="news">News</button>
          <button type="button" data-pill-id="settings">Settings</button>
        </SlidingPillTrack>
      </MotionProvider>,
    );

    expect(screen.getByTestId('sliding-pill-indicator')).toBeInTheDocument();
    cleanup();
  });

  it('renders sliding-pill-drag-preview with hovered tab title while dragging SlidingPillTrack and selects cleanly on release', async () => {
    const onSelectId = vi.fn();
    const labels: Record<string, string> = {
      home: 'Home',
      news: 'News',
      settings: 'Settings',
    };

    render(
      <MotionProvider>
        <SlidingPillTrack
          activeId="home"
          draggable
          onSelectId={onSelectId}
          getDragLabel={(id) => labels[id] ?? id}
          data-testid="draggable-preview-track"
        >
          <button type="button" data-pill-id="home">Home</button>
          <button type="button" data-pill-id="news">News</button>
          <button type="button" data-pill-id="settings">Settings</button>
        </SlidingPillTrack>
      </MotionProvider>,
    );

    const track = screen.getByTestId('draggable-preview-track');
    const homeBtn = screen.getByRole('button', { name: 'Home' });
    const newsBtn = screen.getByRole('button', { name: 'News' });
    const settingsBtn = screen.getByRole('button', { name: 'Settings' });

    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(mockRect(0, 0, 300, 44));
    vi.spyOn(homeBtn, 'getBoundingClientRect').mockReturnValue(mockRect(0, 0, 100, 44));
    vi.spyOn(newsBtn, 'getBoundingClientRect').mockReturnValue(mockRect(100, 0, 100, 44));
    vi.spyOn(settingsBtn, 'getBoundingClientRect').mockReturnValue(mockRect(200, 0, 100, 44));

    expect(screen.queryByTestId('sliding-pill-drag-preview')).toBeNull();

    fireEvent(track, createPointerEvent('pointerdown', { clientX: 40, pointerId: 1 }));
    fireEvent(track, createPointerEvent('pointermove', { clientX: 150, pointerId: 1 }));

    expect(track).toHaveAttribute('data-dragging', 'true');
    const preview = screen.getByTestId('sliding-pill-drag-preview');
    expect(preview).toHaveTextContent('News');

    fireEvent(track, createPointerEvent('pointermove', { clientX: 250, pointerId: 1 }));
    expect(screen.getByTestId('sliding-pill-drag-preview')).toHaveTextContent('Settings');

    fireEvent(track, createPointerEvent('pointerup', { clientX: 250, pointerId: 1 }));

    expect(onSelectId).toHaveBeenCalledTimes(1);
    expect(onSelectId).toHaveBeenCalledWith('settings');
    expect(track).not.toHaveAttribute('data-dragging');
    expect(newsBtn).not.toHaveAttribute('data-drag-target');
    expect(settingsBtn).not.toHaveAttribute('data-drag-target');

    await waitFor(() => {
      expect(screen.queryByTestId('sliding-pill-drag-preview')).toBeNull();
    });

    cleanup();
  });

  it('tracks SlidingPillTrack drag scrubbing via window pointer events with touch-none and snaps cleanly on release', async () => {
    const onSelectId = vi.fn();
    const labels: Record<string, string> = {
      home: 'Home',
      news: 'News',
      portfolio: 'Portfolio',
      settings: 'Settings',
    };

    render(
      <MotionProvider>
        <SlidingPillTrack
          activeId="home"
          draggable
          onSelectId={onSelectId}
          getDragLabel={(id) => labels[id] ?? id}
          data-testid="window-drag-track"
        >
          <button type="button" data-pill-id="home" className="touch-none select-none">Home</button>
          <button type="button" data-pill-id="news" className="touch-none select-none">News</button>
          <button type="button" data-pill-id="portfolio" className="touch-none select-none">Portfolio</button>
          <button type="button" data-pill-id="settings" className="touch-none select-none">Settings</button>
        </SlidingPillTrack>
      </MotionProvider>,
    );

    const track = screen.getByTestId('window-drag-track');
    const homeBtn = screen.getByRole('button', { name: 'Home' });
    const newsBtn = screen.getByRole('button', { name: 'News' });
    const portfolioBtn = screen.getByRole('button', { name: 'Portfolio' });
    const settingsBtn = screen.getByRole('button', { name: 'Settings' });

    expect(track.className).toContain('touch-none');
    expect(track.className).toContain('select-none');
    expect(track.style.touchAction).toBe('none');
    expect(track).toHaveAttribute('data-pill-draggable', 'true');

    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(mockRect(10, 0, 320, 44));
    vi.spyOn(homeBtn, 'getBoundingClientRect').mockReturnValue(mockRect(10, 0, 80, 44));
    vi.spyOn(newsBtn, 'getBoundingClientRect').mockReturnValue(mockRect(90, 0, 80, 44));
    vi.spyOn(portfolioBtn, 'getBoundingClientRect').mockReturnValue(mockRect(170, 0, 80, 44));
    vi.spyOn(settingsBtn, 'getBoundingClientRect').mockReturnValue(mockRect(250, 0, 80, 44));

    // Start touch drag on a child button, then deliver move/up directly to window (simulating dropped pointer capture)
    fireEvent(homeBtn, createPointerEvent('pointerdown', { clientX: 40, pointerId: 7, pointerType: 'touch' }));
    fireEvent(window, createPointerEvent('pointermove', { clientX: 120, pointerId: 7, pointerType: 'touch' }));

    expect(track).toHaveAttribute('data-dragging', 'true');
    expect(screen.getByTestId('sliding-pill-drag-preview')).toHaveTextContent('News');
    expect(newsBtn).toHaveAttribute('data-drag-target', 'true');

    fireEvent(window, createPointerEvent('pointermove', { clientX: 210, pointerId: 7, pointerType: 'touch' }));
    expect(screen.getByTestId('sliding-pill-drag-preview')).toHaveTextContent('Portfolio');
    expect(portfolioBtn).toHaveAttribute('data-drag-target', 'true');

    // Release on window guarantees magnetic snap to hovered tab
    fireEvent(window, createPointerEvent('pointerup', { clientX: 210, pointerId: 7, pointerType: 'touch' }));

    expect(onSelectId).toHaveBeenCalledTimes(1);
    expect(onSelectId).toHaveBeenCalledWith('portfolio');
    expect(track).not.toHaveAttribute('data-dragging');
    expect(portfolioBtn).not.toHaveAttribute('data-drag-target');

    await waitFor(() => {
      expect(screen.queryByTestId('sliding-pill-drag-preview')).toBeNull();
    });

    cleanup();
  });

  it('renders MetricRing with concentric single-origin SVG rings and truncated centered sublabel containment', () => {
    render(
      <MetricRing
        size="lg"
        progress={68}
        tone="accent"
        label="2d"
        sublabel="BOC_RATE_DECISION"
        data-testid="concentric-orb"
      />,
    );

    const orb = screen.getByTestId('concentric-orb');
    // When progress ring is present, outer CSS border is omitted so SVG track & progress arc share one exact origin
    expect(orb.className).not.toContain('border-[var(--border-subtle)]');

    const svg = orb.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('class')).toContain('inset-0');
    expect(svg?.getAttribute('class')).toContain('h-full');
    expect(svg?.getAttribute('class')).toContain('w-full');

    const circles = svg?.querySelectorAll('circle') ?? [];
    expect(circles.length).toBe(2);
    const [trackCircle, progressCircle] = Array.from(circles);
    expect(trackCircle.getAttribute('cx')).toBe(progressCircle.getAttribute('cx'));
    expect(trackCircle.getAttribute('cy')).toBe(progressCircle.getAttribute('cy'));
    expect(trackCircle.getAttribute('r')).toBe(progressCircle.getAttribute('r'));

    const sublabelEl = screen.getByText('BOC_RATE_DECISION');
    expect(sublabelEl.className).toContain('truncate');
    expect(sublabelEl.className).toContain('text-xs');
    expect(sublabelEl.parentElement?.className).toContain('max-w-[78%]');
    expect(sublabelEl.parentElement?.className).toContain('text-center');

    cleanup();
  });

  it('useScrollNavVisibility ignores tiny/slow scroll, hides on fast downward scroll, returns on upward scroll or 180ms idle, and respects paused', () => {
    vi.useFakeTimers();
    const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    let currentScrollY = 0;
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      get: () => currentScrollY,
    });

    const ScrollHarness: React.FC<{ paused?: boolean }> = ({ paused = false }) => {
      const hidden = useScrollNavVisibility({ enabled: true, paused });
      return <div data-testid="scroll-nav-state" data-hidden={hidden ? 'true' : 'false'} />;
    };

    const emitScroll = (nextY: number, advanceMs: number) => {
      act(() => {
        vi.advanceTimersByTime(advanceMs);
        currentScrollY = nextY;
        window.dispatchEvent(new Event('scroll'));
      });
    };

    try {
      const { rerender } = render(<ScrollHarness paused={false} />);
      const stateEl = screen.getByTestId('scroll-nav-state');
      expect(stateEl).toHaveAttribute('data-hidden', 'false');

      // Tiny scroll (below minDownTravelPx and minScrollY) stays visible
      emitScroll(30, 16);
      expect(stateEl).toHaveAttribute('data-hidden', 'false');

      // Slow downward scroll (dy=60 over 150ms => 0.4px/ms < 0.9px/ms) stays visible
      emitScroll(90, 150);
      expect(stateEl).toHaveAttribute('data-hidden', 'false');

      // Fast downward scroll (dy=60 over 20ms => 3.0px/ms >= 0.9, travel >= 48, scrollY=150 > 80) hides
      emitScroll(150, 20);
      expect(stateEl).toHaveAttribute('data-hidden', 'true');

      // Upward scroll (dy=-10 <= -6) immediately reveals
      emitScroll(140, 16);
      expect(stateEl).toHaveAttribute('data-hidden', 'false');

      // Hide again via fast downward scroll, then wait 180ms idle -> immediately returns
      emitScroll(210, 20);
      expect(stateEl).toHaveAttribute('data-hidden', 'true');
      act(() => {
        vi.advanceTimersByTime(180);
      });
      expect(stateEl).toHaveAttribute('data-hidden', 'false');

      // Hide again after idle (initial frame + fast downward flick), then set paused={true} -> stays visible
      emitScroll(220, 20);
      emitScroll(280, 16);
      expect(stateEl).toHaveAttribute('data-hidden', 'true');
      rerender(<ScrollHarness paused={true} />);
      expect(stateEl).toHaveAttribute('data-hidden', 'false');
      emitScroll(300, 16);
      emitScroll(380, 16);
      expect(stateEl).toHaveAttribute('data-hidden', 'false');
    } finally {
      if (originalScrollY) {
        Object.defineProperty(window, 'scrollY', originalScrollY);
      } else {
        delete (window as { scrollY?: number }).scrollY;
      }
      vi.useRealTimers();
      cleanup();
    }
  });

  it('pixel-locks SlidingPillTrack indicator vertically with inset-y-0 and gives mobile nav labels leading-snug descender headroom', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/settings']}>
          <MotionProvider>
            <AppShell>
              <h1 tabIndex={-1}>Settings</h1>
            </AppShell>
          </MotionProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const indicator = screen.getByTestId('sliding-pill-indicator');
    expect(indicator.className).toContain('inset-y-0');
    expect(indicator.className).toContain('shadow-[var(--shadow-pill)]');

    const settingsLabel = screen.getByRole('link', { name: 'Settings' }).querySelector('span:last-child');
    expect(settingsLabel?.className).toContain('leading-snug');
    expect(settingsLabel?.className).not.toContain('leading-none');

    cleanup();
  });

  it('applies semantic --shadow-* elevation depth tokens on FlatDataCard, SurfaceTile, and AppPillSwitch', () => {
    render(
      <div>
        <FlatDataCard data-testid="depth-card">
          <SurfaceTile data-testid="depth-tile">Tile</SurfaceTile>
        </FlatDataCard>
        <MetricRing data-testid="depth-orb" label="99%" />
        <AppPillSwitch
          checked={true}
          onChange={vi.fn()}
          label="Depth Switch Card"
          variant="card"
          data-testid="depth-switch-card"
        />
        <AppPillSwitch
          checked={false}
          onChange={vi.fn()}
          label="Depth Switch Inline"
          variant="inline"
          data-testid="depth-switch-inline"
        />
      </div>,
    );

    expect(screen.getByTestId('depth-card').className).toContain('shadow-[var(--shadow-card)]');
    expect(screen.getByTestId('depth-tile').className).toContain('shadow-[var(--shadow-tile)]');
    expect(screen.getByTestId('depth-orb').className).toContain('shadow-[var(--shadow-orb)]');

    const cardThumb = screen.getByTestId('depth-switch-card').querySelector('.meridian-switch-thumb');
    const inlineThumb = screen.getByTestId('depth-switch-inline').querySelector('.meridian-switch-thumb');
    expect(cardThumb?.className).toContain('shadow-[var(--shadow-pill)]');
    expect(inlineThumb?.className).toContain('shadow-[var(--shadow-pill)]');

    cleanup();
  });

  it('supports magnetic hold-and-drag across AppPillSegmentedControl with live data-drag-target and single commit without trailing click double-fire', () => {
    const onChange = vi.fn();

    render(
      <MotionProvider>
        <AppPillSegmentedControl
          ariaLabel="Layout density"
          value="compact"
          onChange={onChange}
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'spacious', label: 'Spacious' },
          ]}
        />
      </MotionProvider>,
    );

    const group = screen.getByRole('radiogroup', { name: 'Layout density' });
    const track = group.querySelector<HTMLElement>('[data-pill-draggable="true"]')!;
    expect(track).not.toBeNull();

    const compactBtn = screen.getByRole('radio', { name: 'Compact' });
    const comfortableBtn = screen.getByRole('radio', { name: 'Comfortable' });
    const spaciousBtn = screen.getByRole('radio', { name: 'Spacious' });

    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(mockRect(0, 0, 300, 36));
    vi.spyOn(compactBtn, 'getBoundingClientRect').mockReturnValue(mockRect(0, 0, 100, 36));
    vi.spyOn(comfortableBtn, 'getBoundingClientRect').mockReturnValue(mockRect(100, 0, 100, 36));
    vi.spyOn(spaciousBtn, 'getBoundingClientRect').mockReturnValue(mockRect(200, 0, 100, 36));

    fireEvent(compactBtn, createPointerEvent('pointerdown', { clientX: 40, pointerId: 11, pointerType: 'touch' }));
    fireEvent(window, createPointerEvent('pointermove', { clientX: 150, pointerId: 11, pointerType: 'touch' }));

    expect(track).toHaveAttribute('data-dragging', 'true');
    expect(comfortableBtn).toHaveAttribute('data-drag-target', 'true');
    expect(compactBtn).not.toHaveAttribute('data-drag-target');

    fireEvent(window, createPointerEvent('pointermove', { clientX: 250, pointerId: 11, pointerType: 'touch' }));
    expect(spaciousBtn).toHaveAttribute('data-drag-target', 'true');
    expect(comfortableBtn).not.toHaveAttribute('data-drag-target');

    fireEvent(window, createPointerEvent('pointerup', { clientX: 250, pointerId: 11, pointerType: 'touch' }));
    // Trailing synthetic click right after pointerup must be suppressed so onChange never double-fires
    fireEvent.click(spaciousBtn);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('spacious');
    expect(track).not.toHaveAttribute('data-dragging');
    expect(spaciousBtn).not.toHaveAttribute('data-drag-target');

    cleanup();
  });

  it('supports magnetic hold-and-drag across AppPillTabs (e.g. Settings | Admin Portal) and preserves native scroll on inactive items when overflowing', () => {
    const onChange = vi.fn();

    render(
      <MotionProvider>
        <AppPillTabs
          ariaLabel="Settings menu"
          value="settings"
          onChange={onChange}
          options={[
            { value: 'settings', label: 'Settings' },
            { value: 'admin', label: 'Admin Portal' },
          ]}
        />
      </MotionProvider>,
    );

    const tablist = screen.getByRole('tablist', { name: 'Settings menu' });
    const track = tablist.querySelector<HTMLElement>('[data-pill-draggable]')!;
    const settingsTab = screen.getByRole('tab', { name: 'Settings' });
    const adminTab = screen.getByRole('tab', { name: 'Admin Portal' });

    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(mockRect(0, 0, 240, 36));
    vi.spyOn(settingsTab, 'getBoundingClientRect').mockReturnValue(mockRect(0, 0, 120, 36));
    vi.spyOn(adminTab, 'getBoundingClientRect').mockReturnValue(mockRect(120, 0, 120, 36));

    fireEvent(settingsTab, createPointerEvent('pointerdown', { clientX: 50, pointerId: 12 }));
    fireEvent(window, createPointerEvent('pointermove', { clientX: 180, pointerId: 12 }));
    expect(track).toHaveAttribute('data-dragging', 'true');
    expect(adminTab).toHaveAttribute('data-drag-target', 'true');

    fireEvent(window, createPointerEvent('pointerup', { clientX: 180, pointerId: 12 }));
    fireEvent.click(adminTab);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('admin');

    // Simulate horizontally overflowing ScrollablePillShell: swiping inactive item should NOT hijack scroll
    const scrollContainer = tablist.closest<HTMLElement>('[data-pill-scroll-container="true"]')!;
    Object.defineProperty(scrollContainer, 'scrollWidth', { configurable: true, value: 420 });
    Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 200 });

    onChange.mockClear();
    fireEvent(adminTab, createPointerEvent('pointerdown', { clientX: 160, pointerId: 13 }));
    fireEvent(window, createPointerEvent('pointermove', { clientX: 40, pointerId: 13 }));
    expect(track).not.toHaveAttribute('data-dragging');
    fireEvent(window, createPointerEvent('pointerup', { clientX: 40, pointerId: 13 }));
    expect(onChange).not.toHaveBeenCalled();

    // Grabbing the active pill inside an overflowing container STILL initiates magnetic drag
    fireEvent(settingsTab, createPointerEvent('pointerdown', { clientX: 40, pointerId: 14 }));
    fireEvent(window, createPointerEvent('pointermove', { clientX: 180, pointerId: 14 }));
    expect(track).toHaveAttribute('data-dragging', 'true');
    fireEvent(window, createPointerEvent('pointerup', { clientX: 180, pointerId: 14 }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('admin');

    cleanup();
  });

  it('supports magnetic thumb dragging past midpoint on AppPillSwitch without double-firing onChange', () => {
    const onChange = vi.fn();

    const { rerender } = render(
      <MotionProvider>
        <AppPillSwitch
          checked={false}
          onChange={onChange}
          label="High Contrast"
          data-testid="drag-switch"
        />
      </MotionProvider>,
    );

    const sw = screen.getByTestId('drag-switch');
    expect(sw.style.touchAction).toBe('none');
    expect(sw.className).toContain('touch-none');

    // Drag right past midpoint (> 10px of 20px travel) -> commits true once
    fireEvent(sw, createPointerEvent('pointerdown', { clientX: 100, pointerId: 21, pointerType: 'touch' }));
    fireEvent(window, createPointerEvent('pointermove', { clientX: 116, pointerId: 21, pointerType: 'touch' }));
    expect(sw).toHaveAttribute('data-dragging', 'true');
    fireEvent(window, createPointerEvent('pointerup', { clientX: 116, pointerId: 21, pointerType: 'touch' }));
    fireEvent.click(sw);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(sw).not.toHaveAttribute('data-dragging');

    // Now checked=true: drag left past midpoint -> commits false once
    onChange.mockClear();
    rerender(
      <MotionProvider>
        <AppPillSwitch
          checked={true}
          onChange={onChange}
          label="High Contrast"
          data-testid="drag-switch"
        />
      </MotionProvider>,
    );

    fireEvent(sw, createPointerEvent('pointerdown', { clientX: 120, pointerId: 22, pointerType: 'touch' }));
    fireEvent(window, createPointerEvent('pointermove', { clientX: 104, pointerId: 22, pointerType: 'touch' }));
    expect(sw).toHaveAttribute('data-dragging', 'true');
    fireEvent(window, createPointerEvent('pointerup', { clientX: 104, pointerId: 22, pointerType: 'touch' }));
    fireEvent.click(sw);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(false);

    cleanup();
  });

  it('renders mobile nav dock with zero clip-path on .control-toolbar-surface and all its ancestors (Firefox Android Backdrop Root guard)', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <MotionProvider>
            <AppShell>
              <h1 tabIndex={-1}>Feed</h1>
            </AppShell>
          </MotionProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const mobileShell = screen.getByTestId('mobile-nav-dock');
    const toolbar = mobileShell.querySelector<HTMLElement>('.control-toolbar-surface');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.getAttribute('data-testid')).toBe('mobile-nav-dock-motion');
    expect(toolbar?.getAttribute('data-layer')).toBe('control');
    expect(toolbar?.style.clipPath ?? '').toBe('');

    let ancestor: HTMLElement | null = toolbar?.parentElement ?? null;
    while (ancestor) {
      expect(ancestor.style.clipPath ?? '').toBe('');
      expect(ancestor.style.filter ?? '').toBe('');
      expect(ancestor.style.opacity ?? '').toBe('');
      ancestor = ancestor.parentElement;
    }

    cleanup();
  });
});


