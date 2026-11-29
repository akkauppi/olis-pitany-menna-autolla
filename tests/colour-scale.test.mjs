import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { HOME_PROFILES } from '../public/atlas/service-score.js';
import { project } from '../public/atlas/spatial.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { aggregate, evaluateHome, groupHomes } from '../public/walks/city-scores.js';
import { makeColourScale, residentialScale } from '../public/walks/colour-scale.js';

function luminance(hex) {
  const channels = hex.match(/[a-f0-9]{2}/g).map((v) => Number.parseInt(v, 16) / 255);
  const [r, g, b] = channels.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('relative colours keep ties intact, even when one value occupies most of the population', () => {
  const input = [1, ...Array(90).fill(2), 3, 4, 5, 6, 7, 8, 9];
  const scale = makeColourScale(input);
  assert.deepEqual(makeColourScale([...input].reverse()).bands, scale.bands);
  assert.equal(scale.bands.length, 5);
  assert.equal(scale.classify(2).count, 90);
  assert.equal(
    scale.bands.reduce((n, b) => n + b.count, 0),
    input.length
  );
  for (const [i, band] of scale.bands.entries()) {
    assert(band.count > 0);
    assert.equal(input.filter((v) => scale.classify(v) === band).length, band.count);
    if (i) assert(luminance(band.colour) < luminance(scale.bands[i - 1].colour));
  }
  assert.equal(scale.colour(100), scale.bands.at(-1).colour);
  const one = makeColourScale([10, 10]);
  assert.equal(one.bands.length, 1);
  assert.notEqual(one.colour(10), one.colour(0));
});

test('displayed whole-point ties, small positive scores, measured zero and missing data stay distinct', () => {
  const scores = new Float64Array([0, NaN, 0.01, 0.99, 1, 16.666667, Math.fround(16.666667)]);
  const scale = makeColourScale(scores);
  assert.deepEqual(
    scale.bands.map(({ upper, count }) => [upper, count]),
    [
      [0.5, 2],
      [1, 1],
      [17, 2]
    ]
  );
  assert.equal(scale.zero.count, 1);
  assert.equal(scale.missing.count, 1);
  assert.equal(scale.classify(null), scale.missing);
  assert.equal(scale.classify(-1), scale.missing);
  assert.equal(scale.classify(101), scale.missing);
  assert.equal(new Set([scale.colour(0), scale.colour(NaN), scale.colour(0.01)]).size, 3);
  const empty = makeColourScale([0, null]);
  assert.deepEqual(empty.bands, []);
  assert.equal(empty.classify(10).kind, 'unranked');
  assert.equal(empty.classify(0).kind, 'zero');
});

test('fixed bands hold across reference populations and count bands preserve exact integers', () => {
  const fixed = makeColourScale([0, 0.1, 20, 20.49, 20.5, 40, 100], 'fixed');
  assert.deepEqual(
    fixed.bands.map(({ upper, count }) => [upper, count]),
    [
      [20, 3],
      [40, 2],
      [60, 0],
      [80, 0],
      [100, 1]
    ]
  );
  assert.deepEqual([fixed.bands[2].min, fixed.bands[2].max], [null, null]);
  assert.equal(makeColourScale([], 'fixed').colour(48), fixed.colour(48));
  const reach = makeColourScale([0, 1, 500, 501, 501, -1, 2.5], 'relative', 'count');
  assert.equal(reach.missing.count, 2);
  assert.deepEqual(
    reach.bands.map(({ upper, count }) => [upper, count]),
    [
      [1, 1],
      [500, 1],
      [501, 2]
    ]
  );
  assert.throws(() => makeColourScale([10000], 'fixed', 'count'), RangeError);
});

test('residential comparison ranks use every scored building, including zeros, with midpoint ties', () => {
  const values = [null, NaN, 0, 0, 0.1, 10, 10.3, 20];
  const scale = residentialScale(values, 'relative', 'threshold');
  assert.equal(scale.size, 6);
  assert.equal(scale.score(0), 0);
  assert.equal(scale.score(10), (100 * 4) / 6);
  assert.equal(scale.score(10), scale.score(10.3));
  assert.equal(scale.score(12), (100 * 5) / 6);
  assert.equal(scale.score(80), 100);
  assert(Number.isNaN(scale.score(null)));
  assert.equal(scale.zero.count, 2);
  assert.equal(scale.missing.count, 2);
  assert.equal(scale.classify(10).colour, scale.colour(10.3));
  const fixed = residentialScale(values, 'fixed', 'threshold');
  assert.equal(fixed.score(10), 10);
  assert.equal(fixed.comparison(10), scale.score(10));
  assert.equal(residentialScale([2, 2, 2], 'relative', 'threshold').score(2), 50);
  assert.equal(residentialScale([0, 0]).score(0), 0);
  assert(Number.isNaN(residentialScale([null]).score(0)));
  assert(residentialScale([5, 10], 'relative', 'threshold').score(0.1) > 0);
});

test('public comparison bounds score differences even in a highly concentrated population', () => {
  for (const values of [[0, 0, 1], [30, 40, 50], [90, 99, 100], [45], [null, NaN, 30]]) {
    const scale = residentialScale(values);
    assert.equal(scale.comparison(0), 0);
    assert.equal(scale.comparison(100), 100);
    assert.equal(scale.comparison(scale.anchor), 50);
    assert(Number.isNaN(scale.comparison(null)));
    for (let i = 1; i <= 1000; i++) {
      const delta = scale.comparison(i / 10) - scale.comparison((i - 1) / 10);
      assert(delta >= 0 && delta <= 0.2 + 1e-12);
    }
  }
  assert.equal(residentialScale([null, NaN, 30]).median, 30);
  assert(Number.isNaN(residentialScale([null, NaN]).score(0)));
});

test('a similar set of walks across the 500 m target earns similar city, neighbourhood and workplace credit', async () => {
  const { homeScore, walkCredit } = await import('../public/atlas/service-score.js');
  const { CITY_CATEGORIES } = await import('../public/walks/city-data.js');
  const state = {
    weights: HOME_PROFILES.find((p) => p.id === 'family').weights,
    rule: 'smooth',
    limit: 500,
    jobs: [],
    workLimit: 3000
  };
  const evaluate = evaluateHome(state, null, false);
  function check(distances) {
    const home = {
      node: 3,
      distances,
      nearest: CITY_CATEGORIES.map((category, i) => ({ category, distanceMm: distances[i] }))
    };
    const raw = evaluate(home);
    assert(Math.abs(homeScore(home, state.weights, 500, 'smooth') - raw) < 1e-10);
    return raw;
  }
  const a = check([611034, 830160, 591715, 593921, 747124, 781659, 496526, 138456, 994101]);
  const b = check([566994, 865580, 627135, 618947, 703084, 817079, 531946, 173876, 979366]);
  assert(a > b && a - b < 1.2);
  assert.equal(walkCredit(500000, 500000, 'smooth'), 0.5);
  assert.equal(walkCredit(1000000, 500000, 'smooth'), 0.25);
  const isolated = { node: 3, distances: Array(CITY_CATEGORIES.length).fill(null) };
  assert(Number.isNaN(evaluate(isolated)));
  const workplaceOnly = evaluateHome(
    { ...state, weights: {}, jobs: [{ id: 'work1', weight: 1 }] },
    { jobs: [{ id: 'work1', status: 'snapped' }] },
    false
  );
  assert.equal(workplaceOnly(isolated, null, { work1: 3000000 }), 50);
  assert(Number.isNaN(workplaceOnly(isolated, null, { work1: null })));
});

test('the bundled Everyday decay map uses the same building reference for its 250 m cells', () => {
  const files = new URL('../public/atlas/', import.meta.url);
  function raw(name) {
    const bytes = gunzipSync(readFileSync(new URL(name, files)));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  const { homes } = decodeCityHomes(raw('city-homes.bin.gz'));
  const cells = groupHomes(homes);
  const state = { weights: HOME_PROFILES[0].weights, rule: 'decay', limit: 500, workLimit: 3000, jobs: [] };
  const { scores, cellScores } = aggregate(homes, cells, evaluateHome(state, null, false));
  const scale = residentialScale(scores, 'relative', state.rule);
  assert.equal(scale.missing.count, Array.from(scores).filter((v) => !Number.isFinite(v)).length);
  assert.equal(scale.zero.count, scores.filter((v) => v === 0).length);
  assert.equal(scale.bands.length, 5);
  assert.equal(
    scale.bands.reduce((n, band) => n + band.count, scale.zero.count + scale.missing.count),
    homes.length
  );
  // Both map resolutions use the building reference. Changing zoom cannot change a value's band.
  const cellBands = new Set(Array.from(cellScores, (v) => scale.classify(v)));
  for (const band of scale.bands) assert(cellBands.has(band));
  const graph = openWorkplaceGraph(raw('espoo-walk.bin.gz'));
  const sites = JSON.parse(readFileSync(new URL('espoo-services.json', files))).services;
  const destinations = packCitySites(sites.map((s) => ({ id: s.id, point: project([s.lon, s.lat]) })));
  const { counts } = graph.city.catchments(packCityHomes(homes), destinations, 500);
  const reach = makeColourScale(counts, 'relative', 'count');
  assert.equal(reach.zero.count, counts.filter((n) => n === 0).length);
  assert.equal(reach.bands.length, 5);
  for (const band of reach.bands) {
    assert.equal(counts.filter((n) => reach.classify(n) === band).length, band.count);
  }
});

test('each recreation importance changes building and apartment-weighted grid colours through the POI score', () => {
  const state = { weights: { grocery: 1 }, jobs: [], rule: 'threshold', limit: 500, workLimit: 3000 };
  for (const [i, key] of ['sea', 'lake', 'park'].entries()) {
    const homes = [3, 1].map((units, h) => {
      const recreation = [null, null, null];
      recreation[i] = { distanceMm: h === 0 ? 499000 : 501000 };
      return { node: 1, point: [10, 10], units, distances: [900000], recreation };
    });
    const cells = groupHomes(homes);
    const before = aggregate(homes, cells, evaluateHome(state, null, false));
    const after = aggregate(homes, cells, evaluateHome({ ...state, recreationWeights: { [key]: 5 } }, null, false));
    const scale = residentialScale(after.scores, 'fixed', state.rule);
    assert.equal(Math.round(after.scores[0]), 83);
    assert.equal(after.scores[1], 0);
    assert.equal(after.cellScores[0], 62.5);
    assert.notEqual(scale.colour(before.scores[0]), scale.colour(after.scores[0]));
    assert.notEqual(scale.colour(before.cellScores[0]), scale.colour(after.cellScores[0]));
  }
});
