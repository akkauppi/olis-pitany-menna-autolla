import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { packCitySites } from '../public/atlas/city-routing.js';
import { project } from '../public/atlas/spatial.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { CITY_CATEGORIES, decodeCityHomes } from '../public/walks/city-data.js';

const base = new URL('../public/atlas/', import.meta.url);
const sourceBytes = readFileSync(new URL('home-access.json', base));
const access = JSON.parse(sourceBytes);
const unzip = (name) => {
  const data = gunzipSync(readFileSync(new URL(name, base)));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
};
const { homes, metadata } = decodeCityHomes(unzip('city-homes.bin.gz'));
const graphBytes = unzip('espoo-walk.bin.gz');
const graph = openWorkplaceGraph(graphBytes);
const graphStart = 12 + new DataView(graphBytes).getUint32(8, true);
const xy = new Int32Array(graphBytes, graphStart, graph.metadata.nodes * 2);
const graphPoint = (node) => graph.metadata.origin.map((o, i) => o + xy[2 * node + i] / 1000);
const attached = homes.filter((h) => h.access);
const segment = (a, b) => Math.round(Math.hypot((a[0] - b[0]) * 1000, (a[1] - b[1]) * 1000));
const length = (points) => points.slice(1).reduce((mm, p, i) => mm + segment(points[i], p), 0);

test('every endpoint attachment preserves the original snap, exact measured path and public graph entry', () => {
  assert.equal(access.graphSha256, graph.metadata.graphSha256);
  assert.equal(access.sourceSha256, graph.metadata.sourceSha256);
  assert.equal(createHash('sha256').update(sourceBytes).digest('hex'), metadata.homeAccess.sourceSha256);
  assert.equal(attached.length, metadata.homeAccess.homes);
  assert(attached.length > 0);
  assert.equal(
    attached.reduce((n, h) => n + h.units, 0),
    metadata.homeAccess.units
  );
  for (const [kind, paths] of [
    ['mapped', access.paths],
    ['inferred', access.fallbackPaths]
  ]) {
    for (const [rawNode, path] of Object.entries(paths)) {
      assert.deepEqual(path.points[0], graphPoint(Number(rawNode)));
      assert.deepEqual(path.points.at(-1), graphPoint(path.node));
      assert.equal(length(path.points), path.lengthMm);
      assert(path.lengthMm > 0 && path.lengthMm <= access.limitMm);
      assert(path.ways.length && path.ways.every((id) => Number.isSafeInteger(id) && id > 0));
      if (kind === 'mapped') assert.equal(path.ways.length, 1);
    }
  }
  for (const h of attached) {
    const original = graph.snap(h.point),
      mapped = access.paths[original.node],
      path = (h.access.kind === 'inferred' ? access.fallbackPaths : access.paths)[original.node];
    if (h.access.kind === 'inferred' && mapped)
      assert(mapped.lengthMm + original.connectorMm > access.limitMm);
    assert.deepEqual(original, { node: h.access.initialNode, connectorMm: h.access.initialConnectorMm });
    assert.equal(h.node, path.node);
    assert.deepEqual(h.access.points, path.points);
    assert.deepEqual(h.access.ways, path.ways);
    assert.equal(length([h.point, ...h.access.points]), h.connectorMm);
    assert(h.connectorMm <= access.limitMm && h.distances.some(Number.isFinite));
  }
});

test('Otakuja 4 uses its mapped driveway only for a residential exit, charging its full geometry', () => {
  const h = homes.find((h) => h.id === '101572353H');
  assert.equal(h.access.kind, 'inferred');
  assert.deepEqual(h.access.ways, [485712527]);
  assert.equal(h.connectorMm, 64806);
  const g = CITY_CATEGORIES.indexOf('rail');
  const dest = JSON.parse(readFileSync(new URL('espoo-services.json', base))).services[h.nearest[g]];
  const site = packCitySites([{ id: dest.id, point: project([dest.lon, dest.lat]) }]);
  assert.equal(graph.city.access(h.point, site)[0].distanceMm, null);
  const [route] = graph.city.access(h.point, site, true, {
    node: h.node,
    connectorMm: h.connectorMm,
    points: h.access.points
  });
  assert.equal(route.distanceMm, h.distances[g]);
  assert.equal(length(route.points), route.distanceMm);
  assert.deepEqual(route.points.slice(1, h.access.points.length + 1), h.access.points);
});

test('destination-only geometry is available only as a residential origin and never as a public shortcut', () => {
  const catalogue = JSON.parse(readFileSync(new URL('espoo-services.json', base)));
  // A geometry-rich first leg exercises both the old isolated component and its restricted exit.
  const h = attached.reduce((a, b) => (a.access.points.length < b.access.points.length ? b : a));
  const group = h.distances.findIndex(Number.isFinite);
  const destination = catalogue.services[h.nearest[group]];
  const services = packCitySites([
    { id: destination.id, point: project([destination.lon, destination.lat]) }
  ]);
  assert.equal(graph.city.access(h.point, services)[0].distanceMm, null);
  const entry = { node: h.node, connectorMm: h.connectorMm, points: h.access.points };
  const [route] = graph.city.access(h.point, services, true, entry);
  assert.equal(route.distanceMm, h.distances[group]);
  assert.deepEqual(route.points.slice(0, 1 + h.access.points.length), [h.point, ...h.access.points]);
  assert.equal(length(route.points), route.distanceMm);
  assert.equal(graph.city.access(h.point, services)[0].distanceMm, null);
});

test('a matching neighbourhood clip can reuse a first leg and draws its local vertices', async () => {
  const { studyHomeEntries } = await import('../public/walks/city-data.js');
  const { makeServiceScorer } = await import('../public/atlas/service-score.js');
  const home = attached[0],
    origin = home.point;
  const local = (p) => p.map((v, i) => v - origin[i]);
  const entry = local(home.access.points.at(-1));
  const data = {
    origin,
    nodes: [local(home.access.points[0]), entry],
    cityNodes: [home.access.initialNode, home.node],
    edges: [],
    provenance: { crs: 'EPSG:3879', sources: [{ transport: 'bundled', version: metadata.graphVersion }] },
    buildings: [
      {
        id: home.id,
        point: [0, 0],
        units: home.units,
        residentialUse: true,
        node: 0,
        connectorMm: home.access.initialConnectorMm
      }
    ]
  };
  const study = studyHomeEntries(data, { homes, metadata });
  const b = study.buildings[0];
  assert.equal(b.node, 1);
  assert.equal(b.connectorMm, home.connectorMm);
  const [path] = makeServiceScorer(study).trace(b, [{ id: 'public-entry', point: entry }]);
  assert.equal(path.distanceMm, home.connectorMm);
  assert.deepEqual(path.points.slice(1, -1), b.approachPoints);
  const limited = { ...data, cityNodes: [home.access.initialNode, -1] };
  assert.strictEqual(studyHomeEntries(limited, { homes, metadata }).buildings[0], data.buildings[0]);
  const older = {
    ...data,
    provenance: { ...data.provenance, sources: [{ transport: 'bundled', version: 'old' }] }
  };
  assert.strictEqual(studyHomeEntries(older, { homes, metadata }), older);
});
