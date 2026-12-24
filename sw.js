/* Service Worker: 静的ファイルは事前キャッシュ、データはネット優先→キャッシュ、地図タイル・フォントはキャッシュ優先 */
const VERSION = 'v16';
const STATIC = 'uog-static-' + VERSION, RUNTIME = 'uog-runtime';
const ASSETS = ['./', 'index.html', 'css/app.css', 'js/app.js', 'data/seed.json', 'data/attractions.json', 'data/facilities.json', 'data/dining.json', 'manifest.webmanifest',
  'js/map.js', 'js/engine.js', 'js/plan.js', 'js/settings.js', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(STATIC).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('uog-static-') && k !== STATIC).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const cacheFirst = /tile\.openstreetmap|fonts\.(googleapis|gstatic)|unpkg\.com/.test(url.host);
  if (cacheFirst) {
    e.respondWith(caches.open(RUNTIME).then(async c => {
      const hit = await c.match(req); if (hit) return hit;
      const res = await fetch(req); if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res;
    }));
    return;
  }
  // 同一オリジン・API: ネット優先、失敗したらキャッシュ
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(url.origin === location.origin ? STATIC : RUNTIME).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: url.origin === location.origin }).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
