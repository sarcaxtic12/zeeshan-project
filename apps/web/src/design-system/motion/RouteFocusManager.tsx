import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { resolveRouteTitle } from '../../routes';

export function resolveDocumentTitle(pathname: string): string {
  return resolveRouteTitle(pathname);
}

/**
 * Updates `document.title` declaratively on route changes and relocates
 * keyboard focus to the view's primary `<h1>` after client-side navigation
 * (skipping cold load). Scroll position restoration is owned by React Router's
 * `<ScrollRestoration getKey={(l) => l.pathname} />` (AC-13).
 */
export const RouteFocusManager: React.FC = () => {
  const { pathname } = useLocation();
  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = resolveDocumentTitle(pathname);

    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }

    const focusHeading = () => {
      const heading =
        document.querySelector<HTMLElement>('main h1') ??
        document.querySelector<HTMLElement>('h1');
      if (!heading) return;
      if (!heading.hasAttribute('tabindex')) {
        heading.setAttribute('tabindex', '-1');
      }
      heading.focus({ preventScroll: true });
    };

    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      const raf = window.requestAnimationFrame(focusHeading);
      return () => window.cancelAnimationFrame(raf);
    }
    focusHeading();
    return undefined;
  }, [pathname]);

  return null;
};

RouteFocusManager.displayName = 'RouteFocusManager';
