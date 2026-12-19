import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePlaceIndex, editDistance, normalizePlaceText, searchPlaces } from './placeSearch.ts';

const index = decodePlaceIndex({
  city: 'lucknow',
  name: 'Lucknow',
  places: [
    ['Hazratganj', 'neighbourhood', '', 26.8467, 80.9462, 86, '', 'हज़रतगंज', 'Hazrat Ganj'],
    ['Hazratganj Metro Station', 'metro station', 'Hazratganj', 26.848, 80.945, 90, '', '', ''],
    ['Sharma Medical Store', 'pharmacy', 'Hazratganj', 26.847, 80.947, 42, '', '', ''],
    ['Mahanagar', 'neighbourhood', '', 26.876, 80.927, 86, '', '', ''],
    ['Mahanagar Hospital', 'hospital', 'Mahanagar', 26.875, 80.926, 80, '', '', ''],
    ['Aminabad Market', 'market', 'Aminabad', 26.847, 80.918, 72, '', '', ''],
    ['King George Medical University', 'college', 'Chowk', 26.87, 80.91, 80, 'KGMU', '', 'KGMU'],
  ],
});

test('normalizePlaceText handles case, punctuation and accents', () => {
  assert.equal(normalizePlaceText('  Hazrat-Ganj!! '), 'hazrat ganj');
  assert.equal(normalizePlaceText('हज़रतगंज'), 'हज़रतगंज');
});

test('exact matches come before prefix matches and small shops', () => {
  const res = searchPlaces(index.places, 'hazratganj');
  assert.equal(res[0].name, 'Hazratganj');
  assert.ok(res.some((r) => r.name === 'Hazratganj Metro Station'));
  const shopIdx = res.findIndex((r) => r.name === 'Sharma Medical Store');
  const metroIdx = res.findIndex((r) => r.name === 'Hazratganj Metro Station');
  assert.ok(metroIdx >= 0 && (shopIdx < 0 || metroIdx < shopIdx));
});

test('well-known places rank ahead of small shops for the same prefix', () => {
  const res = searchPlaces(index.places, 'mahanagar');
  assert.equal(res[0].name, 'Mahanagar');
  assert.equal(res[1].name, 'Mahanagar Hospital');
});

test('tolerates small spelling mistakes', () => {
  const res = searchPlaces(index.places, 'hazratgaj');
  assert.ok(res.some((r) => r.name === 'Hazratganj'), 'expected Hazratganj for one-letter drop');
  const res2 = searchPlaces(index.places, 'mahanagr');
  assert.ok(res2.some((r) => r.name === 'Mahanagar'));
});

test('works in Hindi and with alternative names', () => {
  const hi = searchPlaces(index.places, 'हज़रतगंज');
  assert.ok(hi.some((r) => r.name === 'Hazratganj'));
  const alt = searchPlaces(index.places, 'kgmu');
  assert.ok(alt.some((r) => r.name === 'King George Medical University'));
});

test('multi-word queries match across name, locality and type', () => {
  const res = searchPlaces(index.places, 'hospital mahanagar');
  assert.equal(res[0].name, 'Mahanagar Hospital');
});

test('returns at most the requested limit and nothing for nonsense', () => {
  assert.ok(searchPlaces(index.places, 'a', 3).length <= 3);
  assert.equal(searchPlaces(index.places, 'zzzzqqqqxxxx').length, 0);
  assert.equal(searchPlaces(index.places, '   ').length, 0);
});

test('editDistance is bounded', () => {
  assert.equal(editDistance('hazratganj', 'hazratgaj', 2), 1);
  assert.equal(editDistance('abc', 'xyz', 2), 3);
});
