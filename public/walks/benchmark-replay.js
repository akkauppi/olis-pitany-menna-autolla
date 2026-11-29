import { EVERYDAY_BENCHMARK, prepareProfile, scoreBuilding } from './access-score.js';
import { CITY_CATEGORIES } from './city-data.js';
import { boardingCertificate, boardingRecord, coverageEdition } from './coverage-evidence.js';
import { serviceGroups } from '../atlas/service-catalogue.js';

export { coverageEdition };
const profile = prepareProfile(EVERYDAY_BENCHMARK);
const cache = new WeakMap();
const catalogueIds = new WeakMap();
function catalogueDestination(entry, services) {
  if (!entry || typeof entry !== 'object') return services[entry];
  let ids = catalogueIds.get(services);
  if (!ids) { ids = new Map(services.map(s => [s.id,s])); catalogueIds.set(services,ids); }
  return ids.get(entry.id);
}
const originId = home => home.id ?? ('pin/' + home.point?.join(','));
const legacyCoverage = 'uncertified_citywide_coverage_v1';

// A registered home stores a catalogue index; a pin stores the chosen object.
export function ordinaryObservation(home, metadata, services, categoryId, certificateIndex = boardingCertificate) {
  const i = CITY_CATEGORIES.indexOf(categoryId);
  if (i < 0) throw new RangeError('Unknown housing archive category');
  const entry = home.nearest?.[i], mm = home.distances?.[i];
  const destination = catalogueDestination(entry, services);
  const eligibilityVerified = Boolean(destination?.id && serviceGroups(destination).includes(categoryId));
  const validDistance = Number.isFinite(mm) && mm >= 0;
  let routeStatus = 'destination_unresolved', diagnosticReason = 'no_route_in_archived_matrix';
  if (mm === undefined || entry === undefined) { routeStatus = 'missing_cache_entry'; diagnosticReason = 'matrix_cell_absent'; }
  else if (mm !== null && !validDistance) { routeStatus = 'error'; diagnosticReason = 'invalid_route_distance'; }
  else if ((validDistance && !eligibilityVerified) || (mm === null && entry !== -1 && entry !== null)) { routeStatus = 'error'; diagnosticReason = 'destination_join_mismatch'; }
  else if (validDistance) { routeStatus = 'routed'; diagnosticReason = 'archived_candidate_route'; }
  const observation = {
    routeStatus, diagnosticReason, candidateDistanceM: routeStatus === 'routed' ? mm / 1000 : null,
    destinationId: destination?.id ?? null, entranceId: destination?.pointSource === 'entrance' ? destination.id : null,
    inventoryCoverage: 'unknown', graphCoverage: 'unknown', eligibilityVerified,
    evidenceId: [metadata.version, originId(home), categoryId].join('/')
  };
  if (!certificateIndex || categoryId !== 'bus' || home.node < 0) return observation;
  const context = { categoryId, serviceVersion: metadata.serviceVersion, graphVersion: metadata.graphVersion,
    eligibilityPolicyId: boardingRecord.eligibilityPolicyId, crs: metadata.crs, point: home.point, originId: originId(home) };
  const previous = cache.get(home);
  const same = previous && previous.provider === certificateIndex && previous.x === context.point?.[0] && previous.y === context.point?.[1] &&
    previous.context.originId === context.originId && previous.context.graphVersion === context.graphVersion &&
    previous.context.serviceVersion === context.serviceVersion && previous.context.crs === context.crs;
  const certificate = same ? previous.certificate : certificateIndex(context);
  if (!same) cache.set(home, { provider: certificateIndex, context, certificate, x: context.point?.[0], y: context.point?.[1] });
  if (certificate) {
    observation.coverageContext = context;
    observation.coverageCertificate = certificate;
  }
  return observation;
}

// Pass null explicitly for replay of the original uncertified district edition.
export function benchmarkInputs(home, metadata, services, certificateIndex = boardingCertificate) {
  const observations = Object.fromEntries(Object.keys(EVERYDAY_BENCHMARK.weights)
    .map(key => [key, ordinaryObservation(home,metadata,services,key,certificateIndex)]));
  const measurementId = [metadata.version, metadata.graphVersion, metadata.serviceVersion,
    certificateIndex ? coverageEdition : legacyCoverage].join('/');
  return { observations, originResolved: Number.isInteger(home.node) && home.node >= 0, measurementId,
    originId: originId(home), originPoint: home.point, graphVersion: metadata.graphVersion, serviceVersion: metadata.serviceVersion };
}
export function evaluateBenchmark(inputs) {
  return scoreBuilding(profile, inputs.observations, inputs);
}
