/**
 * Screen-space marker clustering.
 *
 * Pure geometry: takes a list of {lat, lon} points plus the current map scale
 * and returns clusters whose on-screen footprint stays roughly `radiusPx`
 * wide. Because the radius is derived from metres-per-pixel, clusters behave
 * consistently at every latitude and zoom level instead of using a fixed metre
 * radius (which either over-clusters when zoomed out at high latitudes or
 * fails to cluster when zoomed in).
 *
 * Assignment is "leader" clustering, not transitive single-linkage: a point
 * joins the nearest cluster whose centroid is inside the radius, otherwise it
 * starts a new one. Single-linkage chained 30 points across a whole city into
 * one 5 km-wide cluster because each point was near *some* other point; capping
 * the distance to the centroid keeps every cluster a bounded, readable blob.
 */

const EARTH_RADIUS_M = 6378137;
const DEG = Math.PI / 180;

/** Local equirectangular projection to metres around a reference latitude. */
export function projectToMeters(lat, lon, refLat) {
  const x = lon * DEG * EARTH_RADIUS_M * Math.cos(refLat * DEG);
  const y = lat * DEG * EARTH_RADIUS_M;
  return { x, y };
}

/**
 * @param {Array<{lat:number, lon:number, kind?:string}>} points
 * @param {object} options
 * @param {number} options.metersPerPixel current ground resolution
 * @param {number} [options.radiusPx=44] grouping radius in CSS pixels
 * @param {number} [options.minCluster=2] groups smaller than this stay singletons
 * @returns {Array<{lat:number, lon:number, count:number, members:Array, kind:string}>}
 */
export function clusterMarkers(points, { metersPerPixel, radiusPx = 44, minCluster = 2 } = {}) {
  if (!Array.isArray(points) || points.length === 0) return [];

  const scale = Number.isFinite(metersPerPixel) && metersPerPixel > 0 ? metersPerPixel : 1;
  // Floor of 2 m so co-located POIs still merge at extreme zoom-in.
  const radiusMeters = Math.max(2, scale * radiusPx);

  // Latitude reference for the projection: mean of the input keeps distortion
  // negligible for the on-screen extent we cluster over.
  let refLat = 0;
  let valid = 0;
  for (const p of points) {
    if (Number.isFinite(p?.lat) && Number.isFinite(p?.lon)) {
      refLat += p.lat;
      valid++;
    }
  }
  if (!valid) return [];
  refLat /= valid;

  const projected = [];
  for (const point of points) {
    if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)) continue;
    const { x, y } = projectToMeters(point.lat, point.lon, refLat);
    projected.push({ point, x, y });
  }
  if (!projected.length) return [];

  const radiusSquared = radiusMeters * radiusMeters;
  const groups = [];

  for (const entry of projected) {
    let target = null;
    let bestDistance = radiusSquared;
    for (const group of groups) {
      // Distance to the group's SEED, not its moving centroid. A drifting
      // centroid let a chain of points walk across the whole city one radius
      // at a time, which is how 30 POIs ended up in a single badge.
      const dx = entry.x - group.sx;
      const dy = entry.y - group.sy;
      const distance = dx * dx + dy * dy;
      if (distance <= bestDistance) {
        bestDistance = distance;
        target = group;
      }
    }
    if (!target) {
      target = { sx: entry.x, sy: entry.y, sumX: 0, sumY: 0, members: [], kinds: new Map() };
      groups.push(target);
    }
    target.members.push(entry.point);
    target.sumX += entry.x;
    target.sumY += entry.y;
    const kind = entry.point.kind || 'poi';
    target.kinds.set(kind, (target.kinds.get(kind) || 0) + 1);
  }

  const cosRef = Math.cos(refLat * DEG) || 1;
  const clusters = [];
  for (const group of groups) {
    const count = group.members.length;
    if (count < minCluster) {
      for (const member of group.members) {
        clusters.push({
          lat: member.lat,
          lon: member.lon,
          count: 1,
          members: [member],
          kind: member.kind || 'poi',
        });
      }
      continue;
    }
    let dominantKind = 'poi';
    let dominantCount = -1;
    for (const [kind, kindCount] of group.kinds) {
      if (kindCount > dominantCount) {
        dominantKind = kind;
        dominantCount = kindCount;
      }
    }
    clusters.push({
      lat: group.sumY / count / (EARTH_RADIUS_M * DEG),
      lon: group.sumX / count / (EARTH_RADIUS_M * cosRef * DEG),
      count,
      members: group.members,
      kind: dominantKind,
    });
  }

  return clusters;
}


/** Ground resolution (metres per pixel) for a camera height and latitude. */
export function metersPerPixel(height, latitude, viewportHeight = 900, fov = 60) {
  if (!Number.isFinite(height) || height <= 0) return 1;
  const visibleMeters = 2 * height * Math.tan((fov * DEG) / 2);
  const perPixel = visibleMeters / Math.max(1, viewportHeight) / Math.max(0.15, Math.cos(latitude * DEG));
  return perPixel;
}
