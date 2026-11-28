import React, { useEffect } from 'react';

export type GlassSheetPlacement = 'center' | 'right' | 'bottom';
export type GlassSheetSize = 'sm' | 'md' | 'lg' | 'xl';

export interface GlassSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  placement?: GlassSheetPlacement;
  size?: GlassSheetSize;
  footer?: React.ReactNode;
  showCloseButton?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}

const SIZE_MAX_WIDTH: Record<GlassSheetSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

/**
 * Flat 2D modal / drawer (`rounded-2xl`) over a solid scrim backdrop
 * with Escape key and backdrop-click dismissal.
 */
export const GlassSheet: React.FC<GlassSheetProps> = ({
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
  ariaLabel,
  className = '',
  children,
}) => {
  useEffect(() => {
    if (!isOpen || !closeOnEscape || typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeOnEscape, isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const wrapperPositionClass =
    placement === 'right'
      ? 'items-stretch justify-end p-3 md:p-4'
      : placement === 'bottom'
        ? 'items-end justify-center p-2 md:p-4'
        : 'items-center justify-center p-4';

  const panelSizeClass =
    placement === 'right'
      ? 'h-full w-full max-w-md md:max-w-lg flex flex-col'
      : `w-full ${SIZE_MAX_WIDTH[size]} max-h-[88vh] flex flex-col`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        ariaLabel ?? (typeof title === 'string' ? title : 'Floating sheet')
      }
      data-testid="glass-sheet"
      className={`fixed inset-0 z-50 flex ${wrapperPositionClass}`}
    >
      {/* Solid scrim backdrop */}
      <div
        data-testid="glass-sheet-backdrop"
        onClick={() => {
          if (closeOnBackdrop) onClose();
        }}
        className="fixed inset-0 bg-[var(--glass-scrim)]"
      />

      {/* Flat 2D rounded-2xl sheet panel */}
      <div
        className={`relative z-10 overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 md:p-6 shadow-[var(--shadow-overlay)] ${panelSizeClass} ${className}`}
      >
        {(title || subtitle || showCloseButton) && (
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              {title && (
                <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {subtitle}
                </p>
              )}
            </div>

            {showCloseButton && (
              <button
                type="button"
                aria-label="Close sheet"
                onClick={onClose}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                ✕
              </button>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto">{children}</div>

        {footer && (
          <div className="mt-4 border-t border-[var(--border-subtle)] pt-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
