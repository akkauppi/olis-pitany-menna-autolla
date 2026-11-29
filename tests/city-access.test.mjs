import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { EVERYDAY_BENCHMARK } from '../public/walks/access-score.js';
import { benchmarkInputs, evaluateBenchmark } from '../public/walks/benchmark-replay.js';
import {
  assessCityHome, calculateCityStatistics, cityScenario, cityStatistics, identity, REFERENCE_POLICY,
  createCityRowCache, gridCellStatistics, pendingCityStatistics, replayCitySelection
} from '../public/walks/city-access.js';
import { decodeCityHomes } from '../public/walks/city-data.js';

const packed = gunzipSync(readFileSync(new URL('../public/atlas/city-homes.bin.gz', import.meta.url)));
const { homes, metadata } = decodeCityHomes(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength));
const { services } = JSON.parse(readFileSync(new URL('../public/atlas/espoo-services.json', import.meta.url)));
const oittaa = homes.find(h => h.id === '101843289C');
const unresolved = homes.find(h => h.node === -1 && h.units > 0);
const resolvedMissing = homes.find(h => h.node >= 0 && h.units > 0 && h.distances.every(d => d === null));
const sample = [oittaa, unresolved, resolvedMissing];
const sources = { services, metadata };
const state = {
  weights: EVERYDAY_BENCHMARK.weights, recreationWeights: {}, limit: 500, workLimit: 3000, rule: 'smooth',
  jobs: [], custom: [], includeCustom: false, shoreActivity: 'any'
};
const scenario = cityScenario(state, metadata);
const bothCells = [{ indices: [0, 1], units: oittaa.units + unresolved.units }, { indices: [2], units: resolvedMissing.units }];
const total = sample.reduce((acc, home) => acc + home.units, 0);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

function verifyCompact(home, i, settings, input, stats) {
  const full = assessCityHome(home, i, stats.scenario, settings, input).result;
  assert.deepEqual(stats.rows[i].result, { ...full, categoryContributions: [] });
  if (full.lower !== null) {
    close(full.categoryContributions.reduce((sum, c) => sum + c.contributionLower, 0), full.lower);
    close(full.categoryContributions.reduce((sum, c) => sum + c.contributionUpper, 0), full.upper);
  }
  return full;
}

test('public selection, benchmark, conditional reference and area bounds reconcile on actual archived buildings', () => {
  const stats = cityStatistics(sample, bothCells, scenario, state, sources);
  const [selected, missingOrigin, missingRoutes] = sample.map((home, i) => verifyCompact(home, i, state, sources, stats));
  const benchmark = evaluateBenchmark(benchmarkInputs(oittaa, metadata, services));
  assert.deepEqual(selected.categoryContributions, benchmark.categoryContributions);
  assert.equal(selected.lower, benchmark.lower);
  assert.equal(selected.upper, benchmark.upper);
  assert.ok(selected.upper < 100);
  if (metadata.version === 'espoo-homes-008bafd6247233f5') close(selected.lower, 15.0305716864);
  assert.deepEqual([selected.score, selected.recordedCandidateScore, selected.routeCoverage], [null, selected.lower, 'complete']);
  assert.deepEqual([missingOrigin.reason, missingRoutes.routeCoverage, missingRoutes.lower],
    ['origin_unresolved', 'none', 0]);
  assert.equal(stats.cells[0].scoredHomes.apartments, oittaa.units);
  close(stats.cells[0].scoredHomes.lower, selected.lower);
  close(stats.cells[0].scoredHomes.upper, selected.upper);
  close(stats.cells[0].scoredHomes.recordedCandidateMean, selected.recordedCandidateScore);
  assert.equal(stats.cells[1].scoredHomes.status, 'empty');
  assert.equal(stats.city.apartments, total);
  assert.equal(stats.cells[0].apartments + stats.cells[1].apartments, total);
  close(stats.city.lower, selected.lower * oittaa.units / total);
  close(stats.city.upper, (selected.upper * oittaa.units + 100 * unresolved.units + missingRoutes.upper * resolvedMissing.units) / total);
  assert.equal(stats.reference.apartments, oittaa.units);
  assert.equal(stats.city.includedApartments, oittaa.units);
  assert.equal(stats.city.excludedApartments, unresolved.units + resolvedMissing.units);
  assert.equal(stats.reference.percentile(selected.recordedCandidateScore), 50);

  const pin = { ...oittaa, id: null, units: 0, nearest: oittaa.nearest.map(index => services[index] ?? null) };
  const pinScore = assessCityHome(pin, null, scenario, state, sources).result;
  assert.equal(pinScore.lower, selected.lower);
  assert.equal(pinScore.upper, selected.upper);
  const rearranged = cityStatistics([pin, ...sample.toReversed()], [{ indices: [3] }], scenario, state, sources);
  assert.equal(rearranged.reference.referenceId, stats.reference.referenceId);
  assert.equal(rearranged.reference.totalApartments, total);
  assert.equal(rearranged.reference.percentile(pinScore.recordedCandidateScore), 50);
});

test('cache keeps weighted score, curve, scope and reference identities synchronized across settings changes', () => {
  const cache = createCityRowCache();
  const evaluate = (settings, input = sources) => {
    const s = cityScenario(settings, input.metadata);
    const stats = cityStatistics(sample, bothCells, s, settings, input, cache);
    const full = verifyCompact(oittaa, 0, settings, input, stats);
    assert.equal(stats.reference.referenceId, s.referenceId);
    return { s, full };
  };
  const base = evaluate(state);
  const half = evaluate({ ...state, limit: 1000 });
  const hard = evaluate({ ...state, rule: 'threshold' });
  const weight = evaluate({ ...state, weights: { ...state.weights, rail: 5 } });
  for (const { s, full } of [half, hard, weight]) {
    assert.equal(s.measurementId, base.s.measurementId);
    assert.notEqual(s.preferenceId, base.s.preferenceId);
    assert.notEqual(s.referenceId, base.s.referenceId);
    assert.notEqual(full.lower, base.full.lower);
  }
  assert.ok(half.full.lower > base.full.lower);
  assert.notEqual(hard.full.modelVersion, base.full.modelVersion);
  const obsolete = evaluate(state, { services, metadata: { ...metadata, graphVersion: 'different-walk-edition' } });
  assert.equal(obsolete.full.upper, 100);
  assert.notEqual(obsolete.s.measurementId, base.s.measurementId);
  assert.equal(obsolete.s.preferenceId, base.s.preferenceId);
  assert.notEqual(obsolete.s.referenceId, base.s.referenceId);
  assert.deepEqual(evaluate(state).full, base.full);
  const moved = point => cityScenario({ ...state, includeCustom: true, custom: [{ id: 'mine', point }] }, metadata);
  assert.notEqual(moved([1, 2]).measurementId, moved([1, 3]).measurementId);
  assert.equal(moved([1, 2]).preferenceId, moved([1, 3]).preferenceId);
});

test('moving an included destination and replacing its worker output updates measurements under the same preferences', () => {
  const cache = createCityRowCache();
  const customState = { ...state, weights: { custom: 1 }, includeCustom: true,
    custom: [{ id: 'custom-1', point: [25480000, 6670000] }] };
  const moved = { ...customState, custom: [{ id: 'custom-1', point: [25480020, 6670030] }] };
  const before = cityScenario(customState, metadata), after = cityScenario(moved, metadata);
  const row = (s, settings, extra) => {
    const input = { ...sources, ...extra };
    const stats = cityStatistics([oittaa], [{ indices: [0] }], s, settings, input, cache);
    return verifyCompact(oittaa, 0, settings, input, stats);
  };
  const observed = mm => ({ custom: { nearest: [0], distances: [mm] } });
  assert.equal(row(before, customState, observed(500000)).recordedCandidateScore, 50);
  const stale = row(after, moved, { ...observed(500000), customPending: true });
  assert.equal(stale.status, 'pending');
  assert.equal(stale.recordedCandidateScore, null);
  assert.equal(row(after, moved, { customError: true }).status, 'unavailable');
  assert.equal(row(after, moved, observed(1000000)).recordedCandidateScore, 25);
  assert.equal(before.preferenceId, after.preferenceId);
  assert.notEqual(before.measurementId, after.measurementId);
  assert.notEqual(before.referenceId, after.referenceId);
});

test('cancelled city calculations publish no partial reference or stale area while the next scenario finishes', async () => {
  const cache = createCityRowCache();
  const nextState = { ...state, limit: 750 };
  const next = cityScenario(nextState, metadata);
  const pending = pendingCityStatistics(sample, bothCells, next, total);
  assert.equal(pending.scenario.referenceId, next.referenceId);
  assert.equal(pending.city.apartments, total);
  assert.equal(pending.cells[0].apartments, bothCells[0].units);
  assert.equal(pending.reference.percentile(25), null);
  assert.ok(pending.rows.every(row => row.result.status === 'pending' && row.result.lower === null));
  let checks = 0;
  const stale = await calculateCityStatistics(sample, bothCells, scenario, state, sources, cache, () => ++checks < 3);
  assert.equal(stale, null);
  const fresh = await calculateCityStatistics(sample, bothCells, next, nextState, sources, cache, () => true);
  const uncached = cityStatistics(sample, bothCells, next, nextState, sources);
  assert.deepEqual(fresh.rows, uncached.rows);
  assert.deepEqual(fresh.city, uncached.city);
  assert.equal(fresh.reference.referenceId, next.referenceId);
});

test('configuration failures and missing or failed dynamic route layers remain explicit to the reference and areas', () => {
  for (const [settings, reason] of [
    [{ ...state, weights: { grocery: 0 } }, 'no_active_weights'],
    [{ ...state, weights: { grocery: -1 } }, 'invalid_weights'],
    [{ ...state, weights: { grocery: Infinity } }, 'invalid_weights'],
    [{ ...state, limit: 0 }, 'invalid_half_distance'],
    [{ ...state, limit: NaN }, 'invalid_half_distance'],
    [{ ...state, weights: { custom: 5 } }, 'empty_personal_destinations'],
    [{ ...state, weights: { primary: 1 }, schoolShares: [0, 0, 0] }, 'invalid_group_weights']
  ]) {
    const s = cityScenario(settings, metadata);
    const stats = cityStatistics(sample, bothCells, s, settings, sources);
    assert.equal(stats.rows[0].result.reason, reason);
    assert.equal(stats.city.status, 'invalid');
    assert.equal(stats.city.lower, null);
    assert.equal(stats.reference.percentile(0), null);
  }
  const park = { ...state, recreationWeights: { park: 5 } };
  const s = cityScenario(park, metadata);
  for (const [extra, status] of [[{}, 'pending'], [{ recreationError: true }, 'unavailable']]) {
    const input = { ...sources, ...extra };
    const stats = cityStatistics(sample, bothCells, s, park, input);
    assert.equal(verifyCompact(oittaa, 0, park, input, stats).status, status);
    assert.equal(stats.city.status, status);
    assert.equal(stats.city.apartments, total);
    assert.equal(stats.cells[0].recordedCandidateMean, null);
    assert.equal(stats.reference.ready, false);
  }
  const observed = { ...oittaa, recreation: [null, null, { site: { id: 'gate', place: 'oittaaPark' }, distanceMm: 570943 }] };
  const row = assessCityHome(observed, 0, s, park, sources);
  const recorded = row.result.categoryContributions.find(c => c.categoryId === 'park');
  close(recorded.normalizedWeight, 5 / 17);
  assert.equal(row.observations.park.destinationId, 'oittaaPark');
  assert.equal(recorded.reason, 'candidate_with_incomplete_coverage');
  assert.equal(row.result.status, 'bounded');
});

test('public selection replay validates canonical identities, editions, origin and routed measurement', () => {
  const { measurement, preference, measurementId, preferenceId, referenceId } = scenario;
  const record = { buildingId: oittaa.id, point: oittaa.point, scenario: { measurement, preference, measurementId, preferenceId, referenceId },
    ...assessCityHome(oittaa, 0, scenario, state, sources) };
  const exported = JSON.parse(JSON.stringify(record));
  assert.deepEqual(replayCitySelection(exported), record.result);
  for (const alter of [
    e => { e.scenario.preference.weights.bus = 5; }, e => { e.scenario.measurement.graph += '-replaced'; },
    e => { e.context.measurementId += '-old'; }, e => { e.scenario.referenceId = 'unrelated'; },
    e => { e.context.graphVersion = 'other'; }, e => { e.point[0] += 10; },
    e => { e.buildingId = 'another'; }, e => { e.observations.grocery.candidateDistanceM = null; },
    e => { e.observations.grocery.candidateDistanceM = -1; }
  ]) {
    const altered = structuredClone(exported);
    alter(altered);
    assert.throws(() => replayCitySelection(altered));
  }
  assert.equal(Object.keys(record.observations).length, Object.keys(EVERYDAY_BENCHMARK.weights).length);
});

test('eligibility belongs to measurements and replay rejects a positive school budget with no shares', () => {
  const family = { ...state, weights: {primary:2,lowerSecondary:1,upperSecondary:1}, schoolShares:[2,1,1] };
  const s = cityScenario(family,metadata);
  assert.equal(s.profile.status,'valid');
  assert.equal(s.measurementId,scenario.measurementId);
  assert.ok(s.measurement.eligibility);
  const record = { buildingId:oittaa.id, point:oittaa.point, scenario:s, ...assessCityHome(oittaa,0,s,family,sources) };
  assert.deepEqual(replayCitySelection(record),record.result);
  const bad = structuredClone(record);
  bad.scenario.preference.schoolGroup.shares.fill(0);
  bad.scenario.preferenceId = identity('preference',bad.scenario.preference);
  bad.scenario.referenceId = identity('reference',[metadata.version,s.measurementId,bad.scenario.preferenceId,REFERENCE_POLICY]);
  assert.throws(() => replayCitySelection(bad), /school subdivision/);
});

test('the uncertainty map distinguishes interval widths independently of position on the score scale', async () => {
  const { mapValue } = await import('../public/walks/city-access-view.js');
  const colour = (lower, upper) => mapValue({ status:'bounded', lower, upper }, 'evidence');
  assert.equal(colour(40, 70), colour(10, 40));
  assert.equal(colour(100, 100), colour(0, 0));
  assert.equal(new Set([[60,60], [60,61], [40,70], [20,90], [0,100]].map(pair => colour(...pair))).size, 5);
  assert.notEqual(colour(0,100), mapValue({status:'pending'}, 'evidence'));
});

test('tile averages weight scored apartments, including measured zero and excluding missing scores and pins', () => {
  const row = (units, score, upper) => ({units, result: {status:'bounded', recordedCandidateScore:score, lower:score ?? 0, upper}});
  const rows = [row(3,0,20), row(1,80,100), row(90,null,100), row(0,100,100)];
  const cell = gridCellStatistics(rows);
  assert.equal(cell.apartments,94);
  assert.equal(cell.scoredHomes.apartments,4);
  assert.equal(cell.scoredHomes.recordedCandidateMean,20);
  assert.equal(cell.scoredHomes.lower,20);
  assert.equal(cell.scoredHomes.upper,40);
  assert.equal(gridCellStatistics([row(1,0,0)]).scoredHomes.recordedCandidateMean,0);
  assert.equal(gridCellStatistics([row(1,null,100)]).scoredHomes.recordedCandidateMean,null);
  const pending = gridCellStatistics([...rows,{units:1,result:{status:'pending'}}]).scoredHomes;
  assert.equal(pending.status,'pending');
  assert.equal(pending.recordedCandidateMean,null);
});
