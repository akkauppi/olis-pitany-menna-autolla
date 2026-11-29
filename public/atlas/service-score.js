import { serviceGroups } from './service-catalogue.js';
import { MinHeap, routesTo } from './model.js';

function checkPoint(point) {
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) {
    throw new Error('Expected an easting and northing in local projected metres.');
  }
}

// A balanced 2-D tree makes snapping a new service independent of earlier selections.
function pointTree(nodes, indices, depth = 0) {
  if (!indices.length) return null;
  const axis = depth % 2;
  indices.sort((a, b) => nodes[a][axis] - nodes[b][axis] || a - b);
  const mid = indices.length >> 1;
  return {
    node: indices[mid],
    axis,
    left: pointTree(nodes, indices.slice(0, mid), depth + 1),
    right: pointTree(nodes, indices.slice(mid + 1), depth + 1)
  };
}

function snap(point, nodes, tree) {
  checkPoint(point);
  let best = -1,
    squared = Infinity;
  function visit(branch) {
    if (!branch) return;
    const target = nodes[branch.node];
    const dx = point[0] - target[0],
      dy = point[1] - target[1];
    const d = dx * dx + dy * dy;
    if (d < squared || (d === squared && branch.node < best)) {
      squared = d;
      best = branch.node;
    }
    const delta = point[branch.axis] - target[branch.axis];
    visit(delta <= 0 ? branch.left : branch.right);
    if (delta * delta <= squared) visit(delta <= 0 ? branch.right : branch.left);
  }
  visit(tree);
  return { node: best, connectorMm: best === -1 ? null : Math.round(1000 * Math.sqrt(squared)) };
}

function scoreOrigins(origins, sites, keys, threshold, distanceTo) {
  let union = 0;
  const covered = [];
  for (const origin of origins) {
    const units = origin.units;
    if (!Number.isSafeInteger(units) || units <= 0) continue;
    let selectedCount = 0,
      owner = null;
    covered.length = 0;
    for (const site of sites) {
      if (distanceTo(origin, site) > threshold) continue;
      covered.push(site);
      site.report[keys.total] += units;
      if (site.report.selected) {
        selectedCount++;
        owner = site;
      }
    }
    if (selectedCount) {
      union += units;
      if (selectedCount === 1) owner.report[keys.unique] += units;
    } else {
      for (const site of covered) site.report[keys.marginal] += units;
    }
  }
  return union;
}

// Run one reverse, multi-source search for a category. The initial cost at a service
// already includes its connector. Equal distances choose the lexically first ID.
function categoryRoutes(sites, incoming) {
  if (!sites.length) return null;
  const distance = new Float64Array(incoming.length).fill(Infinity);
  const owner = new Int32Array(incoming.length).fill(-1);
  const queue = new MinHeap();
  const ids = sites.map((s) => s.id);
  function offer(node, cost, rank) {
    if (cost > distance[node] || (cost === distance[node] && rank >= owner[node])) return;
    distance[node] = cost;
    owner[node] = rank;
    queue.push(node, cost);
  }
  sites.forEach((site, rank) => {
    if (site.node >= 0) offer(site.node, site.connectorMm, rank);
  });
  while (queue.items.length) {
    const [node, cost] = queue.pop();
    if (cost !== distance[node]) continue;
    const rank = owner[node];
    for (const [previous, length] of incoming[node]) offer(previous, cost + length, rank);
  }
  return { distance, owner, ids };
}

function homeAccess(home, categories, trees, threshold) {
  const nearest = categories.map((category) => {
    const tree = trees.get(category);
    const rank = tree?.owner[home.node];
    if (rank === undefined || rank < 0 || !Number.isFinite(home.connectorMm)) {
      return { category, id: null, distanceMm: null, within: false };
    }
    const distanceMm = tree.distance[home.node] + home.connectorMm;
    return { category, id: tree.ids[rank], distanceMm, within: distanceMm <= threshold };
  });
  const categoriesReached = nearest.reduce((total, service) => total + Number(service.within), 0);
  return {
    id: home.id,
    units: home.units,
    point: home.point,
    nearest,
    categoriesReached,
    all: categories.length > 0 && categoriesReached === categories.length
  };
}

const GRID = { total: 'gridUnits', unique: 'gridUniqueUnits', marginal: 'gridMarginalUnits' };
const BUILDING = { total: 'buildingUnits', unique: 'buildingUniqueUnits', marginal: 'buildingMarginalUnits' };

export function makeServiceScorer(data) {
  const nodes = data.nodes;
  const tree = pointTree(
    nodes,
    nodes.map((_, i) => i)
  );
  const incoming = nodes.map(() => []),
    outgoing = nodes.map(() => []);
  for (const [from, to, mm] of data.edges) {
    incoming[to].push([from, mm]);
    outgoing[from].push([to, mm]);
  }

  // Coverage only needs routes within the threshold. Store a compact origin ×
  // service-node table and search from whichever side has fewer uncached nodes.
  const originIndex = new Map(),
    originNodes = [],
    routes = new Map();
  const categoryCache = new Map();
  let savedThreshold = -1,
    lastKey = null,
    lastCore = null,
    lastTrees = null;
  function indexModel(model) {
    const oldSize = originNodes.length;
    for (const list of [model.cells, model.buildings]) {
      for (const origin of list) {
        const n = origin.node;
        if (Number.isInteger(n) && n >= 0 && n < nodes.length && !originIndex.has(n)) {
          originIndex.set(n, originNodes.length);
          originNodes.push(n);
        }
      }
    }
    if (oldSize !== originNodes.length) routes.clear();
  }
  function fillCoverageRows(reports, threshold) {
    if (threshold > savedThreshold) {
      routes.clear();
      savedThreshold = threshold;
    }
    const missing = [...new Set(reports.map((s) => s.node).filter((n) => n >= 0 && !routes.has(n)))];
    if (!missing.length) return;
    if (missing.length <= originNodes.length) {
      for (const node of missing) {
        const { distance } = routesTo({ node }, incoming, savedThreshold);
        routes.set(
          node,
          Float64Array.from(originNodes, (origin) => distance[origin])
        );
      }
    } else {
      const rows = missing.map((node) => {
        const row = new Float64Array(originNodes.length);
        routes.set(node, row);
        return row;
      });
      originNodes.forEach((node, i) => {
        const { distance } = routesTo({ node }, outgoing, savedThreshold);
        missing.forEach((target, j) => {
          rows[j][i] = distance[target];
        });
      });
    }
  }
  function distanceTo(origin, site) {
    const slot = originIndex.get(origin.node);
    if (slot === undefined || !Number.isFinite(origin.connectorMm)) return Infinity;
    let shortest = Infinity;
    for (const endpoint of site.endpoints) {
      const d = endpoint.distances?.[slot];
      if (d !== undefined) shortest = Math.min(shortest, d + endpoint.connectorMm);
    }
    return origin.connectorMm + shortest;
  }
  function categoryTrees(categories, reports) {
    const trees = new Map();
    for (const category of categories) {
      const chosen = reports
        .filter((s) => s.selected && serviceGroups(s).includes(category))
        .flatMap((s) => s.entrances ? s.entrances.map((e) => ({ ...e, id: s.id })) : [s])
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const key = JSON.stringify(chosen.map((s) => [s.id, s.node, s.connectorMm]));
      let entry = categoryCache.get(category);
      if (entry?.key !== key) {
        entry = { key, tree: categoryRoutes(chosen, incoming) };
        categoryCache.set(category, entry);
      }
      trees.set(category, entry.tree);
    }
    return trees;
  }
  function score(model, locations, selectedIds, requiredCategories, limitMetres, testPoint = null) {
    if (!Number.isFinite(limitMetres) || limitMetres < 0) throw new RangeError('Invalid walking limit.');
    const threshold = Math.round(limitMetres * 1000);
    const selected = new Set(selectedIds),
      categories = [...new Set(requiredCategories)];
    // Keep point picking cheap even when callers construct fresh input arrays.
    // Include projection-dependent fields, unit weights and IDs so in-place edits invalidate results.
    const key = JSON.stringify([
      threshold,
      categories,
      locations.map((s) => [s.id, s.name, s.category, s.schoolLevels, s.mode, s.ref, s.pointSource, s.point, s.accessPoints, selected.has(s.id)]),
      model.cells.map((c) => [c.node, c.connectorMm, c.units]),
      model.buildings.map((b) => [b.id, b.node, b.connectorMm, b.units, b.residentialUse, b.point])
    ]);
    if (key !== lastKey) {
      indexModel(model);
      const reports = locations.map((loc) => {
        const { node, connectorMm } = snap(loc.point, nodes, tree);
        return {
          id: loc.id,
          name: loc.name,
          mode: loc.mode,
          ref: loc.ref,
          pointSource: loc.pointSource,
          category: loc.category,
          schoolLevels: loc.schoolLevels,
          accessPoints: loc.accessPoints,
          entrances: loc.accessPoints?.map((p) => snap(p, nodes, tree)),
          point: loc.point,
          node,
          connectorMm,
          selected: selected.has(loc.id),
          gridUnits: 0,
          buildingUnits: 0,
          gridUniqueUnits: 0,
          buildingUniqueUnits: 0,
          gridMarginalUnits: 0,
          buildingMarginalUnits: 0
        };
      });
      const sites = reports.map((report) => ({ report, endpoints: report.entrances ?? [report] }));
      fillCoverageRows(sites.flatMap((s) => s.endpoints), threshold);
      for (const site of sites)
        site.endpoints = site.endpoints.map((e) => ({ connectorMm: e.connectorMm, distances: routes.get(e.node) }));
      const union = {
        gridUnits: scoreOrigins(model.cells, sites, GRID, threshold, distanceTo),
        buildingUnits: scoreOrigins(model.buildings, sites, BUILDING, threshold, distanceTo)
      };
      const trees = categoryTrees(categories, reports);
      const homes = model.buildings
        .filter((b) => b.residentialUse)
        .map((b) => homeAccess(b, categories, trees, threshold));
      let residentialUnits = 0,
        residentialUnitsAll = 0;
      for (const home of homes) {
        if (!Number.isSafeInteger(home.units) || home.units <= 0) continue;
        residentialUnits += home.units;
        if (home.all) residentialUnitsAll += home.units;
      }
      lastCore = { locations: reports, union, homes, residentialUnits, residentialUnitsAll };
      lastTrees = trees;
      lastKey = key;
    }
    const testHome =
      testPoint === null
        ? null
        : homeAccess(
            { id: null, units: null, point: testPoint, ...snap(testPoint, nodes, tree) },
            categories,
            lastTrees,
            threshold
          );
    return { ...lastCore, testHome };
  }
  // A forward search retains a predecessor for drawing the same walks as the score table.
  function trace(origin, destinations) {
    const start = Number.isInteger(origin.node) ? origin : { ...origin, ...snap(origin.point, nodes, tree) };
    if (start.node < 0 || !destinations.length) return [];
    const { distance, next } = routesTo(start, outgoing);
    return destinations.map((d) => {
      const endpoint = snap(d.point, nodes, tree);
      if (endpoint.node < 0 || !Number.isFinite(distance[endpoint.node]))
        return { ...d, points: [], distanceMm: null };
      const points = [d.point];
      for (let i = endpoint.node; i >= 0; i = next[i]) points.push(nodes[i]);
      if (start.approachPoints)
        for (let i = start.approachPoints.length - 2; i >= 0; i--) points.push(start.approachPoints[i]);
      points.push(start.point);
      return {
        ...d,
        points: points.reverse(),
        distanceMm: start.connectorMm + distance[endpoint.node] + endpoint.connectorMm
      };
    });
  }
  return { score, trace };
}

// Illustrative editable weights, ordered by common activities and local services.
export const SCHOOL_STAGES = ['primary', 'lowerSecondary', 'upperSecondary'];
export function schoolWeights(total, shares = [1, 1, 1]) {
  const sum = shares.reduce((a, b) => a + b, 0);
  return Object.fromEntries(SCHOOL_STAGES.map((key, i) => [key, sum ? total * shares[i] / sum : 0]));
}
function profile(id, label, labelFi, grocery, pharmacy, library, school, kindergarten, bus, rail, custom) {
  return Object.freeze({
    id,
    label,
    labelFi,
    weights: Object.freeze({ grocery, pharmacy, library, ...schoolWeights(school), kindergarten, bus, rail, custom })
  });
}

export const HOME_PROFILES = Object.freeze([
  profile('everyday', 'Everyday errands', 'Arjen asiointi', 5, 3, 1, 0, 0, 2, 1, 0),
  profile('family', 'Family with children', 'Lapsiperhe', 4, 2, 2, 5, 5, 2, 1, 0),
  profile('student', 'Student using transit', 'Joukkoliikennettä käyttävä opiskelija', 4, 1, 4, 0, 0, 2, 3, 0),
  profile('ageing', 'Ageing in place', 'Ikääntyminen omassa kodissa', 5, 5, 2, 0, 0, 2, 1, 0)
]);

export function measuredWalk(distanceMm) {
  return Number.isFinite(distanceMm) && distanceMm >= 0;
}

export function walkCredit(distanceMm, targetMm, rule) {
  if (!measuredWalk(distanceMm)) return 0;
  if (targetMm === 0) return Number(distanceMm === 0);
  if (rule === 'smooth') return 2 ** (-distanceMm / targetMm);
  if (distanceMm > targetMm) return 0;
  return rule === 'decay' ? 1 - distanceMm / targetMm : 1;
}

export function homeScore(home, weights, limitMetres, rule = 'threshold') {
  if (!Number.isFinite(limitMetres) || limitMetres < 0) throw new RangeError('Invalid walking limit.');
  if (!['threshold', 'decay', 'smooth'].includes(rule)) throw new Error('Unknown home scoring rule.');
  let total = 0,
    credit = 0;
  for (const weight of Object.values(weights)) {
    if (!Number.isFinite(weight) || weight < 0)
      throw new RangeError('Service weights must be finite and nonnegative.');
    total += weight;
  }
  if (total === 0 || (rule === 'smooth' && !home.nearest.some((n) => measuredWalk(n.distanceMm))))
    return null;
  const limitMm = Math.round(limitMetres * 1000);
  for (const { category, distanceMm } of home.nearest) {
    const weight = weights[category] || 0;
    credit += weight * walkCredit(distanceMm, limitMm, rule);
  }
  return (100 * credit) / total;
}
