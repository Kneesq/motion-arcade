// Lightweight Cache-First Service Worker strictly for heavy immutable MediaPipe vendor assets
// (~9.2 MB WASM + 5.6 MB pose model + 7.5 MB hand model). App HTML/JS/CSS are intentionally NOT
// intercepted so GitHub Pages updates always take effect immediately.
const CACHE_NAME = 'motion-arcade-mediapipe-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k.startsWith('motion-arcade-mediapipe-') && k !== CACHE_NAME)
          .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;
  if (
    !url.pathname.includes('/vendor/mediapipe/') &&
    !url.pathname.includes('/vendor/three/') &&
    !url.pathname.includes('/vendor/visionpcg/')
  ) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req.url);
    if (cached) return cached;
    const response = await fetch(req);
    if (response && response.ok) {
      cache.put(req.url, response.clone()).catch(() => {});
    }
    return response;
  })());
});
