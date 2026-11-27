import test from 'node:test';
import assert from 'node:assert/strict';
import { walkRequests, serviceRequests, parseWalks, parseServices } from '../public/atlas/walk-source.js';

const bbox = [24.7, 60.15, 24.75, 60.18];
const point = (id) => ({ lon: 24.7 + id * 0.0001, lat: 60.16 });
const way = (id, nodes, tags = {}) => ({
  id,
  type: 'way',
  nodes,
  geometry: nodes.map(point),
  tags: { highway: 'footway', ...tags }
});
const pack = (elements) =>
  JSON.stringify({
    osm3s: { timestamp_osm_base: '2026-08-30T12:00:00Z' },
    elements: [...elements, { type: 'count', id: 0, tags: { total: String(elements.length) } }]
  });

test('nearby walks join by shared OSM node ID and obey foot-specific restrictions', () => {
  const graph = parseWalks(
    pack([
      way(10, [1, 2, 3], { oneway: 'yes' }),
      way(20, [2, 4], { 'oneway:foot': 'yes' }),
      way(30, [4, 5], { access: 'private' }),
      way(40, [4, 6], { access: 'private', foot: 'yes', 'oneway:foot': '-1' }),
      way(45, [7, 8], { highway: 'motorway' }),
      way(46, [8, 9], { highway: 'primary' }),
      way(47, [1, 10], { foot: 'use_sidepath' }),
      way(50, [4, 9, 8]),
      { type: 'node', id: 9, tags: { barrier: 'gate', locked: 'yes' } },
      way(60, [4, 11], { highway: 'cycleway', foot: 'designated' }),
      way(69, [1, 15], { foot: 'no', 'foot:forward': 'yes' }),
      way(70, [4, 12], { 'foot:backward': 'no' }),
      way(80, [12, 13], { 'foot:conditional': 'no @ (winter)' })
    ])
  );
  const links = graph.edges.map(([a, b]) => graph.nodes[a].id + '>' + graph.nodes[b].id).sort();
  assert.deepEqual(links, ['1>2', '2>1', '2>3', '3>2', '2>4', '6>4', '4>11', '11>4', '4>12', '1>15'].sort());
  assert.equal(graph.timestamp, '2026-08-30T12:00:00Z');
  const refWay = { id: 11, type: 'way', nodes: [42, 43], tags: { highway: 'path' } };
  const vertices = [42, 43].map((id) => ({ type: 'node', id, ...point(id) }));
  assert.equal(parseWalks(pack([refWay, ...vertices])).edges.length, 2);
  assert.throws(() => parseWalks(pack([refWay, vertices[0]])), /incomplete geometry/);
});

test('source exceptions and incomplete output cannot produce a partial study', () => {
  for (const broken of [
    { remark: 'Query timed out', elements: [] },
    { elements: [] },
    { elements: [{ type: 'count', tags: { total: '27' } }] }
  ]) {
    assert.throws(() => parseWalks(JSON.stringify(broken)), /incomplete/);
    assert.throws(() => parseServices(JSON.stringify(broken)), /incomplete/);
  }
  assert.throws(() => parseWalks(pack([{ ...way(1, [1, 2]), geometry: [] }])), /geometry/);
  assert.deepEqual(parseServices(pack([])).services, []);
});

test('public plaza boundaries connect shared paths while respecting barriers and area restrictions', () => {
  const plaza = { highway: 'pedestrian', area: 'yes' };
  const graph = parseWalks(pack([
    way(1, [1, 2]),
    way(2, [2, 3, 4, 5, 2], plaza),
    way(3, [4, 6]),
    way(4, [2, 7, 8, 2], { ...plaza, access: 'destination' }),
    way(5, [2, 9, 10, 2], { ...plaza, highway: 'service' }),
    way(6, [2, 11, 12, 2], { ...plaza, indoor: 'area' }),
    way(7, [2, 13, 14], plaza),
    way(8, [15, 16, 17, 15], plaza),
    way(9, [3, 18, 19, 3], { ...plaza, 'oneway:foot': 'yes' }),
    { type: 'node', id: 5, tags: { barrier: 'gate', locked: 'yes' } }
  ]));
  const links = graph.edges.map(([a, b]) => graph.nodes[a].id + '>' + graph.nodes[b].id).sort();
  assert.deepEqual(links, [
    '1>2', '2>1', '2>3', '3>2', '3>4', '4>3', '4>6', '6>4', '3>18', '18>19', '19>3'
  ].sort());
});

test('OSM amenities retain identity and centre proxies while public libraries and transit use separate directories', () => {
  const services = parseServices(
    pack([
      { id: 222, type: 'way', tags: { shop: 'supermarket', name: 'Market' }, center: point(4) },
      { id: 222, type: 'node', tags: { amenity: 'pharmacy', 'name:fi': 'Apteekki' }, ...point(2) },
      { id: 223, type: 'relation', tags: { amenity: 'library' }, center: point(6) },
      { id: 224, type: 'node', tags: { shop: 'convenience', access: 'private' }, ...point(2) },
      { id: 225, type: 'way', tags: { amenity: 'school' }, center: point(3) },
      { id: 226, type: 'node', tags: { amenity: 'kindergarten' }, ...point(4) },
      { id: 227, type: 'node', tags: { highway: 'bus_stop' }, ...point(2) },
      { id: 228, type: 'node', tags: { railway: 'tram_stop' }, ...point(3) },
      { id: 229, type: 'relation', tags: { public_transport: 'station' }, center: point(5) }
    ])
  ).services;
  assert.deepEqual(
    services.map((s) => [s.id, s.category, s.name, s.pointSource]),
    [
      ['node/222', 'pharmacy', 'Apteekki', 'node'],
      ['node/226', 'kindergarten', '', 'node'],
      ['way/222', 'supermarket', 'Market', 'bounds-centre'],
      ['way/225', 'school', '', 'bounds-centre']
    ]
  );
});

test('source builders fix providers, query types and bounded geographic extents', () => {
  for (const build of [walkRequests, serviceRequests]) {
    for (const url of build(bbox)) {
      const request = new URL(url);
      assert.equal(request.protocol, 'https:');
      assert.match(request.searchParams.get('data'), /60\.150000,24\.700000,60\.180000,24\.750000/);
      assert.match(request.searchParams.get('data'), /out count;$/);
    }
    for (const invalid of [
      ['24', 60, 25, 61],
      [24, 60, 25, 61],
      [24.5, 60.2, 24.4, 60.1],
      [24, 60, Infinity, 61]
    ])
      assert.throws(() => build(invalid));
  }
});
