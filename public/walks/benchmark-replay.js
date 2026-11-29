import { EVERYDAY_BENCHMARK, prepareProfile, scoreBuilding } from './access-score.js';
import { CITY_CATEGORIES } from './city-data.js';

const profile = prepareProfile(EVERYDAY_BENCHMARK);

// The archive measures nearest accepted entries on its graph. It has no
// per-origin certificate of geographic inventory or pedestrian graph coverage.
export function benchmarkInputs(home, metadata, services) {
  const observations = {};
  for (const key of Object.keys(EVERYDAY_BENCHMARK.weights)) {
    const i = CITY_CATEGORIES.indexOf(key);
    const destination = services[home.nearest[i]];
    const distance = home.distances[i];
    const routed = destination && Number.isFinite(distance) && distance >= 0;
    observations[key] = {
      routeStatus: routed ? 'routed' : 'destination_unresolved',
      candidateDistanceM: routed ? distance / 1000 : null,
      destinationId: destination?.id ?? null, entranceId: null,
      inventoryCoverage: 'unknown', graphCoverage: 'unknown', eligibilityVerified: Boolean(destination),
      evidenceId: [metadata.version, home.id, key].join('/')
    };
  }
  const measurementId = [metadata.version, metadata.graphVersion, metadata.serviceVersion, 'uncertified_citywide_coverage_v1'].join('/');
  return { observations, originResolved: home.node >= 0, measurementId };
}

export function evaluateBenchmark(inputs) {
  return scoreBuilding(profile, inputs.observations, inputs);
}
