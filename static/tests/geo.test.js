import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  haversineDistanceM,
  sphericalPolygonAreaM,
  formatDistanceM,
  formatAreaM2,
  poiCacheKey,
  shouldRefreshPois,
  clusterPois,
  escapeHtml,
  metersPerDegreeLat,
  metersPerDegreeLon,
  equirectangularDistanceM,
  bearingDegrees,
  destinationPoint,
} from '../js/core/geo.js';

// Known reference: distance from NYC to London approx 5570 km
const NYC_LAT = 40.7128;
const NYC_LON = -74.0060;
const LONDON_LAT = 51.5074;
const LONDON_LON = -0.1278;

describe('geo math', () => {
  describe('haversineDistanceM', () => {
    it('returns 0 for identical points', () => {
      const d = haversineDistanceM(NYC_LAT, NYC_LON, NYC_LAT, NYC_LON);
      assert.strictEqual(d, 0);
    });

    it('returns symmetric distance', () => {
      const d1 = haversineDistanceM(NYC_LAT, NYC_LON, LONDON_LAT, LONDON_LON);
      const d2 = haversineDistanceM(LONDON_LAT, LONDON_LON, NYC_LAT, NYC_LON);
      assert.strictEqual(d1, d2);
    });

    it('returns approximately 5570 km for NYC to London', () => {
      const d = haversineDistanceM(NYC_LAT, NYC_LON, LONDON_LAT, LONDON_LON);
      const km = d / 1000;
      assert.ok(km > 5500 && km < 5650, `Expected ~5570 km, got ${km} km`);
    });

    it('returns positive distance for distinct points', () => {
      const d = haversineDistanceM(0, 0, 0, 1);
      assert.ok(d > 0);
    });
  });

  describe('sphericalPolygonAreaM', () => {
    it('returns 0 for fewer than 3 points', () => {
      assert.strictEqual(sphericalPolygonAreaM([]), 0);
      assert.strictEqual(sphericalPolygonAreaM([{ lat: 0, lon: 0 }]), 0);
      assert.strictEqual(sphericalPolygonAreaM([{ lat: 0, lon: 0 }, { lat: 1, lon: 1 }]), 0);
    });

    it('returns positive area for a triangle', () => {
      const area = sphericalPolygonAreaM([
        { lat: 0, lon: 0 },
        { lat: 1, lon: 0 },
        { lat: 0, lon: 1 },
      ]);
      assert.ok(area > 0);
    });

    it('returns same area for reversed vertex order', () => {
      const points = [
        { lat: 0, lon: 0 },
        { lat: 1, lon: 0 },
        { lat: 0, lon: 1 },
      ];
      const area1 = sphericalPolygonAreaM(points);
      const area2 = sphericalPolygonAreaM([...points].reverse());
      assert.strictEqual(area1, area2);
    });
  });

  describe('formatDistanceM', () => {
    it('formats meters correctly', () => {
      assert.strictEqual(formatDistanceM(500), '500 m');
      assert.strictEqual(formatDistanceM(1500), '1.50 km');
      assert.strictEqual(formatDistanceM(5000), '5.00 km');
    });
  });

  describe('formatAreaM2', () => {
    it('formats square meters correctly', () => {
      assert.strictEqual(formatAreaM2(500), '500 m²');
      assert.strictEqual(formatAreaM2(1500000), '1.50 km²');
      assert.strictEqual(formatAreaM2(5000000), '5.00 km²');
    });
  });

  describe('poiCacheKey', () => {
    it('returns consistent key for same coordinates', () => {
      const k1 = poiCacheKey(30.2672, -97.7431, 10000);
      const k2 = poiCacheKey(30.2672, -97.7431, 10000);
      assert.strictEqual(k1, k2);
    });

    it('returns different key for different radius', () => {
      const k1 = poiCacheKey(30.2672, -97.7431, 10000);
      const k2 = poiCacheKey(30.2672, -97.7431, 20000);
      assert.notStrictEqual(k1, k2);
    });
  });

  describe('shouldRefreshPois', () => {
    it('returns true when no previous center', () => {
      assert.strictEqual(shouldRefreshPois(30, -97, 1000, null, null, null, 300, 1.15), true);
    });

    it('returns false when movement is below threshold', () => {
      const result = shouldRefreshPois(30.0001, -97.0001, 1000, 30, -97, 1000, 300, 1.15);
      assert.strictEqual(result, false);
    });

    it('returns true when movement exceeds threshold', () => {
      const result = shouldRefreshPois(30.005, -97, 1000, 30, -97, 1000, 300, 1.15);
      assert.strictEqual(result, true);
    });

    it('returns true when altitude changes significantly', () => {
      const result = shouldRefreshPois(30, -97, 20000, 30, -97, 10000, 300, 1.15);
      assert.strictEqual(result, true);
    });
  });

  describe('clusterPois', () => {
    it('returns all singletons when zoomed in', () => {
      const results = [
        { lat: 30.2672, lon: -97.7431, title: 'A' },
        { lat: 30.2680, lon: -97.7440, title: 'B' },
      ];
      const { clusters, singletons } = clusterPois(results, 10, 1500);
      assert.strictEqual(clusters.length, 0);
      assert.strictEqual(singletons.length, 2);
    });

    it('clusters nearby points when zoomed out', () => {
      const results = [
        { lat: 30.2672, lon: -97.7431, title: 'A' },
        { lat: 30.2673, lon: -97.7432, title: 'B' },
        { lat: 30.2674, lon: -97.7433, title: 'C' },
      ];
      const { clusters, singletons } = clusterPois(results, 100, 1500);
      assert.ok(clusters.length > 0);
      assert.ok(clusters[0].count >= 2);
    });
  });

  describe('escapeHtml', () => {
    it('escapes special characters', () => {
      const result = escapeHtml('<script>alert("xss")</script>');
      assert.ok(result.includes('&lt;'));
      assert.ok(result.includes('&gt;'));
      assert.ok(!result.includes('<script'));
    });
  });

  describe('metersPerDegreeLat', () => {
    it('returns approximately 111000', () => {
      const m = metersPerDegreeLat();
      assert.ok(m > 110000 && m < 112000);
    });
  });

  describe('metersPerDegreeLon', () => {
    it('returns 111000 at equator', () => {
      const m = metersPerDegreeLon(0);
      assert.ok(m > 110000 && m < 112000);
    });

    it('returns less at higher latitudes', () => {
      const mEquator = metersPerDegreeLon(0);
      const mPole = metersPerDegreeLon(60);
      assert.ok(mPole < mEquator);
    });
  });

  describe('equirectangularDistanceM', () => {
    it('returns 0 for identical points', () => {
      const d = equirectangularDistanceM(NYC_LAT, NYC_LON, NYC_LAT, NYC_LON);
      assert.strictEqual(d, 0);
    });

    it('returns positive distance', () => {
      const d = equirectangularDistanceM(0, 0, 0, 1);
      assert.ok(d > 0);
    });
  });

  describe('haversineDistanceM edge cases', () => {
    it('handles antimeridian crossing', () => {
      const d = haversineDistanceM(0, 179, 0, -179);
      // Crossing the antimeridian: 2 degrees of longitude at equator ≈ 222 km
      assert.ok(d > 200000 && d < 240000, `Expected ~222 km, got ${d / 1000} km`);
    });

    it('handles pole crossing', () => {
      const d = haversineDistanceM(89, 0, -89, 0);
      // Near pole-to-pole distance ≈ 20000 km
      assert.ok(d > 19000000 && d < 21000000, `Expected ~20000 km, got ${d / 1000} km`);
    });

    it('returns distance for same point at antimeridian', () => {
      const d = haversineDistanceM(0, 180, 0, 180);
      assert.strictEqual(d, 0);
    });
  });

  describe('sphericalPolygonAreaM edge cases', () => {
    it('handles antimeridian-spanning polygon', () => {
      const area = sphericalPolygonAreaM([
        { lat: 0, lon: 179 },
        { lat: 0, lon: -179 },
        { lat: 1, lon: -179 },
        { lat: 1, lon: 179 },
      ]);
      assert.ok(area > 0, 'Antimeridian polygon should have positive area');
    });

    it('returns ~0 for collinear points', () => {
      const area = sphericalPolygonAreaM([
        { lat: 0, lon: 0 },
        { lat: 0, lon: 1 },
        { lat: 0, lon: 2 },
      ]);
      // Three points on a great circle project to nearly-collinear points on tangent plane;
      // residual is numerical noise (~1e-6 m²), effectively zero.
      assert.ok(area < 1e-3, `Collinear polygon area should be ~0, got ${area}`);
    });

    it('returns reasonable area for continental-scale polygon', () => {
      // A medium polygon (e.g. a US state scale) should have sensible area
      const area = sphericalPolygonAreaM([
        { lat: 32, lon: -105 },
        { lat: 32, lon: -100 },
        { lat: 37, lon: -100 },
        { lat: 37, lon: -105 },
      ]);
      const km2 = area / 1e6;
      assert.ok(km2 > 10000 && km2 < 600000, `Expected reasonable continental area, got ${km2} km²`);
    });

    it('handles duplicate consecutive points', () => {
      const area = sphericalPolygonAreaM([
        { lat: 0, lon: 0 },
        { lat: 0, lon: 0 },
        { lat: 1, lon: 0 },
        { lat: 0, lon: 1 },
      ]);
      assert.ok(area > 0);
    });
  });

  describe('bearingDegrees', () => {
    it('returns 0 for due north', () => {
      const b = bearingDegrees(0, 0, 1, 0);
      assert.ok(Math.abs(b) < 1 || Math.abs(b - 360) < 1, `Expected ~0, got ${b}`);
    });

    it('returns 90 for due east', () => {
      const b = bearingDegrees(0, 0, 0, 1);
      assert.ok(Math.abs(b - 90) < 1, `Expected ~90, got ${b}`);
    });

    it('returns 180 for due south', () => {
      const b = bearingDegrees(0, 0, -1, 0);
      assert.ok(Math.abs(b - 180) < 1, `Expected ~180, got ${b}`);
    });

    it('returns 270 for due west', () => {
      const b = bearingDegrees(0, 0, 0, -1);
      assert.ok(Math.abs(b - 270) < 1 || Math.abs(b + 90) < 1, `Expected ~270, got ${b}`);
    });

    it('returns 0 for identical points', () => {
      const b = bearingDegrees(40.7128, -74.0060, 40.7128, -74.0060);
      assert.strictEqual(b, 0);
    });
  });

  describe('destinationPoint', () => {
    it('round-trips back to start after 360 bearing cycle', () => {
      const start = { lat: 40.7128, lon: -74.0060 };
      const d = destinationPoint(start.lat, start.lon, 0, 100000);
      const back = destinationPoint(d.lat, d.lon, 180, 100000);
      assert.ok(Math.abs(back.lat - start.lat) < 0.01, `Lat drift: ${back.lat} vs ${start.lat}`);
      assert.ok(Math.abs(back.lon - start.lon) < 0.01, `Lon drift: ${back.lon} vs ${start.lon}`);
    });

    it('moves east by correct amount', () => {
      const d = destinationPoint(0, 0, 90, 111320); // ~1 degree at equator
      assert.ok(Math.abs(d.lon - 1) < 0.05, `Expected lon ~1, got ${d.lon}`);
    });
  });

  describe('formatDistanceM edge cases', () => {
    it('formats zero', () => {
      assert.strictEqual(formatDistanceM(0), '0 m');
    });

    it('formats very large distances', () => {
      const result = formatDistanceM(5000000);
      assert.ok(result.includes('km') || result.includes('Mm'));
    });
  });

  describe('formatAreaM2 edge cases', () => {
    it('formats zero', () => {
      assert.strictEqual(formatAreaM2(0), '0 m²');
    });
  });

});

console.log('All geo tests completed');
