// Every graph edge is directed and uses the length in millimetres stored in the city snapshot.
import { MinHeap } from './model.js';

export function packCityHomes(homes) {
  const nodes = new Int32Array(homes.length);
  const connectors = new Int32Array(homes.length);
  const units = new Float64Array(homes.length);
  for (let i = 0; i < homes.length; i++) {
    const h = homes[i];
    nodes[i] = Number.isInteger(h.node) ? h.node : -1;
    connectors[i] = Number.isInteger(h.connectorMm) && h.connectorMm >= 0 ? h.connectorMm : -1;
    if (!(Number.isFinite(h.units) && h.units >= 0)) throw new Error('Invalid home apartment count.');
    units[i] = h.units;
  }
  return { nodes, connectors, units };
}

function validPoint(p) {
  return p?.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

export function packCitySites(sites) {
  const accessPoints = new Map();
  const finalWalks = new Map();
  const ids = [],
    xy = new Float64Array(2 * sites.length);
  for (let i = 0; i < sites.length; i++) {
    if (!validPoint(sites[i].point)) throw new Error('Invalid projected destination point.');
    ids.push(sites[i].id);
    xy.set(sites[i].point, 2 * i);
    const legs = sites[i].finalWalks ?? (sites[i].finalWalk ? [sites[i].finalWalk] : null);
    if (legs) {
      if (legs.length !== (sites[i].accessPoints?.length ?? 1) || !legs.every(leg =>
        validPoint(leg.anchor) && Number.isSafeInteger(leg.lengthMm) && leg.lengthMm > 0 &&
        (leg.estimated || (leg.points?.length >= 2 && leg.points.every(validPoint))))) {
        throw new Error('Invalid destination walking leg.');
      }
      finalWalks.set(i, legs);
    }
    if (sites[i].accessPoints) {
      if (!sites[i].accessPoints.length || !sites[i].accessPoints.every(validPoint))
        throw new Error('Invalid station access points.');
      accessPoints.set(i, sites[i].accessPoints);
    }
  }
  if (new Set(ids).size !== ids.length) throw new Error('Destination IDs must be distinct.');
  return { ids, xy, accessPoints, finalWalks };
}

// A dense site can cover nearly every building. Store its home indices as a bit set
// when that is smaller than a list, especially for large thresholds and citywide comparisons.
function coverage(hits, size) {
  if (hits.length <= Math.ceil(size / 32)) return { indices: Int32Array.from(hits) };
  const bits = new Uint32Array(Math.ceil(size / 32));
  for (const h of hits) bits[h >>> 5] |= 1 << (h & 31);
  return { bits };
}

function eachHome(set, fn) {
  if (set.indices) {
    for (const h of set.indices) fn(h);
    return;
  }
  for (let i = 0; i < set.bits.length; i++) {
    let bits = set.bits[i];
    while (bits) {
      const low = bits & -bits;
      fn(i * 32 + 31 - Math.clz32(low));
      bits ^= low;
    }
  }
}

export function buildCityRouting({ xy, offsets, from, length, origin, snap }) {
  const n = offsets.length - 1;
  const indexCache = new WeakMap(),
    snapCache = new WeakMap();
  const reachCache = new WeakMap(),
    customCache = new WeakMap();
  let shortDistances, outgoing, forward;

  function homesByNode(homes) {
    let cached = indexCache.get(homes);
    if (cached) return cached;
    const first = new Int32Array(n).fill(-1),
      next = new Int32Array(homes.nodes.length);
    for (let h = 0; h < next.length; h++) {
      const node = homes.nodes[h];
      if (node < 0 || node >= n || homes.connectors[h] < 0) continue;
      next[h] = first[node];
      first[node] = h;
    }
    cached = { first, next };
    indexCache.set(homes, cached);
    return cached;
  }

  function snappedSites(sites) {
    let cache = snapCache.get(sites);
    if (cache) return cache;
    cache = sites.ids.map((id, i) => {
      const point = [sites.xy[2 * i], sites.xy[2 * i + 1]];
      const points = sites.accessPoints?.get(i) ?? [point];
      return { id, entrances: points.map((point, j) => {
        const leg = sites.finalWalks?.get(i)?.[j];
        const attachment = snap(leg?.anchor ?? point);
        return { point, leg, node: attachment.node, connectorMm: attachment.connectorMm + (leg?.lengthMm ?? 0) };
      }) };
    });
    snapCache.set(sites, cache);
    return cache;
  }

  function catchment(homes, byNode, site, limit) {
    const hits = [];
    let count = 0;
    const entrances = site.entrances;
    shortDistances ??= new Float64Array(n).fill(Infinity);
    const queue = new MinHeap(), touched = [];
    for (const { node, connectorMm } of entrances) {
      if (node < 0 || connectorMm > limit || connectorMm >= shortDistances[node]) continue;
      if (!Number.isFinite(shortDistances[node])) touched.push(node);
      queue.push(node, connectorMm);
      shortDistances[node] = connectorMm;
    }
    while (queue.items.length) {
      const [v, cost] = queue.pop();
      if (cost !== shortDistances[v]) continue;
      for (let h = byNode.first[v]; h !== -1; h = byNode.next[h]) {
        if (cost + homes.connectors[h] <= limit) {
          hits.push(h);
          count += homes.units[h];
        }
      }
      for (let e = offsets[v]; e < offsets[v + 1]; e++) {
        const u = from[e],
          d = cost + length[e];
        if (d > limit || d >= shortDistances[u]) continue;
        if (!Number.isFinite(shortDistances[u])) touched.push(u);
        shortDistances[u] = d;
        queue.push(u, d);
      }
    }
    for (const node of touched) shortDistances[node] = Infinity;
    return { count, ...coverage(hits, homes.nodes.length) };
  }

  function catchments(homes, sites, limitMetres, selectedIds = [], focusId = null) {
    if (!Number.isFinite(limitMetres) || limitMetres < 0) throw new Error('Invalid walking limit.');
    const limit = Math.floor(limitMetres * 1000);
    let cache = reachCache.get(homes);
    if (!cache) reachCache.set(homes, (cache = new WeakMap()));
    let entry = cache.get(sites);
    if (entry?.limit !== limit) {
      const index = homesByNode(homes);
      const sets = snappedSites(sites).map((site) => catchment(homes, index, site, limit));
      entry = { limit, sets, counts: sets.map((set) => set.count) };
      cache.set(sites, entry);
    }
    const selected = new Set(selectedIds);
    const cover = new Uint32Array(homes.nodes.length);
    let union = 0;
    for (let s = 0; s < sites.ids.length; s++) {
      if (!selected.has(sites.ids[s])) continue;
      eachHome(entry.sets[s], (h) => {
        if (cover[h]++ === 0) union += homes.units[h];
      });
    }
    const additional = !selected.size
      ? entry.counts.slice()
      : entry.sets.map((set, i) => {
          const needed = selected.has(sites.ids[i]) ? 1 : 0;
          let sum = 0;
          eachHome(set, (h) => {
            if (cover[h] === needed) sum += homes.units[h];
          });
          return sum;
        });
    const hits = [];
    const focus = sites.ids.indexOf(focusId);
    if (focus >= 0) eachHome(entry.sets[focus], (h) => hits.push(h));
    return { counts: entry.counts.slice(), additional, union, reachable: Int32Array.from(hits).sort() };
  }

  function customDistances(homes, sites) {
    let cache = customCache.get(homes);
    if (!cache) customCache.set(homes, (cache = new WeakMap()));
    if (cache.has(sites)) return cache.get(sites);
    const distances = new Int32Array(homes.nodes.length).fill(-1);
    const nearest = new Int32Array(homes.nodes.length).fill(-1);
    const answer = { distances, nearest };
    const options = snappedSites(sites);
    if (options.length && distances.length) {
      const distance = new Float64Array(n).fill(Infinity),
        winner = new Int32Array(n).fill(-1);
      const queue = new MinHeap();
      function improve(v, cost, index) {
        if (cost > distance[v] || (cost === distance[v] && index >= winner[v])) return;
        distance[v] = cost;
        winner[v] = index;
        queue.push(v, cost);
      }
      for (let i = 0; i < options.length; i++) {
        for (const entrance of options[i].entrances) {
          if (entrance.node >= 0) improve(entrance.node, entrance.connectorMm, i);
        }
      }
      while (queue.items.length) {
        const [v, cost] = queue.pop();
        if (cost !== distance[v]) continue;
        for (let e = offsets[v]; e < offsets[v + 1]; e++) improve(from[e], cost + length[e], winner[v]);
      }
      for (let h = 0; h < distances.length; h++) {
        const v = homes.nodes[h];
        if (homes.connectors[h] < 0 || !Number.isFinite(distance[v])) continue;
        nearest[h] = winner[v];
        distances[h] = distance[v] + homes.connectors[h];
      }
    }
    cache.set(sites, answer);
    return answer;
  }

  function forwardIndex() {
    if (outgoing) return outgoing;
    const start = new Uint32Array(n + 1);
    for (const u of from) start[u + 1]++;
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const cursor = start.slice(0, n),
      to = new Uint32Array(from.length),
      lengths = new Uint32Array(from.length);
    for (let v = 0; v < n; v++) {
      for (let e = offsets[v]; e < offsets[v + 1]; e++) {
        const position = cursor[from[e]]++;
        to[position] = v;
        lengths[position] = length[e];
      }
    }
    outgoing = { start, to, lengths };
    return outgoing;
  }

  // Resume the same forward tree when an inspect view asks for more destinations.
  function pathsFrom(node, options) {
    const { start, to, lengths } = forwardIndex();
    if (forward?.origin !== node) {
      const distance = new Float64Array(n).fill(Infinity),
        previous = new Int32Array(n).fill(-1);
      const settled = new Uint8Array(n),
        queue = new MinHeap();
      distance[node] = 0;
      queue.push(node, 0);
      forward = { origin: node, distance, previous, settled, queue };
    }
    const { distance, previous, settled, queue } = forward;
    const wanted = new Set();
    for (const site of options) if (site.node >= 0 && !settled[site.node]) wanted.add(site.node);
    while (wanted.size && queue.items.length) {
      const [u, cost] = queue.pop();
      if (cost !== distance[u]) continue;
      settled[u] = 1;
      wanted.delete(u);
      for (let e = start[u]; e < start[u + 1]; e++) {
        const v = to[e],
          total = cost + lengths[e];
        if (total >= distance[v]) continue;
        distance[v] = total;
        previous[v] = u;
        queue.push(v, total);
      }
    }
    return forward;
  }

  function access(originPoint, sites, draw = false, entry = null) {
    if (!validPoint(originPoint)) throw new Error('Invalid projected origin point.');
    const start = entry ?? snap(originPoint),
      options = snappedSites(sites);
    const targets = options.flatMap(site => site.entrances);
    const tree = start.node >= 0 && targets.some(p => p.node >= 0) ? pathsFrom(start.node, targets) : null;
    return options.map((site) => {
      let arrival = null, best = Infinity;
      for (const endpoint of site.entrances) {
        if (endpoint.node < 0 || !tree) continue;
        const cost = tree.distance[endpoint.node] + endpoint.connectorMm;
        if (cost < best) { best = cost; arrival = endpoint; }
      }
      const distanceMm = arrival ? start.connectorMm + best : null;
      if (!draw) return { id: site.id, distanceMm };
      const points = [];
      if (distanceMm !== null) {
        for (let v = arrival.node; v !== -1; v = tree.previous[v])
          points.push([origin[0] + xy[2 * v] / 1000, origin[1] + xy[2 * v + 1] / 1000]);
        // Network vertices are still in reverse order. The entry path already
        // ends at start.node, so append only the preceding vertices here.
        if (entry) for (let i = entry.points.length - 2; i >= 0; i--) points.push(entry.points[i]);
        points.push([originPoint[0], originPoint[1]]);
        points.reverse();
        if (arrival.leg) {
          points.push(arrival.leg.anchor);
          if (arrival.leg.points) points.push(...arrival.leg.points.slice(1));
        } else points.push(arrival.point.slice());
      }
      return { id: site.id, distanceMm, points, ...(arrival?.leg?.estimated && { terminalPoint: arrival.point }) };
    });
  }

  return { catchments, customDistances, access };
}
