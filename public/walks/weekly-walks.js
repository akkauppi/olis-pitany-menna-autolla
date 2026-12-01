// Distances in the routing archive are millimetres. A visit includes the walk back.
export const defaultTrips = { grocery: 3, rail: 2 };
export const toWalkUnit = (km, unit, speed) => (unit === 'km' ? km : (km * 60) / speed);
export const toKilometres = (value, unit, speed) => (unit === 'km' ? value : (value * speed) / 60);

export function weekPreferences(saved, categories) {
  const available = new Set(categories);
  const trips =
    saved?.trips && typeof saved.trips === 'object' && !Array.isArray(saved.trips)
      ? Object.fromEntries(
          Object.entries(saved.trips).filter(
            ([id, n]) => available.has(id) && Number.isInteger(n) && n >= 0 && n <= 99
          )
        )
      : { ...defaultTrips };
  return {
    trips,
    speed: Number.isFinite(saved?.speed) && saved.speed >= 2 && saved.speed <= 8 ? saved.speed : 4.8,
    unit: saved?.unit === 'km' ? 'km' : 'min',
    budget: Number.isFinite(saved?.budget) && saved.budget >= 0 && saved.budget <= 1e6 ? saved.budget : 120
  };
}

export function weeklyKilometres(home, visits, index) {
  if (!home || home.node < 0 || !visits.length) return NaN;
  let mm = 0;
  for (const { count, distance } of visits) {
    const d = distance(home, index);
    if (!Number.isFinite(d) || d < 0) return NaN;
    mm += d * count * 2;
  }
  return mm / 1e6;
}

export function weeklyPopulation(homes, visits) {
  const distances = new Float64Array(homes.length);
  const complete = [];
  let measured = 0,
    missing = 0;
  homes.forEach((home, index) => {
    const km = weeklyKilometres(home, visits, index);
    distances[index] = km;
    if (Number.isFinite(km)) {
      measured += home.units;
      complete.push(index);
    } else missing += home.units;
  });
  complete.sort((a, b) => distances[a] - distances[b]);
  let sum = 0,
    p95 = 0;
  for (const i of complete) {
    sum += homes[i].units;
    if (sum >= measured * 0.95) {
      p95 = distances[i];
      break;
    }
  }
  return { distances, measured, missing, p95 };
}

export const regularBins = 24;
export function histogramExtent(value) {
  const rough = Math.max(0.001, value) / regularBins;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const size = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * magnitude >= rough) ?? 10;
  return size * magnitude * regularBins;
}

export function splitWeek(homes, cellCount, population, cutoffKm, extentKm) {
  const binWithin = new Uint32Array(regularBins + 1),
    binOver = new Uint32Array(regularBins + 1);
  const within = new Uint32Array(cellCount),
    measured = new Uint32Array(cellCount);
  let under = 0;
  // Suppress sub-millimetre floating point noise at a converted unit boundary.
  const tolerance = 1e-10;
  population.distances.forEach((km, i) => {
    if (!Number.isFinite(km)) return;
    const { units, cell } = homes[i];
    const bin = Math.max(
      0,
      Math.min(regularBins, Math.ceil(((km - tolerance) * regularBins) / extentKm) - 1)
    );
    measured[cell] += units;
    if (km <= cutoffKm + tolerance) {
      within[cell] += units;
      binWithin[bin] += units;
      under += units;
    } else binOver[bin] += units;
  });
  return { within, measured, binWithin, binOver, under };
}
