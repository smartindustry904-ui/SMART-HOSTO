// SmartHosto SIH Service Worker — Network-First Shell Cache + Offline Fallback + Web Push
const CACHE_NAME = 'smarthosto-shell-v4';
const OFFLINE_URL = '/offline.html';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept cross-origin APIs (Firestore, Google Auth, Fonts, CDNs)
  if (url.origin !== self.location.origin) return;

  // Explicit offline navigation fallback (detected by PWABuilder Offline Support)
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(request)) || (await cache.match('/index.html')) || (await cache.match(OFFLINE_URL));
        })
    );
    return;
  }

  // Network-first strategy for assets; never cache HTML error/rewrite fallbacks for JS/CSS chunks
  event.respondWith(
    fetch(request)
      .then((response) => {
        const contentType = response.headers.get('content-type') || '';
        const isAssetScriptOrStyle = /\.(js|mjs|css)(\?|$)/i.test(url.pathname);
        if (response && response.status === 200 && response.type === 'basic') {
          if (!(isAssetScriptOrStyle && contentType.includes('text/html'))) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          }
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

// Handle incoming Web Push messages (FCM / Web Push standard)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'SmartHosto SIH',
    body: 'Nouvelle notification clinique ou administrative.',
    tag: 'smarthosto-push',
    data: {}
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || parsed.notification?.title || payload.title,
        body: parsed.body || parsed.notification?.body || payload.body,
        tag: parsed.tag || payload.tag,
        data: parsed.data || {}
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag,
      renotify: true,
      requireInteraction: Boolean(payload.data && payload.data.severity === 'critical'),
      data: payload.data
    })
  );
});

// Focus existing SmartHosto window (or open a new one) when a Windows/OS notification is clicked
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if (notifData.targetModule) {
            client.postMessage({
              type: 'NOTIFICATION_NAVIGATE',
              payload: notifData
            });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
    })
  );
});

// Allow the app to trigger immediate SW activation or dispatch SW-backed notifications
self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
