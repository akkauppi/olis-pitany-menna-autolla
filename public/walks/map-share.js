import { project, unproject } from '../atlas/spatial.js';
import { t } from '../atlas/i18n.js';
import { walkingPaces, weekProfiles } from './weekly-walks.js';

// These short trip codes are part of the public URL format.
const codes = {
  grocery: 'g', rail: 'r', bus: 'b', pharmacy: 'p', library: 'l', kindergarten: 'd',
  primary: 's', lowerSecondary: 'm', upperSecondary: 'u', sea: 'c', lake: 'a', park: 'k',
  work1: 'x', work2: 'y', custom: 'o'
};
const categories = new Map(Object.entries(codes).map(([id, code]) => [code, id]));
const coordinate = (n, digits) => Number(n.toFixed(digits));
const pointText = (point, digits) => unproject(point).map(n => coordinate(n, digits)).join(',');

function encodeTrips(trips) {
  return Object.entries(codes).filter(([id]) => trips[id] > 0)
    .map(([id, code]) => code + trips[id]).join('.') || 'empty';
}

function decodeTrips(text) {
  const trips = {};
  for (const token of text.split('.')) {
    const id = categories.get(token[0]);
    if (id && /^[a-z][1-9]\d?$/.test(token)) trips[id] = Number(token.slice(1));
  }
  return trips;
}

export function mapLink(base, { lang, prefs, state, building, district, cell, viewport, axis, site, route }, full = false) {
  const url = new URL(base);
  url.hash = '';
  url.search = '';
  const q = url.searchParams;
  const housing = state.mode === 'homes';
  const query = site?.search?.trim().toLocaleLowerCase() || '';
  const places = state.custom.filter(p => {
    if (full) return true;
    if (housing) return state.includeCustom && prefs.trips.custom > 0;
    const visible = ['all', 'custom'].includes(state.filter) && (p.name || p.id).toLocaleLowerCase().includes(query);
    return visible || state.portfolio.includes(p.id) || site.id === p.id;
  });
  const jobs = state.jobs.filter(j => full || (housing && prefs.trips[j.id] > 0));
  if (housing || full) {
    const trips = { ...prefs.trips };
    if (!places.length && !full) delete trips.custom;
    for (const id of ['work1', 'work2']) {
      if (!full && !jobs.some(j => j.id === id)) delete trips[id];
    }
    q.set('week', prefs.profile === 'custom' ? encodeTrips(trips) : prefs.profile);
    if (full && prefs.customTrips) q.set('my', encodeTrips(prefs.customTrips));
    if (prefs.speed !== 4.8) q.set('pace', prefs.speed);
    if (prefs.unit === 'km') q.set('u', 'km');
    if (prefs.budget !== 120) q.set('b', Number(prefs.budget.toPrecision(14)));
    if (prefs.mapColours === 'histogram') q.set('c', 'h');
    if (axis) q.set('axis', axis);
  }
  if (housing) {
    if (building) q.set('building', building);
    else if (state.homePoint) q.set('pin', pointText(state.homePoint, 8));
    else if (district) q.set('district', district);
    if (cell && building) q.set('cell', '1');
    if (route && (building || state.homePoint)) q.set('route', route);
  } else {
    q.set('sites', state.filter);
    if (state.limit !== 500) q.set('limit', state.limit);
    if (site.search) q.set('q', site.search);
    const linkId = id => {
      const i = places.findIndex(p => p.id === id);
      return i < 0 ? id : '~' + i;
    };
    if (site.id) q.set('site', linkId(site.id));
    for (const id of state.portfolio) q.append('set', linkId(id));
  }
  for (const job of jobs) {
    q.set(job.id, [job.lon, job.lat, job.name].join(','));
    if (Number.isInteger(job.weight) && job.weight !== 3) q.set(job.id + 'w', job.weight);
  }
  if (places.length && !state.includeCustom) q.set('off', '1');
  for (const place of places) q.append('place', pointText(place.point, 8) + ',' + place.name);
  if (state.shoreActivity && state.shoreActivity !== 'any') q.set('shore', state.shoreActivity);
  if (viewport) q.set('v', pointText(viewport.point, 6) + ',' + Math.max(1, Math.round(viewport.span)));
  q.set('lang', lang);
  // Keep coordinate pairs readable without changing escaping inside other fields.
  return url.href.replaceAll('%2C', ',');
}

function locationParts(value) {
  if (!value) return null;
  const [x, y, ...rest] = value.split(',');
  if (!x || !y) return null;
  const lon = Number(x), lat = Number(y);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) >= 85) return null;
  const point = project([lon, lat]);
  return point.every(Number.isFinite) ? { lon, lat, point, extra: rest.join(',') } : null;
}

export function readMapLink(q) {
  if (!q.has('week') && !q.has('sites')) return null;
  const week = q.get('week');
  const mode = q.has('sites') ? 'sites' : 'homes';
  const preset = Object.hasOwn(weekProfiles, week);
  const trips = preset ? { ...weekProfiles[week].trips } : decodeTrips(week ?? '');
  const pace = Number(q.get('pace'));
  const prefs = {
    profile: preset ? week : 'custom', trips,
    ...(q.has('my') && { customTrips: decodeTrips(q.get('my')) }),
    speed: walkingPaces.find(p => p.speed === pace)?.speed ?? 4.8,
    unit: q.get('u') === 'km' ? 'km' : 'min', mapColours: q.get('c') === 'h' ? 'histogram' : 'cutoff',
    budget: q.has('b') ? Number(q.get('b')) : 120
  };
  const custom = q.getAll('place').map((raw, i) => {
    const place = locationParts(raw);
    return place && { id: 'shared-' + i, category: 'custom', name: place.extra, point: place.point };
  }).filter(Boolean);
  const localId = id => /^~\d+$/.test(id) ? 'shared-' + id.slice(1) : id;
  const jobs = ['work1', 'work2'].flatMap(id => {
    const place = locationParts(q.get(id));
    const w = q.has(id + 'w') ? Number(q.get(id + 'w')) : 3;
    const weight = Number.isInteger(w) && w >= 0 && w <= 5 ? w : 3;
    return place ? [{ id, lon: place.lon, lat: place.lat, name: place.extra, weight }] : [];
  });
  const filter = q.get('sites');
  const limit = Number(q.get('limit'));
  const viewport = locationParts(q.get('v'));
  const span = Number(viewport?.extra);
  const axis = Number(q.get('axis'));
  const [route, place] = (q.get('route') ?? '').split(':');
  return {
    prefs: week !== null ? prefs : null,
    fullSetup: q.has('my') || (mode === 'sites' ? week !== null :
      jobs.some(job => !trips[job.id]) || (custom.length > 0 && (!trips.custom || q.get('off') === '1'))),
    axis: Number.isFinite(axis) && axis > 0 && axis <= 2e6 ? axis : 0,
    viewport: viewport && Number.isFinite(span) && span > 0 ? { point: viewport.point, span } : null,
    cell: q.get('cell') === '1',
    route: Object.hasOwn(codes, route) ? { category: route, place } : null,
    state: {
      mode, weeklyMode: mode, jobs, custom, includeCustom: custom.length > 0 && q.get('off') !== '1',
      homePoint: locationParts(q.get('pin'))?.point ?? null,
      filter: Object.hasOwn(codes, filter) && !filter.startsWith('work') ? filter : 'all',
      portfolio: q.getAll('set').map(localId), limit: [250, 350, 500, 750, 1000].includes(limit) ? limit : 500,
      shoreActivity: ['path', 'bathing'].includes(q.get('shore')) ? q.get('shore') : 'any'
    },
    site: { id: localId(q.get('site')), search: q.get('q') ?? '' }
  };
}

export function setupMapSharing(getLink, shared) {
  const el = id => document.getElementById(id);
  const dialog = el('share-dialog'), field = el('share-url'), status = el('share-status');
  const title = t('Share map', 'Jaa kartta');
  el('share-map').textContent = el('share-title').textContent = title;
  el('share-close').ariaLabel = t('Close', 'Sulje');
  el('share-copy').textContent = t('Copy link', 'Kopioi linkki');
  field.ariaLabel = t('Map link', 'Karttalinkki');
  el('share-full-label').textContent = t('Include all saved places and weekly trips', 'Liitä kaikki tallennetut paikat ja viikkomatkat');
  el('share-private').textContent = t('Anyone with the link can see these locations.', 'Linkin avaaja näkee nämä sijainnit.');
  const full = el('share-full');
  full.checked = shared?.fullSetup ?? false;
  const updateLink = () => {
    field.value = getLink(full.checked);
    const q = new URL(field.value).searchParams;
    el('share-private').hidden = !['work1', 'work2', 'place', 'pin', 'building'].some(key => q.has(key));
    status.textContent = '';
  };
  full.onchange = updateLink;
  el('share-map').hidden = false;
  el('share-map').onclick = () => {
    el('share-full-option').hidden = getLink(false) === getLink(true);
    updateLink();
    dialog.showModal();
    el('share-copy').focus();
  };
  el('share-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = t('Link copied', 'Linkki kopioitu');
    } catch {
      field.focus();
      field.select();
      status.textContent = t('Copy the selected link.', 'Kopioi valittu linkki.');
    }
  };
  field.onclick = () => field.select();
  el('share-close').onclick = () => dialog.close();
}
