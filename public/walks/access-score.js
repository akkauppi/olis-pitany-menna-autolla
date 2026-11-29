// Versioned residential model. All distances at this boundary are metres.
export const MODEL_VERSION = 'exponential_half_distance_v1';
export const EVERYDAY_BENCHMARK = Object.freeze({
  profileId: 'espoo_everyday_v1',
  weights: Object.freeze({ grocery: 5, pharmacy: 3, library: 1, bus: 2, rail: 1 }),
  halfDistanceM: Object.freeze({ grocery: 500, pharmacy: 500, library: 500, bus: 500, rail: 500 })
});

// Scale before summing so finite large weights cannot overflow the denominator.
export function normalizedShares(weights) {
  const values = Object.values(weights);
  if (values.some(w => !Number.isFinite(w) || w < 0)) return null;
  const largest = values.reduce((max, w) => Math.max(max, w), 0);
  if (!largest) return null;
  const total = values.reduce((sum, w) => sum + w / largest, 0);
  return Object.fromEntries(Object.entries(weights).map(([key, w]) => [key, (w / largest) / total]));
}

// A group occupies one slot in weights. Its children receive that slot's share.
// Personal categories use the count of included destinations in this scenario.
export function prepareProfile({ profileId, weights, halfDistanceM = {}, groups = {}, personalDestinationCounts = {} }) {
  const invalid = reason => ({ status: 'invalid', profileId, reason });
  const shares = normalizedShares(weights);
  if (!shares) return invalid('invalid_weights');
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
  return { status: 'valid', profileId, modelVersion: MODEL_VERSION, categories };
}

const interval = (lower, upper, exact, reason) => ({ lower, upper, exact, reason });
const unknown = reason => interval(0, 1, false, reason);

export function deriveUtilityEvidence(observation, halfDistanceM) {
  if (!Number.isFinite(halfDistanceM) || halfDistanceM <= 0) throw new RangeError('Invalid half-credit distance');
  if (!observation) return unknown('missing_observation');
  const { routeStatus, inventoryCoverage, graphCoverage, eligibilityVerified } = observation;
  const adequate = inventoryCoverage === 'adequate' && graphCoverage === 'adequate';
  if (routeStatus === 'routed') {
    const d = observation.candidateDistanceM;
    if (!Number.isFinite(d) || d < 0) return unknown('invalid_route_distance');
    if (eligibilityVerified !== true) return unknown('unverified_eligibility');
    const utility = 2 ** (-d / halfDistanceM);
    if (utility === 0 && adequate) return interval(0, Number.MIN_VALUE, false, 'utility_underflow');
    return adequate ? interval(utility, utility, true, 'nearest_in_model')
      : interval(utility, 1, false, 'candidate_with_incomplete_coverage');
  }
  if (routeStatus === 'certified_unreachable' || routeStatus === 'censored') {
    const certificate = typeof observation.evidenceId === 'string' && observation.evidenceId.trim();
    if (!adequate || !certificate) return unknown('unsupported_certificate');
    if (routeStatus === 'certified_unreachable') return interval(0, 0, true, routeStatus);
    const radius = observation.certifiedSearchRadiusM;
    if (!Number.isFinite(radius) || radius < 0) return unknown('invalid_search_radius');
    return interval(0, Math.max(Number.MIN_VALUE, 2 ** (-radius / halfDistanceM)), false, routeStatus);
  }
  return unknown(routeStatus ?? 'missing_route_status');
}

export function scoreBuilding(profile, observations, { measurementId, originResolved } = {}) {
  const base = {
    modelVersion: MODEL_VERSION, measurementId, preferenceId: profile.profileId,
    score: null, lower: null, upper: null, scoreIntervalWidth: null,
    knownWeightShare: 0, categoryContributions: []
  };
  if (profile.status !== 'valid') return { ...base, status: 'invalid', reason: profile.reason };
  if (originResolved !== true) return { ...base, status: 'unavailable', reason: 'origin_unresolved' };
  let lower = 0, upper = 0, known = 0;
  let status = 'complete';
  for (const { categoryId, normalizedWeight, halfDistanceM } of profile.categories) {
    const evidence = deriveUtilityEvidence(observations[categoryId], halfDistanceM);
    const contributionLower = 100 * normalizedWeight * evidence.lower;
    const contributionUpper = 100 * normalizedWeight * evidence.upper;
    lower += contributionLower;
    upper += contributionUpper;
    if (evidence.exact) known += normalizedWeight;
    else if (evidence.reason === 'error' || evidence.reason === 'origin_unresolved') status = 'unavailable';
    else if (evidence.reason === 'pending' && status !== 'unavailable') status = 'pending';
    else if (status === 'complete') status = 'bounded';
    base.categoryContributions.push({
      categoryId, normalizedWeight, utilityLower: evidence.lower, utilityUpper: evidence.upper,
      contributionLower, contributionUpper, reason: evidence.reason, evidenceId: observations[categoryId]?.evidenceId ?? null
    });
  }
  const knownWeightShare = status === 'complete' ? 1 : Math.min(1, known);
  if (status === 'pending' || status === 'unavailable') return { ...base, status, knownWeightShare };
  lower = Math.min(100, lower);
  upper = base.categoryContributions.every(c => c.utilityUpper === 1) ? 100 : Math.min(100, upper);
  if (base.categoryContributions.every(c => c.utilityLower === 1)) lower = 100;
  return { ...base, status, knownWeightShare, score: status === 'complete' ? lower : null,
    lower, upper, scoreIntervalWidth: upper - lower };
}
