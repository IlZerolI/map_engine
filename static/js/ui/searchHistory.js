/**
 * Recent search history — small, defensive wrapper over localStorage.
 * Keeps at most MAX_ENTRIES unique places, most recent first.
 */

const STORAGE_KEY = 'map-engine:recent-searches';
const MAX_ENTRIES = 8;

function read() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isValidEntry) : [];
  } catch {
    return [];
  }
}

function isValidEntry(entry) {
  return (
    entry &&
    typeof entry.label === 'string' &&
    Number.isFinite(entry.lat) &&
    Number.isFinite(entry.lon)
  );
}

function write(entries) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage disabled or full — history is a convenience, never a blocker.
  }
}

/** Recent entries, most recent first. */
export function getRecentSearches() {
  return read();
}

/**
 * Record a selected place. Identical label+coords move to the front instead of
 * duplicating, and coordinates are rounded so "same place" stays one entry.
 */
export function addRecentSearch(place) {
  if (!place || !Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon))) return;
  const entry = {
    label: String(place.label || place.name || '').slice(0, 120),
    shortName: String(place.shortName || place.label || place.name || '').slice(0, 120),
    lat: Number(place.lat),
    lon: Number(place.lon),
    kind: place.kind || 'poi',
    meta: String(place.meta || '').slice(0, 120),
  };
  if (!entry.label) return;

  const key = `${entry.lat.toFixed(3)},${entry.lon.toFixed(3)}`;
  const rest = read().filter(
    (item) => `${item.lat.toFixed(3)},${item.lon.toFixed(3)}` !== key && item.label !== entry.label,
  );
  write([entry, ...rest].slice(0, MAX_ENTRIES));
}

/** Forget all recent searches. */
export function clearRecentSearches() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
