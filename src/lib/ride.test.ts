import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRideLine, isHeadingReliable, isOffRoute, projectOnRoute, accuracyCircle } from './ride.ts';

// A simple L-shaped route in Lucknow-ish coordinates (~1.1 km east, then ~1.1 km north).
const route = buildRideLine([
  [80.94, 26.85],
  [80.951, 26.85],
  [80.951, 26.86],
]);

test('projectOnRoute finds distance along the route and distance off it', () => {
  const on = projectOnRoute(route, [80.9455, 26.85]);
  assert.ok(on.distanceM < 2, `expected on-route, got ${on.distanceM} m off`);
  assert.ok(Math.abs(on.alongM - 550) < 40, `alongM ${on.alongM}`);

  const off = projectOnRoute(route, [80.9455, 26.851]);
  assert.ok(Math.abs(off.distanceM - 111) < 15, `expected ~111 m off, got ${off.distanceM}`);
});

test('isOffRoute uses accuracy-aware threshold and ignores poor fixes', () => {
  assert.equal(isOffRoute(30, 10), false);
  assert.equal(isOffRoute(60, 10), true);
  assert.equal(isOffRoute(70, 50), false);
  assert.equal(isOffRoute(140, 50), true);
  assert.equal(isOffRoute(500, 150), false, 'a 150 m accuracy fix is not proof of being off-route');
  assert.equal(isOffRoute(NaN, 10), false);
});

test('isHeadingReliable needs movement and a good fix', () => {
  assert.equal(isHeadingReliable(90, 6, 20), true);
  assert.equal(isHeadingReliable(90, 0.5, 20), false, 'stationary heading is not reliable');
  assert.equal(isHeadingReliable(90, 6, 150), false, 'poor accuracy is not reliable');
  assert.equal(isHeadingReliable(null, 6, 20), false);
  assert.equal(isHeadingReliable(NaN as unknown as number, 6, 20), false);
});

test('accuracyCircle closes a polygon around the point', () => {
  const poly = accuracyCircle([80.94, 26.85], 50);
  assert.equal(poly.length, 49);
  assert.deepEqual(poly[0], poly[poly.length - 1]);
});
