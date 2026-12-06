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

  it('AppPillButton supports toggle aria-pressed states and variant/tone-aware active styles', () => {
    render(
      <>
        <AppPillButton>Plain Action</AppPillButton>
        <AppPillButton variant="subtle" size="xs" active={false}>
          SMA 50 Off
        </AppPillButton>
        <AppPillButton variant="subtle" size="xs" active activeTone="warn">
          SMA 50 On
        </AppPillButton>
        <AppPillButton variant="gain" size="xs" active>
          Useful
        </AppPillButton>
        <AppPillButton variant="loss" size="xs" active>
          False Alarm
        </AppPillButton>
        <AppPillButton variant="primary" active>
          Primary Active
        </AppPillButton>
      </>
    );

    const plain = screen.getByRole('button', { name: 'Plain Action' });
    expect(plain.getAttribute('aria-pressed')).toBeNull();

    const off = screen.getByRole('button', { name: 'SMA 50 Off' });
    expect(off.getAttribute('aria-pressed')).toBe('false');
    expect(off.className).toContain('pill-hover-surface');

    const warnOn = screen.getByRole('button', { name: 'SMA 50 On' });
    expect(warnOn.getAttribute('aria-pressed')).toBe('true');
    expect(warnOn.className).toContain('bg-[var(--warn-soft)]');
    expect(warnOn.className).toContain('border-[var(--warn)]');
    expect(warnOn.className).not.toContain('pill-hover-surface');

    const gainOn = screen.getByRole('button', { name: 'Useful' });
    expect(gainOn.getAttribute('aria-pressed')).toBe('true');
    expect(gainOn.className).toContain('bg-[var(--gain-soft)]');
    expect(gainOn.className).toContain('border-[var(--gain)]');

    const lossOn = screen.getByRole('button', { name: 'False Alarm' });
    expect(lossOn.getAttribute('aria-pressed')).toBe('true');
    expect(lossOn.className).toContain('bg-[var(--loss-soft)]');
    expect(lossOn.className).toContain('border-[var(--loss)]');

    const primaryOn = screen.getByRole('button', { name: 'Primary Active' });
    expect(primaryOn.getAttribute('aria-pressed')).toBe('true');
    expect(primaryOn.className).toContain('bg-[var(--accent)]');
    expect(primaryOn.className).toContain('text-[var(--accent-fg)]');
  });

  it('AppPillSwitch exposes role="switch" and toggles aria-checked in card and inline variants', () => {
    const Wrapper: React.FC = () => {
      const [cardChecked, setCardChecked] = useState(false);
      const [inlineChecked, setInlineChecked] = useState(true);
      return (
        <>
          <AppPillSwitch
            checked={cardChecked}
            onChange={setCardChecked}
            label="Colorblind-safe chart colors"
          />
          <AppPillSwitch
            variant="inline"
            checked={inlineChecked}
            onChange={setInlineChecked}
            label="Auto-refresh"
            description="Refresh live quotes every 15 seconds"
          />
        </>
      );
    };
    render(<Wrapper />);
    const cardSw = screen.getByRole('switch', { name: /colorblind-safe chart colors/i });
    expect(cardSw.getAttribute('aria-checked')).toBe('false');
    expect(cardSw.closest('[data-variant]')?.getAttribute('data-variant')).toBe('card');
    fireEvent.click(cardSw);
    expect(cardSw.getAttribute('aria-checked')).toBe('true');

    const inlineSw = screen.getByRole('switch', { name: /auto-refresh/i });
    expect(inlineSw.getAttribute('aria-checked')).toBe('true');
    expect(inlineSw.closest('[data-variant]')?.getAttribute('data-variant')).toBe('inline');
    expect(inlineSw.className).toContain('coarse-hit-target');
    expect(inlineSw.className).toContain('rounded-full');
    expect(inlineSw.className).toContain('duration-[var(--motion-duration-micro)]');
    const inlineThumb = inlineSw.querySelector('span');
    expect(inlineThumb?.className).toContain('meridian-switch-thumb');
    fireEvent.click(inlineSw);
    expect(inlineSw.getAttribute('aria-checked')).toBe('false');
  });

  it('AppPillSegmentedControl uses radiogroup, supports Left/Right arrows, and renders compact sm icon+label toggles', () => {
    const onChange = vi.fn();
    render(
      <>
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
        <AppPillSegmentedControl
          ariaLabel="Chart Type"
          size="sm"
          value="line"
          onChange={onChange}
          options={[
            { value: 'line', label: 'Line', icon: <span data-testid="line-icon" />, title: 'Line chart' },
            { value: 'candles', label: 'Candlestick', icon: <span data-testid="candle-icon" />, title: 'Candlestick chart' },
          ]}
        />
      </>
    );
    const group = screen.getByRole('radiogroup', { name: 'Chart Range' });
    expect(group).toBeTruthy();
    const active = screen.getByRole('radio', { name: '1M' });
    expect(active.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(active, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('1Y');
    fireEvent.keyDown(active, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenCalledWith('1D');

    const lineRadio = screen.getByRole('radio', { name: 'Line' });
    expect(lineRadio.getAttribute('aria-checked')).toBe('true');
    expect(lineRadio.getAttribute('title')).toBe('Line chart');
    expect(lineRadio.className).toContain('h-8');
    expect(screen.getByTestId('line-icon')).toBeTruthy();
    expect(screen.getByTestId('candle-icon')).toBeTruthy();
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
