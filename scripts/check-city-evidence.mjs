// End-to-end public Espoo checks. Serve the checkout itself so the router response
// can be held pending deterministically. The same gate also works without network access.
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {scoringBuild} from './scoring-build.mjs';
import {chromium} from 'playwright';
import {createServer} from '../server.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const out=resolve(process.argv[2] ?? join(root,'docs/validation/public/visual'));
await mkdir(out,{recursive:true});
const server=createServer(), serve=server.listeners('request')[0];
let hold=true, release;
const gate=new Promise(r=>release=r);
server.removeListener('request',serve);
server.on('request',async(req,res)=>{
  if(hold && req.url.includes('espoo-walk.bin.gz')) await gate;
  serve(req,res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({timeout:90000});
const runtime = scoringBuild(join(root, 'public'));
const supportPaths = ['scripts/check-city-evidence.mjs', 'scripts/scoring-build.mjs',
  'scripts/replay-city-selection.mjs', 'server.mjs', 'atlas-relay.mjs', 'package.json', 'package-lock.json'];
const supportHashes = Object.fromEntries(await Promise.all(supportPaths.map(async path => [
  path, createHash('sha256').update(await readFile(join(root,path))).digest('hex')
])));
const report = {
  manifest: {runtime, supportHashes, dirtySupport: execFileSync('git',
    ['status', '--porcelain=v1', '--untracked-files=all', '--', ...supportPaths], {cwd:root, encoding:'utf8'}).trimEnd().split('\n').filter(Boolean),
    node:process.version, chromium:browser.version(), language:'en-US', cohort:'All registered city apartments',
    metric:'Supported interval for all stock, mapped-candidate score for complete routes and apartment-weighted midrank within that conditional reference.',
    perturbation:'Deliberately delay graph response, activate park importance 5, remove it and change grocery importance from 5 to 2.',
    seed:null, tolerancePoints:1e-8, tiePolicy:'Exact finite scores at calculation precision',
    benchmark:'espoo_everyday_v1'
  },
  checks:[]
};
const f=new Intl.NumberFormat('en-US',{maximumFractionDigits:1});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' differs from '+b);
const withText=(page,selector,value)=>page.waitForFunction(([s,v])=>document.querySelector(s)?.textContent.includes(v),[selector,value],{timeout:120000});
const img=(p,name)=>p.screenshot({path:join(out,name+'.png'),animations:'disabled'});
try {
  const page=await browser.newPage({viewport:{width:1330,height:900},locale:'en-US',acceptDownloads:true});
  page.setDefaultTimeout(120000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  // Recreate an existing legacy profile whose relative mode meant a median transform.
  await page.addInitScript(()=>{
    if(!localStorage.getItem('migrated-test')){
      localStorage.setItem('espoo-walk-preferences-v1',JSON.stringify({colourMode:'relative',profile:'everyday',rule:'threshold'}));
      localStorage.setItem('migrated-test','true');
    }
  });
  await page.goto(url+'/?building=101843289C&lang=en',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-ready="true"]');
  assert.equal(await page.inputValue('#colour-mode'),'fixed');
  assert.equal(await page.inputValue('#rule'),'smooth');
  const headline=()=>page.locator('#summary-score').textContent();
  const baseline=await headline();
  assert.match(baseline,/Mapped walking access/);
  await page.locator('#calculation summary').click();
  const benchmark=await page.locator('#benchmark-preview').textContent();
  assert.match(benchmark,/espoo_everyday_v1/);
  const activeWeight=async(key,value)=>{
    await page.selectOption('#calc-category',key);
    await page.selectOption('#calc-importance',String(value));
  };
  await activeWeight('park',5);
  await withText(page,'#calc-total','Calculating');
  assert.equal(await page.locator('#export-score').isDisabled(),true);
  await page.locator('#calc-total').scrollIntoViewIfNeeded();
  await img(page,'desktop-pending');
  // A pending park calculation must lose authority as soon as the preference is removed.
  await activeWeight('park',0);
  await activeWeight('grocery',2);
  await withText(page,'#calc-rows','22.2%');
  hold=false;release();
  await page.waitForSelector('#route-choices .route-choice',{state:'attached'});
  await page.waitForFunction(()=>document.querySelector('#export-score').disabled===false && !document.querySelector('#calc-rows').textContent.includes('Calculating'));
  assert.equal(await page.locator('#benchmark-preview').textContent(),benchmark);
  report.checks.push('Legacy settings migrate to fixed/smooth; a pending route blocks export and its late result respects the latest weights.');
  await page.locator('#district-access summary').click();
  await page.selectOption('#compare-district',{label:'Karakallio'});
  await withText(page,'#district-comparison-text','Karakallio');
  const dlPromise=page.waitForEvent('download');
  await page.click('#export-score');
  const dl=await dlPromise;
  assert.equal(await dl.failure(),null);
  const path=await dl.path();
  const exported=JSON.parse(await readFile(path,'utf8'));
  assert.equal(exported.schema,'espoo-city-walkability/v2');
  assert.equal(exported.code.contentId, runtime.contentId, 'Public export must identify the exact loaded runtime');
  assert.deepEqual(scoringBuild(join(root,'public')).sha256, runtime.sha256, 'Source changed during the browser check');
  const {selected,reference,areaScore,homes}=exported, r=selected.result;
  assert.equal(selected.buildingId,'101843289C');
  assert.equal(selected.scenario.preference.weights.grocery,2);
  assert.equal(selected.scenario.preference.weights.park,0);
  close(selected.scenario.preference.normalizedWeights.grocery,2/9);
  close(Object.values(selected.scenario.preference.normalizedWeights).reduce((sum,p)=>sum+p,0),1);
  report.manifest.measurement = selected.scenario.measurement;
  report.manifest.preference = selected.scenario.preference;
  report.manifest.referencePolicy = reference.policy;
  // Check the displayed district summaries against the two records in the same download.
  const currentDistrict = await page.locator('#city-district option:checked').innerText();
  assert.deepEqual(exported.selectedDistricts.map(d=>d.name).sort(),[currentDistrict,'Karakallio'].sort());
  const renderedDistricts = await page.locator('#district-comparison-text').innerText();
  for (const d of exported.selectedDistricts) {
    assert.ok(renderedDistricts.includes(f.format(d.apartments)+' registered apartments'));
    const {median,p10,p90} = d.apartmentWeightedLowerBound;
    assert.ok(renderedDistricts.includes(f.format(median)+' ('+f.format(p10)+'–'+f.format(p90)+')'));
  }
  assert.deepEqual(selected.scenario,exported.scenario);
  assert.equal(reference.referenceId,selected.scenario.referenceId);
  const replay=JSON.parse(execFileSync(process.execPath,[join(root,'scripts/replay-city-selection.mjs'),path],{maxBuffer:1024*1024}));
  assert.equal(replay.matched,true); close(replay.recorded,r.recordedCandidateScore);
  close(r.categoryContributions.reduce((s,c)=>s+c.contributionLower,0),r.lower);
  close(r.categoryContributions.reduce((s,c)=>s+c.contributionUpper,0),r.upper);
  const home=homes.find(h=>h.id===selected.buildingId);
  close(home.access.recordedCandidateScore,r.recordedCandidateScore);
  await withText(page,'#summary-score',f.format(r.recordedCandidateScore)+' / 100');
  await withText(page,'#calc-total',f.format(r.lower)+'–'+f.format(r.upper));
  const city=homes.reduce((s,h)=>{
    s.units+=h.units; s.lower+=h.units*(h.access.lower??0); s.upper+=h.units*(h.access.upper??100);
    if(Number.isFinite(h.access.recordedCandidateScore)){
      s.complete+=h.units;
      if(h.access.recordedCandidateScore<r.recordedCandidateScore) s.below+=h.units;
      if(h.access.recordedCandidateScore===r.recordedCandidateScore) s.tied+=h.units;
    }return s;
  },{units:0,complete:0,lower:0,upper:0,below:0,tied:0});
  assert.equal(areaScore.apartments,city.units);assert.equal(reference.apartments,city.complete);
  close(areaScore.lower,city.lower/city.units);close(areaScore.upper,city.upper/city.units);
  assert.equal(exported.cells.reduce((s,c)=>s+c.apartments,0),city.units);
  assert.equal(exported.cells.reduce((s,c)=>s+c.scoredHomes.apartments,0),city.complete);
  for(const c of exported.cells) {
    assert.equal(c.scoredHomes.apartments,c.includedApartments);
    assert.equal(c.scoredHomes.recordedCandidateMean,c.recordedCandidateMean);
  }
  close(exported.cells.reduce((s,c)=>s+c.apartments*c.lower,0)/city.units,areaScore.lower);
  await withText(page,'#area-denominator',f.format(areaScore.lower)+'–'+f.format(areaScore.upper));
  const rank=100*(city.below+.5*city.tied)/city.complete;
  close(rank,home.percentileOfRecordedCandidates);
  await page.selectOption('#colour-mode','relative');
  await withText(page,'#summary-score','percentile¹ · '+f.format(rank));
  await withText(page,'#map-legend',f.format(city.complete)+' / '+f.format(city.units));
  await page.selectOption('#colour-mode','evidence');
  await withText(page,'#summary-score',f.format(r.lower)+'–'+f.format(r.upper));
  report.checks.push('Selected contribution totals, city and cell denominators, complete-route apartment midrank and v2 export replay reconcile.');
  const canvas=page.locator('#score-map canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box=await canvas.boundingBox();
  // Touch the selected home or a neighbouring drawn feature using normal pointer events.
  for (const dx of [0,-5,5,-20,20,-40,40]){
    await canvas.hover({position:{x:box.width/2+dx,y:box.height/2}});
    if (await canvas.getAttribute('title')) break;
  }
  const tooltip=await canvas.getAttribute('title');
  assert.match(tooltip??'',/Possible score range/);
  await page.locator('#score-map').scrollIntoViewIfNeeded();
  await img(page,'desktop-evidence');
  await page.click('#keep-comparison');
  const peer=await page.locator('#home-list option').evaluateAll((options,id)=>options.find(o=>o.value&&o.value!==id&&o.value!=='point')?.value,selected.buildingId);
  assert.ok(peer,'A second nearby home is required');
  await page.selectOption('#home-list',peer);
  await withText(page,'#building-difference',selected.buildingId);
  await withText(page,'#building-difference','Largest lower-bound differences');
  await page.selectOption('#city-district',{label:'Espoon keskus'});
  await page.selectOption('#compare-district',{label:'Karakallio'});
  await withText(page,'#district-comparison-text','Karakallio');
  const districts=await page.locator('#district-comparison-text').textContent();
  assert.match(districts,/median.*10th–90th/i);
  report.layoutDesktop={viewport:[1330,900],tooltip,selectedId:selected.buildingId,range:[r.lower,r.upper],
    referenceApartments:city.complete,totalApartments:city.units,percentile:rank,comparisonDistricts:['Espoon keskus','Karakallio']};
  report.checks.push('Map tooltip, uncertainty legend, building comparison and two-district distribution controls display their labeled metrics.');
  await page.setViewportSize({width:390,height:844});
  await page.goto(url+'/?building=101843289C&lang=en',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('body[data-ready="true"]');
  assert.equal(await page.inputValue('#colour-mode'),'evidence');
  await withText(page,'#summary-score',f.format(r.lower)+'–'+f.format(r.upper));
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.ok(overflow<=2,'Horizontal overflow at 390 px: '+overflow);
  await page.waitForSelector('#route-choices .route-choice', {state:'attached'});
  await page.locator('#score-map canvas').scrollIntoViewIfNeeded();
  await img(page,'narrow-evidence');
  report.layoutNarrow={viewport:[390,844],horizontalOverflow:overflow,display:await headline()};
  report.checks.push('Narrow public view restores the new evidence setting and the latest personal preference.');
  assert.deepEqual(errors,[]);
  assert.deepEqual(scoringBuild(join(root,'public')).sha256, runtime.sha256, 'Runtime edited while narrow screenshot loaded');
  await writeFile(join(out,'checks.json'),JSON.stringify(report,null,2)+'\n');
  console.log(report.checks.join('\n'));
} finally {hold=false;release();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
