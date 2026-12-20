import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offsetPoint } from './geo.ts';
import {
  buildDirections,
  currentStepIndex,
  directionMainText,
  directionSpeechText,
  directionSubText,
  formatDirectionDistance,
  STEP_ADVANCE_M,
  type DirectionStep,
} from './directions.ts';

const START: [number, number] = [80.94, 26.85];

/** A route from START made of [length in metres, compass bearing] legs. */
function path(legs: [number, number][]): [number, number][] {
  const out: [number, number][] = [START];
  let p: [number, number] = START;
  for (const [len, bearing] of legs) {
    p = offsetPoint(p, len, bearing);
    out.push(p);
  }
  return out;
}

const maneuvers = (steps: DirectionStep[]) => steps.filter((s) => s.kind !== 'arrive');

test('a straight road has no steps, only the arrival', () => {
  const steps = buildDirections({ coords: path([[600, 90], [600, 90]]), dropName: 'Mahanagar' });
  assert.equal(maneuvers(steps).length, 0);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].kind, 'arrive');
  assert.equal(steps[0].direction, 'arrive');
  assert.equal(steps[0].text, 'Arrive at Mahanagar');
  assert.ok(Math.abs(steps[0].atDistanceAlongRoute - 1200) < 5);
});

test('a clean 90 degree left turn is one "Turn left"', () => {
  const steps = buildDirections({ coords: path([[500, 90], [500, 0]]), dropName: 'Mahanagar' });
  const m = maneuvers(steps);
  assert.equal(m.length, 1);
  assert.equal(m[0].direction, 'left');
  assert.equal(m[0].text, 'Turn left');
  assert.ok(Math.abs(m[0].atDistanceAlongRoute - 500) < 5, `at ${m[0].atDistanceAlongRoute}`);
  assert.equal(steps[steps.length - 1].kind, 'arrive');
});

test('a clean 90 degree right turn is one "Turn right"', () => {
  const steps = buildDirections({ coords: path([[500, 0], [500, 90]]), dropName: 'Mahanagar' });
  const m = maneuvers(steps);
  assert.equal(m.length, 1);
  assert.equal(m[0].direction, 'right');
  assert.equal(m[0].text, 'Turn right');
  assert.ok(Math.abs(m[0].atDistanceAlongRoute - 500) < 5);
});

test('a slight bend is a bear, not a turn', () => {
  const steps = buildDirections({ coords: path([[500, 90], [500, 50]]), dropName: 'Mahanagar' });
  const m = maneuvers(steps);
  assert.equal(m.length, 1);
  assert.equal(m[0].direction, 'bear-left');
  assert.equal(m[0].text, 'Bear left');
});

test('two close turns are merged into the one with the larger angle', () => {
  // East 400 m, a 25 m jog 45° left, then a 70° left onto the next road.
  const steps = buildDirections({ coords: path([[400, 90], [25, 45], [400, 335]]), dropName: 'Mahanagar' });
  const m = maneuvers(steps);
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].direction, 'left');
  assert.equal(m[0].text, 'Turn left');
  // The larger angle is the second turn, about 425 m along the route.
  assert.ok(m[0].atDistanceAlongRoute > 410 && m[0].atDistanceAlongRoute < 440, `at ${m[0].atDistanceAlongRoute}`);
});

test('a 180 degree reversal is a U-turn', () => {
  const steps = buildDirections({ coords: path([[500, 90], [500, 270]]), dropName: 'Mahanagar' });
  const m = maneuvers(steps);
  assert.equal(m.length, 1);
  assert.equal(m[0].direction, 'u-turn');
  assert.equal(m[0].text, 'Make a U-turn');
});

test('a zig-zag of tiny segments gives no spurious turns', () => {
  const coords: [number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const along = offsetPoint(START, i * 10, 90);
    coords.push(offsetPoint(along, i % 2 === 0 ? 4 : -4, 0));
  }
  const steps = buildDirections({ coords, dropName: 'Mahanagar' });
  assert.equal(maneuvers(steps).length, 0, JSON.stringify(maneuvers(steps)));
  assert.equal(steps.length, 1);
});

test('road names: a turn onto a named road gets roadName, shown as "onto"', () => {
  const coords = path([[500, 90], [500, 0]]);
  const steps = buildDirections({
    coords,
    dropName: 'Mahanagar',
    roadNames: ['Old Road', 'New Road'],
  });
  const m = maneuvers(steps);
  assert.equal(m.length, 1);
  assert.equal(m[0].roadName, 'New Road');
  assert.equal(directionSubText(m[0], steps[1]), 'onto New Road');
});

test('road names: a small bend onto a new name is "Continue onto", under 15° is nothing', () => {
  const coords = path([[500, 90], [500, 70], [500, 60]]);
  // 20° left at the first point (new road), 10° left at the second (another new road).
  const steps = buildDirections({
    coords,
    dropName: 'Mahanagar',
    roadNames: ['A Road', 'B Road', 'C Road'],
  });
  const m = maneuvers(steps);
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].kind, 'continue');
  assert.equal(m[0].direction, 'straight');
  assert.equal(m[0].text, 'Continue onto B Road');
  assert.ok(Math.abs(m[0].atDistanceAlongRoute - 500) < 5);
});

test('roundabout info becomes one instruction; without it nothing is guessed', () => {
  const coords = path([[400, 90], [80, 0], [80, 90], [400, 0]]);
  const without = buildDirections({ coords, dropName: 'Mahanagar' });
  assert.ok(!maneuvers(without).some((s) => s.kind === 'roundabout'));
  const withRb = buildDirections({
    coords,
    dropName: 'Mahanagar',
    roundabouts: [{ fromM: 395, toM: 570, exit: 'Ring Road' }],
  });
  const m = maneuvers(withRb);
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].kind, 'roundabout');
  assert.equal(m[0].text, 'At the roundabout, take the exit');
  assert.ok(Math.abs(m[0].atDistanceAlongRoute - 395) < 1);
});

test('currentStepIndex moves on 15 m after the turn point', () => {
  const steps: DirectionStep[] = [
    { kind: 'turn', direction: 'left', atDistanceAlongRoute: 100, text: 'Turn left' },
    { kind: 'turn', direction: 'right', atDistanceAlongRoute: 500, text: 'Turn right' },
    { kind: 'arrive', direction: 'arrive', atDistanceAlongRoute: 1000, text: 'Arrive at X' },
  ];
  assert.equal(currentStepIndex(steps, 0), 0);
  assert.equal(currentStepIndex(steps, 100 + STEP_ADVANCE_M - 1), 0);
  assert.equal(currentStepIndex(steps, 100 + STEP_ADVANCE_M), 1);
  assert.equal(currentStepIndex(steps, 999), 2);
  assert.equal(currentStepIndex(steps, 1000), 2);
});

test('distance rounding: 10 m under 100 m, 50 m under 1 km, else km', () => {
  assert.equal(formatDirectionDistance(14), '10 m');
  assert.equal(formatDirectionDistance(26), '30 m');
  assert.equal(formatDirectionDistance(99), '100 m');
  assert.equal(formatDirectionDistance(120), '100 m');
  assert.equal(formatDirectionDistance(130), '150 m');
  assert.equal(formatDirectionDistance(820), '800 m');
  assert.equal(formatDirectionDistance(990), '1.0 km');
  assert.equal(formatDirectionDistance(1240), '1.2 km');
});

test('main text says "in <distance>" and "now" under 20 m', () => {
  const left: DirectionStep = { kind: 'turn', direction: 'left', atDistanceAlongRoute: 250, text: 'Turn left' };
  assert.equal(directionMainText(left, 250), 'Turn left in 250 m');
  assert.equal(directionMainText(left, 1200), 'Turn left in 1.2 km');
  assert.equal(directionMainText(left, 25), 'Turn left in 30 m');
  assert.equal(directionMainText(left, 19), 'Turn left now');
  const arrive: DirectionStep = { kind: 'arrive', direction: 'arrive', atDistanceAlongRoute: 900, text: 'Arrive at Depot' };
  assert.equal(directionMainText(arrive, 60), 'Arrive at Depot in 60 m');
  assert.equal(directionMainText(arrive, 0, true), 'Arrive at Depot');
});

test('sub line shows "then right" only when the next step is within 150 m', () => {
  const a: DirectionStep = { kind: 'turn', direction: 'left', atDistanceAlongRoute: 100, text: 'Turn left' };
  const near: DirectionStep = { kind: 'turn', direction: 'right', atDistanceAlongRoute: 220, text: 'Turn right' };
  const far: DirectionStep = { kind: 'turn', direction: 'right', atDistanceAlongRoute: 400, text: 'Turn right' };
  assert.equal(directionSubText(a, near), 'then right');
  assert.equal(directionSubText(a, far), null);
  assert.equal(directionSubText({ ...a, roadName: 'MG Road' }, near), 'onto MG Road · then right');
});

test('voice text in English and Hindi', () => {
  const left: DirectionStep = { kind: 'turn', direction: 'left', atDistanceAlongRoute: 250, text: 'Turn left' };
  assert.equal(directionSpeechText(left, 200, 'en'), 'Turn left in 200 metres');
  assert.equal(directionSpeechText(left, 10, 'en'), 'Turn left now');
  assert.equal(directionSpeechText(left, 1200, 'en'), 'Turn left in 1.2 kilometres');
  assert.equal(directionSpeechText(left, 200, 'hi'), '200 मीटर में बाएँ मुड़ें');
  assert.equal(directionSpeechText(left, 10, 'hi'), 'अभी बाएँ मुड़ें');
  const arrive: DirectionStep = { kind: 'arrive', direction: 'arrive', atDistanceAlongRoute: 900, text: 'Arrive at Mahanagar' };
  assert.equal(directionSpeechText(arrive, 50, 'en'), 'Arrive at Mahanagar in 50 metres');
  assert.equal(directionSpeechText(arrive, 50, 'hi'), '50 मीटर में पहुँचें, Mahanagar');
});

test('voice text speaks the road name, and never invents one', () => {
  const named: DirectionStep = {
    kind: 'turn',
    direction: 'left',
    atDistanceAlongRoute: 250,
    text: 'Turn left',
    roadName: 'Palm Beach Road',
  };
  assert.equal(directionSpeechText(named, 200, 'en'), 'Turn left onto Palm Beach Road in 200 metres');
  assert.equal(directionSpeechText(named, 10, 'en'), 'Turn left onto Palm Beach Road now');
  assert.equal(directionSpeechText(named, 200, 'hi'), '200 मीटर में Palm Beach Road पर बाएँ मुड़ें');
  const unnamed: DirectionStep = { kind: 'turn', direction: 'left', atDistanceAlongRoute: 250, text: 'Turn left' };
  assert.equal(directionSpeechText(unnamed, 200, 'en'), 'Turn left in 200 metres');
  const cont: DirectionStep = {
    kind: 'continue',
    direction: 'straight',
    atDistanceAlongRoute: 100,
    text: 'Continue onto Palm Beach Road',
    roadName: 'Palm Beach Road',
  };
  assert.equal(directionSpeechText(cont, 100, 'en'), 'Continue onto Palm Beach Road in 100 metres');
  assert.equal(directionSpeechText(cont, 100, 'hi'), '100 मीटर में आगे बढ़ें, Palm Beach Road');
});
