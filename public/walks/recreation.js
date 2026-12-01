import { t } from '../atlas/i18n.js';
import { cityCustomDistances, cityPointAccess } from '../atlas/workplaces.js';
import { $, options, reading } from './controls.js';
import { recreationGraph, vertices } from './recreation-vertices.js';
import reviewed from './reviewed-recreation-data.js';
import { project } from '../atlas/spatial.js';
import shoreData from './shore-access-data.js';

const oittaa = 'https://www.espoo.fi/fi/hankkeet/oittaan-virkistysalue';
export const recreationPlaces = [
  { id: 'mellstenBeach', sections: ['mellstenSand', 'mellsten'], pierSection: 'mellsten', categories: ['sea'], activity: 'bathing', name: t('Haukilahti beach (Mellsten)', 'Haukilahden uimaranta (Mellsten)'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/haukilahden-uimaranta-mellsten' },
  { id: 'oittaaBeach', waterbody: 'Bodominjärvi', sections: ['oittaaBeachAccess', 'oittaaPier'], pierSection: 'oittaaPier', categories: ['lake'], activity: 'bathing', name: t('Oittaa beach, Bodominjärvi', 'Oittaan uimaranta, Bodominjärvi'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/oittaan-uimaranta' },
  { id: 'matinkylaBeach', categories: ['sea'], activity: 'bathing', name: t('Matinkylä beach', 'Matinkylän uimaranta'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/matinkylan-uimaranta' },
  { id: 'laaksolahtiBeach', waterbody: 'Pitkäjärvi', categories: ['lake'], activity: 'bathing', name: t('Laaksolahti beach', 'Laaksolahden uimaranta'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/laaksolahden-uimaranta' },
  { id: 'oittaaPark', categories: ['park'], name: t('Oittaa Angry Birds park', 'Oittaan Angry Birds -puisto'),
    source: 'https://www.espoo.fi/fi/toimipisteet/oittaan-angry-birds-puisto' },
  { id: 'leimuniitty', categories: ['park'], name: t('Leimuniitynpolku, Leimuniitty', 'Leimuniitynpolku, Leimuniitty'),
    source: 'https://www.espoo.fi/fi/toimipisteet/leimuniityn-puisto' },
  { id: 'oittaaPath', waterbody: 'Bodominjärvi', categories: ['lake'], activity: 'path', name: t('Oittaa lakeside path, Bodominjärvi', 'Oittaan rantapolku, Bodominjärvi'), source: oittaa },
  { id: 'otsolahti', sections: ['otsolahtiWest', 'otsolahtiEast'], categories: ['sea', 'park'], activity: 'path', name: t('Otsolahdenranta park paths', 'Otsolahdenrannan puistokäytävät'),
    source: 'https://www.openstreetmap.org/way/1429880920' },
  { id: 'koukkuniemi', categories: ['sea', 'park'], activity: 'path', name: t('Koukkuniemenranta park, Rantaraitti', 'Koukkuniemenrannan puisto, Rantaraitti'),
    source: 'https://www.espoo.fi/fi/hankkeet/espoon-rantaraitti' }
];

export const shoreModel = { edition: 'espoo-reviewed-shores-2026-11-29-v1', parkEdition: 'espoo-reviewed-parks-2026-11-29-v1', graph: shoreData.graph };
if (shoreData.graph !== recreationGraph || reviewed.graph !== recreationGraph) throw Error('Shore data and walking graph differ.');
const sectionVertices = { ...vertices };
const sectionSources = new Map();
for (const { rows, ...place } of [...reviewed.parks, ...reviewed.beaches]) {
  sectionVertices[place.id] = rows;
  if (place.finalWalk?.lonLat) {
    place.finalWalk = { ...place.finalWalk, points: place.finalWalk.lonLat.map(p => project(p)) };
  }
  recreationPlaces.push({ categories: ['park'], ...place });
}
const acceptedShores = new Set(reviewed.shores);
for (const { district, water, activity, title, sections } of shoreData.places) {
  const category = water === 'sea' ? 'sea' : 'lake';
  const id = ['shore', activity, sections[0][0], sections[0][1][0][0]].join('/');
  if (!acceptedShores.has(id)) continue;
  const keys = [];
  for (const [way, rows] of sections) {
    const key = id + '/' + way + '/' + rows[0][0];
    keys.push(key);
    sectionVertices[key] = rows;
    sectionSources.set(key, 'https://www.openstreetmap.org/way/' + way);
  }
  const shore = water === 'sea' ? t('Seashore', 'Merenranta') : water;
  const name = [district, title || shore, title && water !== 'sea' && water !== district ? water : null,
    activity === 'arrival' ? t('shore access', 'kulku rantaan') : null].filter(Boolean).join(' · ');
  recreationPlaces.push({ id, name, waterbody: water, categories: [category], activity, sections: keys, source: sectionSources.get(keys[0]) });
}

const arrivalsByPlace = new Map(recreationPlaces.map(place => [place.id,
  (place.sections ?? [place.id]).flatMap(section => sectionVertices[section].map(([osmNode, node, x, y]) =>
    ({ id: place.finalWalk ? place.id + '/terminal' : String(osmNode),
      osmNode: Number.isSafeInteger(osmNode) ? String(osmNode) : null,
      place: place.id, section, node, point: [x, y], finalWalk: place.finalWalk })))]));
function distinctArrivals(arrivals) {
  const byId = new Map();
  for (const arrival of arrivals) if (!byId.has(arrival.id)) byId.set(arrival.id, arrival);
  return [...byId.values()];
}
export const recreationSites = distinctArrivals([...arrivalsByPlace.values()].flat());

export const recreationLabels = {
  sea: t('Seashore', 'Merenranta'), lake: t('Lakeshore', 'Järvenranta'), park: t('Park', 'Puisto')
};
export const nearestRecreationLabels = {
  sea: t('Nearest mapped seashore access', 'Lähin kulku merenrantaan'),
  lake: t('Nearest mapped lakeshore access', 'Lähin kulku järvenrantaan'),
  park: t('Nearest reviewed park', 'Lähin tarkistettu puisto')
};
export const recreationCategories = Object.keys(recreationLabels);

function arrivalName(place, endpoint) {
  if (place.activity !== 'bathing' || !endpoint) return place.name;
  if (endpoint.finalWalk?.estimated) return place.name + t(' · includes about 40 m of estimated path', ' · sisältää noin 40 m arvioitua polkua');
  return place.name + ' · ' + (endpoint.section === place.pierSection
    ? t('pier entrance', 'laiturin alku') : t('beach access', 'kulku rannalle'));
}

export const recreationPois = recreationPlaces.map(place => {
  const access = distinctArrivals(arrivalsByPlace.get(place.id));
  return { id: 'recreation/' + place.id, name: place.name, category: place.categories[0],
    recreationCategories: place.categories, shoreActivity: place.activity, evidence: [place.source], point: access[0].point,
    ...(place.finalWalk && { finalWalks: access.map(s => s.finalWalk) }),
    accessPoints: access.map(s => s.point), accessPointIds: access.map(s => s.id),
    ...(place.activity === 'path' && { shoreSections: (place.sections ?? [place.id]).map(section =>
      sectionVertices[section].map(([, , x, y]) => [x, y])) }) };
});

// One reverse search per category and activity serves all registered buildings.
// The combined shore choice takes the shorter of the two activity-specific walks.
export async function indexRecreationHomes(homes, graphVersion) {
  if (graphVersion !== recreationGraph) throw Error('Recreation endpoints require review for this graph.');
  const groups = await Promise.all(recreationCategories.flatMap(category =>
    (category === 'park' ? ['any'] : ['path', 'bathing', 'arrival']).map(async activity => {
      const sites = distinctArrivals(recreationPlaces.filter(p => p.categories.includes(category) && (activity === 'any' || p.activity === activity))
        .flatMap(p => arrivalsByPlace.get(p.id).map(s => ({ ...s,
          name: arrivalName(p, s), evidence: [sectionSources.get(s.section) ?? p.source], order: recreationPlaces.indexOf(p) }))));
      const index = await cityCustomDistances(homes, sites, graphVersion);
      return { category, activity, sites, ...index };
    })));
  return (i, activity) => nearestRecreation(groups, i, activity);
}

export function nearestRecreation(groups, i, activity) {
  return recreationCategories.map(category => {
    let best = null;
    for (const group of groups) {
      if (category !== group.category || (category !== 'park' && activity !== 'any' && group.activity !== activity)) continue;
      const distanceMm = group.distances[i], site = group.sites[group.nearest[i]];
      if (site && distanceMm >= 0 && (!best || distanceMm < best.distanceMm ||
          (distanceMm === best.distanceMm && site.order < best.site.order))) best = { site, distanceMm };
    }
    return best;
  });
}

export function pinRecreation(places, activity) {
  return recreationCategories.map(category => {
    const [p] = reviewedDestinations(places, category, activity);
    return p?.endpoint ? { distanceMm: p.distanceMm, site: { ...p.endpoint, name: p.name, evidence: [p.source] } } : null;
  });
}

export function watersideSection(place) {
  if (place?.activity !== 'path' || !place.endpoint) return [];
  return sectionVertices[place.endpoint.section].map(([, , x, y]) => [x, y]);
}

export function recreationDistances(walks) {
  const byNode = new Map(walks.map(w => [w.id, w.distanceMm]));
  return recreationPlaces.map(place => {
    let endpoint = null, distanceMm = null;
    for (const site of arrivalsByPlace.get(place.id)) {
      const cost = byNode.get(site.id);
      if (Number.isFinite(cost) && (endpoint === null || cost < distanceMm)) {
        endpoint = site;
        distanceMm = cost;
      }
    }
    return { ...place, source: sectionSources.get(endpoint?.section) ?? place.source, name: arrivalName(place, endpoint), endpoint, distanceMm };
  });
}

export function reviewedDestinations(places, category, activity) {
  return places.filter(p => p.categories.includes(category) &&
    (category === 'park' || activity === 'any' || p.activity === activity))
    .sort((a, b) => (a.distanceMm ?? Infinity) - (b.distanceMm ?? Infinity));
}

const noWalk = t('No mapped walking route to these places.', 'Kävelyreittiä näihin kohteisiin ei löytynyt kartta-aineistosta.');
export const shoreActivityLabel = t('Shore activity', 'Mitä haluat tehdä rannalla?');
export const shoreActivities = [
  ['any', t('Reach the water’s edge', 'Päästä veden äärelle')],
  ['path', t('Walk along the shore', 'Kävellä rantaa pitkin')],
  ['bathing', t('Visit a public swimming beach or pier', 'Käydä uimarannalla tai uimalaiturilla')]
];
export const coverageNote = t('Includes 319 reviewed parks, 23 mainland walking beaches and accepted shore paths and approaches. Additional local access may exist.',
  'Mukana on 319 tarkistettua puistoa, 23 mantereelta kävellen saavutettavaa uimarantaa sekä hyväksyttyjä rantapolkuja ja kulkupaikkoja. Muitakin reittejä voi olla.');

function resultGroup(key, label, matches, onRoute, open) {
  const details = document.createElement('details'), summary = document.createElement('summary');
  const first = matches[0];
  details.open = open;
  summary.textContent = label + ' · ' + (first?.endpoint
    ? first.name + ' · ' + reading(first.distanceMm)
    : matches.length ? noWalk : t('No reviewed destinations yet.', 'Ei vielä tarkistettuja kohteita.'));
  const list = document.createElement('ul'), rest = document.createElement('ul');
  for (const [i, place] of matches.entries()) {
    const item = document.createElement('li'), link = document.createElement('a');
    link.href = place.source;
    link.textContent = place.name;
    item.append(link, ' · ' + (place.endpoint ? reading(place.distanceMm) : noWalk));
    if (place.endpoint) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t('Show route', 'Näytä reitti');
      button.setAttribute('aria-label', button.textContent + ' · ' + place.name);
      button.onclick = () => onRoute(place, key);
      item.append(' ', button);
    }
    (i < 3 ? list : rest).append(item);
  }
  details.append(summary, list);
  if (rest.childElementCount) {
    const more = document.createElement('details'), heading = document.createElement('summary');
    heading.textContent = t('More places', 'Lisää kohteita') + ' (' + rest.childElementCount + ')';
    more.append(heading, rest);
    details.append(more);
  }
  return details;
}

export function recreationPanel(graphVersion, onRoute, initialActivity, onActivity, sharedRoute) {
  const panel = $('recreation'), results = $('recreation-results'), activity = $('shore-activity');
  $('recreation-title').textContent = t('Explore shore and park routes', 'Katso rantojen ja puistojen reitit');
  $('recreation-note').textContent = t('Choose a place to see the walk to its access point.', 'Valitse kohde, niin näet kävelyreitin sen kulkupisteeseen.');
  $('shore-activity-label').textContent = shoreActivityLabel;
  options(activity, shoreActivities, initialActivity);
  const groups = Object.entries(nearestRecreationLabels);
  let current = null, requested = null;
  function display() {
    const expanded = Array.from(results.children, item => item.open);
    results.replaceChildren(...groups.map(([key, label], i) =>
      resultGroup(key, label, reviewedDestinations(current.places, key, activity.value), onRoute, expanded[i] ?? (key !== 'park'))));
  }
  activity.onchange = () => {
    onActivity(activity.value);
    if (current?.places) {
      current.activity = activity.value;
      display();
    }
  };
  async function show() {
    if (!current || !panel.open || requested === current) return;
    const selection = requested = current;
    if (graphVersion !== recreationGraph) {
      results.textContent = t('Access points await review for this graph edition.', 'Kulkupisteet tarkistetaan uudelle verkkoversiolle.');
      return;
    }
    results.textContent = t('Calculating walks…', 'Lasketaan kävelyreittejä…');
    try {
      const entry = selection.pin ? null : { graphVersion, node: selection.h.node, connectorMm: selection.h.connectorMm };
      const walks = await cityPointAccess(selection.h.point, recreationSites, entry, recreationGraph);
      if (selection !== current) return;
      current.places = recreationDistances(walks);
      display();
      if (selection.route && panel.open) {
        const { category, place } = selection.route;
        const match = current.places.find(p => p.id === place && p.categories.includes(category) && p.endpoint);
        if (match) onRoute(match, category, true);
        selection.route = null;
      }
    } catch {
      if (selection !== current) return;
      requested = null;
      results.textContent = t('Could not load walks. Reopen to retry.', 'Matkoja ei voitu ladata. Yritä uudelleen avaamalla kohta.');
    }
  }
  panel.ontoggle = () => panel.open ? show() : onRoute(null);
  return (h, pin, selectedActivity) => {
    const activityChanged = activity.value !== selectedActivity || current?.activity !== selectedActivity;
    activity.value = selectedActivity;
    panel.hidden = !h;
    if ((current?.h ?? null) !== h) {
      current = h ? { h, pin, route: sharedRoute } : null;
      if (current && sharedRoute) {
        sharedRoute = null;
        panel.open = true;
      }
      results.replaceChildren();
    }
    if (current) current.activity = selectedActivity;
    if (activityChanged && current?.places) display();
    show();
  };
}
