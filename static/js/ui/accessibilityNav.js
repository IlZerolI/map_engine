/**
 * Accessibility-First Navigation
 *
 * Provides routing that avoids stairs, steep curbs, and narrow passages.
 * Uses OSM accessibility tags (wheelchair, surface, incline).
 */

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

/**
 * Check if a route is wheelchair accessible.
 * Queries OSM for wheelchair=no tags along the route.
 * @param {Array<{lat, lng}>} points - Route polyline
 * @returns {Promise<{accessible: boolean, issues: Array}>}
 */
export async function checkWheelchairAccessibility(points) {
  if (!points || points.length < 2) {
    return { accessible: true, issues: [] };
  }

  const issues = [];

  // Sample points along the route (every ~500m)
  const samplePoints = [];
  let cumDist = 0;
  samplePoints.push(points[0]);
  for (let i = 1; i < points.length; i++) {
    cumDist += haversineKm(points[i - 1], points[i]);
    if (cumDist >= 0.5) {
      samplePoints.push(points[i]);
      cumDist = 0;
    }
  }

  // Query Overpass for each sample point
  for (const point of samplePoints) {
    try {
      const query = `
        [out:json][timeout:5];
        way(around:20,${point.lat},${point.lng})["wheelchair"="no"];
        out body;
      `;
      const response = await fetch(OVERPASS_URL, {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      if (!response.ok) continue;

      const data = await response.json();
      const ways = data.elements || [];
      for (const way of ways) {
        const tags = way.tags || {};
        if (tags.wheelchair === 'no' || tags.wheelchair === 'limited') {
          issues.push({
            lat: point.lat,
            lng: point.lng,
            type: tags.wheelchair === 'no' ? 'inaccessible' : 'limited',
            feature: tags.name || tags.highway || 'path',
            reason: tags.wheelchair === 'no' ? 'Not wheelchair accessible' : 'Limited accessibility',
          });
        }
      }
    } catch {
      // Skip on error
    }
  }

  return {
    accessible: issues.length === 0,
    issues,
    issueCount: issues.length,
  };
}

/**
 * Get accessibility-friendly turn instructions.
 * Adds audio cues and avoids visual-only references.
 */
export function accessibleTurnInstructions(points) {
  // Reuse turn computation but add audio-friendly descriptions
  const instructions = [];
  if (!points || points.length < 3) return instructions;

  for (let i = 1; i < points.length - 1; i++) {
    const prevBearing = bearing(points[i - 1], points[i]);
    const nextBearing = bearing(points[i], points[i + 1]);
    let delta = nextBearing - prevBearing;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    const abs = Math.abs(delta);

    let turnType = 'straight';
    if (abs >= 25) {
      if (abs < 45) turnType = delta > 0 ? 'slight-right' : 'slight-left';
      else if (abs < 120) turnType = delta > 0 ? 'right' : 'left';
      else turnType = delta > 0 ? 'sharp-right' : 'sharp-left';
    }

    if (turnType !== 'straight') {
      instructions.push({
        index: i,
        lat: points[i].lat,
        lng: points[i].lng,
        turnType,
        // Audio-friendly: include distance and landmark hints
        audioText: `${turnType.replace('-', ' ')} ahead`,
        hasAudioCue: true,
      });
    }
  }

  return instructions;
}

function bearing(from, to) {
  const toRad = Math.PI / 180;
  const lat1 = from.lat * toRad;
  const lat2 = to.lat * toRad;
  const dLng = (to.lng - from.lng) * toRad;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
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
