import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { groupHomes } from '../public/walks/city-scores.js';
import {
  weekPreferences,
  weeklyKilometres,
  weeklyPopulation,
  splitWeek,
  histogramExtent,
  toKilometres,
  toWalkUnit,
  regularBins
} from '../public/walks/weekly-walks.js';

const grocery = { count: 3, distance: (h) => h.distances[0] };
const rail = { count: 2, distance: (h) => h.distances[8] };

test('weekly visits include both legs and require a route to every active destination', () => {
  const home = { node: 4, distances: [640000] };
  assert.equal(weeklyKilometres(home, [grocery]), 3.84);
  assert.equal(toWalkUnit(3.84, 'min', 4.8), 48);
  assert.equal(toWalkUnit(3.84, 'min', 2.4), 96);
  assert.ok(Math.abs(toKilometres(48, 'min', 4.8) - 3.84) < 1e-12);
  assert.equal(toWalkUnit(3.84, 'km', 2.4), 3.84);
  assert.ok(Number.isNaN(weeklyKilometres(home, [grocery, rail])));
  assert.ok(Number.isNaN(weeklyKilometres(home, [])));
  assert.ok(Number.isNaN(weeklyKilometres({ ...home, node: -1 }, [grocery])));
  assert.equal(weeklyKilometres({ ...home, distances: [0] }, [grocery]), 0);
});

test('apartment counts reconcile across the map, the crossing bin and the long-distance tail', () => {
  const homes = [0, 0.5, 1, 1.1, 1.2, 25, 26, null].map((km, i) => ({
    node: 0,
    cell: i % 2,
    units: i + 1,
    distances: [km == null ? null : km * 500000]
  }));
  const pop = weeklyPopulation(homes, [{ ...grocery, count: 1 }]);
  const split = splitWeek(homes, 2, pop, 1.1, 24);
  assert.equal(split.under, 10);
  assert.equal(split.binWithin[0], 6);
  assert.equal(split.binWithin[1], 4);
  assert.equal(split.binOver[1], 5);
  assert.equal(split.binOver[regularBins], 13);
  assert.deepEqual([...split.within], [4, 6]);
  assert.equal(pop.missing, 8);
  assert.equal(
    split.measured.reduce((a, b) => a + b),
    pop.measured
  );
  assert.equal(histogramExtent(360), 360);
});

test('Espoo at 120 minutes matches direct citywide counts and the equivalent kilometre cutoff', () => {
  const bytes = gunzipSync(readFileSync(new URL('../public/atlas/city-homes.bin.gz', import.meta.url)));
  const { homes } = decodeCityHomes(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  );
  const cells = groupHomes(homes);
  for (const [count, within] of [
    [2, 83412],
    [5, 38292]
  ]) {
    const pop = weeklyPopulation(homes, [grocery, { ...rail, count }]);
    const split = splitWeek(homes, cells.length, pop, toKilometres(120, 'min', 4.8), 28.8);
    assert.equal(split.under, within);
    assert.equal(pop.measured, 161117);
    assert.equal(pop.missing, 3968);
    assert.equal(splitWeek(homes, cells.length, pop, 9.6, 28.8).under, within);
  }
});

test('weekly preferences restore valid values and keep an intentional zero-trip week', () => {
  const names = ['grocery', 'rail'];
  assert.deepEqual(weekPreferences(null, names), {
    trips: { grocery: 3, rail: 2 },
    speed: 4.8,
    budget: 120,
    unit: 'min'
  });
  assert.deepEqual(
    weekPreferences({ trips: { rail: 0, grocery: -1, unknown: 3 }, speed: 99, budget: -5, unit: 'x' }, names),
    { trips: { rail: 0 }, speed: 4.8, budget: 120, unit: 'min' }
  );
  assert.deepEqual(weekPreferences({ trips: {}, unit: 'km', speed: 3, budget: 0 }, names), {
    trips: {},
    speed: 3,
    budget: 0,
    unit: 'km'
  });
});
