import React, { useRef } from 'react';
import { cn } from './cn';
import { ScrollablePillShell } from './ScrollablePillShell';
import {
  SlidingPillTrack,
  useSlidingPillIndicatorReady,
} from './motion/SlidingPillTrack';
import { uxMotion, uxRadius } from './ux';

export interface AppSegmentOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  count?: number;
  disabled?: boolean;
  title?: string;
}

export interface AppPillSegmentedControlProps<T extends string = string> {
  options: readonly AppSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  /** Enables magnetic hold-and-drag scrubbing across segments (defaults to `true`). */
  draggable?: boolean;
  ariaLabel?: string;
  className?: string;
  'data-testid'?: string;
}

function SegmentItems<T extends string>({
  options,
  value,
  onChange,
  size,
  fullWidth,
  draggable,
  itemRefs,
  handleKeyDown,
}: {
  options: readonly AppSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size: 'sm' | 'md';
  fullWidth: boolean;
  draggable: boolean;
  itemRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  handleKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => void;
}) {
  const indicatorReady = useSlidingPillIndicatorReady();

  return (
    <>
      {options.map((opt, idx) => {
        const active = opt.value === value;
        const paddingSize =
          size === 'sm'
            ? 'h-8 px-2.5 sm:px-3 text-xs'
            : 'h-9 px-2.5 sm:px-3.5 text-xs md:text-sm';
        return (
          <button
            key={opt.value}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            data-pill-id={opt.value}
            aria-checked={active}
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
              opt.icon && (size === 'sm' ? 'ps-2 sm:ps-2.5' : 'ps-2.5 sm:ps-3'),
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

export function AppPillSegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  draggable = true,
  ariaLabel,
  className,
  'data-testid': dataTestId = 'app-pill-segmented-control',
}: AppPillSegmentedControlProps<T>): React.ReactElement {
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabledIndexes = options
    .map((opt, idx) => (!opt.disabled ? idx : -1))
    .filter((idx) => idx >= 0);

  const moveFocus = (nextIdx: number) => {
    const opt = options[nextIdx];
    if (!opt || opt.disabled) return;
    onChange(opt.value);
    itemRefs.current[nextIdx]?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (enabledIndexes.length === 0) return;
    const pos = enabledIndexes.indexOf(currentIdx);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = enabledIndexes[(pos + 1) % enabledIndexes.length];
      moveFocus(next);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev =
        enabledIndexes[(pos - 1 + enabledIndexes.length) % enabledIndexes.length];
      moveFocus(prev);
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
        role="radiogroup"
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
          <SegmentItems
            options={options}
            value={value}
            onChange={onChange}
            size={size}
            fullWidth={fullWidth}
            draggable={draggable}
            itemRefs={itemRefs}
            handleKeyDown={handleKeyDown}
          />
        </SlidingPillTrack>
      </div>
    </ScrollablePillShell>
  );
}
