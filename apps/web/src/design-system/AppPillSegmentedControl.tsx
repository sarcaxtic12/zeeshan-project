import React, { useEffect, useRef } from 'react';
import { cn } from './cn';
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
  itemRefs,
  handleKeyDown,
}: {
  options: readonly AppSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size: 'sm' | 'md';
  fullWidth: boolean;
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
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              'coarse-hit-target relative z-10 inline-flex shrink-0 items-center justify-center gap-1.5 font-semibold whitespace-nowrap',
              uxRadius('pill'),
              uxMotion('fast'),
              paddingSize,
              opt.icon && (size === 'sm' ? 'ps-2 sm:ps-2.5' : 'ps-2.5 sm:ps-3'),
              fullWidth && 'min-w-0 flex-1 shrink',
              active
                ? indicatorReady
                  ? 'text-[var(--text-primary)]'
                  : 'bg-[var(--surface-lowest)] text-[var(--text-primary)] shadow-sm ring-1 ring-[var(--border-subtle)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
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
  ariaLabel,
  className,
  'data-testid': dataTestId = 'app-pill-segmented-control',
}: AppPillSegmentedControlProps<T>): React.ReactElement {
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabledIndexes = options
    .map((opt, idx) => (!opt.disabled ? idx : -1))
    .filter((idx) => idx >= 0);

  useEffect(() => {
    const activeIdx = options.findIndex((opt) => opt.value === value);
    if (activeIdx < 0) return;
    const activeEl = itemRefs.current[activeIdx];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
  }, [value, options]);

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
    <div
      className={cn(
        'max-w-full overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        fullWidth ? 'w-full' : 'inline-flex',
        className
      )}
    >
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        data-testid={dataTestId}
        className={cn(
          'relative inline-flex border border-[var(--hairline-border)] bg-[var(--surface-low)] p-1',
          uxRadius('pill'),
          fullWidth ? 'w-full max-w-full' : 'shrink-0'
        )}
      >
        <SlidingPillTrack
          activeId={value}
          indicatorClassName="bg-[var(--surface-lowest)]"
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
            itemRefs={itemRefs}
            handleKeyDown={handleKeyDown}
          />
        </SlidingPillTrack>
      </div>
    </div>
  );
}
