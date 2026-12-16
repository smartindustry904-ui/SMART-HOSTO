// SmartHosto SIH Service Worker — True Offline-First Full-Module Precache + SPA Shell + Web Push
const CACHE_NAME = 'smarthosto-offline-v6';
const OFFLINE_URL = '/offline.html';
const CORE_SHELL_ASSETS = [
  '/',
  '/index.html',
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/images/african-hospital-bg.jpg'
];

async function precacheAllModuleBundles() {
  const cache = await caches.open(CACHE_NAME);
  try {
    await cache.addAll(CORE_SHELL_ASSETS);
  } catch {
    // Cache core assets individually so one missing asset never aborts precache
    await Promise.all(
      CORE_SHELL_ASSETS.map((url) => cache.add(url).catch(() => {}))
    );
  }

  try {
    const res = await fetch('/precache-manifest.json', { cache: 'no-store' });
    if (res && res.ok) {
      const data = await res.json();
      const urls = Array.isArray(data.assets) ? data.assets : [];
      const batchSize = 8;
      for (let i = 0; i < urls.length; i += batchSize) {
        const batch = urls.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (assetUrl) => {
            try {
              const already = await cache.match(assetUrl);
              if (!already) {
                const assetRes = await fetch(assetUrl, { cache: 'reload' });
                if (assetRes && assetRes.status === 200) {
                  await cache.put(assetUrl, assetRes);
                }
              }
            } catch {
              // Skip failed asset gracefully
            }
          })
        );
      }
    }
  } catch {
    // Manifest unavailable (e.g. dev mode)
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheAllModuleBundles());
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

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'PRECACHE_NOW') {
    event.waitUntil(precacheAllModuleBundles());
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept cross-origin APIs (Firestore, Google Auth, Cloud Run, CDNs)
  if (url.origin !== self.location.origin) return;

  // 1. SPA Client-Side Route Navigation: Fast network-first (3s timeout) with instant cached index.html fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        try {
          const response = await fetch(request, { signal: controller.signal });
          clearTimeout(timeoutId);
          if (response && response.status === 200) {
            cache.put('/index.html', response.clone()).catch(() => {});
          }
          return response;
        } catch {
          clearTimeout(timeoutId);
          return (
            (await cache.match(request)) ||
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            (await cache.match(OFFLINE_URL))
          );
        }
      })()
    );
    return;
  }

  // 2. Hashed JS/CSS Module Bundles (/assets/*): Cache-First for guaranteed 0ms offline module loading!
  const isHashedBundle = url.pathname.startsWith('/assets/') && /\.(js|mjs|css|woff2?|svg|png|jpg|webp)$/i.test(url.pathname);
  if (isHashedBundle) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        const contentType = response.headers.get('content-type') || '';
        const isScriptOrStyle = /\.(js|mjs|css)(\?|$)/i.test(url.pathname);
        if (response && response.status === 200 && !(isScriptOrStyle && contentType.includes('text/html'))) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
    );
    return;
  }

  // 3. Other same-origin static files: Network-first with cache fallback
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
          if (notifData.url) {
            client.postMessage({ type: 'SMARTHOSTO_NOTIFICATION_CLICK', data: notifData });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(notifData.url || '/');
      }
    })
  );
});
