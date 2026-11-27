import test from 'node:test';
import assert from 'node:assert/strict';
import { routeLanes } from '../public/walks/route-lanes.js';

const project = ([x, y]) => [x - 25480000, y - 6673000];
const metric = (points) => points.map(([x, y]) => [x + 25480000, y + 6673000]);
const corridor = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100]
];
const turns = (lane) => lane.commands.filter(([method]) => method === 'arcTo');
const near = (a, b) => assert(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);

test('reverse-traversed, millimetre-shifted routes stay on separate concentric lanes around bends', () => {
  const a = { key: 'a', points: metric(corridor) };
  const b = { key: 'b', points: metric(corridor.toReversed().map(([x, y]) => [x + 0.004, y - 0.003])) };
  const lanes = routeLanes([a, b], project);
  const [outer, inner] = lanes.map(turns);
  assert.equal(outer.length, 2);
  assert.equal(inner.length, 2);
  for (let i = 0; i < 2; i++) {
    const o = outer[i],
      n = inner[1 - i];
    // The tangent arcs share a centre, with more than three pixels of clear space between 2.7 px strokes.
    near(o[1] - n[1], 6.4);
    near(Math.abs(o[2] - n[2]), 6.4);
    near(o.at(-1) - n.at(-1), 6.4);
  }
  const reversed = routeLanes([b, a], project);
  assert.deepEqual(
    reversed.map((r) => r.commands),
    lanes.toReversed().map((r) => r.commands)
  );
  for (const lane of lanes) {
    assert.deepEqual(lane.commands[0].slice(1), project(lane.points[0]));
    assert.deepEqual(lane.commands.at(-1).slice(-2), project(lane.points.at(-1)));
  }
});

test('split and rejoin use tangent curves, while distinct parallel paths and single routes retain their position', () => {
  const a = {
    key: 'a',
    points: [
      [0, 0],
      [80, 0],
      [130, 40],
      [185, 0],
      [260, 0]
    ]
  };
  const b = {
    key: 'b',
    points: [
      [0, 0],
      [80, 0],
      [130, -40],
      [185, 0],
      [260, 0]
    ]
  };
  const c = {
    key: 'c',
    points: [
      [0, 0.5],
      [80, 0.5]
    ]
  };
  const [la, lb, lc] = routeLanes([a, b, c], (p) => p);
  for (const lane of [la, lb]) {
    assert.equal(lane.commands.filter((c) => c[0] === 'bezierCurveTo').length, 4);
    assert(lane.commands.flatMap((c) => c.slice(1)).every(Number.isFinite));
  }
  assert.deepEqual(lc.commands, [
    ['moveTo', 0, 0.5],
    ['lineTo', 80, 0.5]
  ]);
  assert.deepEqual(
    routeLanes(
      [
        {
          key: 'a',
          points: [
            [0, 0],
            [1e-4, 1e-4]
          ]
        }
      ],
      (p) => p
    )[0].commands,
    [
      ['moveTo', 0, 0],
      ['lineTo', 1e-4, 1e-4]
    ]
  );
});

test('a short overview-scale hairpin has bounded offsets and all coordinates stay finite', () => {
  const points = [
    [0, 0],
    [0, 0],
    [500, 0],
    [500, 0.001],
    [10, 8],
    [510, 7]
  ];
  const lanes = routeLanes(
    Array.from({ length: 8 }, (_, i) => ({ key: String(i), points })),
    (p) => p.map((x) => x / 500)
  );
  for (const line of lanes)
    for (const [method, ...values] of line.commands) {
      assert(
        values.every((v) => Number.isFinite(v) && Math.abs(v) < 4),
        method + ' ' + values
      );
    }
});

test('overlapping spans with different survey vertex spacing share lanes and peel toward their destinations', () => {
  const routes = [
    {
      key: 'a',
      points: [
        [0, 0],
        [100, 0],
        [130, 40]
      ]
    },
    {
      key: 'z',
      points: [
        [0, 0.003],
        [30, 0],
        [60, -0.004],
        [100, 0],
        [130, -40]
      ]
    }
  ];
  for (const flip of [1, -1]) {
    const [lower, upper] = routeLanes(routes, ([x, y]) => [x, flip * y]);
    const offset = (l) => l.commands[1].at(-1) * flip;
    assert(offset(lower) > 2.8);
    assert(offset(upper) < -2.8);
    assert(lower.commands.every((cmd) => cmd.slice(1).every(Number.isFinite)));
  }
});
