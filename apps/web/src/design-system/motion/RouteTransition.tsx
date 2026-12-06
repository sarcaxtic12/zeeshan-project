import React from 'react';
import { cn } from '../cn';

export interface RouteTransitionProps {
  routeKey: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Lightweight, non-blocking compositor route enter transition inside `<main>`.
 * Never blocks bottom/top pill dock taps when switching routes rapidly.
 */
export const RouteTransition: React.FC<RouteTransitionProps> = ({
  routeKey,
  children,
  className,
}) => {
  return (
    <div key={routeKey} className={cn('meridian-route-enter', className)}>
      {children}
    </div>
  );
};

RouteTransition.displayName = 'RouteTransition';
