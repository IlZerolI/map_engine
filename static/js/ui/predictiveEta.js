/**
 * Predictive ETA
 *
 * Estimates arrival time using time-of-day speed profiles
 * and weather-based adjustments.
 */

// Speed profiles by hour of day (fraction of free-flow speed)
const SPEED_PROFILES = {
  driving: {
    // 24-hour profile: [0..23]
    hourly: [0.9, 0.95, 1.0, 1.0, 1.0, 0.95, 0.8, 0.6, 0.5, 0.6, 0.7, 0.75,
             0.75, 0.7, 0.7, 0.65, 0.55, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.9],
  },
  cycling: {
    hourly: [0.95, 0.95, 1.0, 1.0, 1.0, 0.95, 0.9, 0.85, 0.8, 0.85, 0.9, 0.9,
             0.9, 0.85, 0.85, 0.8, 0.75, 0.7, 0.8, 0.85, 0.9, 0.9, 0.95, 0.95],
  },
  walking: {
    hourly: Array(24).fill(1.0),
  },
};

const BASE_SPEEDS_KMH = { driving: 50, cycling: 15, walking: 5 };

/**
 * Get speed factor for a given hour and profile.
 */
export function getSpeedFactor(hour, profile = 'driving') {
  const profileData = SPEED_PROFILES[profile] || SPEED_PROFILES.driving;
  const h = Math.max(0, Math.min(23, Math.floor(hour)));
  return profileData.hourly[h] || 1.0;
}

/**
 * Compute predictive ETA for a route.
 * @param {Array<{lat, lng}>} points - Route polyline
 * @param {string} profile - Travel profile
 * @param {Date} departureTime - Departure time (default: now)
 * @param {Object} options - { weatherFactor: 0.8-1.0 (1.0 = no impact) }
 * @returns {Object} { eta, durationMinutes, segments }
 */
export function computePredictiveEta(points, profile = 'driving', departureTime = new Date(), options = {}) {
  if (!points || points.length < 2) {
    return { eta: departureTime, durationMinutes: 0, segments: [] };
  }

  const weatherFactor = options.weatherFactor || 1.0;
  const baseSpeed = BASE_SPEEDS_KMH[profile] || BASE_SPEEDS_KMH.driving;
  const segments = [];
  let currentTime = new Date(departureTime);
  let totalMinutes = 0;

  for (let i = 1; i < points.length; i++) {
    const distKm = haversineKm(points[i - 1], points[i]);
    const hour = currentTime.getHours();
    const speedFactor = getSpeedFactor(hour, profile);
    const adjustedSpeed = baseSpeed * speedFactor * weatherFactor;
    const segmentMinutes = (distKm / adjustedSpeed) * 60;

    segments.push({
      index: i,
      distanceKm: Math.round(distKm * 100) / 100,
      speedKmh: Math.round(adjustedSpeed * 10) / 10,
      durationMinutes: Math.round(segmentMinutes * 10) / 10,
      hour,
    });

    totalMinutes += segmentMinutes;
    currentTime = new Date(currentTime.getTime() + segmentMinutes * 60 * 1000);
  }

  const eta = new Date(departureTime.getTime() + totalMinutes * 60 * 1000);

  return {
    eta,
    durationMinutes: Math.round(totalMinutes),
    durationHours: Math.round((totalMinutes / 60) * 10) / 10,
    segments,
    departureTime,
  };
}

/**
 * Format ETA for display.
 */
export function formatEta(eta) {
  if (!eta) return '--:--';
  return eta.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
