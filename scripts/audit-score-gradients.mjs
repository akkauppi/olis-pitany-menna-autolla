// Compare building pairs in projected metres using the same snapshots and scoring functions as the map.
// node scripts/audit-score-gradients.mjs [building-id building-id] > artifacts/score-gradients.json
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { HOME_PROFILES } from '../public/atlas/service-score.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { packCitySites } from '../public/atlas/city-routing.js';
import { project } from '../public/atlas/spatial.js';
import { decodeCityHomes, CITY_CATEGORIES } from '../public/walks/city-data.js';
import { evaluateHome } from '../public/walks/city-scores.js';
import { residentialScale } from '../public/walks/colour-scale.js';

const base = new URL('../public/atlas/', import.meta.url);
function unpack(name) {
  const data = gunzipSync(readFileSync(new URL(name, base)));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}
const { homes, metadata } = decodeCityHomes(unpack('city-homes.bin.gz'));
const catalogue = JSON.parse(readFileSync(new URL('espoo-services.json', base)));
const graph = openWorkplaceGraph(unpack('espoo-walk.bin.gz'));
if (metadata.serviceVersion !== catalogue.version || metadata.graphVersion !== graph.metadata.version)
  throw Error('The source editions differ.');

const ids = process.argv.slice(2);
if (!ids.length) ids.push('101591243V', '101591241T');
const [a, b] = ids.map((id) => homes.findIndex((h) => h.id === id));
if (ids.length !== 2 || a < 0 || b < 0 || a === b) throw Error('Supply two different scored building IDs.');
const metres = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const round = (n, places = 2) => (Number.isFinite(n) ? Number(n.toFixed(places)) : null);
function scoreCity(profile, limit, rule) {
  const evaluate = evaluateHome(
    { weights: profile.weights, limit, rule, jobs: [], workLimit: 3000 },
    null,
    false
  );
  const raw = Float32Array.from(homes, (h) => evaluate(h));
  const scale = residentialScale(raw, 'relative', rule);
  const rank = Float64Array.from(raw, scale.comparison);
  return { raw, rank };
}
const family = HOME_PROFILES.find((p) => p.id === 'family');
const threshold = scoreCity(family, 500, 'threshold');
const linear = scoreCity(family, 500, 'decay');
const gradual = scoreCity(family, 500, 'smooth');
function reading(scores, i) {
  return { raw: round(scores.raw[i], 3), comparison: round(scores.rank[i]) };
}

function pairRoutes(i, j, scores = threshold) {
  const origins = [homes[i], homes[j]];
  const walks = origins.map((origin, k) => {
    const dest = origins[1 - k];
    // A stored first leg is directed out of the property. Its reverse is unverified.
    if (dest.access) return null;
    const distance = origin.node < 0 || dest.node < 0 ? null : graph.distancesTo(dest.node)[origin.node];
    return distance == null ? null : round((origin.connectorMm + distance + dest.connectorMm) / 1000);
  });
  return {
    ids: origins.map((h) => h.id),
    straightM: round(metres(origins[0].point, origins[1].point)),
    walkM: walks,
    nodes: origins.map((h) => h.node),
    connectorsM: origins.map((h) => round(h.connectorMm == null ? NaN : h.connectorMm / 1000)),
    accessPath: origins.map((h) => Boolean(h.access)),
    scores: [i, j].map((k) => reading(scores, k)),
    unreachableCategories: origins.map((h) => h.distances.filter((d) => d === null).length)
  };
}

function servicesFrom(i) {
  const h = homes[i];
  return CITY_CATEGORIES.map((category, g) => {
    const site = catalogue.services[h.nearest[g]];
    if (!site) return { category, walkM: null };
    const entry = h.access ? { node: h.node, connectorMm: h.connectorMm, points: h.access.points } : null;
    const [trace] = graph.city.access(
      h.point,
      packCitySites([{ id: site.id, point: project([site.lon, site.lat]) }]),
      false,
      entry
    );
    if (trace.distanceMm !== h.distances[g])
      throw Error('Traced distance differs for ' + h.id + ' / ' + category);
    return { category, id: site.id, name: site.name, walkM: trace.distanceMm / 1000 };
  });
}

// Each unordered pair is visited once, irrespective of home archive order or tile boundaries.
function neighbourPairs(radius) {
  const buckets = new Map(),
    pairs = [];
  for (const [i, h] of homes.entries()) {
    const [x, y] = h.point.map((n) => Math.floor(n / radius));
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of buckets.get([x + dx, y + dy].join(',')) ?? []) {
          const distance = metres(h.point, homes[j].point);
          if (distance <= radius) pairs.push({ i, j, distance });
        }
      }
    const key = [x, y].join(',');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(i);
  }
  return pairs;
}
const pairs = neighbourPairs(50);
function summarize(pairs, scores) {
  const raw = [],
    ranks = [];
  const big = {
    pairs: 0,
    homes: new Set(),
    noRouteAtEitherHome: 0,
    zeroVsPositive: 0,
    sameCategoryEligibility: 0,
    bySoleCrossing: {}
  };
  for (const { i, j } of pairs) {
    const gap = Math.abs(scores.raw[i] - scores.raw[j]),
      rank = Math.abs(scores.rank[i] - scores.rank[j]);
    if (!Number.isFinite(rank)) continue;
    raw.push(gap);
    ranks.push(rank);
    if (Math.abs(Math.round(scores.rank[i]) - Math.round(scores.rank[j])) >= 35) {
      big.pairs++;
      big.homes.add(i);
      big.homes.add(j);
      const changed = CITY_CATEGORIES.filter((category, g) => {
        const within = (h) => h.distances[g] !== null && h.distances[g] <= 500000;
        return family.weights[category] > 0 && within(homes[i]) !== within(homes[j]);
      });
      if (!changed.length) big.sameCategoryEligibility++;
      if (changed.length === 1) big.bySoleCrossing[changed[0]] = (big.bySoleCrossing[changed[0]] || 0) + 1;
      if (Math.min(scores.raw[i], scores.raw[j]) === 0) big.zeroVsPositive++;
      if ([i, j].some((k) => homes[k].distances.every((d) => d === null))) big.noRouteAtEitherHome++;
    }
  }
  function quantiles(items) {
    items.sort((a, b) => a - b);
    return [0.5, 0.9, 0.95, 0.99, 1].map((q) => round(items[Math.ceil(q * items.length) - 1]));
  }
  return {
    eligiblePairs: raw.length,
    omittedPairs: pairs.length - raw.length,
    rawGapP50P90P95P99Max: quantiles(raw),
    comparisonGapP50P90P95P99Max: quantiles(ranks),
    displayedGapAtLeast35: { ...big, homes: big.homes.size }
  };
}
function extremes(scores) {
  const ranked = pairs.filter(({ i, j }) => Number.isFinite(scores.rank[i] - scores.rank[j]));
  ranked.sort(
    (a, b) =>
      Math.abs(scores.rank[b.i] - scores.rank[b.j]) - Math.abs(scores.rank[a.i] - scores.rank[a.j])
  );
  const used = new Set(),
    selected = [];
  for (const { i, j } of ranked) {
    if (used.has(i) || used.has(j)) continue;
    selected.push(pairRoutes(i, j, scores));
    used.add(i);
    used.add(j);
    if (selected.length === 5) break;
  }
  return selected;
}
const settings = [];
for (const profile of HOME_PROFILES)
  for (const rule of ['smooth', 'decay', 'threshold'])
    for (const limit of [250, 350, 500, 750, 1000]) {
      const scores =
        profile === family && limit === 500
          ? { smooth: gradual, decay: linear, threshold }[rule]
          : scoreCity(profile, limit, rule);
      settings.push({
        profile: profile.id,
        limit,
        rule,
        buildings: [reading(scores, a), reading(scores, b)]
      });
    }
console.log(
  JSON.stringify(
    {
      housingVersion: metadata.version,
      graphVersion: metadata.graphVersion,
      catalogueVersion: metadata.serviceVersion,
      scenario: { profile: family.id, weights: family.weights, limit: 500, workplaces: [] },
      example: { ...pairRoutes(a, b), services: [servicesFrom(a), servicesFrom(b)], settings },
      city: {
        housingCount: homes.length,
        homesWithNoVertex: homes.filter((h) => h.node < 0).length,
        snappedHomesReachingNoCategory: homes.filter(
          (h) => h.node >= 0 && h.distances.every((d) => d === null)
        ).length,
        thresholdWithin30m: summarize(
          pairs.filter((p) => p.distance <= 30),
          threshold
        ),
        gradualWithin30m: summarize(
          pairs.filter((p) => p.distance <= 30),
          gradual
        ),
        thresholdWithin50m: summarize(pairs, threshold),
        gradualWithin50m: summarize(pairs, gradual),
        thresholdOnSame50mPairs: summarize(
          pairs.filter(({ i, j }) => Number.isFinite(gradual.raw[i]) && Number.isFinite(gradual.raw[j])),
          threshold
        ),
        gradualEligibleHomes: gradual.raw.filter(Number.isFinite).length,
        largestThresholdGapsWithoutRepeatedBuildings: extremes(threshold),
        largestGradualGapsWithoutRepeatedBuildings: extremes(gradual)
      }
    },
    null,
    2
  )
);
