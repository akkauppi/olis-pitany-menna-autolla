// Versioned residential model. All distances at this boundary are metres.
import { walkCredit } from '../atlas/service-score.js';
import { verifiedCertificate } from './coverage-evidence.js';

export const MODEL_VERSION = 'exponential_half_distance_v1';
export const EVERYDAY_BENCHMARK = Object.freeze({
  profileId: 'espoo_everyday_v1',
  weights: Object.freeze({ grocery: 5, pharmacy: 3, library: 1, bus: 2, rail: 1 }),
  halfDistanceM: Object.freeze({ grocery: 500, pharmacy: 500, library: 500, bus: 500, rail: 500 })
});

// Preserve the published order for existing categories. Stable accumulation
// also ensures equivalent profiles do not acquire different Float64 tie keys.
const categoryOrder = new Map(['grocery','pharmacy','library','school','primary','lowerSecondary',
  'upperSecondary','kindergarten','bus','rail','custom','sea','lake','park'].map((k,i) => [k,i]));
function categoryCompare(a,b) {
  return (categoryOrder.get(a) ?? Infinity) - (categoryOrder.get(b) ?? Infinity) || (a < b ? -1 : a > b ? 1 : 0);
}
// Scale before summing so finite large weights cannot overflow the denominator.
export function normalizedShares(weights) {
  if (!weights || typeof weights !== 'object') return null;
  const keys = Object.keys(weights).sort(categoryCompare);
  const values = keys.map(k => weights[k]);
  if (values.some(w => !Number.isFinite(w) || w < 0)) return null;
  const largest = values.reduce((max, w) => Math.max(max, w), 0);
  if (!largest) return null;
  const total = values.reduce((sum, w) => sum + w / largest, 0);
  return Object.fromEntries(Object.entries(weights).map(([key, w]) => [key, (w / largest) / total]));
}

// A group occupies one slot in weights. Its children receive that slot's share.
// Personal categories use the count of included destinations in this scenario.
const rules = { smooth: MODEL_VERSION, decay: 'linear_zero_at_limit_v1', threshold: 'hard_limit_inclusive_v1',
  linear_aligned: 'linear_half_credit_v1' };

export function prepareProfile({ profileId, weights, halfDistanceM = {}, groups = {}, personalDestinationCounts = {}, rule = 'smooth' }) {
  const invalid = reason => ({ status: 'invalid', profileId, reason });
  if (!Object.hasOwn(rules, rule)) return invalid('invalid_value_function');
  if (!halfDistanceM || Object.values(halfDistanceM).some(h => !Number.isFinite(h) || h <= 0))
    return invalid('invalid_half_distance');
  const shares = normalizedShares(weights);
  if (!shares) {
    const allZero = weights && typeof weights === 'object' && !Array.isArray(weights) && Object.values(weights).every(w => w === 0);
    return invalid(allZero ? 'no_active_weights' : 'invalid_weights');
  }
  const categories = [];
  const used = new Set();
  for (const group of Object.keys(groups)) {
    if (!Object.hasOwn(weights, group)) return invalid('unknown_group');
  }
  for (const [slot, rawWeight] of Object.entries(weights)) {
    if (!rawWeight) continue;
    const grouped = Object.hasOwn(groups, slot);
    const parts = grouped ? normalizedShares(groups[slot]) : { [slot]: 1 };
    if (!parts) return invalid('invalid_group_weights');
    for (const [categoryId, part] of Object.entries(parts)) {
      if (grouped && !groups[slot][categoryId]) continue;
      if (used.has(categoryId)) return invalid('duplicate_category');
      used.add(categoryId);
      const share = shares[slot] * part;
      if (!share) return invalid('weight_underflow');
      const half = halfDistanceM[categoryId];
      if (!Number.isFinite(half) || half <= 0) return invalid('invalid_half_distance');
      if (categoryId === 'custom' || Object.hasOwn(personalDestinationCounts, categoryId)) {
        const count = personalDestinationCounts[categoryId];
        if (!Number.isSafeInteger(count) || count < 1) return invalid('empty_personal_destinations');
      }
      categories.push({ categoryId, normalizedWeight: share, halfDistanceM: half });
    }
  }
  categories.sort((a,b) => categoryCompare(a.categoryId,b.categoryId));
  return { status: 'valid', profileId, rule, modelVersion: rules[rule], categories };
}

const interval = (lower, upper, exact, reason) => ({ lower, upper, exact, reason });
const unknown = reason => interval(0, 1, false, reason);

export function deriveUtilityEvidence(observation, halfDistanceM, rule = 'smooth', categoryId, scenario) {
  return utilityEvidence(observation, halfDistanceM, rule, observation?.coverageCertificate
    ? verifiedCertificate(observation, categoryId, scenario) : null);
}

function utilityEvidence(observation, halfDistanceM, rule, certificate) {
  if (!Number.isFinite(halfDistanceM) || halfDistanceM <= 0) throw new RangeError('Invalid half-credit distance');
  if (!Object.hasOwn(rules, rule)) throw new RangeError('Invalid value function');
  if (!observation) return unknown('missing_observation');
  const utilityAt = d => rule === 'linear_aligned'
    ? Math.max(0, 1 - (d / halfDistanceM) / 2)
    : walkCredit(d, halfDistanceM, rule);
  const { routeStatus, inventoryCoverage, graphCoverage, eligibilityVerified } = observation;
  const adequate = inventoryCoverage === 'adequate' && graphCoverage === 'adequate' &&
    typeof observation.evidenceId === 'string' && observation.evidenceId.trim() &&
    (!observation.coverageCertificate || certificate);
  if (routeStatus === 'routed') {
    const d = observation.candidateDistanceM;
    if (!Number.isFinite(d) || d < 0) return unknown('invalid_route_distance');
    if (eligibilityVerified !== true) return unknown('unverified_eligibility');
    if (observation.routeValid === false) return unknown('invalid_route_evidence');
    const utility = utilityAt(d);
    if (rule === 'smooth' && utility === 0 && adequate) return interval(0, Number.MIN_VALUE, false, 'utility_underflow');
    if (adequate) return interval(utility, utility, true, 'nearest_in_model');
    if (certificate?.kind === 'omitted_candidates' && graphCoverage === 'adequate') {
      const upper = Math.max(utility, utilityAt(certificate.radiusM));
      const exact = d <= certificate.radiusM && (rule !== 'smooth' || utility > 0);
      return interval(utility, rule === 'smooth' && upper === 0 ? Number.MIN_VALUE : upper, exact,
        exact ? 'locally_certified_nearest' : 'bounded_omitted_candidates');
    }
    if (certificate?.kind === 'all_candidates' && certificate.radiusM <= d) {
      const atRadius = utilityAt(certificate.radiusM);
      return interval(utility, Math.max(utility, rule === 'smooth' ? Math.max(atRadius, Number.MIN_VALUE) : atRadius), false,
        'bounded_by_all_candidate_geometry');
    }
    return interval(utility, 1, false, 'candidate_with_incomplete_coverage');
  }
  if (certificate?.kind === 'all_candidates' && ['destination_unresolved','missing_cache_entry','uncomputed'].includes(routeStatus)) {
    const upper = utilityAt(certificate.radiusM);
    return interval(0, rule === 'smooth' ? Math.max(Number.MIN_VALUE, upper) : upper, false, 'geometry_only_missing_route');
  }
  if (routeStatus === 'certified_unreachable' || routeStatus === 'censored') {
    const certificate = typeof observation.evidenceId === 'string' && observation.evidenceId.trim();
    if (!adequate || !certificate) return unknown('unsupported_certificate');
    if (routeStatus === 'certified_unreachable') return interval(0, 0, true, routeStatus);
    const radius = observation.certifiedSearchRadiusM;
    if (!Number.isFinite(radius) || radius < 0) return unknown('invalid_search_radius');
    const upper = utilityAt(radius);
    return interval(0, rule === 'smooth' ? Math.max(Number.MIN_VALUE, upper) : upper, false, routeStatus);
  }
  return unknown(routeStatus ?? 'missing_route_status');
}

// A cache entry is scoped to one immutable observation and one set of value
// parameters. Weights only affect aggregation. Callers replace observations
// when distances, candidate membership, evidence or the measurement edition changes.
export function prepareComponentEvidence(observation, halfDistanceM, rule = 'smooth', categoryId, scenario = {}) {
  const certificate = observation?.coverageCertificate ? verifiedCertificate(observation, categoryId, scenario) : null;
  return {
    observation, halfDistanceM, rule, categoryId, originId: scenario.originId,
    originX: scenario.originPoint?.[0], originY: scenario.originPoint?.[1],
    graphVersion: scenario.graphVersion, serviceVersion: scenario.serviceVersion,
    measurementId: scenario.measurementId, certificateId: certificate?.id ?? null,
    measured: observation?.routeStatus === 'routed' && observation.eligibilityVerified === true &&
      observation.routeValid !== false && Number.isFinite(observation.candidateDistanceM) && observation.candidateDistanceM >= 0,
    evidence: utilityEvidence(observation, halfDistanceM, rule, certificate)
  };
}

export function scoreBuilding(profile, observations, scenario = {}, preparedComponents, details = true) {
  const { measurementId, originResolved } = scenario;
  const base = {
    modelVersion: profile.modelVersion ?? MODEL_VERSION, measurementId, preferenceId: profile.profileId,
    score: null, lower: null, upper: null, scoreIntervalWidth: null,
    knownWeightShare: 0, routedWeightShare: 0, missingWeightShare: 1, recordedCandidateScore: null,
    routeCoverage: 'none', categoryContributions: []
  };
  if (profile.status !== 'valid') return { ...base, status: 'invalid', reason: profile.reason };
  if (originResolved !== true) return { ...base, status: 'unavailable', routeCoverage: 'unresolved_origin', reason: 'origin_unresolved' };
  let lower = 0, upper = 0, known = 0, routedWeight = 0, routedCount = 0;
  let status = 'complete', allUpperOne = true, allLowerOne = true;
  for (const { categoryId, normalizedWeight, halfDistanceM } of profile.categories) {
    const observation = observations[categoryId];
    const cached = preparedComponents?.[categoryId];
    const component = cached && cached.observation === observation && cached.categoryId === categoryId &&
      cached.halfDistanceM === halfDistanceM && cached.rule === profile.rule && cached.measurementId === measurementId &&
      cached.originId === scenario.originId && cached.originX === scenario.originPoint?.[0] && cached.originY === scenario.originPoint?.[1] &&
      cached.graphVersion === scenario.graphVersion && cached.serviceVersion === scenario.serviceVersion
      ? cached : prepareComponentEvidence(observation, halfDistanceM, profile.rule, categoryId, scenario);
    const { evidence, measured } = component;
    allUpperOne &&= evidence.upper === 1;
    allLowerOne &&= evidence.lower === 1;
    if (measured) { routedWeight += normalizedWeight; routedCount++; }
    const contributionLower = 100 * normalizedWeight * evidence.lower;
    const contributionUpper = 100 * normalizedWeight * evidence.upper;
    lower += contributionLower;
    upper += contributionUpper;
    if (evidence.exact) known += normalizedWeight;
    else if (evidence.reason === 'error' || evidence.reason === 'invalid_route_distance' || evidence.reason === 'origin_unresolved') status = 'unavailable';
    else if (evidence.reason === 'pending' && status !== 'unavailable') status = 'pending';
    else if (status === 'complete') status = 'bounded';
    if (details) base.categoryContributions.push({
      categoryId, normalizedWeight, utilityLower: evidence.lower, utilityUpper: evidence.upper,
      contributionLower, contributionUpper, reason: evidence.reason, evidenceId: observation?.evidenceId ?? null,
      routeStatus: observation?.routeStatus ?? 'missing_observation', measured,
      certificateId: component.certificateId
    });
  }
  const routeCoverage = routedCount === profile.categories.length ? 'complete' : routedCount ? 'partial' : 'none';
  base.routeCoverage = routeCoverage;
  base.routedWeightShare = routeCoverage === 'complete' ? 1 : Math.min(1, routedWeight);
  base.missingWeightShare = 1 - base.routedWeightShare;
  const knownWeightShare = status === 'complete' ? 1 : Math.min(1, known);
  if (status === 'pending' || status === 'unavailable') return { ...base, status, knownWeightShare };
  lower = Math.min(100, lower);
  upper = allUpperOne ? 100 : Math.min(100, upper);
  if (allLowerOne) lower = 100;
  return { ...base, status, knownWeightShare, recordedCandidateScore: routeCoverage === 'complete' ? lower : null,
    score: status === 'complete' ? lower : null,
    lower, upper, scoreIntervalWidth: upper - lower };
}
