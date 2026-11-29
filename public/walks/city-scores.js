import { measuredWalk, walkCredit } from '../atlas/service-score.js';
import { recreationCategories } from './recreation.js';
import { CITY_CATEGORIES } from './city-data.js';

export function groupHomes(homes) {
  const cells = [],
    byKey = new Map();
  for (const [i, h] of homes.entries()) {
    const x = Math.floor(h.point[0] / 250) * 250 + 125,
      y = Math.floor(h.point[1] / 250) * 250 + 125,
      key = x + ',' + y;
    if (!byKey.has(key)) {
      byKey.set(key, cells.length);
      cells.push({ point: [x, y], units: 0, indices: [] });
    }
    h.cell = byKey.get(key);
    cells[h.cell].units += h.units;
    cells[h.cell].indices.push(i);
  }
  return cells;
}

// The same credit function applies to a single pin, all homes and the apartment-weighted map.
export function evaluateHome(state, jobResult, customPending) {
  const categories = [...CITY_CATEGORIES, 'custom'];
  const weights = categories.map((c) => state.weights[c] || 0);
  const recreation = recreationCategories.map(key => state.recreationWeights?.[key] ?? 0);
  const includeRecreation = recreation.some(weight => weight > 0);
  const jobs = state.jobs.filter((j) => j.weight > 0);
  const denominator = weights.reduce((a, b) => a + b, 0) + recreation.reduce((a, b) => a + b, 0) + jobs.reduce((a, j) => a + j.weight, 0);
  const ready =
    denominator > 0 &&
    (!customPending || !weights[CITY_CATEGORIES.length]) &&
    jobs.every((j) => jobResult?.jobs.find((v) => v.id === j.id)?.status === 'snapped');
  const limit = state.limit * 1000,
    workLimit = state.workLimit * 1000;
  return (home, custom, work) => {
    if (!ready || home.node < 0 || (includeRecreation && !home.recreation)) return NaN;
    if (
      state.rule === 'smooth' &&
      !home.distances.some(measuredWalk) &&
      !measuredWalk(custom) &&
      !recreation.some((weight, i) => weight > 0 && measuredWalk(home.recreation?.[i]?.distanceMm)) &&
      !jobs.some((j) => measuredWalk(work?.[j.id]))
    )
      return NaN;
    let sum = 0;
    for (let i = 0; i < CITY_CATEGORIES.length; i++)
      sum += weights[i] * walkCredit(home.distances[i], limit, state.rule);
    sum += weights[CITY_CATEGORIES.length] * walkCredit(custom, limit, state.rule);
    if (includeRecreation) for (const [i, weight] of recreation.entries())
      sum += weight * walkCredit(home.recreation[i]?.distanceMm, limit, state.rule);
    for (const job of jobs) sum += job.weight * walkCredit(work?.[job.id], workLimit, state.rule);
    return (100 * sum) / denominator;
  };
}
export function aggregate(homes, cells, evaluate, custom, work) {
  const scores = new Float32Array(homes.length),
    cellScores = new Float64Array(cells.length),
    units = new Uint32Array(cells.length);
  let total = 0,
    weighted = 0;
  for (let i = 0; i < homes.length; i++) {
    const h = homes[i],
      value = evaluate(h, custom?.distances[i], work?.get(h.id));
    scores[i] = value;
    if (!Number.isFinite(value)) continue;
    total += h.units;
    units[h.cell] += h.units;
    weighted += h.units * value;
    cellScores[h.cell] += h.units * value;
  }
  for (let c = 0; c < cells.length; c++) cellScores[c] = units[c] ? cellScores[c] / units[c] : NaN;
  return { scores, cellScores, mean: total ? weighted / total : null, scoredUnits: total };
}
