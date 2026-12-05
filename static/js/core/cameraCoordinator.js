/**
 * Camera coordination — one owner for programmatic camera moves.
 *
 * Three problems this solves:
 *  1. A late startup animation (the app boots to the full globe) used to
 *     override a view the user or a script had already chosen.
 *  2. Rapid successive navigations (search, cluster, share link) queued
 *     competing flights, so the map ended up wherever the last one landed.
 *  3. Stale flights ran their `complete` callbacks and re-triggered work for a
 *     destination the user had already left.
 *
 * The coordinator stamps every navigation, cancels the previous flight, ignores
 * completions whose token is stale, records user intent, and blocks the
 * boot-to-globe flight once someone has navigated.
 */

/** A globe-scale destination height (metres). Above this, a flight is "boot". */
const BOOT_FLIGHT_HEIGHT_M = 15_000_000;
/** How long after a navigation a boot flight is still considered a hijack. */
const BOOT_GUARD_MS = 20_000;
/**
 * The guard only lives during startup. A deliberate "reset to globe" later in
 * the session is a real request and must not be swallowed.
 */
const BOOT_WINDOW_MS = 12_000;

/** Height above the ellipsoid for a Cartesian3-like destination, or null. */
export function destinationHeight(destination) {
  if (!destination || typeof destination !== 'object') return null;
  const Cesium = globalThis.Cesium;
  if (Cesium?.Cartographic?.fromCartesian && destination.x !== undefined) {
    try {
      const carto = Cesium.Cartographic.fromCartesian(destination);
      if (carto && Number.isFinite(carto.height)) return carto.height;
    } catch {
      /* fall through to the magnitude estimate */
    }
  }
  const { x = 0, y = 0, z = 0 } = destination;
  const magnitude = Math.sqrt(x * x + y * y + z * z);
  return Number.isFinite(magnitude) && magnitude > 0 ? magnitude : null;
}

/**
 * @param {{camera: object}} viewer anything with a Cesium-like camera
 * @param {{now?: () => number}} [options]
 */
export function createCameraCoordinator(viewer, { now = () => performance.now() } = {}) {
  const camera = viewer?.camera;
  let token = 0;
  let lastNavigatedAt = -Infinity;
  let hasNavigated = false;
  let blockedStartupFlights = 0;
  let userInteractions = 0;
  let patched = false;
  const originalFlyTo = typeof camera?.flyTo === 'function' ? camera.flyTo.bind(camera) : null;
  const originalSetView = typeof camera?.setView === 'function' ? camera.setView.bind(camera) : null;

  const isBootFlight = (options) => {
    const height = destinationHeight(options?.destination);
    return height !== null && height > BOOT_FLIGHT_HEIGHT_M;
  };

  const startedAt = now();
  const withinBootGuard = () =>
    hasNavigated && now() - lastNavigatedAt < BOOT_GUARD_MS && now() - startedAt < BOOT_WINDOW_MS;

  /** Record an intentional navigation and invalidate any in-flight move. */
  function markNavigated() {
    token += 1;
    lastNavigatedAt = now();
    hasNavigated = true;
    try {
      camera?.cancelFlight?.();
    } catch {
      /* a camera mid-destroy: nothing to cancel */
    }
    return token;
  }

  /** Note that a person touched the map (drag, wheel, touch, key). */
  function markUserInteraction() {
    userInteractions += 1;
    markNavigated();
  }

  /**
   * Cancellable programmatic flight. The returned token goes stale as soon as
   * another navigation happens, so callers can drop their completion work.
   */
  function flyTo(options = {}, { source = 'coordinator', duration } = {}) {
    if (!originalFlyTo) return { token: markNavigated(), cancelled: true };
    const flightToken = markNavigated();
    const complete = typeof options.complete === 'function' ? options.complete : null;
    const cancel = typeof options.cancel === 'function' ? options.cancel : null;
    const payload = {
      ...options,
      duration: duration ?? options.duration,
      complete: () => {
        if (flightToken !== token) return;
        complete?.({ superseded: false });
      },
      cancel: () => {
        if (flightToken !== token) return;
        cancel?.({ superseded: true });
      },
      __cameraSource: source,
    };
    originalFlyTo(payload);
    return { token: flightToken, cancelled: false };
  }

  /**
   * Jump (no animation) to a view. Also marks the navigation so a pending boot
   * flight cannot drag the camera away afterwards.
   */
  function setView(options = {}, { source = 'coordinator' } = {}) {
    markNavigated();
    try {
      if (originalSetView) originalSetView(options);
      else originalFlyTo?.({ ...options, duration: 0 });
    } catch {
      return false;
    }
    return true;
  }

  function cancel() {
    markNavigated();
  }

  /**
   * Wrap `camera.flyTo` once so late boot animations are dropped instead of
   * fighting a view someone already chose. Explicit coordinated flights pass a
   * private marker, and everything that is not globe-scale is left alone.
   */
  function installGuard() {
    if (patched || !camera || !originalFlyTo) return false;
    patched = true;
    camera.flyTo = (options) => {
      if (options?.__cameraSource) return originalFlyTo(options);
      if (isBootFlight(options) && withinBootGuard()) {
        blockedStartupFlights += 1;
        return undefined;
      }
      return originalFlyTo(options);
    };
    return true;
  }

  return {
    installGuard,
    flyTo,
    setView,
    cancel,
    markNavigated,
    markUserInteraction,
    isBootFlight,
    get token() {
      return token;
    },
    get hasNavigated() {
      return hasNavigated;
    },
    get userInteractions() {
      return userInteractions;
    },
    get blockedStartupFlights() {
      return blockedStartupFlights;
    },
    stats() {
      return {
        token,
        hasNavigated,
        userInteractions,
        blockedStartupFlights,
        sinceNavigationMs: hasNavigated ? Math.round(now() - lastNavigatedAt) : null,
      };
    },
  };
}
