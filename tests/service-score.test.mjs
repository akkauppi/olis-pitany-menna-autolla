import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { cohort, prepare } from '../public/atlas/model.js';
import { makeServiceScorer } from '../public/atlas/service-score.js';

const data = {
  nodes: [
    [0, 0],
    [10, 0],
    [20, 0],
    [30, 0],
    [100, 0]
  ],
  edges: [
    [0, 1, 10000],
    [1, 2, 10000],
    [2, 3, 10000]
  ]
};
function origin(id, node, connectorMm, units, residentialUse = true) {
  return { id, node, connectorMm, point: [data.nodes[node][0], connectorMm / 1000], units, residentialUse };
}
const model = {
  cells: [origin('cell-a', 0, 1000, 7), origin('cell-b', 2, 0, 3), origin('cell-c', 4, 0, 5)],
  buildings: [
    origin('home-a', 0, 1000, 4),
    origin('home-b', 1, 0, 3),
    origin('mixed', 2, 0, 3, false),
    origin('home-c', 4, 0, 5)
  ]
};
const places = [
  { id: 'a', name: 'Grocery A', category: 'food', point: [10, 2] },
  { id: 'b', name: 'Grocery B', category: 'food', point: [20, 0] },
  { id: 'c', name: 'Library', category: 'books', point: [30, 0] },
  { id: 'd', name: 'Grocery D', category: 'food', point: [100, 1] }
];

test('a station reached at either entrance is one site in a neighbourhood study', () => {
  const scorer = makeServiceScorer(data);
  const endpoints = places.slice(0, 2).map((s) => ({ ...s, category: 'rail' }));
  const station = { id: 'station', category: 'rail', point: endpoints[0].point,
    accessPoints: endpoints.map((s) => s.point) };
  const both = scorer.score(model, endpoints, endpoints.map((s) => s.id), ['rail'], 13);
  const grouped = scorer.score(model, [station], ['station'], ['rail'], 13);
  assert.deepEqual(grouped.union, both.union);
  assert.equal(grouped.locations[0].buildingUniqueUnits, both.union.buildingUnits);
  assert.deepEqual(grouped.homes.map((h) => h.nearest[0].distanceMm),
    both.homes.map((h) => h.nearest[0].distanceMm));
});

test('coverage counts a union once, each unique removal and each marginal addition', () => {
  const scorer = makeServiceScorer(data);
  const result = scorer.score(model, places, ['a', 'b'], ['food', 'books'], 13);
  assert.deepEqual(result.union, { gridUnits: 10, buildingUnits: 10 });
  const stats = result.locations.map((r) => [
    r.gridUnits,
    r.buildingUnits,
    r.gridUniqueUnits,
    r.buildingUniqueUnits,
    r.gridMarginalUnits,
    r.buildingMarginalUnits
  ]);
  assert.deepEqual(stats, [
    [7, 7, 7, 4, 0, 0],
    [3, 6, 3, 3, 0, 0],
    [3, 3, 0, 0, 0, 0],
    [5, 5, 0, 0, 5, 5]
  ]);
  for (const site of result.locations) {
    const toggled = site.selected ? ['a', 'b'].filter((id) => id !== site.id) : ['a', 'b', site.id];
    const next = scorer.score(model, places, toggled, [], 13);
    for (const [key, unitKey] of [
      ['grid', 'gridUnits'],
      ['building', 'buildingUnits']
    ]) {
      const difference = next.union[unitKey] - result.union[unitKey];
      assert.equal(difference, site.selected ? -site[key + 'UniqueUnits'] : site[key + 'MarginalUnits']);
    }
  }
});

test('home-to-category paths include both connectors, keep direction and distinguish distance from threshold', () => {
  const scorer = makeServiceScorer(data);
  const r = scorer.score(model, places, new Set(['a', 'c']), ['books', 'food', 'food'], 13, [0, 1]);
  assert.equal(r.residentialUnits, 12);
  assert.equal(r.residentialUnitsAll, 0);
  assert.deepEqual(
    r.homes.map((h) => h.id),
    ['home-a', 'home-b', 'home-c']
  );
  assert.deepEqual(r.homes[0].nearest, [
    { category: 'books', id: 'c', distanceMm: 31000, within: false },
    { category: 'food', id: 'a', distanceMm: 13000, within: true }
  ]);
  assert.deepEqual(r.testHome.nearest, r.homes[0].nearest);
  assert.equal(r.testHome.categoriesReached, 1);
  assert.deepEqual(
    r.homes[2].nearest.map((s) => [s.id, s.distanceMm, s.within]),
    [
      [null, null, false],
      [null, null, false]
    ]
  );
  const backward = scorer.score(model, places, ['a'], ['food'], 100, [20, 0]);
  assert.equal(backward.testHome.nearest[0].distanceMm, null);
  const large = scorer.score(model, places, ['a', 'c'], ['food', 'books'], 31);
  assert.equal(large.residentialUnitsAll, 7);
  const empty = scorer.score(model, places, ['a'], [], 31);
  assert.equal(empty.residentialUnitsAll, 0);
  assert(empty.homes.every((h) => !h.all && !h.nearest.length));
});

test('scores follow point and cohort changes, ties use stable node indices and service IDs', () => {
  const scorer = makeServiceScorer(data);
  const tie = [
    { id: 'z', category: 'one', point: [5, 0] },
    { id: 'x', category: 'one', point: [5, 0] }
  ];
  scorer.score(model, tie, ['z'], ['one'], 20);
  const extra = origin('new', 3, 0, 2);
  const changed = { cells: [...model.cells, extra], buildings: [...model.buildings, extra] };
  const r = scorer.score(changed, tie, ['z', 'x'], ['one'], 20, [0, 0]);
  assert(r.locations.every((s) => s.node === 0 && s.connectorMm === 5000));
  assert.equal(r.testHome.nearest[0].id, 'x');
  assert.equal(r.residentialUnits, 14);
  const moved = scorer.score(model, [{ ...places[0], point: [100, 0] }], ['a'], ['food'], 1);
  assert.equal(moved.union.buildingUnits, 5);
  const disconnected = makeServiceScorer({ nodes: [], edges: [] }).score(
    model,
    places,
    ['a'],
    ['food'],
    100,
    [0, 0]
  );
  assert.equal(disconnected.union.gridUnits, 0);
  assert.equal(disconnected.testHome.nearest[0].distanceMm, null);
});

test('service catchments reproduce the frozen 500 m allocation with candidate markers on nodes', () => {
  const data = JSON.parse(readFileSync(new URL('../public/atlas/geography.json', import.meta.url)));
  const model = prepare(data),
    scorer = makeServiceScorer(data);
  const locs = data.sites.map((s) => ({
    id: s.id,
    name: s.id,
    category: 'service',
    point: data.nodes[s.node]
  }));
  const records = scorer.score(model, locs, 'DEFGK'.split(''), ['service'], 500);
  assert.deepEqual(records.union, { gridUnits: 5225, buildingUnits: 3861 });
  const residential = scorer.score(cohort(model, true), locs, 'BCGKN'.split(''), ['service'], 500);
  assert.deepEqual(residential.union, { gridUnits: 5080, buildingUnits: 4394 });
  assert.equal(residential.residentialUnits, 5482);
  assert.equal(residential.residentialUnitsAll, 4394);
});

test('home scores preserve the denominator, thresholds, profile preferences and distance decay', async () => {
  const { HOME_PROFILES, homeScore } = await import('../public/atlas/service-score.js');
  const home = {
    nearest: [
      { category: 'grocery', distanceMm: 500000 },
      { category: 'pharmacy', distanceMm: 0 },
      { category: 'library', distanceMm: 250000 },
      { category: 'transit', distanceMm: null }
    ]
  };
  const weights = { grocery: 1, pharmacy: 1, library: 2, transit: 2, custom: 2 };
  assert.equal(homeScore(home, weights, 500), 50);
  assert.equal(homeScore(home, weights, 500, 'decay'), 25);
  assert.equal(homeScore(home, { pharmacy: 1 }, 0, 'decay'), 100);
  assert.equal(homeScore(home, { grocery: 1 }, 0), 0);
  assert.equal(homeScore(home, { library: 0 }, 500), null);
  assert.equal(homeScore(home, { custom: 1 }, 500), 0);
  assert.equal(homeScore(home, { transit: 1 }, 500), 0);
  assert.equal(HOME_PROFILES.length, 4);
  const categories = ['bus', 'custom', 'grocery', 'kindergarten', 'library', 'lowerSecondary', 'pharmacy', 'primary', 'rail', 'upperSecondary'];
  for (const p of HOME_PROFILES) {
    assert.deepEqual(Object.keys(p.weights).sort(), categories);
    assert(Object.values(p.weights).every((v) => Number.isInteger(v) && v >= 0 && v <= 5));
    assert(homeScore(home, p.weights, 500) > 0);
  }
});

test('random directed graphs agree with all-pairs shortest paths through changes of cutoff and selection', () => {
  let seed = 39427;
  function random(n) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed % n;
  }
  for (let sample = 0; sample < 18; sample++) {
    const n = 7,
      nodes = Array.from({ length: n }, (_, i) => [i * 8, 0]),
      edges = [];
    const matrix = nodes.map((_, i) => nodes.map((_, j) => (i === j ? 0 : Infinity)));
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if (i === j || random(5) > 0) continue;
        const cost = 40 + random(1500);
        edges.push([i, j, cost]);
        matrix[i][j] = cost;
      }
    for (let k = 0; k < n; k++)
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          matrix[i][j] = Math.min(matrix[i][j], matrix[i][k] + matrix[k][j]);
        }
    const origins = Array.from({ length: 3 }, (_, i) => ({
      id: 'h' + i,
      node: random(n),
      point: [i * 8, 0],
      connectorMm: random(300),
      units: random(14) + 1,
      residentialUse: true
    }));
    const locs = nodes.map(([x], i) => ({
      id: 's' + i,
      point: [x, random(4) / 10],
      name: 's' + i,
      category: 'c' + (i % 2)
    }));
    const scorer = makeServiceScorer({ nodes, edges });
    for (const threshold of [1, 1.5, 0, 1]) {
      const picked = random(n),
        ids = locs.filter(() => random(3) !== 0).map((s) => s.id);
      const result = scorer.score(
        { cells: origins, buildings: origins },
        locs,
        ids,
        ['c0', 'c1'],
        threshold,
        nodes[picked]
      );
      function dist(o, i) {
        return matrix[o.node][i] + o.connectorMm + Math.round(1000 * locs[i].point[1]);
      }
      for (let j = 0; j <= origins.length; j++) {
        const origin = origins[j] || { node: picked, connectorMm: 0 };
        const got = result.homes[j] || result.testHome;
        const want = got.nearest.map(({ category }) => {
          const idsInScope = locs
            .map((s, i) => ({ ...s, distanceMm: dist(origin, i) }))
            .filter((s) => s.category === category && ids.includes(s.id) && Number.isFinite(s.distanceMm))
            .sort((a, b) => a.distanceMm - b.distanceMm || a.id.localeCompare(b.id));
          const first = idsInScope[0];
          return {
            category,
            id: first?.id ?? null,
            distanceMm: first?.distanceMm ?? null,
            within: Boolean(first && first.distanceMm <= threshold * 1000)
          };
        });
        assert.deepEqual(got.nearest, want);
      }
      const expectedUnion = origins.reduce(
        (total, o) =>
          total + (locs.some((s, i) => ids.includes(s.id) && dist(o, i) <= threshold * 1000) ? o.units : 0),
        0
      );
      assert.equal(result.union.gridUnits, expectedUnion);
      for (const [i, loc] of locs.entries()) {
        let total = 0,
          delta = 0;
        for (const o of origins) {
          if (dist(o, i) > threshold * 1000) continue;
          total += o.units;
          const other = locs.some(
            (s, k) => s.id !== loc.id && ids.includes(s.id) && dist(o, k) <= threshold * 1000
          );
          if (!other) delta += o.units;
        }
        const report = result.locations[i];
        assert.deepEqual(
          [report.buildingUnits, report.buildingUniqueUnits, report.buildingMarginalUnits],
          [total, ids.includes(loc.id) ? delta : 0, ids.includes(loc.id) ? 0 : delta]
        );
      }
    }
  }
});

test('inspected service paths reproduce the scored directed walk and both connectors', () => {
  const scorer = makeServiceScorer(data);
  const h = model.buildings[0],
    result = scorer.score(
      model,
      places,
      places.map((s) => s.id),
      ['food', 'books'],
      25
    );
  const expected = result.homes.find((v) => v.id === h.id).nearest;
  const paths = scorer.trace(h, places);
  for (const item of expected) {
    const route = paths.find((v) => v.id === item.id);
    assert.equal(route.distanceMm, item.distanceMm);
    assert.deepEqual(route.points[0], h.point);
    assert.deepEqual(route.points.at(-1), places.find((v) => v.id === item.id).point);
  }
  const blocked = scorer.trace(model.buildings.at(-1), [places[0]])[0];
  assert.equal(blocked.distanceMm, null);
  assert.deepEqual(blocked.points, []);
});
