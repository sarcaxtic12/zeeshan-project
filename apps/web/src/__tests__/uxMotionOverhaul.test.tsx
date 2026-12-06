import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  AppPillSegmentedControl,
  AppPillTabs,
  AppSheet,
  FlatDataCard,
  MotionProvider,
  SlidingPillTrack,
  SurfaceTile,
  uxDensityRow,
  uxDensityStack,
} from '../design-system';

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
            { value: 'alerts', label: 'Discord Alerts' },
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
});

