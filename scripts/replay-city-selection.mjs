// Replay the selected row of a v2 public export, or create a frozen building example.
import assert from 'node:assert/strict';
import {scoringBuild} from './scoring-build.mjs';
import {fileURLToPath} from 'node:url';
const code = scoringBuild(fileURLToPath(new URL('../public/',import.meta.url)));
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {decodeCityHomes} from '../public/walks/city-data.js';
import {assessCityHome,cityScenario,replayCitySelection} from '../public/walks/city-access.js';
import {EVERYDAY_BENCHMARK} from '../public/walks/access-score.js';
import {benchmarkInputs,evaluateBenchmark} from '../public/walks/benchmark-replay.js';
const [option,id] = process.argv.slice(2);
if (option === '--example') {
  const b = gunzipSync(readFileSync(new URL('../public/atlas/city-homes.bin.gz',import.meta.url)));
  const {homes,metadata}=decodeCityHomes(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  const {services}=JSON.parse(readFileSync(new URL('../public/atlas/espoo-services.json',import.meta.url)));
  const i=homes.findIndex(h=>h.id===(id ?? '101843289C'));
  if (i<0) throw Error('Building absent from housing edition');
  const h=homes[i], state={weights:EVERYDAY_BENCHMARK.weights,recreationWeights:{},workLimit:3000,limit:500,rule:'smooth',
    jobs:[],custom:[],includeCustom:false,shoreActivity:'any'};
  const s=cityScenario(state,metadata);
  const {measurement,preference,referenceId,measurementId,preferenceId}=s;
  const selected={buildingId:h.id,point:h.point,units:h.units,scenario:{measurement,preference,referenceId,measurementId,preferenceId},
    ...assessCityHome(h,i,s,state,{metadata,services}),benchmark:evaluateBenchmark(benchmarkInputs(h,metadata,services))};
  assert.deepEqual(replayCitySelection(selected),selected.result);
  console.log(JSON.stringify({schema:'espoo-city-walkability/v2',code,selected},null,2));
} else {
  if (!option) throw Error('Supply an exported JSON file or --example [building ID]');
  const data=JSON.parse(readFileSync(option));
  if (data.schema!=='espoo-city-walkability/v2' || !data.selected) throw Error('Select a building or pin before exporting a v2 scenario.');
  assert.equal(data.code?.contentId,code.contentId,'Runtime or static inputs differ. Use the recorded source and data editions.');
  const result=replayCitySelection(data.selected);
  assert.deepEqual(result,data.selected.result,'Replayed observations differ from exported result');
  console.log(JSON.stringify({buildingId:data.selected.buildingId,score:result.score,recorded:result.recordedCandidateScore,
    lower:result.lower,upper:result.upper,status:result.status,matched:true},null,2));
}
