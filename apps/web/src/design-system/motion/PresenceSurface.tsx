import React, { useEffect, useRef } from 'react';
import { cn } from '../cn';
import type { PresenceStatus } from './usePresence';

export type PresenceVariant =
  | 'modal'
  | 'drawer-bottom'
  | 'drawer-right'
  | 'backdrop'
  | 'snackbar';

export interface PresenceSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  status: PresenceStatus;
  variant: PresenceVariant;
  instantEnter?: boolean;
}

const VARIANT_CLASS: Record<PresenceVariant, string> = {
  modal: 'meridian-presence-modal',
  'drawer-bottom': 'meridian-presence-drawer-bottom',
  'drawer-right': 'meridian-presence-drawer-right',
  backdrop: 'meridian-presence-backdrop',
  snackbar: 'meridian-presence-snackbar',
};

/**
 * Compositor presence wrapper that applies semantic enter/exit CSS transitions
 * and immediately marks departing subtrees `inert` so focus and clicks cannot
 * land on fading overlays.
 */
export const PresenceSurface = React.forwardRef<HTMLDivElement, PresenceSurfaceProps>(
  ({ status, variant, instantEnter = false, className, children, ...rest }, ref) => {
    const innerRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      const el = innerRef.current;
      if (!el) return;
      if (status === 'exiting') {
        el.setAttribute('inert', '');
      } else {
        el.removeAttribute('inert');
      }
    }, [status]);

    const assignRef = (node: HTMLDivElement | null) => {
      innerRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref && 'current' in ref) {
        (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      }
    };

    return (
      <div
        ref={assignRef}
        data-presence={status}
        data-instant={instantEnter ? 'true' : undefined}
        className={cn(VARIANT_CLASS[variant], className)}
        {...rest}
      >
        {children}
      </div>
    );
  },
);

PresenceSurface.displayName = 'PresenceSurface';
