import React, { useId } from 'react';
import { m } from 'motion/react';
import { cn } from './cn';
import { useMagneticSwitchDrag } from './motion/useMagneticSwitchDrag';
import { uxRadius, uxSurface } from './ux';

export type AppPillSwitchVariant = 'card' | 'inline';

export interface AppPillSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  variant?: AppPillSwitchVariant;
  disabled?: boolean;
  id?: string;
  className?: string;
  'data-testid'?: string;
}

const INLINE_THUMB_TRAVEL_PX = 16;
const CARD_THUMB_TRAVEL_PX = 20;

export const AppPillSwitch: React.FC<AppPillSwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  variant = 'card',
  disabled = false,
  id,
  className,
  'data-testid': dataTestId,
}) => {
  const autoId = useId();
  const controlId = id ?? `switch-${autoId}`;
  const labelId = `${controlId}-label`;
  const descId = description ? `${controlId}-desc` : undefined;

  const {
    thumbX,
    thumbScale,
    isDragging,
    visualChecked,
    handlePointerDown,
    handleClick,
  } = useMagneticSwitchDrag({
    checked,
    disabled,
    travelPx: variant === 'inline' ? INLINE_THUMB_TRAVEL_PX : CARD_THUMB_TRAVEL_PX,
    onChange,
  });

  if (variant === 'inline') {
    return (
      <div
        data-variant="inline"
        className={cn(
          'inline-flex items-center gap-2',
          disabled && 'opacity-55',
          className
        )}
      >
        <label
          id={labelId}
          htmlFor={controlId}
          className={cn(
            'select-none whitespace-nowrap text-xs font-medium',
            visualChecked ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]',
            !disabled && 'cursor-pointer'
          )}
        >
          {label}
        </label>
        {description && (
          <span id={descId} className="sr-only">
            {description}
          </span>
        )}
        <button
          id={controlId}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={labelId}
          aria-describedby={descId}
          disabled={disabled}
          data-testid={dataTestId}
          data-dragging={isDragging ? 'true' : undefined}
          style={!disabled ? { touchAction: 'none' } : undefined}
          onPointerDown={handlePointerDown}
          onClick={handleClick}
          className={cn(
            'coarse-hit-target relative inline-flex h-6 w-10 shrink-0 items-center border p-0.5 touch-none select-none transition-colors duration-[var(--motion-duration-micro)] ease-[var(--motion-ease-effects)]',
            uxRadius('pill'),
            visualChecked
              ? 'border-transparent bg-[var(--accent)]'
              : 'border-[var(--border-outline)] bg-[var(--surface-highest)]',
            !disabled && 'cursor-pointer',
            'disabled:cursor-not-allowed'
          )}
        >
          <m.span
            aria-hidden="true"
            style={{
              x: thumbX,
              scale: thumbScale,
              transition: 'none',
            }}
            className={cn(
              'meridian-switch-thumb pointer-events-none inline-block h-4 w-4 bg-[var(--surface-lowest)] shadow-[var(--shadow-pill)]',
              uxRadius('pill')
            )}
          />
        </button>
      </div>
    );
  }

  return (
    <div
      data-variant="card"
      className={cn(
        uxSurface({ tier: 'nested', border: 'hairline' }),
        'flex items-center justify-between gap-4 px-3.5 py-2.5',
        disabled && 'opacity-55',
        className
      )}
    >
      <div className="min-w-0 flex-1">
        <label
          id={labelId}
          htmlFor={controlId}
          className={cn(
            'block text-sm font-medium text-[var(--text-primary)]',
            !disabled && 'cursor-pointer'
          )}
        >
          {label}
        </label>
        {description && (
          <p id={descId} className="mt-0.5 text-xs text-[var(--text-muted)]">
            {description}
          </p>
        )}
      </div>

      <button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descId}
        disabled={disabled}
        data-testid={dataTestId}
        data-dragging={isDragging ? 'true' : undefined}
        style={!disabled ? { touchAction: 'none' } : undefined}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
        className={cn(
          'coarse-hit-target relative inline-flex h-7 w-12 shrink-0 items-center border p-0.5 touch-none select-none transition-colors duration-[var(--motion-duration-micro)] ease-[var(--motion-ease-effects)]',
          uxRadius('pill'),
          visualChecked
            ? 'border-transparent bg-[var(--accent)]'
            : 'border-[var(--border-outline)] bg-[var(--surface-highest)]',
          !disabled && 'cursor-pointer',
          'disabled:cursor-not-allowed'
        )}
      >
        <m.span
          aria-hidden="true"
          style={{
            x: thumbX,
            scale: thumbScale,
            transition: 'none',
          }}
          className={cn(
            'meridian-switch-thumb pointer-events-none inline-block h-5 w-5 bg-[var(--surface-lowest)] shadow-[var(--shadow-pill)]',
            uxRadius('pill')
          )}
        />
      </button>
    </div>
  );
};

AppPillSwitch.displayName = 'AppPillSwitch';
