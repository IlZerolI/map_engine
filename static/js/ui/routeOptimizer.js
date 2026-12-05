/**
 * Multi-Stop Route Optimization
 *
 * Optimizes the order of waypoints using nearest-neighbor
 * heuristic followed by 2-opt local search.
 */

/**
 * Optimize the order of waypoints to minimize total distance.
 * Uses nearest-neighbor heuristic + 2-opt improvement.
 *
 * @param {Array<{lat, lng, name?}>} waypoints - Waypoints to visit
 * @param {Object} start - Starting point {lat, lng}
 * @param {Object} end - Ending point {lat, lng} (optional, defaults to start)
 * @returns {Array<{lat, lng, name?}>} - Optimized waypoint order
 */
export function optimizeWaypoints(waypoints, start, end = null) {
  if (!waypoints || waypoints.length <= 1) return [...(waypoints || [])];

  // Default to starting at the first waypoint so the optimizer can be called
  // with just a list of stops.
  const origin = start || waypoints[0];
  const endpoints = end || origin;
  let route = nearestNeighbor(waypoints, origin);
  route = twoOpt(route, origin, endpoints);
  return route;
}

/**
 * Nearest-neighbor heuristic: start from 'start', always go to nearest unvisited.
 */
function nearestNeighbor(waypoints, start) {
  const unvisited = [...waypoints];
  const route = [];
  let current = start;

  while (unvisited.length > 0) {
    let nearestIdx = 0;
    let nearestDist = Infinity;

    for (let i = 0; i < unvisited.length; i++) {
      const d = haversineKm(current, unvisited[i]);
      if (d < nearestDist) {
        nearestDist = d;
        nearestIdx = i;
      }
    }

    route.push(unvisited[nearestIdx]);
    current = unvisited[nearestIdx];
    unvisited.splice(nearestIdx, 1);
  }

  return route;
}

/**
 * 2-opt improvement: try swapping pairs of edges to reduce total distance.
 */
function twoOpt(route, start, end) {
  if (route.length < 4) return route;

  let improved = true;
  let best = [...route];
  const maxIterations = 100;
  let iteration = 0;

  while (improved && iteration < maxIterations) {
    improved = false;
    iteration++;

    for (let i = 0; i < best.length - 1; i++) {
      for (let j = i + 1; j < best.length; j++) {
        const newRoute = [...best];
        // Reverse segment between i and j
        const segment = newRoute.slice(i, j + 1).reverse();
        newRoute.splice(i, j - i + 1, ...segment);

        if (totalDistance(newRoute, start, end) < totalDistance(best, start, end)) {
          best = newRoute;
          improved = true;
        }
      }
    }
  }

  return best;
}

/**
 * Calculate total distance of a route including start and end.
 */
function totalDistance(route, start, end) {
  if (route.length === 0) return 0;

  let total = haversineKm(start, route[0]);
  for (let i = 0; i < route.length - 1; i++) {
    total += haversineKm(route[i], route[i + 1]);
  }
  if (end) {
    total += haversineKm(route[route.length - 1], end);
  }
  return total;
}

/**
 * Calculate the total distance of an optimized route.
 */
export function routeDistance(waypoints, start, end = null) {
  if (!waypoints || waypoints.length === 0) return 0;
  return totalDistance(waypoints, start || waypoints[0], end);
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
