import React, { useEffect } from 'react';
import { useLiquidSpring, useSpecularSurface } from '../../engine/liquidGlass';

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
 * Spring-animated floating Liquid Glass drawer / modal (`rounded-[32px]`)
 * for the Gemini AI Research Assistant, Command Search Lens, and dialogs.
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
  const { ref: specularRef } = useSpecularSurface<HTMLDivElement>({
    kind: 'sheet',
    specular: true,
  });

  const { ref: springRef, setTarget, jump } = useLiquidSpring<HTMLDivElement>({
    preset: 'sheet',
    initialScale: 0.96,
    initialY: placement === 'bottom' ? 24 : 10,
    initialOpacity: 1,
  });

  useEffect(() => {
    if (isOpen) {
      jump({
        scale: 0.96,
        y: placement === 'bottom' ? 22 : 10,
        x: placement === 'right' ? 22 : 0,
        opacity: 0.85,
      });
      setTarget({ scale: 1, x: 0, y: 0, opacity: 1 });
    }
  }, [isOpen, jump, placement, setTarget]);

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
        ariaLabel ?? (typeof title === 'string' ? title : 'Floating glass sheet')
      }
      data-testid="glass-sheet"
      className={`fixed inset-0 z-50 flex ${wrapperPositionClass}`}
    >
      {/* Translucent diffused scrim backdrop */}
      <div
        data-testid="glass-sheet-backdrop"
        onClick={() => {
          if (closeOnBackdrop) onClose();
        }}
        className="fixed inset-0 bg-[var(--glass-scrim)] backdrop-blur-md transition-opacity"
      />

      {/* Sculpted rounded-[32px] floating glass sheet */}
      <div
        ref={(node) => {
          specularRef.current = node;
          springRef.current = node;
        }}
        className={`lg-surface lg-surface-elevated relative z-10 overflow-hidden rounded-[32px] p-5 md:p-6 shadow-overlay ${panelSizeClass} ${className}`}
      >
        <span aria-hidden="true" className="lg-specular-layer rounded-[32px]" />
        <span aria-hidden="true" className="lg-specular-rim rounded-[32px]" />

        {(title || subtitle || showCloseButton) && (
          <div className="relative z-10 mb-4 flex items-start justify-between gap-3">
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
                className="lg-surface lg-surface-subtle inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                ✕
              </button>
            )}
          </div>
        )}

        <div className="relative z-10 flex-1 overflow-y-auto">{children}</div>

        {footer && (
          <div className="relative z-10 mt-4 border-t border-[var(--border-subtle)] pt-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
