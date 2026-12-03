/**
 * LifeTrack Service Worker (v2)
 * Implements Algorithm I: Offline Caching Strategy
 *
 * Strategy:
 * - Pre-cache all core application shell assets and offline.html on install.
 * - Clean up outdated cache versions on activate without touching IndexedDB or LocalStorage.
 * - Serve navigation requests with network-first + fallback to cached index.html -> offline.html.
 * - Serve static same-origin GET requests using Stale-While-Revalidate with safe quota error handling.
 */

const CACHE_VERSION = 'lifetrack-shell-v2.0.0';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './offline.html',
  './manifest.json',
  './css/style.css',
  './css/responsive.css',
  './js/app.js',
  './js/config.js',
  './js/sync.js',
  './js/database.js',
  './js/tasks.js',
  './js/reminders.js',
  './js/notifications.js',
  './js/habits.js',
  './js/planner.js',
  './js/focus.js',
  './js/calendar.js',
  './js/goals.js',
  './js/settings.js',
  './js/utils.js',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION)
              .then((cache) => cache.put('./index.html', copy))
              .catch(() => {});
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedIndex = await caches.match('./index.html');
          if (cachedIndex) return cachedIndex;
          const offlinePage = await caches.match('./offline.html');
          return offlinePage || new Response('Offline', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // Static app-shell assets: Cache-first with background revalidation
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = './index.html';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  if (event.data.type === 'GET_CACHE_STATUS' && event.ports && event.ports[0]) {
    caches.open(CACHE_VERSION)
      .then((cache) => cache.keys())
      .then((keys) => {
        event.ports[0].postMessage({
          cacheVersion: CACHE_VERSION,
          cachedCount: keys.length
        });
      })
      .catch(() => {
        event.ports[0].postMessage({ cacheVersion: CACHE_VERSION, cachedCount: 0 });
      });
  }
});
