import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildCityRouting, packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { project, unproject } from '../public/atlas/spatial.js';

const sites = packCitySites([
  { id: 'west', point: [0, 1] },
  { id: 'middle', point: [10, 1] },
  { id: 'east', point: [20, 1] }
]);
const homes = packCityHomes([
  { node: 0, connectorMm: 2000, units: 5 },
  { node: 1, connectorMm: 2000, units: 7 },
  { node: 2, connectorMm: 0, units: 3 },
  { node: 3, connectorMm: 0, units: 11 },
  { node: -1, connectorMm: null, units: 99 }
]);
const positions = [
  [0, 0],
  [10, 0],
  [20, 0],
  [0, 100]
];
const city = buildCityRouting({
  xy: Int32Array.from(positions.flat(), (x) => x * 1000),
  origin: [0, 0],
  offsets: Uint32Array.from([0, 0, 1, 2, 2]),
  from: Uint32Array.from([0, 1]),
  length: Uint32Array.from([10000, 10000]),
  snap([x, y]) {
    const ds = positions.map(([a, b]) => Math.round(1000 * Math.hypot(x - a, y - b)));
    const connectorMm = Math.min(...ds);
    return connectorMm > 250000
      ? { node: -1, connectorMm: null }
      : { node: ds.indexOf(connectorMm), connectorMm };
  }
});

test('site union, unique and marginal apartment counts include both connectors and one-ways', () => {
  const ranked = city.catchments(homes, sites, 13, ['middle', 'east'], 'middle');
  assert.deepEqual(ranked, {
    counts: [5, 12, 10],
    additional: [0, 5, 3],
    union: 15,
    reachable: Int32Array.from([0, 1])
  });
  assert.deepEqual(city.catchments(homes, sites, 13, ['west']).additional, [5, 7, 10]);
  assert.deepEqual(city.catchments(homes, sites, 12.999).counts, [5, 7, 3]);
  assert.deepEqual(city.catchments(homes, sites, 0).reachable, new Int32Array());
  assert.deepEqual(city.catchments(homes, packCitySites([]), 1500), {
    counts: [],
    additional: [],
    union: 0,
    reachable: new Int32Array()
  });
});

test('forward point access, custom home distances and paths respect the direction of travel', () => {
  assert.deepEqual(
    city.access([10, -2], sites).map((r) => r.distanceMm),
    [null, 3000, 13000]
  );
  assert.deepEqual(city.access([10, -2], sites, true)[2], {
    id: 'east',
    distanceMm: 13000,
    points: [
      [10, -2],
      [10, 0],
      [20, 0],
      [20, 1]
    ]
  });
  assert.deepEqual(city.access([1000, 1000], sites, true)[0], { id: 'west', distanceMm: null, points: [] });
  const custom = packCitySites([
    { id: 'east1', point: [20, 1] },
    { id: 'east2', point: [20, -1] },
    { id: 'west', point: [0, 1] }
  ]);
  assert.deepEqual([...city.customDistances(homes, custom).distances], [3000, 13000, 1000, -1, -1]);
  assert.deepEqual([...city.customDistances(homes, custom).nearest], [2, 0, 0, -1, -1]);
  assert.deepEqual([...city.customDistances(homes, packCitySites([])).distances], [-1, -1, -1, -1, -1]);
});

test('each segment of both Espoo route polylines reproduces independently audited workplace lengths', () => {
  const bytes = gunzipSync(readFileSync(new URL('../public/atlas/espoo-walk.bin.gz', import.meta.url)));
  const graph = openWorkplaceGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const data = JSON.parse(readFileSync(new URL('../public/atlas/geography.json', import.meta.url)));
  const home = data.buildings.find((b) => b.id === 'B-009b4fe43e50');
  const xy = home.point.map((v, i) => v + data.origin[i]);
  const origin = project(unproject(xy, data.provenance.crs), 'EPSG:3879');
  const destinations = [
    [24.657864, 60.203636],
    [24.739182, 60.306084]
  ].map((p, id) => ({ id, point: project(p, 'EPSG:3879') }));
  const paths = graph.city.access(origin, packCitySites(destinations), true);
  assert.deepEqual(
    paths.map((p) => p.distanceMm),
    [9863079, 17021569]
  );
  for (const path of paths) {
    assert(path.points.length > 100);
    assert.deepEqual(path.points[0], origin);
    assert.deepEqual(path.points.at(-1), destinations[path.id].point);
    let length = 0;
    for (let i = 1; i < path.points.length; i++) {
      const [x, y] = path.points[i - 1],
        [u, v] = path.points[i];
      length += Math.round(1000 * Math.hypot(x - u, y - v));
    }
    assert.equal(length, path.distanceMm);
  }
});

test('citywide 500 m union agrees with the housing archive for every service category', async () => {
  const { decodeCityHomes, CITY_CATEGORIES } = await import('../public/walks/city-data.js');
  function unpack(name) {
    const bytes = gunzipSync(readFileSync(new URL('../public/atlas/' + name, import.meta.url)));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  const graph = openWorkplaceGraph(unpack('espoo-walk.bin.gz'));
  const { homes, metadata } = decodeCityHomes(unpack('city-homes.bin.gz'));
  const houses = packCityHomes(homes);
  const { services } = JSON.parse(
    readFileSync(new URL('../public/atlas/espoo-services.json', import.meta.url))
  );
  const sites = packCitySites(
    services.map((s) => ({ id: s.id, point: project([s.lon, s.lat], 'EPSG:3879') }))
  );
  const metro = packCitySites(services.filter(s => s.stationId === 'station/metro/Aalto-yliopisto')
    .map(s => ({ id: s.id, point: project([s.lon, s.lat]) })));
  const station = graph.city.catchments(houses, metro, 750, metro.ids);
  assert.deepEqual(station.counts, [421, 98]);
  assert.equal(station.union, 500);
  for (const [g, category] of CITY_CATEGORIES.entries()) {
    const subset = services.filter(
      (s) =>
        s.schoolLevels?.includes(category) || s.category === category ||
        (category === 'grocery' && ['convenience', 'supermarket'].includes(s.category))
    );
    const answer = graph.city.catchments(
      houses,
      sites,
      500,
      subset.map((s) => s.id)
    );
    assert.equal(answer.union, metadata.reachedUnits500m[g], category);
  }
});

test('Tapiola routes distinguish the public library entrance, the Kulttuuriaukio bus stop and the metro', () => {
  const dir = new URL('../public/atlas/', import.meta.url);
  const raw = gunzipSync(readFileSync(new URL('espoo-walk.bin.gz', dir)));
  const graph = openWorkplaceGraph(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const { services } = JSON.parse(readFileSync(new URL('espoo-services.json', dir)));
  const libraries = services.filter((s) => s.category === 'library');
  assert(libraries.every((s) => s.source === 'servicemap'));
  assert.equal(libraries.find((s) => s.id === 'servicemap/15311').pointSource, 'main-entrance');
  assert(libraries.some((s) => s.name === 'Otaniemen kirjasto'));
  assert(!libraries.some((s) => /Harald Herlin|lukio/i.test(s.name)));
  const stop = services.find((s) => s.ref === 'E2002');
  assert.equal(stop.name, 'Kulttuuriaukio');
  assert.equal(stop.category, 'bus');
  const origin = project([stop.lon, stop.lat]);
  for (const [category, check] of [
    ['library', (s) => s.name === 'Tapiolan kirjasto'],
    ['rail', (s) => s.mode === 'metro' && s.name === 'Tapiola' && s.pointSource === 'entrance']
  ]) {
    const sites = services.filter((s) => s.category === category);
    const packed = packCitySites(sites.map((s) => ({ id: s.id, point: project([s.lon, s.lat]) })));
    const nearest = graph.city
      .access(origin, packed)
      .filter((r) => Number.isFinite(r.distanceMm))
      .sort((a, b) => a.distanceMm - b.distanceMm)[0];
    assert(nearest.distanceMm < 1000000);
    assert(check(sites.find((s) => s.id === nearest.id)));
  }
});

test('grouped forward paths and reverse multi-source distances use the same qualifying entrance, including duplicates', () => {
  // The marker and entrance A are unreachable from the middle of this one-way street.
  const entrances = [[0,1],[20,1],[20,1]];
  const grouped=packCitySites([{id:'station',point:[1000,1000],accessPoints:entrances}]);
  const independent=packCitySites(entrances.map((point,i)=>({id:'door'+i,point})));
  const route=city.access([10,-2],grouped,true)[0];
  assert.equal(route.distanceMm,13000);
  assert.deepEqual(route.points,[[10,-2],[10,0],[20,0],[20,1]]);
  const reverse=city.customDistances(homes,grouped);
  assert.deepEqual([...reverse.distances],[3000,13000,1000,-1,-1]);
  assert.deepEqual([...reverse.nearest],[0,0,0,-1,-1]);
  assert.deepEqual([...reverse.distances],[...city.customDistances(homes,independent).distances]);
  assert.equal(city.catchments(homes,grouped,13,['station']).union,15);
});
