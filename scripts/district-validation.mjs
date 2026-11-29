import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVERYDAY_BENCHMARK as benchmark, MODEL_VERSION, normalizedShares } from '../public/walks/access-score.js';
import { benchmarkInputs, evaluateBenchmark } from '../public/walks/benchmark-replay.js';
import { gapClassification, jointGap, scoreTolerance, weightCorners } from './joint-weights.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const keys = Object.keys(benchmark.weights);
const baseRaw = keys.map(k => benchmark.weights[k]);
const box = weightCorners(baseRaw, baseRaw.map(w=>.75*w), baseRaw.map(w=>1.25*w));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const metric = 'apartment_weighted_mean_recorded_evidence_lower_bound';
const caliper = .25, alternativeCaliper = .50;
const chosenPairs = [['Espoon keskus','Karakallio'],['Matinkylä','Niittykumpu'],['Matinkylä','Perusmäki']];
const roundedEqual = (a,b) => Math.abs(a-b) <= scoreTolerance;

// Preserve sufficient statistics by availability pattern. This gives every corner
// and existing scenario a common denominator without 32 extra routing passes.
export function collectCoverage(patterns, home, inputs, obs, result, scenarioScores) {
  const measured = inputs.originResolved ? Object.keys(obs).filter(k => {
    const o = obs[k];
    return o.routeStatus === 'routed' && o.eligibilityVerified === true &&
      Number.isFinite(o.candidateDistanceM) && o.candidateDistanceM >= 0 && o.routeValid !== false;
  }).sort() : [];
  const key = JSON.stringify([inputs.originResolved,measured]);
  if (!patterns.has(key)) patterns.set(key, { measured, resolved: inputs.originResolved,
    apartments: 0, buildings: 0, scoreSums: {}, componentSums: keys.map(()=>0) });
  const p = patterns.get(key);
  p.apartments += home.units; p.buildings++;
  const values = { [benchmark.profileId]: result.lower ?? 0, ...scenarioScores };
  for (const [id, floor] of Object.entries(values)) p.scoreSums[id] = (p.scoreSums[id] ?? 0) + home.units*floor;
  for (const c of result.categoryContributions) {
    p.componentSums[keys.indexOf(c.categoryId)] += home.units*100*c.utilityLower;
  }
}

function configuration(id, weights, distances, curve, shift = 0) {
  const positive = Object.fromEntries(Object.entries(weights).filter(([,w]) => w > 0));
  return { id, rawWeights: positive, normalizedWeights: normalizedShares(positive),
    effectiveWeightPercent: Object.fromEntries(Object.entries(normalizedShares(positive)).map(([k,w])=>[k,100*w])),
    distanceParametersM: Object.fromEntries(Object.keys(positive).map(k => [k, distances[k]])),
    curve, routePerturbationMetres: shift };
}
function scenarioCoverage(config, patterns, corner = null) {
  const active = Object.keys(config.rawWeights);
  const counts = {};
  for (const status of ['complete','partial','resolvedNoRoute','unresolvedOrigin']) counts[status] = { buildings:0, apartments:0 };
  const byCategory = Object.fromEntries(active.map(k => [k,{ buildings:0,apartments:0 }]));
  let apartments = 0, buildings = 0, missingShareSum = 0, lowerSum = 0, completeSum = 0;
  for (const p of patterns.values()) {
    const available = active.filter(k => p.measured.includes(k));
    const status = !p.resolved ? 'unresolvedOrigin' : available.length === active.length ? 'complete' :
      available.length ? 'partial' : 'resolvedNoRoute';
    counts[status].apartments += p.apartments; counts[status].buildings += p.buildings;
    for (const k of available) { byCategory[k].apartments += p.apartments; byCategory[k].buildings += p.buildings; }
    apartments += p.apartments; buildings += p.buildings;
    missingShareSum += p.apartments * active.filter(k => !available.includes(k)).reduce((s,k) => s + config.normalizedWeights[k],0);
    const sum = corner ? p.componentSums.reduce((s,v,i) => s + v*corner.normalized[i],0) : p.scoreSums[config.id];
    lowerSum += sum;
    if (status === 'complete') completeSum += sum;
  }
  return { ...config, apartments, buildings, counts, byCategory, apartmentWeightedMissingActiveWeightShare:missingShareSum/apartments,
    metric, fullStockMeanLower:lowerSum/apartments, fullStockMeanUpper:100, completeRouteRecordedCandidateMean:counts.complete.apartments ? completeSum/counts.complete.apartments : null,
    excludedFromCompleteRouteMeanApartments:apartments-counts.complete.apartments };
}

function csv(out, name, rows) {
  const fields = Object.keys(rows[0]);
  function quote(value) {
    const s = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
    return '"' + s.replaceAll('"','""') + '"';
  }
  writeFileSync(join(out,name), [fields.join(','), ...rows.map(row => fields.map(k=>quote(row[k])).join(','))].join('\n')+'\n');
}
function writeJson(out,name,contents) {
  writeFileSync(join(out,name),JSON.stringify(contents,null,2)+'\n');
}
// min gap > t iff min sum(w * (D-t)) > 0, since every denominator is positive.
// Maximizing this signed numerator gives the complementary sign check. These
// analytical checks certify direction only; the reported magnitudes come from corners.
function checkGap(result, difference) {
  for (const threshold of [-scoreTolerance, scoreTolerance]) {
    const smallest = difference.reduce((sum,d,i) => sum + baseRaw[i] * (d < threshold ? 1.25 : .75) * (d-threshold),0);
    const largest = difference.reduce((sum,d,i) => sum + baseRaw[i] * (d < threshold ? .75 : 1.25) * (d-threshold),0);
    assert.equal(smallest > 0, result.minimum > threshold);
    assert.equal(largest < 0, result.maximum < threshold);
  }
  for (const factors of [[.8,.92,1.04,1.12,1.2],[1.18,1.07,.97,.82,1.01]]) {
    const raw = factors.map((f,i)=>f*baseRaw[i]);
    const gap = raw.reduce((sum,w,i)=>sum+w*difference[i],0) / raw.reduce((sum,w)=>sum+w,0);
    assert.ok(gap >= result.minimum-scoreTolerance && gap <= result.maximum+scoreTolerance);
  }
}

function typeSummary(pairs) {
  const sorted = [...pairs].sort((a,b)=>a.absoluteBaselineGap-b.absoluteBaselineGap);
  const middle = Math.floor(sorted.length/2);
  const med = !sorted.length ? null : sorted.length%2 ? sorted[middle].absoluteBaselineGap :
    (sorted[middle-1].absoluteBaselineGap + sorted[middle].absoluteBaselineGap)/2;
  const types = {};
  for (const p of pairs) types[p.classification] = (types[p.classification] ?? 0)+1;
  return { pairs:pairs.length, classification:types, medianAbsoluteBaselineGap:med,
    minimumJointGap:pairs.length ? Math.min(...pairs.map(p=>p.minimum)) : null,
    maximumJointGap:pairs.length ? Math.max(...pairs.map(p=>p.maximum)) : null,
    weightOatStrictButJointNonStrict:pairs.filter(p=>p.weightOatStrictButJointNonStrict).length,
    all20OatStrictButJointNonStrict:pairs.filter(p=>p.all20OatStrictButJointNonStrict).length };
}
export function auditSources() {
  const entry = 'scripts/audit-district-access.mjs';
  const files = new Map();
  function visit(file) {
    const key = relative(root,file);
    if (files.has(key)) return;
    const source = readFileSync(file,'utf8');
    files.set(key,hash(source));
    for (const m of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s*)['"](\.{1,2}\/[^'"]+\.m?js)['"]/g))
      visit(resolve(dirname(file),m[1]));
  }
  visit(join(root,entry));
  const sorted = [...files.keys()].sort();
  const git = (...args) => execFileSync('git', args, { cwd:root, encoding:'utf8', maxBuffer:10*1024*1024 });
  const baseCommit = git('rev-parse','HEAD').trim();
  const dirty = git('status','--porcelain=v1','--untracked-files=all','--',...sorted).trimEnd().split('\n').filter(Boolean);
  const changes = {};
  for (const line of dirty) {
    const file = line.slice(3);
    changes[file] = readFileSync(join(root,file),'utf8');
  }
  return { source: { baseCommit, dirtyRelevantFiles:dirty, sha256:Object.fromEntries(sorted.map(k=>[k,files.get(k)])) }, changes };
}

export function writeValidation({ out, variants, curves, patterns, rows, eligible, pairs, districts, summary, metadata,
  largest, squaredUnits, codeAtStart, homes, services }) {
  const reference = [metadata.version,summary.districtSha256,'districts_min_500_apartments'].join('/');
  const allRows = new Map(rows.map(r=>[r.district,r]));
  const districtId = new Map(districts.map(d=>[d.name,d.id]));
  const compareId = (a,b) => Number(districtId.get(a))-Number(districtId.get(b));
  const ranked = [...eligible].sort((a,b)=>b.lower-a.lower || compareId(a.district,b.district));
  const positions = new Map(ranked.map((r,i)=>[r.district,i]));
  const densities = eligible.map(r=>Math.log(r.apartmentsPerOccupiedCell));
  const small = eligible.map(r=>r.smallBuildingShare);
  function sd(values) {
    const mean = values.reduce((s,v)=>s+v,0)/values.length;
    return Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/values.length);
  }
  const densitySd = sd(densities), smallSd = sd(small);
  const weights = benchmark.weights;
  const componentPoints = r => keys.map((k,i)=>r['points_'+k]/box.baseline.normalized[i]);
  const newPairs = pairs.map(p => {
    const [a,b] = [allRows.get(p.a),allRows.get(p.b)].sort((x,y)=>compareId(x.district,y.district));
    const aPoints = componentPoints(a), bPoints = componentPoints(b);
    const result = jointGap(aPoints,bPoints,box);
    checkGap(result,aPoints.map((v,i)=>v-bPoints[i]));
    assert.ok(roundedEqual(result.baseline,a.lower-b.lower));
    const weightOat = [...variants.keys()].filter(k=>k.startsWith('weight_')).map(k=>a[k]-b[k]);
    const all20 = [...weightOat,...[...variants.keys()].filter(k=>k.startsWith('half_')).map(k=>a[k]-b[k])];
    const oatClass = gaps => gapClassification(Math.min(result.baseline,...gaps), Math.max(result.baseline,...gaps));
    const strict = cls => cls==='A always higher' || cls==='B always higher';
    const strictJoint = strict(result.classification);
    const selected = chosenPairs.some(pair=>pair.includes(a.district)&&pair.includes(b.district));
    const logDensityZ = (Math.log(a.apartmentsPerOccupiedCell)-Math.log(b.apartmentsPerOccupiedCell))/densitySd;
    const smallBuildingZ = (a.smallBuildingShare-b.smallBuildingShare)/smallSd;
    assert.ok(roundedEqual(p.formDistance,Math.hypot(logDensityZ,smallBuildingZ)));
    return { districtAId:districtId.get(a.district), districtA:a.district, districtBId:districtId.get(b.district), districtB:b.district,
      metric, cohort:reference, model:MODEL_VERSION, benchmark:benchmark.profileId, bounds:'benchmark_raw_times_[0.75,1.25]', tolerancePoints:scoreTolerance,
      baselineGap:result.baseline, absoluteBaselineGap:Math.abs(result.baseline), minimum:result.minimum, maximum:result.maximum,
      minimumRaw:result.minimizingCorner.raw, minimumNormalized:result.minimizingCorner.normalized,
      maximumRaw:result.maximizingCorner.raw, maximumNormalized:result.maximizingCorner.normalized, classification:result.classification,
      weightOatClass:oatClass(weightOat), all20OatClass:oatClass(all20),
      weightOatStrictButJointNonStrict:strict(oatClass(weightOat))&&!strictJoint,
      all20OatStrictButJointNonStrict:strict(oatClass(all20))&&!strictJoint,
      adjacent:Math.abs(positions.get(a.district)-positions.get(b.district))===1, decisionSelected:selected,
      logDensityZ, smallBuildingZ, housingDistance:p.formDistance, legacyNearestPeer:p.nearestPeer,
      peerAtCaliper:p.nearestPeer && p.formDistance <= caliper, peerAtAlternativeCaliper:p.nearestPeer && p.formDistance <= alternativeCaliper };
  }).sort((a,b)=>Number(a.districtAId)-Number(b.districtAId)||Number(a.districtBId)-Number(b.districtBId));
  const housing = rows.filter(r=>r.district!=='Unassigned').map(r => {
    const peer = newPairs.filter(p=>p.districtA===r.district||p.districtB===r.district)
      .sort((a,b)=>a.housingDistance-b.housingDistance || Number(a.districtAId)-Number(b.districtAId) || Number(a.districtBId)-Number(b.districtBId))[0];
    const other = peer && (peer.districtA===r.district ? peer.districtB : peer.districtA);
    const sign = peer?.districtA===r.district ? 1 : -1;
    return { districtId:districtId.get(r.district), name:r.district, buildings:r.buildings, apartments:r.apartments,
      largestBuildingApartmentShare:r.apartments ? largest.get(r.district)/r.apartments:null,
      effectiveWeightedOrigins:r.apartments ? r.apartments**2/squaredUnits.get(r.district):null,
      meanLower:r.lower, meanUpper:r.upper, p10Lower:r.p10Lower, medianLower:r.medianLower, p90Lower:r.p90Lower,
      completeOnlyMean:r.allFiveRoutedOnlyLower, completeApartments:r.allFiveRoutedApartments,
      excludedFromCompleteMean:r.apartments-r.allFiveRoutedApartments,
      nearestDistrict:other??null, nearestHousingDistance:peer?.housingDistance??null,
      logDensityZ:peer ? sign*peer.logDensityZ:null, smallBuildingZ:peer ? sign*peer.smallBuildingZ:null,
      matchStatus:!peer ? 'outside_comparison_cohort':peer.housingDistance<=caliper ? 'matched':'no_adequate_peer',
      acceptablePeer:peer && peer.housingDistance<=caliper ? other:null,
      alternativePeer:peer && peer.housingDistance<=alternativeCaliper ? other:null };
  });
  const fullCoverage = (id,w,h,curve,shift) => scenarioCoverage(configuration(id,w,h,curve,shift),patterns);
  const scenarios = [fullCoverage(benchmark.profileId,weights,benchmark.halfDistanceM,MODEL_VERSION)];
  for (const [id,v] of variants) scenarios.push(fullCoverage(id,v.raw,v.halfDistanceM,MODEL_VERSION,v.shift));
  for (const [id,[rule,distance]] of Object.entries(curves)) {
    const h = Object.fromEntries(keys.map(k=>[k,distance]));
    scenarios.push(fullCoverage(id,weights,h,rule==='threshold'?'indicator_distance_le_cutoff':'max(0,1-distance/cutoff)',0));
  }
  const corners = [];
  for (const [index,corner] of box.corners.entries()) {
    const raw = Object.fromEntries(keys.map((k,i)=>[k,corner.raw[i]]));
    const cfg = configuration('joint_'+index,raw,benchmark.halfDistanceM,MODEL_VERSION);
    scenarios.push(scenarioCoverage(cfg,patterns,corner));
    for (const r of eligible) {
      const points = componentPoints(r);
      corners.push({ districtId:districtId.get(r.district), district:r.district, apartments:r.apartments,
        scenario:cfg.id, raw:corner.raw, normalized:corner.normalized, meanLower:points.reduce((s,p,i)=>s+p*corner.normalized[i],0) });
    }
  }
  const cornerResults = new Map(corners.map(r=>[r.scenario+'/'+r.district,r.meanLower]));
  for (const scenario of scenarios) {
    const valueAt = r => scenario.id===benchmark.profileId ? r.lower :
      cornerResults.get(scenario.id+'/'+r.district) ?? r[scenario.id];
    const means = eligible.map(valueAt);
    assert.ok(means.every(Number.isFinite));
    let reversed = 0, touchesTie = 0, largestGapChange = 0;
    for (const pair of newPairs) {
      const diff = valueAt(allRows.get(pair.districtA)) - valueAt(allRows.get(pair.districtB));
      if (Math.abs(diff) <= scoreTolerance || Math.abs(pair.baselineGap) <= scoreTolerance) touchesTie++;
      else if (Math.sign(diff)!==Math.sign(pair.baselineGap)) reversed++;
      largestGapChange = Math.max(largestGapChange, Math.abs(diff-pair.baselineGap));
    }
    scenario.districtContrasts = { cohort:reference, pairs:newPairs.length, reversed, touchesTie,
      largestAbsoluteGapChange:largestGapChange, minimumMeanLower:Math.min(...means),maximumMeanLower:Math.max(...means) };
  }
  const select = condition => typeSummary(newPairs.filter(condition));
  const slices = { all:typeSummary(newPairs), belowOne:select(p=>p.absoluteBaselineGap<1),
    oneToFiveInclusive:select(p=>p.absoluteBaselineGap>=1 && p.absoluteBaselineGap<=5), aboveFive:select(p=>p.absoluteBaselineGap>5),
    adjacent:select(p=>p.adjacent), decisionSelected:select(p=>p.decisionSelected), housingPeers:select(p=>p.peerAtCaliper),
    legacyHousingPeers:select(p=>p.legacyNearestPeer), alternativeHousingPeers:select(p=>p.peerAtAlternativeCaliper) };
  const peerDiagnostics = { scale:'population SD over comparison districts', logDensitySd:densitySd, smallBuildingShareSd:smallSd,
    caliper, alternativeCaliper, unmatched:housing.filter(r=>r.matchStatus==='no_adequate_peer').length,
    alternativeUnmatched:housing.filter(r=>r.nearestDistrict&&!r.alternativePeer).length };
  for (const s of scenarios) {
    assert.equal(s.apartments,summary.apartments??metadata.units);
    assert.equal(s.buildings,summary.buildings);
    assert.equal(Object.values(s.counts).reduce((n,c)=>n+c.apartments,0),s.apartments);
    assert.equal(Object.values(s.counts).reduce((n,c)=>n+c.buildings,0),s.buildings);
  }
  const benchmarkCoverage = scenarios[0];
  assert.ok(roundedEqual(benchmarkCoverage.fullStockMeanLower,summary.whole.lower));
  assert.ok(roundedEqual(benchmarkCoverage.completeRouteRecordedCandidateMean,summary.whole.allFiveRoutedOnlyLower));
  const selected = newPairs.filter(p=>p.decisionSelected);
  const {source,changes} = codeAtStart;
  assert.deepEqual(auditSources().source.sha256, source.sha256, 'Audit source changed during the run; rerun on a stable checkout');
  mkdirSync(out,{recursive:true});
  csv(out,'district-pairs-joint.csv',newPairs);
  csv(out,'district-corners.csv',corners);
  csv(out,'districts.csv',housing);
  writeJson(out,'scenario-coverage.json',scenarios);
  const example = summary.comparableBuildingRoutes.largest;
  if (example) {
    const samples = example.id.split('/').map(id => {
      const home = homes.find(h=>h.id===id);
      const inputs = benchmarkInputs(home, metadata, services, null), result = evaluateBenchmark(inputs);
      return { id, apartments:home.units, measurementId:inputs.measurementId, observations:inputs.observations,
        activeRoutes:result.categoryContributions.filter(c=>inputs.observations[c.categoryId].routeStatus==='routed').length,
        recordedCandidateScore:result.lower, lower:result.lower, upper:result.upper, contributions:result.categoryContributions };
    });
    const delta = samples[0].contributions.map((c,i)=>({ category:c.categoryId,
      points:c.contributionLower-samples[1].contributions[i].contributionLower })).sort((a,b)=>Math.abs(b.points)-Math.abs(a.points));
    writeJson(out,'building-comparison.json',{ selection:'largest absolute gap among matched cross-district building pairs',
      cohort:summary.comparableBuildingRoutes, preference:benchmark, normalizedWeights:normalizedShares(benchmark.weights),
      weighting:'each matched pair once; buildings can recur', pointsDifferenceOrder:'first building minus second', samples,
      categoryDifferences:delta });
  }
  writeJson(out,'joint-summary.json',{ slices,peerDiagnostics,selected,legacyReference:summary.comparableBuildingRoutes,
    legacyVarianceBetweenShare:summary.betweenShareOfLowerVariance, legacyBaseline:summary.whole,
    categoryOrder:keys,componentMeans:Object.fromEntries(eligible.map(r=>[districtId.get(r.district),componentPoints(r)])),
    surviving50m:newPairs.length-pairs.filter(p=>!p.separatedUnder50mShifts).length,
    reversalsAlignedLinear:pairs.filter(p=>(allRows.get(p.a).linear1000-allRows.get(p.b).linear1000)*p.gap<0).length });
  writeJson(out,'dirty-source.json',changes);
  const files = ['city-homes.bin.gz','espoo-services.json','districts.json','espoo-walk.bin.gz'];
  const outputs = ['district-pairs-joint.csv','district-corners.csv','districts.csv','scenario-coverage.json','joint-summary.json','dirty-source.json'];
  if (example) outputs.push('building-comparison.json');
  writeJson(out,'manifest.json',{ schema:'espoo-district-sensitivity/v1',code:source,node:process.version,
    command:'node scripts/audit-district-access.mjs <output-directory> --validation',
    data: { housing:metadata.version,graph:metadata.graphVersion,services:metadata.serviceVersion,shore:summary.shore,
      publicAtlasSha256:Object.fromEntries(files.map(f=>[f,hash(readFileSync(join(root,'public/atlas',f)))])) },
    model:MODEL_VERSION,benchmark,categoryOrder:keys,normalizedBenchmarkWeights:box.baseline.normalized,cohort:reference,
    fullPopulation:{buildings:summary.buildings,apartments:metadata.units}, comparisonPopulation:{districts:eligible.length,apartments:summary.eligibleApartments},
    measurementPolicy:'uncertified_citywide_coverage_v1', scenarioDefinitions:'scenario-coverage.json',
    weighting:'registered_apartments',metric, perturbations:{weights:'Cartesian product of independent [0.75*w,1.25*w] bounds on five positive raw weights',
      halfDistance:'One-at-a-time endpoint evaluations only',route:'±50 m on recorded routes; lower distance clipped at zero'},
    gapOrientation:'A minus B, A has smaller numeric municipal district ID',toleranceScorePoints:scoreTolerance,
    attainingVectorPolicy:'first numerical extremizer in deterministic lower-first category order',sampleSeed:null,
    sha256:Object.fromEntries(outputs.map(f=>[f,hash(readFileSync(join(out,f)))])) });
}
