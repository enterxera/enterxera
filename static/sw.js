const CACHE_NAME = 'enterxera-pwa-v3';
const APP_SHELL = [
  '/offline.html',
  '/manifest.webmanifest',
  '/brand/enterxera.svg',
  '/brand/icon.svg',
  '/brand/icon-192.png',
  '/brand/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      await cache.add('/offline.html');
      await Promise.allSettled(APP_SHELL.slice(1).map(path => cache.add(path)));
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('enterxera-pwa-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Skip API calls and cross-origin requests from cache-first
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/og/')) {
    return;
  }

  // Network-first for HTML navigation, cache-first for static assets
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => (await caches.match('/offline.html')) || new Response('Offline. Reconnect and reload.', {status:503}))
    );
    return;
  }

  if (url.pathname.startsWith('/brand/') || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/_app/immutable/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.url;
  const targetUrl = new URL(/^\/anime\/[1-9]\d*$/.test(path) ? path : '/', self.location.origin);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).pathname === targetUrl.pathname && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl.href);
      }
    })
  );
});
