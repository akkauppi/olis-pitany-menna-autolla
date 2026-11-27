// All routing and threshold comparisons use integer millimetres from the snapshot.
export class MinHeap {
  items = [];
  push(node, cost) {
    const item = [node, cost];
    let i = this.items.length;
    this.items.push(item);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent][1] <= cost) break;
      this.items[i] = this.items[parent];
      i = parent;
    }
    this.items[i] = item;
  }
  pop() {
    const first = this.items[0];
    const last = this.items.pop();
    if (!this.items.length) return first;
    let i = 0;
    while (2 * i + 1 < this.items.length) {
      let child = 2 * i + 1;
      if (child + 1 < this.items.length && this.items[child + 1][1] < this.items[child][1]) child++;
      if (last[1] <= this.items[child][1]) break;
      this.items[i] = this.items[child];
      i = child;
    }
    this.items[i] = last;
    return first;
  }
}

export function routesTo(site, incoming, maxMm = Infinity) {
  const distance = new Float64Array(incoming.length).fill(Infinity);
  const next = new Int32Array(incoming.length).fill(-1);
  const queue = new MinHeap();
  distance[site.node] = 0;
  queue.push(site.node, 0);
  while (queue.items.length) {
    const [v, cost] = queue.pop();
    if (distance[v] !== cost) continue;
    for (const [u, length] of incoming[v]) {
      const total = cost + length;
      if (total > maxMm || total >= distance[u]) continue;
      distance[u] = total;
      next[u] = v;
      queue.push(u, total);
    }
  }
  return { distance, next };
}

export function prepare(data) {
  const incoming = data.nodes.map(() => []);
  for (const [u, v, length] of data.edges) incoming[v].push([u, length]);
  const trees = data.sites.map((site) => routesTo(site, incoming));
  const attach = (origin) => ({
    ...origin,
    distances: trees.map((tree) => tree.distance[origin.node] + origin.connectorMm)
  });
  const cells = data.cells.map(attach);
  const buildings = data.buildings.filter((b) => b.cell >= 0 && b.units > 0).map(attach);
  return cohort({ data, trees, buildings, cells }, false);
}

export function cohort(base, residentialOnly) {
  const { data, trees } = base;
  const cells = base.cells.map((c) => ({ ...c, units: 0 }));
  const buildings = base.buildings.filter((b) => !residentialOnly || b.residentialUse);
  for (const b of buildings) cells[b.cell].units += b.units;
  const total = buildings.reduce((n, b) => n + b.units, 0);
  return { data, trees, buildings, cells, total };
}

export function siteIndices(mask, count) {
  return Array.from({ length: count }, (_, i) => i).filter((i) => mask & (1 << i));
}

export function nearest(origin, mask) {
  let distance = Infinity,
    site = -1;
  for (let i = 0; i < origin.distances.length; i++) {
    if (mask & (1 << i) && origin.distances[i] < distance) {
      distance = origin.distances[i];
      site = i;
    }
  }
  return { distance, site };
}

export function walk(model, origin, site) {
  if (site < 0 || !Number.isFinite(origin.distances[site])) return [];
  const points = [origin.point];
  for (let n = origin.node; n !== -1; n = model.trees[site].next[n]) points.push(model.data.nodes[n]);
  return points;
}

// One byte covers eight origins. Lookup tables let enumeration sum dwelling
// weights for the newly covered bits without revisiting every building per plan.
function coverageIndex(origins, sites, threshold) {
  const width = Math.ceil(origins.length / 8);
  const coverage = sites.map(() => new Uint8Array(width));
  const weights = Array.from({ length: width }, () => new Uint32Array(256));
  origins.forEach((origin, i) => {
    const byte = i >> 3,
      bit = 1 << i % 8;
    origin.distances.forEach((d, site) => {
      if (d <= threshold) coverage[site][byte] |= bit;
    });
    for (let pattern = 0; pattern < 256; pattern++) {
      if (pattern & bit) weights[byte][pattern] += origin.units;
    }
  });
  return { width, coverage, weights };
}

function addSite(index, site, previous, target) {
  let gain = 0;
  const added = index.coverage[site];
  for (let i = 0; i < target.length; i++) {
    target[i] = previous[i] | added[i];
    gain += index.weights[i][target[i] ^ previous[i]];
  }
  return gain;
}

export function enumerate(model, budget, metres) {
  const sites = model.data.sites;
  if (!Number.isInteger(budget) || budget < 1 || budget > Math.min(sites.length, 6) || sites.length > 24)
    throw new RangeError('Choose one to six sites from at most 24 candidates.');
  if (!Number.isFinite(metres) || metres < 0) throw new RangeError('Invalid walking limit.');
  const grid = coverageIndex(model.cells, sites, metres * 1000);
  const building = coverageIndex(model.buildings, sites, metres * 1000);
  const buffers = (index) => Array.from({ length: budget + 1 }, () => new Uint8Array(index.width));
  const gridBuffers = buffers(grid),
    buildingBuffers = buffers(building);
  let count = 1;
  for (let i = 1; i <= budget; i++) count = (count * (sites.length - i + 1)) / i;
  const masks = new Uint32Array(count),
    gridScores = new Uint32Array(count),
    buildingScores = new Uint32Array(count);
  const bestByGrid = new Map();
  let row = 0,
    bestGrid = 0,
    bestBuilding = 0;
  function visit(first, depth, mask, a, b) {
    if (depth === budget) {
      masks[row] = mask;
      gridScores[row] = a;
      buildingScores[row] = b;
      if (a > gridScores[bestGrid] || (a === gridScores[bestGrid] && b > buildingScores[bestGrid]))
        bestGrid = row;
      if (
        b > buildingScores[bestBuilding] ||
        (b === buildingScores[bestBuilding] && a > gridScores[bestBuilding])
      )
        bestBuilding = row;
      const current = bestByGrid.get(a);
      if (current === undefined || b > buildingScores[current]) bestByGrid.set(a, row);
      row++;
      return;
    }
    for (let i = first; i <= sites.length - (budget - depth); i++) {
      const ag = addSite(grid, i, gridBuffers[depth], gridBuffers[depth + 1]);
      const bg = addSite(building, i, buildingBuffers[depth], buildingBuffers[depth + 1]);
      visit(i + 1, depth + 1, mask | (1 << i), a + ag, b + bg);
    }
  }
  visit(0, 0, 0, 0, 0);
  const frontier = [];
  let high = -1;
  for (const [, i] of [...bestByGrid].sort((a, b) => b[0] - a[0])) {
    if (buildingScores[i] > high) {
      frontier.push(i);
      high = buildingScores[i];
    }
  }
  return { masks, gridScores, buildingScores, bestGrid, bestBuilding, frontier, count };
}

export function audit(model, mask, metres) {
  const threshold = metres * 1000;
  const cells = model.cells.map((c) => ({
    ...nearest(c, mask),
    both: 0,
    gridOnly: 0,
    buildingOnly: 0,
    neither: 0
  }));
  const totals = { both: 0, gridOnly: 0, buildingOnly: 0, neither: 0 };
  const buildings = model.buildings.map((b) => {
    const fine = nearest(b, mask);
    const c = cells[b.cell];
    const insideGrid = c.distance <= threshold,
      insideBuilding = fine.distance <= threshold;
    const group = insideGrid
      ? insideBuilding
        ? 'both'
        : 'gridOnly'
      : insideBuilding
        ? 'buildingOnly'
        : 'neither';
    c[group] += b.units;
    totals[group] += b.units;
    return { ...fine, group };
  });
  return { cells, buildings, totals };
}

// Evaluate both site choices at the very same building origins. The net
// difference in their scores hides units moving in opposite directions.
export function compareSiting(model, gridMask, buildingMask, metres) {
  const totals = { gained: 0, lost: 0, retained: 0, beyond: 0 };
  const changes = [];
  model.buildings.forEach((b, index) => {
    const gridPlan = nearest(b, gridMask),
      buildingPlan = nearest(b, buildingMask);
    const before = gridPlan.distance <= metres * 1000,
      after = buildingPlan.distance <= metres * 1000;
    const change = before ? (after ? 'retained' : 'lost') : after ? 'gained' : 'beyond';
    totals[change] += b.units;
    if (before !== after) changes.push({ index, change, gridPlan, buildingPlan });
  });
  changes.sort(
    (a, b) => model.buildings[b.index].units - model.buildings[a.index].units || a.index - b.index
  );
  return { totals, changes };
}
