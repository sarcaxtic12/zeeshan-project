import React from 'react';
import {
  AppSheet,
  type AppSheetProps,
  type AppSheetPlacement,
  type AppSheetSize,
} from '../../design-system';

export type GlassSheetPlacement = AppSheetPlacement;
export type GlassSheetSize = AppSheetSize;
export type GlassSheetProps = AppSheetProps;

export const GlassSheet: React.FC<GlassSheetProps> = ({ children, ...rest }) => (
  <AppSheet {...rest}>{children}</AppSheet>
);

GlassSheet.displayName = 'GlassSheet';
