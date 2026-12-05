import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeText,
  scoreText,
  classifyResult,
  rankSearchResults,
  altitudeForKind,
  highlightMatches,
  dedupeKey,
} from '../js/ui/searchRanking.js';
import { clusterMarkers, metersPerPixel } from '../js/ui/markerClustering.js';

const place = (over = {}) => ({
  name: 'Sarajevo, Bosnia and Herzegovina',
  shortName: 'Sarajevo',
  lat: 43.8563,
  lon: 18.4131,
  type: 'city',
  importance: 0.7,
  ...over,
});

describe('normalizeText', () => {
  test('lowercases, trims and collapses whitespace', () => {
    assert.equal(normalizeText('  New   YORK '), 'new york');
  });

  test('strips diacritics so "sarajevo" matches "Sarajevo"', () => {
    assert.equal(normalizeText('Šibenik'), 'sibenik');
    assert.equal(normalizeText('Zürich'), 'zurich');
  });

  test('handles null/undefined without throwing', () => {
    assert.equal(normalizeText(null), '');
    assert.equal(normalizeText(undefined), '');
  });
});

describe('scoreText ranking tiers', () => {
  test('exact match scores highest', () => {
    assert.equal(scoreText('Sarajevo', 'sarajevo').field, 'exact');
    assert.ok(scoreText('Sarajevo', 'sarajevo').score > scoreText('Sarajevo', 'saraj').score);
  });

  test('prefix beats contains', () => {
    const prefix = scoreText('Sarajevo', 'sar');
    const contains = scoreText('Novi Sarajevo', 'sar');
    assert.equal(prefix.field, 'prefix');
    assert.ok(prefix.score > contains.score);
  });

  test('shorter completion of the same prefix wins', () => {
    assert.ok(scoreText('Sarajevo', 'saraj').score > scoreText('Sarajevo Canton', 'saraj').score);
  });

  test('word-start match is recognised', () => {
    assert.equal(scoreText('New York', 'york').field, 'word');
  });

  test('fuzzy subsequence matches abbreviations', () => {
    assert.ok(scoreText('Sarajevo', 'srv').score > 0);
    assert.equal(scoreText('Sarajevo', 'zzzz').score, 0);
  });

  test('case insensitive', () => {
    assert.equal(scoreText('LONDON', 'lon').score, scoreText('london', 'LON').score);
  });
});

describe('classifyResult', () => {
  test('maps Nominatim types onto canonical kinds', () => {
    assert.equal(classifyResult({ type: 'city' }), 'city');
    assert.equal(classifyResult({ type: 'administrative', class: 'boundary', category: 'country' }), 'country');
    assert.equal(classifyResult({ type: 'university' }), 'education');
    assert.equal(classifyResult({ type: 'restaurant' }), 'restaurant');
    assert.equal(classifyResult({ type: 'residential', class: 'highway' }), 'street');
  });

  test('unknown types fall back to poi', () => {
    assert.equal(classifyResult({ type: 'something-new' }), 'poi');
    assert.equal(classifyResult({}), 'poi');
  });
});

describe('rankSearchResults', () => {
  test('prefix match beats an unrelated stronger-importance result', () => {
    const results = [
      place({ shortName: 'Sarajevo Canton', lat: 43.9, importance: 0.9 }),
      place({ shortName: 'Sarajevo', lat: 43.8563, importance: 0.6 }),
    ];
    const ranked = rankSearchResults(results, 'saraj');
    assert.equal(ranked[0].shortName, 'Sarajevo');
  });

  test('exact match wins over a longer name', () => {
    const ranked = rankSearchResults(
      [place({ shortName: 'London Bridge', lat: 51.5 }), place({ shortName: 'London', lat: 51.5074 })],
      'london',
    );
    assert.equal(ranked[0].shortName, 'London');
  });

  test('completes "saraj" to Sarajevo over hamlets literally named Saraj', () => {
    const results = [
      place({ shortName: 'Saraj', name: 'Saraj, India', lat: 23.4, lon: 77.5, type: 'village', importance: 0.25 }),
      place({ shortName: 'Saraj', name: 'Saraj, North Macedonia', lat: 41.47, lon: 22.7, type: 'village', importance: 0.25 }),
      place({ shortName: 'Saraj', name: 'Saraj, Pakistan', lat: 33.1, lon: 73.2, type: 'village', importance: 0.25 }),
      place(),
    ];
    const ranked = rankSearchResults(results, 'saraj');
    assert.equal(ranked[0].shortName, 'Sarajevo');
  });

  test('completes "lon" to London over the village Lon', () => {
    const ranked = rankSearchResults(
      [
        place({ shortName: 'Lon', name: 'Lon, Italy', lat: 46.1, lon: 11.0, type: 'village', importance: 0.25 }),
        place({ shortName: 'London', name: 'London, United Kingdom', lat: 51.5074, lon: -0.1278, type: 'city' }),
      ],
      'lon',
    );
    assert.equal(ranked[0].shortName, 'London');
  });

  test('drops results that do not match at all', () => {
    const ranked = rankSearchResults([place({ shortName: 'Paris', name: 'Paris, France' })], 'saraj');
    assert.equal(ranked.length, 0);
  });

  test('filters duplicates and invalid coordinates', () => {
    const ranked = rankSearchResults(
      [
        place(),
        place({ shortName: 'Sarajevo (dup)' }),
        place({ shortName: 'Nowhere', lat: 999 }),
      ],
      'saraj',
    );
    assert.equal(ranked.length, 1);
  });

  test('respects the limit', () => {
    const many = Array.from({ length: 12 }, (_, i) => place({ shortName: `Sarajevo ${i}`, lat: 43 + i * 0.01 }));
    assert.equal(rankSearchResults(many, 'saraj', { limit: 5 }).length, 5);
  });

  test('does not mutate the input array', () => {
    const input = [place({ shortName: 'Paris' }), place()];
    const copy = [...input];
    rankSearchResults(input, 'saraj');
    assert.deepEqual(input, copy);
  });

  test('empty query returns no results instead of everything', () => {
    assert.deepEqual(rankSearchResults([place()], ''), []);
  });
});

describe('altitudeForKind', () => {
  test('countries are framed far, addresses close', () => {
    assert.ok(altitudeForKind('country') > altitudeForKind('city'));
    assert.ok(altitudeForKind('city') > altitudeForKind('street'));
    assert.ok(altitudeForKind('street') > altitudeForKind('address'));
  });

  test('unknown kinds get a sane default', () => {
    assert.ok(altitudeForKind('made-up') > 0);
  });
});

describe('highlightMatches', () => {
  test('wraps the match and escapes the rest', () => {
    assert.equal(highlightMatches('Sarajevo', 'sar'), '<mark>Sar</mark>ajevo');
  });

  test('is case insensitive', () => {
    assert.match(highlightMatches('LONDON', 'lon'), /<mark>LON<\/mark>DON/);
  });

  test('escapes HTML from provider text', () => {
    const out = highlightMatches('<img src=x onerror=alert(1)>', 'img');
    assert.ok(!out.includes('<img'));
    assert.ok(out.includes('&lt;'));
  });

  test('empty query returns escaped text unchanged', () => {
    assert.equal(highlightMatches('A & B', ''), 'A &amp; B');
  });
});

describe('dedupeKey', () => {
  test('rejects out-of-range coordinates', () => {
    assert.equal(dedupeKey({ lat: 200, lon: 0 }), null);
    assert.equal(dedupeKey({ lat: 10, lon: 300 }), null);
  });

  test('groups nearby duplicates', () => {
    assert.equal(dedupeKey({ lat: 43.85631, lon: 18.41311 }), dedupeKey({ lat: 43.85634, lon: 18.41309 }));
  });
});

describe('clusterMarkers', () => {
  const points = [
    { lat: 43.8563, lon: 18.4131, kind: 'city' },
    { lat: 43.8565, lon: 18.4135, kind: 'city' },
    { lat: 43.8570, lon: 18.4140, kind: 'landmark' },
    { lat: 43.9000, lon: 18.5000, kind: 'park' },
  ];

  test('merges nearby points when zoomed out', () => {
    const clusters = clusterMarkers(points, { metersPerPixel: 5 });
    const merged = clusters.filter((c) => c.count > 1);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].count, 3);
  });

  test('separates points when zoomed in', () => {
    const clusters = clusterMarkers(points, { metersPerPixel: 0.01 });
    assert.equal(clusters.length, 4);
    assert.ok(clusters.every((c) => c.count === 1));
  });

  test('cluster coordinates stay near their members', () => {
    const [cluster] = clusterMarkers(points.slice(0, 3), { metersPerPixel: 5 }).filter((c) => c.count === 3);
    assert.ok(Math.abs(cluster.lat - 43.8566) < 0.01);
    assert.ok(Math.abs(cluster.lon - 18.4135) < 0.01);
  });

  test('reports the dominant kind', () => {
    const [cluster] = clusterMarkers(points.slice(0, 3), { metersPerPixel: 5 }).filter((c) => c.count > 1);
    assert.equal(cluster.kind, 'city');
  });

  test('cell size never collapses below 24 m', () => {
    const tiny = [
      { lat: 43.856300, lon: 18.413100 },
      { lat: 43.856301, lon: 18.413101 },
    ];
    // Even at absurd zoom the guard keeps a floor, so identical points merge.
    assert.equal(clusterMarkers(tiny, { metersPerPixel: 0.000001 })[0].count, 2);
  });

  test('ignores invalid points and handles empty input', () => {
    assert.deepEqual(clusterMarkers([], { metersPerPixel: 1 }), []);
    assert.deepEqual(clusterMarkers(null, { metersPerPixel: 1 }), []);
    const out = clusterMarkers([{ lat: NaN, lon: 1 }], { metersPerPixel: 1 });
    assert.equal(out.length, 0);
  });

  test('does not chain a line of points into one city-wide cluster', () => {
    // 40 m apart pairwise-adjacent, 80 m end to end, radius 44 m.
    // Single-linkage merged all three; leader clustering must stop at two.
    const lonStep = 40 / (111320 * Math.cos(43.8563 * (Math.PI / 180)));
    const line = [
      { lat: 43.8563, lon: 18.4131 },
      { lat: 43.8563, lon: 18.4131 + lonStep },
      { lat: 43.8563, lon: 18.4131 + lonStep * 2 },
    ];
    const out = clusterMarkers(line, { metersPerPixel: 1, radiusPx: 44 });
    assert.equal(out.length, 2, 'expected a bounded cluster plus a singleton');
    assert.deepEqual(out.map((c) => c.count).sort(), [1, 2]);
  });

  test('an evenly spaced line splits instead of drifting into one cluster', () => {
    // 30 m steps, 44 m radius: A-B and C-D pair up, but a drifting centroid
    // would have swallowed all four.
    const step = 30 / (111320 * Math.cos(43.8563 * (Math.PI / 180)));
    const line = Array.from({ length: 4 }, (_, i) => ({ lat: 43.8563, lon: 18.4131 + step * i }));
    const out = clusterMarkers(line, { metersPerPixel: 1, radiusPx: 44 });
    assert.equal(out.length, 2);
    assert.deepEqual(out.map((c) => c.count).sort(), [2, 2]);
  });

  test('antimeridian-safe: far apart longitudes never merge', () => {
    const out = clusterMarkers(
      [{ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }],
      { metersPerPixel: 100 },
    );
    assert.equal(out.length, 2);
  });
});

describe('metersPerPixel', () => {
  test('decreases as the camera descends', () => {
    assert.ok(metersPerPixel(1000, 0) < metersPerPixel(100000, 0));
  });

  test('is larger at high latitudes for the same altitude', () => {
    assert.ok(metersPerPixel(1000, 60) > metersPerPixel(1000, 0));
  });

  test('guards against invalid heights', () => {
    assert.ok(Number.isFinite(metersPerPixel(0, 0)));
    assert.ok(Number.isFinite(metersPerPixel(NaN, 0)));
  });
});
