// Offline copy of the app. Notes live in IndexedDB and never pass through here.
// App files come from the network first, so a deploy shows on the next open. data/ and vendor/ come from the cache:
// when a file there changes, bump VERSION.
const VERSION = 'bible-notes-3';
const APP = ['./', 'index.html', 'app.js', 'touch.js', 'grammar.js', 'psalms.js', 'bible.js', 'reading.js', 'sermons.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'leather.webp', 'lamb.svg'];
const LIB = [...['plex-regular', 'plex-semibold', 'gaegu', 'hebrew', 'greek'].map(f => `vendor/${f}.woff2`),
  ...['text', 'lexH', 'lexG', 'occH', 'occG', ...Array.from({ length: 66 }, (_, i) => 'w' + (i + 1))].map(f => `data/${f}.json`)];

// Other apps on this github.io address share the cache storage and may clear it, so every online open refills it.
async function fill() {
  const cache = await caches.open(VERSION);
  const have = new Set((await cache.keys()).map(r => r.url));
  const missing = [...APP, ...LIB].filter(p => !have.has(new URL(p, self.registration.scope).href));
  if (missing.length) await cache.addAll(missing);
}
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(fill()); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('bible-notes-') && k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate') e.waitUntil(fill().catch(() => {}));
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit && /\/(data|vendor)\//.test(request.url)) return hit;
    const net = fetch(request.url, { cache: 'no-cache' }).then(res => {
      if (res.ok) e.waitUntil(cache.put(request, res.clone()).catch(() => {}));
      return res;
    });
    if (!hit) return net;
    const slow = new Promise(ok => setTimeout(ok, 3000, hit)); // weak Wi-Fi: use the saved copy
    return Promise.race([net.then(r => r.ok ? r : hit), slow]).catch(() => hit);
  })());
});
