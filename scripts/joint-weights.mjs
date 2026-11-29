// All comparisons are between 0–100 component points, in the category order supplied.
import { normalizedShares } from '../public/walks/access-score.js';

export const scoreTolerance = 1e-9;

function shares(raw) {
  const result = normalizedShares(raw);
  if (!result) throw new RangeError('Weights require a positive total throughout the box');
  return raw.map((_, i) => result[i]);
}

export function weightCorners(baseline, lower, upper) {
  if (!Array.isArray(baseline) || !baseline.length || baseline.length !== lower?.length ||
      baseline.length !== upper?.length) throw new RangeError('Mismatched weight vectors');
  for (let i = 0; i < baseline.length; i++) {
    if (![baseline[i], lower[i], upper[i]].every(Number.isFinite) || lower[i] < 0 ||
        lower[i] > baseline[i] || baseline[i] > upper[i] || (baseline[i] === 0 && upper[i] !== 0))
      throw new RangeError('Invalid raw weight bounds');
  }
  shares(lower);
  let vectors = [[]];
  for (let i = 0; i < baseline.length; i++) {
    const values = lower[i] === upper[i] ? [lower[i]] : [lower[i], upper[i]];
    vectors = vectors.flatMap(prefix => values.map(v => [...prefix, v]));
  }
  return {
    baseline: { raw: [...baseline], normalized: shares(baseline) },
    corners: vectors.map(raw => ({ raw, normalized: shares(raw) }))
  };
}

export function gapClassification(minimum, maximum) {
  if (minimum > scoreTolerance) return 'A always higher';
  if (maximum < -scoreTolerance) return 'B always higher';
  if (minimum < -scoreTolerance && maximum > scoreTolerance) return 'reversible';
  if (minimum >= -scoreTolerance && maximum <= scoreTolerance) return 'tied throughout';
  return 'touches a tie';
}

export function jointGap(componentsA, componentsB, box) {
  if (componentsA.length !== box.baseline.raw.length || componentsB.length !== componentsA.length ||
      ![...componentsA, ...componentsB].every(p => Number.isFinite(p) && p >= 0 && p <= 100))
    throw new RangeError('Expected one finite 0–100 point value per category');
  const differences = componentsA.map((a,i) => a - componentsB[i]);
  const gap = normalized => normalized.reduce((sum, w, i) => sum + w * differences[i], 0);
  let minimum = Infinity, maximum = -Infinity, minimizingCorner, maximizingCorner;
  for (const corner of box.corners) {
    const value = gap(corner.normalized);
    if (value < minimum) { minimum = value; minimizingCorner = corner; }
    if (value > maximum) { maximum = value; maximizingCorner = corner; }
  }
  return { baseline: gap(box.baseline.normalized), minimum, maximum, minimizingCorner, maximizingCorner,
    classification: gapClassification(minimum, maximum) };
}
