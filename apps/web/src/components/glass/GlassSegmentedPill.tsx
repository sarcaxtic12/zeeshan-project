import React, { useCallback, useRef } from 'react';
import { useDropletMorph } from '../../engine/liquidGlass';

export interface GlassSegmentOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  count?: number;
  disabled?: boolean;
}

export interface GlassSegmentedPillProps<T extends string = string> {
  options: readonly GlassSegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  ariaLabel?: string;
  className?: string;
  'data-testid'?: string;
}

/**
 * Capsule selector (`rounded-full`) powered by `useDropletMorph` with
 * velocity-driven liquid droplet squash-and-stretch.
 */
export function GlassSegmentedPill<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  ariaLabel = 'Segmented selector',
  className = '',
  'data-testid': dataTestId = 'glass-segmented-pill',
}: GlassSegmentedPillProps<T>): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const getItemElement = useCallback((key: string) => {
    return buttonRefs.current.get(key) ?? null;
  }, []);

  const { dropletRef } = useDropletMorph({
    containerRef,
    activeKey: value,
    getItemElement,
    preset: 'snappy',
  });

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    const enabledOptions = options.filter((o) => !o.disabled);
    if (enabledOptions.length === 0) return;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = options[(currentIndex + 1) % options.length];
      if (next && !next.disabled) {
        onChange(next.value);
        buttonRefs.current.get(next.value)?.focus();
      }
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prev =
        options[(currentIndex - 1 + options.length) % options.length];
      if (prev && !prev.disabled) {
        onChange(prev.value);
        buttonRefs.current.get(prev.value)?.focus();
      }
    }
  };

  const sizeClass =
    size === 'sm'
      ? 'min-h-[30px] px-3 py-1 text-xs'
      : 'min-h-[36px] px-3.5 py-1.5 text-xs md:text-sm';

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      data-testid={dataTestId}
      className={`lg-surface lg-surface-subtle no-scrollbar relative inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1 ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      <span
        ref={dropletRef}
        aria-hidden="true"
        data-testid={`${dataTestId}-droplet`}
        className="lg-droplet z-0"
      />

      {options.map((option, index) => {
        const isSelected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              if (el) {
                buttonRefs.current.set(option.value, el);
              } else {
                buttonRefs.current.delete(option.value);
              }
            }}
            type="button"
            role="tab"
            aria-selected={isSelected}
            disabled={option.disabled}
            onClick={() => {
              if (!option.disabled) {
                onChange(option.value);
              }
            }}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`relative z-10 inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-colors ${sizeClass} ${
              fullWidth ? 'flex-1' : ''
            } ${
              isSelected
                ? 'font-semibold text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            } ${option.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}
          >
            {option.icon && (
              <span className="inline-flex shrink-0 items-center">
                {option.icon}
              </span>
            )}
            <span>{option.label}</span>
            {typeof option.count === 'number' && (
              <span className="tabular-nums rounded-full bg-[var(--glass-fill)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
