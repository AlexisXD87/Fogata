const CACHE = 'fogata-pwa-v17';
const SHELL = [
  '/',
  '/index.html',
  '/preparar.html',
  '/docente.html',
  '/pantalla.html',
  '/estudiante.html',
  '/acuerdos.html',
  '/manifest.webmanifest',
  '/css/style.css',
  '/js/config.js',
  '/js/app.js',
  '/js/vendor/supabase.min.js',
  '/js/vendor/qrcode.min.js',
  '/assets/logo.webp',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/apple-touch-icon.png',
  '/assets/inter.woff2',
  '/assets/source-serif.woff2',
  '/assets/source-serif-italic.woff2'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never intercept Supabase API / Realtime / Storage traffic
  if (url.origin !== self.location.origin) return;

  // Network-first for HTML, JS, CSS & manifest so updates appear immediately; fallback to cache offline
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css') || url.pathname.endsWith('.webmanifest')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('/index.html')))
    );
    return;
  }

  // Cache-first for static fonts and images
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
