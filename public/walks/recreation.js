import { t } from '../atlas/i18n.js';
import { cityCustomDistances, cityPointAccess } from '../atlas/workplaces.js';
import { $, options, reading } from './controls.js';
import { recreationGraph, vertices } from './recreation-vertices.js';

const oittaa = 'https://www.espoo.fi/fi/hankkeet/oittaan-virkistysalue';
export const recreationPlaces = [
  { id: 'mellstenBeach', sections: ['mellstenSand', 'mellsten'], pierSection: 'mellsten', categories: ['sea'], activity: 'bathing', name: t('Haukilahti beach (Mellsten)', 'Haukilahden uimaranta (Mellsten)'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/haukilahden-uimaranta-mellsten' },
  { id: 'oittaaBeach', sections: ['oittaaBeachAccess', 'oittaaPier'], pierSection: 'oittaaPier', categories: ['lake'], activity: 'bathing', name: t('Oittaa beach, Bodominjärvi', 'Oittaan uimaranta, Bodominjärvi'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/oittaan-uimaranta' },
  { id: 'matinkylaBeach', categories: ['sea'], activity: 'bathing', name: t('Matinkylä beach', 'Matinkylän uimaranta'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/matinkylan-uimaranta' },
  { id: 'laaksolahtiBeach', categories: ['lake'], activity: 'bathing', name: t('Laaksolahti beach', 'Laaksolahden uimaranta'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/laaksolahden-uimaranta' },
  { id: 'oittaaPark', categories: ['park'], name: t('Oittaa Angry Birds park', 'Oittaan Angry Birds -puisto'),
    source: 'https://www.espoo.fi/fi/toimipisteet/oittaan-angry-birds-puisto' },
  { id: 'leimuniitty', categories: ['park'], name: t('Leimuniitynpolku, Leimuniitty', 'Leimuniitynpolku, Leimuniitty'),
    source: 'https://www.espoo.fi/fi/toimipisteet/leimuniityn-puisto' },
  { id: 'oittaaPath', categories: ['lake'], activity: 'path', name: t('Oittaa lakeside path, Bodominjärvi', 'Oittaan rantapolku, Bodominjärvi'), source: oittaa },
  { id: 'otsolahti', sections: ['otsolahtiWest', 'otsolahtiEast'], categories: ['sea', 'park'], activity: 'path', name: t('Otsolahdenranta park paths', 'Otsolahdenrannan puistokäytävät'),
    source: 'https://www.openstreetmap.org/way/1429880920' },
  { id: 'koukkuniemi', categories: ['sea', 'park'], activity: 'path', name: t('Koukkuniemenranta park, Rantaraitti', 'Koukkuniemenrannan puisto, Rantaraitti'),
    source: 'https://www.espoo.fi/fi/hankkeet/espoon-rantaraitti' }
];

const arrivals = recreationPlaces.flatMap(place =>
  (place.sections ?? [place.id]).flatMap(section => vertices[section].map(([osmNode, node, x, y]) =>
    ({ id: String(osmNode), place: place.id, section, node, point: [x, y] }))));

// A shared vertex costs the same to reach for both activities. Route to it once.
export const recreationSites = [...new Map(arrivals.map(site => [site.id, site])).values()];

export const recreationLabels = {
  sea: t('Seashore', 'Merenranta'), lake: t('Lakeshore', 'Järvenranta'), park: t('Park', 'Puisto')
};
export const nearestRecreationLabels = {
  sea: t('Nearest reviewed seashore', 'Lähin tarkistettu merenranta'),
  lake: t('Nearest reviewed lakeshore', 'Lähin tarkistettu järvenranta'),
  park: t('Nearest reviewed park', 'Lähin tarkistettu puisto')
};
export const recreationCategories = Object.keys(recreationLabels);

function arrivalName(place, endpoint) {
  if (place.activity !== 'bathing' || !endpoint) return place.name;
  return place.name + ' · ' + (endpoint.section === place.pierSection
    ? t('pier entrance', 'laiturin alku') : t('beach access', 'kulku rannalle'));
}

export const recreationPois = recreationPlaces.map(place => {
  const access = arrivals.filter(s => s.place === place.id);
  return { id: 'recreation/' + place.id, name: place.name, category: place.categories[0],
    recreationCategories: place.categories, shoreActivity: place.activity, evidence: [place.source], point: access[0].point,
    accessPoints: access.map(s => s.point), accessPointIds: access.map(s => s.id) };
});

// One reverse search per category and activity serves all registered buildings.
// The combined shore choice takes the shorter of the two activity-specific walks.
export async function indexRecreationHomes(homes, graphVersion) {
  if (graphVersion !== recreationGraph) throw Error('Recreation endpoints require review for this graph.');
  const groups = await Promise.all(recreationCategories.flatMap(category =>
    (category === 'park' ? ['any'] : ['path', 'bathing']).map(async activity => {
      const sites = recreationPlaces.filter(p => p.categories.includes(category) && (activity === 'any' || p.activity === activity))
        .flatMap(p => arrivals.filter(s => s.place === p.id).map(s => ({ ...s,
          name: arrivalName(p, s), evidence: [p.source], order: recreationPlaces.indexOf(p) })));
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
  return arrivals.filter(s => s.section === place.endpoint.section).map(s => s.point);
}

export function recreationDistances(walks) {
  const byNode = new Map(walks.map(w => [w.id, w.distanceMm]));
  return recreationPlaces.map(place => {
    let endpoint = null, distanceMm = null;
    for (const site of arrivals) {
      if (site.place !== place.id) continue;
      const cost = byNode.get(site.id);
      if (Number.isFinite(cost) && (endpoint === null || cost < distanceMm)) {
        endpoint = site;
        distanceMm = cost;
      }
    }
    return { ...place, name: arrivalName(place, endpoint), endpoint, distanceMm };
  });
}

export function reviewedDestinations(places, category, activity) {
  return places.filter(p => p.categories.includes(category) &&
    (category === 'park' || activity === 'any' || p.activity === activity))
    .sort((a, b) => (a.distanceMm ?? Infinity) - (b.distanceMm ?? Infinity));
}

const noWalk = t('No mapped walk to a reviewed destination.', 'Kävelyreittiä tarkistettuun kohteeseen ei löytynyt kartta-aineistosta.');
export const shoreActivityLabel = t('Shore activity', 'Mitä haluat tehdä rannalla?');
export const shoreActivities = [
  ['any', t('Walk or swim', 'Kävellä tai uida')],
  ['path', t('Walk along the shore', 'Kävellä rantaa pitkin')],
  ['bathing', t('Visit a public swimming beach or pier', 'Käydä uimarannalla tai uimalaiturilla')]
];
export const coverageNote = t('Only reviewed shores and parks are shown. Other places may be closer.',
  'Mukana ovat tarkistetut rannat ja puistot. Lähempänä voi olla muita kohteita.');

function resultGroup(key, label, matches, onRoute, open) {
  const details = document.createElement('details'), summary = document.createElement('summary');
  const first = matches[0];
  details.open = open;
  summary.textContent = label + ' · ' + (first?.endpoint
    ? first.name + ' · ' + reading(first.distanceMm)
    : matches.length ? noWalk : t('No reviewed destinations yet.', 'Ei vielä tarkistettuja kohteita.'));
  const list = document.createElement('ul');
  for (const place of matches) {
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
    list.append(item);
  }
  details.append(summary, list);
  return details;
}

export function recreationPanel(graphVersion, onRoute, initialActivity, onActivity) {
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
      resultGroup(key, label, reviewedDestinations(current.places, key, activity.value), onRoute, expanded[i])));
  }
  activity.onchange = () => {
    onActivity(activity.value);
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
      current = h ? { h, pin } : null;
      results.replaceChildren();
    }
    if (current) current.activity = selectedActivity;
    if (activityChanged && current?.places) display();
    show();
  };
}
