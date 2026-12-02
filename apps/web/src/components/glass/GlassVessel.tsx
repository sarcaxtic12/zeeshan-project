import React from 'react';
import {
  FlatDataCard,
  type FlatDataCardVariant,
  type FlatDataCardPadding,
  type FlatDataCardTone,
} from '../../design-system';

export type GlassVesselVariant = FlatDataCardVariant;
export type GlassVesselPadding = FlatDataCardPadding;
export type GlassVesselTone = FlatDataCardTone;

export interface GlassVesselProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside' | 'header';
  variant?: GlassVesselVariant;
  padding?: GlassVesselPadding;
  tone?: GlassVesselTone;
  readingWell?: boolean;
  readingWellClassName?: string;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  /** @deprecated Specular highlights are removed in Flat 2D Pill UI */
  specular?: boolean;
  interactive?: boolean;
}

export const GlassVessel = React.forwardRef<HTMLElement, GlassVesselProps>(
  ({ specular: _ignored, children, ...rest }, ref) => (
    <FlatDataCard ref={ref} {...rest}>
      {children}
    </FlatDataCard>
  )
);

GlassVessel.displayName = 'GlassVessel';
