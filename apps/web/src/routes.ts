export const ROUTES = {
  FEED: '/',
  STOCKS: '/stocks',
  STOCK_DETAIL: '/stocks/:symbol',
  VERIFY: '/verify',
  SETTINGS: '/settings',
  ADMIN: '/admin',
  LOGIN: '/login',
} as const;

export type PrimaryDestinationId = 'feed' | 'stocks' | 'verify' | 'settings';

export interface PrimaryNavDestination {
  id: PrimaryDestinationId;
  label: string;
  to: string;
}

export const PRIMARY_NAV_DESTINATIONS: readonly PrimaryNavDestination[] = [
  { id: 'feed', label: 'Feed', to: ROUTES.FEED },
  { id: 'stocks', label: 'Stocks', to: ROUTES.STOCKS },
  { id: 'verify', label: 'Verify', to: ROUTES.VERIFY },
  { id: 'settings', label: 'Settings', to: ROUTES.SETTINGS },
];

export function stockDetailPath(symbol: string): string {
  return `/stocks/${encodeURIComponent(symbol.trim().toUpperCase())}`;
}

export function resolvePrimaryDestination(pathname: string): PrimaryDestinationId {
  if (pathname.startsWith('/stocks') || pathname.startsWith('/stock/')) {
    return 'stocks';
  }
  if (pathname.startsWith('/verify')) {
    return 'verify';
  }
  if (pathname.startsWith('/settings') || pathname.startsWith('/admin')) {
    return 'settings';
  }
  return 'feed';
}

export interface LegacyRedirectSpec {
  id: string;
  from: string;
  to: string;
  toastMessage?: string;
}

export const LEGACY_REDIRECTS: readonly LegacyRedirectSpec[] = [
  {
    id: 'legacy-home',
    from: '/home',
    to: ROUTES.FEED,
    toastMessage:
      'Meridian now opens directly to your calm Verified Feed.',
  },
  {
    id: 'legacy-news',
    from: '/news',
    to: ROUTES.FEED,
    toastMessage:
      'News is now part of your Verified Feed with source verification badges.',
  },
  {
    id: 'legacy-portfolio',
    from: '/portfolio',
    to: ROUTES.STOCKS,
    toastMessage:
      'Portfolio holdings and watchlist are now unified under Stocks.',
  },
  {
    id: 'legacy-watchlist',
    from: '/watchlist',
    to: ROUTES.STOCKS,
    toastMessage:
      'Watchlist and alerts now live together under Stocks.',
  },
  {
    id: 'legacy-smart-money',
    from: '/smart-money',
    to: ROUTES.STOCKS,
    toastMessage:
      'Smart Money & 13F treemaps were retired; SEC 8-K & Form 4 filings now live inside each Stock Detail page and Feed verification.',
  },
  {
    id: 'legacy-funds',
    from: '/funds/:fundId',
    to: ROUTES.STOCKS,
    toastMessage:
      'Smart Money & 13F treemaps were retired; SEC 8-K & Form 4 filings now live inside each Stock Detail page and Feed verification.',
  },
  {
    id: 'legacy-smart-money-funds',
    from: '/smart-money/funds/:fundId',
    to: ROUTES.STOCKS,
    toastMessage:
      'Smart Money & 13F treemaps were retired; SEC 8-K & Form 4 filings now live inside each Stock Detail page and Feed verification.',
  },
];

const DISMISSED_TOASTS_KEY = 'meridian:dismissedToasts';

export function consumeOneTimeRedirectToast(
  toastId: string,
  message: string | undefined,
): string | null {
  if (!message) return null;
  try {
    if (typeof localStorage === 'undefined') return message;
    const raw = localStorage.getItem(DISMISSED_TOASTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const list = Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : [];
    if (list.includes(toastId)) {
      return null;
    }
    const next = [...list, toastId].slice(-32);
    localStorage.setItem(DISMISSED_TOASTS_KEY, JSON.stringify(next));
    return message;
  } catch {
    return message;
  }
}

export function resolveRouteTitle(pathname: string): string {
  if (pathname === '/') return 'Meridian — Verified Feed';
  if (pathname === '/stocks') return 'Meridian — Stocks';
  if (pathname.startsWith('/stocks/') || pathname.startsWith('/stock/')) {
    const raw = pathname.replace(/^\/stocks?\//, '').split('/')[0] ?? '';
    const sym = decodeURIComponent(raw).toUpperCase();
    return sym ? `Meridian — ${sym}` : 'Meridian — Stock Detail';
  }
  if (pathname.startsWith('/verify')) return 'Meridian — Verify Claim';
  if (pathname.startsWith('/settings') || pathname.startsWith('/admin')) {
    return 'Meridian — Settings';
  }
  if (pathname.startsWith('/login')) return 'Meridian — Sign In';
  return 'Meridian — Verified Market Intelligence';
}
