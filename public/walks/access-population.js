// All rows belong to one declared housing stock and scoring scenario. Pins have zero mass.
function apartmentCount(row) {
  if (!Number.isSafeInteger(row.units) || row.units < 0) throw new RangeError('Invalid apartment count');
  return row.units;
}

const isPoint = value => Number.isFinite(value) && value >= 0 && value <= 100;

export function aggregatePopulation(rows) {
  let apartments = 0, includedApartments = 0, lowerSum = 0, upperSum = 0, recordedSum = 0;
  let pending = false, error = false, invalid = false, allExact = true;
  const routeCounts = { complete: 0, partial: 0, none: 0, unresolved_origin: 0 };
  for (const row of rows) {
    const n = apartmentCount(row);
    if (!n) continue;
    const result = row.result;
    apartments += n;
    const coverage = result?.routeCoverage ?? (result?.reason === 'origin_unresolved' ? 'unresolved_origin' : 'none');
    routeCounts[coverage] += n;
    if (result?.status !== 'complete') allExact = false;
    if (result?.status === 'invalid') invalid = true;
    else if (result?.status === 'pending') pending = true;
    else if (result?.reason === 'origin_unresolved') upperSum += 100 * n;
    else if (isPoint(result?.lower) && isPoint(result?.upper) && result.lower <= result.upper) {
      lowerSum += result.lower * n;
      upperSum += result.upper * n;
    } else error = true;
    if (isPoint(result?.recordedCandidateScore)) {
      includedApartments += n;
      recordedSum += n * result.recordedCandidateScore;
    }
  }
  let status = allExact ? 'complete' : 'bounded';
  if (!apartments) status = 'empty';
  else if (invalid) status = 'invalid';
  else if (error) status = 'unavailable';
  else if (pending) status = 'pending';
  const ready = status === 'bounded' || status === 'complete';
  return {
    status, apartments, routeCounts, includedApartments, excludedApartments: apartments - includedApartments,
    lower: ready ? lowerSum / apartments : null, upper: ready ? upperSum / apartments : null,
    score: status === 'complete' ? lowerSum / apartments : null,
    recordedCandidateMean: ready && includedApartments ? recordedSum / includedApartments : null
  };
}

export function buildWeightedReference(rows, { referenceId, metric = 'recordedCandidateScore' } = {}) {
  if (!referenceId || !['recordedCandidateScore', 'score'].includes(metric)) throw new TypeError('Invalid reference definition');
  const mass = new Map();
  let apartments = 0, totalApartments = 0;
  let ready = true;
  for (const row of rows) {
    const units = apartmentCount(row);
    if (!units) continue;
    totalApartments += units;
    const result = row.result;
    if (result?.status === 'pending' || result?.status === 'invalid' ||
        (result?.status === 'unavailable' && result.reason !== 'origin_unresolved')) ready = false;
    const value = result?.[metric];
    if (!isPoint(value)) continue;
    apartments += units;
    mass.set(value, (mass.get(value) ?? 0) + units);
  }
  const values = [...mass.keys()].sort((a,b) => a-b);
  const cumulative = [0];
  for (const value of values) cumulative.push(cumulative.at(-1) + mass.get(value));
  return {
    referenceId, metric, apartments, totalApartments, excludedApartments: totalApartments - apartments, ready,
    tiePolicy: 'unrounded_binary64_equality_weighted_midrank',
    percentile(value) {
      if (!ready || !apartments || !isPoint(value)) return null;
      let low = 0, high = values.length;
      while (low < high) {
        const mid = Math.floor((low+high)/2);
        if (values[mid] < value) low = mid + 1;
        else high = mid;
      }
      return 100 * (cumulative[low] + (mass.get(value) ?? 0) / 2) / apartments;
    }
  };
}
