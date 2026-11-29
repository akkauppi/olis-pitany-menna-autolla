import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { recreationDistances, recreationSites, reviewedDestinations, watersideSection } from '../public/walks/recreation.js';
import shoreData from '../public/walks/shore-access-data.js';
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
  for (const site of recreationSites) assert.deepEqual(graph.snap(site.finalWalk?.anchor ?? site.point), { node: site.node, connectorMm: 0 });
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
  for (const [id, category, expected] of [
    ['103944623B', 'sea', 112925], ['1014164789', 'sea', 135195],
    ['1027625200', 'sea', 137386]
  ]) {
    const home = homes.find(h => h.id === id);
    const places = recreationDistances(graph.city.access(home.point, samples, false, home));
    const [general] = reviewedDestinations(places, category, 'any');
    assert.equal(general.distanceMm, expected);
    assert.match(general.source, /^https:\/\/www.openstreetmap.org\/way\//);
    assert(reviewedDestinations(places, category, 'bathing')[0].distanceMm > expected);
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

test('shore discovery separates paths, terminal arrivals and excluded private ways', () => {
  const sections = shoreData.places.flatMap(p => p.sections);
  const ways = new Set(sections.map(([way]) => way));
  assert(ways.has(953926411)); // Unnamed pedestrian-designated path in Espoonlahti.
  for (const way of [1356990706, 455084117, 846955889]) assert(!ways.has(way)); // Private ways and a bridge in Westend.
  const access = shoreData.places.find(p => p.sections.some(([way]) => way === 958324009));
  assert.equal(access.activity, 'arrival');
  assert(access.sections.every(([, rows]) => rows.length === 1));
  const lakes = new Set(shoreData.places.filter(p => p.water !== 'sea').map(p => p.water));
  assert.deepEqual([...lakes].sort(), ['Bodominjärvi', 'Hannusjärvi', 'Lippajärvi', 'Nupurinjärvi', 'Nuuksion Pitkäjärvi', 'Pitkäjärvi']);
});

test('school stages share one budget when equal, unequal or switched off', () => {
  assert.deepEqual(Object.values(schoolWeights(5)), [5/3, 5/3, 5/3]);
  assert.deepEqual(Object.values(schoolWeights(5, [3, 2, 0])), [3, 2, 0]);
  assert.deepEqual(Object.values(schoolWeights(0, [3, 2, 0])), [0, 0, 0]);
});

test('published categories reproduce the independent 500 m replay and both destination-only walks', async () => {
  const { recreationPois, recreationPlaces } = await import('../public/walks/recreation.js');
  const { waterGeometry } = await import('../public/atlas/city-water.js');
  const water = waterGeometry(JSON.parse(gunzipSync(readFileSync(new URL('../public/atlas/city-water.json.gz', import.meta.url)))));
  const graph = openWorkplaceGraph(snapshot('espoo-walk'));
  const { homes } = decodeCityHomes(snapshot('city-homes'));
  const origins = packCityHomes(homes);
  assert.equal(recreationPois.filter(p => p.id.startsWith('recreation/shore/')).length, 75);
  for (const [category, venues, expected] of [['park', 319, 130411], ['sea', 11, 1913], ['lake', 12, 943]]) {
    const sites = recreationPois.filter(s => s.recreationCategories.includes(category) && (category === 'park' || s.shoreActivity === 'bathing'));
    assert.equal(sites.length, venues);
    const grouped = packCitySites(sites);
    assert.equal(graph.city.catchments(origins, grouped, 500, sites.map(s => s.id)).union, expected);
    const ids = new Set(sites.flatMap(s => s.accessPointIds));
    const { distances } = graph.city.customDistances(origins, packCitySites(recreationSites.filter(s => ids.has(s.id))));
    assert.equal(homes.reduce((n, h, i) => n + (distances[i] >= 0 && distances[i] <= 500000 ? h.units : 0), 0), expected);
    if (category === 'lake') for (const site of sites) {
      const place = recreationPlaces.find(p => 'recreation/' + p.id === site.id);
      assert.ok(site.accessPoints.every(p => Number.isFinite(water.shoreGap(p, 'lake', place.waterbody, 250, place.lakeCode))), site.name);
    }
  }
  for (const [id, building, expected, estimated] of [['39875', '1010805264', 642744, false], ['39713', '101090006X', 686941, true]]) {
    const site = recreationSites.find(p => p.place === 'beach/' + id);
    const h = homes.find(h => h.id === building);
    const [route] = graph.city.access(h.point, packCitySites([site]), true, { ...h, points: h.access?.points ?? [h.point] });
    assert.equal(route.distanceMm, expected);
    assert.equal(site.finalWalk.estimated, estimated);
    if (estimated) {
      assert.deepEqual(route.points.at(-1), site.finalWalk.anchor);
      assert.deepEqual(route.terminalPoint, site.point);
    } else assert.deepEqual(route.points.slice(-5), site.finalWalk.points.slice(1));
  }
});
