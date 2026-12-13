import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkOnly, StaleWhileRevalidate } from 'workbox-strategies';

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwMessageEvent extends SwExtendableEvent {
  data: unknown;
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<PrecacheEntry | string>;
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
  };
  addEventListener(type: 'activate', listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: 'message', listener: (event: SwMessageEvent) => void): void;
}

const swSelf = self as unknown as SwGlobalScope;

export const PUBLIC_API_CACHE_NAME = 'meridian-public-api-v2';
const RETIRED_CACHE_PREFIXES = ['meridian-v2-api-cache', 'user-'];

precacheAndRoute((self as unknown as SwGlobalScope).__WB_MANIFEST);
cleanupOutdatedCaches();

// Navigation fallback strictly excludes API, auth, WebSocket, and file-extension paths (AC-20)
const navigationRoute = new NavigationRoute(
  createHandlerBoundToURL('/index.html'),
  {
    denylist: [/^\/api\//, /^\/auth\//, /^\/ws\b/, /\/[^/?]+\.[^/]+$/],
  },
);
registerRoute(navigationRoute);

const PRIVATE_OR_MUTABLE_PREFIXES = [
  '/api/auth/',
  '/api/account',
  '/api/sessions',
  '/api/unlock',
  '/api/admin/',
  '/api/health',
  '/api/release',
  '/api/server/',
  '/api/stream',
  '/api/settings',
  '/api/watchlist',
  '/api/portfolio',
  '/api/alerts',
  '/api/topics',
  '/api/noise-blocklist',
  '/api/verify/',
];

const PUBLIC_READ_PREFIXES = [
  '/api/feed/verified',
  '/api/feed/circuits',
  '/api/market/',
  '/api/macro',
  '/api/calendar',
  '/api/news',
  '/api/smart-money/tickers/',
  '/api/smart-money/8k',
  '/api/smart-money/insiders',
  '/api/search',
];

function matchesAnyPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix),
  );
}

// Always network-only for private, auth, account, health, SSE, or non-GET routes
registerRoute(
  ({ url, request }) =>
    request.method !== 'GET' ||
    matchesAnyPrefix(url.pathname, PRIVATE_OR_MUTABLE_PREFIXES),
  new NetworkOnly(),
);

const publicApiExpiration = new ExpirationPlugin({
  maxEntries: 160,
  maxAgeSeconds: 60 * 60 * 24,
  purgeOnQuotaError: true,
});

registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    matchesAnyPrefix(url.pathname, PUBLIC_READ_PREFIXES),
  new StaleWhileRevalidate({
    cacheName: PUBLIC_API_CACHE_NAME,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      publicApiExpiration,
    ],
  }),
);

async function purgeUserAndRetiredCaches(): Promise<void> {
  const keys = await caches.keys();
  const deletions: Promise<unknown>[] = [];
  for (const key of keys) {
    if (
      key === PUBLIC_API_CACHE_NAME ||
      RETIRED_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      deletions.push(caches.delete(key));
    }
  }
  deletions.push(publicApiExpiration.deleteCacheAndMetadata());
  await Promise.allSettled(deletions);
}

swSelf.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const stale = keys.filter(
        (key) =>
          key === 'meridian-v2-api-cache' ||
          (key.startsWith('meridian-') && key !== PUBLIC_API_CACHE_NAME),
      );
      await Promise.allSettled(stale.map((key) => caches.delete(key)));
      await swSelf.clients.claim();
    })(),
  );
});

swSelf.addEventListener('message', (event) => {
  const payload = event.data as { type?: string } | null;
  if (!payload || typeof payload !== 'object') return;

  if (payload.type === 'SKIP_WAITING') {
    event.waitUntil(swSelf.skipWaiting());
    return;
  }

  if (payload.type === 'LOGOUT') {
    event.waitUntil(purgeUserAndRetiredCaches());
  }
});
