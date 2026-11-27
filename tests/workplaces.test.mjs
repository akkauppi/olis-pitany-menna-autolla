import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { openWorkplaceGraph, scoreWorkplaceWalks } from '../public/atlas/workplace-worker.js';
import { workplaceWalks } from '../public/atlas/workplaces.js';
import { project } from '../public/atlas/spatial.js';

const bytes = gunzipSync(readFileSync(new URL('../public/atlas/espoo-walk.bin.gz', import.meta.url)));
const graph = openWorkplaceGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const data = JSON.parse(readFileSync(new URL('../public/atlas/geography.json', import.meta.url)));
const home = data.buildings.find((b) => b.id === 'B-009b4fe43e50');
const area = { origin: data.origin, crs: data.provenance.crs };
const jobs = [
  { id: 'work1', lon: 24.657864, lat: 60.203636 },
  { id: 'work2', lon: 24.739182, lat: 60.306084 }
];

test('two metropolitan Service Map destinations match the independent forward-search fixtures', () => {
  const r = scoreWorkplaceWalks(graph, area, jobs, home.point, null);
  assert.deepEqual(r.testHome, { work1: 9863079, work2: 17021569 });
  assert.deepEqual(
    r.jobs.map((j) => [j.status, j.connectorMm]),
    [
      ['snapped', 16729],
      ['snapped', 33418]
    ]
  );
  assert.equal(graph.distancesTo(r.jobs[0].node), graph.distancesTo(r.jobs[0].node));
  const reversed = scoreWorkplaceWalks(graph, area, [...jobs].reverse(), home.point, null);
  assert.deepEqual(reversed.testHome, r.testHome);
  const outside = scoreWorkplaceWalks(graph, area, [{ id: 'work1', lon: 26, lat: 60 }], home.point, null);
  assert.equal(outside.jobs[0].status, 'beyond-snap-limit');
  assert(outside.jobs[0].connectorMm > 250000);
  assert.deepEqual(outside.testHome, { work1: null, work2: null });
});

test('subgraphs retain directed edges, only incident vertices, true spatial extent and reproducible order', () => {
  const [cx, cy] = project([24.8078, 60.1797], 'EPSG:3879'),
    bounds = [cx - 280, cy - 280, cx + 280, cy + 280];
  const cut = graph.areaNetwork(bounds);
  assert.equal(cut.coverage, 'full');
  assert(cut.nodes.length > 150 && cut.edges.length > cut.nodes.length);
  const incident = new Set(cut.edges.flat());
  assert.equal(incident.size, cut.nodes.length);
  for (const i of incident) assert(Number.isInteger(i) && i >= 0 && i < cut.nodes.length);
  for (const p of cut.nodes) {
    const [x, y] = project([p.lon, p.lat], 'EPSG:3879');
    assert(
      x >= bounds[0] - 0.001 && x <= bounds[2] + 0.001 && y >= bounds[1] - 0.001 && y <= bounds[3] + 0.001
    );
  }
  assert.equal(new Set(cut.edges.map((x) => x.join(','))).size, cut.edges.length);
  assert.deepEqual(graph.areaNetwork(bounds), cut);
  const empty = graph.areaNetwork([25000000, 6300000, 25001000, 6301000]);
  assert.equal(empty.coverage, 'partial');
  assert.equal(empty.edges.length, 0);
});

test('the Tapiola Library pool-side door connects to the adjoining public footway via the mapped plaza rim', () => {
  // OSM entrance 2226968799 on bridge 212912837. Plaza 624701127 joins its
  // outer end to node 2226968815 of footway 212912858 via one polygon vertex.
  const bridgeEnd = graph.snap(project([24.8047189, 60.1777034]));
  const adjoiningWay = graph.snap(project([24.8047707, 60.177735]));
  const door = graph.snap(project([24.8045989, 60.1777085]));
  const distances = graph.distancesTo(adjoiningWay.node);
  assert.equal(distances[bridgeEnd.node], 6074);
  assert.equal(distances[door.node], 12162);
  assert.equal(door.connectorMm, 2311);
});

test('zero workplaces keeps optional city asset unloaded and both distance slots empty', async () => {
  const r = await workplaceWalks(data, [], home.point);
  assert(r.homes.has(home.id));
  assert.deepEqual(r.homes.get(home.id), { work1: null, work2: null });
  assert.deepEqual(r.testHome, { work1: null, work2: null });
  assert.equal(r.version, null);
  await assert.rejects(
    workplaceWalks(data, [
      { id: 'work1', lon: 24, lat: 60 },
      { id: 'work1', lon: 25, lat: 60 }
    ]),
    /distinct/
  );
});

test('incoming city index preserves one-way paths and the connector limit', () => {
  const metadata = { nodes: 3, edges: 2, origin: [25480000, 6673000] };
  const header = Buffer.from(JSON.stringify(metadata));
  const size = (header.length + 3) & ~3;
  const body = Buffer.alloc(12 + size + (3 * 3 + 1 + 2 * 2) * 4);
  body.write('EWALK1\0\0');
  body.writeUInt32LE(size, 8);
  body.fill(32, 12, 12 + size);
  header.copy(body, 12);
  const values = [0, 0, 10000, 0, 20000, 0, 0, 0, 1, 2, 0, 1, 10000, 10000];
  values.forEach((value, i) => body.writeUInt32LE(value, 12 + size + 4 * i));
  const graph = openWorkplaceGraph(body.buffer.slice(body.byteOffset, body.byteOffset + body.length));
  assert.equal(graph.distancesTo(2)[0], 20000);
  assert.equal(graph.distancesTo(0)[2], Infinity);
  assert.deepEqual(graph.snap([25480005, 6673000]), { node: 0, connectorMm: 5000 });
  assert.deepEqual(graph.snap([25480020, 6673250]), { node: 2, connectorMm: 250000 });
  assert.deepEqual(graph.snap([25480020, 6673250.001], true), { node: -1, connectorMm: 250001 });
});
