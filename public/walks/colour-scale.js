// Five ordered colours with decreasing luminance, from teal to deep indigo.
const ramp = ['#58b8a5', '#20959a', '#267598', '#404e89', '#2f2258'];
const zeroColour = '#c6b8ab';
const missingColour = '#9195a1';

function displayValue(value, metric) {
  if (!Number.isFinite(value) || value < 0) return null;
  if (metric === 'count') return Number.isSafeInteger(value) ? value : null;
  if (value > 100) return null;
  if (value === 0) return 0;
  // Fractional positive scores below one get their own display key, labelled <1.
  return value < 1 ? 0.5 : Math.round(value);
}

// Split the remaining positive observations as evenly as available distinct values allow.
// Reserve at least one distinct value per remaining band. Never divide equal displayed scores.
function relativeBounds(levels, frequency, total) {
  const groups = Math.min(ramp.length, levels.length);
  const bounds = [];
  let at = 0;
  for (let remaining = groups; remaining > 1; remaining--) {
    const target = total / remaining;
    let count = frequency.get(levels[at]);
    const last = levels.length - remaining;
    while (at < last) {
      const next = count + frequency.get(levels[at + 1]);
      if (Math.abs(next - target) >= Math.abs(count - target)) break;
      count = next;
      at++;
    }
    bounds.push(levels[at++]);
    total -= count;
  }
  if (groups) bounds.push(levels.at(-1));
  return bounds;
}

/**
 * The input supplies the comparison population; every entry counts once.
 * A score uses displayed whole points, with 0.5 representing 0 < score < 1.
 * Counts use exact nonnegative integers. Relative bands contain observed positive
 * display levels. A value above the reference maximum takes the highest band.
 * Fixed residential bands cover (0, 20], (20, 40], …, (80, 100] in displayed points.
 * min/max are observed display levels. lower is exclusive and upper inclusive.
 */
export function makeColourScale(values, mode = 'relative', metric = 'score') {
  if (mode !== 'relative' && mode !== 'fixed') throw new RangeError('Unknown colour scale.');
  if (metric !== 'score' && metric !== 'count') throw new RangeError('Unknown colour metric.');
  if (mode === 'fixed' && metric === 'count') throw new RangeError('Fixed bands require a 0–100 home score.');
  const frequency = new Map();
  const zero = { kind: 'zero', count: 0, colour: zeroColour };
  const missing = { kind: 'missing', count: 0, colour: missingColour };
  let total = 0;
  for (const v of values) {
    const key = displayValue(v, metric);
    if (key === null) missing.count++;
    else if (key === 0) zero.count++;
    else {
      frequency.set(key, (frequency.get(key) || 0) + 1);
      total++;
    }
  }
  const levels = [...frequency.keys()].sort((a, b) => a - b);
  const bounds = mode === 'fixed' ? [20, 40, 60, 80, 100] : relativeBounds(levels, frequency, total);
  let at = 0;
  const bands = bounds.map((upper, i) => {
    const first = at;
    let count = 0;
    while (at < levels.length && levels[at] <= upper) count += frequency.get(levels[at++]);
    const shade = bounds.length === 1 ? 2 : Math.round((i * (ramp.length - 1)) / (bounds.length - 1));
    return {
      kind: 'positive',
      lower: i ? bounds[i - 1] : 0,
      upper,
      min: count ? levels[first] : null,
      max: count ? levels[at - 1] : null,
      count,
      colour: ramp[shade]
    };
  });
  const unranked = { kind: 'unranked', count: 0, colour: ramp[2] };
  function classify(value) {
    const key = displayValue(value, metric);
    if (key === null) return missing;
    if (key === 0) return zero;
    for (const band of bands) if (key <= band.upper) return band;
    return bands.at(-1) ?? unranked;
  }
  return { mode, metric, bands, zero, missing, classify, colour: (v) => classify(v).colour };
}

// One lookup per displayed raw score keeps panning, inspecting pins and drawing cells cheap.
// Slot 0 is an exact zero, slot 1 a positive score below one, and 2–101 are whole points.
function scoreSlot(value) {
  const displayed = displayValue(value, 'score');
  return displayed === null ? -1 : displayed === 0 ? 0 : Math.floor(displayed) + 1;
}

function midpointRanks(values) {
  const frequency = new Uint32Array(102);
  let size = 0;
  for (const value of values) {
    const slot = scoreSlot(value);
    if (slot < 0) continue;
    frequency[slot]++;
    size++;
  }
  const ranks = new Float64Array(frequency.length);
  let below = frequency[0];
  for (let slot = 1; slot < ranks.length; slot++) {
    // Tied homes receive the midpoint of their positions in the city/study population.
    ranks[slot] = size ? (100 * (below + frequency[slot] / 2)) / size : NaN;
    below += frequency[slot];
  }
  function comparison(value) {
    const slot = scoreSlot(value);
    if (slot < 0 || !size) return NaN;
    // A placed point below the entire reference still earns a positive score, shown as <1.
    return slot > 0 && ranks[slot] === 0 ? 0.5 : ranks[slot];
  }
  return { size, comparison };
}

// Anchor the comparison at 0, near the reference median, and 100. Capping either
// slope at two prevents a dense or identical reference population amplifying noise.
function medianComparison(values) {
  const sorted = Float64Array.from(values, (v) => (Number.isFinite(v) && v >= 0 && v <= 100 ? v : NaN))
    .filter(Number.isFinite)
    .sort();
  const size = sorted.length;
  const middle = Math.floor(size / 2);
  const median = size % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const anchor = Math.max(25, Math.min(75, median));
  function comparison(value) {
    if (!size || !Number.isFinite(value) || value < 0 || value > 100) return NaN;
    return value <= anchor ? (50 * value) / anchor : 50 + (50 * (value - anchor)) / (100 - anchor);
  }
  return { size, median, anchor, comparison };
}

export function residentialScale(values, mode = 'relative', rule = 'smooth') {
  const reference = rule === 'smooth' ? medianComparison(values) : midpointRanks(values);
  const { comparison } = reference;
  const score = mode === 'relative' ? comparison : (value) => value;
  const scale = makeColourScale(mode === 'relative' ? Float64Array.from(values, score) : values, mode);
  const classify = (raw) => scale.classify(score(raw));
  return { ...scale, ...reference, rule, score, classify, colour: (raw) => classify(raw).colour };
}
