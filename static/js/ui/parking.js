/**
 * Parking Availability
 *
 * Queries Overpass API for parking amenities near a coordinate.
 * Returns nearby parking lots/garages with capacity info.
 */

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const cache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Find parking near a coordinate.
 * @param {number} lat
 * @param {number} lng
 * @param {number} radiusM - Search radius in meters (default 500)
 * @returns {Promise<Array<{name, lat, lng, capacity, type, fee}>>}
 */
export async function findParkingNearby(lat, lng, radiusM = 500) {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)},${radiusM}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  const query = `
    [out:json][timeout:10];
    (
      node["amenity"="parking"](around:${radiusM},${lat},${lng});
      way["amenity"="parking"](around:${radiusM},${lat},${lng});
    );
    out center body;
  `;

  try {
    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (!response.ok) return [];

    const data = await response.json();
    const elements = data.elements || [];

    const results = elements.map((el) => {
      const tags = el.tags || {};
      const center = el.type === 'way' ? el.center : { lat: el.lat, lon: el.lon };
      return {
        name: tags.name || tags.ref || 'Parking',
        lat: center.lat,
        lng: center.lon,
        capacity: tags.capacity ? parseInt(tags.capacity, 10) : null,
        type: tags.parking || 'surface',
        fee: tags.fee === 'yes',
        access: tags.access || 'public',
        covered: tags.covered === 'yes',
      };
    });

    cache.set(key, { data: results, ts: Date.now() });
    return results;
  } catch {
    return [];
  }
}

/**
 * Find the nearest parking to a coordinate.
 */
export function nearestParking(parkingList, lat, lng) {
  if (!parkingList || parkingList.length === 0) return null;
  let nearest = null;
  let minDist = Infinity;
  for (const p of parkingList) {
    const d = haversineKm({ lat, lng }, { lat: p.lat, lng: p.lng });
    if (d < minDist) {
      minDist = d;
      nearest = { ...p, distanceKm: d };
    }
  }
  return nearest;
}

function haversineKm(a, b) {
  const R = 6371.0088;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dPhi = p2 - p1;
  const dLambda = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dPhi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLambda / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
