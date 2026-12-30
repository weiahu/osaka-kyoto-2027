const APP_CACHE = 'osaka-kyoto-2027-shell-v12';
const TILE_CACHE = 'osaka-kyoto-2027-tiles-v4';
const MAX_TILES = 1000;

const SCOPE_URL = self.registration ? self.registration.scope : new URL('./', self.location.href).href;
const INDEX_URL = new URL('index.html', SCOPE_URL).href;
const MANIFEST_URL = new URL('manifest.json', SCOPE_URL).href;
const ICON192_URL = new URL('icon-192.png', SCOPE_URL).href;
const ICON512_URL = new URL('icon-512.png', SCOPE_URL).href;

// 1x1 transparent GIF fallback so an uncached image request offline NEVER triggers a broken image icon
const TRANSPARENT_GIF_BYTES = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  c => c.charCodeAt(0)
);

async function fetchCleanResponse(targetUrl, contentTypeOverride) {
  const res = await fetch(targetUrl, { cache: 'reload' });
  if (!res || !res.ok) {
    throw new Error('Failed to precache ' + targetUrl + ' status=' + (res ? res.status : 'none'));
  }
  const buf = await res.arrayBuffer();
  const headers = new Headers(res.headers);
  if (contentTypeOverride) {
    headers.set('Content-Type', contentTypeOverride);
  }
  return new Response(buf, {
    status: 200,
    statusText: 'OK',
    headers
  });
}

self.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      // Strictly fetch and verify index.html first; throw on failure so broken install never replaces a working SW!
      const htmlRes = await fetchCleanResponse(INDEX_URL, 'text/html; charset=utf-8');
      await cache.put(INDEX_URL, htmlRes.clone());
      await cache.put(SCOPE_URL, htmlRes.clone());

      // Precache manifest and icons
      const assets = [
        [MANIFEST_URL, 'application/manifest+json; charset=utf-8'],
        [ICON192_URL, 'image/png'],
        [ICON512_URL, 'image/png']
      ];
      await Promise.all(
        assets.map(async ([u, ct]) => {
          try {
            const r = await fetchCleanResponse(u, ct);
            await cache.put(u, r);
          } catch (_) {}
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      let hasHtml = await cache.match(INDEX_URL, { ignoreSearch: true });

      const keys = await caches.keys();
      // Safety net: if APP_CACHE somehow lacks INDEX_URL, salvage it from any previous shell-* cache before deleting!
      if (!hasHtml) {
        for (const k of keys) {
          if (k !== APP_CACHE && k.startsWith('osaka-kyoto-2027-shell-')) {
            const oldCache = await caches.open(k);
            const salvaged =
              (await oldCache.match(INDEX_URL, { ignoreSearch: true })) ||
              (await oldCache.match(SCOPE_URL, { ignoreSearch: true })) ||
              (await oldCache.match('./index.html', { ignoreSearch: true }));
            if (salvaged) {
              await cache.put(INDEX_URL, salvaged.clone());
              await cache.put(SCOPE_URL, salvaged.clone());
              hasHtml = salvaged;
              break;
            }
          }
        }
      }

      await Promise.all(
        keys
          .filter(k => k !== APP_CACHE && k !== TILE_CACHE)
          .map(k => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

async function matchOfflineHtml(req) {
  const cache = await caches.open(APP_CACHE);
  return (
    (await cache.match(req, { ignoreSearch: true })) ||
    (await cache.match(INDEX_URL, { ignoreSearch: true })) ||
    (await cache.match(SCOPE_URL, { ignoreSearch: true })) ||
    (await caches.match(INDEX_URL, { ignoreSearch: true })) ||
    (await caches.match(SCOPE_URL, { ignoreSearch: true }))
  );
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 1. Runtime & Pre-cached Esri World Street Map tiles (CORS enabled)
  if (url.hostname.endsWith('arcgisonline.com')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async cache => {
        const cached = (await cache.match(req.url)) || (await cache.match(req));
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

  // 2. Same-origin PWA files
  if (url.origin === self.location.origin) {
    const isHtmlNav =
      req.mode === 'navigate' ||
      req.destination === 'document' ||
      url.pathname.endsWith('/') ||
      url.pathname.endsWith('.html');

    if (isHtmlNav) {
      event.respondWith(
        (async () => {
          // Instant 0ms cache response when browser knows it is offline
          if (self.navigator && self.navigator.onLine === false) {
            const hit = await matchOfflineHtml(req);
            if (hit) return hit;
          }

          // Online: fetch INDEX_URL string (NEVER pass navigate Request object with RequestInit, which throws TypeError!)
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 2500);
            const res = await fetch(INDEX_URL, { cache: 'no-cache', signal: ctrl.signal });
            clearTimeout(timer);
            if (res && res.ok) {
              const buf = await res.arrayBuffer();
              const headers = new Headers(res.headers);
              headers.set('Content-Type', 'text/html; charset=utf-8');
              const clean = new Response(buf, { status: 200, statusText: 'OK', headers });
              const cache = await caches.open(APP_CACHE);
              await cache.put(INDEX_URL, clean.clone());
              await cache.put(SCOPE_URL, clean.clone());
              return clean;
            }
          } catch (_) {}

          const fallback = await matchOfflineHtml(req);
          if (fallback) return fallback;

          return new Response(
            '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>請連線一次完成離線安裝</title></head><body style="font-family:sans-serif;padding:28px;background:#FAF7F2;color:#182F49;line-height:1.6;"><h2>📦 尚未完成首次離線快取</h2><p>請先開啟 Wi-Fi 或行動網路重新整理一次，並點擊頁面上方「<strong>📥 一鍵下載離線地圖包</strong>」，之後關閉網路即可 100% 離線使用！</p><button onclick="location.reload()" style="padding:12px 18px;border-radius:10px;border:0;background:#D65A31;color:#FFF;font-size:16px;font-weight:bold;">重新整理</button></body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })()
      );
      return;
    }

    // Static same-origin assets (manifest, icons)
    event.respondWith(
      caches.open(APP_CACHE).then(async cache => {
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && res.ok) {
            cache.put(req, res.clone());
          }
          return res;
        } catch (_) {
          return new Response('', { status: 200 });
        }
      })
    );
  }
});
