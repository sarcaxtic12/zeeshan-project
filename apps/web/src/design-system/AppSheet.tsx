import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from './cn';
import { PresenceSurface } from './motion/PresenceSurface';
import { usePresence } from './motion/usePresence';
import { MOTION_TIMINGS_MS } from './motion/useReducedMotion';
import { uxMotion, uxRadius } from './ux';

export type AppSheetPlacement = 'center' | 'right' | 'bottom';
export type AppSheetSize = 'sm' | 'md' | 'lg' | 'xl';

export interface AppSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  placement?: AppSheetPlacement;
  size?: AppSheetSize;
  footer?: React.ReactNode;
  showCloseButton?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  instantEnter?: boolean;
  className?: string;
  ariaLabel?: string;
  children: React.ReactNode;
}

const CENTER_SIZES: Record<AppSheetSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

const RIGHT_SIZES: Record<AppSheetSize, string> = {
  sm: 'max-w-xs',
  md: 'max-w-md',
  lg: 'max-w-xl',
  xl: 'max-w-2xl',
};

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export const AppSheet: React.FC<AppSheetProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  placement = 'center',
  size = 'md',
  footer,
  showCloseButton = true,
  closeOnBackdrop = true,
  closeOnEscape = true,
  instantEnter = false,
  className,
  ariaLabel,
  children,
}) => {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pointerDownInsideRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isDrawer = placement === 'bottom' || placement === 'right';
  const presence = usePresence(isOpen, {
    enterDurationMs: isDrawer ? MOTION_TIMINGS_MS.drawer : MOTION_TIMINGS_MS.normal,
    exitDurationMs: isDrawer ? MOTION_TIMINGS_MS.drawerExit : MOTION_TIMINGS_MS.exit,
    instantEnter,
  });

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    // Focus first focusable element or the sheet itself
    const focusTimer = window.requestAnimationFrame(() => {
      const container = sheetRef.current;
      if (!container) return;
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      );
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (closeOnEscape && e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab' && sheetRef.current) {
        const focusables = Array.from(
          sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusables.length === 0) {
          e.preventDefault();
          sheetRef.current.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen, closeOnEscape]);

  if (!presence.isMounted) return null;

  const placementContainer =
    placement === 'right'
      ? 'items-stretch justify-end'
      : placement === 'bottom'
        ? 'items-end justify-center'
        : 'items-center justify-center p-4';

  const sheetClasses =
    placement === 'right'
      ? cn(
          'h-full w-full rounded-none sm:rounded-s-sheet border-s',
          RIGHT_SIZES[size]
        )
      : placement === 'bottom'
        ? cn(
            'w-full max-h-[85dvh] border-t',
            uxRadius('sheet', 'top'),
            CENTER_SIZES[size === 'sm' ? 'md' : size]
          )
        : cn(
            'w-full max-h-[88dvh] border',
            uxRadius('sheet'),
            CENTER_SIZES[size]
          );

  const presenceVariant =
    placement === 'bottom'
      ? 'drawer-bottom'
      : placement === 'right'
        ? 'drawer-right'
        : 'modal';

  const sheetNode = (
    <div
      className={cn('fixed inset-0 z-[60] flex overscroll-contain', placementContainer)}
      role="dialog"
      aria-modal="true"
      aria-label={!title ? ariaLabel ?? 'Dialog' : undefined}
      aria-labelledby={title ? titleId : undefined}
    >
      <PresenceSurface
        status={presence.status}
        variant="backdrop"
        instantEnter={instantEnter}
        data-testid="glass-sheet-backdrop"
        onPointerDown={() => {
          pointerDownInsideRef.current = false;
        }}
        onClick={() => {
          if (pointerDownInsideRef.current) {
            pointerDownInsideRef.current = false;
            return;
          }
          if (closeOnBackdrop) onClose();
        }}
        className="fixed inset-0 bg-[var(--scrim-bg)]"
      />

      <PresenceSurface
        ref={sheetRef}
        status={presence.status}
        variant={presenceVariant}
        instantEnter={instantEnter}
        tabIndex={-1}
        data-testid="glass-sheet"
        data-layer="content"
        data-placement={placement}
        onPointerDown={() => {
          pointerDownInsideRef.current = true;
        }}
        className={cn(
          'relative z-10 flex flex-col overflow-hidden border-[var(--hairline-border)] bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-2xl focus:outline-none',
          sheetClasses,
          className
        )}
      >
        {placement === 'bottom' && (
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
            <span className={cn('h-1 w-10 bg-[var(--border-strong)]', uxRadius('pill'))} />
          </div>
        )}

        {(title || showCloseButton) && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--hairline-border)] px-5 py-4">
            <div className="min-w-0">
              {title && (
                <h2
                  id={titleId}
                  className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)]"
                >
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                  {subtitle}
                </p>
              )}
            </div>

            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sheet"
                className={cn(
                  'coarse-hit-target inline-flex h-10 w-10 shrink-0 items-center justify-center border border-[var(--border-subtle)] bg-[var(--surface-low)] text-[var(--text-secondary)] pill-hover-surface hover:text-[var(--text-primary)]',
                  uxRadius('pill'),
                  uxMotion('micro')
                )}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-5 py-4">
          {children}
        </div>

        {footer && (
          <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[var(--hairline-border)] px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </PresenceSurface>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(sheetNode, document.body);
  }

  return sheetNode;
};

AppSheet.displayName = 'AppSheet';
