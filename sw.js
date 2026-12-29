const CACHE_NAME = 'unravel-pwa-v13';

const STATIC_DATA_ASSETS = [
  './data/pack-4x4.json',
  './data/pack-5x5.json',
  './data/pack-6x6.json',
  './data/common-words.txt',
  './data/obscure-words.txt',
];

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-192.svg',
  './icons/icon-512.svg',
  './src/styles.css',
  './src/core/trie.js',
  './src/core/engine.js',
  './src/core/generator.js',
  './src/app/storage.js',
  './src/app/audio.js',
  './src/app/library.js',
  './src/app/board.js',
  './src/app/main.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all([
          ...APP_SHELL_ASSETS.map((u) =>
            fetch(new Request(u, { cache: 'no-cache' })).then((r) => {
              if (r.ok) return cache.put(u, r);
            })
          ),
          cache.addAll(STATIC_DATA_ASSETS),
        ])
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Puzzle packs & dictionaries are large and versioned: cache-first for instant offline startup
  const isDataAsset = url.pathname.includes('/data/') || url.pathname.includes('/icons/');
  if (isDataAsset) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((resp) => {
          if (resp && resp.status === 200) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return resp;
        });
      })
    );
    return;
  }

  // App shell (HTML, CSS, JS, manifest): network-first with ETag revalidation (bypassing GitHub Pages'
  // 10-minute max-age HTTP cache) so HTML/CSS/JS never get out of sync, with offline cache fallback
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((resp) => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return resp;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
