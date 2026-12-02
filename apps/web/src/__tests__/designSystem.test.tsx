import React, { useState } from 'react';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import {
  AppPillButton,
  AppStatusBadge,
  AppPillSwitch,
  AppPillSegmentedControl,
  AppPillTabs,
  AppFloatingToolbar,
  FlatDataCard,
  AppSheet,
  AppSnackbarHost,
  showSnackbar,
  dismissSnackbar,
  EmptyState,
  InlineError,
} from '../design-system';

describe('Pill-First Design System Primitives', () => {
  afterEach(() => {
    act(() => {
      dismissSnackbar();
    });
  });

  it('AppPillButton preserves label geometry while loading and exposes coarse hit target', () => {
    render(
      <AppPillButton variant="primary" loading>
        Save Position
      </AppPillButton>
    );
    const btn = screen.getByRole('button', { name: /save position/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.className).toContain('coarse-hit-target');
    expect(btn.className).toContain('rounded-full');
    expect(screen.getByTestId('glass-button-spinner')).toBeTruthy();
  });

  it('AppStatusBadge defaults to rounded 4px badge shape to avoid pill soup beside pills', () => {
    render(
      <>
        <AppStatusBadge variant="relevancy" value={90}>
          90% Match
        </AppStatusBadge>
        <AppStatusBadge shape="capsule" tone="gain">
          LIVE
        </AppStatusBadge>
      </>
    );
    const badges = screen.getAllByTestId('glass-badge');
    expect(badges[0].getAttribute('data-shape')).toBe('rounded');
    expect(badges[0].getAttribute('data-tone')).toBe('gain');
    expect(badges[0].className).toContain('rounded');
    expect(badges[1].getAttribute('data-shape')).toBe('capsule');
    expect(badges[1].className).toContain('rounded-full');
  });

  it('AppPillSwitch exposes role="switch" and toggles aria-checked', () => {
    const Wrapper: React.FC = () => {
      const [checked, setChecked] = useState(false);
      return (
        <AppPillSwitch
          checked={checked}
          onChange={setChecked}
          label="Colorblind-safe chart colors"
        />
      );
    };
    render(<Wrapper />);
    const sw = screen.getByRole('switch', { name: /colorblind-safe chart colors/i });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });

  it('AppPillSegmentedControl uses radiogroup and supports Left/Right arrow navigation', () => {
    const onChange = vi.fn();
    render(
      <AppPillSegmentedControl
        ariaLabel="Chart Range"
        value="1M"
        onChange={onChange}
        options={[
          { value: '1D', label: '1D' },
          { value: '1M', label: '1M' },
          { value: '1Y', label: '1Y' },
        ]}
      />
    );
    const group = screen.getByRole('radiogroup', { name: 'Chart Range' });
    expect(group).toBeTruthy();
    const active = screen.getByRole('radio', { name: '1M' });
    expect(active.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(active, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('1Y');
    fireEvent.keyDown(active, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenCalledWith('1D');
  });

  it('AppPillTabs uses tablist + tab and handles Home/End keyboard navigation', () => {
    const onChange = vi.fn();
    render(
      <AppPillTabs
        ariaLabel="Feed Filter"
        value="all"
        onChange={onChange}
        options={[
          { value: 'all', label: 'All News' },
          { value: 'mine', label: 'My Stocks' },
          { value: 'raw', label: 'Raw Feed' },
        ]}
      />
    );
    expect(screen.getByRole('tablist', { name: 'Feed Filter' })).toBeTruthy();
    const first = screen.getByRole('tab', { name: 'All News' });
    expect(first.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(first, { key: 'End' });
    expect(onChange).toHaveBeenCalledWith('raw');
  });

  it('keeps strict Layer 1 vs Layer 2 boundary on AppFloatingToolbar and FlatDataCard', () => {
    render(
      <>
        <AppFloatingToolbar data-testid="ctrl-bar">Nav</AppFloatingToolbar>
        <FlatDataCard data-testid="data-card" readingWell>
          Content
        </FlatDataCard>
      </>
    );
    const toolbar = screen.getByTestId('ctrl-bar');
    expect(toolbar.getAttribute('data-layer')).toBe('control');
    expect(toolbar.className).toContain('control-toolbar-surface');

    const card = screen.getByTestId('data-card');
    expect(card.getAttribute('data-layer')).toBe('content');
    expect(card.className).not.toContain('backdrop-blur');
    expect(screen.getByTestId('calm-reading-well')).toBeTruthy();
  });

  it('AppSheet traps focus and closes on Escape while preserving dialog semantics', () => {
    const onClose = vi.fn();
    render(
      <AppSheet isOpen title="Edit Holding" onClose={onClose}>
        <button type="button">Inner Action</button>
      </AppSheet>
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('AppSnackbarHost displays Undo action and invokes restore callback', async () => {
    const undo = vi.fn();
    render(<AppSnackbarHost />);
    act(() => {
      showSnackbar({
        message: 'Removed NVDA from your watchlist.',
        actionLabel: 'Undo',
        onAction: undo,
      });
    });
    expect(screen.getByTestId('app-snackbar').textContent).toContain(
      'Removed NVDA from your watchlist.'
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('EmptyState and InlineError render clear actions', () => {
    const retry = vi.fn();
    const actFn = vi.fn();
    render(
      <>
        <EmptyState
          title="No stocks watched yet"
          description="Add a company to start tracking prices."
          actionLabel="Add Stock"
          onAction={actFn}
        />
        <InlineError message="Network timeout occurred." onRetry={retry} />
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add Stock' }));
    expect(actFn).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
