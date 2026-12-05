// Map Engine Service Worker
// Offline-first caching for static assets, API responses, and map tiles
// v4: static assets moved from cache-first to stale-while-revalidate. The old
// policy pinned every JS/CSS file at the version first installed, so shipped
// fixes never reached a returning user.
const CACHE_NAME = 'map-engine-v4';
const TILE_CACHE = 'map-engine-tiles-v1';
const API_CACHE = 'map-engine-api-v1';
const TILE_CACHE_MAX_ENTRIES = 2000;
const API_CACHE_MAX_AGE = 5 * 60 * 1000; // 5 minutes

const STATIC_ASSETS = [
  '/static/app.css?v=5',
  '/static/favicon.svg?v=3',
  '/static/logo.svg',
  '/static/js/main.js?v=8',
  'https://cesium.com/downloads/cesiumjs/releases/1.124/Build/Cesium/Cesium.js',
  'https://cdn.jsdelivr.net/npm/satellite.js@5.0.0/dist/satellite.min.js',
  'https://cdn.jsdelivr.net/npm/mgrs@1.0.0/dist/mgrs.min.js',
];

// Tile URL patterns to cache (ArcGIS, OSM, etc.)
const TILE_PATTERNS = [
  /arcgisonline\.com\/ArcGIS\/rest\/services\/.*\/MapServer\/tile\//,
  /tile\.openstreetmap\.org\//,
  /tiles\.stadiamaps\.com\//,
  /server\.arcgisonline\.com\//,
];

function isTileRequest(url) {
  return TILE_PATTERNS.some((pattern) => pattern.test(url.href));
}

// Install: cache static assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

// Activate: clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME && key !== API_CACHE && key !== TILE_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Trim tile cache to max entries
async function trimTileCache() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > TILE_CACHE_MAX_ENTRIES) {
    const toDelete = keys.slice(0, keys.length - TILE_CACHE_MAX_ENTRIES);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// Fetch handler
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Skip non-GET requests
  if (event.request.method !== 'GET') return;

  // Skip non-http(s)
  if (!url.protocol.startsWith('http')) return;

  // Map tiles: cache-first with background update
  if (isTileRequest(url)) {
    event.respondWith(
      caches.open(TILE_CACHE)
        .then((cache) => cache.match(event.request))
        .then((cached) => {
          // Always try network in background for fresh tiles
          const fetchPromise = fetch(event.request)
            .then((response) => {
              if (response.ok && response.status === 200) {
                caches.open(TILE_CACHE).then((cache) => {
                  cache.put(event.request, response.clone());
                  trimTileCache();
                });
              }
              return response;
            })
            .catch(() => null);

          // Return cached immediately if available, otherwise wait for network
          if (cached) {
            // Update cache in background
            fetchPromise;
            return cached;
          }
          return fetchPromise.then((response) => {
            if (response) return response;
            return new Response('', { status: 503, statusText: 'Tile unavailable offline' });
          });
        })
    );
    return;
  }

  // Static assets: stale-while-revalidate.
  // Serve the cached copy immediately (fast first paint), refresh it from the
  // network in the background, so the next load picks up a new version. Pure
  // cache-first here meant an updated module could never replace the one a
  // browser had already stored.
  if (url.origin === self.location.origin && url.pathname.startsWith('/static/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request, { ignoreSearch: false });

      const network = fetch(event.request)
        .then((response) => {
          if (response.ok && response.status === 200) {
            cache.put(event.request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        // Keep the refresh alive even though the response is already served.
        event.waitUntil(network);
        return cached;
      }

      const fresh = await network;
      if (fresh) return fresh;
      return new Response('', { status: 504, statusText: 'Offline and not cached' });
    })());
    return;
  }

  // API calls: network-first with cache fallback
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(API_CACHE)
              .then((cache) => {
                cache.put(event.request, clone);
              });
          }
          return response;
        })
        .catch(() => caches.match(event.request)
          .then((cached) => cached || new Response(JSON.stringify({ error: 'offline' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' }
          })))
    );
    return;
  }

  // Everything else: network-first
  event.respondWith(
    fetch(event.request)
      .catch(() => caches.match(event.request))
  );
});

// Handle messages from the main thread (e.g., pre-fetch route tiles)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'PREFETCH_TILES') {
    const urls = event.data.urls || [];
    event.waitUntil(
      caches.open(TILE_CACHE).then((cache) => {
        return Promise.allSettled(
          urls.map((url) => fetch(url).then((response) => {
            if (response.ok) cache.put(url, response);
          }).catch(() => {}))
        );
      }).then(() => trimTileCache())
    );
  }
});
