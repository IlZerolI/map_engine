/**
 * Route planner: geocoding, real road routing via OSRM, bidirectional A*
 * pathfinding fallback, and the on-map polyline.
 *
 * Follows the repo convention: a factory that returns a teardown function,
 * so callers can `defer(() => destroyRoutePlanner())`.
 */

/** OSRM profiles the backend proxy allows. Mirrored, not authoritative. */
const ROUTE_PROFILES = ['driving', 'walking', 'cycling'];

/** Assumed average speed per profile, in km/h, for the fallback estimate. */
const FALLBACK_SPEED_KMH = { driving: 80, walking: 5, cycling: 18 };

/** Matches "30.2672, -97.7431" so a user can paste raw coordinates. */
const COORD_PAIR = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

/** How long the geocoder/router get before we give up and fall back. */
const REQUEST_TIMEOUT_MS = 20000;

/**
 * Haversine distance in km. Used for the A* heuristic and to report how
 * much longer the road route is than the crow-flies distance.
 */
export function haversineKm(a, b) {
  const R = 6371.0088;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dPhi = p2 - p1;
  const dLambda = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dPhi / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLambda / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Bidirectional A* pathfinding on a discrete geographic grid.
 *
 * This is a grid-based A* that works on lat/lng coordinates. It's used as
 * a fallback when OSRM routing is unavailable. The grid resolution determines
 * the granularity of the path.
 *
 * @param {Object} options
 * @param {Object} options.start - {lat, lng} start coordinate
 * @param {Object} options.goal - {lat, lng} goal coordinate
 * @param {number} [options.resolution=0.005] - Grid resolution in degrees (~500m)
 * @param {number} [options.maxIterations=1000] - Maximum iterations
 * @returns {Array<Object>} - Path as [{lat, lng}, ...] or null if no path found
 */
export function aStarBidirectional({ start, goal, resolution, maxIterations }) {
  // Adaptive resolution: coarser for longer distances to keep iterations bounded
  const distanceKm = haversineKm(start, goal);
  if (!resolution) {
    if (distanceKm < 1) resolution = 0.001;       // ~100m cells for very short
    else if (distanceKm < 10) resolution = 0.005;  // ~500m cells
    else if (distanceKm < 50) resolution = 0.01;   // ~1km cells
    else if (distanceKm < 200) resolution = 0.05;  // ~5km cells
    else resolution = 0.1;                         // ~10km cells for long hauls
  }
  if (!maxIterations) {
    maxIterations = Math.min(2000, Math.max(500, Math.ceil(distanceKm / (resolution * 111)) * 4));
  }

  // Convert lat/lng to grid coordinates
  const startGrid = { x: Math.round(start.lng / resolution), y: Math.round(start.lat / resolution) };
  const goalGrid = { x: Math.round(goal.lng / resolution), y: Math.round(goal.lat / resolution) };

  // Heuristic: haversine distance in km
  const heuristic = (a, b) => haversineKm(a, b);

  // Convert grid to coordinate
  const gridToCoord = (gx, gy) => ({
    lat: gy * resolution,
    lng: gx * resolution,
  });

  // Get neighbors (8-directional: N, S, E, W, NE, NW, SE, SW) for smoother paths
  const getNeighbors = (x, y) => [
    { x, y: y - 1 },
    { x, y: y + 1 },
    { x: x - 1, y },
    { x: x + 1, y },
    { x: x - 1, y: y - 1 },
    { x: x - 1, y: y + 1 },
    { x: x + 1, y: y - 1 },
    { x: x + 1, y: y + 1 },
  ];

  // Forward search from start
  const openForward = [{ x: startGrid.x, y: startGrid.y, g: 0, f: heuristic(start, goal), parent: null }];
  const closedForward = new Set();
  const cameFromForward = new Map();

  // Backward search from goal
  const openBackward = [{ x: goalGrid.x, y: goalGrid.y, g: 0, f: heuristic(goal, start), parent: null }];
  const closedBackward = new Set();
  const cameFromBackward = new Map();

  let meetPoint = null;

  for (let iter = 0; iter < maxIterations; iter++) {
    // Forward expansion
    if (openForward.length > 0) {
      openForward.sort((a, b) => a.f - b.f);
      const current = openForward.shift();
      const currentKey = `${current.x},${current.y}`;

      if (!closedForward.has(currentKey)) {
        closedForward.add(currentKey);
        cameFromForward.set(currentKey, current.parent);

        // Check if we met the backward search
        if (closedBackward.has(currentKey)) {
          meetPoint = currentKey;
          break;
        }

        const neighbors = getNeighbors(current.x, current.y);
        for (const neighbor of neighbors) {
          const neighborKey = `${neighbor.x},${neighbor.y}`;
          if (closedForward.has(neighborKey)) continue;

          const neighborCoord = gridToCoord(neighbor.x, neighbor.y);
          const currentCoord = gridToCoord(current.x, current.y);
          const tentativeG = current.g + haversineKm(currentCoord, neighborCoord);

          const existing = openForward.find(n => n.x === neighbor.x && n.y === neighbor.y);
          if (!existing || tentativeG < existing.g) {
            const newF = tentativeG + heuristic(neighborCoord, goal);
            if (existing) {
              existing.g = tentativeG;
              existing.f = newF;
              existing.parent = currentKey;
            } else {
              openForward.push({ x: neighbor.x, y: neighbor.y, g: tentativeG, f: newF, parent: currentKey });
            }
          }
        }
      }
    }

    // Backward expansion
    if (openBackward.length > 0) {
      openBackward.sort((a, b) => a.f - b.f);
      const current = openBackward.shift();
      const currentKey = `${current.x},${current.y}`;

      if (!closedBackward.has(currentKey)) {
        closedBackward.add(currentKey);
        cameFromBackward.set(currentKey, current.parent);

        // Check if we met the forward search
        if (closedForward.has(currentKey)) {
          meetPoint = currentKey;
          break;
        }

        const neighbors = getNeighbors(current.x, current.y);
        for (const neighbor of neighbors) {
          const neighborKey = `${neighbor.x},${neighbor.y}`;
          if (closedBackward.has(neighborKey)) continue;

          const neighborCoord = gridToCoord(neighbor.x, neighbor.y);
          const currentCoord = gridToCoord(current.x, current.y);
          const tentativeG = current.g + haversineKm(currentCoord, neighborCoord);

          const existing = openBackward.find(n => n.x === neighbor.x && n.y === neighbor.y);
          if (!existing || tentativeG < existing.g) {
            const newF = tentativeG + heuristic(neighborCoord, start);
            if (existing) {
              existing.g = tentativeG;
              existing.f = newF;
              existing.parent = currentKey;
            } else {
              openBackward.push({ x: neighbor.x, y: neighbor.y, g: tentativeG, f: newF, parent: currentKey });
            }
          }
        }
      }
    }

    if (meetPoint) break;
  }

  if (!meetPoint) return null;

  // Reconstruct path from start to goal through meeting point
  const forwardPath = [];
  let current = meetPoint;
  while (current && current !== `${startGrid.x},${startGrid.y}`) {
    const [x, y] = current.split(',').map(Number);
    forwardPath.unshift(gridToCoord(x, y));
    const parent = cameFromForward.get(current);
    if (!parent) break;
    current = parent;
  }
  forwardPath.unshift({ lat: start.lat, lng: start.lng });

  const backwardPath = [];
  current = meetPoint;
  while (current && current !== `${goalGrid.x},${goalGrid.y}`) {
    const [x, y] = current.split(',').map(Number);
    backwardPath.push(gridToCoord(x, y));
    const parent = cameFromBackward.get(current);
    if (!parent) break;
    current = parent;
  }
  if (current === `${goalGrid.x},${goalGrid.y}`) {
    backwardPath.push({ lat: goal.lat, lng: goal.lng });
  }

  // Combine paths
  const fullPath = [...forwardPath, ...backwardPath.slice(1)];
  return fullPath.length >= 2 ? fullPath : null;
}

/**
 * Great-circle path interpolation (slerp on unit sphere).
 * Fallback when routing services are unavailable.
 */
export function greatCirclePath(from, to, steps = 64) {
  const toRad = Math.PI / 180;
  const lat1 = from.lat * toRad;
  const lon1 = from.lng * toRad;
  const lat2 = to.lat * toRad;
  const lon2 = to.lng * toRad;

  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2,
      ),
    );

  // Coincident points: the slerp is undefined, so just return the endpoints.
  if (d < 1e-9) return [{ ...from }, { ...to }];

  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const A = Math.sin((1 - t) * d) / Math.sin(d);
    const B = Math.sin(t * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    points.push({
      lat: Math.atan2(z, Math.sqrt(x * x + y * y)) / toRad,
      lng: Math.atan2(y, x) / toRad,
    });
  }
  return points;
}

/** "1 h 24 min" / "48 min" / "32 s". */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--';
  const total = Math.round(seconds);
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

/** Fetch with a hard timeout. */
async function fetchWithTimeout(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response
        .json()
        .then((body) => body?.detail)
        .catch(() => null);
      throw new Error(detail || `${response.status} ${response.statusText}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Resolve a free-text place name to coordinates. */
export async function geocode(query, signal) {
  const text = query.trim();
  if (!text) return null;

  const literal = text.match(COORD_PAIR);
  if (literal) {
    const lat = parseFloat(literal[1]);
    const lng = parseFloat(literal[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng, label: `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
    }
    return null;
  }

  const results = await fetchWithTimeout(
    `/api/geocode?q=${encodeURIComponent(text)}&limit=1`,
    { signal },
  );
  const hit = Array.isArray(results) ? results[0] : null;
  if (!hit) return null;
  return {
    lat: hit.lat,
    lng: hit.lon,
    label: hit.shortName || hit.name || text,
  };
}

/** Ask the backend for a road route. */
export async function fetchRoute(from, to, profile = 'driving', signal) {
  const params = new URLSearchParams({
    from_lat: String(from.lat),
    from_lon: String(from.lng),
    to_lat: String(to.lat),
    to_lon: String(to.lng),
    profile: ROUTE_PROFILES.includes(profile) ? profile : 'driving',
  });
  const data = await fetchWithTimeout(`/api/route?${params}`, { signal });
  if (!Array.isArray(data.points) || data.points.length < 2) {
    throw new Error('Routing service returned no geometry');
  }
  return data;
}

/** Build a route, falling back to the great-circle line if OSRM is down. */
export async function planRoute(from, to, profile = 'driving', signal) {
  try {
    return await fetchRoute(from, to, profile, signal);
  } catch (error) {
    // Offline, rate-limited, or no road connection.
    const speed = FALLBACK_SPEED_KMH[profile] || FALLBACK_SPEED_KMH.driving;
    const distance = haversineKm(from, to);
    return {
      points: greatCirclePath(from, to),
      distance,
      duration: (distance / speed) * 3600,
      source: 'fallback',
      straightLine: distance,
      warning:
        error?.name === 'AbortError'
          ? 'Routing service timed out — showing a direct line.'
          : 'No road route available — showing a direct line.',
      cause: error,
    };
  }
}

/** Build a route using bidirectional A* with fallback. */
export async function planRouteAStar(from, to, profile = 'driving', signal) {
  try {
    // First try the road routing service
        const roadRoute = await fetchRoute(from, to, profile, signal);
    // Pre-fetch map tiles along the route for offline navigation
    try {
      const { prefetchRouteTiles } = await import('../core/tilePrefetch.js');
      prefetchRouteTiles(roadRoute.points);
    } catch (e) {
      // Non-critical: tile prefetch is best-effort
    }
    return {
      points: roadRoute.points,
      distance: roadRoute.distance,
      duration: roadRoute.duration,
      source: 'osrm',
      straightLine: haversineKm(from, to),
      warning: null,
    };

  } catch (error) {
    // Fall back to bidirectional A* pathfinding (only for short distances where
    // a grid-based path is more useful than a straight line)
    const distanceKm = haversineKm(from, to);
    if (distanceKm <= 50) {
      try {
        const astarPath = aStarBidirectional({ start: from, goal: to });

                  if (astarPath && astarPath.length >= 2) {
          // Pre-fetch tiles along A* path too
          try {
            const { prefetchRouteTiles } = await import('../core/tilePrefetch.js');
            prefetchRouteTiles(astarPath);
          } catch (e) { /* best-effort */ }
          const distance = astarPath.reduce((sum, point, i) => {
            if (i === 0) return 0;
            return sum + haversineKm(astarPath[i - 1], point);
          }, 0);

          return {
            points: astarPath,
            distance,
            duration: (distance / (FALLBACK_SPEED_KMH[profile] || FALLBACK_SPEED_KMH.driving)) * 3600,
            source: 'astar-fallback',
            straightLine: haversineKm(from, to),
            warning:
              error?.name === 'AbortError'
                ? 'Routing service timed out � showing A* path.'
                : 'No road route available � showing A* path.',
            cause: error,
          };
        }
      } catch (astarError) {
        console.warn('[RoutePlanner] A* fallback failed:', astarError);
      }
    }

    // Final fallback: great-circle line
    const distance = haversineKm(from, to);
    return {
      points: greatCirclePath(from, to),
      distance,
      duration: (distance / (FALLBACK_SPEED_KMH[profile] || FALLBACK_SPEED_KMH.driving)) * 3600,
      source: 'fallback',
      straightLine: distance,
      warning:
        error?.name === 'AbortError'
          ? 'Routing service timed out � showing a direct line.'
          : 'No road route available � showing a direct line.',
      cause: error,
    };
  }
}

/** Build the route planner UI against a Cesium viewer. */
export function createRoutePlanner({
  viewer,
  document: doc = globalThis.document,
  profile = 'driving',
} = {}) {
  const Cesium = globalThis.Cesium;
  const el = (id) => doc?.getElementById(id) ?? null;

  const fromInput = el('route-from');
  const toInput = el('route-to');
  const searchBtn = el('route-find');
  const clearBtn = el('route-clear');
  const swapBtn = el('route-swap');
  const shareBtn = el('share-location-btn');
  const statusEl = el('route-status');
  const resultDiv = el('route-info');
  const distanceEl = el('route-distance');
  const durationEl = el('route-duration');
  const stepsEl = el('route-steps');

  // Single in-flight request: starting a second search aborts the first
  let inFlight = null;
  let routeEntity = null;
  const markerEntities = [];
  const listeners = [];
  let currentProfile = ROUTE_PROFILES.includes(profile) ? profile : 'driving';
  let cameraFollow = false;

  const on = (target, type, handler, opts) => {
    if (!target) return;
    target.addEventListener(type, handler, opts);
    listeners.push(() => target.removeEventListener(type, handler, opts));
  };

  function setStatus(text, tone = 'info') {
    if (!statusEl) return;
    const line = statusEl.querySelector('.route-status-text') ?? statusEl;
    line.textContent = text;
    statusEl.dataset.tone = tone;
  }

  function clearEntities() {
    if (routeEntity && viewer) {
      viewer.entities.remove(routeEntity);
      routeEntity = null;
    }
    if (viewer) {
      markerEntities.forEach((entity) => viewer.entities.remove(entity));
    }
    markerEntities.length = 0;
  }

  function drawRoute(route) {
    if (!viewer) return;
    const positions = route.points.map((p) => Cesium.Cartesian3.fromDegrees(p.lng, p.lat));

    routeEntity = viewer.entities.add({
      id: 'route-planner-path',
      polyline: {
        positions,
        width: 5,
        material: Cesium.Color.fromCssColorString(
          route.source === 'fallback' ? '#ffb27a' : '#ff8a3d',
        ),
        clampToGround: true,
      },
    });

    const marker = (coord, text, color) => {
      const entity = viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(coord.lng, coord.lat),
        point: {
          pixelSize: 12,
          color: Cesium.Color.fromCssColorString(color),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text,
          font: '600 13px Inter, system-ui, sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(0, -22),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      markerEntities.push(entity);
      return entity;
    };

    marker(route.from, 'START', '#00c853');
    marker(route.to, 'END', '#ff5252');
  }

  function showResult(route) {
    if (distanceEl) distanceEl.textContent = `${route.distance.toFixed(1)} km`;
    if (durationEl) durationEl.textContent = formatDuration(route.duration);
    if (stepsEl) {
      stepsEl.textContent = route.source === 'osrm' ? `${route.points.length}` : 'A*';
    }
    resultDiv?.classList.remove('hidden');
  }

  function flyToRoute(route) {
    if (!viewer) return;
    const from = Cesium.Cartesian3.fromDegrees(route.from.lng, route.from.lat);
    const to = Cesium.Cartesian3.fromDegrees(route.to.lng, route.to.lat);
    cameraFollow = true;
    viewer.camera.flyToBoundingSphere(
      Cesium.BoundingSphere.fromPoints([from, to]),
      {
        duration: 2.0,
        offset: new Cesium.HeadingPitchRange(0, -Cesium.Math.PI_OVER_TWO, 0),
      },
    );
  }

  async function resolveInput(input, label) {
    const value = input?.value?.trim() ?? '';
    if (!value) {
      setStatus(`Enter a ${label} location.`, 'warn');
      return null;
    }
    const result = await geocode(value, inFlight?.signal);
    if (!result) {
      setStatus(`Could not find "${value}". Try a city, address or "lat, lng".`, 'error');
      return null;
    }
    return result;
  }

  async function search() {
    const from = await resolveInput(fromInput, 'start');
    if (!from) return;
    const to = await resolveInput(toInput, 'destination');
    if (!to) return;

    // Abort any search still running
    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;

    setStatus('Routing…', 'busy');
    searchBtn?.setAttribute('disabled', '');

    try {
      const route = await planRouteAStar(from, to, currentProfile, controller.signal);
      if (controller.signal.aborted) return;

      clearEntities();
      drawRoute({ ...route, from, to });
      showResult({ ...route, from, to });
      flyToRoute({ ...route, from, to });

      if (route.warning) {
        setStatus(route.warning, 'warn');
      } else {
        const detour =
          route.straightLine > 1
            ? Math.round((route.distance / route.straightLine - 1) * 100)
            : 0;
        setStatus(
          detour > 25
            ? `Driving route — ${detour}% longer than the direct line.`
            : `Route found via ${currentProfile}.`,
          'info',
        );
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('[RoutePlanner] search failed:', error);
      setStatus(error?.message || 'Could not calculate a route.', 'error');
    } finally {
      if (inFlight === controller) {
        inFlight = null;
        searchBtn?.removeAttribute('disabled');
      }
    }
  }

  function clear() {
    inFlight?.abort();
    inFlight = null;
    clearEntities();
    if (fromInput) fromInput.value = '';
    if (toInput) toInput.value = '';
    resultDiv?.classList.add('hidden');
    setStatus('Enter two locations to find a route', 'info');
  }

  function swap() {
    if (!fromInput || !toInput) return;
    const tmp = fromInput.value;
    fromInput.value = toInput.value;
    toInput.value = tmp;
  }

  function shareLocation() {
    if (!navigator.geolocation) {
      setStatus('This browser does not expose geolocation.', 'error');
      return;
    }
    setStatus('Requesting your location…', 'busy');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const text = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
        if (fromInput) fromInput.value = text;

        if (viewer) {
          clearEntities();
          const marker = viewer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(lng, lat),
            point: {
              pixelSize: 14,
              color: Cesium.Color.fromCssColorString('#00d4ff'),
              outlineColor: Cesium.Color.WHITE,
              outlineWidth: 2,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
            label: {
              text: 'YOUR LOCATION',
              font: '600 12px Inter, system-ui, sans-serif',
              fillColor: Cesium.Color.WHITE,
              outlineColor: Cesium.Color.BLACK,
              outlineWidth: 3,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new Cesium.Cartesian2(0, -26),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          });
          markerEntities.push(marker);
          cameraFollow = false;
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(lng, lat, 250000),
            duration: 2.0,
          });
        }
        setStatus(`Start set to your location (${text}).`, 'info');
      },
      (error) => {
        console.warn('[RoutePlanner] geolocation failed:', error);
        setStatus(`Could not get your location: ${error.message}`, 'error');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }

  on(searchBtn, 'click', search);
  on(clearBtn, 'click', clear);
  on(swapBtn, 'click', swap);
  on(shareBtn, 'click', shareLocation);

  // Enter in either field is the primary "find route" gesture.
  on(fromInput, 'keydown', (e) => {
    if (e.key === 'Enter') search();
  });
  on(toInput, 'keydown', (e) => {
    if (e.key === 'Enter') search();
  });

  // Any manual camera input cancels the fly-to so the user is not fighting it.
  const cancelFollow = () => {
    cameraFollow = false;
  };
  viewer?.canvas?.addEventListener('pointerdown', cancelFollow, { passive: true });
  viewer?.canvas?.addEventListener('wheel', cancelFollow, { passive: true });

  return {
    async plan(from, to) {
      if (fromInput) fromInput.value = from;
      if (toInput) toInput.value = to;
      await search();
    },
    clear,
    swap,
    getProfile: () => currentProfile,
    setProfile(next) {
      currentProfile = ROUTE_PROFILES.includes(next) ? next : 'driving';
    },
    isFollowingCamera: () => cameraFollow,
    destroy() {
      inFlight?.abort();
      inFlight = null;
      clearEntities();
      listeners.forEach((off) => off());
      listeners.length = 0;
    },
  };
}

export default createRoutePlanner;