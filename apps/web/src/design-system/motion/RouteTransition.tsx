import React, { useEffect, useRef } from 'react';
import { m } from 'motion/react';
import { cn } from '../cn';
import { useReducedMotion } from './useReducedMotion';

const TOP_LEVEL_ROUTE_ORDER = [
  '/',
  '/news',
  '/portfolio',
  '/smart-money',
  '/watchlist',
  '/settings',
] as const;

function resolveTopLevelRouteIndex(routeKey: string): number {
  const pathname = routeKey.split(/[?#]/)[0] || '/';
  if (pathname === '/') return 0;
  for (let i = 1; i < TOP_LEVEL_ROUTE_ORDER.length; i += 1) {
    const base = TOP_LEVEL_ROUTE_ORDER[i];
    if (pathname === base || pathname.startsWith(`${base}/`)) {
      return i;
    }
  }
  return -1;
}

export interface RouteTransitionProps {
  routeKey: string;
  /**
   * Optional explicit slide direction (`1` = forward/left-to-right, `-1` = backward, `0` = fade only).
   * When omitted, automatically inferred from top-level route order.
   */
  direction?: number;
  children: React.ReactNode;
  className?: string;
}

/**
 * Directional compositor route transition inside `<main>`.
 * Mounts incoming routes immediately (never blocking redirects or rapid tab
 * switches behind an exit lock) with a crisp ±12px horizontal slide + opacity
 * enter (180ms) inside an `overflow-x-clip` wrapper, skipping animation only on
 * the initial cold mount and falling back to an opacity-only 110ms dissolve
 * when reduced motion is active.
 */
export const RouteTransition: React.FC<RouteTransitionProps> = ({
  routeKey,
  direction,
  children,
  className,
}) => {
  const reducedMotion = useReducedMotion();
  const prevRouteKeyRef = useRef(routeKey);
  const directionRef = useRef(0);
  const isColdMountRef = useRef(true);

  if (prevRouteKeyRef.current !== routeKey) {
    isColdMountRef.current = false;
    if (typeof direction === 'number') {
      directionRef.current = Math.sign(direction);
    } else {
      const prevIdx = resolveTopLevelRouteIndex(prevRouteKeyRef.current);
      const nextIdx = resolveTopLevelRouteIndex(routeKey);
      if (prevIdx >= 0 && nextIdx >= 0 && prevIdx !== nextIdx) {
        directionRef.current = nextIdx > prevIdx ? 1 : -1;
      } else {
        directionRef.current = 0;
      }
    }
  }

  useEffect(() => {
    isColdMountRef.current = false;
    prevRouteKeyRef.current = routeKey;
  }, [routeKey]);

  const effectiveDirection =
    typeof direction === 'number' ? Math.sign(direction) : directionRef.current;
  const slideOffset = reducedMotion ? 0 : effectiveDirection * 12;

  const initial = isColdMountRef.current
    ? false
    : reducedMotion
      ? { opacity: 0 }
      : { opacity: 0, x: slideOffset };

  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 };

  const transition = reducedMotion
    ? { duration: 0.11, ease: 'easeOut' as const }
    : { duration: 0.18, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <div className="overflow-x-clip">
      <m.div
        key={routeKey}
        initial={initial}
        animate={animate}
        transition={transition}
        className={cn(className)}
      >
        {children}
      </m.div>
    </div>
  );
};

RouteTransition.displayName = 'RouteTransition';
