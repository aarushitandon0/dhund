import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodePlaceIndex, searchPlaces } from './placeSearch.ts';

// The real Navi Mumbai search index built by backend/scripts/build_place_index.py.
const raw = JSON.parse(
  gunzipSync(readFileSync(new URL('../../public/data/places/navi_mumbai.json.gz', import.meta.url))).toString('utf8'),
);
const index = decodePlaceIndex(raw);

const QUERIES: [string, RegExp][] = [
  ['Vashi', /vashi/i],
  ['Nerul', /nerul/i],
  ['Kharghar', /kharghar/i],
  ['Panvel', /panvel/i],
  ['Panvel station', /panvel/i],
  ['CBD Belapur', /belapur/i],
  ['Belapur railway station', /belapur/i],
  ['Airoli', /airoli/i],
  ['Ghansoli', /ghansoli/i],
  ['Kopar Khairane', /kopar|khairane/i],
  ['Sanpada', /sanpada/i],
  ['Seawoods', /seawoods/i],
  ['Kamothe hospital', /kamothe/i],
  ['Kalamboli', /kalamboli/i],
  ['New Panvel', /panvel/i],
  ['Ulwe', /ulwe/i],
  ['vashi station', /vashi/i],
  ['nerul railway station', /nerul/i],
  ['MGM hospital', /mgm|hospital/i],
  ['D Y Patil', /patil|dy/i],
];

test('Navi Mumbai index loads with places', () => {
  assert.equal(index.city, 'navi_mumbai');
  assert.ok(index.places.length > 500, `only ${index.places.length} places`);
});

test('20 searches in Navi Mumbai return the expected place first', () => {
  for (const [query, expected] of QUERIES) {
    const hits = searchPlaces(index.places, query, 8);
    assert.ok(hits.length > 0, `no results for ${query}`);
    assert.match(hits[0].name, expected, `top result for ${query} was ${hits[0].name}`);
  }
});
