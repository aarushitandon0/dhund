import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AppPlan, PlanOption, PlanRoute } from '../data/api.ts';
import { selectRoute } from '../data/api.ts';
import { formatClock12 } from './clock.ts';
import { computeTripView, heldMessage, isHeld, recommendedSelection, sameRoute, tripDataAttrs } from './tripView.ts';

function route(minutes: number, gapM: number, geometry: [number, number][]): PlanRoute {
  return {
    minutes,
    distanceM: 4000,
    distanceKm: 4,
    longestGapM: gapM,
    geometry,
    roadNames: [],
    gapSegment: geometry,
    gapStartM: 0,
    gapEndM: gapM,
    stopsAlong: [],
    places: [],
    placesReachable: 0,
    nearSpans: [],
    backupGapM: null,
    backupWorstPlaceId: null,
    placeSpans: null,
  };
}

const G_FAST: [number, number][] = [[80.9, 26.8], [80.91, 26.81]];
const G_1000: [number, number][] = [[80.9, 26.8], [80.92, 26.82]];
const G_2000: [number, number][] = [[80.9, 26.8], [80.93, 26.83]];

function option(limitM: number, r: PlanRoute | null, extra: number | null): PlanOption {
  return {
    limitM,
    feasible: r !== null,
    minutes: r ? r.minutes : null,
    extraMinutes: extra,
    distanceM: r ? r.distanceM : null,
    distanceKm: r ? r.distanceKm : null,
    longestGapM: r ? r.longestGapM : null,
    geometry: r ? r.geometry : [],
    roadNames: r ? r.roadNames : [],
    gapSegment: r ? r.gapSegment : [],
    gapStartM: r ? 0 : null,
    gapEndM: r ? r.longestGapM : null,
    stopsAlong: [],
    places: r ? [] : null,
    placesReachable: r ? 0 : null,
    nearSpans: [],
    backupGapM: null,
    backupWorstPlaceId: null,
    placeSpans: null,
    corridorUsedKm: 1,
  };
}

function makePlan(recommendedPath: string, dispatchStatus: 'hold' | 'go' | 'unknown' = 'go'): AppPlan {
  return {
    city: 'lucknow',
    cityName: 'Lucknow',
    definition: 'B',
    definitionLabel: 'mapped place to stop',
    straightLineM: 3000,
    limitsM: [2000, 1000],
    fastest: route(8.4, 2811, G_FAST),
    options: [option(2000, route(10, 1500, G_2000), 1.6), option(1000, route(14.2, 958, G_1000), 5.8)],
    stops: [],
    corridorKmUsed: 2,
    partial: false,
    helpRoutes: [],
    helpPartial: false,
    backupRoutes: [],
    backupPartial: false,
    recommended: {
      path: recommendedPath,
      minutes: recommendedPath === '1000' ? 14.2 : recommendedPath === '2000' ? 10 : 8.4,
      extra_minutes: recommendedPath === '1000' ? 5.8 : recommendedPath === '2000' ? 1.6 : 0,
      distance_m: 5500,
      extra_distance_m: 1000,
      longest_gap_m: recommendedPath === '1000' ? 958 : recommendedPath === '2000' ? 1500 : 2811,
      fastest_longest_gap_m: 2811,
      backup_gap_m: null,
      places: 7,
      spots: 6,
      changed: recommendedPath !== 'fastest',
    },
    placesLeftOut: [],
    reportsUnavailable: false,
    dispatch: {
      status: dispatchStatus,
      pause_below_m: 1000,
      visibility_m: dispatchStatus === 'hold' ? 200 : 3000,
      station_name: 'Lucknow airport',
      observed_at: '2026-12-20T00:30:00Z',
    },
    computedMs: 10,
    coldStart: false,
  };
}

test('recommendedSelection reads the API path and falls back to fastest', () => {
  assert.equal(recommendedSelection(makePlan('fastest'), 6), 'fastest');
  assert.equal(recommendedSelection(makePlan('1000'), 6), 1000);
  assert.equal(recommendedSelection(makePlan('2000'), 0), 2000);
  const noRec = { ...makePlan('fastest'), recommended: null };
  assert.equal(recommendedSelection(noRec, 0), 'fastest');
  assert.equal(recommendedSelection(noRec, 6), 1000);
});

test('every rule selects its recommended route and one set of numbers', () => {
  // Rule -> recommended path (the API's answer for this fixture).
  const table: [number, string][] = [
    [0, 'fastest'],
    [2, '2000'],
    [4, '2000'],
    [6, '1000'],
    [8, '1000'],
    [10, '1000'],
  ];
  for (const [rule, path] of table) {
    const plan = makePlan(path);
    const sel = recommendedSelection(plan, rule);
    const view = computeTripView({
      plan,
      gapSel: sel,
      departureMin: 360,
      deliveryExtra: rule,
      rideActive: false,
      chosenByHand: false,
      pickupName: 'Hazratganj',
      dropName: 'Mahanagar',
    });
    const picked = selectRoute(plan, sel);
    assert.equal(view.minutes, picked.route.minutes);
    assert.equal(view.gapM, picked.route.longestGapM);
    assert.equal(view.arrivalClock, formatClock12(360 + picked.route.minutes));
    assert.equal(view.chosenByHand, false);
    assert.equal(view.breaksRule, false);
    assert.equal(view.differsFromRecommended, false);
    // The canonical attributes every view shows are identical for this selection.
    const a = tripDataAttrs(view);
    const b = tripDataAttrs(
      computeTripView({
        plan,
        gapSel: sel,
        departureMin: 360,
        deliveryExtra: rule,
        rideActive: false,
        chosenByHand: false,
        pickupName: 'Hazratganj',
        dropName: 'Mahanagar',
      }),
    );
    assert.deepEqual(a, b);
    assert.equal(a['data-minutes'], String(picked.route.minutes));
    assert.equal(a['data-gap-m'], String(Math.round(picked.route.longestGapM)));
    assert.equal(a['data-route'], sel === 'fastest' ? 'Fastest' : 'Dhundh');
    assert.equal(a['data-arrival'], view.arrivalClock);
  }
});

test('held state removes the arrival time and uses the visibility sentence', () => {
  const plan = makePlan('1000', 'hold');
  assert.equal(isHeld(plan, false), true);
  assert.equal(isHeld(plan, true), false, 'a ride that has already started is not affected');
  assert.equal(heldMessage(plan), 'Orders are paused for thick fog. Airport visibility: 200 m.');
  const view = computeTripView({
    plan,
    gapSel: 1000,
    departureMin: 360,
    deliveryExtra: 6,
    rideActive: false,
    chosenByHand: false,
    pickupName: 'Hazratganj',
    dropName: 'Mahanagar',
  });
  assert.equal(view.held, true);
  assert.equal(view.heldText, 'Orders are paused for thick fog. Airport visibility: 200 m.');
  const attrs = tripDataAttrs(view);
  assert.equal(attrs['data-held'], 'true');
  assert.equal('data-arrival' in attrs, false, 'no arrival time while held');
  const riding = computeTripView({
    plan,
    gapSel: 1000,
    departureMin: 360,
    deliveryExtra: 6,
    rideActive: true,
    chosenByHand: false,
    pickupName: 'Hazratganj',
    dropName: 'Mahanagar',
  });
  assert.equal(riding.held, false);
  assert.ok('data-arrival' in tripDataAttrs(riding));
});

test('a hand-picked route is marked and breaks the rule when it adds too many minutes', () => {
  const plan = makePlan('fastest');
  // Rule allows 2 min; the rider picks the 1000 m route (+5.8 min) by hand.
  const view = computeTripView({
    plan,
    gapSel: 1000,
    departureMin: 360,
    deliveryExtra: 2,
    rideActive: false,
    chosenByHand: true,
    pickupName: 'Hazratganj',
    dropName: 'Mahanagar',
  });
  assert.equal(view.chosenByHand, true);
  assert.equal(view.breaksRule, true);
  assert.equal(view.differsFromRecommended, true);
  assert.equal(tripDataAttrs(view)['data-chosen-by-hand'], 'true');
  assert.equal(tripDataAttrs(view)['data-breaks-rule'], 'true');

  // Within the rule (rule 6) another route (+1.6 min) is chosen by hand but does not break it.
  const plan6 = makePlan('1000');
  const within = computeTripView({
    plan: plan6,
    gapSel: 2000,
    departureMin: 360,
    deliveryExtra: 6,
    rideActive: false,
    chosenByHand: true,
    pickupName: 'Hazratganj',
    dropName: 'Mahanagar',
  });
  assert.equal(within.breaksRule, false);
  assert.equal(within.chosenByHand, true);
  assert.equal(within.differsFromRecommended, true);

  const same = computeTripView({
    plan: plan6,
    gapSel: 1000,
    departureMin: 360,
    deliveryExtra: 6,
    rideActive: false,
    chosenByHand: true,
    pickupName: 'Hazratganj',
    dropName: 'Mahanagar',
  });
  assert.equal(same.chosenByHand, false, 'picking the recommended route is not "chosen by hand"');
});

test('sameRoute compares road geometry', () => {
  assert.equal(sameRoute(route(8.4, 2811, G_FAST), route(8.4, 2811, G_FAST)), true);
  assert.equal(sameRoute(route(8.4, 2811, G_FAST), route(10, 1500, G_2000)), false);
});
