import React from 'react';
import {
  AppPillButton,
  type AppPillButtonVariant,
  type AppPillButtonShape,
  type AppPillButtonSize,
  type AppPillButtonActiveTone,
} from '../../design-system';

export type GlassButtonVariant = AppPillButtonVariant;
export type GlassButtonShape = AppPillButtonShape;
export type GlassButtonSize = AppPillButtonSize;
export type GlassButtonActiveTone = AppPillButtonActiveTone;

export interface GlassButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: GlassButtonVariant;
  shape?: GlassButtonShape;
  size?: GlassButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  active?: boolean;
  activeTone?: GlassButtonActiveTone;
}

export const GlassButton = React.forwardRef<HTMLButtonElement, GlassButtonProps>(
  ({ children, ...rest }, ref) => (
    <AppPillButton ref={ref} spinnerTestId="glass-button-spinner" {...rest}>
      {children}
    </AppPillButton>
  )
);

GlassButton.displayName = 'GlassButton';
