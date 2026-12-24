const prefix = 'shogi-cast:' + self.registration.scope + ':';
const name = prefix + '0f300b02c23f';
const assets = [
  './',
  './index.html',
  './app.min.js',
  './studio.min.js',
  './review-worker.js',
  './manifest.webmanifest',
];
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(name)
      .then((cache) => cache.addAll(assets))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(prefix) && key !== name)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.search = '';
  url.hash = '';
  if (!assets.some((path) => new URL(path, self.registration.scope).href === url.href)) return;
  event.respondWith(
    caches.open(name).then(async (cache) => (await cache.match(url.href)) || fetch(event.request)),
  );
});
