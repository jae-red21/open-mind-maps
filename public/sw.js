/* Open Mind Maps service worker: offline after first load.
   Strategy: navigations are network-first with cache fallback (so updates
   arrive), static assets are cache-first (Vite hashes their filenames). */
const CACHE = 'open-mind-maps-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Precache the shell plus the hashed JS/CSS it references, so the app
      // works offline after a single visit (assets fetched during that first
      // load happen before this worker controls the page).
      const shell = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png'];
      try {
        const response = await fetch('./index.html');
        const html = await response.clone().text();
        await cache.put('./index.html', response);
        const assetUrls = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
        await cache.addAll([...shell, ...assetUrls]);
      } catch {
        await cache.addAll(shell).catch(() => {});
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('./index.html', copy));
          return response;
        })
        .catch(() => caches.match('./index.html')),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
