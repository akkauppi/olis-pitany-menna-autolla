// node scripts/audit-missing-routes.mjs [output directory]
// Rebuild the frozen baseline and one resident-egress scenario from identical housing origins.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { serviceGroups } from '../public/atlas/service-catalogue.js';
import { project, unproject } from '../public/atlas/spatial.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { packCitySites } from '../public/atlas/city-routing.js';
import { decodeCityHomes, CITY_CATEGORIES } from '../public/walks/city-data.js';
import { benchmarkInputs, evaluateBenchmark } from '../public/walks/benchmark-replay.js';
import { MODEL_VERSION, EVERYDAY_BENCHMARK, normalizedShares } from '../public/walks/access-score.js';
import { checkAssetHash, validateHousingCatalogue } from '../public/walks/housing-integrity.js';
import { compareStationEntrances } from './compare-station-entrances.mjs';
import { connectivity, reverseReachable } from './directed-connectivity.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const evidenceDir = join(root, 'docs/validation/routes'),
  out = resolve(process.argv[2] ?? evidenceDir);
mkdirSync(out, { recursive: true });
const asset = (f) => join(root, 'public/atlas', f);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const arrayBuffer = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const decode = (name) => decodeCityHomes(arrayBuffer(gunzipSync(readFileSync(name))));
const readJson = (file) => JSON.parse(readFileSync(file));
const outputs = new Map();
const put = (name, data) => outputs.set(name, JSON.stringify(data, null, 2) + '\n');
const sources = new Set([
  'scripts/prepare-city-homes.mjs',
  'scripts/prepare-home-access.py',
  'scripts/prepare-workplaces.py',
  'scripts/directed-connectivity.mjs',
  'scripts/audit-missing-routes.mjs',
  'public/walks/housing-integrity.js',
  'public/walks/benchmark-replay.js',
]);
function include(relativePath) {
  if (sources.has(relativePath) && expanded.has(relativePath)) return;
  sources.add(relativePath);
  expanded.add(relativePath);
  if (!relativePath.endsWith('.js') && !relativePath.endsWith('.mjs')) return;
  const contents = readFileSync(join(root, relativePath), 'utf8');
  for (const m of contents.matchAll(/(?:from\s+|import\s*)['"](\.[^'"]+)['"]/g)) {
    const child = relative(root, resolve(root, dirname(relativePath), m[1]));
    if (existsSync(join(root, child))) include(child);
  }
}
const expanded = new Set();
for (const f of [...sources]) include(f);
const hashFiles = (names) =>
  Object.fromEntries([...names].sort().map((f) => [f, sha(readFileSync(join(root, f)))]));
const git = (...args) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }).trimEnd();
const paths = [...sources].sort(),
  patch = git('diff', 'HEAD', '--', ...paths);
const untracked = git('ls-files', '--others', '--exclude-standard', '--', ...paths)
  .split('\n')
  .filter(Boolean);
const revision = git('rev-parse', 'HEAD');
const executedHashes = hashFiles(sources);
const base = decode(asset('city-homes.bin.gz')),
  meta = base.metadata;
const raw = gunzipSync(readFileSync(asset('espoo-walk.bin.gz'))),
  start = 12 + raw.readUInt32LE(8);
const buf = arrayBuffer(raw),
  graph = openWorkplaceGraph(buf);
const offsets = new Uint32Array(buf, start + 8 * graph.metadata.nodes, graph.metadata.nodes + 1);
const incoming = new Uint32Array(buf, offsets.byteOffset + offsets.byteLength, graph.metadata.edges);
const { strong, weak } = connectivity(offsets, incoming);
assert.equal(sha(raw.subarray(start)), meta.graphSha256);
const servicesFile = asset('espoo-services.json'),
  catalogue = readJson(servicesFile);
await checkAssetHash(readFileSync(servicesFile), meta.servicesSha256, 'destination catalogue');
validateHousingCatalogue(base.homes, meta, catalogue, CITY_CATEGORIES);
const services = catalogue.services.map((s) => ({
  ...s,
  ...graph.snap(project([s.lon, s.lat])),
  categories: serviceGroups(s),
}));
const keys = Object.keys(EVERYDAY_BENCHMARK.weights),
  indices = keys.map((k) => CITY_CATEGORIES.indexOf(k));
const candidates = Object.fromEntries(
  keys.map((key) => {
    const accepted = services.filter((s) => s.categories.includes(key)),
      attached = accepted.filter((s) => s.node >= 0);
    return [
      key,
      {
        accepted: accepted.length,
        attached: attached.length,
        components: new Set(attached.map((s) => weak.id[s.node])),
        reachable: reverseReachable(
          offsets,
          incoming,
          attached.map((s) => s.node),
        ),
      },
    ];
  }),
);

const districts = readJson(asset('districts.json')).districts.map((d) => {
  const points = d.rings.flat(),
    x = points.map((p) => p[0]),
    y = points.map((p) => p[1]);
  return { ...d, bounds: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] };
});
function inDistrict(d, [x, y]) {
  if (x < d.bounds[0] || y < d.bounds[1] || x > d.bounds[2] || y > d.bounds[3]) return false;
  let inside = false;
  for (const r of d.rings)
    for (let i = 1; i < r.length; i++) {
      const [a, b] = r[i - 1],
        [c, e] = r[i];
      if (b > y !== e > y && x < ((c - a) * (y - b)) / (e - b) + a) inside = !inside;
    }
  return inside;
}
const districtFor = base.homes.map((h) => {
  const found = districts.filter((d) => inDistrict(d, h.point));
  assert.equal(found.length, 1);
  return found[0];
});
const fullStatus = (h) => {
  if (h.node < 0) return 'unresolved_origin';
  const n = indices.filter((i) => h.distances[i] !== null).length;
  return n === 5 ? 'complete' : n ? 'partial' : 'no_routes_resolved_origin';
};
const temp = mkdtempSync(join(tmpdir(), 'espoo-resident-replay-'));
const trialPath = join(evidenceDir, 'resident-egress-access.json.gz');
function rebuild() {
  // Reuse only the origin coordinates, IDs, weights and original housing provenance.
  const origins = join(temp, 'origins.json');
  writeFileSync(
    origins,
    JSON.stringify({ metadata: meta, homes: base.homes.map((h) => [h.id, ...h.point, h.units]) }),
  );
  const access = join(temp, 'trial-access.json');
  writeFileSync(access, gunzipSync(readFileSync(trialPath)));
  const run = (label, file) => {
    const output = join(temp, label + '.bin.gz');
    execFileSync(process.execPath, [
      join(root, 'scripts/prepare-city-homes.mjs'),
      origins,
      asset('espoo-walk.bin.gz'),
      servicesFile,
      output,
      file,
    ]);
    return decode(output);
  };
  const historical = run('baseline', asset('home-access.json'));
  assert.equal(historical.metadata.payloadSha256, meta.payloadSha256);
  assert.equal(historical.metadata.version, meta.version);
  return { trial: run('resident', access), access: readJson(access) };
}
let trial, exitMap;
try {
  ({ trial, access: exitMap } = rebuild());
} finally {
  rmSync(temp, { recursive: true, force: true });
}
const earlierAccess = readJson(asset('home-access.json'));
const cases = [],
  delts = [],
  samples = [];
const totals = new Map(),
  grouped = new Map();
function counter(map, k, units) {
  if (!map[k]) map[k] = { buildings: 0, apartments: 0 };
  map[k].buildings++;
  map[k].apartments += units;
}
function categoryResult(h, key, i) {
  const c = candidates[key],
    rawDistance = h.distances[i],
    s = services[h.nearest[i]];
  if (h.node < 0) return { reason: 'origin_attachment_failed' };
  if (!c.accepted) return { reason: 'eligible_inventory_unavailable' };
  if (!c.attached) return { reason: 'destination_attachments_failed' };
  const reachable = Boolean(c.reachable[h.node]);
  // Independent directed reachability versus reverse weighted search and the stored join.
  assert.equal(reachable, rawDistance !== null);
  if (!reachable)
    return {
      reason: c.components.has(weak.id[h.node])
        ? 'directed_path_absent_in_snapshot'
        : 'separate_weak_components',
    };
  return {
    reason: 'recorded_route',
    destination: s.id,
    destinationNode: s.node,
    destinationConnectorMm: s.connectorMm,
  };
}
for (let n = 0; n < base.homes.length; n++) {
  const before = base.homes[n],
    after = trial.homes[n],
    d = districtFor[n];
  assert.equal(after.id, before.id);
  assert.equal(after.units, before.units);
  assert.deepEqual(after.point, before.point);
  const oldState = fullStatus(before),
    newState = fullStatus(after);
  const oldInput = benchmarkInputs(before, meta, catalogue.services, null),
    newInput = benchmarkInputs(after, trial.metadata, catalogue.services, null);
  const oldScore = evaluateBenchmark(oldInput),
    newScore = evaluateBenchmark(newInput);
  const changed = before.distances.some(
    (mm, i) => mm !== after.distances[i] || before.nearest[i] !== after.nearest[i],
  );
  for (const name of ['Espoo', d.name]) {
    if (!totals.has(name))
      totals.set(name, {
        before: {},
        after: {},
        changed: {},
        apartments: 0,
        buildings: 0,
        oldSum: 0,
        newSum: 0,
        beforeCompleteSum: 0,
        afterCompleteSum: 0,
        beforeCoverage: {},
        afterCoverage: {},
      });
    const t = totals.get(name);
    t.apartments += before.units;
    t.buildings++;
    t.oldSum += (oldScore.lower ?? 0) * before.units;
    t.newSum += (newScore.lower ?? 0) * before.units;
    counter(t.before, oldState, before.units);
    counter(t.after, newState, before.units);
    if (oldState === 'complete') t.beforeCompleteSum += oldScore.lower * before.units;
    if (newState === 'complete') t.afterCompleteSum += newScore.lower * after.units;
    for (const [j, key] of keys.entries()) {
      if (before.distances[indices[j]] !== null) counter(t.beforeCoverage, key, before.units);
      if (after.distances[indices[j]] !== null) counter(t.afterCoverage, key, after.units);
    }
    if (changed) counter(t.changed, oldState + '__to__' + newState, before.units);
  }
  if (changed)
    delts.push({
      buildingId: before.id,
      districtId: d.id,
      apartments: before.units,
      before: oldState,
      after: newState,
      oldLower: oldScore.lower,
      newLower: newScore.lower,
      ways: after.access?.ways,
    });
  if (oldState === 'complete') continue;
  const snap = graph.snap(before.point),
    initial = snap.node;
  function firstLeg(access) {
    const candidates = [access.paths[initial], access.fallbackPaths[initial]].filter(Boolean);
    return candidates.find((p) => p.lengthMm + snap.connectorMm <= access.limitMm) ?? candidates[0];
  }
  const exit = firstLeg(exitMap),
    currentExit = firstLeg(earlierAccess);
  const trace = indices.map((i, j) => {
    const key = keys[j],
      entry = categoryResult(before, key, i),
      obs = oldInput.observations[key];
    const contribution = oldScore.categoryContributions.find((v) => v.categoryId === key);
    return {
      category: key,
      ...entry,
      acceptedCandidates: candidates[key].accepted,
      attachedCandidates: candidates[key].attached,
      matrixResult: obs.routeStatus,
      distanceMm: before.distances[i],
      nearestIndex: before.nearest[i],
      evidenceId: obs.evidenceId,
      inventoryCoverage: obs.inventoryCoverage,
      graphCoverage: obs.graphCoverage,
      candidateAccepted: obs.eligibilityVerified,
      lowerPoints: contribution?.contributionLower ?? null,
      upperPoints: contribution?.contributionUpper ?? null,
    };
  });
  const missing = trace.filter((t) => t.reason !== 'recorded_route'),
    cause = [...new Set(missing.map((t) => t.reason))].sort().join('+');
  const guarded = before.distances.some((v) => v !== null);
  function egressFinding(path) {
    if (initial < 0) return 'no_initial_vertex';
    if (!path) return 'no_qualifying_mapped_exit_found';
    if (path.lengthMm + snap.connectorMm > exitMap.limitMm) return 'total_first_leg_exceeds_cap';
    return guarded ? 'existing_category_route_retained' : 'eligible_egress_candidate';
  }
  const finding = {
    buildingId: before.id,
    districtId: d.id,
    district: d.name,
    apartments: before.units,
    originStatus: initial < 0 ? 'unresolved' : 'resolved',
    point3879: before.point,
    initialSnapNode: initial,
    initialConnectorMm: snap.connectorMm,
    effectiveNode: before.node,
    effectiveConnectorMm: before.connectorMm,
    attachmentMethod: before.access?.kind ?? (initial < 0 ? 'unresolved' : 'nearest_vertex'),
    strongComponent: before.node < 0 ? null : strong.id[before.node],
    strongVertices: before.node < 0 ? 0 : strong.size[strong.id[before.node]],
    weakComponent: before.node < 0 ? null : weak.id[before.node],
    weakVertices: before.node < 0 ? 0 : weak.size[weak.id[before.node]],
    editions: {
      graph: meta.graphVersion,
      origin: meta.version,
      destination: meta.serviceVersion,
      matrix: meta.payloadSha256,
    },
    execution: 'complete_unbounded_reverse_dijkstra',
    routeSearchLimitM: null,
    timeout: false,
    failedRequest: false,
    identifierJoin: 'hash_and_category_validated',
    populationStatus: oldState,
    cause,
    baselineEgress: egressFinding(currentExit),
    egressTrial: egressFinding(exit),
    existingRoutes: before.distances.flatMap((mm, i) => (mm === null ? [] : [CITY_CATEGORIES[i]])),
    baseline: { lower: oldScore.lower, upper: oldScore.upper, status: oldScore.status },
    categories: trace,
    outcome: changed ? 'changed_in_resident_egress_scenario' : 'remains_unresolved',
    trial: {
      populationStatus: newState,
      lower: newScore.lower,
      upper: newScore.upper,
      ways: after.access?.ways ?? [],
    },
  };
  cases.push(finding);
  if (!grouped.has(d.id)) grouped.set(d.id, { district: d.name, reasons: {} });
  counter(grouped.get(d.id).reasons, cause, before.units);
}
for (const v of totals.values()) {
  v.meanBefore = v.oldSum / v.apartments;
  v.meanAfter = v.newSum / v.apartments;
  for (const edition of ['before', 'after']) {
    const included = v[edition].complete?.apartments ?? 0;
    v[edition + 'CompleteCase'] = {
      included,
      excluded: v.apartments - included,
      candidateMean: included ? v[edition + 'CompleteSum'] / included : null,
    };
    delete v[edition + 'CompleteSum'];
  }
  delete v.oldSum;
  delete v.newSum;
}
const reasons = {};
for (const building of cases) counter(reasons, building.cause, building.apartments);
const summary = {
  cityByReason: reasons,
  city: totals.get('Espoo'),
  districts: Object.fromEntries([...totals].filter(([k]) => k !== 'Espoo')),
  investigated: { buildings: cases.length, apartments: cases.reduce((s, r) => s + r.apartments, 0) },
  byDistrictAndReason: Object.fromEntries(grouped),
};
put('route-summary.json', summary);
const stationRepair = compareStationEntrances(graph, base.homes, districtFor, services);
put('station-entrance-repair.json', stationRepair.summary);
outputs.set(
  stationRepair.summary.changedBuildingFile,
  gzipSync(stationRepair.changed.map((r) => JSON.stringify(r)).join('\n') + '\n', { level: 9 }),
);
outputs.set(
  'missing-buildings.jsonl.gz',
  gzipSync(cases.map((r) => JSON.stringify(r)).join('\n') + '\n', { level: 9 }),
);
outputs.set(
  'scenario-changes.jsonl.gz',
  gzipSync(delts.map((r) => JSON.stringify(r)).join('\n') + '\n', { level: 9 }),
);
function sample(reason, h, site) {
  const projected = project([site.lon, site.lat]),
    single = packCitySites([{ id: site.id, point: projected }]);
  const route = (home) =>
    graph.city.access(
      home.point,
      single,
      false,
      home.node < 0
        ? undefined
        : { node: home.node, connectorMm: home.connectorMm, points: home.access?.points ?? [home.point] },
    )[0].distanceMm;
  const other = trial.homes.find((r) => r.id === h.id);
  const category = keys.find((k) => site.categories.includes(k)),
    i = CITY_CATEGORIES.indexOf(category);
  // Terminal connectors and direction are checked independently against the stored winner where applicable.
  if (h.nearest[i] === site.i) assert.equal(route(h), h.distances[i]);
  if (other.nearest[i] === site.i) assert.equal(route(other), other.distances[i]);
  const originLonLat = unproject(h.point);
  const coords = [originLonLat, [site.lon, site.lat]]
    .map((point) => point.map((x) => x.toFixed(6)).join(','))
    .join(';');
  samples.push({
    reason,
    building: h.id,
    apartments: h.units,
    originLonLat,
    originConnectorMm: h.connectorMm,
    destinationId: site.id,
    name: site.name,
    category,
    pointSource: site.pointSource,
    source: site.source,
    evidence: site.evidence,
    destinationLonLat: [site.lon, site.lat],
    baselineDirectForwardMm: route(h),
    scenarioDirectForwardMm: route(other),
    comparisonUrl:
      'https://routing.openstreetmap.de/routed-foot/route/v1/driving/' + coords + '?overview=false&steps=false',
  });
}
services.forEach((s, i) => {
  s.i = i;
});
const nearBus = (h) => services[h.nearest[CITY_CATEGORIES.indexOf('bus')]];
const cluster = base.homes.find((h) => h.id === '101484468H');
sample(
  'Espoonlahti missing cluster, same bus in both editions',
  cluster,
  nearBus(trial.homes.find((h) => h.id === cluster.id)),
);
const west = base.homes.filter((h) => nearBus(h)).reduce((a, b) => (a.point[0] < b.point[0] ? a : b));
sample('Westernmost origin with a bus route', west, nearBus(west));
const long = base.homes.filter((h) => nearBus(h)).reduce((a, b) => (a.connectorMm >= b.connectorMm ? a : b));
sample('Longest total first leg among origins with a bus route', long, nearBus(long));
const island = base.homes
  .filter((h, i) => districtFor[i].name === 'Suvisaaristo' && h.node >= 0 && !nearBus(h))
  .sort((a, b) => b.units - a.units || a.id.localeCompare(b.id))[0];
const closestBus = services
  .filter((s) => s.categories.includes('bus') && s.node >= 0)
  .reduce((a, b) => {
    const distance = (s) => Math.hypot(...project([s.lon, s.lat]).map((x, j) => x - island.point[j]));
    return distance(a) <= distance(b) ? a : b;
  });
sample(
  'Archipelago water/barrier audit: largest snapped no-bus origin; nearest attached bus in straight-line space only selects the endpoint',
  island,
  closestBus,
);
const metro = services.filter((s) => s.stationId === 'station/metro/Aalto-yliopisto');
const gate = base.homes
  .filter((h) => metro.some((s) => s.i === h.nearest[CITY_CATEGORIES.indexOf('rail')]))
  .sort((a, b) => a.id.localeCompare(b.id))[0];
for (const s of metro) sample('Same registered origin to each Aalto-yliopisto metro entrance', gate, s);
put('route-sample.json', samples);
const externalResponses = readJson(join(evidenceDir, 'external-router-responses.json'));
const comparisons = samples.map((row) => {
  const receipt = externalResponses.find((x) => x.source === row.comparisonUrl);
  const route = receipt?.payload?.routes?.[0];
  if (!receipt) throw Error('Captured comparison missing for ' + row.comparisonUrl);
  const snaps = receipt.payload.waypoints?.map((w) => w.distance);
  return {
    stratum: row.reason,
    buildingId: row.building,
    destinationId: row.destinationId,
    snapshotForwardM: row.baselineDirectForwardMm === null ? null : row.baselineDirectForwardMm / 1000,
    trialForwardM: row.scenarioDirectForwardMm === null ? null : row.scenarioDirectForwardMm / 1000,
    externalDistanceM: route?.distance ?? null,
    externalOriginSnapM: snaps?.[0] ?? null,
    externalDestinationSnapM: snaps?.[1] ?? null,
    httpStatus: receipt.httpStatus,
    externalVersion: receipt.payload.data_version ?? null,
    independentlyRouted: true,
    sharedSourceFamily: 'OSM',
    comparisonStatus: !route
      ? 'external_unavailable'
      : snaps.some((v) => v > 250)
        ? 'exceeds_our_connector_policy'
        : 'compare_conditionally',
  };
});
put('external-comparison.json', comparisons);
const files = [
  'docs/validation/routes/external-router-responses.json',
  'public/atlas/city-homes.bin.gz',
  'public/atlas/espoo-walk.bin.gz',
  'public/atlas/espoo-services.json',
  'public/atlas/districts.json',
  'public/atlas/home-access.json',
  'docs/validation/routes/resident-egress-access.json.gz',
];
put('source-state.json', {
  baseCommit: revision,
  patch: patch ? patch + '\n' : '',
  untracked: Object.fromEntries(untracked.map((f) => [f, readFileSync(join(root, f), 'utf8')])),
});
put('route-manifest.json', {
  schema: 'espoo-route-audit/v1',
  baseRevision: revision,
  relevantWorktree: git('status', '--porcelain', '--', ...paths)
    .split('\n')
    .filter(Boolean),
  executedSourceHashes: executedHashes,
  sourceStateSha256: sha(outputs.get('source-state.json')),
  inputHashes: hashFiles(files),
  graph: meta.graphVersion,
  graphSourcePbfSha256: graph.metadata.sourceSha256,
  origins: meta.version,
  baselineMatrix: meta.payloadSha256,
  scenarioMatrix: trial.metadata.payloadSha256,
  scenarioOrigins: trial.metadata.version,
  destination: meta.serviceVersion,
  crs: meta.crs,
  shore: 'inactive',
  profile: EVERYDAY_BENCHMARK,
  normalizedWeights: normalizedShares(EVERYDAY_BENCHMARK.weights),
  model: MODEL_VERSION,
  cohort: {
    population: 'all registered residential units in the pinned Espoo housing archive',
    buildings: meta.homes,
    apartments: meta.units,
  },
  metrics:
    'apartment-weighted full-stock lower bounds. Unresolved origins contribute 0 to the lower sum and 100 to the upper.',
  graphComparison:
    'same directed public edges, weights, distances, destination set, housing universe and origins; scenario adds mapped destination-only road eligibility to resident egress',
  search: {
    direction: 'origin to destination',
    algorithm: 'reverse multi-source Dijkstra, exhaustive on accepted graph',
    originAndDestinationSnapLimitM: 250,
    residentFirstLegLimitM: 250,
    truncation: null,
    timeout: null,
  },
  categories: Object.fromEntries(
    keys.map((k) => [k, { accepted: candidates[k].accepted, attached: candidates[k].attached }]),
  ),
  tiePolicy: 'exact integer millimetres; equal-distance candidates ordered by stable destination ID',
  scoreTolerancePoints: 1e-9,
  sampling: 'deterministic strata in route-sample.json',
  seed: null,
  outputs: Object.fromEntries(
    [
      'missing-buildings.jsonl.gz',
      'scenario-changes.jsonl.gz',
      'route-summary.json',
      'route-sample.json',
      'external-comparison.json',
      'station-entrance-repair.json',
      stationRepair.summary.changedBuildingFile,
    ].map((f) => [f, sha(outputs.get(f))]),
  ),
});
assert.deepEqual(
  hashFiles(sources),
  executedHashes,
  'Scoring or routing source changed during the audit. Rerun against a stable source state.',
);
for (const [name, bytes] of outputs) writeFileSync(join(out, name), bytes);
console.log(
  JSON.stringify(
    { investigated: summary.investigated, city: summary.city, espoonlahti: summary.districts.Espoonlahti },
    null,
    2,
  ),
);
