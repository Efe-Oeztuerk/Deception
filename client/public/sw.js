// Service Worker: macht DECEPTION installierbar und hält die 3D-Modelle im Cache.
const CACHE = 'deception-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/socket.io')) return;
  // Modelle und gebaute Dateien: erst Cache, dann Netz
  if (url.pathname.startsWith('/models/') || url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  // Seite selbst: erst Netz (immer neueste Version), offline aus dem Cache
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok && url.pathname === '/') caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
    return res;
  }).catch(() => caches.match(e.request).then((r) => r ?? caches.match('/'))));
});
