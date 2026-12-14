const SCOPE = new URL(self.registration.scope).pathname.replace(/\/$/, '');
const CACHE = 'wizmoni-shell-v1';
const OFFLINE = `${SCOPE}/offline.html`;
const PRECACHE = [OFFLINE, `${SCOPE}/icons/icon-192.png`, `${SCOPE}/favicon.svg`];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('wizmoni-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  event.respondWith(fetch(request).catch(() => caches.match(OFFLINE).then((response) => response || Response.error())));
});
