import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregatePopulation, buildWeightedReference } from '../public/walks/access-population.js';
import { deriveUtilityEvidence, prepareProfile, scoreBuilding, prepareComponentEvidence } from '../public/walks/access-score.js';
import { boardingCertificate, boardingRecord, localSearchCertificate } from '../public/walks/coverage-evidence.js';
import { boardingCoordinates } from '../public/walks/boarding-evidence-data.js';
import { benchmarkInputs, evaluateBenchmark, ordinaryObservation } from '../public/walks/benchmark-replay.js';

const context = { categoryId: 'library', serviceVersion: 'lib-v1', graphVersion: 'walk-v1', originId: 'home-7',
  point: [25487600,6673000], crs: 'EPSG:3879', eligibilityPolicyId: 'public-branch-v1' };
const record = { ...context, id:'review-1', source:'fixture-source', checked:'2026-11-29', method:'fixture search',
  assumptions:'valid model routes', exclusions:'unreviewed regions', originPoint: context.point, kind:'omitted_candidates', radiusM: 500 };
const obs = (d=1000) => ({ routeStatus:'routed', eligibilityVerified:true, routeValid:true, graphCoverage:'adequate',
  inventoryCoverage:'partial', evidenceId:'route/1', candidateDistanceM:d, coverageContext:context,
  coverageCertificate: localSearchCertificate(record,context) });

test('origin-scoped bound certifies known nearer candidate and limits a more distant candidate', () => {
  assert.deepEqual(deriveUtilityEvidence(obs(250),500), { lower:2**(-.5), upper:2**(-.5), exact:true, reason:'locally_certified_nearest' });
  assert.deepEqual(deriveUtilityEvidence(obs(),500), { lower:.25, upper:.5, exact:false, reason:'bounded_omitted_candidates' });
  const graphMissing = deriveUtilityEvidence({ ...obs(),graphCoverage:'partial' },500);
  assert.deepEqual([graphMissing.lower,graphMissing.upper], [.25,1]);
  for (const change of [{ originId:'other' },{graphVersion:'walk-v2'},{point:[0,0]}, {serviceVersion:'lib-v2'}, {categoryId:'bus'}, {eligibilityPolicyId:'any'}]) {
    assert.equal(localSearchCertificate(record,{...context,...change}),null);
    const stale = deriveUtilityEvidence({...obs(),coverageContext:{...context,...change}},500);
    assert.equal(stale.upper,1);
    assert.equal(stale.exact,false);
  }
  assert.equal(deriveUtilityEvidence({...obs(),coverageCertificate:null},500).upper,1);
  const invalid = deriveUtilityEvidence({...obs(),routeValid:false},500);
  assert.deepEqual([invalid.lower,invalid.upper,invalid.reason],[0,1,'invalid_route_evidence']);
  const uncertain = deriveUtilityEvidence({...obs(),eligibilityVerified:false},500);
  assert.deepEqual([uncertain.lower,uncertain.upper], [0,1]);
});

test('coverage of the entire candidate superset constrains missing routes without approving an entrance', () => {
  const all = {...obs(),graphCoverage:'unknown',coverageCertificate:localSearchCertificate({...record,kind:'all_candidates'},context)};
  const route = deriveUtilityEvidence(all,500);
  const missing = deriveUtilityEvidence({...all,candidateDistanceM:null, routeStatus:'destination_unresolved'},500);
  assert.deepEqual([route.lower,route.upper,route.exact],[.25,.5,false]);
  assert.deepEqual([missing.lower,missing.upper,missing.exact],[0,.5,false]);
  assert.equal(deriveUtilityEvidence({...all,routeStatus:'pending'},500).reason,'pending');
  assert.equal(deriveUtilityEvidence({...all,candidateDistanceM:100},500).upper,1);
  assert.equal(deriveUtilityEvidence({...all,routeStatus:'censored',certifiedSearchRadiusM:500},500).exact,false);
  assert.equal(deriveUtilityEvidence({...all,routeValid:false},500).lower,0);
});

test('scoped boarding proof accepts matching edition and rejects a different graph or service edition', () => {
  const meta={graphVersion:boardingRecord.graphVersion, serviceVersion:boardingRecord.serviceVersion, crs:'EPSG:3879',version:'origin-v1'};
  const home = {id:'B',point:[25480000,6670000],node:1,distances:Array(9).fill(null),nearest:Array(9).fill(-1)};
  const bus = ordinaryObservation(home,meta,[],'bus');
  assert.ok(bus.coverageCertificate.radiusM > 0);
  const serial = JSON.parse(JSON.stringify(bus));
  assert.ok(deriveUtilityEvidence(serial,500).upper < 1);
  serial.coverageCertificate.radiusM += 1;
  assert.equal(deriveUtilityEvidence(serial,500).upper,1);
  assert.equal(benchmarkInputs(home,meta,[],null).observations.bus.coverageCertificate,undefined);
  assert.equal(ordinaryObservation(home,{...meta,graphVersion:'new'},[],'bus').coverageCertificate,undefined);
  assert.equal(ordinaryObservation(home,{...meta,serviceVersion:'new'},[],'bus').coverageCertificate,undefined);
  assert.equal(ordinaryObservation(home,meta,[],'library').coverageCertificate,undefined);
  assert.equal(boardingCertificate({...context,categoryId:'park'}),null);
  const unmeasured = evaluateBenchmark(benchmarkInputs(home,meta,[]));
  assert.equal(unmeasured.recordedCandidateScore,null);
  assert.equal(unmeasured.lower,0);
  assert.ok(unmeasured.upper<100);
  home.nearest[7] = {id:'bus/123',category:'bus'}; home.distances[7]=600000;
  assert.equal(ordinaryObservation(home,meta,[{id:'bus/123',category:'bus'}],'bus').destinationId,'bus/123');
  home.nearest[7] = {id:'library/123',category:'library'};
  assert.equal(ordinaryObservation(home,meta,[],'bus').diagnosticReason,'destination_join_mismatch');
  home.distances[7] = -1;
  assert.equal(ordinaryObservation(home,meta,[],'bus').diagnosticReason,'invalid_route_distance');
});

test('measured metric, interval, known share, and research curves are separate', () => {
  const person = rule => prepareProfile({profileId:'a',weights:{library:1},halfDistanceM:{library:500},rule});
  for (const [rule,expected] of [['smooth',50],['threshold',100],['decay',0],['linear_aligned',50]]) {
    const result = scoreBuilding(person(rule),{library:obs(500)},{originResolved:true});
    assert.equal(result.recordedCandidateScore,expected);
    assert.equal(result.routeCoverage,'complete');
    assert.equal(result.routedWeightShare,1);
    assert.equal(result.missingWeightShare,0);
    assert.equal(result.score,expected);
  }
  assert.equal(prepareProfile({profileId:'x',weights:{a:1,b:0},halfDistanceM:{a:5,b:0}}).status,'invalid');
  const notMeasured = scoreBuilding(person('smooth'),{library:{routeStatus:'destination_unresolved'}},{originResolved:true});
  assert.deepEqual([notMeasured.recordedCandidateScore,notMeasured.score,notMeasured.lower,notMeasured.upper],[null,null,0,100]);
  assert.equal(notMeasured.missingWeightShare,1);
});

const row = (units,value) => ({units,result:{status:'bounded',routeCoverage:'complete',recordedCandidateScore:value,lower:value,upper:100}});
test('weighted midrank keeps ties, exact zeros, and declared mass for external pin', () => {
  const rows=[row(1,10),row(3,10),row(6,90),row(0,50)];
  const ref=buildWeightedReference(rows,{referenceId:'h1/p1/c1'});
  assert.deepEqual(rows.map(r=>ref.percentile(r.result.recordedCandidateScore)),[20,20,70,40]);
  assert.equal(ref.apartments,10);
  assert.equal(buildWeightedReference(rows.reverse(),{referenceId:'same'}).percentile(10),20);
  assert.equal(buildWeightedReference([row(5,0),row(7,0)],{referenceId:'zero'}).percentile(0),50);
  assert.equal(buildWeightedReference([],{referenceId:'empty'}).percentile(10),null);
  const precise=buildWeightedReference([row(1,10),row(1,10.00001)],{referenceId:'precise'});
  assert.deepEqual([precise.percentile(10),precise.percentile(10.00001)],[25,75]);
});
test('area means preserve the full stock and report conditional denominator; splitting does not change means or ranks', () => {
  const rows=[row(4,10),row(6,90),{units:2,result:{status:'unavailable',reason:'origin_unresolved',recordedCandidateScore:null}}];
  const a=aggregatePopulation(rows); assert.equal(a.apartments,12);
  assert.equal(a.lower,580/12); assert.equal(a.upper,100);
  assert.equal(a.recordedCandidateMean,58); assert.equal(a.includedApartments,10); assert.equal(a.excludedApartments,2);
  assert.equal(a.routeCounts.unresolved_origin,2);
  const split=[row(1,10),row(3,10),...rows.slice(1)];
  assert.deepEqual(aggregatePopulation(split),a);
  const ref=rr=>buildWeightedReference(rr,{referenceId:'split'}).percentile(90);
  assert.equal(ref(split),ref(rows));
  for (const [status, expected] of [['invalid','invalid'],['pending','pending'],['unavailable','unavailable']]) {
    const mixed=[...rows,{units:2,result:{status}}], result=aggregatePopulation(mixed);
    assert.equal(result.status,expected); assert.equal(result.recordedCandidateMean,null);
    assert.equal(buildWeightedReference(mixed,{referenceId:'p'}).percentile(10),null);
  }
});

test('reweighting shares observations while stale certificates, curve parameters and pending profiles cannot reuse a result', () => {
  const observation = obs(), observations = {library: observation};
  const p = half => prepareProfile({profileId: 'request', weights: {library: 1}, halfDistanceM: {library: half}});
  const scope = {originResolved: true, originId: context.originId, originPoint: context.point, measurementId: 'edition'};
  const cached = {library: prepareComponentEvidence(observation,500,'smooth','library',scope)};
  const fast = scoreBuilding(p(500),observations,scope,cached,false), detailed = scoreBuilding(p(500),observations,scope);
  assert.deepEqual(fast,{...detailed,categoryContributions:[]});
  assert.equal(scoreBuilding(p(250),observations,scope,cached).lower,6.25);
  assert.equal(scoreBuilding(p(500),observations,{...scope,originId:'different'},cached).upper,100);
  assert.equal(scoreBuilding(p(500),{library:{routeStatus:'pending'}},scope,cached).status,'pending');
});

test('equivalent weight key order preserves full-precision raw values and tie keys', () => {
  const weights = {bus:2,library:1,pharmacy:3,grocery:5,rail:1};
  const halfDistanceM=Object.fromEntries(Object.keys(weights).map(k=>[k,500]));
  const data=Object.fromEntries(Object.keys(weights).map((k,i)=>[k,{...obs(117 + i*41),coverageCertificate:null}]));
  const run = w=>scoreBuilding(prepareProfile({profileId:'p',weights:w,halfDistanceM}),data,{originResolved:true});
  const reverse=Object.fromEntries(Object.entries(weights).reverse());
  assert.deepEqual(run(reverse),run(weights));
});

test('the regional spatial index supplies a conservative disk, including at the edge and at a boarding coordinate', () => {
  const base = { ...boardingRecord, originId:'pin-fixture' };
  for (const point of [[25480245,6670910], [25471409,6671131], [25491054,6673794], boardingCoordinates[0]]) {
    const smallest = boardingCoordinates.reduce((best,[x,y]) => Math.min(best,Math.hypot(x-point[0],y-point[1])),Infinity);
    const certificate = boardingCertificate({...base,point});
    assert.equal(certificate.radiusM,Math.max(0,Math.floor((smallest-2)*2/3)));
    assert.ok(certificate.radiusM <= smallest);
  }
});
