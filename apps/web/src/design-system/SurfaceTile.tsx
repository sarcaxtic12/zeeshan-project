import React from 'react';
import { cn } from './cn';
import {
  uxSurface,
  type UxRadiusRole,
  type UxSurfaceBorder,
  type UxSurfacePadding,
  type UxSurfaceTier,
  type UxSurfaceTone,
} from './ux';

export interface SurfaceTileProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'button' | 'article' | 'section' | 'a' | 'li';
  tier?: Extract<UxSurfaceTier, 'nested' | 'card' | 'elevated' | 'well'>;
  radius?: UxRadiusRole;
  padding?: UxSurfacePadding;
  border?: UxSurfaceBorder;
  tone?: UxSurfaceTone;
  interactive?: boolean;
  pressable?: boolean;
  type?: 'button' | 'submit' | 'reset';
  href?: string;
  target?: string;
  rel?: string;
  disabled?: boolean;
}

/**
 * Canonical tonal inner surface tile (`data-layer="content"`).
 * Automatically inherits concentric inner radius (`rounded-nested`) and quiet
 * hairline borders to eliminate 3-layer card-in-well-in-card nesting.
 */
export const SurfaceTile = React.forwardRef<HTMLElement, SurfaceTileProps>(
  (
    {
      as: Component = 'div',
      tier = 'nested',
      radius,
      padding = 'sm',
      border = 'hairline',
      tone = 'neutral',
      interactive = false,
      pressable = false,
      type,
      className,
      children,
      ...rest
    },
    ref,
  ) => {
    const Tag = Component as React.ElementType;
    const resolvedType =
      Component === 'button' ? (type ?? 'button') : type;

    return (
      <Tag
        ref={ref}
        type={resolvedType}
        data-layer="content"
        className={cn(
          uxSurface({
            tier,
            radius,
            padding,
            border,
            tone,
            interactive,
            pressable,
          }),
          'shadow-[var(--shadow-tile)] text-[var(--text-primary)]',
          Component === 'button' && 'text-start',
          className,
        )}
        {...rest}
      >
        {children}
      </Tag>
    );
  },
);

SurfaceTile.displayName = 'SurfaceTile';
