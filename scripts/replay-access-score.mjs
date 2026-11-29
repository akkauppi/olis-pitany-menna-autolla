// Run from any directory. Output is self-contained JSON for the selected home.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { benchmarkInputs, evaluateBenchmark, coverageEdition } from '../public/walks/benchmark-replay.js';
import { EVERYDAY_BENCHMARK, prepareProfile, scoreBuilding } from '../public/walks/access-score.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { packCitySites } from '../public/atlas/city-routing.js';
import { recreationDistances, recreationPois, recreationSites, reviewedDestinations, shoreModel } from '../public/walks/recreation.js';

function readAsset(file) {
  return readFileSync(new URL('../public/atlas/' + file, import.meta.url));
}
function unpack(file) {
  const data = gunzipSync(readAsset(file));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}
const args = process.argv.slice(2);
const legacy = args.includes('--legacy');
const buildingId = args.find(a => a !== '--legacy') ?? '101843289C';
const { homes, metadata } = decodeCityHomes(unpack('city-homes.bin.gz'));
const home = homes.find(h => h.id === buildingId);
if (!home) throw Error('Building absent from the housing snapshot: ' + buildingId);
const catalogue = JSON.parse(readAsset('espoo-services.json'));
const graph = openWorkplaceGraph(unpack('espoo-walk.bin.gz'));
if (shoreModel.graph !== metadata.graphVersion || graph.metadata.version !== metadata.graphVersion || catalogue.version !== metadata.serviceVersion ||
    catalogue.graphVersion !== metadata.graphVersion) throw Error('Snapshot version mismatch');
const parks = recreationPois.filter(p => p.recreationCategories.includes('park') && (!legacy || !p.id.startsWith('recreation/park/')));
const parkIds = new Set(parks.map(p => p.id));
const parkGeometry = parks.map(p => [p.id, p.accessPointIds, p.accessPoints]);
const parkDigest = createHash('sha256').update(JSON.stringify(parkGeometry)).digest('hex');
const parkEdition = (legacy ? 'espoo_park_pilot' : shoreModel.parkEdition) + '/' + parkDigest;
const inputs = benchmarkInputs(home, metadata, catalogue.services, legacy ? null : undefined);
const personal = {
  profileId: 'everyday_plus_park_5_v1',
  weights: { ...EVERYDAY_BENCHMARK.weights, park: 5 },
  halfDistanceM: { ...EVERYDAY_BENCHMARK.halfDistanceM, park: 500 }
};
const candidates = inputs.originResolved
  ? recreationDistances(graph.city.access(home.point, packCitySites(recreationSites), false, home)) : [];
const nearest = reviewedDestinations(candidates, 'park', 'any').find(place =>
  parkIds.has('recreation/' + place.id) && Number.isFinite(place.distanceMm) && place.distanceMm >= 0);
const observations = { ...inputs.observations, park: {
  routeStatus: nearest ? 'routed' : 'destination_unresolved',
  candidateDistanceM: nearest ? nearest.distanceMm / 1000 : null,
  destinationId: nearest?.id ?? null, entranceId: nearest?.endpoint?.id ?? null,
  eligibilityVerified: Boolean(nearest), inventoryCoverage: 'partial', graphCoverage: 'unknown',
  evidenceId: parkEdition + '/' + (nearest?.id ?? 'unresolved')
} };
const replay = {
  schema: legacy ? 'espoo-access-replay/v1' : 'espoo-access-replay/v2', buildingId, originResolved: inputs.originResolved,
  housingVersion: metadata.version, graphVersion: metadata.graphVersion, serviceVersion: metadata.serviceVersion,
  parkEdition, eligibilityPolicy: 'accepted_catalogue_entries_v1',
  coveragePolicy: legacy ? 'uncertified_citywide_coverage_v1' : coverageEdition, observations,
  benchmark: { profile: EVERYDAY_BENCHMARK, result: evaluateBenchmark(inputs) },
  personal: { profile: personal, result: scoreBuilding(prepareProfile(personal), observations,
    { ...inputs, measurementId: inputs.measurementId + '/' + parkEdition }) }
};
if (legacy) {
  for (const observation of Object.values(observations)) delete observation.diagnosticReason;
  for (const { result } of [replay.benchmark, replay.personal]) {
    for (const field of ['recordedCandidateScore', 'routeCoverage', 'routedWeightShare', 'missingWeightShare']) delete result[field];
    for (const c of result.categoryContributions) {
      for (const field of ['measured', 'routeStatus', 'certificateId']) delete c[field];
    }
  }
}
console.log(JSON.stringify(replay, null, 2));
