const CACHE_NAME = 'pixelcraft-ai-cache-v13';
const urlsToCache = [
  '/',
  '/index.html',
  '/offline.html',
  '/css/style.css',
  '/js/utils.js',
  '/js/vendor/qr-code-styling.js',
  '/js/vendor/jsQR.min.js',
  '/js/vendor/jszip.min.js',
  '/js/vendor/exif-reader.js',
  '/logo.webp',
  '/logo.png',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('Opened cache v13');
        return cache.addAll(urlsToCache);
      })
  );
});

self.addEventListener('fetch', event => {
  if (
    event.request.method !== 'GET' ||
    event.request.url.includes('/api/') ||
    event.request.url.includes('/auth/') ||
    event.request.url.includes('/tools/') ||
    event.request.url.includes('/login-wall') ||
    event.request.url.includes('/loginwall') ||
    event.request.url.includes('/controlroommanage')
  ) {
    return; // Do not intercept POST, API, tool, or admin gate requests
  }
  
  event.respondWith(
    fetch(event.request)
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        // Navigation fallback for offline mode
        if (event.request.mode === 'navigate') {
          const offlinePage = await caches.match('/offline.html');
          if (offlinePage) return offlinePage;
        }
        return new Response('Network error while offline', { status: 503, statusText: 'Service Unavailable' });
      })
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(clients.claim());
  const cacheWhitelist = [CACHE_NAME];
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheWhitelist.indexOf(cacheName) === -1) {
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
});
