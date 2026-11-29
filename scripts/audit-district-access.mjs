// Usage: node scripts/audit-district-access.mjs OUTPUT_DIRECTORY
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { HOME_PROFILES, walkCredit } from '../public/atlas/service-score.js';
import { CITY_CATEGORIES, decodeCityHomes } from '../public/walks/city-data.js';
import { benchmarkInputs, evaluateBenchmark, ordinaryObservation } from '../public/walks/benchmark-replay.js';
import { EVERYDAY_BENCHMARK, prepareProfile, scoreBuilding } from '../public/walks/access-score.js';
import { auditSources, collectCoverage, writeValidation } from './district-validation.mjs';
import { recreationPois, recreationSites, shoreModel } from '../public/walks/recreation.js';

const out = process.argv[2];
if (!out || process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--validation'))
  throw Error('Usage: node scripts/audit-district-access.mjs OUTPUT_DIRECTORY [--validation]');
const validation = process.argv[3] === '--validation';
const codeAtStart = auditSources();
const patterns = new Map(), largest = new Map(), squaredUnits = new Map();
const asset = name => readFileSync(new URL('../public/atlas/' + name, import.meta.url));
function unpack(name) {
  const b = gunzipSync(asset(name + '.bin.gz'));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}
const { homes, metadata } = decodeCityHomes(unpack('city-homes'));
const catalogue = JSON.parse(asset('espoo-services.json'));
const districtBytes = asset('districts.json');
const districtData = JSON.parse(districtBytes);
const graph = openWorkplaceGraph(unpack('espoo-walk'));
assert.equal(graph.metadata.version, metadata.graphVersion);
assert.equal(shoreModel.graph, metadata.graphVersion);
assert.equal(catalogue.version, metadata.serviceVersion);
assert.equal(catalogue.graphVersion, metadata.graphVersion);
const origins = packCityHomes(homes);
const extras = {};
for (const key of ['park', 'sea', 'lake']) {
  const ids = new Set(recreationPois.filter(p => p.recreationCategories.includes(key)).flatMap(p => p.accessPointIds));
  extras[key] = graph.city.customDistances(origins, packCitySites(recreationSites.filter(s => ids.has(s.id)))).distances;
}

const weights = EVERYDAY_BENCHMARK.weights, keys = Object.keys(weights);
const variants = new Map();
function addVariant(id, w, half = {}, shift = 0) {
  const halfDistanceM = Object.fromEntries(Object.keys(w).map(k => [k, half[k] ?? 500]));
  const profile = prepareProfile({ profileId: id, weights: w, halfDistanceM });
  assert.equal(profile.status, 'valid');
  variants.set(id, { profile, shift, raw: w, halfDistanceM });
}
const perturbations = [];
for (const key of keys) for (const factor of [.75, 1.25]) {
  const wId = 'weight_' + key + '_' + factor, hId = 'half_' + key + '_' + factor;
  addVariant(wId, { ...weights, [key]: weights[key] * factor });
  addVariant(hId, weights, { [key]: 500 * factor });
  perturbations.push(wId, hId);
}
for (const preset of HOME_PROFILES.filter(p => p.id !== 'everyday')) addVariant(preset.id, preset.weights);
for (const key of Object.keys(extras)) addVariant(key + '_5', { ...weights, [key]: 5 });
for (const shift of [-50, 50]) addVariant('route_shift_' + shift, weights, {}, shift);
// Matched half-credit linear reaches zero at 1,000 m. The selector's 500 m
// linear rule reaches zero at 500 m. Keep them separate in the audit.
const curves = { threshold500: ['threshold', 500], linear500: ['decay', 500], linear1000: ['decay', 1000] };
const scenarioIds = [...variants.keys(), ...Object.keys(curves)];
const districts = districtData.districts.map(d => {
  const points = d.rings.flat();
  return { ...d, xmin: Math.min(...points.map(p => p[0])), xmax: Math.max(...points.map(p => p[0])),
    ymin: Math.min(...points.map(p => p[1])), ymax: Math.max(...points.map(p => p[1])) };
});
function contains(d, [x, y]) {
  if (x < d.xmin || x > d.xmax || y < d.ymin || y > d.ymax) return false;
  let inside = false;
  for (const ring of d.rings) for (let i = 1; i < ring.length; i++) {
    const [a,b] = ring[i - 1], [c,e] = ring[i];
    if ((b > y) !== (e > y) && x < (c - a) * (y - b) / (e - b) + a) inside = !inside;
  }
  return inside;
}

function accumulator() {
  return { buildings: 0, apartments: 0, unresolved: 0, routedAll: 0, noRoutes: 0, exact: 0, small: 0,
    lower: 0, upper: 0, sumSquare: 0, routedSum: 0, unweighted: 0, cells: new Set(), distribution: [],
    scenarios: Object.fromEntries(scenarioIds.map(k => [k, 0])),
    within500: Object.fromEntries(keys.map(k => [k, 0])),
    contributions: Object.fromEntries(keys.map(k => [k, 0])) };
}
const areas = new Map(districts.map(d => [d.name, accumulator()]));
areas.set('Unassigned', accumulator());
const city = accumulator();
const routeCases = [];
let multiple = 0;
for (const [i, home] of homes.entries()) {
  const matches = districts.filter(d => contains(d, home.point));
  if (matches.length > 1) multiple += home.units;
  const name = matches[0]?.name ?? 'Unassigned';
  // This historical measurement edition has no completeness certificates.
  const inputs = benchmarkInputs(home, metadata, catalogue.services, null);
  const result = evaluateBenchmark(inputs);
  assert.equal(result.status, inputs.originResolved ? 'bounded' : 'unavailable');
  const obs = { ...inputs.observations };
  const measured = keys.filter(k => obs[k].routeStatus === 'routed').length;
  for (const key of CITY_CATEGORIES) {
    if (!(key in obs)) obs[key] = ordinaryObservation(home, metadata, catalogue.services, key, null);
  }
  for (const [key, distances] of Object.entries(extras)) {
    obs[key] = distances[i] < 0 ? { routeStatus: 'destination_unresolved' }
      : { routeStatus: 'routed', eligibilityVerified: true, candidateDistanceM: distances[i] / 1000,
        inventoryCoverage: 'partial', graphCoverage: 'unknown' };
  }
  const lower = result.lower ?? 0, upper = result.upper ?? 100, n = home.units;
  assert.equal(upper, 100);
  if (matches.length && measured === keys.length && inputs.originResolved) {
    routeCases.push({ id: home.id, district: name, lower, n, mm: keys.map(k => home.distances[CITY_CATEGORIES.indexOf(k)]) });
  }
  const scenarioScores = {};
  for (const [id, {profile, shift}] of variants) {
    let observations = obs;
    if (shift) observations = Object.fromEntries(keys.map(k => [k, obs[k].routeStatus === 'routed'
      ? { ...obs[k], candidateDistanceM: Math.max(0, obs[k].candidateDistanceM + shift) } : obs[k]]));
    scenarioScores[id] = scoreBuilding(profile, observations, inputs).lower ?? 0;
  }
  const normalized = result.categoryContributions;
  for (const [id, [rule, limitM]] of Object.entries(curves)) {
    scenarioScores[id] = normalized.reduce((sum, c) => {
      const obs = inputs.observations[c.categoryId];
      const mm = obs.routeStatus === 'routed' ? home.distances[CITY_CATEGORIES.indexOf(c.categoryId)] : null;
      return sum + 100 * c.normalizedWeight * walkCredit(mm, limitM * 1000, rule);
    }, 0);
  }
  const replay = keys.reduce((sum, k) => sum + weights[k] * walkCredit(home.distances[CITY_CATEGORIES.indexOf(k)], 500000, 'smooth'), 0) * 100 / 12;
  assert.ok(Math.abs(replay-lower) < 1e-9);
  assert.ok(scenarioScores.route_shift_50 <= lower + 1e-10 && scenarioScores['route_shift_-50'] >= lower - 1e-10);
  if (validation) {
    collectCoverage(patterns,home,inputs,obs,result,scenarioScores);
    largest.set(name, Math.max(largest.get(name) ?? 0, n));
    squaredUnits.set(name, (squaredUnits.get(name) ?? 0) + n*n);
  }
  for (const a of [areas.get(name), city]) {
    a.buildings++; a.apartments += n; a.unresolved += inputs.originResolved ? 0 : n;
    a.routedAll += measured === keys.length ? n : 0;
    a.noRoutes += measured === 0 ? n : 0;
    a.exact += result.score === null ? 0 : n;
    a.routedSum += measured === keys.length ? n * lower : 0;
    a.small += n <= 2 ? n : 0;
    a.cells.add(home.point.map(v => Math.floor(v / 250)).join(','));
    a.lower += n * lower; a.upper += n * upper; a.sumSquare += n * lower ** 2;
    a.unweighted += lower; a.distribution.push({ value: lower, n });
    for (const k of keys) {
      if (obs[k].routeStatus === 'routed' && obs[k].candidateDistanceM <= 500) a.within500[k] += n;
    }
    for (const c of result.categoryContributions) a.contributions[c.categoryId] += c.contributionLower * n;
    for (const [id, value] of Object.entries(scenarioScores)) a.scenarios[id] += n * value;
  }
}
function median(values) {
  const sorted = [...values].sort((a,b) => a-b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid-1] + sorted[mid]) / 2;
}
function describe(district, a) {
  const n = a.apartments;
  const mean = sum => n ? sum / n : null;
  a.distribution.sort((a,b) => a.value-b.value);
  function quantile(q) {
    let total = 0;
    for (const { value, n: mass } of a.distribution) if ((total += mass) >= q*n) return value;
    return null;
  }
  return { district, apartments: n, buildings: a.buildings, occupiedCells: a.cells.size,
    apartmentsPerOccupiedCell: n ? n / a.cells.size : null, smallBuildingShare: mean(a.small),
    unresolvedOriginApartments: a.unresolved, allFiveRoutedApartments: a.routedAll, noBenchmarkRoutesApartments: a.noRoutes,
    exactApartments: a.exact, lower: mean(a.lower), upper: mean(a.upper), p10Lower: quantile(.1), medianLower: quantile(.5),
    p90Lower: quantile(.9), allFiveRoutedOnlyLower: a.routedAll ? a.routedSum / a.routedAll : null,
    buildingWeightedLower: a.buildings ? a.unweighted / a.buildings : null,
    ...Object.fromEntries(keys.map(k => ['points_' + k, mean(a.contributions[k])])),
    ...Object.fromEntries(keys.map(k => ['within500Share_' + k, mean(a.within500[k])])),
    ...Object.fromEntries(scenarioIds.map(k => [k, mean(a.scenarios[k])])) };
}
const rows = [...areas].map(([name, a]) => describe(name, a));
const whole = describe('Espoo (all)', city);
assert.equal(whole.apartments, metadata.units);
assert.equal(rows.reduce((n,r) => n+r.apartments, 0), metadata.units);
assert.equal(rows.reduce((n,r) => n+r.buildings, 0), homes.length);
for (const r of [...rows, whole].filter(r => r.apartments)) {
  assert.ok(Math.abs(keys.reduce((s,k) => s+r['points_'+k],0) - r.lower) < 1e-8);
}
const named = rows.filter(r => r.district !== 'Unassigned' && r.apartments);
const eligible = named.filter(r => r.apartments >= 500);
function matchDistricts(sample) {
  const features = [r => Math.log(r.apartmentsPerOccupiedCell), r => r.smallBuildingShare];
  const sd = features.map(f => {
    const mean = sample.reduce((s,r) => s+f(r),0)/sample.length;
    return Math.sqrt(sample.reduce((s,r) => s+(f(r)-mean)**2,0)/sample.length);
  });
  const pairs = [];
  for (const [i,a] of sample.entries()) for (const b of sample.slice(i+1)) {
    const gap = a.lower - b.lower;
    const gaps = [gap, ...perturbations.map(id => a[id] - b[id])];
    const changes = keys.map(k => [k, a['points_'+k] - b['points_'+k]]).sort((x,y) => Math.abs(y[1])-Math.abs(x[1]));
    pairs.push({ a: a.district, b: b.district,
      formDistance: Math.hypot(...features.map((f,j) => (f(a)-f(b))/sd[j])),
      gap, absGap: Math.abs(gap), minPerturbedGap: Math.min(...gaps), maxPerturbedGap: Math.max(...gaps),
      separatedUnder50mShifts: a.route_shift_50 > b['route_shift_-50'] || b.route_shift_50 > a['route_shift_-50'],
      separatedByEvidence: a.lower > b.upper || b.lower > a.upper,
      largestDriver: changes[0][0], driverPoints: changes[0][1], nearestPeer: false });
  }
  pairs.sort((x,y) => x.formDistance - y.formDistance);
  for (const r of sample) pairs.find(p => p.a === r.district || p.b === r.district).nearestPeer = true;
  return pairs;
}
const pairs = matchDistricts(eligible);
const peers = pairs.filter(p => p.nearestPeer);
function gapStats(list) {
  return { pairs: list.length, medianAbsoluteGap: median(list.map(p => p.absGap)),
    withinFive: list.filter(p => p.absGap <= 5).length, atLeastTen: list.filter(p => p.absGap >= 10).length,
    reversed: list.filter(p => p.minPerturbedGap < 0 && p.maxPerturbedGap > 0).length,
    separatedUnder50mShifts: list.filter(p => p.separatedUnder50mShifts).length,
    separatedByEvidence: list.filter(p => p.separatedByEvidence).length };
}
for (const r of eligible) {
  const ranks = ['lower', ...perturbations].map(k => 1 + eligible.filter(s => s[k] > r[k]).length);
  r.baseRank = ranks[0]; r.minPerturbedRank = Math.min(...ranks); r.maxPerturbedRank = Math.max(...ranks);
}
const namedN = named.reduce((s,r) => s+r.apartments,0);
const centre = named.reduce((s,r) => s+r.apartments*r.lower,0)/namedN;
const between = named.reduce((s,r) => s+r.apartments*(r.lower-centre)**2,0);
const total = named.reduce((s,r) => s+areas.get(r.district).sumSquare,0) - namedN*centre**2;
// Enumerate the rail-distance window, then require all five routes to match.
function comparableRoutes(cases) {
  const halfWindow = 50000;
  const rail = keys.indexOf('rail');
  cases.sort((a,b) => a.mm[rail] - b.mm[rail]);
  const found = new Map();
  let start = 0, matchedBuildings = 0, matchedApartments = 0;
  for (const a of cases) {
    while (cases[start].mm[rail] < a.mm[rail] - halfWindow) start++;
    let best = null, bestDistance = Infinity;
    for (let j = start; j < cases.length && cases[j].mm[rail] <= a.mm[rail]+halfWindow; j++) {
      const b = cases[j];
      if (a.district === b.district) continue;
      let max = 0;
      for (let k = 0; k < keys.length; k++) {
        max = Math.max(max, Math.abs(a.mm[k]-b.mm[k]));
        if (max > halfWindow || max > bestDistance) break;
      }
      if (max <= halfWindow && (max < bestDistance || (max === bestDistance && b.id < best.id))) {
        best = b; bestDistance = max;
      }
    }
    if (!best) continue;
    matchedBuildings++; matchedApartments += a.n;
    const id = [a.id, best.id].sort().join('/');
    found.set(id, { id, districts: [a.district, best.district], gap: Math.abs(a.lower-best.lower), maxDistanceDifferenceM: bestDistance/1000 });
  }
  const pairs = [...found.values()].sort((a,b) => a.gap-b.gap);
  const ceiling = 100 * (1-2**(-50/500));
  assert.ok(pairs.every(p => p.gap <= ceiling + 1e-9));
  return { candidates: cases.length, matchedBuildings, matchedApartments, uniquePairs: pairs.length,
    medianGap: median(pairs.map(p=>p.gap)), p90Gap: pairs[Math.ceil(.9*pairs.length)-1]?.gap,
    largest: pairs.at(-1), theoreticalMaximumGap: ceiling };
}

function csv(file, records) {
  const columns = [...new Set(records.flatMap(Object.keys))];
  const quote = v => '"' + String(v ?? '').replaceAll('"','""') + '"';
  writeFileSync(join(out,file), [columns.join(','), ...records.map(r => columns.map(c => quote(r[c])).join(','))].join('\n')+'\n');
}
mkdirSync(out,{recursive:true});
if (!validation) {
  csv('districts.csv', [whole,...rows]);
  csv('district-pairs.csv', pairs);
}
const thresholdChecks = [250, 500, 1000].map(minApartments => {
  const sample = named.filter(r => r.apartments >= minApartments);
  const all = minApartments === 500 ? pairs : matchDistricts(sample);
  const matches = all.filter(p => p.nearestPeer);
  return { minApartments, districts: sample.length, pairs: matches.length, peerMedianGap: median(matches.map(p => p.absGap)),
    allMedianGap: median(all.map(p => p.absGap)) };
});
const summary = { housing: metadata.version, graph: metadata.graphVersion, services: metadata.serviceVersion,
  shore: shoreModel.edition, districtSha256: createHash('sha256').update(districtBytes).digest('hex'),
  model: EVERYDAY_BENCHMARK.profileId, buildings: homes.length, districtPolygons: districts.length,
  populated: named.length, eligible: eligible.length, eligibleApartments: eligible.reduce((s,r)=>s+r.apartments,0),
  multiplyAssignedApartments: multiple, unassignedApartments: areas.get('Unassigned').apartments,
  betweenShareOfLowerVariance: between/total, comparableBuildingRoutes: comparableRoutes(routeCases), allPairs: gapStats(pairs), peerPairs: gapStats(peers), thresholdChecks, whole };
if (validation) {
  writeValidation({out,variants,curves,patterns,rows,eligible,pairs,districts,summary,metadata,largest,squaredUnits,codeAtStart,homes,services:catalogue.services});
} else {
  const writeJson = (file, value) => writeFileSync(join(out,file),JSON.stringify(value,null,2)+'\n');
  writeJson('summary.json', summary);
  assert.deepEqual(auditSources().source.sha256, codeAtStart.source.sha256, 'Audit source changed during replay');
  writeJson('dirty-source.json',codeAtStart.changes);
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const inputs = ['city-homes.bin.gz','espoo-services.json','districts.json','espoo-walk.bin.gz'];
  const products = ['districts.csv','district-pairs.csv','summary.json','dirty-source.json'];
  writeJson('manifest.json',{
    schema:'espoo-historical-district-replay/v1', code:codeAtStart.source, node:process.version,
    model:prepareProfile(EVERYDAY_BENCHMARK).modelVersion, benchmark:EVERYDAY_BENCHMARK,
    normalizedBenchmark:prepareProfile(EVERYDAY_BENCHMARK).categories, weighting:'registered apartments',
    metric:'conditional recorded-route lower-bound points', coverage:'uncertified_citywide_coverage_v1',
    cohort:{homes:homes.length,apartments:metadata.units,comparisonApartments:summary.eligibleApartments,
      comparisonDistricts:eligible.length,minimumDistrictApartments:500},
    editions:{housing:metadata.version, graph:metadata.graphVersion, services:metadata.serviceVersion,
      shore:shoreModel.edition, districts:summary.districtSha256},
    scenarios:Object.fromEntries([...variants].map(([id,v])=>[id,{raw:v.raw,active:v.profile.categories,shiftM:v.shift}])),
    alternativeCurves:curves, perturbation:'individual weight and half-distance endpoints at ±25%, recorded route shifts ±50 m floored at zero',
    tiePolicy:'historical strict comparisons of unrounded points', sampleSeed:null,
    inputs:Object.fromEntries(inputs.map(f=>[f,digest(asset(f))])),
    outputs:Object.fromEntries(products.map(f=>[f,digest(readFileSync(join(out,f)))]))
  });
}
console.log('Wrote district comparisons to ' + out);
