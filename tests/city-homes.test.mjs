import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { MinHeap } from '../public/atlas/model.js';
import { project } from '../public/atlas/spatial.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { HOME_PROFILES } from '../public/atlas/service-score.js';
import { evaluateHome, aggregate, groupHomes } from '../public/walks/city-scores.js';
import { CITY_CATEGORIES, decodeCityHomes } from '../public/walks/city-data.js';

const base = new URL('../public/atlas/', import.meta.url);
const packed = gunzipSync(readFileSync(new URL('city-homes.bin.gz', base)));
const arrayBuffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const { homes, metadata } = decodeCityHomes(arrayBuffer(packed));
const serviceFile = readFileSync(new URL('espoo-services.json', base));
const catalogue = JSON.parse(serviceFile);
const groups = (s) => s.schoolLevels ?? [(['supermarket', 'convenience'].includes(s.category) ? 'grocery' : s.category)];

test('city housing preserves register totals, matched catalogue, missing routes and the independent trial', () => {
  const payload = packed.subarray(12 + packed.readUInt32LE(8));
  assert.equal(createHash('sha256').update(payload).digest('hex'), metadata.payloadSha256);
  assert.equal(createHash('sha256').update(serviceFile).digest('hex'), metadata.servicesSha256);
  assert.equal(metadata.graphVersion, catalogue.graphVersion);
  assert.deepEqual(
    [
      metadata.sourceFeatures,
      metadata.residentialFeatures,
      metadata.zeroWeightHomes,
      metadata.missingWeightHomes
    ],
    [63665, 37756, 180, 0]
  );
  assert.deepEqual(
    [metadata.homes, metadata.units, metadata.unsnappedHomes, metadata.unsnappedUnits],
    [37576, 165085, 6, 6]
  );
  assert.equal(new Set(homes.map((h) => h.id)).size, homes.length);
  const reached = Array(CITY_CATEGORIES.length).fill(0),
    cells = new Set();
  let sum = 0,
    isolated = 0;
  for (const h of homes) {
    assert(h.units > 0 && Number.isInteger(h.units));
    sum += h.units;
    cells.add(h.point.map((x) => Math.floor(x / 250)).join(','));
    assert.equal(h.node < 0, h.connectorMm === null);
    if (h.node < 0) {
      assert(h.distances.every((d) => d === null));
    }
    if (h.node >= 0 && h.distances.every((d) => d === null)) isolated += h.units;
    for (let k = 0; k < CITY_CATEGORIES.length; k++) {
      const d = h.distances[k],
        i = h.nearest[k];
      assert.equal(d === null, i === -1);
      if (i < 0) continue;
      assert(groups(catalogue.services[i]).includes(CITY_CATEGORIES[k]));
      if (d <= 500000) reached[k] += h.units;
    }
  }
  assert.deepEqual([sum, cells.size, isolated], [165085, 2587, 3416]);
  assert.deepEqual(reached, [51969, 17187, 13372, 26017, 15086, 6317, 86042, 148531, 29450]);
  assert.deepEqual(reached, metadata.reachedUnits500m);
});

test('ordinary forward shortest paths from sampled homes independently identify the stored destinations', () => {
  const raw = gunzipSync(readFileSync(new URL('espoo-walk.bin.gz', base)));
  const buf = arrayBuffer(raw),
    graph = openWorkplaceGraph(buf),
    n = graph.metadata.nodes,
    e = graph.metadata.edges;
  const start = 12 + raw.readUInt32LE(8),
    offset = new Uint32Array(buf, start + n * 8, n + 1);
  const incoming = new Uint32Array(buf, offset.byteOffset + offset.byteLength, e);
  const length = new Uint32Array(buf, incoming.byteOffset + incoming.byteLength, e);
  const first = new Uint32Array(n + 1);
  for (const from of incoming) first[from + 1]++;
  for (let i = 0; i < n; i++) first[i + 1] += first[i];
  const cursor = first.slice(),
    to = new Uint32Array(e),
    weight = new Uint32Array(e);
  for (let v = 0; v < n; v++)
    for (let j = offset[v]; j < offset[v + 1]; j++) {
      const slot = cursor[incoming[j]]++;
      to[slot] = v;
      weight[slot] = length[j];
    }
  const destinations = catalogue.services.map((s, i) => ({
    ...s,
    i,
    ...graph.snap(project([s.lon, s.lat])),
    groups: groups(s)
  }));
  const sample = [
    homes[0],
    homes[14567],
    homes[35501],
    homes.find((h) => h.access),
    homes.find((h) => h.node >= 0 && h.distances.every((d) => d === null))
  ];
  for (const h of sample) {
    assert.deepEqual(graph.snap(h.point), h.access
      ? {node: h.access.initialNode, connectorMm: h.access.initialConnectorMm}
      : {node: h.node, connectorMm: h.connectorMm});
    const dist = new Float64Array(n).fill(Infinity),
      queue = new MinHeap();
    dist[h.node] = h.connectorMm;
    queue.push(h.node, h.connectorMm);
    while (queue.items.length) {
      const [v, cost] = queue.pop();
      if (cost !== dist[v]) continue;
      for (let j = first[v]; j < first[v + 1]; j++) {
        const u = to[j],
          d = cost + weight[j];
        if (d < dist[u]) {
          dist[u] = d;
          queue.push(u, d);
        }
      }
    }
    for (const [k, group] of CITY_CATEGORIES.entries()) {
      const best = destinations
        .filter((s) => s.groups.includes(group) && s.node >= 0 && Number.isFinite(dist[s.node]))
        .map((s) => ({
          id: s.id,
          index: s.i,
          distance: dist[s.node] + s.connectorMm
        }))
        .sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
      assert.deepEqual([h.distances[k], h.nearest[k]], [best?.distance ?? null, best?.index ?? -1]);
    }
  }
});

test('published residential examples retain their legacy scores at the recorded settings', () => {
  const evaluate = (id, rule) => evaluateHome({
    weights: HOME_PROFILES.find(p => p.id === id).weights, limit: 500, workLimit: 3000, jobs: [], rule
  }, null, false);
  const [six, eight] = ['101591243V', '101591241T'].map(id => homes.find(h => h.id === id));
  for (const [rule, a, b] of [['smooth', 45.38100, 44.55454], ['threshold', 33.33333, 9.52381]]) {
    const family = evaluate('family', rule);
    assert.ok(Math.abs(family(six) - a) < .00001);
    assert.ok(Math.abs(family(eight) - b) < .00001);
  }
  const cells = groupHomes(homes);
  const cell = homes.find(h => h.id === '103376566X').cell;
  assert.deepEqual(cells[cell].indices.map(i => [homes[i].id, homes[i].units]).sort(),
    [['101474776V', 1], ['103376566X', 67]]);
  const everyday = evaluate('everyday', 'smooth');
  const result = aggregate(homes, cells, everyday);
  assert.ok(Math.abs(result.cellScores[cell] - 50.90408) < .00001);
  assert.ok(Math.abs(everyday(homes.find(h => h.id === '101843289C')) - 15.03057) < .00001);
});
