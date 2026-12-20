import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accuracyCircle,
  arrivedAtDrop,
  beyondRoute,
  buildRideLine,
  isHeadingReliable,
  isOffRoute,
  minutesForDistance,
  offRouteStreak,
  projectOnRoute,
  remainingAlongRoute,
} from './ride.ts';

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

test('remaining distance and minutes use the route line and its speed model', () => {
  const total = route.total;
  assert.ok(Math.abs(remainingAlongRoute(route, 0) - total) < 0.01);
  assert.ok(Math.abs(remainingAlongRoute(route, 500) - (total - 500)) < 0.01);
  assert.equal(remainingAlongRoute(route, total + 50), 0);
  assert.equal(minutesForDistance(14, 0, total), 0);
  assert.ok(Math.abs(minutesForDistance(14, total / 2, total) - 7) < 1e-9);
  assert.ok(Math.abs(minutesForDistance(14, total, total) - 14) < 1e-9);
  assert.equal(minutesForDistance(14, 100, 0), 0);
});

test('off-route needs 3 readings in a row more than 60 m from the route', () => {
  assert.equal(beyondRoute(60), false);
  assert.equal(beyondRoute(60.5), true);
  assert.equal(beyondRoute(NaN), false);
  let streak = 0;
  let off = false;
  for (let i = 0; i < 2; i++) {
    const r = offRouteStreak(streak, 100, 10);
    streak = r.streak;
    off = r.offRoute;
    assert.equal(off, false);
  }
  const third = offRouteStreak(streak, 100, 10);
  assert.equal(third.streak, 3);
  assert.equal(third.offRoute, true);
  // one reading back on route resets the streak
  assert.deepEqual(offRouteStreak(third.streak, 20, 10), { streak: 0, offRoute: false });
  // a poor-accuracy fix (>100 m) is not proof of being off the route
  assert.deepEqual(offRouteStreak(2, 100, 150), { streak: 0, offRoute: false });
});

test('arrival is within 40 m of the drop', () => {
  assert.equal(arrivedAtDrop(40, 500), true);
  assert.equal(arrivedAtDrop(41, 500), false);
  assert.equal(arrivedAtDrop(200, 40), true);
  assert.equal(arrivedAtDrop(200, 41), false);
});
