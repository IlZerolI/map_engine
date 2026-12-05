/**
 * Search Along Route
 *
 * Filters points of interest by proximity to a route polyline.
 * Uses point-to-segment distance for accurate corridor filtering.
 */

/**
 * Distance from a point to a line segment (in km).
 * Uses the haversine approximation for short segments.
 */
function pointToSegmentDistanceKm(point, segStart, segEnd) {
  // Convert to radians for calculation
  const toRad = Math.PI / 180;
  const pLat = point.lat * toRad;
  const pLng = point.lng * toRad;
  const aLat = segStart.lat * toRad;
  const aLng = segStart.lng * toRad;
  const bLat = segEnd.lat * toRad;
  const bLng = segEnd.lng * toRad;

  // Vector math in equirectangular approximation
  const cosLat = Math.cos((pLat + aLat + bLat) / 3);
  const ax = aLng * cosLat;
  const ay = aLat;
  const bx = bLng * cosLat;
  const by = bLat;
  const px = pLng * cosLat;
  const py = pLat;

  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;

  const abLenSq = abx * abx + aby * aby;
  if (abLenSq === 0) {
    // Segment is a point
    const dx = px - ax;
    const dy = py - ay;
    return Math.sqrt(dx * dx + dy * dy) * 6371;
  }

  // Projection parameter
  let t = (apx * abx + apy * aby) / abLenSq;
  t = Math.max(0, Math.min(1, t));

  const closestX = ax + t * abx;
  const closestY = ay + t * aby;
  const dx = px - closestX;
  const dy = py - closestY;
  return Math.sqrt(dx * dx + dy * dy) * 6371;
}

/**
 * Find POIs within a corridor around a route.
 * @param {Array<{lat, lng, name?, ...}>} pois - Points of interest
 * @param {Array<{lat, lng}>} routePoints - Route polyline
 * @param {number} corridorKm - Half-width of corridor in km (default 1)
 * @returns {Array} POIs within corridor, sorted by distance to route
 */
export function findPoisAlongRoute(pois, routePoints, corridorKm = 1) {
  if (!pois || !routePoints || routePoints.length < 2) return [];

  const results = [];
  for (const poi of pois) {
    let minDist = Infinity;
    let closestSegmentIndex = 0;

    for (let i = 0; i < routePoints.length - 1; i++) {
      const dist = pointToSegmentDistanceKm(poi, routePoints[i], routePoints[i + 1]);
      if (dist < minDist) {
        minDist = dist;
        closestSegmentIndex = i;
      }
    }

    if (minDist <= corridorKm) {
      results.push({
        ...poi,
        distanceToRouteKm: Math.round(minDist * 100) / 100,
        closestSegmentIndex,
      });
    }
  }

  // Sort by distance to route (closest first)
  results.sort((a, b) => a.distanceToRouteKm - b.distanceToRouteKm);
  return results;
}

/**
 * Group POIs along a route by distance from start.
 * Useful for "show me gas stations on my way" type queries.
 */
export function groupPoisByProgress(pois, routePoints) {
  if (!pois || !routePoints || routePoints.length < 2) return [];

  // Compute cumulative distance along route
  const cumDist = [0];
  for (let i = 1; i < routePoints.length; i++) {
    const prev = routePoints[i - 1];
    const curr = routePoints[i];
    const d = haversineKm(prev, curr);
    cumDist.push(cumDist[cumDist.length - 1] + d);
  }
  const totalDist = cumDist[cumDist.length - 1];

  return pois.map((poi) => {
    // Find closest point on route
    let minDist = Infinity;
    let closestIdx = 0;
    for (let i = 0; i < routePoints.length; i++) {
      const d = haversineKm(poi, routePoints[i]);
      if (d < minDist) {
        minDist = d;
        closestIdx = i;
      }
    }
    const progressKm = cumDist[closestIdx];
    const progressPct = totalDist > 0 ? (progressKm / totalDist) * 100 : 0;
    return {
      ...poi,
      progressKm: Math.round(progressKm * 10) / 10,
      progressPct: Math.round(progressPct),
    };
  });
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
