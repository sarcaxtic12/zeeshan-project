/* Meridian Web Push & Notification Click Handler */
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {
    title: 'Meridian Market Alert',
    body: 'New market activity detected.',
    symbol: '',
    url: '/watchlist',
  };

  try {
    const parsed = event.data.json();
    payload = { ...payload, ...parsed };
  } catch {
    const text = event.data.text();
    if (text) {
      payload.body = text;
    }
  }

  const targetUrl =
    payload.url ||
    (payload.symbol ? `/stock/${encodeURIComponent(payload.symbol)}` : '/watchlist');

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192.png',
      badge: '/pwa-192.png',
      tag: payload.tag || `meridian-${payload.symbol || 'alert'}`,
      data: { url: targetUrl, symbol: payload.symbol },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/watchlist';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) {
            client.navigate(targetUrl);
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
