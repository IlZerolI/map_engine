/**
 * Traffic Overlay
 *
 * Fetches traffic congestion data from open sources and provides
 * a rendering interface for the map. Uses TomTom Traffic API free tier
 * as primary source, falls back to OSM-based heuristics.
 */

const TOMTOM_TRAFFIC_URL = 'https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json';
const cache = new Map();
const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

/**
 * Traffic level classification.
 */
export const TRAFFIC_LEVELS = {
  free: { color: '#22c55e', label: 'Free flow', speedFactor: 1.0 },
  light: { color: '#84cc16', label: 'Light', speedFactor: 0.8 },
  moderate: { color: '#eab308', label: 'Moderate', speedFactor: 0.6 },
  heavy: { color: '#f97316', label: 'Heavy', speedFactor: 0.4 },
  severe: { color: '#ef4444', label: 'Severe', speedFactor: 0.2 },
};

/**
 * Classify traffic level from speed ratio.
 */
export function classifyTraffic(currentSpeed, freeFlowSpeed) {
  if (!freeFlowSpeed || freeFlowSpeed <= 0) return 'free';
  const ratio = currentSpeed / freeFlowSpeed;
  if (ratio >= 0.8) return 'free';
  if (ratio >= 0.6) return 'light';
  if (ratio >= 0.4) return 'moderate';
  if (ratio >= 0.2) return 'heavy';
  return 'severe';
}

/**
 * Fetch traffic flow data for a point.
 * @param {number} lat
 * @param {number} lng
 * @param {string} apiKey - TomTom API key (optional)
 * @returns {Promise<Object|null>}
 */
export async function fetchTrafficFlow(lat, lng, apiKey = '') {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  if (apiKey) {
    try {
      const url = `${TOMTOM_TRAFFIC_URL}?point=${lat},${lng}&unit=KMPH&key=${apiKey}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        const flow = data.flowSegmentData;
        if (flow) {
          const level = classifyTraffic(flow.currentSpeed, flow.freeFlowSpeed);
          const result = {
            currentSpeed: flow.currentSpeed,
            freeFlowSpeed: flow.freeFlowSpeed,
            level,
            ...TRAFFIC_LEVELS[level],
            road: flow.roadName || 'Unknown',
          };
          cache.set(key, { data: result, ts: Date.now() });
          return result;
        }
      }
    } catch {
      // Fall through to heuristic
    }
  }

  // Fallback: heuristic based on time of day
  const hour = new Date().getHours();
  let level = 'free';
  if ((hour >= 7 && hour <= 9) || (hour >= 16 && hour <= 19)) {
    level = 'moderate';
  }
  if (hour >= 8 && hour <= 9) level = 'heavy';

  const result = {
    currentSpeed: null,
    freeFlowSpeed: null,
    level,
    ...TRAFFIC_LEVELS[level],
    road: 'Estimated',
    estimated: true,
  };
  cache.set(key, { data: result, ts: Date.now() });
  return result;
}

/**
 * Get traffic color for a level.
 */
export function trafficColor(level) {
  return TRAFFIC_LEVELS[level]?.color || TRAFFIC_LEVELS.free.color;
}
