import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptRoadNames } from '../data/api.ts';
import { buildDirections, directionSubText } from './directions.ts';

const GEOMETRY: [number, number][] = [
  [73.10, 19.00],
  [73.101, 19.00],
  [73.102, 19.00],
  [73.103, 19.00],
];

test('road name runs become one name per geometry segment', () => {
  const names = adaptRoadNames(
    [
      { from_index: 0, to_index: 2, name: 'Panvel Station Road' },
      { from_index: 2, to_index: 3, name: 'Kalamboli Marg' },
    ],
    GEOMETRY,
  );
  assert.deepEqual(names, ['Panvel Station Road', 'Panvel Station Road', 'Kalamboli Marg', null]);
});

test('missing, empty or out-of-range runs are ignored, never guessed', () => {
  assert.deepEqual(adaptRoadNames(null, GEOMETRY), [null, null, null, null]);
  assert.deepEqual(adaptRoadNames([], GEOMETRY), [null, null, null, null]);
  assert.deepEqual(
    adaptRoadNames(
      [
        { from_index: -2, to_index: 1, name: 'Start Road' },
        { from_index: 1, to_index: 2, name: '   ' },
        { from_index: 2, to_index: 99, name: 'End Road' },
      ],
      GEOMETRY,
    ),
    ['Start Road', null, 'End Road', null],
  );
  assert.deepEqual(adaptRoadNames([{ from_index: 0, to_index: 1, name: 'A' }], [[73.1, 19.0]]), [null]);
});

test('adapted road names flow into a turn step and its sub line', () => {
  // A right-angle left turn at the second vertex.
  const coords: [number, number][] = [
    [73.10, 19.00],
    [73.101, 19.00],
    [73.101, 19.001],
  ];
  const names = adaptRoadNames(
    [
      { from_index: 0, to_index: 1, name: 'Old Road' },
      { from_index: 1, to_index: 2, name: 'Palm Beach Road' },
    ],
    coords,
  );
  const steps = buildDirections({ coords, dropName: 'Kalamboli', roadNames: names });
  const turn = steps.find((s) => s.kind === 'turn');
  assert.ok(turn, JSON.stringify(steps));
  assert.equal(turn.roadName, 'Palm Beach Road');
  assert.equal(directionSubText(turn, null), 'onto Palm Beach Road');
});
