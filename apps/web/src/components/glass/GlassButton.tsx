import React from 'react';
import {
  AppPillButton,
  type AppPillButtonVariant,
  type AppPillButtonShape,
  type AppPillButtonSize,
} from '../../design-system';

export type GlassButtonVariant = AppPillButtonVariant;
export type GlassButtonShape = AppPillButtonShape;
export type GlassButtonSize = AppPillButtonSize;

export interface GlassButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: GlassButtonVariant;
  shape?: GlassButtonShape;
  size?: GlassButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  active?: boolean;
}

export const GlassButton = React.forwardRef<HTMLButtonElement, GlassButtonProps>(
  ({ children, ...rest }, ref) => (
    <AppPillButton ref={ref} spinnerTestId="glass-button-spinner" {...rest}>
      {children}
    </AppPillButton>
  )
);

GlassButton.displayName = 'GlassButton';
