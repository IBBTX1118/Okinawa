const TRIP_ID = 'okinawa-2026';
const CACHE_PREFIX = `travel-${TRIP_ID}-`;
const CACHE_VERSION = 'v58';
const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${CACHE_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './Okinawa.html',
  './itinerary-data.js',
  './manifest.json',
  './css/app.css',
  './css/custom.css',
  './js/app.js',
  './js/storage.js',
  './js/maps.js',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './avatar.png',
  './hero-art.webp',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/images/layers.png',
  './vendor/leaflet/images/layers-2x.png',
  './vendor/leaflet/images/marker-icon.png',
  './vendor/leaflet/images/marker-icon-2x.png',
  './vendor/leaflet/images/marker-shadow.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'CACHE_TRIP_ASSETS' || !Array.isArray(event.data.assets)) return;
  const assets = [...new Set(event.data.assets)].filter((asset) => typeof asset === 'string' && asset.length > 0);
  event.waitUntil(
    caches.open(RUNTIME_CACHE)
      .then(async (cache) => {
        const results = await Promise.allSettled(assets.map((asset) => cache.add(asset)));
        const cached = results.filter((result) => result.status === 'fulfilled').length;
        const clients = await self.clients.matchAll({ includeUncontrolled: true });
        clients.forEach((client) => client.postMessage({
          type: 'TRIP_ASSETS_CACHED',
          cached,
          total: assets.length
        }));
      })
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  const isSameOrigin = url.origin === self.location.origin;

  if (url.hostname.includes('open-meteo.com')) {
    event.respondWith(networkFirst(event.request, RUNTIME_CACHE));
    return;
  }

  const isAppCode = isSameOrigin && (
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('/')
  );

  if (isAppCode) {
    event.respondWith(networkFirst(event.request, SHELL_CACHE, true));
    return;
  }

  event.respondWith(cacheFirst(event.request));
});

async function networkFirst(request, cacheName, navigationFallback = false) {
  try {
    const response = await fetch(request);
    if (response && response.status === 200) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (navigationFallback && request.mode === 'navigate') {
      return caches.match('./index.html', { ignoreSearch: true });
    }
    throw error;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request, { ignoreSearch: true });
  if (cached) return cached;

  const response = await fetch(request);
  if (response && (response.status === 200 || response.type === 'opaque')) {
    const cache = await caches.open(RUNTIME_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}
