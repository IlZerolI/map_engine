/**
 * Trip Replay / Historical Route Logger
 *
 * Records GPS traces and replays them on the map with
 * speed and altitude graphs.
 */

let recording = false;
let currentTrip = null;
let trips = [];

const STORAGE_KEY = 'map-engine-trips';

/**
 * Start recording a trip.
 * @param {string} name - Trip name
 */
export function startRecording(name = 'Trip') {
  recording = true;
  currentTrip = {
    id: `trip-${Date.now()}`,
    name,
    startTime: Date.now(),
    points: [],
  };
  return currentTrip.id;
}

/**
 * Add a point to the current recording.
 * @param {number} lat
 * @param {number} lng
 * @param {number} [speed] - Speed in km/h
 * @param {number} [altitude] - Altitude in meters
 */
export function addPoint(lat, lng, speed = null, altitude = null) {
  if (!recording || !currentTrip) return;
  currentTrip.points.push({
    lat,
    lng,
    speed,
    altitude,
    timestamp: Date.now(),
  });
}

/**
 * Stop recording and save the trip.
 */
export function stopRecording() {
  if (!recording || !currentTrip) return null;
  recording = false;
  currentTrip.endTime = Date.now();
  currentTrip.duration = currentTrip.endTime - currentTrip.startTime;
  currentTrip.distance = computeDistance(currentTrip.points);
  trips.push(currentTrip);
  saveTrips();
  const trip = currentTrip;
  currentTrip = null;
  return trip;
}

/**
 * Get all saved trips.
 */
export function getTrips() {
  loadTrips();
  return trips;
}

/**
 * Get a trip by id.
 */
export function getTrip(id) {
  loadTrips();
  return trips.find((t) => t.id === id) || null;
}

/**
 * Delete a trip.
 */
export function deleteTrip(id) {
  loadTrips();
  trips = trips.filter((t) => t.id !== id);
  saveTrips();
}

/**
 * Replay a trip at a given speed multiplier.
 * @param {string} tripId
 * @param {function} onFrame - Callback with { point, progress, speed, altitude }
 * @param {number} speedMultiplier - Playback speed (default 10x)
 * @returns {function} cancel function
 */
export function replayTrip(tripId, onFrame, speedMultiplier = 10) {
  const trip = getTrip(tripId);
  if (!trip || trip.points.length < 2) return () => {};

  let cancelled = false;
  let frameIndex = 0;
  const startTime = trip.points[0].timestamp;

  function tick() {
    if (cancelled || frameIndex >= trip.points.length) return;

    const point = trip.points[frameIndex];
    const elapsed = point.timestamp - startTime;
    const progress = frameIndex / (trip.points.length - 1);

    if (onFrame) {
      onFrame({
        point,
        progress,
        speed: point.speed,
        altitude: point.altitude,
        index: frameIndex,
        total: trip.points.length,
      });
    }

    frameIndex++;

    if (frameIndex < trip.points.length) {
      const nextElapsed = trip.points[frameIndex].timestamp - startTime;
      const delay = (nextElapsed - elapsed) / speedMultiplier;
      setTimeout(tick, Math.max(16, delay));
    }
  }

  tick();

  return () => { cancelled = true; };
}

/**
 * Compute trip statistics.
 */
export function tripStats(trip) {
  if (!trip || !trip.points || trip.points.length < 2) {
    return { distance: 0, duration: 0, avgSpeed: 0, maxSpeed: 0, elevationGain: 0 };
  }

  const distance = computeDistance(trip.points);
  const duration = (trip.endTime - trip.startTime) / 1000 / 60; // minutes
  const speeds = trip.points.filter((p) => p.speed !== null).map((p) => p.speed);
  const avgSpeed = speeds.length > 0 ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
  const maxSpeed = speeds.length > 0 ? Math.max(...speeds) : 0;

  let elevationGain = 0;
  for (let i = 1; i < trip.points.length; i++) {
    if (trip.points[i].altitude !== null && trip.points[i - 1].altitude !== null) {
      const diff = trip.points[i].altitude - trip.points[i - 1].altitude;
      if (diff > 0) elevationGain += diff;
    }
  }

  return {
    distance: Math.round(distance * 10) / 10,
    duration: Math.round(duration * 10) / 10,
    avgSpeed: Math.round(avgSpeed * 10) / 10,
    maxSpeed: Math.round(maxSpeed * 10) / 10,
    elevationGain: Math.round(elevationGain),
  };
}

function computeDistance(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineKm(points[i - 1], points[i]);
  }
  return total;
}

function saveTrips() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trips));
  } catch {
    // Storage full
  }
}

function loadTrips() {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    if (data) trips = JSON.parse(data);
  } catch {
    trips = [];
  }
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
