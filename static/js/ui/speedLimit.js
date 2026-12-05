/**
 * Speed Limit Display
 *
 * Queries the Overpass API for maxspeed tags near a coordinate.
 * Returns the speed limit in km/h (or mph if posted).
 */

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Query speed limit near a coordinate.
 * @param {number} lat
 * @param {number} lng
 * @param {number} radiusM - Search radius in meters (default 30)
 * @returns {Promise<{speed: number, unit: string, road: string}|null>}
 */
export async function getSpeedLimit(lat, lng, radiusM = 30) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  const query = `
    [out:json][timeout:5];
    way(around:${radiusM},${lat},${lng})["maxspeed"];
    out body;
  `;

  try {
    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (!response.ok) return null;

    const data = await response.json();
    const ways = data.elements || [];
    if (ways.length === 0) {
      cache.set(key, { data: null, ts: Date.now() });
      return null;
    }

    // Pick the closest way with a maxspeed tag
    const way = ways[0];
    const tags = way.tags || {};
    const maxspeed = tags.maxspeed;
    if (!maxspeed) {
      cache.set(key, { data: null, ts: Date.now() });
      return null;
    }

    // Parse speed value and unit
    const match = maxspeed.match(/^(\d+)\s*(mph|km\/h|kmh)?$/i);
    if (!match) {
      cache.set(key, { data: null, ts: Date.now() });
      return null;
    }

    const speed = parseInt(match[1], 10);
    const unit = (match[2] || 'km/h').toLowerCase().replace('kmh', 'km/h');
    const road = tags.name || tags.ref || 'Unknown road';

    const result = { speed, unit, road };
    cache.set(key, { data: result, ts: Date.now() });
    return result;
  } catch {
    return null;
  }
}

/**
 * Format speed limit for display.
 */
export function formatSpeedLimit(result) {
  if (!result) return null;
  return `${result.speed} ${result.unit}`;
}
