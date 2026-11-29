import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { scoreTolerance } from '../scripts/joint-weights.mjs';

const file = name => readFileSync(new URL('../docs/validation/sensitivity/'+name,import.meta.url),'utf8');
const json = name => JSON.parse(file(name));
const csv = name => parse(file(name),{columns:true});
const close = (a,b) => assert.ok(Math.abs(a-b) <= scoreTolerance, a+' differs from '+b);

test('frozen joint table extrema are attained by published district results, with full population accounting', () => {
  const manifest = json('manifest.json'), rows = csv('districts.csv');
  const pairs = csv('district-pairs-joint.csv'), corners = csv('district-corners.csv');
  const coverage = json('scenario-coverage.json'), city = coverage[0];
  assert.equal(rows.reduce((s,r)=>s+Number(r.apartments),0),city.apartments);
  const findCorner = new Map(corners.map(r=>[r.districtId+'/'+r.raw,Number(r.meanLower)]));
  for (const p of pairs) {
    assert.ok(Number(p.districtAId)<Number(p.districtBId));
    for (const key of ['minimum','maximum']) {
      const raw = p[key+'Raw'];
      close(Number(p[key]),findCorner.get(p.districtAId+'/'+raw)-findCorner.get(p.districtBId+'/'+raw));
    }
  }
  for (const s of coverage) {
    const statuses = Object.values(s.counts);
    assert.equal(statuses.reduce((n,c)=>n+c.apartments,0),city.apartments);
    assert.equal(statuses.reduce((n,c)=>n+c.buildings,0),city.buildings);
    close(Object.values(s.effectiveWeightPercent).reduce((n,c)=>n+c,0),100);
    assert.equal(s.excludedFromCompleteRouteMeanApartments+s.counts.complete.apartments,city.apartments);
    assert.ok(s.fullStockMeanLower <= s.fullStockMeanUpper);
  }
  const park = coverage.find(s=>s.id==='park_5');
  close(park.effectiveWeightPercent.park,100*5/17);
  const summary = json('joint-summary.json');
  assert.equal(rows.filter(r=>r.matchStatus==='no_adequate_peer').length,summary.peerDiagnostics.unmatched);
  const example = json('building-comparison.json');
  close(Math.abs(example.samples[0].recordedCandidateScore-example.samples[1].recordedCandidateScore),
    summary.legacyReference.largest.gap);
  if (manifest.data.housing === 'espoo-homes-008bafd6247233f5' && manifest.benchmark.profileId === 'espoo_everyday_v1' &&
      manifest.data.services === '8a69ef31fdcd9fabcedb5138c8443e171c964dac2786e2fcaad8d8337ee0700a' &&
      manifest.data.publicAtlasSha256['districts.json'] === '8cb0a2a9617b025c1c1dfa43c632f47f287918d06ffb9ff4268bae1aa010a5c2') {
    assert.equal(city.counts.complete.apartments,161117); assert.equal(city.counts.partial.apartments,215);
    assert.equal(city.counts.resolvedNoRoute.apartments,3747); assert.equal(city.counts.unresolvedOrigin.apartments,6);
    assert.equal(pairs.length,741); assert.equal(corners.length,39*32);
    assert.equal(summary.slices.all.classification.reversible,91);
    assert.equal(summary.slices.all.all20OatStrictButJointNonStrict,45);
    assert.equal(summary.surviving50m,580); assert.equal(summary.reversalsAlignedLinear,60);
    const nearTie = pairs.find(p=>p.districtA==='Espoon keskus'&&p.districtB==='Karakallio');
    close(Number(nearTie.baselineGap),.002839250213);
    assert.equal(nearTie.classification,'reversible');
  }
});
