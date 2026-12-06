import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  AppPillSegmentedControl,
  AppSheet,
  FlatDataCard,
  MotionProvider,
  SlidingPillTrack,
  SurfaceTile,
  uxDensityRow,
  uxDensityStack,
} from '../design-system';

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

  it('contains AppPillSegmentedControl inside max-w-full overflow-x-auto so 4+ options never clip off mobile screens', () => {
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
      </MotionProvider>,
    );

    const group = screen.getByRole('radiogroup', { name: 'Story Filter' });
    expect(group.parentElement?.className).toContain('max-w-full');
    expect(group.parentElement?.className).toContain('overflow-x-auto');
    cleanup();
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
});
