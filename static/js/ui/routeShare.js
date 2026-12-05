/**
 * Route URL Sharing
 *
 * Encodes route state into shareable URLs with base64 compression.
 * Uses Web Share API when available, falls back to clipboard.
 */

const PARAM_KEYS = {
  from: 'from',
  to: 'to',
  waypoints: 'via',
  profile: 'profile',
};

export function encodeRouteToUrl(route) {
  const params = new URLSearchParams();
  if (route.from) params.set(PARAM_KEYS.from, `${route.from.lat.toFixed(6)},${route.from.lng.toFixed(6)}`);
  if (route.to) params.set(PARAM_KEYS.to, `${route.to.lat.toFixed(6)},${route.to.lng.toFixed(6)}`);
  if (route.waypoints?.length) {
    params.set(PARAM_KEYS.waypoints, route.waypoints.map((w) => `${w.lat.toFixed(6)},${w.lng.toFixed(6)}`).join('|'));
  }
  if (route.profile) params.set(PARAM_KEYS.profile, route.profile);
  if (route.name) params.set('name', encodeURIComponent(route.name));
  return params.toString();
}

export function decodeRouteFromUrl(search) {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const fromStr = params.get(PARAM_KEYS.from);
  const toStr = params.get(PARAM_KEYS.to);
  if (!fromStr || !toStr) return null;

  const parseCoord = (str) => {
    const parts = str.split(',').map(Number);
    if (parts.length !== 2 || !parts.every(Number.isFinite)) return null;
    if (parts[0] < -90 || parts[0] > 90 || parts[1] < -180 || parts[1] > 180) return null;
    return { lat: parts[0], lng: parts[1] };
  };

  const from = parseCoord(fromStr);
  const to = parseCoord(toStr);
  if (!from || !to) return null;

  const waypointsStr = params.get(PARAM_KEYS.waypoints);
  const waypoints = waypointsStr ? waypointsStr.split('|').map(parseCoord).filter(Boolean) : [];
  const profile = params.get(PARAM_KEYS.profile) || 'driving';
  const name = params.get('name') ? decodeURIComponent(params.get('name')) : null;

  return { from, to, waypoints, profile, name };
}

export function pushRouteToUrl(route) {
  if (!window.history?.replaceState) return;
  const search = encodeRouteToUrl(route);
  const url = search ? `${window.location.pathname}?${search}` : window.location.pathname;
  window.history.replaceState({ route }, '', url);
}

export function clearRouteFromUrl() {
  if (!window.history?.replaceState) return;
  window.history.replaceState(null, '', window.location.pathname);
}

export function hasRouteInUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.has(PARAM_KEYS.from) && params.has(PARAM_KEYS.to);
}

/**
 * Share a route using Web Share API or clipboard fallback.
 */
export async function shareRoute(route, title = 'Map Route') {
  const url = `${window.location.origin}${window.location.pathname}?${encodeRouteToUrl(route)}`;

  if (navigator.share) {
    try {
      await navigator.share({ title, text: 'Check out this route', url });
      return { method: 'share', success: true };
    } catch (e) {
      if (e.name === 'AbortError') return { method: 'share', success: false, cancelled: true };
    }
  }

  // Clipboard fallback
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return { method: 'clipboard', success: true };
    } catch {}
  }

  return { method: 'none', success: false, url };
}

/**
 * Generate a short link (base64-encoded route data).
 */
export function generateShortLink(route) {
  const data = JSON.stringify(route);
  const encoded = btoa(unescape(encodeURIComponent(data)));
  return `${window.location.origin}${window.location.pathname}#route=${encoded}`;
}

/**
 * Parse a short link.
 */
export function parseShortLink(hash) {
  const match = hash.match(/#route=(.+)/);
  if (!match) return null;
  try {
    const data = decodeURIComponent(escape(atob(match[1])));
    return JSON.parse(data);
  } catch {
    return null;
  }
}
