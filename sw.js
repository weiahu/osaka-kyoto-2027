const APP_CACHE = 'osaka-kyoto-2027-shell-v8';
const TILE_CACHE = 'osaka-kyoto-2027-tiles-v4';
const MAX_TILES = 600;

// 1x1 transparent GIF fallback so an uncached image request offline NEVER triggers a broken image icon
const TRANSPARENT_GIF_BYTES = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  c => c.charCodeAt(0)
);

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
      .then(cache => Promise.all(
        APP_SHELL.map(u =>
          fetch(new Request(u, { cache: 'reload' })).then(res => {
            if (res && res.ok) return cache.put(u, res);
          })
        )
      ))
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

  // 1. Runtime & Pre-cached Esri World Street Map tiles (CORS enabled)
  if (url.hostname.endsWith('arcgisonline.com')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async cache => {
        const cached = await cache.match(req.url) || await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req.url, { mode: 'cors' });
          if (res && res.ok) {
            cache.put(req.url, res.clone());
            cache.keys().then(keys => {
              if (keys.length > MAX_TILES) cache.delete(keys[0]);
            });
          }
          return res;
        } catch (_) {
          return new Response(TRANSPARENT_GIF_BYTES, {
            status: 200,
            headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store' }
          });
        }
      })
    );
    return;
  }

  // 2. Same-origin PWA files: Network-first (2.5s timeout) for HTML navigations so mobile updates immediately,
  //    with instant offline fallback to APP_CACHE!
  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/')) {
      event.respondWith(
        caches.open(APP_CACHE).then(async cache => {
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 2500);
            const res = await fetch(req, { cache: 'no-cache', signal: ctrl.signal });
            clearTimeout(timer);
            if (res && res.ok) {
              cache.put(req, res.clone());
              cache.put('./index.html', res.clone());
              return res;
            }
          } catch (_) {}
          return (await cache.match(req)) || (await cache.match('./index.html')) || new Response('Offline', { status: 503 });
        })
      );
      return;
    }

    event.respondWith(
      caches.open(APP_CACHE).then(async cache => {
        const cached = await cache.match(req);
        const fetchPromise = fetch(req).then(res => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => null);
        return cached || (await fetchPromise) || new Response('Offline', { status: 503 });
      })
    );
  }
});
