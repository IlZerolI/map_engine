/**
 * Map Engine Extensions
 *
 * Unified integration hub for all new map engine features.
 * Provides a simple API that the UI can call to access
 * turn-by-turn guidance, search along route, i18n, etc.
 */

import { startGuidance, stopGuidance, updateGuidance, isGuidanceActive, speak, getAvailableVoices } from '../ui/turnByTurn.js';
import { findPoisAlongRoute, groupPoisByProgress } from '../ui/searchAlongRoute.js';
import { encodeRouteToUrl, decodeRouteFromUrl, pushRouteToUrl, hasRouteInUrl } from '../ui/routeShare.js';
import { startCompass, stopCompass, getCurrentHeading, isCompassSupported } from '../ui/compassHeading.js';
import { getSpeedLimit, formatSpeedLimit } from '../ui/speedLimit.js';
import { findParkingNearby, nearestParking } from '../ui/parking.js';
import { t, setLocale, getLocale, getSupportedLocales, detectLocale, isRTL } from '../core/i18n.js';
import { estimateFuelCost, getVehiclePresets } from '../ui/fuelEstimator.js';
import { fetchElevations, computeGrades, gradeSummary } from '../ui/elevationProfile.js';
import { fetchTrafficFlow, trafficColor, classifyTraffic } from '../overlays/trafficOverlay.js';
import { computeIsochrone, isochroneToGeoJSON } from '../ui/isochrone.js';
import { optimizeWaypoints, routeDistance } from '../ui/routeOptimizer.js';
import { generateJunctionDiagram, shouldShowJunctionView, renderJunctionSvg } from '../ui/junctionView.js';
import { loadReports, addReport, removeReport, findReportsNearby, getReportTypes } from '../ui/roadConditions.js';
import { detectColorScheme, applyMapTheme, watchThemeChanges } from '../ui/mapStyling.js';
import { startRecording, addPoint, stopRecording, getTrips, replayTrip, tripStats } from '../ui/tripReplay.js';
import { checkWheelchairAccessibility, accessibleTurnInstructions } from '../ui/accessibilityNav.js';
import { computePredictiveEta, formatEta, getSpeedFactor } from '../ui/predictiveEta.js';
import { generateRouteTileUrls, prefetchRouteTiles } from '../core/tilePrefetch.js';

/**
 * Initialize all extensions. Call once on app startup.
 */
export function initExtensions(viewer) {
  const extensions = {
    viewer,

    // i18n
    i18n: { t, setLocale, getLocale, getSupportedLocales, detectLocale, isRTL },

    // Navigation
    navigation: {
      startGuidance: (points, opts) => startGuidance(points, opts),
      stopGuidance,
      updateGuidance,
      isGuidanceActive,
      speak,
      getAvailableVoices,
    },

    // Route utilities
    route: {
      share: { encodeRouteToUrl, decodeRouteFromUrl, pushRouteToUrl, hasRouteInUrl },
      searchAlong: findPoisAlongRoute,
      groupPoisByProgress,
      optimizeWaypoints,
      routeDistance,
      computeIsochrone,
      isochroneToGeoJSON,
      computePredictiveEta,
      formatEta,
    },

    // Sensors / device
    device: {
      startCompass,
      stopCompass,
      getCurrentHeading,
      isCompassSupported,
    },

    // Data queries
    data: {
      getSpeedLimit,
      formatSpeedLimit,
      findParkingNearby,
      nearestParking,
      fetchElevations,
      computeGrades,
      gradeSummary,
      fetchTrafficFlow,
      trafficColor,
      checkWheelchairAccessibility,
      accessibleTurnInstructions,
    },

    // Estimation
    estimation: {
      estimateFuelCost, // now async - returns Promise
      getVehiclePresets,
    },

    // Reporting
    reporting: {
      loadReports,
      addReport,
      removeReport,
      findReportsNearby,
      getReportTypes,
    },

    // Trip recording
    trip: {
      startRecording,
      addPoint,
      stopRecording,
      getTrips,
      replayTrip,
      tripStats,
    },

    // Map styling
    styling: {
      detectColorScheme,
      applyMapTheme: (theme) => applyMapTheme(viewer, theme),
      watchThemeChanges,
    },

    // Junction view
    junction: {
      generateJunctionDiagram,
      shouldShowJunctionView,
      renderJunctionSvg,
    },

    // Offline tiles
    tiles: {
      generateRouteTileUrls,
      prefetchRouteTiles,
    },
  };

  // Auto-detect locale
  detectLocale();

  // Resolve the scheme the app is actually using (its toggle writes
  // data-scheme and fires mapengine:scheme-changed); fall back to the OS
  // preference when the app has not chosen one.
  const resolveScheme = () => {
    const attr = document.documentElement.getAttribute('data-scheme');
    if (attr === 'dark' || attr === 'light') return attr;
    return detectColorScheme();
  };

  applyMapTheme(viewer, resolveScheme());

  // Follow the app's theme toggle…
  const onAppSchemeChange = (event) => {
    applyMapTheme(viewer, event?.detail?.scheme || resolveScheme());
  };
  window.addEventListener('mapengine:scheme-changed', onAppSchemeChange);

  // …and the OS preference, but only while the app has not pinned a scheme.
  const stopWatchingSystem = watchThemeChanges((newScheme) => {
    if (!document.documentElement.getAttribute('data-scheme')) {
      applyMapTheme(viewer, newScheme);
    }
  });

  extensions.destroy = () => {
    window.removeEventListener('mapengine:scheme-changed', onAppSchemeChange);
    stopWatchingSystem();
  };

  return extensions;
}

export default { initExtensions };
