import { t } from '../atlas/i18n.js';
import { cityPointAccess } from '../atlas/workplaces.js';
import { $, options, reading } from './controls.js';
import { recreationGraph, vertices } from './recreation-vertices.js';

const oittaa = 'https://www.espoo.fi/fi/hankkeet/oittaan-virkistysalue';
export const recreationPlaces = [
  { id: 'mellsten', categories: ['sea'], activity: 'pier', name: t('Entrance to Mellsten beach pier', 'Mellstenin uimalaiturin alku'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/haukilahden-uimaranta-mellsten' },
  { id: 'oittaaPier', categories: ['lake'], activity: 'pier', name: t('Entrance to Oittaa beach pier, Bodominjärvi', 'Oittaan uimalaiturin alku, Bodominjärvi'), source: oittaa },
  { id: 'leimuniitty', categories: ['park'], name: t('Leimuniitynpolku, Leimuniitty', 'Leimuniitynpolku, Leimuniitty'),
    source: 'https://www.espoo.fi/fi/toimipisteet/leimuniityn-puisto' },
  { id: 'oittaaPath', categories: ['lake'], activity: 'path', name: t('Oittaa lakeside path, Bodominjärvi', 'Oittaan rantapolku, Bodominjärvi'), source: oittaa },
  { id: 'otsolahti', sections: ['otsolahtiWest', 'otsolahtiEast'], categories: ['sea', 'park'], activity: 'path', name: t('Otsolahdenranta park paths', 'Otsolahdenrannan puistokäytävät'),
    source: 'https://www.openstreetmap.org/way/1429880920' },
  { id: 'koukkuniemi', categories: ['sea', 'park'], activity: 'path', name: t('Koukkuniemenranta park, Rantaraitti', 'Koukkuniemenrannan puisto, Rantaraitti'),
    source: 'https://www.espoo.fi/fi/hankkeet/espoon-rantaraitti' }
];

export const recreationSites = recreationPlaces.flatMap(place =>
  (place.sections ?? [place.id]).flatMap(section => vertices[section].map(([osmNode, node, x, y]) =>
    ({ id: String(osmNode), place: place.id, section, node, point: [x, y] }))));

export function watersideSection(place) {
  if (place?.activity !== 'path' || !place.endpoint) return [];
  return recreationSites.filter(s => s.section === place.endpoint.section).map(s => s.point);
}

export function recreationDistances(walks) {
  const byNode = new Map(walks.map(w => [w.id, w.distanceMm]));
  return recreationPlaces.map(place => {
    let endpoint = null, distanceMm = null;
    for (const site of recreationSites) {
      if (site.place !== place.id) continue;
      const cost = byNode.get(site.id);
      if (Number.isFinite(cost) && (endpoint === null || cost < distanceMm)) {
        endpoint = site;
        distanceMm = cost;
      }
    }
    return { ...place, endpoint, distanceMm };
  });
}

export function reviewedDestinations(places, category, activity) {
  return places.filter(p => p.categories.includes(category) &&
    (category === 'park' || activity === 'any' || p.activity === activity))
    .sort((a, b) => (a.distanceMm ?? Infinity) - (b.distanceMm ?? Infinity));
}

const noWalk = t('No mapped walk to a reviewed destination.', 'Kävelyreittiä tarkistettuun kohteeseen ei löytynyt kartta-aineistosta.');
export function recreationReading(mm) {
  if (!Number.isFinite(mm)) return noWalk;
  const rounded = mm >= 10000 ? Math.round(mm / 10000) * 10000 : mm;
  return t('about ', 'noin ') + reading(rounded);
}

function resultGroup(label, matches, onRoute, open) {
  const details = document.createElement('details'), summary = document.createElement('summary');
  const first = matches[0];
  details.open = open;
  summary.textContent = label + ' · ' + (first?.endpoint
    ? first.name + ' · ' + recreationReading(first.distanceMm)
    : matches.length ? noWalk : t('No reviewed destinations yet.', 'Ei vielä tarkistettuja kohteita.'));
  const list = document.createElement('ul');
  for (const place of matches) {
    const item = document.createElement('li'), link = document.createElement('a');
    link.href = place.source;
    link.textContent = place.name;
    item.append(link, ' · ' + (place.endpoint ? recreationReading(place.distanceMm) : noWalk));
    if (place.endpoint) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t('Show route', 'Näytä reitti');
      button.setAttribute('aria-label', button.textContent + ' · ' + place.name);
      button.onclick = () => onRoute(place);
      item.append(' ', button);
    }
    list.append(item);
  }
  details.append(summary, list);
  return details;
}

export function recreationPanel(graphVersion, onRoute) {
  const panel = $('recreation'), results = $('recreation-results'), activity = $('shore-activity');
  $('recreation-title').textContent = t('Walks to public shores and parks · pilot', 'Kävelymatkat yleisille rannoille ja puistoihin · kokeilu');
  $('recreation-note').textContent = t(
    'The nearest reviewed destination is shown first. Other places may be closer. These walks do not affect your score.',
    'Lähin tarkistettu kohde näkyy ensin. Lähempänä voi olla muita kohteita. Nämä matkat eivät vaikuta pisteisiin.');
  $('shore-activity-label').textContent = t('What would you like to do by the water?', 'Mitä haluat tehdä rannalla?');
  options(activity, [
    ['any', t('Walk along the shore or visit a pier', 'Kävellä rantaa pitkin tai käydä laiturilla')],
    ['path', t('Walk along the shore', 'Kävellä rantaa pitkin')],
    ['pier', t('Visit a bathing pier', 'Käydä uimalaiturilla')]
  ], 'any');
  const groups = [['sea', t('Seashore', 'Merenranta')], ['lake', t('Lakeshore', 'Järvenranta')], ['park', t('Park', 'Puisto')]];
  let current = null, requested = null;
  function display() {
    const expanded = Array.from(results.children, item => item.open);
    results.replaceChildren(...groups.map(([key, label], i) =>
      resultGroup(label, reviewedDestinations(current.places, key, activity.value), onRoute, expanded[i])));
  }
  activity.onchange = () => {
    onRoute(null);
    if (current?.places) display();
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
  return (h, pin) => {
    panel.hidden = !h;
    if ((current?.h ?? null) !== h) {
      current = h ? { h, pin } : null;
      results.replaceChildren();
    }
    show();
  };
}
