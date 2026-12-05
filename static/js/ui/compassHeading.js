/**
 * Compass Heading from Device Orientation
 *
 * Provides device heading (compass bearing) using the DeviceOrientation API.
 * Falls back gracefully when unavailable or permission denied.
 */

let headingCallback = null;
let watching = false;
let currentHeading = null;

/**
 * Request permission for device orientation (iOS 13+).
 */
async function requestPermission() {
  if (typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      const permission = await DeviceOrientationEvent.requestPermission();
      return permission === 'granted';
    } catch {
      return false;
    }
  }
  return true; // No permission API (Android, desktop)
}

/**
 * Start watching device heading.
 * @param {function} callback - Called with heading in degrees (0-360, 0 = North)
 * @returns {Promise<boolean>} true if started successfully
 */
export async function startCompass(callback) {
  const granted = await requestPermission();
  if (!granted) return false;

  headingCallback = callback;
  watching = true;

  // Use deviceorientationabsolute if available, else deviceorientation
  const eventName = 'ondeviceorientationabsolute' in window
    ? 'deviceorientationabsolute'
    : 'deviceorientation';

  window.addEventListener(eventName, handleOrientation, true);
  return true;
}

function handleOrientation(event) {
  if (!watching) return;

  let heading = null;

  // iOS provides webkitCompassHeading
  if (typeof event.webkitCompassHeading === 'number') {
    heading = event.webkitCompassHeading;
  } else if (event.alpha !== null) {
    // Android: alpha is rotation around z-axis (counter-clockwise from North)
    heading = (360 - event.alpha) % 360;
  }

  if (heading !== null && Number.isFinite(heading)) {
    currentHeading = heading;
    if (headingCallback) headingCallback(heading);
  }
}

/**
 * Stop watching device heading.
 */
export function stopCompass() {
  watching = false;
  headingCallback = null;
  const eventName = 'ondeviceorientationabsolute' in window
    ? 'deviceorientationabsolute'
    : 'deviceorientation';
  window.removeEventListener(eventName, handleOrientation, true);
}

/**
 * Get the current heading (if available).
 */
export function getCurrentHeading() {
  return currentHeading;
}

/**
 * Check if compass is supported.
 */
export function isCompassSupported() {
  return 'DeviceOrientationEvent' in window;
}
