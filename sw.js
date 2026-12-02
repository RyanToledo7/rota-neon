// Guarda os arquivos do app para abrir rapido e sem rede.
// Mapa, rota, busca e radares sempre vem da internet.
const VERSION = 'rota-neon-v1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest',
  'css/app.css', 'vendor/maplibre-gl.css', 'vendor/maplibre-gl.js',
  'js/app.js', 'js/geo.js', 'js/nav.js', 'js/services.js', 'js/style.js', 'js/sim.js',
  'icons/icon-192.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Arquivos do proprio app: rede primeiro (pega atualizacao), cache se offline.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
