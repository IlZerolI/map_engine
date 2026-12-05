/**
 * Turn-by-turn voice guidance for the Map Engine.
 *
 * Computes turn instructions from a route polyline, speaks them via the
 * Web Speech API with voice selection, tracks position in real-time,
 * and exposes a visual cue state for the HUD.
 */

const TURN_THRESHOLD_DEG = 20;
const ANNOUNCE_DISTANCE_M = 200;
const REPEAT_DISTANCE_M = 50;
const MIN_SPEED_KMH = 2;

let guidanceActive = false;
let guidancePoints = [];
let instructions = [];
let currentIndex = 0;
let onCueCallback = null;
let currentLang = 'en-US';
let selectedVoice = null;
let positionWatcher = null;
let lastAnnouncedIndex = -1;
let lastAnnouncedTime = 0;

/**
 * Compute bearing between two lat/lng points.
 */
function bearing(from, to) {
  const toRad = Math.PI / 180;
  const lat1 = from.lat * toRad;
  const lat2 = to.lat * toRad;
  const dLng = (to.lng - from.lng) * toRad;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/**
 * Classify turn from angle change.
 */
function classifyTurn(prevBearing, nextBearing) {
  let delta = nextBearing - prevBearing;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  const abs = Math.abs(delta);
  if (abs < TURN_THRESHOLD_DEG) return 'straight';
  if (abs < 40) return delta > 0 ? 'slight-right' : 'slight-left';
  if (abs < 110) return delta > 0 ? 'right' : 'left';
  if (abs < 150) return delta > 0 ? 'sharp-right' : 'sharp-left';
  return delta > 0 ? 'u-turn-right' : 'u-turn-left';
}

/**
 * Compute turn instructions with distances.
 */
export function computeTurnInstructions(points) {
  if (!points || points.length < 3) return [];

  const result = [];
  for (let i = 1; i < points.length - 1; i++) {
    const prevBearing = bearing(points[i - 1], points[i]);
    const nextBearing = bearing(points[i], points[i + 1]);
    const turn = classifyTurn(prevBearing, nextBearing);

    if (turn !== 'straight') {
      const distToNext = haversineKm(points[i], points[i + 1]) * 1000;
      result.push({
        index: i,
        lat: points[i].lat,
        lng: points[i].lng,
        turnType: turn,
        instruction: turnToText(turn),
        distanceToNextM: Math.round(distToNext),
        bearing: nextBearing,
      });
    }
  }

  if (points.length > 1) {
    const lastDist = haversineKm(points[points.length - 2], points[points.length - 1]) * 1000;
    result.push({
      index: points.length - 1,
      lat: points[points.length - 1].lat,
      lng: points[points.length - 1].lng,
      turnType: 'arrive',
      instruction: 'You have arrived at your destination.',
      distanceToNextM: 0,
      bearing: bearing(points[points.length - 2], points[points.length - 1]),
    });
  }

  return result;
}

function turnToText(turn) {
  const map = {
    'slight-left': 'Keep left',
    'slight-right': 'Keep right',
    'left': 'Turn left',
    'right': 'Turn right',
    'sharp-left': 'Sharp left',
    'sharp-right': 'Sharp right',
    'u-turn-left': 'Make a U-turn to the left',
    'u-turn-right': 'Make a U-turn to the right',
  };
  return map[turn] || 'Continue straight';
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

/**
 * Select the best voice for a language.
 */
function selectVoice(lang) {
  if (!('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;

  // Prefer exact match, then prefix match
  const exact = voices.find((v) => v.lang === lang);
  if (exact) return exact;
  const prefix = voices.find((v) => v.lang.startsWith(lang.split('-')[0]));
  if (prefix) return prefix;
  return voices[0];
}

/**
 * Speak text with voice selection.
 */
export function speak(text, lang = currentLang) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  utterance.rate = 1.0;
  utterance.pitch = 1.0;
  utterance.volume = 1.0;

  if (!selectedVoice || selectedVoice.lang !== lang) {
    selectedVoice = selectVoice(lang);
  }
  if (selectedVoice) utterance.voice = selectedVoice;

  window.speechSynthesis.speak(utterance);
  return utterance;
}

/**
 * Start turn-by-turn guidance.
 */
export function startGuidance(points, { onCue, lang = 'en-US', autoTrack = true } = {}) {
  guidancePoints = points;
  guidanceActive = true;
  currentIndex = 0;
  lastAnnouncedIndex = -1;
  onCueCallback = onCue;
  currentLang = lang;
  instructions = computeTurnInstructions(points);

  if (instructions.length === 0) {
    speak('Route has no turns. Continue straight.', lang);
    if (onCue) onCue(null);
    return instructions;
  }

  speak('Navigation started. ' + instructions[0].instruction, lang);
  if (onCue) onCue(instructions[0]);
  lastAnnouncedIndex = 0;
  lastAnnouncedTime = Date.now();

  // Auto-track position if geolocation available
  if (autoTrack && 'geolocation' in navigator) {
    startTracking(lang);
  }

  return instructions;
}

function startTracking(lang) {
  if (positionWatcher) return;
  positionWatcher = navigator.geolocation.watchPosition(
    (pos) => {
      if (!guidanceActive) return;
      updateGuidance(pos.coords.latitude, pos.coords.longitude, lang);
    },
    (err) => console.warn('[TurnByTurn] Geolocation error:', err),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 5000 }
  );
}

/**
 * Update guidance based on current position.
 */
export function updateGuidance(currentLat, currentLng, lang = currentLang) {
  if (!guidanceActive || instructions.length === 0) return null;
  if (currentIndex >= instructions.length) return null;

  const next = instructions[currentIndex];
  const distM = haversineKm({ lat: currentLat, lng: currentLng }, { lat: next.lat, lng: next.lng }) * 1000;

  const now = Date.now();
  const timeSinceLastAnnounce = now - lastAnnouncedTime;

  // Announce when approaching turn
  if (distM <= ANNOUNCE_DISTANCE_M && currentIndex !== lastAnnouncedIndex) {
    const distText = distM > 100 ? `${Math.round(distM / 10) * 10} meters` : `${Math.round(distM)} meters`;
    speak(`${next.instruction} in ${distText}`, lang);
    if (onCueCallback) onCueCallback(next);
    lastAnnouncedIndex = currentIndex;
    lastAnnouncedTime = now;
  }

  // Repeat announcement if getting close and haven't announced recently
  if (distM <= REPEAT_DISTANCE_M && distM > 10 && timeSinceLastAnnounce > 5000) {
    speak(`${next.instruction} now`, lang);
    lastAnnouncedTime = now;
  }

  // Advance to next turn when passed
  if (distM < 15) {
    currentIndex++;
    if (currentIndex < instructions.length) {
      const nextTurn = instructions[currentIndex];
      if (nextTurn.turnType === 'arrive') {
        speak('You have arrived at your destination.', lang);
        if (onCueCallback) onCueCallback(nextTurn);
      }
    } else {
      speak('You have arrived at your destination.', lang);
      stopGuidance();
    }
  }

  return { nextTurn: next, distanceM: Math.round(distM), currentIndex, total: instructions.length };
}

/**
 * Stop guidance.
 */
export function stopGuidance() {
  guidanceActive = false;
  guidancePoints = [];
  instructions = [];
  currentIndex = 0;
  lastAnnouncedIndex = -1;
  onCueCallback = null;
  if (positionWatcher !== null) {
    navigator.geolocation.clearWatch(positionWatcher);
    positionWatcher = null;
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Check if guidance is active.
 */
export function isGuidanceActive() {
  return guidanceActive;
}

/**
 * Get available voices for a language.
 */
export function getAvailableVoices(langPrefix = '') {
  if (!('speechSynthesis' in window)) return [];
  const voices = window.speechSynthesis.getVoices();
  if (!langPrefix) return voices.map((v) => ({ name: v.name, lang: v.lang, default: v.default }));
  return voices
    .filter((v) => v.lang.startsWith(langPrefix))
    .map((v) => ({ name: v.name, lang: v.lang, default: v.default }));
}

/**
 * Get current guidance state.
 */
export function getGuidanceState() {
  return {
    active: guidanceActive,
    currentIndex,
    total: instructions.length,
    currentInstruction: currentIndex < instructions.length ? instructions[currentIndex] : null,
    remaining: instructions.length - currentIndex,
  };
}
