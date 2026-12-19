const cacheName = 'qc-timers-v12';
const files = [
  './index.html', './app.js', './pilot.js', './styles.css', './manifest.webmanifest',
  './icon-192.png', './icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(files.map((file) => new Request(file, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('qc-timers-') && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const scope = self.registration.scope;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const url = new URL(request.url);
    if (request.mode === 'navigate' &&
        (url.pathname === new URL(scope).pathname || url.pathname === new URL('index.html', scope).pathname)) {
      return (await cache.match('./index.html')) ?? fetch(request);
    }
    return (await cache.match(request)) ?? fetch(request);
  })());
});
