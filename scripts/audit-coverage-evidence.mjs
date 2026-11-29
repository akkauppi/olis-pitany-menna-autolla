// node scripts/audit-coverage-evidence.mjs [output-directory]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { EVERYDAY_BENCHMARK, MODEL_VERSION, normalizedShares } from '../public/walks/access-score.js';
import { aggregatePopulation } from '../public/walks/access-population.js';
import { benchmarkInputs, coverageEdition, evaluateBenchmark } from '../public/walks/benchmark-replay.js';
import { boardingRecord } from '../public/walks/coverage-evidence.js';
import { decodeCityHomes } from '../public/walks/city-data.js';

const root = fileURLToPath(new URL('../',import.meta.url));
const out = process.argv[2] ?? join(root,'docs/validation/coverage');
const read = name => readFileSync(join(root,name));
const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const git = args => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trimEnd();
const sources = [
  'package-lock.json','scripts/audit-coverage-evidence.mjs','scripts/prepare-boarding-evidence.mjs','scripts/check-boarding-source.py',
  'scripts/replay-access-score.mjs', 'public/walks/access-population.js','public/walks/access-score.js',
  'public/walks/benchmark-replay.js','public/walks/coverage-evidence.js','public/walks/boarding-evidence-data.js',
  'public/walks/city-data.js','public/walks/housing-integrity.js','public/atlas/service-score.js',
  'public/atlas/service-catalogue.js','public/atlas/model.js','public/atlas/spatial.js','public/vendor/etmerc.js'
];
const sourceDigests = () => Object.fromEntries(sources.map(s=>[s,sha256(read(s))]));
const code = sourceDigests();
const revision = git(['rev-parse','HEAD']);
const dirty = git(['status','--short','--untracked-files=all','--',...sources]).split('\n').filter(Boolean);
const atlas = name => read('public/atlas/'+name);
const raw = gunzipSync(atlas('city-homes.bin.gz'));
const {homes,metadata} = decodeCityHomes(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
const catalogue = JSON.parse(atlas('espoo-services.json'));
assert.equal(catalogue.version,metadata.serviceVersion);
assert.equal(catalogue.graphVersion,metadata.graphVersion);
const manifest = {
  schema:'espoo-coverage-audit/v1', nodeVersion:process.version, revision, dirtyRelevantSources:dirty, sourceContentSha256:code,
  model:MODEL_VERSION, profile:EVERYDAY_BENCHMARK, normalizedWeights:normalizedShares(EVERYDAY_BENCHMARK.weights),
  cohort:metadata.version, graph:metadata.graphVersion, service:metadata.serviceVersion,
  districtSha256:sha256(atlas('districts.json')), shoreEdition:'espoo-shore-access-v1 (zero benchmark weight)',
  inputSha256:Object.fromEntries(['city-homes.bin.gz','espoo-walk.bin.gz','espoo-services.json','districts.json'].map(n=>[n,sha256(atlas(n))])),
  coverageEdition, sourceBoardingRecord:boardingRecord,
  externalComparison: { dataset:'OpenStreetMap Uusimaa PBF; matching public stop codes and names, possible common upstream lineage',
    pbfSha256:catalogue.sourceSha256, routeSampleSha256:sha256(read('docs/validation/routes/route-sample.json')),
    comparisonSha256:sha256(read('docs/validation/coverage/boarding-comparison.json')) },
  weighting:'registered apartments',
  metric:'full-stock apartment-weighted conditional evidence lower and upper; recorded-candidate mean for complete active routes',
  perturbation:'evidence policy only; same distances, candidates, stock, weights and curve',
  toleranceScorePoints:1e-9, comparisonTiePolicy:'no rank computed', seed:null
};
const rows = [], changes = [], beforeRows = [];
for (const h of homes) {
  const baseline = evaluateBenchmark(benchmarkInputs(h,metadata,catalogue.services,null));
  const inputs = benchmarkInputs(h,metadata,catalogue.services);
  const current = evaluateBenchmark(inputs);
  assert.equal(current.lower,baseline.lower);
  assert.equal(current.recordedCandidateScore,baseline.recordedCandidateScore);
  const reduction = (baseline.upper ?? 100) - (current.upper ?? 100);
  assert.ok(reduction >= -1e-9);
  if (reduction > 1e-9) {
    const bus = inputs.observations.bus;
    assert.ok(bus.coverageCertificate.radiusM > 0);
    const c = current.categoryContributions.find(c=>c.categoryId==='bus');
    changes.push([h.id,h.units,h.point[0],h.point[1],c.routeStatus,bus.candidateDistanceM,bus.coverageCertificate.radiusM,
      c.utilityUpper,baseline.upper,current.upper,reduction]);
  }
  // Only building-level means and coverage are needed below.
  delete current.categoryContributions;
  delete baseline.categoryContributions;
  rows.push({units:h.units,result:current});
  beforeRows.push({units:h.units,result:baseline});
}
const summary = {
  before:aggregatePopulation(beforeRows), after:aggregatePopulation(rows),
  narrowedBuildings:changes.length, narrowedApartments:changes.reduce((s,r)=>s+r[1],0),
  unchangedBuildings:homes.length-changes.length, exactNearestBuildings:rows.filter(r=>r.result.score!==null).length,
  newExactNearestBuildings:rows.filter((r,i)=>r.result.score!==null && beforeRows[i].result.score===null).length,
  changedRecordedCandidateScores:0, changedLowerBounds:0,
  unresolvedOriginApartments:rows.reduce((s,r)=>s+(r.result.routeCoverage==='unresolved_origin'?r.units:0),0)
};
summary.unchangedApartments = metadata.units - summary.narrowedApartments;
assert.equal(summary.after.apartments,metadata.units);
assert.equal(summary.after.lower,summary.before.lower);
assert.deepEqual(sourceDigests(),code,'Scoring source changed during run');
mkdirSync(out,{recursive:true});
const header = 'buildingId,apartments,originEastM,originNorthM,busRouteStatus,busCandidateM,certifiedMinimumM,busUpperUtility,previousUpper,newUpper,upperReductionPoints';
const changedFile = gzipSync([header,...changes.map(r=>r.join(','))].join('\n')+'\n');
writeFileSync(join(out,'narrowed-origins.csv.gz'),changedFile);
writeFileSync(join(out,'coverage-summary.json'),JSON.stringify(summary,null,2)+'\n');
const sourceState = Object.fromEntries(sources.filter(s=>dirty.some(line=>line.slice(3)===s)).map(s=>[s,read(s).toString()]));
writeFileSync(join(out,'executed-source.json.gz'),gzipSync(JSON.stringify(sourceState)));
manifest.outputSha256 = { 'narrowed-origins.csv.gz':sha256(changedFile), 'coverage-summary.json':sha256(readFileSync(join(out,'coverage-summary.json'))),
  'executed-source.json.gz':sha256(readFileSync(join(out,'executed-source.json.gz'))) };
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify(summary,null,2));
