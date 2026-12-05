/**
 * Adaptive Map Styling
 *
 * Adapts the rendered map to the active light/dark scheme.
 *
 * The app owns its basemap stacks (MapStackController), so this module must
 * never add or remove imagery layers — it only re-tunes the layers the app
 * installed. That keeps the user's chosen basemap (e.g. Esri imagery) intact
 * while still giving a genuinely different look in dark mode.
 */

// How the imagery is graded for each scheme. Dark mode dims and slightly
// desaturates so satellite tiles sit inside the dark chrome instead of
// glowing out of it.
const THEME_LOOK = {
  light: { brightness: 1, contrast: 1, saturation: 1 },
  dark: { brightness: 0.78, contrast: 1.06, saturation: 0.92 },
};

let activeTheme = 'light';
const hookedCollections = new WeakSet();

/**
 * Detect the preferred color scheme.
 * @returns {'light'|'dark'}
 */
export function detectColorScheme() {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyLook(viewer, theme) {
  const layers = viewer?.imageryLayers;
  if (!layers) return null;

  const look = THEME_LOOK[theme] || THEME_LOOK.light;
  let first = null;
  for (let i = 0; i < layers.length; i++) {
    const layer = layers.get(i);
    layer.brightness = look.brightness;
    layer.contrast = look.contrast;
    layer.saturation = look.saturation;
    if (!first) first = layer;
  }
  return first;
}

/**
 * Apply theme to the map by re-grading the layers already on the globe.
 * Basemaps added later (stack switches) inherit the active theme too.
 * @param {Object} viewer - Cesium viewer
 * @param {string} theme - 'light' or 'dark'
 */
export function applyMapTheme(viewer, theme) {
  if (!viewer) return null;

  activeTheme = theme === 'dark' ? 'dark' : 'light';

  const layers = viewer.imageryLayers;
  if (layers && !hookedCollections.has(layers)) {
    hookedCollections.add(layers);
    layers.layerAdded.addEventListener(() => {
      applyLook(viewer, activeTheme);
      viewer.scene?.requestRender?.();
    });
  }

  const layer = applyLook(viewer, activeTheme);
  viewer.scene?.requestRender?.();
  return layer;
}

/**
 * Watch for system theme changes and auto-switch.
 */
export function watchThemeChanges(callback) {
  if (!window.matchMedia) return () => {};
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = (e) => {
    callback(e.matches ? 'dark' : 'light');
  };
  mql.addEventListener('change', handler);
  return () => mql.removeEventListener('change', handler);
}
