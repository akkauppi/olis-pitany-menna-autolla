import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deriveUtilityEvidence, EVERYDAY_BENCHMARK, normalizedShares, prepareProfile, scoreBuilding } from '../public/walks/access-score.js';
import { schoolWeights, HOME_PROFILES, SCHOOL_STAGES } from '../public/atlas/service-score.js';

const scope = { measurementId: 'fixture-v1', originResolved: true };
const routed = candidateDistanceM => ({ routeStatus: 'routed', candidateDistanceM, eligibilityVerified: true,
  inventoryCoverage: 'adequate', graphCoverage: 'adequate', evidenceId: 'fixture' });
const atPoints = points => routed(-500 * Math.log2(points / 100));
const profile = (weights, extra = {}) => prepareProfile({ profileId: 'fixture', weights,
  halfDistanceM: Object.fromEntries(Object.keys(weights).map(key => [key, 500])), ...extra });
const score = (weights, observations, extra) => scoreBuilding(profile(weights, extra), observations, scope);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' differs from ' + b);

test('half-distance anchors, unit invariance and validity', () => {
  for (const [i, expected] of [1, .5, .25, .125].entries()) {
    assert.equal(deriveUtilityEvidence(routed(i * 500), 500).lower, expected);
    assert.equal(deriveUtilityEvidence(routed(i * .5), .5).lower, expected);
  }
  for (const d of [-1, null, NaN, Infinity]) assert.equal(deriveUtilityEvidence(routed(d), 500).exact, false);
  for (const h of [0, -5, NaN, Infinity]) assert.throws(() => deriveUtilityEvidence(routed(100), h), RangeError);
  assert.equal(deriveUtilityEvidence(routed(9999999), 1).exact, false);
});

test('weight scale, direction, rank reversal, equal components and dominance', () => {
  const a = { x: atPoints(80), y: atPoints(20) }, b = { x: atPoints(60), y: atPoints(60) };
  for (const [weights, expected] of [[{ x: 1, y: 1 }, 50], [{ x: 3, y: 1 }, 65],
    [{ x: 30, y: 10 }, 65], [{ x: 1, y: 3 }, 35], [{ x: 1.5e308, y: 5e307 }, 65]]) {
    near(score(weights, a).score, expected);
    near(score(weights, b).score, 60);
    assert.ok(score(weights, { ...a, y: atPoints(75) }).score >= expected);
  }
  assert.ok(Object.isFrozen(EVERYDAY_BENCHMARK.weights));
  for (const weights of [{}, { a: 0 }, { a: -1 }, { a: NaN }, { a: Infinity }]) {
    assert.equal(score(weights, {}).status, 'invalid');
  }
});

test('group budgets reproduce every editable preset and ignore inactive children', () => {
  for (const preset of HOME_PROFILES) {
    const { weights } = preset;
    const stages = Object.fromEntries(SCHOOL_STAGES.map(k => [k, weights[k]]));
    const rest = Object.fromEntries(Object.entries(weights).filter(([k]) => !SCHOOL_STAGES.includes(k)));
    const school = Object.values(stages).reduce((a, b) => a + b, 0);
    const prepared = profile({ ...rest, school }, { groups: { school: stages },
      halfDistanceM: Object.fromEntries(Object.keys(weights).map(k => [k, 500])) });
    const legacy = normalizedShares(weights);
    assert.equal(prepared.status, 'valid');
    for (const c of prepared.categories) near(c.normalizedWeight, legacy[c.categoryId]);
  }
  const grouped = profile({ school: 5, x: 2 }, { groups: { school: schoolWeights(5, [1, 2, 0]) },
    halfDistanceM: { x: 500, primary: 500, lowerSecondary: 500 } });
  const obs = { x: routed(200), primary: routed(750), lowerSecondary: routed(750) };
  near(scoreBuilding(grouped, obs, scope).score, score({ x: 2, school: 5 }, { ...obs, school: routed(750) }).score);
  assert.equal(profile({ school: 1 }, { groups: { school: { a: 0 } } }).reason, 'invalid_group_weights');
  assert.equal(score({ x: 0, custom: 1 }, {}).reason, 'empty_personal_destinations');
  assert.equal(score({ x: 1, custom: 0 }, { x: routed(0) }).score, 100);
  assert.equal(score({ custom: 1 }, { custom: routed(0) }, { personalDestinationCounts: { custom: 1 } }).score, 100);
});

test('incomplete evidence retains its share and cannot acquire a point score by rounding', () => {
  const mixed = score({ a: 5, b: 3, c: 2 }, { a: atPoints(80), b: atPoints(40) });
  assert.equal(mixed.score, null);
  near(mixed.lower, 52); near(mixed.upper, 72); near(mixed.scoreIntervalWidth, 20); near(mixed.knownWeightShare, .8);
  for (const side of ['Lower', 'Upper']) near(mixed.categoryContributions.reduce((s, c) => s + c['contribution' + side], 0), mixed[side.toLowerCase()]);
  const cases = [
    [{ ...routed(500), inventoryCoverage: 'partial' }, 'bounded', 50, 100],
    [{ ...routed(0), graphCoverage: 'unknown' }, 'bounded', 100, 100],
    [{ ...routed(0), eligibilityVerified: false }, 'bounded', 0, 100],
    [{ ...routed(0), routeStatus: 'censored', certifiedSearchRadiusM: 500 }, 'bounded', 0, 50],
    [{ ...routed(0), routeStatus: 'certified_unreachable' }, 'complete', 0, 0],
    [{ ...routed(0), routeStatus: 'certified_unreachable', graphCoverage: 'partial' }, 'bounded', 0, 100],
    [{ ...routed(0), routeStatus: 'certified_unreachable', evidenceId: '' }, 'bounded', 0, 100],
    [{ routeStatus: 'destination_unresolved' }, 'bounded', 0, 100],
    [{ routeStatus: 'pending' }, 'pending', null, null],
    [{ routeStatus: 'error' }, 'unavailable', null, null]
  ];
  for (const [observation, status, lower, upper] of cases) {
    const result = score({ x: 1, y: 0 }, { x: observation, y: { routeStatus: 'error' } });
    assert.deepEqual([result.status, result.lower, result.upper, result.score], [status, lower, upper, status === 'complete' ? lower : null]);
  }
  assert.equal(scoreBuilding(profile({ x: 1 }), { x: routed(0) }, { originResolved: false }).status, 'unavailable');
});

test('Oittaa replay uses measured routes, retains the park weight and reproduces the memo arithmetic', () => {
  const script = fileURLToPath(new URL('../scripts/replay-access-score.mjs', import.meta.url));
  const replay = JSON.parse(execFileSync(process.execPath, [script, '--legacy', '101843289C']));
  const frozen = JSON.parse(readFileSync(new URL('../docs/oittaa-access-replay.json', import.meta.url)));
  assert.deepEqual(replay, frozen);
  const { benchmark, personal, observations } = replay;
  assert.deepEqual([observations.park.destinationId, observations.park.candidateDistanceM], ['oittaaPark', 570.943]);
  near(benchmark.result.lower, 15.0305716864);
  near(personal.result.lower, 23.9382499082);
  assert.equal(personal.result.upper, 100);
  assert.equal(benchmark.result.score, null);
  assert.equal(personal.result.score, null);
  // Conditional sensitivity fixture: if only the five core routes were certified nearest.
  const certified = Object.fromEntries(Object.entries(observations).map(([k, v]) =>
    [k, k === 'park' ? v : { ...v, graphCoverage: 'adequate', inventoryCoverage: 'adequate' }]));
  const conditional = scoreBuilding(prepareProfile(personal.profile), certified, scope);
  near(conditional.knownWeightShare, 12 / 17);
  near(conditional.upper, (12 * benchmark.result.lower + 500) / 17);
});
