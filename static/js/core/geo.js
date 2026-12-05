/**
 * Pure geographic math utilities for the Map Engine.
 * No DOM, no Cesium dependency — easily testable in any JS runtime.
 */

/** Earth radius in meters (WGS84 mean radius). */
const EARTH_RADIUS_M = 6371000;

/** Convert degrees to radians. */
export function toRadians(degrees) {
  return degrees * Math.PI / 180;
}

/** Convert radians to degrees. */
export function toDegrees(radians) {
  return radians * 180 / Math.PI;
}

/**
 * Haversine distance between two lat/lon points in meters.
 * @param {number} lat1 - Latitude of point 1 in degrees
 * @param {number} lon1 - Longitude of point 1 in degrees
 * @param {number} lat2 - Latitude of point 2 in degrees
 * @param {number} lon2 - Longitude of point 2 in degrees
 * @returns {number} Distance in meters
 */
export function haversineDistanceM(lat1, lon1, lat2, lon2) {
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Compute the initial bearing from point 1 to point 2 in degrees.
 * @param {number} lat1 - Latitude of point 1 in degrees
 * @param {number} lon1 - Longitude of point 1 in degrees
 * @param {number} lat2 - Latitude of point 2 in degrees
 * @param {number} lon2 - Longitude of point 2 in degrees
 * @returns {number} Bearing in degrees (0-360)
 */
export function bearingDegrees(lat1, lon1, lat2, lon2) {
  const toRad = d => d * Math.PI / 180;
  const toDeg = r => r * 180 / Math.PI;
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δλ = toRad(lon2 - lon1);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  let θ = Math.atan2(y, x);
  return (toDeg(θ) + 360) % 360;
}

/**
 * Compute the destination point given a start point, bearing, and distance.
 * @param {number} lat - Start latitude in degrees
 * @param {number} lon - Start longitude in degrees
 * @param {number} bearing - Bearing in degrees
 * @param {number} distance - Distance in meters
 * @returns {{lat:number,lon:number}} Destination point
 */
export function destinationPoint(lat, lon, bearing, distance) {
  const toRad = d => d * Math.PI / 180;
  const toDeg = r => r * 180 / Math.PI;
  const R = EARTH_RADIUS_M;
  const δ = distance / R;
  const θ = toRad(bearing);
  const φ1 = toRad(lat);
  const λ1 = toRad(lon);
  const φ2 = Math.asin(
    Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ),
  );
  const λ2 = λ1 + Math.atan2(
    Math.sin(θ) * Math.sin(δ) * Math.cos(φ1),
    Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2),
  );
  return { lat: toDeg(φ2), lon: ((toDeg(λ2) + 540) % 360) - 180 };
}

/**
 * Spherical polygon area in square meters.
 * Projects vertices onto a local tangent plane centered at the polygon
 * centroid, then computes the planar area using the shoelace formula.
 * Accurate to within ~0.1% for polygons up to continental scale.
 * @param {Array<{lat:number,lon:number}>} points - Polygon vertices in degrees
 * @returns {number} Area in square meters (absolute value)
 */
export function sphericalPolygonAreaM(points) {
  if (points.length < 3) return 0;

  // Centroid (simple average, sufficient for projection center)
  let sumLat = 0;
  let sumLon = 0;
  for (const p of points) {
    sumLat += p.lat;
    sumLon += p.lon;
  }
  const cLat = sumLat / points.length;
  const cLon = sumLon / points.length;

  // Project each vertex to local tangent plane (azimuthal equidistant)
  const projected = [];
  for (const p of points) {
    const d = haversineDistanceM(cLat, cLon, p.lat, p.lon);
    const brg = bearingDegrees(cLat, cLon, p.lat, p.lon);
    const brgRad = brg * Math.PI / 180;
    projected.push({
      x: d * Math.sin(brgRad),
      y: d * Math.cos(brgRad),
    });
  }

  // Shoelace formula for planar area
  let area = 0;
  for (let i = 0; i < projected.length; i++) {
    const p1 = projected[i];
    const p2 = projected[(i + 1) % projected.length];
    area += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(area / 2);
}

/**
 * Approximate meters per degree of latitude.
 * @returns {number} Meters per degree of latitude
 */
export function metersPerDegreeLat() {
  return 111000;
}

/**
 * Approximate meters per degree of longitude at a given latitude.
 * @param {number} lat - Latitude in degrees
 * @returns {number} Meters per degree of longitude
 */
export function metersPerDegreeLon(lat) {
  return 111000 * Math.cos(lat * Math.PI / 180);
}

/**
 * Compute approximate distance in meters between two points using
 * equirectangular approximation (faster than haversine, less accurate at
 * large distances).
 * @param {number} lat1 - Latitude of point 1 in degrees
 * @param {number} lon1 - Longitude of point 1 in degrees
 * @param {number} lat2 - Latitude of point 2 in degrees
 * @param {number} lon2 - Longitude of point 2 in degrees
 * @returns {number} Approximate distance in meters
 */
export function equirectangularDistanceM(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const lat = (lat1 + lat2) / 2 * Math.PI / 180;
  const x = dLon * Math.cos(lat);
  const y = dLat;
  return Math.sqrt(x * x + y * y) * EARTH_RADIUS_M;
}

/**
 * Format a distance in meters to a human-readable string.
 * @param {number} m - Distance in meters
 * @returns {string} Formatted distance
 */
export function formatDistanceM(m) {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(2)} km`;
}

/**
 * Format an area in square meters to a human-readable string.
 * @param {number} m2 - Area in square meters
 * @returns {string} Formatted area
 */
export function formatAreaM2(m2) {
  if (m2 < 1000000) return `${Math.round(m2)} m²`;
  return `${(m2 / 1000000).toFixed(2)} km²`;
}

/**
 * Compute a cache key for POI results based on rounded grid coordinates.
 * @param {number} lat - Latitude in degrees
 * @param {number} lon - Longitude in degrees
 * @param {number} radius - Search radius in meters
 * @returns {string} Cache key
 */
export function poiCacheKey(lat, lon, radius) {
  const gridLat = Math.round(lat / 0.01) * 0.01;
  const gridLon = Math.round(lon / 0.01) * 0.01;
  return `${gridLat.toFixed(4)},${gridLon.toFixed(4)},${radius}`;
}

/**
 * Check whether the camera has moved enough to warrant a POI refresh.
 * @param {number} lat - Current latitude in degrees
 * @param {number} lon - Current longitude in degrees
 * @param {number} alt - Current altitude in meters
 * @param {number|null} lastLat - Last latitude, or null
 * @param {number|null} lastLon - Last longitude, or null
 * @param {number|null} lastAlt - Last altitude, or null
 * @param {number} minDistanceM - Minimum distance in meters to trigger refresh
 * @param {number} minZoomRatio - Minimum zoom ratio change to trigger refresh
 * @returns {boolean} Whether a refresh is warranted
 */
export function shouldRefreshPois(lat, lon, alt, lastLat, lastLon, lastAlt, minDistanceM, minZoomRatio) {
  if (lastLat === null || lastLat === undefined) return true;
  const dLat = lat - lastLat;
  const dLon = lon - lastLon;
  const metersPerDegLat = 111000;
  const metersPerDegLon = 111000 * Math.cos(lat * Math.PI / 180);
  const distM = Math.sqrt((dLat * metersPerDegLat) ** 2 + (dLon * metersPerDegLon) ** 2);
  const altChanged = lastAlt && alt > 0
    ? Math.abs(alt - lastAlt) / Math.max(alt, lastAlt) > (minZoomRatio - 1)
    : false;
  return distM > minDistanceM || altChanged;
}

/**
 * Grid-based POI clustering.
 * @param {Array<{lat:number,lon:number,title:string,pageid?:number,dist?:number}>} results
 * @param {number} metersPerPixel - Current meters per pixel for zoom-level decision
 * @param {number} clusterRadiusM - Clustering radius in meters
 * @returns {{clusters:Array,singletons:Array}}
 */
export function clusterPois(results, metersPerPixel, clusterRadiusM) {
  if (metersPerPixel < 40) return { clusters: [], singletons: results };

  const cellSizeM = clusterRadiusM;
  const grid = new Map();

  results.forEach(r => {
    const gx = Math.floor(r.lon * 100000 / cellSizeM);
    const gy = Math.floor(r.lat * 100000 / cellSizeM);
    const key = `${gx},${gy}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(r);
  });

  const clusters = [];
  const singletons = [];

  grid.forEach((members) => {
    if (members.length === 1) {
      singletons.push(members[0]);
    } else {
      const avgLat = members.reduce((s, m) => s + m.lat, 0) / members.length;
      const avgLon = members.reduce((s, m) => s + m.lon, 0) / members.length;
      const dominant = members[0];
      clusters.push({
        lat: avgLat,
        lon: avgLon,
        count: members.length,
        members,
        dominant,
      });
    }
  });

  return { clusters, singletons };
}

/**
 * Escape HTML to prevent XSS.
 * @param {string} text
 * @returns {string}
 */
export function escapeHtml(text) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return text.replace(/[&<>"']/g, (m) => map[m]);
}
