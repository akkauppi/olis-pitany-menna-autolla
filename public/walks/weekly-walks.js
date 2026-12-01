// Distances in the routing archive are millimetres. A visit includes the walk back.
// Keeping groceries at three visits makes the other parts of each example week comparable.
export const weekProfiles = {
  'rail-two': {
    en: 'Rail to work · 2 days',
    fi: 'Raiteilla töihin · 2 päivää',
    trips: { grocery: 3, rail: 2 }
  },
  'rail-five': {
    en: 'Rail to work · 5 days',
    fi: 'Raiteilla töihin · 5 päivää',
    trips: { grocery: 3, rail: 5 }
  },
  'bus-five': { en: 'Bus to work · 5 days', fi: 'Bussilla töihin · 5 päivää', trips: { grocery: 3, bus: 5 } },
  local: { en: 'Shops and library', fi: 'Kauppa ja kirjasto', trips: { grocery: 3, library: 1 } },
  school: { en: 'Primary school mornings', fi: 'Aamukävelyt alakouluun', trips: { grocery: 3, primary: 5 } },
  daycare: {
    en: 'Day-care drop-off and pickup',
    fi: 'Päiväkodin viennit ja haut',
    trips: { grocery: 3, kindergarten: 10 }
  },
  outdoors: {
    en: 'Parks and the seashore',
    fi: 'Puistot ja merenranta',
    trips: { grocery: 3, park: 3, sea: 1 }
  }
};
const defaultProfile = 'rail-two';
export const defaultTrips = weekProfiles[defaultProfile].trips;

export const walkingPaces = [
  { en: 'Slow stroll', fi: 'Hiljalleen', speed: 2.4 },
  { en: 'Easy walk', fi: 'Rauhallisesti', speed: 3.6 },
  { en: 'Steady walk', fi: 'Tasaista tahtia', speed: 4.8 },
  { en: 'Brisk walk', fi: 'Reippaasti', speed: 6 }
];

export const toWalkUnit = (km, unit, speed) => (unit === 'km' ? km : (km * 60) / speed);
export const toKilometres = (value, unit, speed) => (unit === 'km' ? value : (value * speed) / 60);

function savedTrips(value, categories) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(
    Object.entries(value).filter(
      ([id, count]) => categories.includes(id) && Number.isInteger(count) && count >= 0 && count <= 99
    )
  );
}

export function weekPreferences(saved, categories) {
  const preferred =
    typeof saved?.profile === 'string' && Object.hasOwn(weekProfiles, saved.profile)
      ? saved.profile
      : defaultProfile;
  const preset = weekProfiles[preferred].trips;
  const trips = savedTrips(saved?.trips, categories) ?? { ...preset };
  // Older saves only stored trip counts. Preserve hand-edited and deliberately empty weeks.
  const matches =
    Object.keys(trips).length === Object.keys(preset).length &&
    Object.entries(preset).every(([id, count]) => trips[id] === count);
  const profile = matches && saved?.profile !== 'custom' ? preferred : 'custom';
  const previous = Number.isFinite(saved?.speed) && saved.speed >= 2 && saved.speed <= 8 ? saved.speed : 4.8;
  const pace = walkingPaces.reduce((closest, pace) =>
    Math.abs(pace.speed - previous) < Math.abs(closest.speed - previous) ? pace : closest
  );
  return {
    trips,
    profile,
    customTrips: profile === 'custom' ? null : savedTrips(saved?.customTrips, categories),
    speed: pace.speed,
    mapColours: saved?.mapColours === 'histogram' ? 'histogram' : 'cutoff',
    unit: saved?.unit === 'km' ? 'km' : 'min',
    budget: Number.isFinite(saved?.budget) && saved.budget >= 0 && saved.budget <= 1e6 ? saved.budget : 120
  };
}

export function chooseWeekProfile(prefs, profile) {
  if (prefs.profile === profile) return;
  if (profile === 'custom') {
    prefs.trips = prefs.customTrips ?? {};
    prefs.customTrips = null;
  } else {
    if (!Object.hasOwn(weekProfiles, profile)) return;
    if (prefs.profile === 'custom') prefs.customTrips = prefs.trips;
    prefs.trips = { ...weekProfiles[profile].trips };
  }
  prefs.profile = profile;
}

export function setTripCount(prefs, id, count) {
  prefs.trips[id] = count;
  prefs.profile = 'custom';
  prefs.customTrips = null;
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

// Allow for sub-millimetre floating point noise at a converted unit boundary.
const tolerance = 1e-10;
export function histogramBin(km, extentKm) {
  return Math.max(0, Math.min(regularBins, Math.ceil(((km - tolerance) * regularBins) / extentKm) - 1));
}

export function splitWeek(homes, cellCount, population, cutoffKm, extentKm) {
  const binWithin = new Uint32Array(regularBins + 1),
    binOver = new Uint32Array(regularBins + 1);
  const within = new Uint32Array(cellCount),
    measured = new Uint32Array(cellCount),
    totalKm = new Float64Array(cellCount);
  let under = 0;
  population.distances.forEach((km, i) => {
    if (!Number.isFinite(km)) return;
    const { units, cell } = homes[i];
    const bin = histogramBin(km, extentKm);
    totalKm[cell] += km * units;
    measured[cell] += units;
    if (km <= cutoffKm + tolerance) {
      within[cell] += units;
      binWithin[bin] += units;
      under += units;
    } else binOver[bin] += units;
  });
  const meanKm = totalKm.map((sum, i) => sum / measured[i]);
  return { within, measured, meanKm, binWithin, binOver, under };
}
