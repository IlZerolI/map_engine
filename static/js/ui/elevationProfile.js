/**
 * Elevation Profile
 *
 * Fetches elevation data from the Open-Meteo Elevation API
 * and computes grade (slope) warnings along a route.
 */

const ELEVATION_API = 'https://api.open-meteo.com/v1/elevation';
const cache = new Map();
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

/**
 * Fetch elevation data for a list of coordinates.
 * Open-Meteo supports up to 100 coordinates per request.
 * @param {Array<{lat, lng}>} points
 * @returns {Promise<number[]>} Elevation in meters for each point
 */
export async function fetchElevations(points) {
  if (!points || points.length === 0) return [];

  // Check cache
  const cacheKey = points.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('|');
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  const elevations = [];

  // Batch in chunks of 100
  for (let i = 0; i < points.length; i += 100) {
    const chunk = points.slice(i, i + 100);
    const lats = chunk.map((p) => p.lat).join(',');
    const lngs = chunk.map((p) => p.lng).join(',');

    try {
      const url = `${ELEVATION_API}?latitude=${lats}&longitude=${lngs}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error('Elevation API error');
      const data = await response.json();
      const chunkElevs = data.elevation || [];
      elevations.push(...chunkElevs);
    } catch {
      // Fill with null on error
      elevations.push(...new Array(chunk.length).fill(null));
    }
  }

  cache.set(cacheKey, { data: elevations, ts: Date.now() });
  return elevations;
}

/**
 * Compute grade (slope) between consecutive points.
 * @param {Array<{lat, lng}>} points - Route polyline
 * @param {number[]} elevations - Elevation in meters for each point
 * @returns {Array<{index, grade, elevation, warning}>}
 */
export function computeGrades(points, elevations) {
  if (!points || !elevations || points.length < 2) return [];

  const grades = [];
  for (let i = 1; i < points.length; i++) {
    const distKm = haversineKm(points[i - 1], points[i]);
    const distM = distKm * 1000;
    if (distM < 1) {
      grades.push({ index: i, grade: 0, elevation: elevations[i], warning: null });
      continue;
    }

    const elevDiff = (elevations[i] ?? 0) - (elevations[i - 1] ?? 0);
    const grade = (elevDiff / distM) * 100; // percentage

    let warning = null;
    if (Math.abs(grade) > 15) warning = 'Steep grade';
    else if (Math.abs(grade) > 8) warning = 'Moderate grade';

    grades.push({
      index: i,
      grade: Math.round(grade * 10) / 10,
      elevation: elevations[i],
      elevationGain: elevDiff > 0 ? elevDiff : 0,
      warning,
    });
  }

  return grades;
}

/**
 * Get grade summary for a route.
 */
export function gradeSummary(grades) {
  if (!grades || grades.length === 0) {
    return { maxGrade: 0, avgGrade: 0, steepSections: 0, totalElevationGain: 0 };
  }

  const absGrades = grades.map((g) => Math.abs(g.grade));
  const maxGrade = Math.max(...absGrades);
  const avgGrade = absGrades.reduce((a, b) => a + b, 0) / absGrades.length;
  const steepSections = grades.filter((g) => g.warning === 'Steep grade').length;
  const totalElevationGain = grades.reduce((sum, g) => sum + (g.elevationGain || 0), 0);

  return {
    maxGrade: Math.round(maxGrade * 10) / 10,
    avgGrade: Math.round(avgGrade * 10) / 10,
    steepSections,
    totalElevationGain: Math.round(totalElevationGain),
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
