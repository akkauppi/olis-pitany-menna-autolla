// Called by prepare-city-homes.py after translating the original GML features.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { MinHeap } from '../public/atlas/model.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { project } from '../public/atlas/spatial.js';
import { serviceGroups } from '../public/atlas/service-catalogue.js';
import { CITY_CATEGORIES } from '../public/walks/city-data.js';

const [sourceFile, graphFile, serviceFile, outFile, accessFile] = process.argv.slice(2);
if (![sourceFile, graphFile, serviceFile, outFile, accessFile].every(Boolean))
  throw new Error('Use scripts/prepare-city-homes.py to rebuild from the original WFS response.');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const source = JSON.parse(readFileSync(sourceFile));
const zipped = readFileSync(graphFile),
  raw = gunzipSync(zipped);
const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const graph = openWorkplaceGraph(buffer);
const files = readFileSync(serviceFile),
  catalogue = JSON.parse(files);
if (catalogue.graphVersion !== graph.metadata.version)
  throw new Error('The service catalogue was prepared for another city graph.');
const bytes = raw.readUInt32LE(8),
  body = 12 + bytes,
  n = graph.metadata.nodes;
const offsets = new Uint32Array(buffer, body + 8 * n, n + 1);
const from = new Uint32Array(buffer, offsets.byteOffset + offsets.byteLength, graph.metadata.edges);
const lengths = new Uint32Array(buffer, from.byteOffset + from.byteLength, graph.metadata.edges);
if (hash(raw.subarray(body)) !== graph.metadata.graphSha256)
  throw new Error('City graph payload hash mismatch.');
const homes = source.homes.map(([id, x, y, units]) => ({ id, x, y, units, ...graph.snap([x, y]) }));
const services = catalogue.services.map((s) => ({
  ...s,
  ...graph.snap(project([s.lon, s.lat], 'EPSG:3879')),
  groups: serviceGroups(s)
}));
if (new Set(services.map((s) => s.id)).size !== services.length)
  throw new Error('Duplicate service identifiers.');
const accessBytes = readFileSync(accessFile),
  access = JSON.parse(accessBytes);
if (access.graphSha256 !== graph.metadata.graphSha256 || access.crs !== graph.metadata.crs)
  throw new Error('Housing access paths belong to another city graph.');
// A service reachable on the original component takes precedence, even if other categories are missing.
const reachesService = new Uint8Array(n), frontier = new Uint32Array(n);
let tail = 0;
function mark(vertex) {
  if (vertex >= 0 && !reachesService[vertex]) {
    reachesService[vertex] = 1;
    frontier[tail++] = vertex;
  }
}
for (const service of services) if (service.groups.some((group) => CITY_CATEGORIES.includes(group))) mark(service.node);
for (let head = 0; head < tail; head++) {
  const v = frontier[head];
  for (let e = offsets[v]; e < offsets[v + 1]; e++) mark(from[e]);
}
const accessRecords = [];
let attachedUnits = 0, inferredHomes = 0, inferredUnits = 0;
homes.forEach((h, i) => {
  if (h.node < 0 || reachesService[h.node]) return;
  const fits = p => p && reachesService[p.node] && h.connectorMm + p.lengthMm <= access.limitMm;
  let path = access.paths[h.node];
  let kind = 'mapped';
  if (!fits(path)) {
    path = access.fallbackPaths?.[h.node];
    if (!fits(path)) return;
    kind = 'inferred';
    inferredHomes++;
    inferredUnits += h.units;
  }
  accessRecords.push([i, h.node, h.connectorMm, path.points, path.ways, kind]);
  attachedUnits += h.units;
  h.node = path.node;
  h.connectorMm += path.lengthMm;
});
const count = homes.length,
  columns = Array.from({ length: 5 + CITY_CATEGORIES.length * 2 }, () => new Int32Array(count));
const origin = graph.metadata.origin;
const cells = new Set();
let units = 0,
  unsnappedHomes = 0,
  unsnappedUnits = 0;
homes.forEach((h, i) => {
  columns[0][i] = Math.round((h.x - origin[0]) * 1000);
  columns[1][i] = Math.round((h.y - origin[1]) * 1000);
  columns[2][i] = h.units;
  columns[3][i] = h.node;
  columns[4][i] = h.connectorMm ?? -1;
  units += h.units;
  if (h.node < 0) {
    unsnappedHomes++;
    unsnappedUnits += h.units;
  }
  cells.add(Math.floor(h.x / 250) + ',' + Math.floor(h.y / 250));
});
const reach500 = [];
for (const [g, category] of CITY_CATEGORIES.entries()) {
  const dist = new Float64Array(n).fill(Infinity),
    owner = new Int32Array(n).fill(-1),
    queue = new MinHeap();
  function offer(i, cost, id) {
    if (cost > dist[i] || (cost === dist[i] && owner[i] >= 0 && services[owner[i]].id <= services[id].id))
      return;
    owner[i] = id;
    dist[i] = cost;
    queue.push(i, cost);
  }
  services.forEach((s, id) => {
    if (s.node >= 0 && s.groups.includes(category)) offer(s.node, s.connectorMm, id);
  });
  while (queue.items.length) {
    const [v, cost] = queue.pop();
    if (cost !== dist[v]) continue;
    for (let e = offsets[v]; e < offsets[v + 1]; e++) offer(from[e], cost + lengths[e], owner[v]);
  }
  let reached = 0;
  homes.forEach((h, i) => {
    const d = h.node >= 0 ? dist[h.node] + h.connectorMm : Infinity;
    if (Number.isFinite(d) && (!Number.isInteger(d) || d >= 2 ** 31))
      throw new Error('City walk exceeds the binary distance range.');
    columns[5 + g][i] = Number.isFinite(d) ? d : -1;
    columns[5 + CITY_CATEGORIES.length + g][i] = Number.isFinite(d) ? owner[h.node] : -1;
    if (d <= 500000) reached += h.units;
  });
  reach500.push(reached);
}
const identifiers = Buffer.from(homes.map((h) => h.id).join('\n'), 'utf8');
let disconnectedHomes = 0,
  disconnectedUnits = 0;
for (let i = 0; i < count; i++) {
  if (homes[i].node >= 0 && CITY_CATEGORIES.every((category, g) => columns[5 + g][i] < 0)) {
    disconnectedHomes++;
    disconnectedUnits += homes[i].units;
  }
}
// Column-major arrays keep consecutive distances compressible. All numeric fields are signed LE int32.
const fieldBytes = Buffer.allocUnsafe(4 * columns.length * count);
let at = 0;
for (const col of columns) {
  for (const value of col) {
    fieldBytes.writeInt32LE(value, at);
    at += 4;
  }
}
const payload = Buffer.concat([fieldBytes, identifiers]),
  payloadHash = hash(payload),
  accessHash = hash(accessBytes),
  serviceHash = hash(files);
const metadata = {
  ...source.metadata,
  version: 'espoo-homes-' + hash(payloadHash + accessHash + serviceHash).slice(0, 16),
  crs: 'EPSG:3879',
  coordOrigin: origin,
  categoryOrder: CITY_CATEGORIES,
  graphVersion: graph.metadata.version,
  graphTimestamp: graph.metadata.sourceTimestamp,
  graphSha256: graph.metadata.graphSha256,
  homeAccess: {
    sourceSha256: accessHash,
    homes: accessRecords.length,
    units: attachedUnits,
    limitMm: access.limitMm,
    method: access.method,
    fallbackMethod: access.fallbackMethod,
    inferredHomes,
    inferredUnits,
    records: accessRecords
  },
  serviceTimestamp: catalogue.timestamp,
  serviceVersion: catalogue.version,
  servicesSha256: serviceHash,
  sourceServiceCount: services.length,
  unconnectedServices: services.filter((s) => s.node < 0).length,
  homes: count,
  units,
  unsnappedHomes,
  unsnappedUnits,
  disconnectedHomes,
  disconnectedUnits,
  cellCount250m: cells.size,
  reachedUnits500m: reach500,
  idBytes: identifiers.length,
  payloadSha256: payloadHash,
  originMethod:
    'Projected GEOS interior point for polygons; supplied location for source points. HUONEISTOT must be positive, principal use in class 01.',
  walkMethod: 'Directed outdoor routes with measured endpoint connectors. Only registered residential origins without any reachable catalogue service may use a local access leg. Prefer the explicit mapped path, then a bounded inferred driveway or destination-access chain. The entire first leg is charged and cannot be used by through traffic.',
  publicSources: catalogue.publicSources,
  sources: [
    {
      name: 'City of Espoo building records, GIS:Rakennukset',
      licence: 'CC BY 4.0',
      url: 'https://www.espoo.fi/fi/paikkatiedon-avoin-data',
      licenceUrl: 'https://creativecommons.org/licenses/by/4.0/'
    },
    {
      name: catalogue.attribution,
      licence: 'ODbL 1.0',
      url: 'https://www.openstreetmap.org/copyright',
      licenceUrl: catalogue.licenceUrl
    }
  ]
};
const header = Buffer.from(JSON.stringify(metadata));
const headerBytes = (header.length + 3) & ~3;
const preamble = Buffer.alloc(12 + headerBytes, 32);
preamble.write('ECHOM1\0\0');
preamble.writeUInt32LE(headerBytes, 8);
header.copy(preamble, 12);
const compressed = gzipSync(Buffer.concat([preamble, payload]), { level: 9 });
writeFileSync(outFile, compressed);
console.log(
  JSON.stringify(
    {
      version: metadata.version,
      homes: count,
      units,
      unsnappedHomes,
      unsnappedUnits,
      attachedHomes: accessRecords.length,
      inferredHomes,
      inferredUnits,
      attachedUnits,
      reachedUnits500m: reach500,
      sourceFeatures: metadata.sourceFeatures,
      serviceCount: services.length,
      bytes: compressed.byteLength,
      sha256: hash(compressed)
    },
    null,
    2
  )
);
