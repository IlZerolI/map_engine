/** Map Engine - Google Maps-like features: search, place info, business details, navigation, building popups. */

import {
  haversineDistanceM,
  sphericalPolygonAreaM,
  formatDistanceM,
  formatAreaM2,
} from './core/geo.js';
import { createSearchController, SEARCH_CATEGORIES } from './ui/searchUI.js';
import { createCameraCoordinator } from './core/cameraCoordinator.js';
import {
  LABEL_MODES,
  LABEL_MODE_META,
  labelPolicy,
  readLabelMode,
  writeLabelMode,
} from './ui/labelModes.js';
import { rankSearchResults, classifyResult, altitudeForKind } from './ui/searchRanking.js';
import { clusterMarkers, metersPerPixel as groundMetersPerPixel } from './ui/markerClustering.js';
import { createPerfHud } from './core/perfHud.js';

// POI entity tracking
let poiEntities = [];
let pendingDeclutter = null;
let infoWinResizeObserver = null;

/** Label visibility mode (persisted) and the labels that must never be hidden. */
let labelMode = readLabelMode();
const pinnedEntities = new Set();
let labelMpp = 0.35;

/**
 * Data-URI cache for marker/cluster artwork. Every POI refresh used to rebuild
 * and URL-encode an SVG per entity (30 of them per camera settle); the artwork
 * only depends on colour + category, so a handful of strings are reused.
 */
const svgUriCache = new Map();
function svgDataUri(key, build) {
  let uri = svgUriCache.get(key);
  if (!uri) {
    uri = 'data:image/svg+xml;utf8,' + encodeURIComponent(build());
    svgUriCache.set(key, uri);
  }
  return uri;
}
let poiWatchTimeout = null;
let scaleZoomTimeout = null;
const POI_MAX_ALTITUDE = 200000; // show POIs when zoomed in below this altitude
const POI_RADIUS = 10000; // meters around camera
const POI_LABEL_ALTITUDE = 15000; // only show labels when closer
const POI_REFRESH_MIN_DISTANCE_M = 300; // only re-fetch POIs if camera moved >300m
const POI_REFRESH_MIN_ZOOM_RATIO = 1.15; // or zoom changed by 15%

const API_BASE = '';

/** Canonical entity kind -> human label, shared with the search dropdown. */
const SEARCH_KIND_LABELS = Object.fromEntries(
  Object.entries(SEARCH_CATEGORIES).map(([kind, meta]) => [kind, meta.label]),
);

// Category color scheme for POI markers (Google Maps-like)
const POI_CATEGORIES = {
  monument: '#4285f4',
  building: '#ea4335',
  museum: '#fbbc05',
  university: '#34a853',
  park: '#34a853',
  church: '#ea4335',
  cathedral: '#ea4335',
  castle: '#9c27b0',
  bridge: '#4285f4',
  tower: '#4285f4',
  stadium: '#ea4335',
  airport: '#9c27b0',
  station: '#4285f4',
  hospital: '#ea4335',
  library: '#fbbc05',
  default: '#ff8a3d',
};

/**
 * Category marker glyphs — one consistent 1.6px stroke set on a 24x24 grid,
 * drawn white over the category colour disc. Sized to sit inside r=10, so a
 * marker reads at a glance at every zoom level.
 */
const POI_ICONS = {
  monument: '<path d="M3 21h18"/><path d="M6 17v-7M10 17v-7M14 17v-7M18 17v-7"/><path d="M3 10l9-6 9 6z"/>',
  building: '<path d="M4 21V5l7-3v19"/><path d="M11 21h9V10l-6-2"/><path d="M7 8v1M7 12v1M7 16v1M15 13v1M15 17v1"/>',
  museum: '<path d="M3 21h18"/><path d="M6 17v-6M10 17v-6M14 17v-6M18 17v-6"/><path d="M3 10l9-6 9 6z"/>',
  university: '<path d="M22 9.5L12 5 2 9.5 12 14z"/><path d="M6 11.5V16c0 1.9 2.7 3.4 6 3.4s6-1.5 6-3.4v-4.5M22 9.5V15"/>',
  park: '<path d="M12 20v-6"/><path d="M12 14a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z"/><path d="M9 20h6"/>',
  church: '<path d="M12 2v4M10 4h4"/><path d="M6 21V10l6-4 6 4v11"/><path d="M10 21v-5h4v5"/>',
  cathedral: '<path d="M12 2l2.5 3.5V9l3 3v9H6.5v-9l3-3V5.5L12 2z"/><path d="M10.5 13h3v4h-3z"/>',
  castle: '<path d="M4 21V8h3V5h3v3h4V5h3v3h3v13"/><path d="M9 21v-6h6v6"/>',
  bridge: '<path d="M3 20v-6a9 9 0 0 1 18 0v6"/><path d="M3 14h18"/><path d="M7 20v-6M17 20v-6"/>',
  tower: '<path d="M12 21V9"/><path d="M8.5 9h7L14 4h-4L8.5 9z"/><path d="M9.5 13h5M9.5 17h5"/>',
  stadium: '<path d="M3 12a9 5 0 0 1 18 0"/><path d="M3 12v4a9 5 0 0 0 18 0v-4"/>',
  airport: '<path d="M2.5 12.5L21 6l-6.5 6.5L21 19 2.5 12.5z"/>',
  station: '<rect x="6" y="3.5" width="12" height="12.5" rx="2"/><path d="M6 9h12"/><path d="M9.5 21l1-3.5M14.5 21l-1-3.5"/>',
  hospital: '<path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z"/>',
  library: '<path d="M4 4h5.5v16H4z"/><path d="M10.5 4H16v16h-5.5z"/><path d="M17 5l3.5 15"/>',
  default: '<path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
};

// Last camera state for smart POI refresh (avoid re-fetching on every tick)
let lastPoiCenter = null; // {lat, lon, alt}
let lastPoiRadius = null;

// Simple POI result cache keyed by location + radius
const POI_CACHE = {};
const POI_CACHE_TTL_MS = 60000;
const POI_CACHE_MAX_SIZE = 50;
const POI_CACHE_ORDER = [];

/** POI hover tooltip element (lazy-created) */
let poiTooltip = null;
let poiTooltipTimeout = null;

/** Create the floating POI hover tooltip */
function createPoiTooltip() {
  if (poiTooltip) return poiTooltip;
  poiTooltip = document.createElement('div');
  poiTooltip.id = 'poi-hover-tooltip';
  poiTooltip.style.cssText = `
    position:fixed;
    z-index:20000;
    pointer-events:none;
    display:none;
    background:rgba(9,12,18,0.94);
    color:#e8eaf0;
    border-radius:10px;
    padding:9px 12px;
    font-family:'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif;
    box-shadow:0 18px 40px rgba(0,0,0,0.5),0 4px 12px rgba(0,0,0,0.4);
    border:1px solid rgba(236,238,244,0.12);
    transform:translate(-50%, -8px) scale(0.9);
    opacity:0;
    transition:opacity 0.2s cubic-bezier(0.23,1,0.32,1),transform 0.2s cubic-bezier(0.23,1,0.32,1);
    backdrop-filter:blur(20px) saturate(180%);
    -webkit-backdrop-filter:blur(20px) saturate(180%);
    white-space:nowrap;
    min-width:140px;
    max-width:300px;
    overflow:hidden;
    text-overflow:ellipsis;
    will-change:transform,opacity;
  `;
  document.body.appendChild(poiTooltip);
  return poiTooltip;
}

/** Show the POI hover tooltip at screen coords with category icon */
function showPoiTooltip(entity, x, y) {
  if (!poiTooltip) createPoiTooltip();
  if (!poiTooltip) return;

  const title = entity._name || entity.name || entity.description || 'Place';
  const catLabel = categoryLabelFor(title);
  const lat = entity._lat || entity.lat;
  const lon = entity._lon || entity.lon;
  const color = poiColorFor(title);
  const categoryKey = categoryKeyFor(title);

  const glyph = POI_ICONS[categoryKey] || POI_ICONS.default;

  let html = `<div style="display:flex;align-items:center;gap:10px">`;
  html += `<div style="flex-shrink:0;width:30px;height:30px;border-radius:9px;background:${color};display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.3)"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${glyph}</svg></div>`;
  html += `<div style="flex:1;min-width:0"><div style="font-size:0.65rem;text-transform:uppercase;letter-spacing:0.06em;opacity:0.75;margin-bottom:2px;font-weight:700">${escapeHtml(catLabel)}</div><div style="font-weight:700;font-size:0.85rem;line-height:1.2">${escapeHtml(title)}</div></div>`;
  html += `</div>`;
  if (lat !== undefined && lon !== undefined) {
    html += `<div style="font-size:0.66rem;opacity:0.6;margin-top:6px">${lat.toFixed(4)}, ${lon.toFixed(4)}</div>`;
  }

  poiTooltip.innerHTML = html;
  poiTooltip.style.borderLeft = `3px solid ${color}`;
  poiTooltip.style.left = x + 'px';
  poiTooltip.style.top = y + 'px';
  poiTooltip.style.display = 'block';

  // Screen-edge aware positioning: shift tooltip if it would go off-screen
  requestAnimationFrame(() => {
    const rect = poiTooltip.getBoundingClientRect();
    let left = x - rect.width / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));
    poiTooltip.style.left = left + 'px';
    let top = y - rect.height - 14;
    top = Math.max(8, top);
    poiTooltip.style.top = top + 'px';
  });

  clearTimeout(poiTooltipTimeout);
  poiTooltipTimeout = setTimeout(() => {
    poiTooltip.style.opacity = '1';
    poiTooltip.style.transform = 'translate(-50%, -14px) scale(1)';
  }, 25);
}

/** Map category label to icon key for icon path lookup */
function categoryKeyFor(title = '') {
  const t = title.toLowerCase();
  if (t.includes('university') || t.includes('college')) return 'university';
  if (t.includes('museum')) return 'museum';
  if (t.includes('park') || t.includes('garden')) return 'park';
  if (t.includes('church') || t.includes('cathedral')) return 'church';
  if (t.includes('castle')) return 'castle';
  if (t.includes('bridge')) return 'bridge';
  if (t.includes('tower')) return 'tower';
  if (t.includes('stadium')) return 'stadium';
  if (t.includes('airport')) return 'airport';
  if (t.includes('station')) return 'station';
  if (t.includes('hospital')) return 'hospital';
  if (t.includes('library')) return 'library';
  if (t.includes('monument')) return 'monument';
  return 'default';
}

/** Hide the POI hover tooltip */
function hidePoiTooltip() {
  if (!poiTooltip) return;
  clearTimeout(poiTooltipTimeout);
  poiTooltip.style.opacity = '0';
  poiTooltip.style.transform = 'translate(-50%, -8px) scale(0.9)';
  setTimeout(() => { poiTooltip.style.display = 'none'; }, 200);
}

/** Escape HTML to prevent XSS in tooltip */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function poiColorFor(title = '') {
  const t = title.toLowerCase();
  for (const [key, color] of Object.entries(POI_CATEGORIES)) {
    if (t.includes(key)) return color;
  }
  return POI_CATEGORIES.default;
}

// Brand palette — the app's own dark UI language (app.css tokens), so popups
// and search results no longer read as a pasted-in Google Maps card.
const BRAND = {
  primary: '#ff8a3d',
  primaryDark: '#e0742c',
  accent: '#ff8a3d',
  surface: '#0b0e14',
  surfaceElevated: '#141922',
  textPrimary: '#e8eaf0',
  textSecondary: 'rgba(232,234,240,0.7)',
  textMuted: 'rgba(232,234,240,0.46)',
  border: 'rgba(236,238,244,0.12)',
  shadow: 'rgba(0,0,0,0.35)',
  shadowStrong: 'rgba(0,0,0,0.55)',
};

/** Category label map — human-readable names */
const CATEGORY_LABELS = {
  monument: 'Monument',
  building: 'Building',
  museum: 'Museum',
  university: 'University',
  park: 'Park',
  church: 'Church',
  cathedral: 'Cathedral',
  castle: 'Castle',
  bridge: 'Bridge',
  tower: 'Tower',
  stadium: 'Stadium',
  airport: 'Airport',
  station: 'Station',
  hospital: 'Hospital',
  library: 'Library',
};

/** Get human-readable category label for a place title */
function categoryLabelFor(title = '') {
  const t = title.toLowerCase();
  for (const [key, label] of Object.entries(CATEGORY_LABELS)) {
    if (t.includes(key)) return label;
  }
  return 'Landmark';
}

/** Build a section header */
function sectionHeader(title) {
  return `<div style="font-size:0.7rem;color:${BRAND.textMuted};text-transform:uppercase;letter-spacing:0.06em;margin-bottom:8px;font-weight:700">${title}</div>`;
}

/** Build a metadata row with icon, label, and value */
function metaRow(iconKey, label, value) {
  return `
    <div style="display:flex;align-items:flex-start;gap:12px;padding:10px 0;border-bottom:1px solid ${BRAND.border}">
      <div style="flex-shrink:0;width:20px;height:20px;color:${BRAND.textMuted}">${ICONS[iconKey] || ''}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:0.68rem;color:${BRAND.textMuted};text-transform:uppercase;letter-spacing:0.05em;margin-bottom:2px;font-weight:600">${label}</div>
        <div style="font-size:0.88rem;color:${BRAND.textPrimary};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500">${value}</div>
      </div>
    </div>`;
}

/** Professional SVG icon set — detailed line icons, consistent stroke weight */
const ICONS = {
  brand: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L15 8l6 4L15 20l-3-6L6 20l-3-6L9 8z"></path></svg>`,
  close: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"></path></svg>`,
  directions: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path></svg>`,
  details: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"></path></svg>`,
  share: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="18" x2="12" y2="14"></line></svg>`,
  save: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 14 7 14 7 21"></polyline><polyline points="7 3 7 8 15 8 15 3"></polyline><line x1="12" y1="17" x2="12" y2="13"></line></svg>`,
  location: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>`,
  distance: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="2" r="2"></circle><path d="M12 6v12"></path><path d="M5 18a3 3 0 0 1 3 3h6a3 3 0 0 1 3-3v-6a3 3 0 0 1-3-3H8a3 3 0 0 1-3 3v6z"></path></svg>`,
  category: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18V3H3z"></path><path d="M12 3v18"></path></svg>`,
  phone: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>`,
  web: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"></path><polyline points="15 13 17 11 15 9"></polyline><path d="M10 13a6 6 0 0 1 6 6h2a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3z"></path></svg>`,
  rating: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`,
  hours: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`,
  tags: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 16l1.59-1.59a2 2 0 0 1 0-2.83l7.17-7.17a2 2 0 0 1 2.83 0l11.53 11.53a2 2 0 0 1 0 2.83z"></path><line x1="7" y1="7" x2="7" y2="7"></line></svg>`,
  more: `<svg width="16" height="16" viewBox="0 0 0 0" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="12" r="1" fill="currentColor"/><circle cx="9" cy="12" r="1" fill="currentColor"/></svg>`,
};

/** Create/ensure the on-map info window element (Google Maps-style info card) */
/** Create/ensure the on-map info window element — professional branded glass card */
function ensureInfoWindow() {
  let infoWin = document.getElementById('map-info-window');
  if (infoWin) return infoWin;

  infoWin = document.createElement('div');
  infoWin.id = 'map-info-window';
  infoWin.className = 'map-info-window';
  infoWin.style.cssText = `
    position:fixed;
    z-index:10000;
    pointer-events:auto;
    display:none;
    background:rgba(9,12,18,0.97);
    border:1px solid rgba(236,238,244,0.12);
    border-radius:16px;
    padding:0;
    min-width:min(340px, calc(100vw - 24px));
    max-width:min(460px, calc(100vw - 24px));
    max-height:calc(100vh - 96px);
    box-shadow:0 24px 48px ${BRAND.shadowStrong},0 8px 16px ${BRAND.shadow};
    font-family:'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif;
    color:${BRAND.textPrimary};
    overflow:hidden;
    transform:translateY(14px) scale(0.96);
    opacity:0;
    transition:transform 0.28s cubic-bezier(0.34,1.56,0.64,1),opacity 0.28s cubic-bezier(0.34,1.56,0.64,1);
  `;

  infoWin.innerHTML = `
    <!-- Slim header — one close affordance, no duplicated wordmark -->
    <div style="display:flex;align-items:center;gap:10px;padding:12px 14px 0 20px">
      <div style="width:22px;height:22px;color:${BRAND.primary};display:flex;align-items:center;justify-content:center">${ICONS.brand}</div>
      <div style="flex:1;min-width:0;font-size:0.6rem;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${BRAND.textMuted}">Place</div>
      <button id="info-win-close" type="button" aria-label="Close" style="background:transparent;border:1px solid ${BRAND.border};width:28px;height:28px;border-radius:8px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:${BRAND.textSecondary};flex-shrink:0">${ICONS.close}</button>
    </div>

    <!-- Card body -->
    <div style="padding:14px 20px 16px 20px">
      <!-- Optional photo strip, filled by hydratePlaceMedia -->
      <div id="info-win-hero" style="display:none;margin:0 -20px 16px -20px;height:132px;overflow:hidden;background:${BRAND.surfaceElevated}">
        <img id="info-win-photo" alt="" style="width:100%;height:100%;object-fit:cover;display:block"/>
      </div>
      <!-- Category + Title row -->
      <div style="display:flex;align-items:flex-start;gap:14px;margin-bottom:14px">
        <div id="info-win-category" style="flex-shrink:0;background:rgba(${parseInt(BRAND.primary.slice(1,3),16)},${parseInt(BRAND.primary.slice(3,5),16)},${parseInt(BRAND.primary.slice(5,7),16)},0.12);color:${BRAND.primary};border:1px solid rgba(${parseInt(BRAND.primary.slice(1,3),16)},${parseInt(BRAND.primary.slice(3,5),16)},${parseInt(BRAND.primary.slice(5,7),16)},0.25);border-radius:10px;padding:6px 10px;display:flex;align-items:center;gap:6px;font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.05em"></div>
        <div style="flex:1;min-width:0">
          <div id="info-win-title" style="font-weight:700;font-size:1.25rem;line-height:1.25;margin:0 0 4px 0;color:${BRAND.textPrimary};overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical"></div>
          <div id="info-win-dist" style="font-size:0.82rem;color:${BRAND.textSecondary};font-weight:500;white-space:nowrap"></div>
        </div>
      </div>

      <!-- Body content -->
      <div id="info-win-body" style="max-height:220px;overflow-y:auto;font-size:0.88rem;line-height:1.55;color:${BRAND.textSecondary};margin-bottom:16px"></div>

      <!-- Primary action buttons -->
      <div id="info-win-actions" style="display:flex;gap:10px">
        <button id="info-win-directions" type="button" style="flex:1;background:${BRAND.primary};color:#ffffff;border:none;padding:12px 0;border-radius:12px;cursor:pointer;font-weight:700;font-size:0.88rem;display:flex;align-items:center;justify-content:center;gap:8px;box-shadow:0 4px 12px rgba(${parseInt(BRAND.primary.slice(1,3),16)},${parseInt(BRAND.primary.slice(3,5),16)},${parseInt(BRAND.primary.slice(5,7),16)},0.35);transition:transform 0.15s ease,background 0.15s ease">${ICONS.directions} <span>Directions</span></button>
        <button id="info-win-more" type="button" style="flex:1;background:${BRAND.surfaceElevated};color:${BRAND.textPrimary};border:1px solid ${BRAND.border};padding:12px 0;border-radius:12px;cursor:pointer;font-weight:700;font-size:0.88rem;display:flex;align-items:center;justify-content:center;gap:8px;transition:transform 0.15s ease,background 0.15s ease,border-color 0.15s ease">${ICONS.details} <span>Details</span></button>
      </div>

      <!-- Secondary actions -->
      <div style="display:flex;gap:8px;margin-top:10px">
        <button id="info-win-share" type="button" style="flex:1;background:${BRAND.surfaceElevated};color:${BRAND.textMuted};border:1px solid ${BRAND.border};padding:9px 0;border-radius:10px;cursor:pointer;font-weight:600;font-size:0.78rem;display:flex;align-items:center;justify-content:center;gap:7px;transition:all 0.15s ease">${ICONS.share} <span>Share</span></button>
        <button id="info-win-save" type="button" style="flex:1;background:${BRAND.surfaceElevated};color:${BRAND.textMuted};border:1px solid ${BRAND.border};padding:9px 0;border-radius:10px;cursor:pointer;font-weight:600;font-size:0.78rem;display:flex;align-items:center;justify-content:center;gap:7px;transition:all 0.15s ease">${ICONS.save} <span>Save</span></button>
      </div>

    </div>
  `;

  document.getElementById('atlas-layout').appendChild(infoWin);

  const closeBtn = document.getElementById('info-win-close');
  if (closeBtn) {
    closeBtn.onclick = (e) => { e.stopPropagation(); hideInfoWindow(); };
  }

  const dirBtn = document.getElementById('info-win-directions');
  if (dirBtn) {
    dirBtn.onclick = (e) => {
      e.stopPropagation();
      dirBtn.style.transform = 'scale(0.96)';
      setTimeout(() => { dirBtn.style.transform = ''; }, 150);
      const lat = infoWin.dataset.lat;
      const lon = infoWin.dataset.lon;
      const name = infoWin.dataset.name;
      if (lat && lon) {
        const navTo = document.getElementById('nav-to');
        const navFrom = document.getElementById('nav-from');
        if (navTo) navTo.value = name;
        if (navFrom) navFrom.value = '';
        hideInfoWindow();
        const panel = document.getElementById('info-panel');
        if (panel) panel.classList.add('open');
        const content = document.getElementById('info-panel-content');
        const titleEl = document.getElementById('info-panel-title');
        if (content && titleEl) {
          titleEl.textContent = 'Directions';
          content.innerHTML = `
            <div class="nav-panel" style="padding:0">
              <div style="padding:20px;border-bottom:1px solid rgba(236,238,244,0.08)">
                <div style="font-weight:700;font-size:0.78rem;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:16px;color:${BRAND.textSecondary}">Get directions</div>
                <div style="display:flex;flex-direction:column;gap:12px">
                  <div style="position:relative">
                    <span class="material-symbols-outlined" style="position:absolute;left:12px;top:50%;transform:translateY(-50%);color:${BRAND.textMuted};font-size:1.05rem">my_location</span>
                    <input type="text" id="nav-from" placeholder="Your location" style="width:100%;background:${BRAND.surfaceElevated};border:1px solid ${BRAND.border};padding:12px 16px 12px 44px;border-radius:10px;color:${BRAND.textPrimary};font-family:'Inter',sans-serif;font-size:0.9rem;outline:none;transition:border-color 0.2s ease" />
                  </div>
                  <div style="position:relative">
                    <span class="material-symbols-outlined" style="position:absolute;left:12px;top:50%;transform:translateY(-50%);color:${BRAND.accent};font-size:1.05rem">place</span>
                    <input type="text" id="nav-to" placeholder="Destination" value="${name}" style="width:100%;background:${BRAND.surfaceElevated};border:1px solid ${BRAND.border};padding:12px 16px 12px 44px;border-radius:10px;color:${BRAND.textPrimary};font-family:'Inter',sans-serif;font-size:0.9rem;outline:none;transition:border-color 0.2s ease" />
                  </div>
                  <div style="display:flex;gap:10px">
                    <select id="nav-mode" style="flex:1;background:${BRAND.surfaceElevated};border:1px solid ${BRAND.border};color:${BRAND.textPrimary};padding:12px 16px;border-radius:10px;font-family:'Inter',sans-serif;font-size:0.85rem;outline:none;appearance:none;cursor:pointer">
                      <option value="driving">Driving</option>
                      <option value="walking">Walking</option>
                      <option value="cycling">Cycling</option>
                    </select>
                    <button id="nav-go" type="button" style="background:${BRAND.accent};color:#0b1f1a;border:none;padding:12px 20px;border-radius:10px;cursor:pointer;font-weight:700;font-size:0.85rem;transition:opacity 0.2s ease">Get route</button>
                  </div>
                </div>
              </div>
              <div id="nav-result" style="padding:20px;display:none">
                <div style="font-weight:700;font-size:0.78rem;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:12px;color:${BRAND.textSecondary}">Route summary</div>
                <div id="nav-distance" style="font-size:1rem;color:${BRAND.textPrimary};margin-bottom:6px;font-weight:600">Distance: --</div>
                <div id="nav-duration" style="font-size:1rem;color:${BRAND.textSecondary};margin-bottom:12px">Duration: --</div>
                <div id="nav-steps" style="font-size:0.85rem;color:${BRAND.textMuted};margin-bottom:12px">Steps: --</div>
                <div id="nav-turn-by-turn" style="max-height:260px;overflow-y:auto"></div>
              </div>
              <div style="padding:20px;text-align:center;color:${BRAND.textMuted}">
                <p style="margin:0;font-size:0.85rem">Enter origin and destination to get turn-by-turn navigation</p>
              </div>
            </div>
          `;
        }
        panel.classList.add('open');
        showToast('Destination set — tap "Get route" to navigate');
      }
    };
  }

  const moreBtn = document.getElementById('info-win-more');
  if (moreBtn) {
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      moreBtn.style.transform = 'scale(0.96)';
      setTimeout(() => { moreBtn.style.transform = ''; }, 150);
      const lat = infoWin.dataset.lat;
      const lon = infoWin.dataset.lon;
      const name = infoWin.dataset.name;
      const extract = infoWin.dataset.extract || '';
      hideInfoWindow();
      if (lat && lon) {
        renderPlaceInfo({
          name, shortName: name, lat: parseFloat(lat), lon: parseFloat(lon),
          extract,
          pageid: infoWin.dataset.pageid ? Number(infoWin.dataset.pageid) : undefined,
          type: 'landmark',
        });
      }
    };
  }

  const shareBtn = document.getElementById('info-win-share');
  if (shareBtn) {
    shareBtn.onclick = (e) => {
      e.stopPropagation();
      const lat = infoWin.dataset.lat;
      const lon = infoWin.dataset.lon;
      const name = infoWin.dataset.name;
      if (lat && lon) {
        const url = `${window.location.origin}?q=${encodeURIComponent(name)}&lat=${lat}&lon=${lon}`;
        try {
          navigator.clipboard.writeText(url);
          showToast('Location link copied');
        } catch (err) {
          showToast('Failed to copy link');
        }
      }
      hideInfoWindow();
    };
  }

  const saveBtn = document.getElementById('info-win-save');
  if (saveBtn) {
    saveBtn.onclick = (e) => {
      e.stopPropagation();
      saveBtn.style.transform = 'scale(0.95)';
      setTimeout(() => { saveBtn.style.transform = ''; }, 150);
      saveBtn.style.color = BRAND.accent;
      const heart = saveBtn.querySelector('svg');
      if (heart) heart.style.stroke = BRAND.accent;
      hideInfoWindow();
      showToast('Saved to your places');
    };
  }

  // Clicking card body opens details panel
  infoWin.onclick = (e) => {
    if (e.target.closest('#info-win-directions') || e.target.closest('#info-win-more') || e.target.closest('#info-win-close') || e.target.closest('#info-win-share') || e.target.closest('#info-win-save')) return;
    const lat = infoWin.dataset.lat;
    const lon = infoWin.dataset.lon;
    const name = infoWin.dataset.name;
    const extract = infoWin.dataset.extract || '';
    hideInfoWindow();
    if (lat && lon) {
      renderPlaceInfo({
        name, shortName: name, lat: parseFloat(lat), lon: parseFloat(lon),
        extract,
        type: 'landmark',
      });
    }
  };

  return infoWin;
}

/** Show the info window at a screen position over the map */
function showInfoWindow(place, screenX, screenY) {
  const infoWin = ensureInfoWindow();
  if (!infoWin) return;

  const title = place.title || place.name || 'Place';
  document.getElementById('info-win-title').textContent = title;

  // Category chip with label and color
  const catEl = document.getElementById('info-win-category');
  const color = poiColorFor(title);
  const catLabel = categoryLabelFor(title);
  if (catEl) {
    catEl.style.backgroundColor = `rgba(${parseInt(color.slice(1,3),16)},${parseInt(color.slice(3,5),16)},${parseInt(color.slice(5,7),16)},0.12)`;
    catEl.style.color = color;
    catEl.style.borderColor = `rgba(${parseInt(color.slice(1,3),16)},${parseInt(color.slice(3,5),16)},${parseInt(color.slice(5,7),16)},0.35)`;
    catEl.innerHTML = ICONS.category + `<span style="font-size:0.72rem">${catLabel}</span>`;
  }

  const distEl = document.getElementById('info-win-dist');
  const dist = place.dist !== undefined ? place.dist.toFixed(0) : 0;
  if (distEl) distEl.textContent = dist + 'm away';

  const body = document.getElementById('info-win-body');
  let html = '';

  // Location row
  if (place.lat !== undefined && place.lon !== undefined) {
    html += metaRow('location', 'Location', `${place.lat.toFixed(4)}, ${place.lon.toFixed(4)}`);
  }

  // Distance
  if (place.dist !== undefined) {
    html += metaRow('distance', 'Distance', `${place.dist.toFixed(0)} m`);
  }

  // Wikipedia extract — rich About section
  if (place.extract) {
    const preview = place.extract.length > 400 ? place.extract.slice(0, 400) + '…' : place.extract;
    html += `
      <div style="margin-top:4px">
        ${sectionHeader('About')}
        <p style="margin:0;color:${BRAND.textSecondary};font-size:0.9rem;line-height:1.6">${preview}</p>
      </div>`;
  }

  // Footer hint
  html += `<p style="margin-top:12px;font-size:0.72rem;color:${BRAND.textMuted};font-weight:600;text-transform:uppercase;letter-spacing:0.05em">Tap card for full details  •  Directions for navigation</p>`;
  body.innerHTML = html;

  infoWin.dataset.lat = place.lat;
  infoWin.dataset.lon = place.lon;
  infoWin.dataset.name = title;
  infoWin.dataset.extract = place.extract || '';
  infoWin.dataset.pageid = place.pageid || '';

  // Lead photo: hidden until it actually loads, so a missing image never
  // leaves a blank band in the card.
  const cardHero = document.getElementById('info-win-hero');
  const cardPhoto = document.getElementById('info-win-photo');
  if (cardHero && cardPhoto) {
    cardHero.style.display = 'none';
    cardPhoto.removeAttribute('src');
    resolvePlaceMedia(place).then((media) => {
      const src = place.image || media.image;
      if (!src || infoWin.dataset.name !== title) return;
      cardPhoto.onload = () => { cardHero.style.display = 'block'; };
      cardPhoto.src = src;
    });
  }

  // Position: anchor above the click point, centered horizontally
  infoWin.style.display = 'block';
  infoWin.style.pointerEvents = 'auto';

  // Measure after display
  requestAnimationFrame(() => {
    placeInfoWindow(screenX, screenY);

    // Animate in with spring
    infoWin.style.transform = 'translateY(0) scale(1)';
    infoWin.style.opacity = '1';

    // The photo and extract arrive asynchronously and grow the card, so the
    // first placement becomes stale. Re-place once and whenever the photo or a
    // resize changes the height, otherwise a tall card hangs off the bottom.
    if (infoWinResizeObserver) infoWinResizeObserver.disconnect();
    if (typeof ResizeObserver === 'function') {
      infoWinResizeObserver = new ResizeObserver(() => placeInfoWindow(screenX, screenY));
      infoWinResizeObserver.observe(infoWin);
    }
    setTimeout(() => placeInfoWindow(screenX, screenY), 500);
  });
}

/** Keep the place card on screen, under the toolbar and clear of its pin. */
function placeInfoWindow(screenX, screenY) {
  if (!infoWin || infoWin.style.display === 'none') return;
  const rect = infoWin.getBoundingClientRect();

  let x = screenX - rect.width / 2;
  x = Math.max(12, Math.min(x, window.innerWidth - rect.width - 12));

  // Clamping to y=12 used to put the card straight over the title bar and the
  // search field. Keep it under the toolbar, and drop it below the pin when
  // there is no room above.
  const toolbar = document.getElementById('title-bar');
  const minTop = (toolbar ? toolbar.getBoundingClientRect().height : 56) + 8;
  const maxTop = Math.max(minTop, window.innerHeight - rect.height - 12);
  let y = screenY - rect.height - 16;
  if (y < minTop) {
    const below = screenY + 16;
    y = below + rect.height <= window.innerHeight - 12 ? below : minTop;
  }
  y = Math.max(minTop, Math.min(y, maxTop));

  infoWin.style.left = x + 'px';
  infoWin.style.top = y + 'px';
}

/** Hide info window with smooth exit */
function hideInfoWindow() {
  if (infoWinResizeObserver) {
    infoWinResizeObserver.disconnect();
    infoWinResizeObserver = null;
  }
  const infoWin = document.getElementById('map-info-window');
  if (infoWin) {
    infoWin.style.transform = 'translateY(8px) scale(0.97)';
    infoWin.style.opacity = '0';
    setTimeout(() => { infoWin.style.display = 'none'; infoWin.style.pointerEvents = 'none'; }, 200);
  }
}

/** Clear all POI entities from the map */
function clearPOIs(viewer) {
  poiEntities.forEach(e => viewer.entities.remove(e));
  poiEntities = [];
}

/** Build a cache key for POI results (rounded to ~1km grid + radius) */
function poiCacheKey(lat, lon, radius) {
  const gridLat = Math.round(lat / 0.01) * 0.01; // ~1km grid
  const gridLon = Math.round(lon / 0.01) * 0.01;
  return `${gridLat.toFixed(4)},${gridLon.toFixed(4)},${radius}`;
}

/** Get cached POI results if still fresh */
function getCachedPois(lat, lon, radius) {
  const key = poiCacheKey(lat, lon, radius);
  const entry = POI_CACHE[key];
  if (!entry) return null;
  if (Date.now() - entry.ts > POI_CACHE_TTL_MS) {
    delete POI_CACHE[key];
    return null;
  }
  return entry.data;
}

/** Cache POI results with LRU eviction when cache exceeds max size */
function setCachedPois(lat, lon, radius, data) {
  const key = poiCacheKey(lat, lon, radius);
  POI_CACHE[key] = { ts: Date.now(), data };
  POI_CACHE_ORDER.push(key);
  if (POI_CACHE_ORDER.length > POI_CACHE_MAX_SIZE) {
    const oldest = POI_CACHE_ORDER.shift();
    delete POI_CACHE[oldest];
  }
}

/** Check if camera moved enough to warrant a POI refresh */
function shouldRefreshPois(lat, lon, alt) {
  if (!lastPoiCenter) return true;
  const dLat = lat - lastPoiCenter.lat;
  const dLon = lon - lastPoiCenter.lon;
  // Approximate meters: 1 deg lat ≈ 111km, 1 deg lon ≈ 111km * cos(lat)
  const metersPerDegLat = 111000;
  const metersPerDegLon = 111000 * Math.cos(lat * Math.PI / 180);
  const distM = Math.sqrt((dLat * metersPerDegLat) ** 2 + (dLon * metersPerDegLon) ** 2);
  const altChanged = lastPoiCenter.alt && alt > 0
    ? Math.abs(alt - lastPoiCenter.alt) / Math.max(alt, lastPoiCenter.alt) > (POI_REFRESH_MIN_ZOOM_RATIO - 1)
    : false;
  return distM > POI_REFRESH_MIN_DISTANCE_M || altChanged;
}

/**
 * Ground resolution in metres per CSS pixel for the live camera.
 *
 * This app renders in SCENE2D, where Cesium maps the camera height onto the
 * visible view width: at 14 km on a 1440 px canvas the real scale is 9.7 m/px.
 * The perspective formula (2·h·tan(fov/2)) said 26.6 m/px — 2.7x too coarse,
 * which is what collapsed a whole city into a single cluster badge. The 3D
 * branch keeps the perspective formula for completeness.
 */
function viewportMetersPerPixel(scene3d) {
  const { Cesium } = globalThis;
  const scene = scene3d.scene;
  const cart = scene3d.camera.positionCartographic;
  const width = scene.canvas.clientWidth || 1440;
  const height = cart.height;
  if (!(height > 0)) return 1;

  if (scene.mode === Cesium.SceneMode.SCENE2D) {
    // Camera height is the visible width in metres in 2D.
    return height / width;
  }
  const lat = Cesium.Math.toDegrees(cart.latitude);
  return groundMetersPerPixel(height, lat, scene.canvas.clientHeight || 900);
}

/**
 * POI clustering in screen space (see ui/markerClustering.js).
 * A fixed 1.5 km grid over-clustered when zoomed in and under-clustered at
 * high latitudes; deriving the cell size from metres-per-pixel keeps clusters
 * about 56 px wide at every zoom level.
 * Returns { clusters, singletons } in the shape the marker layer expects.
 */
function clusterPois(results, scale) {
  const grouped = clusterMarkers(results, { metersPerPixel: scale, radiusPx: 44 });
  const clusters = [];
  const singletons = [];

  for (const group of grouped) {
    if (group.count === 1) {
      singletons.push(group.members[0]);
      continue;
    }
    const dominant = group.members[0];
    clusters.push({
      lat: group.lat,
      lon: group.lon,
      count: group.count,
      members: group.members,
      color: poiColorFor(dominant.title),
      categoryKey: categoryKeyFor(dominant.title),
    });
  }

  return { clusters, singletons };
}

/**
 * Cluster badge: dark core, coloured ring, white count.
 * Deliberately the inverse of a single marker (solid colour, white glyph) so a
 * cluster never reads as just another place pin at a glance.
 */
function clusterSvg(count, color) {
  const label = count > 99 ? '99+' : String(count);
  const fontSize = label.length > 2 ? 7.6 : 9.6;
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="52" height="52" viewBox="0 0 24 24">
      <defs>
        <filter id="cs" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dx="0" dy="0.6" stdDeviation="0.6" flood-color="#000000" flood-opacity="0.55"/>
        </filter>
      </defs>
      <circle cx="12" cy="12" r="10.2" fill="#0b0e14" fill-opacity="0.94" stroke="${color}" stroke-width="2.4" filter="url(#cs)"/>
      <text x="12" y="12" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="Inter, sans-serif" font-weight="700" font-size="${fontSize}" letter-spacing="-0.2">${label}</text>
    </svg>
  `;
}

/** Single place marker: solid category colour, white ring and glyph, soft shadow. */
function markerSvg(color, iconPath) {
  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24">
      <defs>
        <filter id="ms" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dx="0" dy="0.7" stdDeviation="0.7" flood-color="#000000" flood-opacity="0.5"/>
        </filter>
      </defs>
      <circle cx="12" cy="12" r="10" fill="${color}" filter="url(#ms)"/>
      <circle cx="12" cy="12" r="10" fill="none" stroke="#ffffff" stroke-opacity="0.82" stroke-width="1.1"/>
      <g fill="none" stroke="#ffffff" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">${iconPath}</g>
    </svg>
  `;
}

/** Fetch Wikipedia geosearch results near camera and create POI entities */
async function refreshPOIs(viewer) {
  if (!viewer) return;
  const Cesium = globalThis.Cesium;
  const pc = viewer.camera.positionCartographic;
  const lat = Cesium.Math.toDegrees(pc.latitude);
  const lon = Cesium.Math.toDegrees(pc.longitude);
  const alt = pc.height;

  if (alt > POI_MAX_ALTITUDE) {
    clearPOIs(viewer);
    lastPoiCenter = null;
    return;
  }

  // Smart refresh: skip if camera hasn't moved significantly
  if (!shouldRefreshPois(lat, lon, alt)) return;

  // Check cache first
  const cached = getCachedPois(lat, lon, POI_RADIUS);
  let results;
  if (cached) {
    results = cached;
  } else {
    try {
      results = await fetchJSON('/api/wikipedia', { lat, lon, radius: POI_RADIUS, limit: 30 });
      setCachedPois(lat, lon, POI_RADIUS, results);
    } catch (e) {
      console.warn('Wikipedia POI fetch failed:', e);
      clearPOIs(viewer);
      return;
    }
  }

  clearPOIs(viewer);
  lastPoiCenter = { lat, lon, alt };

  const showLabels = alt < POI_LABEL_ALTITUDE;

  const scale = viewportMetersPerPixel(viewer);

  const { clusters, singletons } = clusterPois(results, scale);
  let labelsLeft = 24;

  // Create cluster entities (zoomed out)
  clusters.forEach((c) => {
    // One accent ring for every cluster: a mixed group has no meaningful single
    // category colour, and the ring is what separates "group" from "place".
    const imageUri = svgDataUri(`cluster:${Math.min(c.count, 100)}`, () => clusterSvg(c.count, '#ff8a3d'));
    const pos = Cesium.Cartesian3.fromDegrees(c.lon, c.lat, alt * 0.25 + 30);
    const entity = viewer.entities.add({
      name: `${c.count} places`,
      position: pos,
      billboard: {
        image: imageUri,
        width: 46,
        height: 46,
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        // Clusters keep 80% of their size across the whole zoom range instead
        // of shrinking to a third, so the count stays readable from orbit.
        scaleByDistance: new Cesium.NearFarScalar(600, 1.15, 400000, 0.8),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 400000),
      },
      description: c.count + ' places in this area',
      lat: c.lat,
      lon: c.lon,
      _cluster: true,
      _clusterMembers: c.members,
      _color: c.color,
      _isCluster: true,
    });
    poiEntities.push(entity);
  });

  // Create individual POI entities (zoomed in)
  // Labels are decluttered after the next render (see applyLabelDeclutter).
  singletons.forEach((r) => {
    const color = poiColorFor(r.title);
    const categoryKey = categoryKeyFor(r.title);
    const iconPath = POI_ICONS[categoryKey] || POI_ICONS.default;

    const imageUri = svgDataUri(`marker:${color}:${categoryKey}`, () => markerSvg(color, iconPath));
    const pos = Cesium.Cartesian3.fromDegrees(r.lon, r.lat, alt * 0.25 + 30);
    const entity = viewer.entities.add({
      name: r.title,
      position: pos,
      billboard: {
        image: imageUri,
        width: 36,
        height: 36,
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        // Slightly larger when close (easier to hit), never below ~65% when
        // far: markers used to fade to 10 px and became unclickable.
        scaleByDistance: new Cesium.NearFarScalar(500, 1.25, 80000, 0.65),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 160000),
      },
      label: {
        // Long Wikipedia titles were 240 px wide, so at street zoom they could
        // never sit next to a neighbour and every second name was dropped.
        text: r.title.length > 30 ? `${r.title.slice(0, 29).trimEnd()}…` : r.title,
        font: '600 12px Inter, sans-serif',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.fromCssColorString('#0b0e14'),
        outlineWidth: 4,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -23),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        scaleByDistance: new Cesium.NearFarScalar(400, 1.0, 20000, 0.45),
        // Only the first 24 labels are drawn; overlaps are removed below.
        show: showLabels && labelsLeft-- > 0,
      },
      description: r.title,
      lat: r.lat,
      lon: r.lon,
      pageid: r.pageid,
      _color: color,
    });
    poiEntities.push(entity);
  });

  // Screen-space label declutter. It has to run AFTER a frame has rendered: in
  // SCENE2D the projection APIs return stale/absurd coordinates (tens of
  // millions of pixels) until the camera change has been applied to the frame
  // state, which is why an in-loop version never hid anything.
  if (pendingDeclutter) {
    viewer.scene.postRender.removeEventListener(pendingDeclutter);
    pendingDeclutter = null;
  }
  if (showLabels) {
    pendingDeclutter = () => {
      pendingDeclutter = null;
      applyLabelDeclutter(scale);
    };
    viewer.scene.postRender.addEventListener(pendingDeclutter);
  }
}

/**
 * Place labels for the current camera scale using the active label mode.
 *
 * Done in metres rather than pixels: `scene.cartesianToCanvasCoordinates` and
 * its siblings return nonsense in this SCENE2D setup (tens of millions of
 * pixels), so screen-space collision silently hid every label. The current
 * metres-per-pixel is exact, so converting label sizes into metres is both
 * correct and cheap (no per-marker projection).
 *
 * Pinned labels (selected place / hovered marker) are placed first and are
 * never hidden; ordinary labels fill whatever space is left, according to the
 * mode's budget.
 */
function applyLabelDeclutter(mpp) {
  labelMpp = mpp;
  const Cesium = globalThis.Cesium;
  const metresPerDegree = 111320;
  const policy = labelPolicy(labelMode, { pinned: pinnedEntities.size });
  const placed = [];

  // Cluster badges are obstacles (a name must not sit on top of a count), but
  // individual pins are not: treating every pin as an obstacle at street zoom
  // dropped almost every label, and a name next to another pin reads fine.
  for (const entity of poiEntities) {
    if (!entity._isCluster) continue;
    const lat = entity._lat ?? entity.lat;
    const lon = entity._lon ?? entity.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const half = 25 * mpp;
    placed.push({ lat, lon, halfW: half, halfH: half, owner: entity });
  }

  // Pinned first, so a selected place always keeps its name.
  const ordered = poiEntities
    .filter((entity) => entity.label && !entity._isCluster)
    .sort((a, b) => Number(pinnedEntities.has(b)) - Number(pinnedEntities.has(a)));

  let unpinnedPlaced = 0;

  for (const entity of ordered) {
    const pinned = pinnedEntities.has(entity);
    if (!pinned && unpinnedPlaced >= policy.unpinnedBudget) {
      entity.label.show = false;
      continue;
    }
    const lat = entity._lat ?? entity.lat;
    const lon = entity._lon ?? entity.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      entity.label.show = false;
      continue;
    }
    const text = String(entity.label.text);
    const width = Math.min(240, 14 + text.length * 6.4);
    const halfW = (width / 2) * mpp;
    const halfH = 9 * mpp;
    const metresPerLon = metresPerDegree * Math.cos((lat * Math.PI) / 180);

    let chosen = null;
    for (const offsetPx of policy.candidates) {
      const boxLat = lat + (-offsetPx * mpp) / metresPerDegree;
      const clashes = placed.some((p) => {
        if (p.owner === entity) return false;
        const dx = Math.abs((lon - p.lon) * metresPerLon);
        const dy = Math.abs((boxLat - p.lat) * metresPerDegree);
        return dx < halfW + p.halfW && dy < halfH + p.halfH;
      });
      if (!clashes) {
        chosen = { offsetPx, boxLat };
        break;
      }
    }

    // A pinned name is shown even when it must overlap: hiding the place the
    // user just selected is worse than a little crowding.
    if (!chosen) {
      if (!pinned) {
        entity.label.show = false;
        continue;
      }
      chosen = { offsetPx: -23, boxLat: lat + (23 * mpp) / metresPerDegree };
    }

    entity.label.show = true;
    entity.label.pixelOffset = new Cesium.Cartesian2(0, chosen.offsetPx);
    placed.push({ lat: chosen.boxLat, lon, halfW, halfH, owner: entity });
    if (!pinned) unpinnedPlaced += 1;
  }
}

/** Re-run the (cheap) label plan once the next frame knows the real camera. */
function scheduleLabelRefresh() {
  const viewer = window.__mapEngineViewer;
  if (!viewer || pendingDeclutter) return;
  pendingDeclutter = () => {
    pendingDeclutter = null;
    applyLabelDeclutter(labelMpp);
  };
  viewer.scene.postRender.addEventListener(pendingDeclutter);
}

/** Keep a marker's name visible regardless of the mode (selection / hover). */
function pinLabel(entity, pinned = true) {
  if (!entity || entity._isCluster || !entity.label) return;
  const had = pinnedEntities.has(entity);
  if (pinned === had) return;
  if (pinned) pinnedEntities.add(entity);
  else pinnedEntities.delete(entity);
  scheduleLabelRefresh();
}

/** Setup camera move handler to refresh POIs based on zoom level */
function setupPOIRefresh(viewer, { isMeasurementActive } = {}) {
  if (!viewer) return;

  // Refresh only after the camera SETTLES (700ms of quiet). The old 250ms
  // debounce rebuilt ~30 billboards — each with a fresh data-URL SVG — several
  // times during a single drag, which is what made panning feel sticky.
  viewer.camera.changed.addEventListener(() => {
    if (poiWatchTimeout) clearTimeout(poiWatchTimeout);
    poiWatchTimeout = setTimeout(() => refreshPOIs(viewer), 700);
  });

  setTimeout(() => refreshPOIs(viewer), 800);

  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  const canvas = viewer.scene.canvas;
  handler.setInputAction(async (click) => {
    // Skip POI interaction when measurement mode is active
    if (isMeasurementActive && isMeasurementActive()) return;
    // Convert canvas-relative click position to window coordinates for scene.pick()
    const rect = canvas.getBoundingClientRect();
    // scene.pick expects canvas-relative coordinates (see hover handling).
    const windowPos = new Cesium.Cartesian2(click.position.x, click.position.y);
    const picked = viewer.scene.pick(windowPos);

    if (picked && picked.id) {
      const entity = picked.id;

      // Cluster badges are handled before the single-place path: they carry
      // lat/lon too, so without this guard they would open the place card.
      if (entity._isCluster) {
        const { Cesium } = globalThis;
        const members = entity._clusterMembers || [];
        const clat = entity.lat;
        const clon = entity.lon;
        if (clat !== undefined && clon !== undefined) {
          const currentAlt = viewer.camera.positionCartographic.height;
          const coordinator = window.__mapEngineCamera;
          const flight = {
            destination: Cesium.Cartesian3.fromDegrees(clon, clat, Math.max(currentAlt * 0.25, 300)),
            duration: 1.5,
            complete: () => { refreshPOIs(viewer); },
          };
          if (coordinator) coordinator.flyTo(flight, { source: 'cluster-zoom' });
          else viewer.camera.flyTo(flight);
          updateCoords(clat, clon);
          showToast(`Zooming to ${entity.name}`);
        }
        return;
      }

      const lat = entity._lat || entity.lat;
      const lon = entity._lon || entity.lon;
      const title = entity._name || entity.name || entity.description;

      if (lat && lon) {
        const screenX = click.position.x + rect.left;
        const screenY = click.position.y + rect.top;

        // Fetch detailed info for the clicked POI
        try {
          const results = await fetchJSON('/api/wikipedia', { lat, lon, radius: 200, limit: 1 });
          const place = results[0] || { title, lat, lon, pageid: entity.pageid, dist: 0 };
          try {
            const extData = await fetchJSON('/api/wikipedia-extract', { pageid: place.pageid });
            place.extract = extData.extract || '';
          } catch (_) { place.extract = ''; }
          showInfoWindow(place, screenX, screenY);
        } catch (_) {
          showInfoWindow({ title, lat, lon, dist: 0, extract: '' }, screenX, screenY);
        }
        return;
      }
    }

    // Fallback: reverse geocode the map click
    const ray = viewer.camera.getPickRay(click.position);
    const pick = viewer.scene.globe.pick(ray, viewer.scene);
    if (!pick) return;
    const cartographic = Cesium.Cartographic.fromCartesian(pick);
    const lat = Cesium.Math.toDegrees(cartographic.latitude);
    const lon = Cesium.Math.toDegrees(cartographic.longitude);
    updateCoords(lat, lon);

    try {
      const place = await fetchJSON('/api/reverse-geocode', { lat, lon });
      renderPlaceInfo({
        name: place.name,
        shortName: place.name,
        lat,
        lon,
        city: place.address.city || place.address.town || '',
        state: place.address.state || '',
        country: place.address.country || '',
        postcode: place.address.postcode || '',
        type: place.type,
      });
    } catch (e) {
      console.warn('Reverse geocode failed:', e);
      renderPlaceInfo({ name: 'Unknown location', shortName: 'Unknown', lat, lon, type: 'coordinate' });
    }
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // --- Hover tooltips for POI markers + coordinate display (single handler) ---
  // Mouse-move used to run a globe ray-pick AND a scene.pick for every event, so
  // a fast drag queued dozens of picks per frame. Coalesce to one per animation
  // frame, and cap the (expensive) globe pick at ~20 Hz.
  let lastHoveredEntity = null;
  let hoverDebounce = null;
  let pendingMove = null;
  let moveFrame = 0;
  let lastCoordAt = 0;

  const processMove = () => {
    moveFrame = 0;
    const move = pendingMove;
    pendingMove = null;
    if (!move) return;

    // Cesium's MOUSE_MOVE payload is { startPosition, endPosition }: there is no
    // `position` field, so reading move.position threw on every mouse move and
    // the hover tooltip never appeared at all.
    const pos = move.endPosition || move.position;
    if (!pos) return;

    const rect = canvas.getBoundingClientRect();
    // `scene.pick` expects canvas-relative coordinates. Adding the canvas page
    // offset (56 px under the toolbar) pushed every hover pick below the pin it
    // was aimed at.
    const pickPos = new Cesium.Cartesian2(pos.x, pos.y);
    const clientX = pos.x + rect.left;
    const clientY = pos.y + rect.top;

    // Coordinate display — throttled; the readout cannot show more than this.
    const now = performance.now();
    if (now - lastCoordAt >= 50) {
      lastCoordAt = now;
      const ray = viewer.camera.getPickRay(pos);
      const pick = ray ? viewer.scene.globe.pick(ray, viewer.scene) : null;
      if (pick) {
        const cartographic = Cesium.Cartographic.fromCartesian(pick);
        updateCoords(Cesium.Math.toDegrees(cartographic.latitude), Cesium.Math.toDegrees(cartographic.longitude));
      }
    }

    // POI hover tooltip (debounced)
    if (hoverDebounce) clearTimeout(hoverDebounce);
    hoverDebounce = setTimeout(() => {
      const picked = viewer.scene.pick(pickPos);
      const entity = (picked && picked.id) ? picked.id : null;
      const isPoi = entity && (entity._lat !== undefined || entity.lat !== undefined);

      if (isPoi && entity !== lastHoveredEntity) {
        if (lastHoveredEntity) pinLabel(lastHoveredEntity, false);
        lastHoveredEntity = entity;
        // In the on-demand / selected modes the name appears with the tooltip.
        pinLabel(entity, true);
        showPoiTooltip(entity, clientX, clientY);
      } else if (!isPoi && lastHoveredEntity) {
        pinLabel(lastHoveredEntity, false);
        lastHoveredEntity = null;
        hidePoiTooltip();
      }
    }, 40);
  };

  handler.setInputAction((move) => {
    pendingMove = move;
    if (!moveFrame) moveFrame = requestAnimationFrame(processMove);
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

  // Hide tooltip when mouse leaves canvas
  canvas.addEventListener('mouseleave', () => {
    if (lastHoveredEntity) pinLabel(lastHoveredEntity, false);
    lastHoveredEntity = null;
    hidePoiTooltip();
  });
}

  async function fetchJSON(path, params = {}, signal = null) {
  const qs = new URLSearchParams(params).toString();
  // `signal` lets a newer keystroke cancel the in-flight request so a slow
  // response can never overwrite fresher suggestions.
  const res = await fetch(`${API_BASE}${path}?${qs}`, signal ? { signal } : undefined);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Detail-row icons — a matched 18px stroked set. These replace the old
 * Material Symbols ligatures, which needed a webfont to be loaded before they
 * resolved and rendered as raw words ("location_city") when it had not.
 */
const DETAIL_ICONS = {
  location_city: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V8l7-4 7 4v13"/><path d="M9 21v-5h6v5"/><path d="M9 10h1M14 10h1M9 13h1M14 13h1"/></svg>',
  public: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.4 3.9 5.6 3.9 9S14.5 18.6 12 21c-2.5-2.4-3.9-5.6-3.9-9S9.5 5.4 12 3z"/></svg>',
  local_post_office: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M7 15h4"/></svg>',
  category: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>',
  gps_fixed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 6.5 6.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.2 2 2 0 0 1 6.5 3z"/></svg>',
  web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17"/><path d="M12 3c2.3 2.4 3.6 5.6 3.6 9s-1.3 6.6-3.6 9c-2.3-2.4-3.6-5.6-3.6-9S9.7 5.4 12 3z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/></svg>',
  access_time: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2"/></svg>',
  attach_money: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5v19"/><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3S9 10.5 12 10.5s4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3"/></svg>',
  distance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20L20 4"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/></svg>',
};

/** Format a place detail row */
function detailRow(icon, label, value) {
  if (!value) return '';
  const glyph = DETAIL_ICONS[icon] || DETAIL_ICONS.category;
  return `
    <div class="place-detail-row">
      <span class="place-detail-icon" aria-hidden="true">${glyph}</span>
      <span class="place-detail-body">
        <span class="place-detail-label">${label}</span>
        <span class="place-detail-value">${value}</span>
      </span>
    </div>`;
}

/** Trim text on a word boundary for card summaries. */
function truncateText(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max).trim()}…`;
}

/** Cached Wikipedia photo + summary lookups, keyed by page id or location. */
const PLACE_MEDIA_CACHE = new Map();
let placeMediaToken = 0;

async function resolvePlaceMedia(place) {
  const hasGeo = Number.isFinite(place.lat) && Number.isFinite(place.lon);
  const key = place.pageid ? `id:${place.pageid}` : hasGeo ? `geo:${place.lat.toFixed(3)},${place.lon.toFixed(3)}` : null;
  if (!key) return { image: '', extract: '' };
  if (PLACE_MEDIA_CACHE.has(key)) return PLACE_MEDIA_CACHE.get(key);

  const pending = (async () => {
    try {
      let pageid = place.pageid;
      if (!pageid && hasGeo) {
        // Radius 300m used to return whatever building was closest: choose
        // Sarajevo and the panel showed a handball club. Search wider and
        // prefer the article whose title matches the place first.
        const near = await fetchJSON('/api/wikipedia', { lat: place.lat, lon: place.lon, radius: 4000, limit: 10 });
        const wanted = String(place.shortName || place.name || '').toLowerCase().replace(/\(.*?\)/g, '').trim();
        const match = wanted
          ? near.find((r) => r.title.toLowerCase() === wanted) ||
            near.find((r) => r.title.toLowerCase().startsWith(wanted) || wanted.startsWith(r.title.toLowerCase()))
          : null;
        pageid = (match || near[0])?.pageid;
      }
      if (!pageid) return { image: '', extract: '' };
      const data = await fetchJSON('/api/wikipedia-extract', { pageid });
      return {
        image: data.image || data.thumbnail || '',
        extract: data.extract || '',
        title: data.title || '',
      };
    } catch {
      return { image: '', extract: '' };
    }
  })();

  PLACE_MEDIA_CACHE.set(key, pending);
  return pending;
}

/** Fill the hero photo + article summary after the card is on screen. */
async function hydratePlaceMedia(place) {
  const token = ++placeMediaToken;
  const hero = document.getElementById('place-hero');
  const heroImg = document.getElementById('place-hero-img');
  const heroAttrib = document.getElementById('place-hero-attrib');
  if (!hero || !heroImg) return;

  hero.classList.add('is-loading');
  const media = await resolvePlaceMedia(place);
  if (token !== placeMediaToken) return;
  hero.classList.remove('is-loading');

  const image = place.image || media.image || '';
  if (image) {
    heroImg.onload = () => {
      if (token === placeMediaToken) hero.classList.add('has-image');
    };
    heroImg.onerror = () => {
      heroImg.removeAttribute('src');
      hero.classList.remove('has-image');
    };
    heroImg.alt = place.shortName || place.name || 'Place photo';
    heroImg.src = image;
    if (heroAttrib && !heroAttrib.textContent) heroAttrib.textContent = 'Photo — Wikimedia Commons';
  }

  const summary = place.extract || media.extract || '';
  const desc = document.getElementById('place-description');
  if (desc) {
    desc.textContent = summary ? truncateText(summary, 420) : '';
    desc.style.display = summary ? 'block' : 'none';
  }
}

/** Open the info panel on the landmark nearest the camera. */
async function showNearbyPlaceCard(viewer) {
  const info = document.getElementById('place-info');
  if (info && info.style.display === 'block') return;
  const { Cesium } = globalThis;
  const target = viewer || window.__mapEngineViewer;
  if (!target || !target.camera) return;

  const cart = target.camera.positionCartographic;
  const lat = Cesium.Math.toDegrees(cart.latitude);
  const lon = Cesium.Math.toDegrees(cart.longitude);

  renderPlaceInfo({ name: 'Looking around…', shortName: 'Looking around…', lat, lon, type: 'landmark' });

  try {
    const results = await fetchJSON('/api/wikipedia', { lat, lon, radius: 6000, limit: 1 });
    const p = results && results[0];
    if (p) {
      renderPlaceInfo({
        name: p.title,
        shortName: p.title,
        lat: p.lat,
        lon: p.lon,
        pageid: p.pageid,
        dist: p.dist,
        type: 'landmark',
      });
    } else {
      renderPlaceInfo({ name: 'Map centre', shortName: 'Map centre', lat, lon, type: 'coordinate' });
    }
  } catch {
    renderPlaceInfo({ name: 'Place details unavailable', shortName: 'Map centre', lat, lon, type: 'coordinate' });
  }
}

/** Render place info in the right panel (with business details) */
function renderPlaceInfo(place) {
  const panel = document.getElementById('info-panel');
  const empty = document.getElementById('info-panel-empty');
  const info = document.getElementById('place-info');
  const nameEl = document.getElementById('place-name');
  const addrEl = document.getElementById('place-address');
  const detailsEl = document.getElementById('place-details');
  const actionsEl = document.getElementById('place-actions');

  if (!panel || !nameEl) return;

  // Reverse geocoding puts the whole chain in `name`; a card headed by four
  // lines of address is unreadable, so keep street + settlement.
  const rawTitle = String(place.shortName || place.name || 'Unknown');
  const titleParts = rawTitle.split(',').map((part) => part.trim()).filter(Boolean);
  const title = titleParts.length > 2 ? titleParts.slice(0, 2).join(', ') : rawTitle;
  nameEl.textContent = title;

  // Reverse geocoding returns whole address chains in each field ("Sarajevo,
  // Mjedenica mahala..., Kanton Sarajevo, Federacija BiH, 71000..."), which
  // printed as four wrapped lines. Keep the leading part of each.
  const firstPart = (value) => String(value || '').split(',')[0].trim();
  addrEl.textContent = [firstPart(place.city), firstPart(place.state), firstPart(place.country)]
    .filter(Boolean)
    .join(', ') || place.name || '';

  const panelTitle = document.getElementById('info-panel-title');
  if (panelTitle) panelTitle.textContent = title;

  // Hero media: known photos render immediately, otherwise a category-tinted
  // placeholder holds the space while the Wikipedia photo resolves.
  const hero = document.getElementById('place-hero');
  const heroImg = document.getElementById('place-hero-img');
  const heroIcon = document.getElementById('place-hero-icon');
  const heroBadge = document.getElementById('place-hero-badge');
  const heroAttrib = document.getElementById('place-hero-attrib');
  const colour = poiColorFor(title);
  if (hero) {
    hero.style.setProperty('--hero-color', colour);
    hero.classList.remove('has-image', 'is-loading');
  }
  if (heroImg) {
    heroImg.removeAttribute('src');
    heroImg.alt = title;
  }
  if (heroAttrib) heroAttrib.textContent = '';
  if (heroIcon) heroIcon.innerHTML = DETAIL_ICONS.category;
  if (heroBadge) {
    // Search results carry a canonical kind (city, region, street...); the POI
    // category table only knows landmark-ish types, which is why a city used
    // to be labelled "LANDMARK".
    heroBadge.textContent = SEARCH_KIND_LABELS[classifyResult(place)] || categoryLabelFor(title);
    heroBadge.style.color = colour;
    heroBadge.style.borderColor = `${colour}66`;
  }
  if (place.image && heroImg) {
    heroImg.onload = () => hero && hero.classList.add('has-image');
    heroImg.src = place.image;
    if (heroAttrib) heroAttrib.textContent = 'Photo — Wikimedia Commons';
  }

  const rows = [];
  if (place.dist !== undefined && place.dist !== null) {
    const dist = Number(place.dist);
    if (Number.isFinite(dist)) {
      rows.push(detailRow('distance', 'Distance', dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`));
    }
  }
  if (place.city) rows.push(detailRow('location_city', 'City', place.city));
  if (place.state) rows.push(detailRow('location_city', 'State', place.state));
  if (place.country) rows.push(detailRow('public', 'Country', place.country));
  if (place.postcode) rows.push(detailRow('local_post_office', 'Postcode', place.postcode));
  if (place.type) {
    // Raw provider tags ("public") are not labels a person can read.
    const kindLabel = SEARCH_KIND_LABELS[classifyResult(place)] || categoryLabelFor(title);
    rows.push(detailRow('category', 'Category', kindLabel));
  }
  if (place.lat !== undefined && place.lon !== undefined) {
    rows.push(detailRow('gps_fixed', 'Coordinates', `${place.lat.toFixed(4)}, ${place.lon.toFixed(4)}`));
  }

  // Business details section
  const businessRows = [];
  if (place.phone) businessRows.push(detailRow('phone', 'Phone', place.phone));
  if (place.website) businessRows.push(detailRow('web', 'Website', place.website));
  if (place.rating) businessRows.push(detailRow('star', 'Rating', place.rating));
  if (place.hours) businessRows.push(detailRow('access_time', 'Hours', place.hours));
  if (place.priceLevel) businessRows.push(detailRow('attach_money', 'Price', place.priceLevel));
  if (place.categories) businessRows.push(detailRow('category', 'Categories', place.categories));

  if (businessRows.length > 0) {
    rows.push(`
      <div style="border-top:1px solid rgba(236,238,244,0.08);padding-top:8px;margin-top:8px">
        <div style="font-weight:600;font-size:0.8rem;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:6px;color:#e8eaf0">Business</div>
        ${businessRows.join('')}
      </div>
    `);
  }

  detailsEl.innerHTML = rows.join('');

  // Article summary sits under the facts and fills in together with the photo.
  let descriptionEl = document.getElementById('place-description');
  if (!descriptionEl) {
    descriptionEl = document.createElement('p');
    descriptionEl.id = 'place-description';
    descriptionEl.className = 'place-description';
    detailsEl.insertAdjacentElement('afterend', descriptionEl);
  }
  descriptionEl.textContent = place.extract ? truncateText(place.extract, 420) : '';
  descriptionEl.style.display = place.extract ? 'block' : 'none';

  // Action buttons
  actionsEl.innerHTML = `
    <button id="dir-btn" type="button" style="background:#ff8a3d;color:#05060b">Directions</button>
    <button id="share-btn" type="button">Share</button>
    <button id="nav-btn" type="button">Start Navigation</button>
  `;

  const dirBtn = document.getElementById('dir-btn');
  if (dirBtn) {
    dirBtn.onclick = () => openNavigationPanel(place);
  }

  const shareBtn = document.getElementById('share-btn');
  if (shareBtn) {
    shareBtn.onclick = async () => {
      const url = `${window.location.origin}?q=${encodeURIComponent(place.name)}&lat=${place.lat}&lon=${place.lon}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('Link copied to clipboard');
      } catch (e) {
        showToast('Failed to copy link');
      }
    };
  }

  const navBtn = document.getElementById('nav-btn');
  if (navBtn) {
    navBtn.onclick = () => startNavigation(place);
  }

  empty.style.display = 'none';
  info.style.display = 'block';
  panel.classList.add('open');

  hydratePlaceMedia(place);
}

/** Open the navigation/directions panel */
function openNavigationPanel(destPlace) {
  const panel = document.getElementById('info-panel');
  const content = document.getElementById('info-panel-content');
  const titleEl = document.getElementById('info-panel-title');

  if (!panel || !content || !titleEl) return;

  titleEl.textContent = 'Directions';

  content.innerHTML = `
    <div class="nav-panel" style="padding:0">
      <div style="padding:16px;border-bottom:1px solid rgba(236,238,244,0.08)">
        <div style="font-weight:600;font-size:0.8rem;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:12px;color:#e8eaf0">Get directions</div>

        <div style="display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;align-items:center;gap:10px;position:relative">
            <span class="material-symbols-outlined" style="color:#e8eaf0;font-size:1.1rem">my_location</span>
            <input type="text" id="nav-from" placeholder="Your location" style="flex:1;background:transparent;border:none;border-bottom:1px solid rgba(236,238,244,0.2);color:#e8eaf0;padding:8px 0;font-family:'Inter',sans-serif;font-size:0.9rem;outline:none" />
            <span class="material-symbols-outlined" style="color:rgba(236,238,244,0.3);font-size:1rem;cursor:pointer" id="nav-swap" title="Swap">swap_horiz</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;position:relative">
            <span class="material-symbols-outlined" style="color:#ff8a3d;font-size:1.1rem">place</span>
            <input type="text" id="nav-to" placeholder="Destination" value="${destPlace.shortName || destPlace.name}" style="flex:1;background:transparent;border:none;border-bottom:1px solid rgba(236,238,244,0.2);color:#e8eaf0;padding:8px 0;font-family:'Inter',sans-serif;font-size:0.9rem;outline:none" />
          </div>
          <div style="display:flex;gap:8px">
            <select id="nav-mode" style="background:transparent;border:1px solid rgba(236,238,244,0.2);color:#e8eaf0;padding:6px 10px;border-radius:0;font-family:'Inter',sans-serif;font-size:0.8rem">
              <option value="driving">Driving</option>
              <option value="walking">Walking</option>
              <option value="cycling">Cycling</option>
            </select>
            <button id="nav-go" type="button" style="background:#ff8a3d;color:#05060b;border:none;padding:6px 16px;border-radius:4px;cursor:pointer;font-weight:600;font-size:0.85rem">Get route</button>
          </div>
        </div>
      </div>

      <div id="nav-result" style="padding:16px;display:none">
        <div style="font-weight:600;font-size:0.8rem;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:8px;color:#e8eaf0">Route summary</div>
        <div id="nav-distance" style="font-size:1rem;color:#e8eaf0;margin-bottom:4px">Distance: --</div>
        <div id="nav-duration" style="font-size:1rem;color:#e8eaf0;margin-bottom:4px">Duration: --</div>
        <div id="nav-steps" style="font-size:0.85rem;color:rgba(232,234,240,0.7);margin-bottom:8px">Steps: --</div>
        <div id="nav-turn-by-turn" style="max-height:300px;overflow-y:auto"></div>
      </div>

      <div style="padding:16px;text-align:center;color:rgba(232,234,240,0.5)">
        <p style="margin:0">Enter origin and destination to get turn-by-turn navigation</p>
      </div>
    </div>
  `;

  panel.classList.add('open');

  // Wire up navigation controls
  const fromInput = document.getElementById('nav-from');
  const toInput = document.getElementById('nav-to');
  const modeSelect = document.getElementById('nav-mode');
  const goBtn = document.getElementById('nav-go');
  const swapBtn = document.getElementById('nav-swap');

  if (swapBtn) {
    swapBtn.onclick = () => {
      const tmp = fromInput.value;
      fromInput.value = toInput.value;
      toInput.value = tmp;
    };
  }

  if (goBtn) {
    goBtn.onclick = async () => {
      const fromVal = fromInput.value.trim();
      const toVal = toInput.value.trim();
      const mode = modeSelect ? modeSelect.value : 'driving';

      if (!toVal) {
        showToast('Please enter a destination');
        return;
      }

      // If origin not set, try to use current map center
      let fromLat, fromLon, toLat, toLon;

      try {
        // Geocode destination first
        const toResults = await fetchJSON('/api/search', { q: toVal, limit: 1 });
        if (!toResults || toResults.length === 0) {
          showToast('Destination not found');
          return;
        }
        toLat = toResults[0].lat;
        toLon = toResults[0].lon;

        if (fromVal) {
          const fromResults = await fetchJSON('/api/search', { q: fromVal, limit: 1 });
          if (!fromResults || fromResults.length === 0) {
            showToast('Origin not found');
            return;
          }
          fromLat = fromResults[0].lat;
          fromLon = fromResults[0].lon;
        } else {
          // Use current camera position as origin
          const { Cesium } = globalThis;
          const navViewer = window.__mapEngineViewer || viewer;
          const cart = Cesium.Cartographic.fromCartesian(navViewer.camera.position);
          fromLat = Cesium.Math.toDegrees(cart.latitude);
          fromLon = Cesium.Math.toDegrees(cart.longitude);
        }

        // Get route
        const route = await fetchJSON('/api/route', {
          from_lat: fromLat,
          from_lon: fromLon,
          to_lat: toLat,
          to_lon: toLon,
          profile: mode,
        });

        showNavResult(route, fromLat, fromLon, toLat, toLon, toResults[0]);
      } catch (e) {
        console.warn('Navigation failed:', e);
        showToast('Failed to calculate route');
      }
    };
  }
}

/** Show navigation result with turn-by-turn directions */
function showNavResult(route, fromLat, fromLon, toLat, toLon, destPlace) {
  const navResult = document.getElementById('nav-result');
  const navDistance = document.getElementById('nav-distance');
  const navDuration = document.getElementById('nav-duration');
  const navSteps = document.getElementById('nav-steps');
  const navTbt = document.getElementById('nav-turn-by-turn');

  if (!navResult) return;

  navDistance.textContent = `Distance: ${(route.distance || 0).toFixed(2)} km`;
  navDuration.textContent = `Duration: ${Math.round((route.duration || 0) / 60)} min`;
  navSteps.textContent = `Steps: ${route.points ? route.points.length : 0}`;
  navResult.style.display = 'block';

  // Draw route line on map
  const { Cesium } = globalThis;
  const positions = route.points.map(p => Cesium.Cartesian3.fromDegrees(p.lng, p.lat));

  // Remove existing route entity
  if (window.__navRouteEntity) {
    viewer.entities.remove(window.__navRouteEntity);
  }

  window.__navRouteEntity = window.__mapEngineViewer.entities.add({
    name: 'Route',
    polyline: {
      positions: positions,
      width: 5,
      material: Cesium.Color.fromCssColorString('#ff8a3d'),
      depthTest: false,
    },
  });

  // Fly to route bounds
  window.__mapEngineViewer.camera.flyTo({
    destination: Cesium.Rectangle.fromCartesianArray(positions),
    padding: new Cesium.BoundingRectangle(50, 50, 50, 50),
    duration: 2,
  });

  // Simple turn-by-turn (placeholder since OSRM steps are not fetched)
  navTbt.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid rgba(236,238,244,0.06)">
      <span class="material-symbols-outlined" style="color:#ff8a3d">directions</span>
      <div>
        <div style="font-weight:600;color:#e8eaf0">Head to ${destPlace.shortName || destPlace.name}</div>
        <div style="font-size:0.85rem;color:rgba(232,234,240,0.6)">${(route.distance || 0).toFixed(2)} km • ${Math.round((route.duration || 0) / 60)} min</div>
      </div>
    </div>
  `;

  showToast('Route calculated');
}

/** Start navigation mode (simulated turn-by-turn) */
function startNavigation(destPlace) {
  const { Cesium } = globalThis;
  const navViewer = window.__mapEngineViewer || viewer;
  navViewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(destPlace.lon, destPlace.lat, 1000),
    duration: 1.5,
  });
  showToast(`Navigation started to ${destPlace.shortName || destPlace.name}`);

  // Show navigation HUD
  const navHud = document.createElement('div');
  navHud.id = 'nav-hud';
  navHud.style.cssText = `
    position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:300;
    background:rgba(5,6,11,0.95);border:1px solid rgba(236,238,244,0.2);border-radius:12px;
    padding:16px 24px;min-width:280px;box-shadow:0 8px 32px rgba(0,0,0,0.5);
    display:flex;flex-direction:column;gap:8px;
  `;
  navHud.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <div>
        <div style="font-size:0.75rem;letter-spacing:0.04em;text-transform:uppercase;color:rgba(232,234,240,0.5)">Next instruction</div>
        <div style="font-weight:600;color:#e8eaf0">Continue to ${destPlace.shortName || destPlace.name}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:1.2rem;font-weight:700;color:#ff8a3d">5.2 km</div>
        <div style="font-size:0.75rem;color:rgba(232,234,240,0.5)">8 min</div>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:12px">
      <span class="material-symbols-outlined" style="color:#ff8a3d;font-size:1.5rem">navigation</span>
      <div style="flex:1">
        <div style="font-size:0.8rem;color:rgba(232,234,240,0.6)">Destination</div>
        <div style="font-weight:600;color:#e8eaf0">${destPlace.shortName || destPlace.name}</div>
      </div>
      <button id="nav-stop" style="background:transparent;border:none;color:rgba(232,234,240,0.4);cursor:pointer;padding:4px">
        <span class="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </div>
  `;
  document.body.appendChild(navHud);

  const stopBtn = document.getElementById('nav-stop');
  if (stopBtn) {
    stopBtn.onclick = () => {
      navHud.remove();
      showToast('Navigation stopped');
    };
  }
}

/** Clear place info */
function clearPlaceInfo() {
  const panel = document.getElementById('info-panel');
  const empty = document.getElementById('info-panel-empty');
  const info = document.getElementById('place-info');
  if (!panel) return;
  empty.style.display = 'flex';
  info.style.display = 'none';
  panel.classList.remove('open');
}

/** Show toast notification */
function showToast(msg) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 3000);
}

/** Update coordinate display */
function updateCoords(lat, lon) {
  const latEl = document.getElementById('coords-lat');
  const lonEl = document.getElementById('coords-lon');
  if (latEl) latEl.textContent = lat.toFixed(4);
  if (lonEl) lonEl.textContent = lon.toFixed(4);
}

/** Initialize map features */
/** Compact label-mode control: a button, a menu, and a persisted choice. */
function setupLabelModeControl() {
  const button = document.getElementById('label-mode-btn');
  const menu = document.getElementById('label-mode-menu');
  if (!button || !menu) return null;

  const close = () => {
    menu.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    menu.classList.remove('hidden');
    button.setAttribute('aria-expanded', 'true');
  };

  const render = () => {
    const meta = LABEL_MODE_META[labelMode] || LABEL_MODE_META.auto;
    button.dataset.mode = labelMode;
    const value = button.querySelector('.label-mode-value');
    if (value) value.textContent = meta.short;
    button.title = `Labels: ${meta.label} — ${meta.hint}`;
    button.setAttribute('aria-label', `Labels: ${meta.label}`);
    menu.querySelectorAll('[data-label-mode]').forEach((option) => {
      const active = option.dataset.labelMode === labelMode;
      option.setAttribute('aria-checked', active ? 'true' : 'false');
      option.classList.toggle('is-active', active);
    });
  };

  const setMode = (mode, { announce = false } = {}) => {
    if (!LABEL_MODES.includes(mode)) return;
    labelMode = mode;
    writeLabelMode(globalThis.localStorage, mode);
    render();
    // Re-plan from the already known positions: no camera work, no refetch.
    scheduleLabelRefresh();
    if (announce) {
      const meta = LABEL_MODE_META[mode];
      showToast(`Labels: ${meta.label}`);
    }
  };

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.classList.contains('hidden')) open();
    else close();
  });

  menu.addEventListener('click', (event) => {
    const option = event.target.closest('[data-label-mode]');
    if (!option) return;
    setMode(option.dataset.labelMode, { announce: true });
    close();
    button.focus({ preventScroll: true });
  });

  document.addEventListener('pointerdown', (event) => {
    if (menu.contains(event.target) || button.contains(event.target)) return;
    close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });

  render();
  return { setMode, render, get mode() { return labelMode; } };
}

export function initMapFeatures({ viewer }) {
  if (!viewer) return;

  // Expose viewer globally for navigation functions
  window.__mapEngineViewer = viewer;

  // --- Camera ownership -------------------------------------------------
  // One coordinator owns programmatic camera moves: it cancels the previous
  // flight, drops stale completions and stops a late startup animation from
  // overriding a view someone already chose.
  const cameraCoordinator = createCameraCoordinator(viewer);
  cameraCoordinator.installGuard();
  window.__mapEngineCamera = cameraCoordinator;
  {
    const mapCanvas = viewer.scene.canvas;
    const noteUserNavigation = () => cameraCoordinator.markUserInteraction();
    // Any direct manipulation takes the camera away from a running animation.
    mapCanvas.addEventListener('pointerdown', noteUserNavigation, { passive: true });
    mapCanvas.addEventListener('wheel', noteUserNavigation, { passive: true });
    mapCanvas.addEventListener('touchstart', noteUserNavigation, { passive: true });
  }

  const labelControl = setupLabelModeControl();
  window.__mapEngineLabels = {
    get mode() { return labelMode; },
    setMode: (mode) => labelControl?.setMode(mode),
    modes: LABEL_MODES,
    pinned: () => pinnedEntities.size,
  };

  // --- Search ---
  const searchInput = document.getElementById('search-input');
  const searchBtn = document.getElementById('search-btn');
  const searchClear = document.getElementById('search-clear');
  const suggestionsList = document.getElementById('suggestions-list');
  const suggestionsEl = document.getElementById('search-suggestions');

  // --- Search: live autocomplete (ranking, recents, loading/empty states) ----
  // Rendering, debouncing and keyboard handling live in ui/searchUI.js; the
  // network call and the map reaction stay here.
  const searchController = createSearchController({
    input: searchInput,
    panel: suggestionsEl,
    list: suggestionsList,
    clearButton: searchClear,
    // No viewport bias here on purpose: Photon weights location strongly
    // enough that a biased "new" returns only local shops instead of New York.
    // The worldwide index plus our own ranking matches how Maps behaves at the
    // start of a query, and local results still win once the name is specific.
    search: (q, signal) => fetchJSON('/api/suggest', { q, limit: 15 }, signal),
    onSelect: (result) => selectPlace(result),
  });

  /** Marker for the currently selected search result. */
  let selectionEntity = null;
  function markSelectedPlace(place) {
    const { Cesium } = globalThis;
    if (!viewer || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return;
    if (selectionEntity) {
      viewer.entities.remove(selectionEntity);
      selectionEntity = null;
    }
    selectionEntity = viewer.entities.add({
      name: '__selected-place',
      position: Cesium.Cartesian3.fromDegrees(place.lon, place.lat),
      point: {
        pixelSize: 16,
        color: Cesium.Color.fromCssColorString('#ff8a3d'),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 3,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        scaleByDistance: new Cesium.NearFarScalar(500, 1.25, 400000, 0.55),
      },
    });
  }

  /** Fly to a place and fill the info panel. Altitude depends on entity kind. */
  function selectPlace(place) {
    const { Cesium } = globalThis;
    if (!place) return;
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      showToast('That result has no usable coordinates');
      return;
    }
    const kind = place.kind || classifyResult(place);
    const height = altitudeForKind(kind);
    const tilt = kind === 'street' || kind === 'address' || kind === 'restaurant';
    const destination = Cesium.Cartesian3.fromDegrees(lon, lat, height);
    const orientation = {
      heading: viewer.camera.heading,
      pitch: Cesium.Math.toRadians(tilt ? -55 : -90),
      roll: 0,
    };
    try {
      cameraCoordinator.flyTo(
        { destination, orientation, duration: 1.6, easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT },
        { source: 'search-select' },
      );
    } catch {
      cameraCoordinator.setView({ destination, orientation }, { source: 'search-select' });
    }
    markSelectedPlace({ lat, lon });
    updateCoords(lat, lon);
    renderPlaceInfo({ ...place, lat, lon });
    if (searchInput) searchInput.value = place.shortName || place.name || '';
    searchController.close();
    showToast(`Found ${place.shortName || place.name || 'location'}`);
  }

  /** Nearby Wikipedia POIs shown when the field is focused with no recents. */
  async function showRecommendedNearby() {
    const { Cesium } = globalThis;
    if (!viewer) return;
    const cart = viewer.camera.positionCartographic;
    if (cart.height > 50000) return;
    const lat = Cesium.Math.toDegrees(cart.latitude);
    const lon = Cesium.Math.toDegrees(cart.longitude);
    try {
      const results = await fetchJSON('/api/wikipedia', { lat, lon, radius: 8000, limit: 6 });
      if (!results || !results.length) return;
      searchController.showRecommended(
        results.map((r) => ({
          name: r.title,
          shortName: r.title,
          lat: r.lat,
          lon: r.lon,
          pageid: r.pageid,
          kind: 'landmark',
        })),
        'Nearby places',
      );
    } catch {
      // Nearby suggestions are optional.
    }
  }

  if (searchInput) {
    searchInput.addEventListener('focus', () => {
      if (!searchInput.value.trim() && searchController.mode === 'closed') {
        showRecommendedNearby();
      }
    });
  }

  if (searchBtn) {
    searchBtn.onclick = async () => {
      const q = searchInput ? searchInput.value.trim() : '';
      if (!q) return;
      const started = performance.now();
      try {
        // Submitted searches go to the geocoder first (best for addresses and
        // landmarks), then fall back to the completion index if it has nothing.
        let results = await fetchJSON('/api/search', { q, limit: 8 });
        let ranked = rankSearchResults(results, q, { limit: 8 });
        if (!ranked.length) {
          results = await fetchJSON('/api/suggest', { q, limit: 8 });
          ranked = rankSearchResults(results, q, { limit: 8 });
        }
        globalThis.__mapEngineMetrics?.reportSearch?.(performance.now() - started);
        if (ranked.length) selectPlace(ranked[0]);
        else showToast(`No places match “${q}”`);
      } catch {
        showToast('Search unavailable — check your connection');
      }
    };
  }

  if (searchClear) {
    searchClear.onclick = () => {
      if (searchInput) searchInput.value = '';
      searchClear.style.display = 'none';
      searchController.close();
      clearPlaceInfo();
    };
  }

  // --- Info panel toggle ---
  const infoToggle = document.getElementById('info-toggle');
  const infoPanelClose = document.getElementById('info-panel-close');
  if (infoToggle) {
    infoToggle.onclick = () => {
      const panel = document.getElementById('info-panel');
      const willOpen = !panel.classList.contains('open');
      panel.classList.toggle('open');
      // Opening the panel with nothing selected fills it with the nearest
      // landmark (photo + article) instead of leaving an empty placeholder.
      if (willOpen) showNearbyPlaceCard(viewer);
    };
  }
  if (infoPanelClose) {
    infoPanelClose.onclick = () => {
      const panel = document.getElementById('info-panel');
      panel.classList.remove('open');
    };
  }

  // --- Zoom controls ---
  const zoomInBtn = document.getElementById('zoom-in-btn');
  const zoomOutBtn = document.getElementById('zoom-out-btn');
  const resetBtn = document.getElementById('reset-globe-view');
  if (zoomInBtn) zoomInBtn.onclick = () => viewer.camera.zoomIn(viewer.camera.positionCartographic.height * 0.5);
  if (zoomOutBtn) zoomOutBtn.onclick = () => viewer.camera.zoomOut(viewer.camera.positionCartographic.height * 0.5);
  if (resetBtn) {
    resetBtn.onclick = () => {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(-98.5795, 39.8283, 15000000),
        duration: 2,
      });
      clearPlaceInfo();
    };
  }

  // --- Locate me / fullscreen ---
  const locateBtn = document.getElementById('locate-me-btn');
  if (locateBtn) {
    locateBtn.onclick = () => {
      if (!navigator.geolocation) {
        showToast('Location is not available in this browser');
        return;
      }
      locateBtn.classList.add('is-busy');
      navigator.geolocation.getCurrentPosition(
        (position) => {
          locateBtn.classList.remove('is-busy');
          const { latitude, longitude } = position.coords;
          markSelectedPlace({ lat: latitude, lon: longitude });
          const { Cesium } = globalThis;
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, 4000),
            orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 },
            duration: 1.8,
            easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
          });
          updateCoords(latitude, longitude);
          showToast('Centred on your location');
        },
        () => {
          locateBtn.classList.remove('is-busy');
          showToast('Could not get your location — permission denied?');
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
      );
    };
  }

  // --- Fullscreen -------------------------------------------------------
  // The map is a canvas: entering or leaving fullscreen changes the element
  // size, so Cesium must be told to resize, and the control has to reflect the
  // *actual* browser state (it can also be left with Esc or F11).
  const fullscreenBtn = document.getElementById('fullscreen-btn');
  if (fullscreenBtn) {
    const syncFullscreenState = () => {
      const active = Boolean(document.fullscreenElement);
      fullscreenBtn.classList.toggle('is-active', active);
      fullscreenBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      fullscreenBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
      fullscreenBtn.title = active ? 'Exit fullscreen' : 'Enter fullscreen';
      // Cesium reads its container size every frame, but the resize must wait
      // for the browser to apply the new viewport. Give the layout a couple of
      // frames, then force a resize and a render.
      const doResize = () => {
        try {
          viewer.resize();
          viewer.scene.requestRender?.();
        } catch {
          /* viewer disposed */
        }
      };
      requestAnimationFrame(() => requestAnimationFrame(doResize));
      setTimeout(doResize, 120);
    };

    fullscreenBtn.onclick = async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        }
      } catch (error) {
        // Rejections are normal: the API can be disabled by policy, by an
        // iframe's allow list, or by the browser's own gesture rules.
        showToast('Fullscreen is not available here');
        console.warn('[Fullscreen] request rejected:', error?.name || error);
        syncFullscreenState();
      }
    };

    document.addEventListener('fullscreenchange', syncFullscreenState);
    document.addEventListener('fullscreenerror', () => {
      showToast('Fullscreen is not available here');
      syncFullscreenState();
    });
    syncFullscreenState();
  }

  // --- Clear selection ---
  const clearBtn = document.getElementById('clear-selected-layers');
  if (clearBtn) {
    clearBtn.onclick = () => {
      clearPlaceInfo();
      viewer.trackedEntity = undefined;
      showToast('Selection cleared');
    };
  }

  // Initialize POI building layer with on-map popups (single ScreenSpaceEventHandler
  // manages clicks, hover tooltips, and coordinate display together)
  setupPOIRefresh(viewer, { isMeasurementActive: () => measurementState.active });

  // Optional diagnostics: ?perf=1 or Ctrl+Shift+M. Zero per-frame cost when off.
  createPerfHud({
    viewer,
    enabled: /(?:[?#&])perf=1/.test(location.search + location.hash),
  });

  // --- Camera controls: cursor-centered zoom, double-click, keyboard nav, bounds ---
  const CAMERA_MIN_ALTITUDE = 10;
  const CAMERA_MAX_ALTITUDE = 50000000;
  const CAMERA_MIN_LAT = -85;
  const CAMERA_MAX_LAT = 85;
  const ZOOM_FACTOR = 0.7; // per wheel step / double-click
  const KEYBOARD_PAN_MS = 40;
  const KEYBOARD_ZOOM_STEP = 0.75;

  let wheelTimeout = null;
  let isZooming = false;

  /** Wrap longitude to [-180, 180] */
  function wrapLon(lon) {
    return ((lon + 180) % 360 + 360) % 360 - 180;
  }

  /** Clamp latitude to valid range */
  function clampLat(lat) {
    return Math.max(CAMERA_MIN_LAT, Math.min(CAMERA_MAX_LAT, lat));
  }

  /** Clamp altitude to valid range */
  function clampAltitude(alt) {
    return Math.max(CAMERA_MIN_ALTITUDE, Math.min(CAMERA_MAX_ALTITUDE, alt));
  }

  /** Clamp a camera position to valid bounds */
  function clampPosition(lon, lat, alt) {
    return {
      lon: wrapLon(lon),
      lat: clampLat(lat),
      alt: clampAltitude(alt),
    };
  }

  /** Apply clamped camera position via setView (immediate, no animation) */
  function applyClampedPosition(lon, lat, alt) {
    const c = clampPosition(lon, lat, alt);
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, c.alt),
    });
  }

  /** Get screen-to-ground coordinate at a canvas position */
  function screenToGround(cartesian2) {
    const ray = viewer.camera.getPickRay(cartesian2);
    const pick = viewer.scene.globe.pick(ray, viewer.scene);
    if (!pick) return null;
    const cart = Cesium.Cartographic.fromCartesian(pick);
    return { lat: Cesium.Math.toDegrees(cart.latitude), lon: Cesium.Math.toDegrees(cart.longitude) };
  }

  /** Zoom around a screen point: keep the geographic location under that point stationary */
  function zoomAroundPoint(cartesian2, factor) {
    if (isZooming) return;
    const ground = screenToGround(cartesian2);
    if (!ground) return;

    const camera = viewer.camera;
    const oldHeight = camera.positionCartographic.height;
    const newHeight = clampAltitude(oldHeight * factor);
    if (newHeight === oldHeight) return;

    const ratio = newHeight / oldHeight;
    const camCart = camera.positionCartographic;
    const oldLat = Cesium.Math.toDegrees(camCart.latitude);
    const oldLon = Cesium.Math.toDegrees(camCart.longitude);

    // Keep cursor point at same screen position:
    // newCam = ground - (ground - oldCam) * ratio
    const newLat = ground.lat - (ground.lat - oldLat) * ratio;
    const newLon = ground.lon - (ground.lon - oldLon) * ratio;

    const c = clampPosition(newLon, newLat, newHeight);

    isZooming = true;
    camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, c.alt),
      duration: 0.8,
      easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
      complete: () => { isZooming = false; },
      cancel: () => { isZooming = false; },
    });
  }

  /** Wheel zoom centered on cursor position */
  const canvas = viewer.scene.canvas;

  function onWheelZoom(e) {
    e.preventDefault();
    if (isZooming) return;

    const delta = e.deltaY > 0 ? 1 / ZOOM_FACTOR : ZOOM_FACTOR;
    const rect = canvas.getBoundingClientRect();
    const pos = new Cesium.Cartesian2(e.clientX - rect.left, e.clientY - rect.top);

    // Debounce rapid wheel events into a single zoom
    if (wheelTimeout) clearTimeout(wheelTimeout);
    wheelTimeout = setTimeout(() => {
      zoomAroundPoint(pos, delta);
    }, 15);
  }

  canvas.addEventListener('wheel', onWheelZoom, { passive: false });

  // Double-click zoom (merged: single handler checks Alt for zoom-out)
  let lastClickTime = 0;
  let lastClickPos = null;

  function onDoubleClick(e) {
    if (e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      lastClickTime = 0;
      lastClickPos = null;
      const rect = canvas.getBoundingClientRect();
      const pos = new Cesium.Cartesian2(e.clientX - rect.left, e.clientY - rect.top);
      zoomAroundPoint(pos, 1 / ZOOM_FACTOR);
      return;
    }
    const now = Date.now();
    const rect = canvas.getBoundingClientRect();
    const pos = new Cesium.Cartesian2(e.clientX - rect.left, e.clientY - rect.top);
    if (now - lastClickTime < 300 && lastClickPos &&
        Math.abs(pos.x - lastClickPos.x) < 10 && Math.abs(pos.y - lastClickPos.y) < 10) {
      // Treat as double-click: zoom in
      e.preventDefault();
      e.stopPropagation();
      zoomAroundPoint(pos, ZOOM_FACTOR);
      lastClickTime = 0;
      lastClickPos = null;
    } else {
      lastClickTime = now;
      lastClickPos = pos;
    }
  }

  canvas.addEventListener('dblclick', onDoubleClick);

  // Keyboard navigation
  let keyPanTimer = null;
  let keyPanDx = 0;
  let keyPanDy = 0;

  function startKeyPan(dx, dy) {
    keyPanDx = dx;
    keyPanDy = dy;
    if (keyPanTimer) return;
    // 50 meters per tick (~20px at typical zoom)
    const PAN_STEP_M = 50;
    keyPanTimer = setInterval(() => {
      const camera = viewer.camera;
      const cart = camera.positionCartographic;
      const height = cart.height;
      const latRad = cart.latitude;
      // meters per degree at current latitude
      const mPerDegLat = 111000;
      const mPerDegLon = 111000 * Math.cos(latRad);
      // height-based scale: approximate meters per pixel at this height
      // For SCENE2D, ground coverage per pixel scales with height
      const metersPerPixel = height * 0.00028;
      const dLat = (keyPanDy * PAN_STEP_M) / mPerDegLat;
      const dLon = (keyPanDx * PAN_STEP_M) / mPerDegLon;
      const newLat = clampLat(Cesium.Math.toDegrees(cart.latitude) + dLat);
      const newLon = wrapLon(Cesium.Math.toDegrees(cart.longitude) + dLon);
      camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(newLon, newLat, height),
      });
    }, KEYBOARD_PAN_MS);
  }

  function stopKeyPan() {
    if (keyPanTimer) {
      clearInterval(keyPanTimer);
      keyPanTimer = null;
    }
    keyPanDx = 0;
    keyPanDy = 0;
  }

  function onKeyDown(e) {
    // Don't handle keys when typing in inputs
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;

    switch (e.key.toLowerCase()) {
      case 'arrowleft': case 'a':
        e.preventDefault(); startKeyPan(-1, 0); break;
      case 'arrowright': case 'd':
        e.preventDefault(); startKeyPan(1, 0); break;
      case 'arrowup': case 'w':
        e.preventDefault(); startKeyPan(0, -1); break;
      case 'arrowdown': case 's':
        e.preventDefault(); startKeyPan(0, 1); break;
      case '=': case '+':
        e.preventDefault(); zoomAroundPoint(new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2), ZOOM_FACTOR); break;
      case '-': case '_':
        e.preventDefault(); zoomAroundPoint(new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2), 1 / ZOOM_FACTOR); break;
    }
  }

  window.addEventListener('keydown', onKeyDown, true);

  function onKeyUp(e) {
    if (e.key.toLowerCase() === 'arrowleft' || e.key.toLowerCase() === 'a' ||
        e.key.toLowerCase() === 'arrowright' || e.key.toLowerCase() === 'd' ||
        e.key.toLowerCase() === 'arrowup' || e.key.toLowerCase() === 'w' ||
        e.key.toLowerCase() === 'arrowdown' || e.key.toLowerCase() === 's') {
      stopKeyPan();
    }
  }

  window.addEventListener('keyup', onKeyUp);

  // --- Map tools: distance measurement, area measurement, scale indicator, zoom indicator ---
  const MEASURE_COLOR = '#00f3ff';
  const measurementState = {
    mode: 'none', // 'none' | 'distance' | 'area'
    points: [],
    polyline: null,
    polygon: null,
    labels: [],
    active: false,
  };

  function clearMeasurement() {
    if (measurementState.polyline) { viewer.entities.remove(measurementState.polyline); measurementState.polyline = null; }
    if (measurementState.polygon) { viewer.entities.remove(measurementState.polygon); measurementState.polygon = null; }
    measurementState.labels.forEach(l => { try { l.remove(); } catch {} });
    measurementState.labels = [];
    measurementState.points = [];
    measurementState.active = false;
    measurementState.mode = 'none';
    updateMeasurementDisplay('');
  }

  function updateMeasurementDisplay(text) {
    const el = document.getElementById('measurement-display');
    if (el) el.textContent = text;
  }

  function updateMeasurementVisuals() {
    const { Cesium } = globalThis;
    if (measurementState.points.length === 0) {
      clearMeasurement();
      return;
    }

    const positions = measurementState.points.map(p => Cesium.Cartesian3.fromDegrees(p.lon, p.lat));

    // Distance line
    if (measurementState.mode === 'distance' || measurementState.mode === 'area') {
      if (measurementState.polyline) viewer.entities.remove(measurementState.polyline);
      measurementState.polyline = viewer.entities.add({
        polyline: {
          positions,
          width: 3,
          material: Cesium.Color.fromCssColorString(MEASURE_COLOR),
          depthTest: false,
        },
      });
    }

    // Area fill
    if (measurementState.mode === 'area' && positions.length >= 3) {
      if (measurementState.polygon) viewer.entities.remove(measurementState.polygon);
      measurementState.polygon = viewer.entities.add({
        polygon: {
          hierarchy: positions,
          material: Cesium.Color.fromCssColorString(MEASURE_COLOR).withAlpha(0.2),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString(MEASURE_COLOR),
          outlineWidth: 2,
          depthTest: false,
        },
      });
    }

    // Point markers + distance labels
    measurementState.labels.forEach(l => { try { l.remove(); } catch {} });
    measurementState.labels = [];

    let totalDistance = 0;
    for (let i = 0; i < measurementState.points.length; i++) {
      const p = measurementState.points[i];
      const label = viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat),
        billboard: {
          image: 'data:image/svg+xml;utf8,' + encodeURIComponent(`
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="6" fill="${MEASURE_COLOR}" stroke="#ffffff" stroke-width="2"/>
            </svg>`),
          width: 16,
          height: 16,
          verticalOrigin: Cesium.VerticalOrigin.CENTER,
        },
        label: {
          text: i === 0 ? 'A' : String.fromCharCode(65 + i),
          font: 'bold 12px sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -10),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      measurementState.labels.push(label);

      if (i > 0) {
        const prev = measurementState.points[i - 1];
        const d = haversineDistanceM(prev.lat, prev.lon, p.lat, p.lon);
        totalDistance += d;
      }
    }

    if (measurementState.mode === 'distance') {
      updateMeasurementDisplay(`Distance: ${formatDistanceM(totalDistance)}`);
    } else if (measurementState.mode === 'area') {
      const area = sphericalPolygonAreaM(measurementState.points);
      updateMeasurementDisplay(`Area: ${formatAreaM2(area)}  •  Perimeter: ${formatDistanceM(totalDistance)}`);
    }
  }

  /** Start a measurement mode */
  function startMeasurement(mode) {
    clearMeasurement();
    measurementState.mode = mode;
    measurementState.active = true;
    showToast(`Measurement: click to add points. Double-click or press Esc to finish.`);
  }

  // Measurement click handler (separate from POI handler)
  const measureHandler = new Cesium.ScreenSpaceEventHandler(canvas);
  measureHandler.setInputAction((click) => {
    if (!measurementState.active) return;
    const rect = canvas.getBoundingClientRect();
    const windowPos = new Cesium.Cartesian2(click.position.x + rect.left, click.position.y + rect.top);
    const ray = viewer.camera.getPickRay(click.position);
    const pick = viewer.scene.globe.pick(ray, viewer.scene);
    if (!pick) return;
    const cart = Cesium.Cartographic.fromCartesian(pick);
    measurementState.points.push({
      lat: Cesium.Math.toDegrees(cart.latitude),
      lon: Cesium.Math.toDegrees(cart.longitude),
    });
    updateMeasurementVisuals();
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // Right-click to cancel measurement
  measureHandler.setInputAction(() => {
    if (!measurementState.active) return;
    clearMeasurement();
    showToast('Measurement cancelled');
  }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);

  // Scale indicator and zoom indicator (bottom corners)
  function createScaleIndicator() {
    let el = document.getElementById('scale-indicator');
    if (!el) {
      el = document.createElement('div');
      el.id = 'scale-indicator';
      el.style.cssText = `
        position:fixed; bottom:16px; left:16px; z-index:200;
        background:rgba(5,6,11,0.85); color:#e8eaf0; padding:6px 10px;
        border-radius:6px; font-family:'JetBrains Mono',monospace; font-size:0.75rem;
        border:1px solid rgba(236,238,244,0.2); pointer-events:none;
        white-space:nowrap;
      `;
      document.body.appendChild(el);
    }
    return el;
  }

  function createZoomIndicator() {
    let el = document.getElementById('zoom-indicator');
    if (!el) {
      el = document.createElement('div');
      el.id = 'zoom-indicator';
      el.style.cssText = `
        position:fixed; bottom:16px; right:16px; z-index:200;
        background:rgba(5,6,11,0.85); color:#e8eaf0; padding:6px 10px;
        border-radius:6px; font-family:'JetBrains Mono',monospace; font-size:0.75rem;
        border:1px solid rgba(236,238,244,0.2); pointer-events:none;
        white-space:nowrap;
      `;
      document.body.appendChild(el);
    }
    return el;
  }

  const scaleEl = createScaleIndicator();
  const zoomEl = createZoomIndicator();
  const measureEl = createMeasurementDisplay();

  function createMeasurementDisplay() {
    let el = document.getElementById('measurement-display');
    if (!el) {
      el = document.createElement('div');
      el.id = 'measurement-display';
      el.style.cssText = `
        position:fixed; bottom:56px; left:16px; z-index:200;
        background:rgba(5,6,11,0.85); color:#00f3ff; padding:6px 10px;
        border-radius:6px; font-family:'JetBrains Mono',monospace; font-size:0.75rem;
        border:1px solid #00f3ff; pointer-events:none; white-space:nowrap;
        box-shadow:0 0 15px rgba(0,243,255,0.2);
      `;
      document.body.appendChild(el);
    }
    return el;
  }

  function updateScaleAndZoom() {
    const camera = viewer.camera;
    const height = camera.positionCartographic.height;

    // Zoom level approximation (Google-style: zoom 0 = whole world, zoom 20 = building)
    // For SCENE2D, approximate zoom based on height
    const zoomLevel = Math.max(0, Math.min(22, Math.round(Math.log2(156543033.92 / (height * 0.00028)))));
    zoomEl.textContent = `Zoom: ${zoomLevel}`;

    // Scale bar: compute meters per pixel at current height
    // Approximate: at equator, 1 degree longitude ≈ 111320m * cos(lat)
    const lat = camera.positionCartographic.latitude;
    const metersPerPixel = height * 0.00028 / Math.cos(lat); // rough approximation for 2D
    let barMeters = 10;
    while (barMeters * metersPerPixel > 100) barMeters /= 2; // keep bar under ~100px
    while (barMeters * metersPerPixel < 20 && barMeters < 100000) barMeters *= 2;

    const barWidth = Math.max(20, Math.min(200, barMeters / metersPerPixel));
    scaleEl.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px">
        <div style="width:${barWidth}px;height:3px;background:#00f3ff"></div>
        <span style="font-size:0.7rem">${formatDistanceM(barMeters)}</span>
      </div>
    `;
  }

  // Update scale/zoom on camera move (debounced)
  viewer.camera.changed.addEventListener(() => {
    if (scaleZoomTimeout) clearTimeout(scaleZoomTimeout);
    scaleZoomTimeout = setTimeout(() => {
      scaleZoomTimeout = null;
      updateScaleAndZoom();
    }, 50);
  });

  // Measurement mode buttons in the UI - look for existing tool buttons or create them
  // Wire up measurement via keyboard shortcut M (distance) and A (area)
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;
    if (e.key.toLowerCase() === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (measurementState.mode === 'distance') { clearMeasurement(); showToast('Distance measurement off'); }
      else { startMeasurement('distance'); }
    } else if (e.key.toLowerCase() === 'a' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (measurementState.mode === 'area') { clearMeasurement(); showToast('Area measurement off'); }
      else { startMeasurement('area'); }
    } else if (e.key === 'Escape') {
      if (measurementState.active) { clearMeasurement(); showToast('Measurement cancelled'); }
    }
  }, true);

  updateScaleAndZoom();

  // --- Debug mode overlay ---
  let debugEl = null;
  let debugEnabled = false;
  let debugFrame = null;

  function toggleDebug() {
    debugEnabled = !debugEnabled;
    if (debugEnabled) {
      if (!debugEl) {
        debugEl = document.createElement('div');
        debugEl.id = 'map-debug';
        debugEl.style.cssText = `
          position:fixed; top:16px; right:16px; z-index:5000;
          background:rgba(0,0,0,0.85); color:#00f3ff; padding:12px;
          border-radius:6px; border:1px solid #00f3ff;
          font-family:'JetBrains Mono',monospace; font-size:0.72rem;
          line-height:1.4; pointer-events:none; max-width:320px;
          box-shadow:0 0 20px rgba(0,243,255,0.3);
        `;
        document.body.appendChild(debugEl);
      }
      debugEl.style.display = 'block';
      debugFrame = requestAnimationFrame(renderDebug);
    } else {
      if (debugEl) debugEl.style.display = 'none';
      if (debugFrame) cancelAnimationFrame(debugFrame);
    }
    showToast(`Debug mode ${debugEnabled ? 'on' : 'off'}`);
  }

  function renderDebug() {
    if (!debugEnabled) return;
    const camera = viewer.camera;
    const cart = camera.positionCartographic;
    const canvas = viewer.scene.canvas;
    const governor = globalThis.getRenderGovernorDiagnostics?.();

    let html = `<div style="font-weight:700;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.06em">Map Engine Debug</div>`;
    html += `<div style="margin-bottom:2px">Zoom: ${Math.round(Math.log2(156543033.92 / (cart.height * 0.00028)))}</div>`;
    html += `<div style="margin-bottom:2px">Camera: ${Cesium.Math.toDegrees(cart.latitude).toFixed(4)}, ${Cesium.Math.toDegrees(cart.longitude).toFixed(4)}</div>`;
    html += `<div style="margin-bottom:2px">Altitude: ${Math.round(cart.height)} m</div>`;
    html += `<div style="margin-bottom:2px">Viewport: ${canvas.clientWidth} x ${canvas.clientHeight}</div>`;
    html += `<div style="margin-bottom:2px">POI entities: ${poiEntities.length}</div>`;
    html += `<div style="margin-bottom:2px">Measurements: ${measurementState.points.length} points</div>`;
    if (governor) {
      html += `<div style="margin-bottom:2px">Render mode: ${governor.mode}</div>`;
      html += `<div style="margin-bottom:2px">Holds: ${governor.holds.join(', ') || 'none'}</div>`;
    }
    html += `<div style="margin-bottom:2px">Memory: ${(performance.memory?.usedJSHeapSize / 1048576 || 0).toFixed(1)} MB</div>`;

    debugEl.innerHTML = html;
    debugFrame = requestAnimationFrame(renderDebug);
  }

  // Wire debug toggle to keyboard (D key)
  const existingKeydown = window.__mapEngineKeydownHandler;

  function onDebugKeydown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;
    if (e.key.toLowerCase() === 'd' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      toggleDebug();
    }
  }

  window.addEventListener('keydown', onDebugKeydown, true);

  // --- Dispose function ---
  function disposeMapFeatures() {
    // Remove canvas listeners
    canvas.removeEventListener('wheel', onWheelZoom);
    canvas.removeEventListener('dblclick', onDoubleClick);

    // Remove window listeners
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('keydown', onDebugKeydown, true);

    // Remove measurement handler
    if (measureHandler) {
      measureHandler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_CLICK);
      measureHandler.removeInputAction(Cesium.ScreenSpaceEventType.RIGHT_CLICK);
      measureHandler.destroy();
    }

    // Clear measurement entities
    clearMeasurement();

    // Cancel pending timeouts/intervals
    if (wheelTimeout) clearTimeout(wheelTimeout);
    if (keyPanTimer) clearInterval(keyPanTimer);
    if (poiWatchTimeout) clearTimeout(poiWatchTimeout);
    if (poiTooltipTimeout) clearTimeout(poiTooltipTimeout);
    if (scaleZoomTimeout) clearTimeout(scaleZoomTimeout);

    // Remove debug overlay
    if (debugEl) {
      if (debugFrame) cancelAnimationFrame(debugFrame);
      debugEl.remove();
      debugEl = null;
      debugEnabled = false;
    }

    // Remove POI tooltip
    if (poiTooltip) {
      poiTooltip.remove();
      poiTooltip = null;
    }
    hidePoiTooltip();
  }

  return { selectPlace, clearPlaceInfo, openNavigationPanel, startNavigation, hideInfoWindow, toggleDebug, dispose: disposeMapFeatures };
}
