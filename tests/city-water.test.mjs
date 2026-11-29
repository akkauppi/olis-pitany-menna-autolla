import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { waterGeometry } from '../public/atlas/city-water.js';
import { recreationPois } from '../public/walks/recreation.js';

test('shore distance uses ring segments, island holes and the specified eligible waterbody', () => {
  const outer = [0, 0, 10000, 0, 10000, 10000, 0, 10000];
  const hole = [4000, 4000, 6000, 4000, 6000, 6000, 4000, 6000];
  const water = waterGeometry({
    schema: 'espoo-water/v1',
    crs: 'EPSG:3879',
    extent: [0, 0, 1000, 1000],
    unitsPerMetre: 10,
    reviewedLakes: { A: 'lake-A' },
    polygons: [
      { kind: 'sea', rings: [outer, hole] },
      { kind: 'lake', lakeCode: 'lake-A', rings: [[4100, 4100, 4200, 4100, 4200, 4200, 4100, 4200]] },
    ],
  });
  assert.equal(water.shoreGap([450, 500], 'sea'), 50);
  assert.equal(water.shoreGap([500, 500], 'lake', 'B'), null);
  assert.equal(water.shoreGap([415, 425], 'lake', 'A'), 5);
  assert.equal(water.shoreGap([0, 500], 'sea'), null);
});

test('the published geometry includes mapped islands and the shore of each reviewed lake', () => {
  const data = JSON.parse(
    gunzipSync(readFileSync(new URL('../public/atlas/city-water.json.gz', import.meta.url))),
  );
  const lakeIds = new Set(data.polygons.filter((p) => p.kind === 'lake').map((p) => p.lakeCode));
  for (const code of Object.values(data.reviewedLakes)) assert.ok(lakeIds.has(code));
  assert.ok(data.polygons.some((p) => p.kind === 'sea' && p.rings.length > 1));
  const water = waterGeometry(data);
  const beach = recreationPois.find((p) => p.id === 'recreation/oittaaBeach');
  const gaps = beach.accessPoints.map((point) => water.shoreGap(point, 'lake', 'Bodominjärvi'));
  assert.ok(gaps.some((gap) => Number.isFinite(gap) && gap < 30));
  assert.equal(water.shoreGap(beach.point, 'sea'), null);
});
