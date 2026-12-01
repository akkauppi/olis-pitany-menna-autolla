import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { groupHomes } from '../public/walks/city-scores.js';
import {
  weekPreferences,
  chooseWeekProfile,
  setTripCount,
  weekProfiles,
  walkingPaces,
  weeklyKilometres,
  weeklyPopulation,
  splitWeek,
  histogramBin,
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
  const split = splitWeek(homes, 3, pop, 1.1, 24);
  assert.equal(split.under, 10);
  assert.equal(split.binWithin[0], 6);
  assert.equal(split.binWithin[1], 4);
  assert.equal(split.binOver[1], 5);
  assert.equal(split.binOver[regularBins], 13);
  assert.deepEqual([...split.within], [4, 6, 0]);
  assert.equal(split.meanKm[0], (3 + 1.2 * 5 + 26 * 7) / 16);
  assert.equal(split.meanKm[1], (0.5 * 2 + 1.1 * 4 + 25 * 6) / 12);
  assert.ok(Number.isNaN(split.meanKm[2]));
  assert.deepEqual([0, 1, 1.001, 24, 24.01].map(km => histogramBin(km, 24)), [0, 0, 1, 23, 24]);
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

test('legacy weeks keep custom trips and migrate numeric speeds to the closest named pace', () => {
  const names = ['grocery', 'rail'];
  assert.deepEqual(weekPreferences(null, names), {
    trips: { grocery: 3, rail: 2 },
    profile: 'rail-two',
    customTrips: null,
    speed: 4.8,
    mapColours: 'cutoff',
    budget: 120,
    unit: 'min'
  });
  assert.deepEqual(
    weekPreferences({ trips: { rail: 0, grocery: -1, unknown: 3 }, speed: 99, budget: -5, unit: 'x', mapColours: 'bad' }, names),
    { trips: { rail: 0 }, profile: 'custom', customTrips: null, speed: 4.8, budget: 120, unit: 'min', mapColours: 'cutoff' }
  );
  for (const [previous, expected] of [
    [2, 2.4],
    [3.3, 3.6],
    [4.5, 4.8],
    [5.8, 6],
    [8, 6]
  ]) {
    const restored = weekPreferences({ trips: {}, unit: 'km', speed: previous, budget: 0, mapColours: 'histogram' }, names);
    assert.deepEqual(restored, {
      trips: {},
      profile: 'custom',
      customTrips: null,
      speed: expected,
      mapColours: 'histogram',
      budget: 0,
      unit: 'km'
    });
  }
  for (const { speed } of walkingPaces) assert.equal(weekPreferences({ speed }, names).speed, speed);
});

test('trying presets retains the most recent custom week, including a workplace and zero-count rows', () => {
  const names = ['grocery', 'rail', 'work1', 'bus', 'library', 'kindergarten', 'primary', 'sea', 'park'];
  const trips = { work1: 3, library: 1, rail: 0 };
  let prefs = weekPreferences({ trips, speed: 3.6, unit: 'km', budget: 7.5 }, names);
  for (const [id, profile] of Object.entries(weekProfiles)) {
    chooseWeekProfile(prefs, id);
    assert.deepEqual(prefs.trips, profile.trips);
    assert.notEqual(prefs.trips, profile.trips);
    prefs = weekPreferences(JSON.parse(JSON.stringify(prefs)), names);
    assert.equal(prefs.profile, id);
    assert.deepEqual(prefs.customTrips, trips);
    assert.deepEqual([prefs.unit, prefs.budget, prefs.speed], ['km', 7.5, 3.6]);
  }
  chooseWeekProfile(prefs, 'custom');
  assert.deepEqual(prefs.trips, trips);
  assert.deepEqual(weekPreferences(prefs, names), prefs);
  chooseWeekProfile(prefs, 'daycare');
  setTripCount(prefs, 'kindergarten', 5);
  assert.equal(prefs.profile, 'custom');
  assert.equal(weekProfiles.daycare.trips.kindergarten, 10);
  chooseWeekProfile(prefs, 'outdoors');
  chooseWeekProfile(prefs, 'custom');
  assert.deepEqual(prefs.trips, { grocery: 3, kindergarten: 5 });
  const fresh = weekPreferences(null, names);
  chooseWeekProfile(fresh, 'custom');
  assert.deepEqual(fresh.trips, {});
  chooseWeekProfile(fresh, 'rail-five');
  const reloaded = weekPreferences(fresh, names);
  chooseWeekProfile(reloaded, 'custom');
  assert.deepEqual(reloaded.trips, {});
});
