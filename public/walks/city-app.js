import { loadCityWater } from '../atlas/city-water.js';
import { checkAssetHash, validateHousingCatalogue } from './housing-integrity.js';
import { t, locale, lang } from '../atlas/i18n.js';
import { project, extent } from '../atlas/spatial.js';
import { serviceGroups } from '../atlas/service-catalogue.js';
import { cityPointAccess, cityCustomDistances, cityRoutes } from '../atlas/workplaces.js';
import { loadCityHomes, CITY_CATEGORIES } from './city-data.js';
import { benchmarkInputs, evaluateBenchmark } from './benchmark-replay.js';
import { groupHomes } from './city-scores.js';
import { recreationPanel, shoreModel, coverageNote, shoreActivities, shoreActivityLabel, watersideSection, recreationLabels, nearestRecreationLabels, recreationCategories, recreationPlaces, recreationPois, recreationSites,
  indexRecreationHomes, pinRecreation, recreationDistances } from './recreation.js';
import { buildingInspector } from './building-inspector.js';
import { cityScenario, calculateCityStatistics, pendingCityStatistics, createCityRowCache, assessCityHome, REFERENCE_POLICY } from './city-access.js';
import { aggregatePopulation } from './access-population.js';
import { points, statusText, accessRating, mapValue, setupAccessKey, evidenceCalculation, evidenceCell, populationText, tileText, tileCoverage, differenceText } from './city-access-view.js';
import { colourKey, showRating } from './colour-key.js';
import { cityMap } from './city-map.js';
import { citySites } from './city-sites.js';
import { routeOverlay, routeStyle, routeCategory } from './routes.js';
import { readMapLink, mapLink, setupMapSharing } from './map-share.js';
import { setupWeek } from './weekly-view.js';
import { setupJobs } from './jobs.js';
import {
  $,
  fmt,
  labels,
  options,
  reading,
  settings,
  geekMode,
  otherModeURL,
  profileControls,
  readingLink,
  tableHeader,
  rowInto,
  download,
  destinationCell
} from './controls.js';

function exportResult({status, reason, score, recordedCandidateScore, lower, upper, routeCoverage, missingWeightShare}) {
  return {status, reason, score, recordedCandidateScore, lower, upper, routeCoverage, missingWeightShare};
}

async function jsonAsset(path, rawBytes = false) {
  const response = await fetch(path);
  if (!response.ok) throw Error(t('Could not load the city data.', 'Kaupungin aineistoa ei voitu avata.'));
  return rawBytes ? response.arrayBuffer() : response.json();
}
function districtContains(d, [x, y]) {
  let inside = false;
  for (const r of d.rings)
    for (let i = 1; i < r.length; i++) {
      const [a, b] = r[i - 1],
        [c, e] = r[i];
      if (b > y !== e > y && x < ((c - a) * (y - b)) / (e - b) + a) inside = !inside;
    }
  return inside;
}
const separation = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

export async function startCity(picker) {
  const [{ homes, metadata }, serviceBytes, districts, code, water] = await Promise.all([
    loadCityHomes(),
    jsonAsset('./atlas/espoo-services.json', true),
    jsonAsset('./atlas/districts.json'),
    jsonAsset('./walks/scoring-build.json'),
    loadCityWater().catch(() => null)
  ]);
  await checkAssetHash(serviceBytes, metadata.servicesSha256, 'Destination catalogue');
  const source = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(serviceBytes));
  validateHousingCatalogue(homes, metadata, source, CITY_CATEGORIES);
  $('water-credit').textContent = water ? 'Syke · MML ·' : t('Generalised shoreline ·','Yleistetty rantaviiva ·');
  document.body.classList.add('city-scope');
  const osm = source.services.map((s) => ({
    ...s,
    category: ['supermarket', 'convenience'].includes(s.category) ? 'grocery' : s.category,
    point: project([s.lon, s.lat])
  }));
  const cells = groupHomes(homes),
    ids = new Map(homes.map((h, i) => [h.id, i]));
  const weekly = !geekMode;
  const shared = weekly ? readMapLink(new URLSearchParams(location.search)) : null;
  const { state, save } = settings('espoo-city-settings', 'espoo-city-settings/espoo-homes-d8b521755bca5c91', Boolean(shared));
  if (shared) Object.assign(state, shared.state);
  if (weekly) state.mode = state.weeklyMode === 'sites' ? 'sites' : 'homes';
  document.body.classList.toggle('weekly-public', weekly);
  state.recreationWeights ??= {};
  if (!['any', 'path', 'bathing'].includes(state.shoreActivity)) state.shoreActivity = 'any';
  let recreationIndex = null, recreationError = false, recreationRevision = 0;
  // Keep homes in the stable archive order used by the worker and the map.
  const jobData = {
    origin: [0, 0],
    provenance: { snapshot: metadata.version, crs: 'EPSG:3879', graphVersion: metadata.graphVersion },
    buildings: homes.map((h) => ({
      id: h.id,
      point: h.point,
      cell: h.cell,
      residentialUse: true,
      networkEntry: h.access ? { node: h.node, connectorMm: h.connectorMm } : null
    }))
  };
  let inspectedId = null,
    homeIndex = null,
    gridSelected = false,
    anchor = null,
    pin = null,
    pinPending = false,
    pinVersion = 0,
    placingHome = false,
    shortlist = [];
  let jobResult = null,
    jobPending = false,
    custom = null,
    customKey = '',
    customPending = false,
    customError = false,
    version = 0;
  let scoreKey = '',
    statistics,
    jobSnapshot,
    customSnapshot,
    frame = 0,
    message = '';
  const schedule = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        render();
      });
  };
  const districtFor = (p) => districts.districts.find((d) => districtContains(d, p));
  function frameRoutes(points) {
    if (!points.length) return;
    const [w, s, e, n] = extent(points);
    map.focus([(w + e) / 2, (s + n) / 2], Math.max(320, e - w, n - s) * 1.25);
  }
  const map = cityMap($('score-map'), {
    water,
    districts,
    homes,
    cells,
    onPick(hit) {
      const placement = state.mode === 'sites' ? sites.placing : placingHome;
      if (placement && !districtFor(hit.point)) {
        message = t('Place the point inside Espoo.', 'Sijoita piste Espoon rajojen sisälle.');
        schedule();
        return;
      }
      message = '';
      if (state.mode === 'sites') {
        anchor = hit.point;
        sites.pick(hit);
        schedule();
        return;
      }
      if (placingHome) {
        placingHome = false;
        setPin(hit.point);
        return;
      }
      if (hit.homeIndex != null) {
        selectHome(hit.homeIndex, false);
        return;
      }
      if (hit.buildingId) {
        selectRegisterBuilding(hit.buildingId, hit.point, false);
        return;
      }
      if (hit.cellIndex != null) {
        const cell = cells[hit.cellIndex];
        const scored = weekly ? cell.indices : cell.indices.filter(i => homes[i].units > 0 && Number.isFinite(statistics.rows[i].result.recordedCandidateScore));
        if (!scored.length) return;
        const i = scored.reduce(
          (best, i) =>
            separation(homes[i].point, hit.point) < separation(homes[best].point, hit.point) ? i : best,
          scored[0]
        );
        selectHome(i, false);
        gridSelected = true;
        if (!weekly) $('cell-calculation').open = true;
        return;
      }
      anchor = hit.point;
      inspectedId = null;
      homeIndex = null;
      state.homePoint = null;
      pin = null;
      pinPending = false;
      pinVersion++;
      jobs.refreshPoint();
      save();
      const district = districtFor(anchor);
      rememberPlace(null, district?.id);
      if (district) {
        $('city-district').value = district.id;
        nearby(anchor);
      }
      schedule();
    }
  });
  const inspector = buildingInspector(metadata, (record) => {
    selectRegisterBuilding(record.id, record.point, true);
    requestAnimationFrame(() => $('map-title').focus({ preventScroll: true }));
  }, schedule);
  function selectRegisterBuilding(id, point, focus) {
    const i = ids.get(id);
    if (i != null) {
      selectHome(i, focus);
      return;
    }
    clearSelection();
    inspectedId = id;
    anchor = point;
    rememberPlace(id);
    $('city-district').value = districtFor(point)?.id || '';
    nearby(point);
    if (focus) map.focus(point, 650);
    schedule();
  }
  const overlay = routeOverlay(schedule, frameRoutes, shared?.route?.place ? null : shared?.route?.category);
  let recreationRoute = null;
  function selectRecreationRoute(place, category, restoring = false) {
    if (place) {
      if (recreationRoute?.place === place) frameRoutes(overlay.visible().filter(r => r.key === category).flatMap(r => r.points));
      recreationRoute = { home: pin || homes[homeIndex], place, category, restoring };
      if (!restoring) $('score-map').querySelector('canvas').focus();
    } else {
      if (!recreationRoute) return;
      recreationRoute = null;
    }
    schedule();
  }
  function applyRecreation() {
    if (recreationIndex) {
      homes.forEach((h, i) => { h.recreation = recreationIndex(i, state.shoreActivity); });
      recreationRevision++;
    }
    if (pin?.recreationPlaces) pin.recreation = pinRecreation(pin.recreationPlaces, state.shoreActivity);
    if (recreationCategories.some(k=>state.recreationWeights[k]>0)) scoreKey = '';
    schedule();
  }
  function changeShoreActivity(activity) {
    selectRecreationRoute(null);
    state.shoreActivity = activity;
    activitySelect.value = activity;
    save();
    applyRecreation();
  }
  const showRecreation = recreationPanel(metadata.graphVersion, selectRecreationRoute, state.shoreActivity, changeShoreActivity, shared?.route?.place ? shared.route : null);
  $('service-routes').textContent = t('Show all routes', 'Näytä kaikki reitit');
  $('service-routes').onclick = () => {
    selectRecreationRoute(null);
    $('score-map').querySelector('canvas').focus();
  };
  const sites = citySites(homes, [...osm, ...recreationPois], state, save, schedule, (p, z) => {
    anchor = p;
    map.focus(p, z);
  }, changeShoreActivity, shared?.site);
  const week = weekly ? setupWeek(homes,cells,state,schedule,save,shared) : null;
  const jobs = setupJobs(jobData, state, {
    save,
    onApply: week?.includeWorkplace,
    point: () => state.homePoint ?? null,
    onResult: (v, busy) => {
      jobResult = v;
      jobPending = busy;
      schedule();
    }
  });
  if (weekly) {
    setupMapSharing(full => mapLink(location.href, {
      lang, prefs: week.prefs, state, building: inspectedId, district: $('city-district').value,
      cell: gridSelected, viewport: map.viewport(), axis: week.sharedAxis, site: sites.sharedView,
      route: recreationRoute ? recreationRoute.category + ':' + recreationRoute.place.id : overlay.filter
    }, full), shared);
    if (shared) {
      const mine = $('my-map-link');
      mine.textContent = t('My own map', 'Oma kartta');
      mine.href = '?lang=' + lang;
      mine.hidden = false;
    }
    $('jobs-title').textContent = t('Workplaces','Työpaikat');
    $('jobs-explain').textContent = t('Find your workplace by address or enter its coordinates.','Hae työpaikka osoitteella tai syötä sen koordinaatit.');
    $('home-title').textContent = t('Walks from this home','Kävelymatkat tästä kodista');
  }
  const showKey = colourKey(state, save, schedule, true);
  const showAccessKey = weekly ? null : setupAccessKey(state, save, schedule);
  let comparisonIndex = null;
  $('keep-comparison').onclick = () => { comparisonIndex = comparisonIndex === homeIndex ? null : homeIndex; schedule(); };
  options($('compare-district'), [['',t('Choose a district','Valitse kaupunginosa')], ...districts.districts.map(d=>[d.id,d.name])], '');
  $('compare-district-label').textContent = t('Compare with', 'Vertaa alueeseen');
  $('district-access-title').textContent = t('Compare district walking access','Vertaa kaupunginosien kävelymatkoja');
  $('compare-district').onchange = schedule;
  $('district-access').ontoggle = schedule;
  const districtIndex = new Map();
  function districtStatistics(district) {
    if (!districtIndex.has(district.id)) {
      districtIndex.set(district.id, homes.flatMap((h,i)=>districtContains(district,h.point) ? [i] : []));
    }
    const rows = districtIndex.get(district.id).map(i=>statistics.rows[i]);
    const area = aggregatePopulation(rows);
    const sorted = rows.map(({units,result})=>({units, lower:result.lower ?? 0})).sort((a,b)=>a.lower-b.lower);
    const quantile = q => {
      let sum = 0;
      return sorted.find(row => (sum += row.units) >= q*area.apartments)?.lower;
    };
    const distribution = area.lower == null ? null : { p10: quantile(.1), median: quantile(.5), p90: quantile(.9) };
    return { id:district.id, name:district.name, buildings:rows.length, ...area, apartmentWeightedLowerBound:distribution };
  }
  function districtText(district) {
    const area = districtStatistics(district), spread = area.apartmentWeightedLowerBound;
    return district.name+' · '+populationText(area)+' '+t('Lower bound, median (10th–90th)','Alarajan mediaani (10.–90. prosenttipiste)')+
      ' '+(spread ? points(spread.median)+' ('+points(spread.p10)+'–'+points(spread.p90)+')' : '—');
  }
  function sources() {
    return { metadata, services:source.services, custom, customPending, customError, jobResult, jobPending, recreationError };
  }
  function assessment(h, index) { return assessCityHome(h,index,statistics.scenario,state,sources()); }
  const activityControl = document.createElement('label');
  activityControl.append(shoreActivityLabel);
  const activitySelect = document.createElement('select');
  activitySelect.id = 'priority-shore-activity';
  options(activitySelect, shoreActivities, state.shoreActivity);
  activitySelect.onchange = () => changeShoreActivity(activitySelect.value);
  activityControl.append(activitySelect);
  const shoreControls = document.createDocumentFragment();
  const reviewNote = document.createElement('p');
  reviewNote.className = 'explain';
  reviewNote.textContent = coverageNote;
  shoreControls.append(activityControl, reviewNote);
  const syncProfile = weekly ? null : profileControls(state, save, schedule, schedule, recreationLabels, shoreControls);
  $('recreation-coverage').textContent = coverageNote;
  function nearby(p) {
    const candidates = [];
    for (const cell of cells) if (separation(p, cell.point) <= 2200 ** 2) candidates.push(...cell.indices);
    if (!candidates.length) {
      shortlist = [];
      return;
    }
    candidates.sort((a, b) => separation(homes[a].point, p) - separation(homes[b].point, p));
    shortlist = candidates.slice(0, 80);
    // IDs still identify every choice if the optional address register is unavailable.
    if (state.mode === 'homes') inspector.load().catch(() => {});
  }
  function rememberPlace(id, district) {
    const u = new URL(location.href);
    if (id) u.searchParams.set('building', id);
    else u.searchParams.delete('building');
    if (district && !id) u.searchParams.set('district', district);
    else u.searchParams.delete('district');
    if (!shared) history.replaceState(null, '', u);
    $('version-link').href = otherModeURL(u);
  }
  function selectHome(i, focus) {
    gridSelected = false;
    homeIndex = i;
    inspectedId = homes[i].id;
    anchor = homes[i].point;
    rememberPlace(homes[i].id);
    pin = null;
    pinPending = false;
    pinVersion++;
    state.homePoint = null;
    placingHome = false;
    save();
    $('city-district').value = districtFor(anchor)?.id || '';
    nearby(anchor);
    if (focus) map.focus(anchor, 1400);
    jobs.refreshPoint();
    schedule();
  }
  async function setPin(p, focus = false) {
    const ticket = ++pinVersion;
    inspectedId = null;
    rememberPlace(null);
    state.homePoint = p;
    anchor = p;
    homeIndex = null;
    pin = null;
    pinPending = true;
    message = '';
    save();
    if (focus) map.focus(p, 1400);
    jobs.refreshPoint();
    schedule();
    try {
      const customSites = state.includeCustom ? state.custom : [];
      const targets = [...osm, ...customSites, { id: 'origin-check', point: p }];
      const [walks, recreationWalks] = await Promise.all([
        cityPointAccess(p, targets),
        cityPointAccess(p, recreationSites, null, metadata.graphVersion).catch(() => null)
      ]);
      if (ticket !== pinVersion) return;
      const categories = [...CITY_CATEGORIES, 'custom'],
        distances = categories.map(() => null),
        nearest = categories.map(() => null);
      for (let i = 0; i < targets.length - 1; i++) {
        const d = walks[i].distanceMm;
        for (const category of serviceGroups(targets[i])) {
          const g = categories.indexOf(category);
          if (
            g >= 0 && Number.isFinite(d) &&
            (distances[g] === null || d < distances[g] || (d === distances[g] && targets[i].id < nearest[g].id))
          ) {
            distances[g] = d;
            nearest[g] = targets[i];
          }
        }
      }
      const recreationPlaces = recreationWalks && recreationDistances(recreationWalks);
      pin = { point: p, recreationPlaces, recreation: recreationPlaces && pinRecreation(recreationPlaces, state.shoreActivity), node: walks.at(-1).distanceMm === null ? -1 : 0, distances, nearest };
    } catch {
      if (ticket === pinVersion)
        message = t('Could not calculate walks from this point.', 'Pisteen kävelyreittejä ei voitu laskea.');
    } finally {
      if (ticket === pinVersion) {
        pinPending = false;
        schedule();
      }
    }
  }
  function syncCustom() {
    const active = state.includeCustom ? state.custom : [],
      key = JSON.stringify(active);
    if (customKey === key) return;
    const wasInitial = customKey === '';
    customKey = key;
    const ticket = ++version;
    custom = null;
    customError = false;
    customPending = !!active.length;
    if (!wasInitial && state.homePoint) setPin(state.homePoint);
    if (!active.length) return;
    cityCustomDistances(homes, active)
      .then((r) => {
        if (ticket === version) {
          custom = r;
          customPending = false;
          schedule();
        }
      })
      .catch(() => {
        if (ticket === version) {
          customPending = false;
          customError = true;
          schedule();
        }
      });
  }
  const rowCache = createCityRowCache();
  let scoringTicket = 0;
  function updateScores() {
    const scenario = cityScenario(state, metadata);
    const key = JSON.stringify([scenario.measurementId,scenario.preferenceId,scenario.profile.status,jobPending,customPending,customError,recreationError]);
    if (key !== scoreKey || jobSnapshot !== jobResult || customSnapshot !== custom) {
      if (scenario.profile.status === 'invalid') recreationRoute = null;
      scoreKey = key; jobSnapshot = jobResult; customSnapshot = custom;
      const ticket = ++scoringTicket;
      statistics = pendingCityStatistics(homes,cells,scenario,metadata.units);
      document.body.dataset.scoring = 'pending';
      calculateCityStatistics(homes,cells,scenario,structuredClone(state),sources(),rowCache,()=>ticket===scoringTicket)
        .then(computed=>{
          if (!computed || ticket!==scoringTicket) return;
          statistics = computed;
          document.body.dataset.ready = 'true';
          document.body.dataset.scoring = 'ready';
          schedule();
        }).catch(error=>{
          if (ticket!==scoringTicket) return;
          statistics.calculating = false;
          statistics.city.status = 'unavailable';
          document.body.dataset.scoring='error';
          message = t('Could not calculate the area totals.','Alueen pisteiden laskenta epäonnistui.')+' '+error.message;
          schedule();
        });
    }
  }
  function destinations(h) {
    const items = CITY_CATEGORIES.map((key, i) => ({
      key,
      title: labels[key],
      site: pin ? h.nearest[i] : osm[h.nearest[i]],
      distance: h.distances[i],
      weight: state.weights[key] ?? 0
    }));
    recreationCategories.forEach((key, i) => {
      const nearest = h.recreation?.[i];
      items.push({ key, title: nearestRecreationLabels[key], site: nearest?.site, distance: nearest?.distanceMm,
        weight: state.recreationWeights[key] ?? 0, pending: !h.recreation && !recreationError && !pin });
    });
    const ci = custom?.nearest[homeIndex];
    items.push({
      key: 'custom',
      title: labels.custom,
      site: pin ? h.nearest[CITY_CATEGORIES.length] : ci >= 0 ? state.custom[ci] : null,
      distance: pin ? h.distances[CITY_CATEGORIES.length] : custom?.distances[homeIndex],
      weight: state.weights.custom
    });
    for (const j of state.jobs) {
      const d = (pin ? jobResult?.testHome : jobResult?.homes.get(h.id))?.[j.id];
      items.push({
        key: j.id,
        title: t('Workplace ', 'Työpaikka ') + j.id.slice(-1),
        site: { name: j.name, point: project([j.lon, j.lat]) },
        distance: d,
        weight: j.weight,
        workplace: true,
        pending: jobPending
      });
    }
    return items;
  }
  function homeView() {
    const h = pin || (homeIndex !== null ? homes[homeIndex] : null),
      selected = h?.point || state.homePoint || (inspectedId ? anchor : null);
    inspector.show(inspectedId, homeIndex == null ? null : homes[homeIndex]);
    showRecreation(h, Boolean(pin), state.shoreActivity);
    const items = h ? destinations(h) : [];
    $('recreation-coverage').hidden = !h;
    $('home-head').closest('table').hidden = !items.length;
    $('home-reading').querySelector('.section-head').hidden = !selected;
    $('home-description').hidden = !selected;
    if (recreationRoute?.home !== h) recreationRoute = null;
    const recreation = recreationRoute?.place;
    $('service-routes').hidden = !recreation;
    const scoringOff = !weekly && statistics.scenario.profile.status === 'invalid';
    const paths = recreation
      ? [{ key: recreationRoute.category, title: recreation.name, site: recreation.endpoint, distance: recreation.distanceMm }]
      : scoringOff ? [] : items.filter(d => d.site && d.distance != null && d.distance >= 0 && (weekly ? week.prefs.trips[d.key] > 0 : !d.workplace || d.weight > 0));
    const useEntry = h && !pin;
    overlay.set(
      h && paths.length ? JSON.stringify([h.point, h.node, recreation?.id, paths.map(d => [d.key, d.site.point, d.distance])]) : null,
      async () => {
        const entry = useEntry ? {
          graphVersion: metadata.graphVersion, node: h.node, connectorMm: h.connectorMm,
          points: h.access?.points ?? [h.point]
        } : null;
        const traced = await cityRoutes(h.point, paths.map(d => ({ id: d.key, point: d.site.point, finalWalk: d.site.finalWalk })),
          entry, recreation ? metadata.graphVersion : null);
        return traced.map((r, i) => {
          const style = routeStyle(r.id, paths[i].title, r.distanceMm);
          if (!recreation && recreationLabels[r.id]) style.mapLabel = recreationLabels[r.id] + ' · ' + reading(r.distanceMm);
          return { ...r, ...style };
        });
      },
      Boolean(recreation && !recreationRoute.restoring),
      weekly ? h : undefined
    );
    const visibleRoutes = overlay.visible();
    const isolated = visibleRoutes.length === 1 ? visibleRoutes[0] : null;
    const endpoint = isolated && h?.recreation?.[recreationCategories.indexOf(isolated.key)]?.site;
    const place = recreation || (endpoint && recreationPlaces.find(p => p.id === endpoint.place));
    const section = place ? watersideSection(recreation || { ...place, endpoint }) : [];
    $('shore-map-key').hidden = !place;
    if (place) $('shore-map-key').textContent = section.length
      ? t('The ring marks arrival. Dashes show the waterside path.', 'Rengas näyttää saapumiskohdan. Katkoviiva näyttää rantapolun.')
      : t('The ring marks where the walk ends.', 'Rengas näyttää, mihin kävelyreitti päättyy.');
    if ((recreation?.endpoint ?? endpoint)?.finalWalk?.estimated) {
      $('shore-map-key').textContent = t('The line ends at the boardwalk. The ring marks the beach. The distance includes about 40 m of estimated walking from there to the beach.',
        'Reittiviiva päättyy pitkospuille. Rengas näyttää uimarannan. Matkaan sisältyy siitä noin 40 m arvioitua kävelyä uimarannalle.');
    }
    if ((recreation?.endpoint ?? endpoint)?.finalWalk && !(recreation?.endpoint ?? endpoint).finalWalk.estimated) {
      $('shore-map-key').textContent += ' '+t('Includes the 125 m walking lane to the beach.', 'Matkaan sisältyy 125 m kulkuväylää uimarannalle.');
    }
    if (place && water) {
      const kind = place.categories.find(key => key === 'sea' || key === 'lake');
      const gap = water.shoreGap((recreation?.endpoint ?? endpoint)?.point, kind, place.waterbody, 250, place.lakeCode);
      if (gap !== null) $('shore-map-key').textContent += ' '+t(
        'From the route endpoint to the mapped shoreline, in a straight line: ',
        'Reitin päätepisteestä kartan rantaviivaan linnuntietä: ') + Math.round(gap) + ' m.';
    }
    updateHomeMenu(h);
    const address = inspector.address(inspectedId);
    $('drop-home').setAttribute('aria-pressed', String(placingHome));
    const mapView = {
      locations: [], reachable: null, selectedPoint: selected, selectedHomeId: inspectedId,
      drop: placingHome, watersideSection: section, routes: visibleRoutes
    };
    if (weekly) {
      const fields = week.render({sources:sources(),revision:recreationRevision,home:h,index:pin?null:homeIndex,
        address,items,inspected:inspectedId,pinPending,cell:gridSelected && h ? h.cell : null});
      $('district-access').hidden = $('area-denominator').hidden = true;
      $('area-mean').hidden = !$('summary-score').textContent;
      $('map-hint').textContent = placingHome ? t('Choose a point on the map.','Valitse piste kartalta.') : '';
      readingLink(h ? 'home-reading' : inspectedId ? 'building-inspector' : null);
      if (h) $('reading-link').textContent=t('See trips ↓','Katso matkat ↓');
      return {...mapView,...fields};
    }
    const selectedResult = h ? assessment(h, pin ? null : homeIndex).result : null;
    evidenceCalculation(items, selectedResult, state);
    const preview = $('benchmark-preview');
    preview.hidden = !h;
    if (h) {
      const benchmark = evaluateBenchmark(benchmarkInputs(h,metadata,source.services));
      preview.textContent = t('Fixed Everyday benchmark','Kiinteä arjen vertailutaso')+' · espoo_everyday_v1 · '+
        accessRating(benchmark,statistics.reference,'fixed').primary+' · '+accessRating(benchmark,statistics.reference,'evidence').primary;
    }
    $('building-compare').hidden = !h;
    $('keep-comparison').hidden = homeIndex == null;
    $('keep-comparison').textContent = homeIndex !== null && comparisonIndex === homeIndex
      ? t('Clear comparison home','Poista vertailukoti') : t('Keep this home for comparison','Valitse tämä vertailukodiksi');
    const previous = comparisonIndex == null ? null : homes[comparisonIndex];
    $('building-difference').textContent = !previous ? '' : previous === h ? t('Select another building to compare.','Valitse toinen rakennus vertailuun.') :
      h ? (() => {
        const other = assessment(previous,comparisonIndex).result;
        return t('Comparison home','Vertailukoti')+' '+previous.id+' · '+accessRating(other,statistics.reference,'fixed').primary+
          ' · '+accessRating(other,statistics.reference,'evidence').primary+' · '+t('Measured weight share','Mitattujen reittien paino-osuus')+
          ' '+points(100*other.routedWeightShare)+'%. '+t('Largest lower-bound differences (selected minus comparison home)','Alarajan suurimmat erot (valittu koti miinus vertailukoti)')+
          ' · '+differenceText(selectedResult,other,recreationLabels);
      })() : '';
    evidenceCell(scoringOff || homeIndex === null ? null : cells[homes[homeIndex].cell], homes, statistics);
    const rating = accessRating(selectedResult,statistics.reference,state.colourMode);
    const selectedCell = gridSelected && homeIndex !== null ? cells[homes[homeIndex].cell] : null;
    $('map-title').textContent = inspectedId
      ? address || t('Selected building', 'Valittu rakennus')
      : selected ? t('Your test point', 'Oma testipiste') : t('Choose a home on the map', 'Valitse koti kartalta');
    readingLink(selectedCell ? 'cell-calculation' : h ? 'home-reading' : inspectedId ? 'building-inspector' : null);
    if (h) showRating(rating);
    else $('summary-score').textContent = inspectedId
      ? t('Building outside housing sample', 'Ei asumisen pistearviota')
      : fmt(homes.length) + ' ' + t('residential buildings', 'asuinrakennusta');
    $('area-mean').hidden = inspectedId != null && !h;
    $('area-mean').textContent = h
      ? rating.secondary
      : fmt(metadata.units) + ' ' + t('apartments', 'asuntoa');
    if (selectedCell) {
      const cell = statistics.cells[homes[homeIndex].cell];
      const cellRating = accessRating(cell.scoredHomes,statistics.reference,state.colourMode === 'relative' ? 'evidence' : state.colourMode);
      $('map-title').textContent = t('Selected 250 m grid cell', 'Valittu 250 metrin karttaruutu');
      showRating(cellRating);
      if (cell.scoredHomes.status === 'empty') $('summary-score').textContent = t('No scored homes', 'Ei pisteytettyjä koteja');
      $('area-mean').textContent = [cellRating.secondary && cell.scoredHomes.apartments ? cellRating.secondary : '', tileCoverage(cell)].filter(Boolean).join(' · ');
    }
    $('area-denominator').textContent = 'Espoo · '+populationText(statistics.city);
    const district = districts.districts.find(d=>d.id === $('city-district').value);
    $('district-access').hidden = !district || scoringOff;
    if (scoringOff) {
      showRating(accessRating(statistics.scenario.profile,statistics.reference,state.colourMode));
      $('area-mean').hidden = true;
      $('area-denominator').hidden = true;
      $('building-compare').hidden = true;
    }
    if (district && $('district-access').open) {
      const other = districts.districts.find(d=>d.id === $('compare-district').value && d.id !== district.id);
      $('district-comparison-text').textContent = [district,other].filter(Boolean).map(d=>districtText(d)).join(' | ');
    }
    $('home-score').textContent = h ? rating.primary : '';
    $('home-description').textContent = pinPending
      ? t('Calculating walks…', 'Lasketaan kävelyreittejä…')
      : pin
        ? t('Your test point', 'Oma testipiste')
        : h
          ? [address, h.id].filter(Boolean).join(' · ') + ' · ' + fmt(h.units) + ' ' + t('recorded apartments', 'kirjattua asuntoa')
          : inspectedId
            ? t(
                'Selected building is outside the scored housing sample.',
                'Valittu rakennus ei kuulu pisteytettyyn asuinrakennusjoukkoon.'
              )
            : t(
                'Choose a map cell or zoom to a district and select a building to see its walking routes.',
                'Valitse karttaruutu tai siirry kaupunginosaan ja valitse rakennus nähdäksesi sen kävelyreitit.'
              );
    if (
      h &&
      state.rule === 'smooth' &&
      selectedResult?.recordedCandidateScore == null &&
      h.distances.every((d) => d == null) &&
      !paths.length
    ) {
      $('home-description').textContent +=
        ' · ' +
        t(
          'No measured walking route from this building. Its full weight is retained in the area range.',
          'Rakennuksesta ei ole mitattua kävelyreittiä. Asunnot ovat mukana alueen pistevälissä.'
        );
    }
    if (h?.access?.kind === 'inferred') {
      $('home-description').textContent += ' · ' + t('Estimated first leg on mapped local access ways', 'Reitin alkuosa on arvioitu kartoitettuja tonttireittejä pitkin');
    }
    tableHeader('home-head', [
      t('Type of place', 'Kohdetyyppi'),
      t('Nearest destination', 'Lähin kohde'),
      t('Walk', 'Kävelymatka'),
      t('Importance', 'Tärkeys')
    ]);
    $('home-dist').replaceChildren();
    for (const d of items)
      rowInto($('home-dist'), [
        routeCategory(d.key, d.title),
        destinationCell(d.site, d.key),
        d.pending ? t('Calculating…', 'Lasketaan…') : reading(d.distance >= 0 ? d.distance : null),
        fmt(d.weight ?? 0)
      ]);
    $('map-hint').textContent = placingHome
      ? t('Click the map to test a home here.', 'Testaa kotipistettä napsauttamalla karttaa.')
      : t(
          'Zoom in to choose an individual building.',
          'Lähennä karttaa, niin voit valita yksittäisen rakennuksen.'
        );
    return {
      ...mapView,
      colourScale:scoringOff ? null : {colour:result=>mapValue(result,state.colourMode,statistics.reference)},
      individualPercentiles:state.colourMode === 'relative',
      homeResult: i=>statistics.rows[i].result,
      cellResult: i=>statistics.cells[i].scoredHomes,
      tooltip: hit => {
        if (scoringOff) return statusText(statistics.scenario.profile);
        const i = hit.homeIndex;
        if (i != null) {
          const rating = accessRating(statistics.rows[i].result,statistics.reference,state.colourMode);
          return homes[i].id+' · '+rating.primary+' · '+rating.secondary;
        }
        return hit.cellIndex == null ? '' : tileText(statistics.cells[hit.cellIndex]);
      }
    };
  }
  function updateHomeMenu(h) {
    const menu = [['', t('Choose a building on the map', 'Valitse rakennus kartalta')]];
    if (state.homePoint) menu.push(['point', t('Your test point', 'Oma testipiste')]);
    const names = shortlist.map((i) => inspector.address(homes[i].id) || homes[i].id);
    const seen = new Set(), repeated = new Set();
    for (const name of names) {
      if (seen.has(name)) repeated.add(name);
      seen.add(name);
    }
    shortlist.forEach((i, index) => {
      const { id, units } = homes[i];
      const label = names[index] + ' · ' + fmt(units) + ' ' + t('apartments', 'asuntoa');
      menu.push([id, repeated.has(names[index]) ? label + ' · ' + id : label]);
    });
    $('home-list').hidden = $('home-list-label').hidden = menu.length === 1;
    $('home-list').disabled = menu.length === 1;
    options($('home-list'), menu, pin || pinPending ? 'point' : h?.id || '');
  }
  function render() {
    syncCustom();
    if (!weekly) updateScores();
    syncProfile?.();
    const housing = state.mode === 'homes';
    $('homes-mode').setAttribute('aria-pressed', String(housing));
    $('sites-mode').setAttribute('aria-pressed', String(!housing));
    $('home-control').hidden =
      $('home-reading').hidden =
      $('area-mean').hidden =
      $('area-denominator').hidden =
        !housing;
    $('site-control').hidden = $('site-reading').hidden = housing;
    if (!housing) {
      recreationRoute = null;
      $('service-routes').hidden = true;
      $('shore-map-key').hidden = true;
      overlay.set(null);
    }
    $('register-search').hidden = !housing;
    $('site-search-box').hidden = housing;
    if (!housing) $('map-title').closest('.score-cap').hidden = false;
    const showWeek = weekly && housing;
    document.body.classList.toggle('weekly-homes',showWeek);
    $('week-routine').hidden = $('week-targets').hidden = $('week-chart').hidden = $('week-map-colours').hidden = !showWeek;
    if (!showWeek) $('week-cell').hidden = true;
    if (weekly) {
      $('limit-label').textContent = t('Walking limit','Kävelymatkan raja');
      $('options-current').textContent = housing ? $('city-district').selectedOptions[0]?.textContent : fmt(state.limit)+' m';
    }
    const view = housing ? homeView() : sites.render();
    $('colour-key').closest('.map-key').hidden = showWeek;
    if (showWeek) {
      $('map-legend').textContent='';
      $('legend-details').hidden=true;
    } else if (housing) showAccessKey(statistics.reference, statistics.scenario.profile);
    else { showKey(view.colourScale,true); $('district-access').hidden = true; }
    map.update({ mode: state.mode, routes: [], ...view });
    if (!weekly && state.restoreNotice) $('map-hint').textContent = t('Invalid saved scoring settings. Restored the Everyday defaults.','Virheelliset tallennetut pisteasetukset. Arjen oletusasetukset palautettiin.');
    if (message) $('map-hint').textContent = message;
    if (recreationError) $('map-hint').textContent = t('Reviewed recreation walks could not be loaded. Reload to retry.', 'Virkistyskohteiden matkoja ei voitu ladata. Yritä uudelleen lataamalla sivu.');
    if (customError)
      $('map-hint').textContent = t(
        'Could not calculate walking access to your places.',
        'Omien kohteiden saavutettavuutta ei voitu laskea.'
      );
    if (weekly) {
      $('export-score').hidden = housing;
      $('export-score').textContent = t('Export destinations ↓','Lataa kohteet ↓');
      document.body.dataset.ready='true';
      return;
    }
    $('export-score').disabled = jobPending || customPending || pinPending || !['complete','bounded'].includes(statistics.city.status);
  }
  function clearSelection() {
    inspectedId = null;
    homeIndex = null;
    pin = null;
    pinVersion++;
    pinPending = false;
    placingHome = false;
    state.homePoint = null;
    save();
    jobs.refreshPoint();
    message = '';
  }
  $('place-title').textContent = t('ALL OF ESPOO', 'KOKO ESPOO');
  $('home-list-label').textContent = t('Nearby buildings', 'Lähialueen rakennukset');
  $('district-label').textContent = t('District', 'Kaupunginosa');
  $('city-district-control').hidden = false;
  options(
    $('city-district'),
    [['', t('All of Espoo', 'Koko Espoo')], ...districts.districts.map((d) => [d.id, d.name])],
    ''
  );
  $('city-district').onchange = () => {
    clearSelection();
    const district = districts.districts.find((d) => d.id === $('city-district').value);
    rememberPlace(null, district?.id);
    if (district) {
      anchor = district.centre;
      nearby(anchor);
      map.focus(anchor, 1900);
    } else {
      anchor = null;
      shortlist = [];
      map.fit();
    }
    schedule();
  };
  if (picker) $('area-button').onclick = () => (anchor ? picker.openAt(anchor) : picker.open());
  $('home-list').onchange = () => {
    const i = ids.get($('home-list').value);
    if (i != null) selectHome(i, true);
  };
  $('homes-mode').onclick = () => {
    sites.cancel();
    state.mode = 'homes';
    if (weekly) state.weeklyMode = 'homes';
    if (inspectedId) rememberPlace(inspectedId);
    message = '';
    save();
    schedule();
  };
  $('sites-mode').onclick = () => {
    placingHome = false;
    state.mode = 'sites';
    if (weekly) state.weeklyMode = 'sites';
    rememberPlace(null, anchor ? districtFor(anchor)?.id : null);
    message = '';
    save();
    schedule();
  };
  $('s-fit').onclick = () => map.fit();
  $('s-plus').onclick = () => map.zoom(1.65);
  $('s-minus').onclick = () => map.zoom(1 / 1.65);
  $('score-limit').value = state.limit;
  $('score-limit').onchange = () => {
    state.limit = +$('score-limit').value;
    save();
    schedule();
  };
  $('drop-home').onclick = () => {
    placingHome = !placingHome;
    message = '';
    schedule();
  };
  $('refresh-services').hidden = true;
  $('source-info').textContent =
    fmt(homes.length) +
    ' ' +
    t('residential buildings', 'asuinrakennusta') +
    ' · ' +
    fmt(metadata.units) +
    ' ' +
    t('recorded apartments', 'kirjattua asuntoa') +
    ' · Espoo ' +
    metadata.sourceTimestamp.slice(0, 10) +
    '. ' +
    fmt(metadata.unsnappedUnits) +
    ' ' +
    t(
      'apartments have no walking vertex within 250 m.',
      'asuntoa on yli 250 metrin päässä kävelyverkon solmusta.'
    );
  $('service-state').textContent =
    t(
      'Mapped access points, including bus stops and day care in the 2 km buffer',
      'Kartoitettuja kohdepisteitä, mukana bussipysäkit ja päiväkodit myös 2 km:n reunavyöhykkeeltä'
    ) +
    ' · ' +
    fmt(osm.length) +
    ' · Service Map · HSL · OSM ' +
    source.timestamp.slice(0, 10) + ' · ' + t('Destination review', 'Kohteiden tarkistus') + ' ' +
    source.publicSources.destinationReview.reviewed;
  $('export-score').onclick = async () => {
    if (weekly) {
      try { download({schema:'espoo-destinations/v1', provenance:metadata, ...await sites.export()}); }
      catch { message=t('Export failed. Try again.','Vienti epäonnistui. Yritä uudelleen.'); schedule(); }
      return;
    }
    syncCustom(); updateScores();
    if (jobPending || customPending || pinPending || statistics.calculating || !['complete','bounded'].includes(statistics.city.status)) return;
    $('export-score').disabled = true;
    const snapshot = statistics, pinTicket = pinVersion;
    const interaction = JSON.stringify([state,homeIndex,sites.selection,$('city-district').value,$('compare-district').value]);
    try {
      const business = await sites.export();
      syncCustom(); updateScores();
      if (statistics !== snapshot || pinTicket !== pinVersion || interaction !== JSON.stringify([state,homeIndex,sites.selection,$('city-district').value,$('compare-district').value])) {
        message = t('Settings changed during export. Export the current selection again.','Asetukset vaihtuivat viennin aikana. Vie nykyinen valinta uudelleen.');
        return;
      }
      const h = pin ?? homes[homeIndex];
      const {measurement, preference, referenceId, measurementId, preferenceId} = statistics.scenario;
      const scenario = {measurement,preference,measurementId,preferenceId,referenceId};
      const selected = h ? {buildingId:h.id ?? null, point:h.point, units:pin ? 0 : h.units, scenario,
        ...assessment(h,pin ? null : homeIndex), benchmark:evaluateBenchmark(benchmarkInputs(h,metadata,source.services))} : null;
      download({
        schema: 'espoo-city-walkability/v2', code, scenario, selected,
        reference: { ...statistics.reference, policy:REFERENCE_POLICY },
        provenance: metadata,
        serviceSource: {
          timestamp: source.timestamp,
          url: source.url,
          licence: source.licence,
          publicSources: source.publicSources
        },
        crs: 'EPSG:3879',
        ...business,
        weights: { ...state.weights, ...Object.fromEntries(recreationCategories.map(k => [k, state.recreationWeights[k] ?? 0])) },
        shoreActivity: state.shoreActivity,
        shoreModel,
        recreationCategoryOrder: recreationCategories,
        rule: state.rule,
        profile: state.profile,
        thresholdMetres: state.limit,
        workLimitMetres: state.workLimit,
        workplaces: state.jobs,
        includeProposedInHomeScores: state.includeCustom,
        areaScore: statistics.city,
        selectedDistricts: districts.districts.filter(d => d.id === $('city-district').value ||
          ($('district-access').open && d.id === $('compare-district').value)).map(districtStatistics),
        cells: cells.map((c,i)=>({centre:c.point,...statistics.cells[i]})),
        homes: homes.map((h, i) => ({
          id: h.id,
          point: h.point,
          units: h.units,
          ...(h.access && { networkEntry: { kind: h.access.kind, connectorMm: h.connectorMm, ways: h.access.ways } }),
          access: exportResult(statistics.rows[i].result),
          percentileOfRecordedCandidates: statistics.reference.percentile(statistics.rows[i].result.recordedCandidateScore),
          distancesMm: h.distances,
          recreation: h.recreation?.map(r => r && ({ distanceMm: r.distanceMm, place: r.site.place, osmNode: r.site.osmNode, entranceId: r.site.id, destinationLegMm: r.site.finalWalk?.lengthMm, estimatedFinalLeg: r.site.finalWalk?.estimated })) ?? null,
          nearestServiceIds: h.nearest.map((j) => osm[j]?.id ?? null),
          customDistanceMm: custom?.distances[i] >= 0 ? custom.distances[i] : null,
          workplaces: jobResult?.homes.get(h.id)
        })),
        testHome: pin
          ? {
              point: pin.point,
              distances: pin.distances,
              recreation: pin.recreation?.map(r => r && ({ distanceMm: r.distanceMm, place: r.site.place, osmNode: r.site.osmNode, entranceId: r.site.id, destinationLegMm: r.site.finalWalk?.lengthMm, estimatedFinalLeg: r.site.finalWalk?.estimated })) ?? null,
              workplaces: jobResult?.testHome,
              access: exportResult(selected.result),
              percentileOfRecordedCandidates: statistics.reference.percentile(selected.result.recordedCandidateScore)
            }
          : null
      });
    } catch {
      message = t('Export failed. Try again.', 'Vienti epäonnistui. Yritä uudelleen.');
    } finally {
      schedule();
    }
  };
  $('workspace').hidden = false;
  $('score-load').hidden = true;
  // A persisted test pin needs fresh local routes in the new browser session.
  const params = new URLSearchParams(location.search),
    requested = ids.get(params.get('building'));
  if (requested != null) {
    state.mode = 'homes';
    selectHome(requested, true);
  } else if (params.has('building')) {
    const match = (await inspector.load()).byId.get(params.get('building'));
    if (match) {
      state.mode = 'homes';
      selectRegisterBuilding(match.id, match.point, true);
    }
  } else if (districts.districts.some((d) => d.id === params.get('district'))) {
    $('city-district').value = params.get('district');
    $('city-district').onchange();
  } else if (state.homePoint) setPin(state.homePoint, true);
  indexRecreationHomes(homes, metadata.graphVersion).then(index => {
    recreationIndex = index;
    applyRecreation();
  }).catch(() => { recreationError = true; schedule(); });
  jobs.start();
  if (shared?.cell && homeIndex != null) gridSelected = true;
  render();
  if (shared?.viewport) map.focus(shared.viewport.point, shared.viewport.span);
  else if (shared) map.fit();
}
