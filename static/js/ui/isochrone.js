/**
 * Isochrone / Reachability Analysis
 *
 * Computes the area reachable from a point within a given time
 * using a grid-based flood fill with speed estimates.
 */

/**
 * Compute an isochrone (reachable area) from a center point.
 * Uses a grid-based flood fill with speed estimates.
 *
 * @param {Object} center - { lat, lng }
 * @param {number} timeMinutes - Travel time in minutes
 * @param {string} profile - 'driving', 'walking', 'cycling'
 * @param {number} resolution - Grid resolution in degrees (default 0.005)
 * @returns {Array<{lat, lng}>} - Polygon vertices of the isochrone boundary
 */
export function computeIsochrone(center, timeMinutes, profile = 'driving', resolution = 0.005) {
  const SPEEDS_KMH = { driving: 50, walking: 5, cycling: 15 };
  const speed = SPEEDS_KMH[profile] || SPEEDS_KMH.driving;
  const maxDistanceKm = (speed * timeMinutes) / 60;

  // Grid-based flood fill
  const centerGrid = {
    x: Math.round(center.lng / resolution),
    y: Math.round(center.lat / resolution),
  };

  const visited = new Set();
  const frontier = [{ x: centerGrid.x, y: centerGrid.y, dist: 0 }];
  const reachable = new Set();
  reachable.add(`${centerGrid.x},${centerGrid.y}`);

  const directions = [
    { dx: 0, dy: -1 }, { dx: 0, dy: 1 },
    { dx: -1, dy: 0 }, { dx: 1, dy: 0 },
    { dx: -1, dy: -1 }, { dx: -1, dy: 1 },
    { dx: 1, dy: -1 }, { dx: 1, dy: 1 },
  ];

  while (frontier.length > 0) {
    const current = frontier.shift();
    const { x, y, dist } = current;

    for (const dir of directions) {
      const nx = x + dir.dx;
      const ny = y + dir.dy;
      const key = `${nx},${ny}`;

      if (visited.has(key) || reachable.has(key)) continue;

      // Compute distance from center to this cell
      const cellLat = ny * resolution;
      const cellLng = nx * resolution;
      const cellDist = haversineKm(center, { lat: cellLat, lng: cellLng });

      if (cellDist <= maxDistanceKm) {
        reachable.add(key);
        frontier.push({ x: nx, y: ny, dist: cellDist });
      }
      visited.add(key);
    }
  }

  // Convert reachable grid cells to polygon boundary
  // Use a simple approach: find the outer boundary cells
  const boundaryCells = [];
  for (const key of reachable) {
    const [x, y] = key.split(',').map(Number);
    // Check if any neighbor is not reachable (boundary)
    let isBoundary = false;
    for (const dir of directions) {
      const nKey = `${x + dir.dx},${y + dir.dy}`;
      if (!reachable.has(nKey)) {
        isBoundary = true;
        break;
      }
    }
    if (isBoundary) {
      boundaryCells.push({ lat: y * resolution, lng: x * resolution });
    }
  }

  // Sort boundary cells by angle from center for polygon
  boundaryCells.sort((a, b) => {
    const angleA = Math.atan2(a.lat - center.lat, a.lng - center.lng);
    const angleB = Math.atan2(b.lat - center.lat, b.lng - center.lng);
    return angleA - angleB;
  });

  return boundaryCells;
}

/**
 * Convert isochrone boundary to GeoJSON polygon.
 */
export function isochroneToGeoJSON(boundary, center) {
  if (!boundary || boundary.length < 3) return null;

  const coords = boundary.map((p) => [p.lng, p.lat]);
  coords.push(coords[0]); // close the polygon

  return {
    type: 'Feature',
    properties: { center: [center.lng, center.lat] },
    geometry: {
      type: 'Polygon',
      coordinates: [coords],
    },
  };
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
