import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FOG_BANDS,
  bandForVisibility,
  checkReading,
  defaultFogBandLimits,
  liveReasonLine,
  previewReasonLine,
  resolveLimit,
  suggestForBand,
} from './fogBands.ts';

test('band edges: 50, 51, 200, 201, 500, 501, 1000, 1001', () => {
  assert.equal(bandForVisibility(0).id, 'very_dense');
  assert.equal(bandForVisibility(50).id, 'very_dense');
  assert.equal(bandForVisibility(51).id, 'dense');
  assert.equal(bandForVisibility(200).id, 'dense');
  assert.equal(bandForVisibility(201).id, 'moderate');
  assert.equal(bandForVisibility(500).id, 'moderate');
  assert.equal(bandForVisibility(501).id, 'shallow');
  assert.equal(bandForVisibility(1000).id, 'shallow');
  assert.equal(bandForVisibility(1001).id, 'clear');
});

test('default suggested limits per band', () => {
  const limits = defaultFogBandLimits();
  assert.equal(limits.very_dense, 1000);
  assert.equal(limits.dense, 1000);
  assert.equal(limits.moderate, 1500);
  assert.equal(limits.shallow, 2000);
  assert.equal(limits.clear, null);
  assert.equal(FOG_BANDS.find((b) => b.id === 'very_dense')?.holdOrders, true);
  for (const b of FOG_BANDS) {
    if (b.id !== 'very_dense') assert.equal(b.holdOrders, false);
  }
});

test('company edits override the defaults per band', () => {
  const edited = { ...defaultFogBandLimits(), shallow: 1500, dense: null };
  assert.equal(suggestForBand(bandForVisibility(700), edited).limitM, 1500);
  assert.equal(suggestForBand(bandForVisibility(100), edited).limitM, null);
});

test('missing and old readings never set a limit', () => {
  const now = Date.parse('2026-12-20T06:00:00Z');
  assert.equal(checkReading(null, now).status, 'missing');
  assert.equal(checkReading({ visibility_m: null, observed_at: '2026-12-20T05:30:00Z' }, now).status, 'missing');
  assert.equal(checkReading({ visibility_m: 500, observed_at: null }, now).status, 'missing');
  assert.equal(checkReading({ visibility_m: 500, observed_at: 'not-a-date' }, now).status, 'missing');
  const old = checkReading({ visibility_m: 500, observed_at: '2026-12-20T03:59:00Z' }, now);
  assert.equal(old.status, 'old');
  assert.match(old.reason, /more than 2 hours old/);
  const fresh = checkReading({ visibility_m: 700, observed_at: '2026-12-20T05:30:00Z' }, now);
  assert.equal(fresh.status, 'ok');
  if (fresh.status === 'ok') assert.equal(fresh.visibilityM, 700);
});

test('readings at or above 10 km are treated as clear (> 1000 m)', () => {
  const now = Date.parse('2026-12-20T06:00:00Z');
  const fresh = checkReading({ visibility_m: 9999, at_least: true, observed_at: '2026-12-20T05:45:00Z' }, now);
  assert.equal(fresh.status, 'ok');
  if (fresh.status === 'ok') {
    assert.equal(bandForVisibility(fresh.visibilityM).id, 'clear');
    assert.equal(fresh.visibilityText, '10 km or more');
  }
});

test('a limit that cannot be met falls back to the closest feasible one', () => {
  const options = [
    { limitM: 3000, feasible: true },
    { limitM: 2000, feasible: false },
    { limitM: 1500, feasible: true },
    { limitM: 1000, feasible: false },
  ];
  const exact = resolveLimit(3000, options);
  assert.deepEqual(exact, { limitM: 3000, adjusted: false, fallbackFastest: false, suggestedLimitM: 3000 });
  const closest = resolveLimit(2000, options);
  assert.equal(closest.limitM, 1500);
  assert.equal(closest.adjusted, true);
  assert.equal(closest.fallbackFastest, false);
  const none = resolveLimit(1000, [{ limitM: 3000, feasible: false }]);
  assert.equal(none.fallbackFastest, true);
  assert.equal(none.limitM, null);
  assert.equal(resolveLimit(null, options).limitM, null);
});

test('reason lines read plainly, including hold and preview wording', () => {
  const shallow = bandForVisibility(700);
  assert.equal(
    liveReasonLine('700 m', shallow, { limitM: 2000, adjusted: false, fallbackFastest: false, suggestedLimitM: 2000 }),
    'Airport visibility 700 m, shallow fog. Limit set to 2 km.',
  );
  const veryDense = bandForVisibility(30);
  assert.match(
    liveReasonLine('30 m', veryDense, { limitM: 1000, adjusted: false, fallbackFastest: false, suggestedLimitM: 1000 }),
    /very dense fog\. New orders would be held; still showing the 1 km plan\./,
  );
  assert.match(
    liveReasonLine('700 m', shallow, { limitM: 1500, adjusted: true, fallbackFastest: false, suggestedLimitM: 2000 }),
    /2 km could not be met on this trip, so the limit is set to the closest one that can: 1\.5 km\./,
  );
  assert.match(previewReasonLine(bandForVisibility(300), { limitM: 1500, adjusted: false, fallbackFastest: false, suggestedLimitM: 1500 }), /Preview only, not live: moderate fog \(201–500 m\)\. Limit set to 1\.5 km\./);
  assert.match(liveReasonLine('5 km', bandForVisibility(5000), { limitM: null, adjusted: false, fallbackFastest: false, suggestedLimitM: null }), /No limit suggested\./);
});

test('both cities use the same band table (Delhi and Lucknow fixtures)', () => {
  const now = Date.parse('2026-12-20T06:00:00Z');
  const delhi = checkReading({ station_name: 'Delhi airport (Palam)', visibility_m: 1000, observed_at: '2026-12-20T05:30:00Z' }, now);
  const lucknow = checkReading({ station_name: 'Lucknow airport', visibility_m: 1001, observed_at: '2026-12-20T05:30:00Z' }, now);
  assert.equal(delhi.status, 'ok');
  assert.equal(lucknow.status, 'ok');
  if (delhi.status === 'ok') assert.equal(bandForVisibility(delhi.visibilityM).id, 'shallow');
  if (lucknow.status === 'ok') assert.equal(bandForVisibility(lucknow.visibilityM).id, 'clear');
});
