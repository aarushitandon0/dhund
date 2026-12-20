import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TRIP_M, haversine, isTooFar } from './geo.ts';

test('the 8 km trip limit rejects Panvel Station to Central Park Kharghar before the API call', () => {
  const panvel: [number, number] = [73.1212, 18.9892];
  const kharghar: [number, number] = [73.076, 19.0536];
  const d = haversine(panvel, kharghar);
  assert.equal(MAX_TRIP_M, 8000);
  assert.ok(d > 8000, `expected over 8 km, got ${Math.round(d)} m`);
  assert.equal(isTooFar(panvel, kharghar), true);
});

test('a short trip inside a city is within the limit', () => {
  const a: [number, number] = [73.12, 18.99];
  const b: [number, number] = [73.11, 19.0];
  assert.equal(isTooFar(a, b), false);
  // exactly on the limit is allowed
  assert.equal(isTooFar([0, 0], [0, 0], 0), false);
});
