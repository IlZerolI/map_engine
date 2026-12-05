const Cesium = globalThis.Cesium;

/** Points of Interest per city.
 * Each city has 5 POIs; the first is the default fly-to landmark.
 *
 * Field reference:
 *   alt     — RANGE (distance from target in meters), NOT absolute altitude
 *   heading — optimal camera heading in degrees (0=N, 90=E, 180=S, 270=W)
 *   pitch   — camera tilt in degrees (negative = looking down)
 *   buildingHeight — estimated height of landmark center above ground (meters)
 *   buildingBounds — optional 3D building footprint {height, width, depth}
 */
export const CITY_POIS = {
  austin: {
    name: 'Austin',
    groundElevation: 150, // meters above WGS84 ellipsoid
    viewBounds: { southwest: { lat: 30.10, lng: -97.95 }, northeast: { lat: 30.52, lng: -97.55 } },
    pois: [
      { name: 'Texas State Capitol', lat: 30.2747, lon: -97.7403, alt: 550, pitch: -28, heading: 180, buildingHeight: 35 },
      { name: 'Frost Bank Tower', lat: 30.2674, lon: -97.7434, alt: 550, pitch: -22, heading: 30, buildingHeight: 80 },
      { name: 'Pennybacker Bridge', lat: 30.3451, lon: -97.7951, alt: 500, pitch: -25, heading: 90, buildingHeight: 40 },
      { name: 'The Jenga Tower', lat: 30.2642, lon: -97.7500, alt: 500, pitch: -18, heading: 45, buildingHeight: 60 },
      { name: 'UT Tower', lat: 30.2862, lon: -97.7394, alt: 500, pitch: -22, heading: 180, buildingHeight: 50 },
    ],
  },
  sf: {
    name: 'San Francisco',
    groundElevation: 15,
    viewBounds: { southwest: { lat: 37.70, lng: -122.53 }, northeast: { lat: 37.84, lng: -122.35 } },
    pois: [
      { name: 'Golden Gate Bridge', lat: 37.8199, lon: -122.4783, alt: 1400, pitch: -20, heading: 45, buildingHeight: 100 },
      { name: 'Transamerica Pyramid', lat: 37.7952, lon: -122.4028, alt: 500, pitch: -25, heading: 30, buildingHeight: 85 },
      { name: 'Salesforce Tower', lat: 37.7897, lon: -122.3972, alt: 680, pitch: -25, heading: 330, buildingHeight: 100 },
      { name: 'Alcatraz Island', lat: 37.8267, lon: -122.4230, alt: 800, pitch: -30, heading: 0, buildingHeight: 20 },
      { name: 'Coit Tower', lat: 37.8024, lon: -122.4058, alt: 420, pitch: -30, heading: 45, buildingHeight: 30 },
    ],
  },
  nyc: {
    name: 'New York',
    groundElevation: 10,
    viewBounds: { southwest: { lat: 40.477, lng: -74.259 }, northeast: { lat: 40.918, lng: -73.700 } },
    pois: [
      { name: 'Statue of Liberty', lat: 40.6892, lon: -74.0445, alt: 450, pitch: -25, heading: 315, buildingHeight: 45 },
      {
        name: 'Empire State Building',
        lat: 40.7484,
        lon: -73.9857,
        alt: 850,
        pitch: -12,
        heading: 30,
        buildingHeight: 130,
        buildingBounds: { height: 443, width: 130, depth: 75 },
      },
      { name: 'One World Trade Center', lat: 40.7127, lon: -74.0134, alt: 850, pitch: -25, heading: 0, buildingHeight: 170 },
      { name: 'Brooklyn Bridge', lat: 40.7061, lon: -73.9969, alt: 850, pitch: -25, heading: 45, buildingHeight: 40 },
      { name: 'Chrysler Building', lat: 40.7516, lon: -73.9755, alt: 700, pitch: -20, heading: 225, buildingHeight: 100 },
    ],
  },
  tokyo: {
    name: 'Tokyo',
    groundElevation: 40,
    viewBounds: { southwest: { lat: 35.52, lng: 139.55 }, northeast: { lat: 35.90, lng: 139.92 } },
    pois: [
      { name: 'Tokyo Tower', lat: 35.6586, lon: 139.7454, alt: 850, pitch: -25, heading: 0, buildingHeight: 110 },
      { name: 'Tokyo Skytree', lat: 35.7101, lon: 139.8107, alt: 900, pitch: -25, heading: 30, buildingHeight: 200 },
      { name: 'Imperial Palace', lat: 35.6852, lon: 139.7528, alt: 900, pitch: -35, heading: 0, buildingHeight: 20 },
      { name: 'Senso-ji Temple', lat: 35.7148, lon: 139.7967, alt: 400, pitch: -30, heading: 180, buildingHeight: 25 },
      { name: 'Mode Gakuen Cocoon Tower', lat: 35.6929, lon: 139.6925, alt: 350, pitch: -20, heading: 30, buildingHeight: 70 },
    ],
  },
  london: {
    name: 'London',
    groundElevation: 15,
    viewBounds: { southwest: { lat: 51.28, lng: -0.51 }, northeast: { lat: 51.70, lng: 0.33 } },
    pois: [
      { name: 'Tower Bridge', lat: 51.5055, lon: -0.0754, alt: 400, pitch: -25, heading: 270, buildingHeight: 65 },
      { name: 'The Shard', lat: 51.5045, lon: -0.0865, alt: 850, pitch: -20, heading: 0, buildingHeight: 100 },
      { name: 'Big Ben / Parliament', lat: 51.5007, lon: -0.1246, alt: 600, pitch: -25, heading: 180, buildingHeight: 50 },
      { name: "St. Paul's Cathedral", lat: 51.5138, lon: -0.0984, alt: 400, pitch: -30, heading: 270, buildingHeight: 55 },
      { name: 'The Gherkin', lat: 51.5145, lon: -0.0803, alt: 350, pitch: -20, heading: 30, buildingHeight: 60 },
    ],
  },
  paris: {
    name: 'Paris',
    groundElevation: 35,
    viewBounds: { southwest: { lat: 48.815, lng: 2.224 }, northeast: { lat: 48.902, lng: 2.470 } },
    pois: [
      { name: 'Eiffel Tower', lat: 48.8584, lon: 2.2945, alt: 750, pitch: -25, heading: 315, buildingHeight: 150 },
      { name: 'Arc de Triomphe', lat: 48.8738, lon: 2.2950, alt: 400, pitch: -28, heading: 45, buildingHeight: 25 },
      { name: 'Notre-Dame', lat: 48.8530, lon: 2.3499, alt: 400, pitch: -25, heading: 225, buildingHeight: 35 },
      { name: 'Sacré-Cœur', lat: 48.8867, lon: 2.3431, alt: 400, pitch: -30, heading: 180, buildingHeight: 40 },
      { name: 'Louvre Pyramid', lat: 48.8606, lon: 2.3376, alt: 500, pitch: -35, heading: 0, buildingHeight: 10 },
    ],
  },
  dubai: {
    name: 'Dubai',
    groundElevation: 5,
    viewBounds: { southwest: { lat: 24.95, lng: 54.90 }, northeast: { lat: 25.35, lng: 55.55 } },
    pois: [
      { name: 'Burj Khalifa', lat: 25.1972, lon: 55.2744, alt: 600, pitch: -20, heading: 200, buildingHeight: 270 },
      { name: 'Burj Al Arab', lat: 25.1412, lon: 55.1853, alt: 500, pitch: -25, heading: 90, buildingHeight: 100 },
      { name: 'Palm Jumeirah', lat: 25.1124, lon: 55.1390, alt: 1200, pitch: -40, heading: 0, buildingHeight: 20 },
      { name: 'Dubai Frame', lat: 25.2350, lon: 55.3003, alt: 400, pitch: -25, heading: 270, buildingHeight: 75 },
      { name: 'Museum of the Future', lat: 25.2197, lon: 55.2806, alt: 350, pitch: -20, heading: 30, buildingHeight: 35 },
    ],
  },
  dc: {
    name: 'Washington DC',
    groundElevation: 10,
    viewBounds: { southwest: { lat: 38.79, lng: -77.12 }, northeast: { lat: 38.995, lng: -76.91 } },
    pois: [
      { name: 'US Capitol', lat: 38.8897, lon: -77.0091, alt: 550, pitch: -25, heading: 270, buildingHeight: 45 },
      { name: 'Washington Monument', lat: 38.8895, lon: -77.0353, alt: 500, pitch: -30, heading: 0, buildingHeight: 85 },
      { name: 'Lincoln Memorial', lat: 38.8893, lon: -77.0502, alt: 400, pitch: -25, heading: 90, buildingHeight: 20 },
      { name: 'Pentagon', lat: 38.8711, lon: -77.0559, alt: 800, pitch: -40, heading: 0, buildingHeight: 20 },
      { name: 'Jefferson Memorial', lat: 38.8814, lon: -77.0365, alt: 400, pitch: -30, heading: 0, buildingHeight: 25 },
    ],
  },
  sydney: {
    name: 'Sydney',
    groundElevation: 25,
    viewBounds: { southwest: { lat: -33.89, lng: 151.10 }, northeast: { lat: -33.70, lng: 151.30 } },
    pois: [
      { name: 'Sydney Opera House', lat: -33.8568, lon: 151.2153, alt: 60, pitch: -30, heading: 0, buildingHeight: 65 },
      { name: 'Sydney Harbour Bridge', lat: -33.8485, lon: 151.2124, alt: 80, pitch: -20, heading: 45, buildingHeight: 50 },
      { name: 'Sydney Tower Eye', lat: -33.8733, lon: 151.2066, alt: 250, pitch: -25, heading: 30, buildingHeight: 100 },
      { name: 'Royal Botanic Garden', lat: -33.8688, lon: 151.2093, alt: 30, pitch: -30, heading: 180, buildingHeight: 15 },
      { name: 'St. Mary\'s Cathedral', lat: -33.8706, lon: 151.2095, alt: 80, pitch: -25, heading: 0, buildingHeight: 55 },
    ],
  },
  rio: {
    name: 'Rio de Janeiro',
    groundElevation: 10,
    viewBounds: { southwest: { lat: -23.02, lng: -43.50 }, northeast: { lat: -22.85, lng: -43.20 } },
    pois: [
      { name: 'Christ the Redeemer', lat: -22.9519, lon: -43.2105, alt: 700, pitch: -30, heading: 90, buildingHeight: 38 },
      { name: 'Sugarloaf Mountain', lat: -22.9718, lon: -43.1844, alt: 500, pitch: -20, heading: 0, buildingHeight: 30 },
      { name: 'Maracanã Stadium', lat: -22.9772, lon: -43.2153, alt: 20, pitch: -25, heading: 45, buildingHeight: 30 },
      { name: 'Lapa Arches', lat: -22.9083, lon: -43.2047, alt: 30, pitch: -30, heading: 270, buildingHeight: 20 },
      { name: 'Botanical Garden', lat: -22.9464, lon: -43.2055, alt: 35, pitch: -30, heading: 180, buildingHeight: 15 },
    ],
  },
  cairo: {
    name: 'Cairo',
    groundElevation: 25,
    viewBounds: { southwest: { lat: 30.02, lng: 31.20 }, northeast: { lat: 30.18, lng: 31.35 } },
    pois: [
      { name: 'Pyramid of Giza', lat: 29.9792, lon: 31.1342, alt: 450, pitch: -35, heading: 0, buildingHeight: 140 },
      { name: 'Sphinx', lat: 29.9734, lon: 31.1331, alt: 400, pitch: -30, heading: 0, buildingHeight: 20 },
      { name: 'Citadel of Qaitbay', lat: 31.2001, lon: 29.8966, alt: 350, pitch: -25, heading: 45, buildingHeight: 55 },
      { name: 'Khan el-Khalili', lat: 30.0444, lon: 31.2357, alt: 30, pitch: -30, heading: 180, buildingHeight: 15 },
      { name: 'Islamic Cairo', lat: 30.0339, lon: 31.2219, alt: 35, pitch: -25, heading: 30, buildingHeight: 25 },
    ],
  },
  moscow: {
    name: 'Moscow',
    groundElevation: 150,
    viewBounds: { southwest: { lat: 55.55, lng: 37.20 }, northeast: { lat: 55.95, lng: 37.85 } },
    pois: [
      { name: 'Kremlin', lat: 55.7522, lon: 37.6156, alt: 550, pitch: -25, heading: 270, buildingHeight: 45 },
      { name: 'St. Basil\'s Cathedral', lat: 55.7515, lon: 37.6178, alt: 500, pitch: -30, heading: 0, buildingHeight: 45 },
      { name: 'Moscow State University', lat: 55.7524, lon: 37.6153, alt: 700, pitch: -20, heading: 30, buildingHeight: 210 },
      { name: 'Ostankino Tower', lat: 55.7370, lon: 37.6155, alt: 540, pitch: -25, heading: 30, buildingHeight: 370 },
      { name: 'ВДНХ fountain', lat: 55.8708, lon: 37.6331, alt: 250, pitch: -30, heading: 180, buildingHeight: 30 },
    ],
  },
};

/** Absolute full-earth camera preset for the zoom_to_globe voice tool. The height
 * must stay inside the app's 'global' view-scale band (>12,000 km — classifyViewScale
 * in voiceActions.js) so downstream context/screenshot policy treats it as a globe view,
 * and under the fly_to_location rangeM ceiling (20,000 km).
 */
export const GLOBE_VIEW = Object.freeze({
  heightM: 18000000,
  pitchDeg: -90,
  durationS: 2.8,
});

/** Flat list of locations for backward compatibility. */
export const LOCATIONS = Object.entries(CITY_POIS).map(([id, city]) => ({
  id,
  name: city.name,
  lat: city.pois[0].lat,
  lon: city.pois[0].lon,
}));

/** Find a POI by name (case-insensitive partial match). Returns { cityId, index } or null. */
export function findPoiByName(query) {
  if (!query) return null;
  const q = String(query).toLowerCase().trim();
  for (const [cityId, city] of Object.entries(CITY_POIS)) {
    for (let i = 0; i < city.pois.length; i++) {
      const poi = city.pois[i];
      if (poi.name.toLowerCase().includes(q) || q.includes(poi.name.toLowerCase())) {
        return { cityId, index: i };
      }
    }
  }
  return null;
}

/** Fly the camera to a full globe view. */
export function flyToGlobeView(viewer, options = {}) {
  if (!viewer || !Cesium) return null;
  const { onComplete, onCancel, duration = GLOBE_VIEW.durationS } = options;
  try {
    const target = viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(0, 0, GLOBE_VIEW.heightM),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(GLOBE_VIEW.pitchDeg),
        roll: 0,
      },
      duration,
      complete: onComplete,
      cancel: onCancel,
    });
    return target;
  } catch (e) {
    console.error('[locations] flyToGlobeView failed:', e);
    return null;
  }
}

/** Fly the camera to a city's default (first) POI. */
export function flyToPresetLocation(viewer, cityId, options = {}) {
  if (!viewer || !Cesium || !CITY_POIS[cityId]) return null;
  return flyToPOI(viewer, cityId, 0, options);
}

/** Fly the camera to a specific POI within a city. */
export function flyToPOI(viewer, cityId, poiIndex, options = {}) {
  if (!viewer || !Cesium || !CITY_POIS[cityId]) return null;
  const city = CITY_POIS[cityId];
  const poi = city.pois[poiIndex];
  if (!poi) return null;
  const {
    duration = 2.0,
    range,
    onStart,
    onComplete,
    onCancel,
    ...rest
  } = options;
  try {
    const alt = range || poi.alt || 500;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(poi.lon, poi.lat, (city.groundElevation || 0) + alt),
      orientation: {
        heading: Cesium.Math.toRadians(poi.heading || 0),
        pitch: Cesium.Math.toRadians(poi.pitch || -25),
        roll: 0,
      },
      duration,
      complete: onComplete,
      cancel: onCancel,
      ...rest,
    });
    if (onStart) onStart();
    return { targetPosition: Cesium.Cartesian3.fromDegrees(poi.lon, poi.lat, city.groundElevation || 0) };
  } catch (e) {
    console.error('[locations] flyToPOI failed:', e);
    return null;
  }
}

/** Geocode a query and fly to the result. Returns { label, cancelled } or null. */
export async function searchAndFlyTo(viewer, query, options = {}) {
  if (!viewer || !Cesium || !query) return null;
  const { beforeFly } = options;
  try {
    // Try local POI match first
    const poiMatch = findPoiByName(query);
    if (poiMatch) {
      if (beforeFly) beforeFly();
      const result = flyToPOI(viewer, poiMatch.cityId, poiMatch.index, options);
      const poi = CITY_POIS[poiMatch.cityId]?.pois?.[poiMatch.index];
      return { label: poi?.name || query, cancelled: false };
    }
    // Fall back to Nominatim geocoding via the server proxy
    const response = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`);
    if (!response.ok) return null;
    const data = await response.json();
    if (!data || !data.length) return null;
    const result = data[0];
    const lat = parseFloat(result.lat);
    const lon = parseFloat(result.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (beforeFly) beforeFly();
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, 10000),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-45), roll: 0 },
      duration: 2.0,
    });
    return { label: result.display_name || query, cancelled: false };
  } catch (e) {
    console.error('[locations] searchAndFlyTo failed:', e);
    return null;
  }
}

/** Fly to a landmark by name (alias for findPoiByName + flyToPOI). */
export function flyToLandmark(viewer, landmarkName, options = {}) {
  const match = findPoiByName(landmarkName);
  if (!match) return null;
  return flyToPOI(viewer, match.cityId, match.index, options);
}