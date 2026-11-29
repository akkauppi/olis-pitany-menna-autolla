// Browser and standalone replay share the same observations, scorer and identities.
import { prepareProfile, prepareComponentEvidence, scoreBuilding } from './access-score.js';
import { ordinaryObservation, coverageEdition } from './benchmark-replay.js';
import { aggregatePopulation, buildWeightedReference } from './access-population.js';
import { SCHOOL_STAGES, schoolWeights } from '../atlas/service-score.js';
import { CITY_CATEGORIES } from './city-data.js';
import { recreationCategories, shoreModel } from './recreation.js';

const eligibilityPolicy = 'accepted_espoo_destinations_v1';
export const REFERENCE_POLICY = 'registered_apartments_complete_recorded_routes_midrank_v1';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
export function identity(kind, specification) {
  return kind + '/' + JSON.stringify(canonical(specification));
}

function validSchoolGroup(group, weights) {
  if (!group || !Number.isFinite(group.budget) || group.budget < 0 ||
      !Array.isArray(group.shares) || group.shares.length !== SCHOOL_STAGES.length ||
      !group.shares.every(n => Number.isFinite(n) && n >= 0)) return false;
  if (group.budget > 0 && !group.shares.some(n => n > 0)) return false;
  const expected = schoolWeights(group.budget, group.shares);
  return SCHOOL_STAGES.every(key => Math.abs(expected[key] - (weights[key] ?? 0)) <=
    8 * Number.EPSILON * Math.max(1, group.budget));
}

export function cityScenario(state, metadata) {
  const jobs = state.jobs.map(({id, lon, lat}) => ({id, lon, lat})).sort((a,b) => a.id.localeCompare(b.id));
  const custom = state.includeCustom ? state.custom.map(({id, point}) => ({id, point})).sort((a,b) => a.id.localeCompare(b.id)) : [];
  const measurement = {
    graph: metadata.graphVersion, housing: metadata.version, housingPayload: metadata.payloadSha256,
    service: metadata.serviceVersion, serviceFile: metadata.servicesSha256,
    eligibility: eligibilityPolicy, coverage: coverageEdition, shore: shoreModel.edition, park: shoreModel.parkEdition,
    shoreActivity: state.shoreActivity, includeCustom: state.includeCustom, destinations: custom, workplaces: jobs
  };
  const weights = { ...state.weights, ...state.recreationWeights, ...Object.fromEntries(state.jobs.map(j=>[j.id,j.weight])) };
  const workplaces = new Set(jobs.map(j=>j.id));
  const halfDistanceM = Object.fromEntries(Object.keys(weights).map(k=>[k,workplaces.has(k) ? state.workLimit : state.limit]));
  const specification = { weights, halfDistanceM, rule: state.rule,
    personalDestinationCounts: { custom: custom.length, ...Object.fromEntries(jobs.map(j => [j.id, 1])) } };
  let profile = prepareProfile(specification);
  const normalizedWeights = Object.fromEntries((profile.categories ?? []).map(c => [c.categoryId, c.normalizedWeight]));
  const stageWeights = SCHOOL_STAGES.map(key => weights[key] ?? 0);
  const schoolGroup = { budget: stageWeights.reduce((sum,n) => sum+n, 0), shares: state.schoolShares ?? stageWeights };
  const preference = { model: profile.modelVersion ?? null, rule: state.rule, weights, normalizedWeights,
    halfDistanceM, schoolGroup };
  const measurementId = identity('measurement', measurement);
  const preferenceId = identity('preference', preference);
  specification.profileId = preferenceId;
  profile.profileId = preferenceId;
  if (profile.status === 'valid' && !validSchoolGroup(schoolGroup, weights))
    profile = { status: 'invalid', profileId: preferenceId, reason: 'invalid_group_weights' };
  const referenceId = identity('reference', [metadata.version, measurementId, preferenceId, REFERENCE_POLICY]);
  return { measurement, preference, measurementId, preferenceId, referenceId, specification, profile };
}

function candidate(mm, id, status, coverage) {
  if (status) return { routeStatus: status, destinationId: id ?? null };
  if (mm == null || !id) return { routeStatus: 'destination_unresolved', destinationId: id ?? null };
  return { routeStatus: 'routed', candidateDistanceM: mm / 1000, eligibilityVerified: true,
    graphCoverage: 'unknown', inventoryCoverage: coverage, destinationId: id };
}

export function cityObservation(key, home, i, state, sources) {
  const {metadata, services, custom, customPending, customError, jobResult, jobPending, recreationError} = sources;
  if (CITY_CATEGORIES.includes(key)) return ordinaryObservation(home, metadata, services, key);
  const pin = i == null;
  const rec = recreationCategories.indexOf(key);
  if (rec >= 0) {
    const place = home.recreation?.[rec];
    const status = !home.recreation ? (recreationError || pin ? 'error' : 'pending') : null;
    return { ...candidate(place?.distanceMm, place?.site.place ?? place?.site.id, status, 'partial'),
      ...(place?.site.finalWalk && { destinationLegMm: place.site.finalWalk.lengthMm, estimatedFinalLeg: place.site.finalWalk.estimated }),
      entranceId: place?.site.id ?? null, evidenceId: key === 'park' ? shoreModel.parkEdition : shoreModel.edition };
  }
  if (key === 'custom') {
    const j = CITY_CATEGORIES.length;
    const id = pin ? home.nearest[j]?.id : state.custom[custom?.nearest[i]]?.id;
    const mm = pin ? home.distances[j] : custom?.distances[i];
    return candidate(mm === -1 ? null : mm, id, !pin && customPending ? 'pending' : !pin && customError ? 'error' : null, 'adequate');
  }
  const job = jobResult?.jobs.find(j=>j.id === key);
  const mm = (pin ? jobResult?.testHome : jobResult?.homes.get(home.id))?.[key];
  const status = jobPending ? 'pending' : !job ? 'error' : job.status !== 'snapped' ? 'destination_unresolved' : null;
  return candidate(mm, key, status, 'adequate');
}

export function assessCityHome(home, i, scenario, state, sources) {
  const observations = {};
  for (const c of scenario.profile.categories ?? [])
    observations[c.categoryId] = cityObservation(c.categoryId, home, i, state, sources);
  const context = { originResolved: Number.isInteger(home.node) && home.node >= 0, measurementId: scenario.measurementId,
    originId: home.id ?? 'pin/'+home.point.join(','), originPoint: home.point, graphVersion:sources.metadata.graphVersion,
    serviceVersion:sources.metadata.serviceVersion };
  return { observations, context, result: scoreBuilding(scenario.profile, observations, context) };
}

// A cache belongs to one loaded housing/catalogue edition. Entries are keyed on
// immutable ordinary observations; custom places and workplace results can change.
export function createCityRowCache() { return new WeakMap(); }

function populationRow(home, index, scenario, state, sources, cache) {
  const observations = {}, prepared = {};
  const context = { originResolved: home.node >= 0, measurementId: scenario.measurementId,
    originId: home.id, originPoint:home.point, graphVersion:sources.metadata.graphVersion, serviceVersion:sources.metadata.serviceVersion };
  let entries = cache.get(home);
  if (!entries) { entries = new Map(); cache.set(home,entries); }
  for (const c of scenario.profile.categories ?? []) {
    const k = c.categoryId;
    if (!CITY_CATEGORIES.includes(k)) {
      observations[k] = cityObservation(k,home,index,state,sources);
      continue;
    }
    let entry = entries.get(k);
    if (!entry || entry.metadata !== sources.metadata || entry.services !== sources.services) {
      entry = {metadata:sources.metadata,services:sources.services, observation:cityObservation(k,home,index,state,sources)};
      entries.set(k,entry);
    }
    if (entry.h !== c.halfDistanceM || entry.rule !== state.rule || entry.evidence?.measurementId !== scenario.measurementId) {
      entry.evidence = prepareComponentEvidence(entry.observation,c.halfDistanceM,state.rule,k,context);
      entry.h = c.halfDistanceM; entry.rule = state.rule;
    }
    observations[k]=entry.observation;
    prepared[k]=entry.evidence;
  }
  return {units:home.units,result:scoreBuilding(scenario.profile,observations,context,prepared,false)};
}
// Keep full-stock evidence for area audits. The visible tile uses only apartments
// whose building has a finite recorded score under this preference profile.
export function gridCellStatistics(rows) {
  const full = aggregatePopulation(rows);
  const scored = aggregatePopulation(rows.filter(row => Number.isFinite(row.result?.recordedCandidateScore)));
  if (full.status === 'pending') {
    return { ...full, scoredHomes: { ...scored, status: 'pending', recordedCandidateMean: null, lower: null, upper: null } };
  }
  return { ...full, scoredHomes: scored };
}

function summarize(rows, cells, scenario) {
  const reference = buildWeightedReference(rows,{referenceId:scenario.referenceId});
  return {scenario,rows,reference,city:aggregatePopulation(rows),
    cells:cells.map(cell=>gridCellStatistics(cell.indices.map(i=>rows[i])))};
}
export function cityStatistics(homes,cells,scenario,state,sources,cache=createCityRowCache()) {
  return summarize(homes.map((home,i)=>populationRow(home,i,scenario,state,sources,cache)),cells,scenario);
}
export async function calculateCityStatistics(homes,cells,scenario,state,sources,cache,isCurrent) {
  const rows=[];
  let nextYield=performance.now()+18;
  for (let i=0;i<homes.length;i++) {
    if (!isCurrent()) return null;
    rows.push(populationRow(homes[i],i,scenario,state,sources,cache));
    if (i%128===0 && performance.now()>nextYield) {
      await new Promise(resolve=>setTimeout(resolve,0));
      nextYield=performance.now()+18;
    }
  }
  return isCurrent() ? summarize(rows,cells,scenario) : null;
}
export function pendingCityStatistics(homes,cells,scenario,total) {
  const result={status:'pending',recordedCandidateScore:null,lower:null,upper:null};
  const area=apartments=>({status:'pending',apartments,lower:null,upper:null,
    recordedCandidateMean:null,includedApartments:0,excludedApartments:0});
  return {calculating:true,scenario,rows:homes.map(h=>({units:h.units,result})),cells:cells.map(c=>({...area(c.units), scoredHomes:area(0)})),
    city:area(total),reference:{calculating:true,ready:false,apartments:0,totalApartments:total,percentile:()=>null}};
}

export function replayCitySelection(record) {
  const s = record.scenario;
  if (identity('preference', s.preference) !== s.preferenceId || identity('measurement', s.measurement) !== s.measurementId)
    throw Error('Scenario identity mismatch.');
  if (record.context.measurementId !== s.measurementId) throw Error('Observation edition mismatch.');
  if (s.referenceId !== identity('reference', [s.measurement.housing, s.measurementId, s.preferenceId, REFERENCE_POLICY]) || s.measurement.coverage !== coverageEdition ||
      record.context.graphVersion !== s.measurement.graph || record.context.serviceVersion !== s.measurement.service)
    throw Error('Unsupported or incompatible scoring edition.');
  if (s.measurement.eligibility !== eligibilityPolicy) throw Error('Unsupported destination eligibility policy.');
  if (!validSchoolGroup(s.preference.schoolGroup,s.preference.weights)) throw Error('Invalid replay school subdivision.');
  if (record.context.originId !== (record.buildingId ?? 'pin/'+record.point.join(',')) ||
      JSON.stringify(record.context.originPoint) !== JSON.stringify(record.point)) throw Error('Origin mismatch.');
  for (const obs of Object.values(record.observations)) {
    if (obs.routeStatus === 'routed' && (!Number.isFinite(obs.candidateDistanceM) || obs.candidateDistanceM < 0))
      throw Error('Invalid routed distance.');
  }
  const counts = {custom: s.measurement.destinations.length, ...Object.fromEntries(s.measurement.workplaces.map(j=>[j.id,1]))};
  const profile = prepareProfile({ ...s.preference, profileId: s.preferenceId, personalDestinationCounts: counts });
  if (profile.status !== 'valid') throw Error('Invalid replay profile: ' + profile.reason);
  const shares = Object.fromEntries(profile.categories.map(c => [c.categoryId, c.normalizedWeight]));
  if (profile.modelVersion !== s.preference.model || identity('weights',shares) !== identity('weights',s.preference.normalizedWeights))
    throw Error('Preference model or normalized shares mismatch.');
  return scoreBuilding(profile, record.observations, record.context);
}
