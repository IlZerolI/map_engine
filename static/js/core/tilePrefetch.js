/**
 * Tile pre-fetch utility for offline navigation.
 * Generates tile URLs along a route corridor and sends them
 * to the service worker for background caching.
 */

const TILE_ZOOM_LEVELS = [12, 14, 16];

/**
 * Convert lat/lng to tile coordinates (Web Mercator).
 */
function latLngToTile(lat, lng, zoom) {
  const n = Math.pow(2, zoom);
  const x = Math.floor((lng + 180) / 360 * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
  return { x, y, z: zoom };
}

/**
 * Generate tile URLs for a route corridor.
 * @param {Array<{lat, lng}>} points - Route waypoints
 * @param {number} corridorKm - Half-width of corridor in km (default 2)
 * @param {number[]} zooms - Zoom levels to prefetch
 * @returns {string[]} Array of tile URLs
 */
export function generateRouteTileUrls(points, corridorKm = 2, zooms = TILE_ZOOM_LEVELS) {
  const urls = new Set();
  const baseUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile';

  for (const zoom of zooms) {
    const seen = new Set();
    for (const point of points) {
      const { x, y, z } = latLngToTile(point.lat, point.lng, zoom);
      // Add the tile and its 8 neighbors for corridor coverage
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const tx = x + dx;
          const ty = y + dy;
          const key = `${z}/${tx}/${ty}`;
          if (seen.has(key)) continue;
          seen.add(key);
          urls.add(`${baseUrl}/${z}/${ty}/${tx}`);
        }
      }
    }
  }

  return Array.from(urls);
}

/**
 * Send tile URLs to the service worker for pre-fetching.
 */
export function prefetchRouteTiles(points, corridorKm = 2) {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) {
    console.warn('[TilePrefetch] No service worker controller available');
    return;
  }

  const urls = generateRouteTileUrls(points, corridorKm);
  navigator.serviceWorker.controller.postMessage({
    type: 'PREFETCH_TILES',
    urls,
  });

  console.log(`[TilePrefetch] Requested ${urls.length} tiles for route`);
  return urls.length;
}