import React from 'react';
import { cn } from './cn';

export interface AppFloatingToolbarProps
  extends React.HTMLAttributes<HTMLDivElement> {
  as?: 'div' | 'nav' | 'header';
  padding?: 'none' | 'sm' | 'md';
}

const PAD_MAP = {
  none: '',
  sm: 'p-1.5',
  md: 'px-3 py-2',
} as const;

/**
 * Control-Layer floating toolbar/dock wrapper.
 * Strictly restricted to navigation docks and floating control groups (`data-layer="control"`).
 * CSS token `.control-toolbar-surface` applies subtle blur on supported surfaces and
 * automatically degrades to 100% opaque under reduced-transparency, high-contrast, or forced-colors.
 */
export const AppFloatingToolbar = React.forwardRef<
  HTMLDivElement,
  AppFloatingToolbarProps
>(({ as = 'div', padding = 'sm', className, children, ...rest }, ref) => {
  const Tag = as as unknown as React.ElementType;
  return (
    <Tag
      ref={ref}
      data-layer="control"
      className={cn(
        'control-toolbar-surface rounded-full border border-[var(--hairline-border)]',
        PAD_MAP[padding],
        className
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
});

AppFloatingToolbar.displayName = 'AppFloatingToolbar';
