const APP_CACHE = 'osaka-kyoto-2027-shell-v3';
const TILE_CACHE = 'osaka-kyoto-2027-tiles-v2';
const MAX_TILES = 300;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== APP_CACHE && k !== TILE_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 1. Runtime cache for OpenStreetMap street tiles viewed while online
  if (url.hostname.endsWith('openstreetmap.org')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async cache => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && res.ok) {
            cache.put(req, res.clone());
            cache.keys().then(keys => {
              if (keys.length > MAX_TILES) cache.delete(keys[0]);
            });
          }
          return res;
        } catch (_) {
          return new Response('', { status: 504 });
        }
      })
    );
    return;
  }

  // 2. Cache-first with background refresh for same-origin PWA files
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async cache => {
        const cached = await cache.match(req) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
        const fetchPromise = fetch(req).then(res => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => null);
        return cached || (await fetchPromise) || new Response('Offline', { status: 503 });
      })
    );
  }
});
