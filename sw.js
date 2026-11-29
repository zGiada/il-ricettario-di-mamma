// Service worker minimo: rende l'app installabile e la fa aprire anche senza rete.
// Strategia "prima la rete": mostra sempre la versione più recente, usa la cache solo se offline.
const CACHE = 'ricette-v4';
const BASE = ['./', 'index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'icone/icona-192.png', 'vendor/motion.min.js', 'font/caveat-600.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res.ok) { const copia = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
