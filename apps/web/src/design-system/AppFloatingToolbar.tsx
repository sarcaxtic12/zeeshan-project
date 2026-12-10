import React from 'react';
import { m, type TargetAndTransition, type Transition } from 'motion/react';
import { cn } from './cn';

export interface AppFloatingToolbarMotionProps {
  initial?: boolean | TargetAndTransition;
  animate?: TargetAndTransition;
  transition?: Transition;
}

export interface AppFloatingToolbarProps
  extends React.HTMLAttributes<HTMLDivElement> {
  as?: 'div' | 'nav' | 'header';
  padding?: 'none' | 'sm' | 'md';
  /**
   * Optional Motion animation props applied directly to `.control-toolbar-surface`
   * (never via an ancestor wrapper) so no parent establishes a CSS Backdrop Root.
   */
  motionProps?: AppFloatingToolbarMotionProps;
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
>(({ as = 'div', padding = 'sm', motionProps, className, children, ...rest }, ref) => {
  const toolbarClassName = cn(
    'control-toolbar-surface rounded-full border border-[var(--hairline-border)]',
    PAD_MAP[padding],
    className
  );

  if (motionProps) {
    const {
      onDrag: _onDrag,
      onDragStart: _onDragStart,
      onDragEnd: _onDragEnd,
      onAnimationStart: _onAnimStart,
      ...safeRest
    } = rest;
    const MotionTag = as === 'nav' ? m.nav : as === 'header' ? m.header : m.div;
    return (
      <MotionTag
        ref={ref as React.Ref<never>}
        data-layer="control"
        initial={motionProps.initial}
        animate={motionProps.animate}
        transition={motionProps.transition}
        className={toolbarClassName}
        {...safeRest}
      >
        {children}
      </MotionTag>
    );
  }

  const Tag = as as unknown as React.ElementType;
  return (
    <Tag
      ref={ref}
      data-layer="control"
      className={toolbarClassName}
      {...rest}
    >
      {children}
    </Tag>
  );
});

AppFloatingToolbar.displayName = 'AppFloatingToolbar';
