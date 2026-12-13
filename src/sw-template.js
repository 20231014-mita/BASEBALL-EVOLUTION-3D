/* BASEBALL EVOLUTION 3D service worker (generated at build time). */
const VERSION = '__VERSION__';
const PREFIX = '__PREFIX__';
const CACHE = PREFIX + VERSION;
// sub-apps published below this one (the development build under dev/) are not ours to cache
const SUBAPPS = __SUBAPPS__.map((p) => new URL(p, self.registration.scope).pathname);
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    // keep the newest previous cache so pages still running the old build can lazy-load their chunks
    caches.keys().then((keys) => {
      const stamp = (k) => parseInt(k.split('-').pop(), 36) || 0;
      const old = keys.filter((k) => k.startsWith(PREFIX) && (PREFIX === 'be3d-dev-' || !k.startsWith('be3d-dev-')) && k !== CACHE).sort((a, b) => stamp(b) - stamp(a));
      return Promise.all(old.slice(1).map((k) => caches.delete(k)));
    }).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (SUBAPPS.some((p) => url.pathname.startsWith(p))) return;
  if (req.mode === 'navigate') {
    // network first for the page so updates arrive; fall back to the cached shell offline
    e.respondWith(
      fetch(req.url, { cache: 'no-store', credentials: 'same-origin' }).then((res) => {
        if (!res.ok) throw new Error('bad status');
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html', { ignoreSearch: true, ignoreVary: true })),
    );
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
      return res;
    })),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});
