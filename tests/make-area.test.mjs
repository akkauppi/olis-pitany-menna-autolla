import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project, unproject, corners, interiorPoint, footprintArea } from '../public/atlas/spatial.js';
import { apartmentWeight, makeArea } from '../public/atlas/make-area.js';
import { readBuildings } from '../public/atlas/building-query.js';

test('coordinate transforms match pyproj; interior points avoid courtyards', () => {
  const p = project([24.738, 60.161]);
  assert(Math.abs(p[0] - 25485451.5178891) < 0.001);
  assert(Math.abs(p[1] - 6672039.2713063) < 0.001);
  assert(Math.abs(unproject(p)[0] - 24.738) < 1e-9);
  const rings = [corners([0, 0, 10, 10]), corners([2, 2, 8, 8])];
  assert.equal(footprintArea(rings), 64);
  const [x, y] = interiorPoint(rings);
  assert(x > 0 && x < 10 && y > 0 && y < 10 && !(x >= 2 && x <= 8 && y >= 2 && y <= 8));
});
test('zero counts take precedence; estimates require missing values, residential use and size evidence', () => {
  const rec = { recordedUnits: 0, floorArea: 800, storeys: 2, residentialUse: true };
  assert.deepEqual(apartmentWeight(rec, 200, true, 80), { units: 0, weightSource: 'recorded' });
  rec.recordedUnits = null;
  assert.deepEqual(apartmentWeight(rec, 200, true, 80), { units: 10, weightSource: 'estimated-floor-area' });
  rec.floorArea = 0;
  assert.equal(apartmentWeight(rec, 200, true, 80).units, 5);
  assert.equal(apartmentWeight(rec, 200, false, 80).weightSource, 'missing');
  rec.storeys = null;
  assert.equal(apartmentWeight(rec, 200, true, 80).weightSource, 'missing');
  rec.floorArea = 800;
  rec.residentialUse = false;
  assert.equal(apartmentWeight(rec, 200, true, 80).units, 0);
});
test('complete live assembly assigns grid and footprint weights and creates a repeatable shortlist', async () => {
  const x = 25485500,
    y = 6672000,
    bounds = [x, y, x + 500, y + 500];
  const nodes = [
    [25, 25],
    [200, 180],
    [275, 280],
    [430, 450]
  ].map(([a, b]) => {
    const [lon, lat] = unproject([x + a, y + b]);
    return { lon, lat };
  });
  const records = [
    {
      id: 'b',
      rings: [corners([x + 12, y + 7, x + 41, y + 34])],
      recordedUnits: null,
      storeys: 2,
      floorArea: 900,
      residentialUse: true,
      useCode: '0121'
    }
  ];
  const args = {
    bounds,
    records,
    network: {
      nodes,
      edges: [
        [0, 1],
        [1, 2],
        [2, 3]
      ]
    },
    estimateMissing: true,
    areaPerUnit: 75,
    name: 'Fixture',
    sources: []
  };
  const a = await makeArea(args),
    b = await makeArea(args);
  assert.equal(a.provenance.snapshot, b.provenance.snapshot);
  assert.equal(a.cells.length, 4);
  assert.equal(a.buildings[0].cell, 0);
  assert.equal(a.buildings[0].units, 12);
  assert.equal(a.sites.length, 4);
});
test('truncated WFS tiles subdivide and overlapping source features count only once', async () => {
  let calls = 0;
  const source = async () => ({
    url: 'fixture',
    value: ++calls === 1 ? { atLimit: true } : { atLimit: false, complete: true, buildings: [{ id: 'a' }] }
  });
  const result = await readBuildings([1, 2, 5, 6], {}, source);
  assert.equal(calls, 5);
  assert.equal(result.value.returnedCount, 1);
  assert.equal(result.urls.length, 4);
  await assert.rejects(
    readBuildings([1, 2, 5, 6], {}, async () => ({ value: { complete: false } })),
    /incomplete/
  );
});

test('local calibration uses eligible local buildings, retains point records and honours the fallback', async () => {
  const x = 25485500,
    y = 6672000;
  const nodes = [
    [35, 40],
    [200, 180]
  ].map(([a, b]) => {
    const [lon, lat] = unproject([x + a, y + b]);
    return { lon, lat };
  });
  const makeRecord = (id, units, floorArea) => ({
    id,
    sourcePoint: [x + 35, y + 40],
    rings: [],
    recordedUnits: units,
    floorArea,
    storeys: 2,
    residentialUse: true,
    useCode: '0121'
  });
  const records = [50, 60, 65, 77, 88].map((factor, i) => makeRecord('d' + i, 10, factor * 10));
  records.push(
    makeRecord('target', null, 650),
    makeRecord('trueZero', 0, 800),
    makeRecord('otherUse', null, 300)
  );
  records.at(-1).residentialUse = false;
  const args = {
    bounds: [x, y, x + 500, y + 500],
    network: {
      nodes,
      edges: [
        [0, 1],
        [1, 0]
      ]
    },
    records,
    estimateMissing: true,
    calibrate: true,
    areaPerUnit: 80,
    name: 'Point features',
    sources: []
  };
  const area = await makeArea(args);
  assert.equal(area.provenance.area.effectiveFactor, 65);
  assert.equal(area.provenance.area.donorBuildings, 5);
  assert.equal(area.provenance.area.counts.pointRecords, 8);
  assert.equal(area.buildings.find((b) => b.id === 'target').units, 10);
  assert.equal(area.buildings.find((b) => b.id === 'trueZero').units, 0);
  assert.equal(area.buildings.find((b) => b.id === 'target').footprintM2, null);
  assert.equal(area.buildings.find((b) => b.id === 'otherUse').weightSource, 'missing');
  const fallback = await makeArea({ ...args, records: records.slice(1) });
  assert.equal(fallback.provenance.area.effectiveFactor, 80);
  assert.equal(fallback.buildings.find((b) => b.id === 'target').units, 8);
});
