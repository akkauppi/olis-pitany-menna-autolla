import { MinHeap } from './model.js';
import { project, unproject } from './spatial.js';
import { buildCityRouting } from './city-routing.js';

const MAX_CONNECTOR_MM = 250000;
const BUCKET = MAX_CONNECTOR_MM;
const text = new TextDecoder();

function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1],
      [bx, by] = ring[i];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function crossesBox(a, b, bounds) {
  let start = 0,
    end = 1;
  for (let axis = 0; axis < 2; axis++) {
    const delta = b[axis] - a[axis],
      low = bounds[axis],
      high = bounds[axis + 2];
    if (delta === 0) {
      if (a[axis] < low || a[axis] > high) return false;
      continue;
    }
    const p = (low - a[axis]) / delta,
      q = (high - a[axis]) / delta;
    start = Math.max(start, Math.min(p, q));
    end = Math.min(end, Math.max(p, q));
    if (start > end) return false;
  }
  return true;
}

function fullExtent(bounds, polygons) {
  const [w, s, e, n] = bounds;
  const corners = [
    [w, s],
    [w, n],
    [e, s],
    [e, n]
  ];
  if (
    !corners.every((p) =>
      polygons.some((poly) => insideRing(p, poly[0]) && !poly.slice(1).some((ring) => insideRing(p, ring)))
    )
  )
    return false;
  // A concavity or a hole can cross a rectangle whose corners are all inside.
  return !polygons.some((poly) =>
    poly.some((ring) => ring.some((point, i) => i > 0 && crossesBox(ring[i - 1], point, bounds)))
  );
}

export function openWorkplaceGraph(buffer) {
  if (text.decode(new Uint8Array(buffer, 0, 8)) !== 'EWALK1\0\0')
    throw new Error('Unrecognised workplace graph.');
  const headerLength = new DataView(buffer).getUint32(8, true);
  const metadata = JSON.parse(text.decode(new Uint8Array(buffer, 12, headerLength)));
  const { nodes, edges } = metadata;
  const body = 12 + headerLength;
  if (
    ![nodes, edges].every((v) => Number.isSafeInteger(v) && v > 0) ||
    body % 4 ||
    buffer.byteLength !== body + (3 * nodes + 1 + 2 * edges) * 4
  ) {
    throw new Error('The workplace graph is incomplete.');
  }
  const xy = new Int32Array(buffer, body, 2 * nodes);
  const offsets = new Uint32Array(buffer, xy.byteOffset + xy.byteLength, nodes + 1);
  const from = new Uint32Array(buffer, offsets.byteOffset + offsets.byteLength, edges);
  const length = new Uint32Array(buffer, from.byteOffset + from.byteLength, edges);
  if (offsets[0] !== 0 || offsets[nodes] !== edges) throw new Error('Invalid workplace graph index.');

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < xy.length; i += 2) {
    minX = Math.min(minX, xy[i]);
    minY = Math.min(minY, xy[i + 1]);
    maxX = Math.max(maxX, xy[i]);
    maxY = Math.max(maxY, xy[i + 1]);
  }
  const width = Math.floor((maxX - minX) / BUCKET) + 1,
    height = Math.floor((maxY - minY) / BUCKET) + 1;
  const first = new Int32Array(width * height).fill(-1),
    next = new Int32Array(nodes);
  for (let i = 0; i < nodes; i++) {
    const k = Math.floor((xy[i * 2] - minX) / BUCKET) + width * Math.floor((xy[i * 2 + 1] - minY) / BUCKET);
    next[i] = first[k];
    first[k] = i;
  }
  const { origin } = metadata;
  function snap(projected, diagnose = false) {
    const x = (projected[0] - origin[0]) * 1000,
      y = (projected[1] - origin[1]) * 1000;
    const cx = Math.floor((x - minX) / BUCKET),
      cy = Math.floor((y - minY) / BUCKET);
    let best = -1,
      squared = Infinity;
    function consider(i) {
      const dx = x - xy[2 * i],
        dy = y - xy[2 * i + 1],
        candidate = dx * dx + dy * dy;
      if (candidate < squared || (candidate === squared && i < best)) {
        best = i;
        squared = candidate;
      }
    }
    for (let iy = Math.max(0, cy - 1); iy <= Math.min(height - 1, cy + 1); iy++) {
      for (let ix = Math.max(0, cx - 1); ix <= Math.min(width - 1, cx + 1); ix++) {
        for (let i = first[iy * width + ix]; i >= 0; i = next[i]) consider(i);
      }
    }
    if (squared > MAX_CONNECTOR_MM ** 2) {
      if (!diagnose) return { node: -1, connectorMm: null };
      for (let i = 0; i < nodes; i++) consider(i);
      return { node: -1, connectorMm: Number.isFinite(squared) ? Math.round(Math.sqrt(squared)) : null };
    }
    return { node: best, connectorMm: Math.round(Math.sqrt(squared)) };
  }
  const routes = new Map();
  const jobSnaps = new Map();
  function snapDestination(lon, lat) {
    const key = lon + ',' + lat;
    if (!jobSnaps.has(key)) {
      if (jobSnaps.size >= 8) jobSnaps.delete(jobSnaps.keys().next().value);
      jobSnaps.set(key, snap(project([lon, lat], 'EPSG:3879'), true));
    }
    return jobSnaps.get(key);
  }
  function distancesTo(node) {
    if (node < 0) return null;
    if (routes.has(node)) {
      const hit = routes.get(node);
      routes.delete(node);
      routes.set(node, hit);
      return hit;
    }
    const distance = new Float64Array(nodes).fill(Infinity),
      queue = new MinHeap();
    queue.push(node, 0);
    distance[node] = 0;
    while (queue.items.length) {
      const [v, d] = queue.pop();
      if (d !== distance[v]) continue;
      for (let e = offsets[v]; e < offsets[v + 1]; e++) {
        const u = from[e],
          candidate = d + length[e];
        if (candidate < distance[u]) {
          distance[u] = candidate;
          queue.push(u, candidate);
        }
      }
    }
    if (routes.size >= 3) routes.delete(routes.keys().next().value);
    routes.set(node, distance);
    return distance;
  }
  function areaNetwork(bounds) {
    if (
      !Array.isArray(bounds) ||
      bounds.length !== 4 ||
      !bounds.every(Number.isFinite) ||
      bounds[0] >= bounds[2] ||
      bounds[1] >= bounds[3]
    ) {
      throw new Error('Invalid workplace graph extraction bounds.');
    }
    const [w, s, e, n] = bounds.map((v, i) => (v - origin[i % 2]) * 1000);
    const candidates = [];
    for (
      let iy = Math.max(0, Math.floor((s - minY) / BUCKET));
      iy <= Math.min(height - 1, Math.floor((n - minY) / BUCKET));
      iy++
    ) {
      for (
        let ix = Math.max(0, Math.floor((w - minX) / BUCKET));
        ix <= Math.min(width - 1, Math.floor((e - minX) / BUCKET));
        ix++
      ) {
        for (let i = first[iy * width + ix]; i >= 0; i = next[i]) {
          if (xy[2 * i] >= w && xy[2 * i] <= e && xy[2 * i + 1] >= s && xy[2 * i + 1] <= n)
            candidates.push(i);
        }
      }
    }
    candidates.sort((a, b) => a - b);
    const inside = new Set(candidates),
      used = new Set(),
      links = [];
    for (const v of candidates) {
      for (let edge = offsets[v]; edge < offsets[v + 1]; edge++) {
        const u = from[edge];
        if (inside.has(u)) {
          links.push([u, v]);
          used.add(u);
          used.add(v);
        }
      }
    }
    const localIndex = new Map(),
      localNodes = [];
    for (const i of candidates) {
      if (!used.has(i)) continue;
      localIndex.set(i, localNodes.length);
      const [lon, lat] = unproject(
        [origin[0] + xy[i * 2] / 1000, origin[1] + xy[i * 2 + 1] / 1000],
        'EPSG:3879'
      );
      localNodes.push({ lon, lat, cityNode: i });
    }
    return {
      nodes: localNodes,
      edges: links.map(([u, v]) => [localIndex.get(u), localIndex.get(v)]),
      timestamp: metadata.sourceTimestamp,
      version: metadata.version,
      coverage: fullExtent(bounds, metadata.coveragePolygons || []) ? 'full' : 'partial'
    };
  }
  const city = buildCityRouting({ xy, offsets, from, length, origin, snap });
  return { metadata, snap, snapDestination, distancesTo, areaNetwork, city };
}

function gridPoint(point, area) {
  const xy = [area.origin[0] + point[0], area.origin[1] + point[1]];
  if (area.crs === 'EPSG:3879') return xy;
  if (area.crs === 'EPSG:3067') return project(unproject(xy, area.crs), 'EPSG:3879');
  throw new Error('Unsupported workplace study coordinate system.');
}

export function scoreWorkplaceWalks(graph, area, jobs, testPoint, snappedHomes) {
  const selected = jobs.map((job) => {
    const { node, connectorMm } = graph.snapDestination(job.lon, job.lat);
    return { ...job, node, connectorMm, tree: graph.distancesTo(node) };
  });
  function walk(origin) {
    const record = { work1: null, work2: null };
    if (origin.node >= 0) {
      for (const job of selected) {
        if (job.tree && Number.isFinite(job.tree[origin.node]))
          record[job.id] = origin.connectorMm + job.tree[origin.node] + job.connectorMm;
      }
    }
    return record;
  }
  const homes = snappedHomes ? new Map(snappedHomes.map(([id, origin]) => [id, walk(origin)])) : null;
  return {
    homes,
    testHome: testPoint ? walk(graph.snap(gridPoint(testPoint, area))) : null,
    version: graph.metadata.version,
    sourceTimestamp: graph.metadata.sourceTimestamp,
    maxConnectorMetres: MAX_CONNECTOR_MM / 1000,
    jobs: selected.map(({ id, lon, lat, node, connectorMm }) => ({
      id,
      lon,
      lat,
      node,
      connectorMm,
      status: node < 0 ? 'beyond-snap-limit' : 'snapped'
    }))
  };
}

let loading;
const homeCache = new Map();
const cityInputs = new Map();
function unpackCityInput(message) {
  if (message.drop) cityInputs.delete(message.drop);
  if (message.packed) cityInputs.set(message.key, message.packed);
  const input = cityInputs.get(message.key);
  if (!input) throw new Error('City analysis input expired.');
  return input;
}
async function load() {
  if (!loading)
    loading = (async () => {
      const response = await fetch(new URL('./espoo-walk.bin.gz', import.meta.url));
      if (!response.ok) throw new Error('Workplace graph download failed (' + response.status + ').');
      let buffer = await response.arrayBuffer();
      const header = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
      if (header[0] === 0x1f && header[1] === 0x8b) {
        const decoded = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
        buffer = await new Response(decoded).arrayBuffer();
      }
      return openWorkplaceGraph(buffer);
    })().catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    const { id, area, jobs, testPoint, kind } = data;
    try {
      if (kind === 'catchments' || kind === 'custom' || kind === 'routes' || kind === 'access') {
        const sites = unpackCityInput(data.sites);
        const homes = data.homes && unpackCityInput(data.homes);
        const graph = await load();
        let answer;
        if (kind === 'catchments') {
          answer = graph.city.catchments(homes, sites, data.limitMetres, data.selectedIds, data.focusId);
        } else if (kind === 'custom') {
          answer = graph.city.customDistances(homes, sites);
        } else {
          if (data.graphVersion && data.graphVersion !== graph.metadata.version)
            throw Error('Destination and walking graph editions differ.');
          if (data.entry && data.entry.graphVersion !== graph.metadata.version)
            throw Error('Housing and walking graph editions differ.');
          answer = graph.city.access(data.originPoint, sites, kind === 'routes', data.entry);
        }
        self.postMessage({ id, answer });
        return;
      }
      const graph = await load();
      if (kind === 'area') {
        self.postMessage({ id, answer: graph.areaNetwork(data.bounds) });
        return;
      }
      let homes = null;
      if (kind === 'homes') {
        homes = homeCache.get(area.key);
        if (!homes) {
          if (area.graphVersion && area.graphVersion !== graph.metadata.version)
            throw Error('Housing and walking graph editions differ.');
          homes = area.homes.map(([id, point, entry]) => [id, entry ?? graph.snap(gridPoint(point, area))]);
          if (homeCache.size >= 2) homeCache.delete(homeCache.keys().next().value);
          homeCache.set(area.key, homes);
        }
      }
      self.postMessage({ id, answer: scoreWorkplaceWalks(graph, area, jobs, testPoint, homes) });
    } catch (error) {
      self.postMessage({ id, error: error.message });
    }
  };
}
