import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { recreationDistances, recreationSites, reviewedDestinations, watersideSection } from '../public/walks/recreation.js';
import { recreationGraph } from '../public/walks/recreation-vertices.js';
import { schoolWeights } from '../public/atlas/service-score.js';

function snapshot(name) {
  const bytes = gunzipSync(readFileSync(new URL('../public/atlas/' + name + '.bin.gz', import.meta.url)));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

test('reviewed recreation walks end on their exact graph vertices and respect disconnected homes', () => {
  const graph = openWorkplaceGraph(snapshot('espoo-walk'));
  const { homes, metadata } = decodeCityHomes(snapshot('city-homes'));
  assert.equal(graph.metadata.version, recreationGraph);
  assert.equal(metadata.graphVersion, recreationGraph);
  const examples = [['1600549735', '102396461M', 66370], ['14107654439', '101843289C', 559678], ['247465522', '100211931X', 180719]];
  for (const site of recreationSites) assert.deepEqual(graph.snap(site.point), { node: site.node, connectorMm: 0 });
  for (const [node, id, distance] of examples) {
    const site = recreationSites.find(s => s.id === node);
    const h = homes.find(h => h.id === id);
    assert.equal(graph.city.access(h.point, packCitySites([site]), false, h)[0].distanceMm, distance);
  }
  const samples = packCitySites(recreationSites);
  for (const place of ['otsolahti', 'oittaaPath', 'koukkuniemi']) {
    const ends = recreationSites.filter(s => s.place === place);
    assert(ends.length > 2);
    for (const s of [ends[0], ends.at(-1)]) {
      const results = recreationDistances(graph.city.access(s.point, samples));
      assert.equal(results.find(p => p.id === place).distanceMm, 0);
    }
  }
  const origin = homes.find(h => h.id === '101843289C');
  const results = recreationDistances(graph.city.access(origin.point, samples, false, origin));
  for (const [activity, node, mm] of [
    ['any', '433339359', 512243], ['path', '433339359', 512243], ['bathing', '2925789151', 549401]
  ]) {
    const [park] = reviewedDestinations(results, 'park', activity);
    assert.equal(park.id, 'oittaaPark');
    assert.equal(park.endpoint.id, '2999936739');
    assert.equal(park.distanceMm, 570943);
    const [place] = reviewedDestinations(results, 'lake', activity);
    assert.equal(place.endpoint.id, node);
    assert.equal(place.distanceMm, mm);
    const [route] = graph.city.access(origin.point, packCitySites([place.endpoint]), true, { ...origin, points: origin.access?.points ?? [origin.point] });
    assert.equal(route.distanceMm, mm);
    assert.deepEqual(route.points.at(-1), place.endpoint.point);
  }
  assert.deepEqual(reviewedDestinations(results, 'park', 'path'), reviewedDestinations(results, 'park', 'bathing'));
  for (const section of ['otsolahtiWest', 'otsolahtiEast']) {
    const start = recreationSites.find(s => s.section === section);
    const [park] = reviewedDestinations(recreationDistances(graph.city.access(start.point, samples)), 'sea', 'path');
    assert.equal(park.id, 'otsolahti');
    assert.deepEqual(watersideSection(park), recreationSites.filter(s => s.section === section).map(s => s.point));
  }
  assert.deepEqual(recreationDistances([]).find(p => p.id === 'otsolahti').categories, ['sea', 'park']);
  assert(recreationDistances([]).every(p => p.distanceMm === null));
  for (const section of ['mellstenSand', 'mellsten', 'oittaaPier']) {
    const start = recreationSites.find(s => s.section === section);
    const category = section === 'oittaaPier' ? 'lake' : 'sea';
    const [result] = reviewedDestinations(recreationDistances(graph.city.access(start.point, samples)), category, 'bathing');
    assert.equal(result.distanceMm, 0);
    assert.equal(result.endpoint.id, start.id);
    assert.match(result.name, section === 'mellstenSand' ? /beach access/ : /pier entrance/);
  }
  const origins = packCityHomes(homes);
  function coveredApartments(ids) {
    const endpoints = recreationSites.filter(s => ids.includes(s.section)).map(s => s.id);
    return graph.city.catchments(origins, samples, 500, endpoints).union;
  }
  assert.equal(coveredApartments(['mellsten', 'oittaaPier']), 59);
  assert.equal(coveredApartments(['mellsten', 'oittaaPier', 'oittaaPath', 'koukkuniemi', 'otsolahtiWest', 'otsolahtiEast']), 852);
  const h = homes.find(h => h.id === '101119332X');
  assert.equal(graph.city.access(h.point, packCitySites([recreationSites.find(s => s.id === '14107654439')]), false, h)[0].distanceMm, null);
});

test('school stages share one budget when equal, unequal or switched off', () => {
  assert.deepEqual(Object.values(schoolWeights(5)), [5/3, 5/3, 5/3]);
  assert.deepEqual(Object.values(schoolWeights(5, [3, 2, 0])), [3, 2, 0]);
  assert.deepEqual(Object.values(schoolWeights(0, [3, 2, 0])), [0, 0, 0]);
});
