// Offline support. Precaches the whole app on first visit, then serves files
// from the cache so Sparkloom works with no network. VERSION is a hash of the
// precached files (npm run sw), so any change ships as a new cache and the old
// one is deleted. Everything is network-first, so a fresh deploy shows up
// whole when online; the cache serves the app offline.
const VERSION = 'sparkloom-05471b3c0b';
const PRECACHE = [
  './',
  'index.html',
  'gallery.html',
  'styles.css',
  'gallery.json',
  'src/core/campaign.js',
  'src/core/career.js',
  'src/core/challenges.js',
  'src/core/chapter2.js',
  'src/core/chapter3.js',
  'src/core/chapter4.js',
  'src/core/chapter5.js',
  'src/core/chapter6.js',
  'src/core/custom.js',
  'src/core/daily.js',
  'src/core/engine.js',
  'src/core/examples.js',
  'src/core/gallery.js',
  'src/core/gpuboards.js',
  'src/core/grading.js',
  'src/core/grid.js',
  'src/core/guide.js',
  'src/core/history.js',
  'src/core/intro.js',
  'src/core/isa.js',
  'src/core/layout.js',
  'src/core/names.js',
  'src/core/reveal.js',
  'src/core/serialize.js',
  'src/core/wiring.js',
  'src/gallery.js',
  'src/main.js',
  'src/ui/avatar.js',
  'src/ui/coach.js',
  'src/ui/demo.js',
  'src/ui/fx.js',
  'src/ui/input.js',
  'src/ui/maker.js',
  'src/ui/storage.js',
  'src/ui/tour.js',
  'src/ui/view.js',
  'src/ui/view3d.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })))).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sparkloom-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // Network first for everything, so the page and its scripts always come from
  // the same deploy when online (a cached old script under a new page showed
  // stale UI until a reload). The cache is the offline fallback.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? caches.match('index.html') : Response.error())),
  );
});
