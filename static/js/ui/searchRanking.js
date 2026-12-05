/**
 * Search ranking for the location search.
 *
 * Pure functions — no DOM, no Cesium, no fetch — so the ranking rules can be
 * unit-tested (static/tests/search.test.js) and reused by any surface.
 *
 * Ranking tiers, highest first:
 *    780  exact name match
 *    700  name begins with the query            ("saraj" -> Sarajevo)
 *    550  a later word begins with the query    ("new york" -> "York")
 *    380  query appears inside the name         ("sar" -> "Sarajevo Canton")
 *  ~120   fuzzy subsequence match               ("srv" -> Sarajevo)
 *
 * Each tier is added to a settlement/prominence boost, so completing to a
 * major city beats the exact name of an obscure village: typing "saraj" is
 * about Sarajevo, not the five hamlets that are literally called Saraj.
 * Exactness alone is deliberately not enough to win.
 */

const DIACRITICS = /[\u0300-\u036f]/g;

/** Lowercase, strip diacritics and collapse whitespace. */
export function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(DIACRITICS, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fraction of query characters found in order inside the name (0..1). */
function subsequenceRatio(name, query) {
  if (!query) return 0;
  let i = 0;
  for (let j = 0; j < name.length && i < query.length; j++) {
    if (name[j] === query[i]) i++;
  }
  return i / query.length;
}

/**
 * Score a single text against the query.
 * @returns {{score: number, field: 'exact'|'prefix'|'word'|'contains'|'fuzzy'|'none'}}
 */
export function scoreText(text, query) {
  const name = normalizeText(text);
  const q = normalizeText(query);
  if (!name || !q) return { score: 0, field: 'none' };
  if (name === q) return { score: 780, field: 'exact' };
  if (name.startsWith(q)) {
    // Shorter completions of the same prefix rank higher ("saraj" -> Sarajevo
    // before "Sarajevo Canton"). The penalty is weighted heavily enough to
    // outrank the extra importance a larger administrative area usually has.
    return { score: 700 - Math.min(220, 4 * (name.length - q.length)), field: 'prefix' };
  }
  const wordIdx = name.indexOf(` ${q}`);
  if (wordIdx >= 0) return { score: 550 - Math.min(150, wordIdx * 3), field: 'word' };
  const at = name.indexOf(q);
  if (at >= 0) return { score: 380 - Math.min(140, at * 2), field: 'contains' };

  const ratio = subsequenceRatio(name, q);
  if (ratio >= 0.75) return { score: Math.round(140 * ratio), field: 'fuzzy' };
  return { score: 0, field: 'none' };
}

/**
 * Prominence boosts. A city or country is a more likely search target than an
 * equally-named shop or hamlet, and this is what makes partial queries behave
 * like Maps: "saraj" -> Sarajevo, "lon" -> London.
 */
const KIND_BOOST = {
  country: 260,
  region: 200,
  city: 170,
  suburb: 45,
  street: 35,
  address: 30,
  transport: 25,
  park: 25,
  education: 22,
  historical: 20,
  landmark: 18,
  business: 10,
  restaurant: 10,
  poi: 8,
};

/** Canonical entity kinds used by ranking, icons and camera framing. */
const TYPE_TO_KIND = {
  country: 'country',
  state: 'region',
  region: 'region',
  county: 'region',
  province: 'region',
  municipality: 'region',
  city: 'city',
  town: 'city',
  village: 'suburb',
  hamlet: 'suburb',
  suburb: 'suburb',
  neighbourhood: 'suburb',
  quarter: 'suburb',
  road: 'street',
  street: 'street',
  residential: 'street',
  pedestrian: 'street',
  footway: 'street',
  path: 'street',
  house: 'address',
  building: 'address',
  address: 'address',
  station: 'transport',
  airport: 'transport',
  aerodrome: 'transport',
  bus_stop: 'transport',
  ferry_terminal: 'transport',
  harbour: 'transport',
  park: 'park',
  garden: 'park',
  nature_reserve: 'park',
  forest: 'park',
  school: 'education',
  university: 'education',
  college: 'education',
  kindergarten: 'education',
  museum: 'historical',
  memorial: 'historical',
  monument: 'historical',
  attraction: 'historical',
  archaeological_site: 'historical',
  castle: 'historical',
  ruins: 'historical',
  restaurant: 'restaurant',
  cafe: 'restaurant',
  bar: 'restaurant',
  pub: 'restaurant',
  fast_food: 'restaurant',
  hotel: 'business',
  shop: 'business',
  supermarket: 'business',
  mall: 'business',
  office: 'business',
  amenity: 'business',
};

/**
 * Map a provider result (Nominatim class/type, or our own `type`) onto one
 * canonical kind. Unknown values stay 'poi'.
 */
export function classifyResult(result) {
  const values = [result?.type, result?.class, result?.category]
    .filter(Boolean)
    .map((v) => String(v).toLowerCase());
  for (const value of values) {
    const mapped = TYPE_TO_KIND[value];
    if (mapped) return mapped;
  }
  return 'poi';
}

/**
 * Rank provider results for a query, best first.
 * @param {Array<object>} results raw /api/search rows
 * @param {string} query
 * @param {{limit?: number}} [options]
 * @returns {Array<object>} new array with `_score`, `_match`, `kind` added
 */
export function rankSearchResults(results, query, { limit = 10 } = {}) {
  if (!Array.isArray(results) || !results.length) return [];
  const q = normalizeText(query);
  const seen = new Set();
  const seenNames = new Map();
  const scored = [];

  for (const result of results) {
    const coords = dedupeKey(result);
    if (!coords || seen.has(coords)) continue;

    // The same place is often published twice with slightly different
    // coordinates (city node + boundary relation, station + settlement). Keep
    // one entry when the names match and they are within ~5 km.
    const nameKey = normalizeText(result.shortName || result.name);
    const prior = nameKey ? seenNames.get(nameKey) : null;
    if (prior) {
      const near = prior.some(
        (p) => Math.abs(p.lat - Number(result.lat)) < 0.05 && Math.abs(p.lon - Number(result.lon)) < 0.05,
      );
      if (near) continue;
    }
    seen.add(coords);
    if (nameKey) {
      const list = seenNames.get(nameKey) || [];
      list.push({ lat: Number(result.lat), lon: Number(result.lon) });
      seenNames.set(nameKey, list);
    }

    const kind = classifyResult(result);
    const primary = result.shortName || result.name || '';
    const secondary = result.name && result.name !== primary ? result.name : result.displayName || '';

    const primaryScore = scoreText(primary, q);
    const secondaryScore = secondary ? scoreText(secondary, q) : { score: 0, field: 'none' };
    const best = primaryScore.score >= secondaryScore.score ? primaryScore : secondaryScore;

    if (!best.score) continue;

    const importance = Number.isFinite(result.importance) ? result.importance : 0;
    const score = best.score + (KIND_BOOST[kind] || 0) + Math.round(importance * 60);

    scored.push({
      ...result,
      kind,
      _score: score,
      _match: best.field,
      _highlight: best === primaryScore ? 'primary' : 'secondary',
    });
  }

  scored.sort((a, b) => b._score - a._score || (a.name || '').localeCompare(b.name || ''));
  return scored.slice(0, Math.max(1, limit));
}

/** Stable identity for duplicate filtering (same place, different labels). */
export function dedupeKey(result) {
  const lat = Number(result?.lat);
  const lon = Number(result?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return `${lat.toFixed(4)},${lon.toFixed(4)}`;
}

/** Camera height (metres) that frames a result kind sensibly. */
const KIND_ALTITUDE = {
  country: 1600000,
  region: 260000,
  city: 14000,
  suburb: 6000,
  street: 2400,
  address: 1100,
  landmark: 2600,
  historical: 1700,
  restaurant: 800,
  business: 1200,
  education: 1600,
  park: 3200,
  transport: 2000,
  poi: 2200,
};

export function altitudeForKind(kind) {
  return KIND_ALTITUDE[kind] || KIND_ALTITUDE.poi;
}

/** Escape text for safe insertion into innerHTML. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Wrap the query's matches in <mark>. Escapes first, so result text can never
 * inject markup. Falls back to per-token matching for multi-word queries.
 * @param {string} text
 * @param {string} query
 * @returns {string} HTML
 */
export function highlightMatches(text, query) {
  const safe = escapeHtml(text);
  const q = String(query || '').trim();
  if (!q) return safe;

  const patterns = [q, ...q.split(/\s+/).filter((t) => t.length > 1)]
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .filter((p, i, list) => list.indexOf(p) === i)
    .sort((a, b) => b.length - a.length);

  let html = safe;
  for (const pattern of patterns) {
    const re = new RegExp(pattern, 'i');
    if (!re.test(html.replace(/<[^>]*>/g, ''))) continue;
    html = html.replace(new RegExp(`(${pattern})(?![^<]*>)`, 'i'), '<mark>$1</mark>');
  }
  return html;
}
