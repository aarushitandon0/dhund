// Small Node test for countSeparateSpots (no test framework).
// Run: node scripts/test_spots.mjs
import assert from 'node:assert/strict';
import { countSeparateSpots } from '../src/data/api.ts';

const atMs = (list) => list.map((atM) => ({ atM }));

assert.equal(countSeparateSpots(atMs([3155, 3242, 3285, 3443, 3955])), 3);
assert.equal(
  countSeparateSpots(atMs([513, 513, 1214, 1541, 1726, 2018, 2066, 2707, 2803, 3537, 4314, 4887, 4887, 4936, 4936, 5226])),
  9,
);
assert.equal(countSeparateSpots([]), 0);
assert.equal(countSeparateSpots(null), null);
assert.equal(countSeparateSpots(undefined), null);

// Exactly 200 m starts a new spot; 199 m does not.
assert.equal(countSeparateSpots(atMs([0, 199])), 1);
assert.equal(countSeparateSpots(atMs([0, 200])), 2);
assert.equal(countSeparateSpots(atMs([0, 100, 199])), 1); // measured from the spot's first place
assert.equal(countSeparateSpots(atMs([0, 100, 250])), 2);

// Unsorted input is walked in order of atM.
assert.equal(countSeparateSpots(atMs([3443, 3155, 3955, 3285, 3242])), 3);

console.log('test_spots: all assertions passed');
