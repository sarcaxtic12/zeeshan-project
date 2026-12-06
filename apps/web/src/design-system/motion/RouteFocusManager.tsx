import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

export interface RouteMetaEntry {
  match: (pathname: string) => boolean;
  title: (pathname: string) => string;
}

const ROUTE_TITLES: readonly RouteMetaEntry[] = [
  { match: (p) => p === '/', title: () => 'Meridian — Homepage' },
  { match: (p) => p.startsWith('/news'), title: () => 'Meridian — News' },
  {
    match: (p) => p.startsWith('/portfolio'),
    title: () => 'Meridian — Portfolio',
  },
  {
    match: (p) => p.startsWith('/smart-money'),
    title: () => 'Meridian — Smart Money',
  },
  {
    match: (p) => p.startsWith('/funds/'),
    title: () => 'Meridian — Institutional Fund',
  },
  {
    match: (p) => p.startsWith('/watchlist'),
    title: () => 'Meridian — Watchlist & Alerts',
  },
  {
    match: (p) => p.startsWith('/settings') || p.startsWith('/admin'),
    title: () => 'Meridian — Settings',
  },
  {
    match: (p) => p.startsWith('/stock/'),
    title: (p) => {
      const sym = decodeURIComponent(p.replace(/^\/stock\//, '').split('/')[0] || '');
      return sym ? `Meridian — ${sym.toUpperCase()}` : 'Meridian — Stock Detail';
    },
  },
];

export function resolveDocumentTitle(pathname: string): string {
  const matched = ROUTE_TITLES.find((entry) => entry.match(pathname));
  return matched ? matched.title(pathname) : 'Meridian — Market Intelligence';
}

/**
 * Updates `document.title` declaratively on route changes and relocates keyboard
 * focus to the view's primary `<h1>` after client-side navigation (skipping cold load).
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

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      const raf = window.requestAnimationFrame(focusHeading);
      return () => window.cancelAnimationFrame(raf);
    }
    focusHeading();
    return undefined;
  }, [pathname]);

  return null;
};

RouteFocusManager.displayName = 'RouteFocusManager';
