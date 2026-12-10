import React, { useRef } from 'react';
import { cn } from './cn';
import type { AppSegmentOption } from './AppPillSegmentedControl';
import { ScrollablePillShell } from './ScrollablePillShell';
import {
  SlidingPillTrack,
  useSlidingPillIndicatorReady,
} from './motion/SlidingPillTrack';
import { uxMotion, uxRadius } from './ux';

export interface AppPillTabsProps<T extends string = string> {
  options: readonly AppSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  /** Enables magnetic hold-and-drag scrubbing across tabs (defaults to `true`). */
  draggable?: boolean;
  ariaLabel?: string;
  className?: string;
  'data-testid'?: string;
}

function TabItems<T extends string>({
  options,
  value,
  onChange,
  size,
  fullWidth,
  draggable,
  tabRefs,
  handleKeyDown,
}: {
  options: readonly AppSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size: 'sm' | 'md';
  fullWidth: boolean;
  draggable: boolean;
  tabRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  handleKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => void;
}) {
  const indicatorReady = useSlidingPillIndicatorReady();

  return (
    <>
      {options.map((opt, idx) => {
        const active = opt.value === value;
        const paddingSize =
          size === 'sm' ? 'h-8 px-3 text-xs' : 'h-9 px-3.5 text-xs md:text-sm';
        return (
          <button
            key={opt.value}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            data-pill-id={opt.value}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            disabled={opt.disabled}
            title={opt.title}
            style={
              draggable && active && !opt.disabled
                ? { touchAction: 'none' }
                : undefined
            }
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              'coarse-hit-target relative z-10 inline-flex shrink-0 items-center justify-center gap-1.5 font-semibold whitespace-nowrap',
              draggable && 'select-none',
              uxRadius('pill'),
              uxMotion('fast'),
              paddingSize,
              fullWidth && 'min-w-0 flex-1 shrink',
              active
                ? indicatorReady
                  ? 'text-[var(--text-primary)] group-data-[dragging=true]/pill-track:[&:not([data-drag-target=true])]:text-[var(--text-secondary)]'
                  : 'bg-[var(--surface-lowest)] text-[var(--text-primary)] shadow-[var(--shadow-pill)] ring-1 ring-[var(--border-subtle)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              'data-[drag-target=true]:text-[var(--text-primary)]',
              opt.disabled && 'opacity-45 cursor-not-allowed'
            )}
          >
            {opt.icon && (
              <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                {opt.icon}
              </span>
            )}
            <span className={cn(fullWidth && 'truncate')}>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={cn(
                  'bg-[var(--surface-high)] px-1.5 py-0.5 text-xs font-bold leading-none tabular-nums text-[var(--text-secondary)]',
                  uxRadius('pill')
                )}
              >
                {opt.count}
              </span>
            )}
            {opt.badge && <span className="inline-flex shrink-0">{opt.badge}</span>}
          </button>
        );
      })}
    </>
  );
}

export function AppPillTabs<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  draggable = true,
  ariaLabel,
  className,
  'data-testid': dataTestId = 'app-pill-tabs',
}: AppPillTabsProps<T>): React.ReactElement {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabledIndexes = options
    .map((opt, idx) => (!opt.disabled ? idx : -1))
    .filter((idx) => idx >= 0);

  const moveFocus = (nextIdx: number) => {
    const opt = options[nextIdx];
    if (!opt || opt.disabled) return;
    onChange(opt.value);
    tabRefs.current[nextIdx]?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (enabledIndexes.length === 0) return;
    const pos = enabledIndexes.indexOf(currentIdx);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveFocus(enabledIndexes[(pos + 1) % enabledIndexes.length]);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveFocus(
        enabledIndexes[(pos - 1 + enabledIndexes.length) % enabledIndexes.length]
      );
    } else if (e.key === 'Home') {
      e.preventDefault();
      moveFocus(enabledIndexes[0]);
    } else if (e.key === 'End') {
      e.preventDefault();
      moveFocus(enabledIndexes[enabledIndexes.length - 1]);
    }
  };

  return (
    <ScrollablePillShell
      activeValue={value}
      fullWidth={fullWidth}
      className={className}
    >
      <div
        role="tablist"
        aria-label={ariaLabel}
        data-testid={dataTestId}
        className={cn(
          'inline-flex items-center',
          fullWidth ? 'w-full min-w-0' : 'shrink-0'
        )}
      >
        <SlidingPillTrack
          activeId={value}
          draggable={draggable}
          dragScale={1.04}
          onSelectId={(nextId) => {
            const opt = options.find((o) => o.value === nextId);
            if (opt && !opt.disabled) {
              onChange(opt.value);
            }
          }}
          indicatorClassName="bg-[var(--surface-lowest)] shadow-[var(--shadow-pill)]"
          className={cn(
            'inline-flex items-center gap-0.5',
            fullWidth && 'w-full min-w-0'
          )}
        >
          <TabItems
            options={options}
            value={value}
            onChange={onChange}
            size={size}
            fullWidth={fullWidth}
            draggable={draggable}
            tabRefs={tabRefs}
            handleKeyDown={handleKeyDown}
          />
        </SlidingPillTrack>
      </div>
    </ScrollablePillShell>
  );
}
