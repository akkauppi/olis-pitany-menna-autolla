import { t } from '../atlas/i18n.js';
import { cityPointAccess } from '../atlas/workplaces.js';
import { $, reading } from './controls.js';

import { recreationGraph, vertices } from './recreation-vertices.js';

const oittaa = 'https://www.espoo.fi/fi/hankkeet/oittaan-virkistysalue';
export const recreationPlaces = [
  { id: 'mellsten', categories: ['sea'], name: t('Mellsten beach pier', 'Mellstenin uimalaituri'),
    source: 'https://www.espoo.fi/fi/liikunta-ja-luonto/ulkoliikuntapaikat/uimapaikat/uimarannat/haukilahden-uimaranta-mellsten' },
  { id: 'oittaaPier', categories: ['lake'], name: t('Oittaa beach pier, Bodominjärvi', 'Oittaan uimalaituri, Bodominjärvi'), source: oittaa },
  { id: 'leimuniitty', categories: ['park'], name: t('Leimuniitynpolku, Leimuniitty', 'Leimuniitynpolku, Leimuniitty'),
    source: 'https://www.espoo.fi/fi/toimipisteet/leimuniityn-puisto' },
  { id: 'oittaaPath', categories: ['lake'], name: t('Oittaa lakeside path, Bodominjärvi', 'Oittaan rantapolku, Bodominjärvi'), source: oittaa },
  { id: 'otsolahti', categories: ['sea', 'park'], name: t('Otsolahdenranta park paths', 'Otsolahdenrannan puistokäytävät'),
    source: 'https://www.openstreetmap.org/way/1429880920' },
  { id: 'koukkuniemi', categories: ['sea', 'park'], name: t('Koukkuniemenranta park, Rantaraitti', 'Koukkuniemenrannan puisto, Rantaraitti'),
    source: 'https://www.espoo.fi/fi/hankkeet/espoon-rantaraitti' }
];

export const recreationSites = recreationPlaces.flatMap(place => vertices[place.id].map(([osmNode, node, x, y]) =>
  ({ id: String(osmNode), place: place.id, node, point: [x, y] })));

export function recreationDistances(walks) {
  const byNode = new Map(walks.map(w => [w.id, w.distanceMm]));
  return recreationPlaces.map(place => {
    const costs = vertices[place.id].map(([id]) => byNode.get(String(id))).filter(Number.isFinite);
    return { ...place, distanceMm: costs.length ? Math.min(...costs) : null };
  });
}

export function recreationPanel(graphVersion) {
  const panel = $('recreation'), results = $('recreation-results');
  $('recreation-title').textContent = t('Walks to public shores and parks · pilot', 'Kävelymatkat yleisille rannoille ja puistoihin · kokeilu');
  $('recreation-note').textContent = t(
    'Distances go to the reviewed places and path sections below. Other public shores and parks may be closer. These walks do not affect your score.',
    'Matkat lasketaan alla mainittuihin kohteisiin ja polkuosuuksiin. Lähempänä voi olla muita yleisiä rantoja tai puistoja. Nämä matkat eivät vaikuta pisteisiin.');
  let current = null, requested = null;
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
      const places = recreationDistances(walks);
      const groups = [
        ['sea', t('Seashore', 'Merenranta')], ['lake', t('Lakeshore', 'Järvenranta')], ['park', t('Park', 'Puisto')]
      ];
      results.replaceChildren(...groups.map(([category, label]) => {
        const matches = places.filter(p => p.categories.includes(category))
          .sort((a, b) => (a.distanceMm ?? Infinity) - (b.distanceMm ?? Infinity));
        const details = document.createElement('details'), summary = document.createElement('summary');
        const list = document.createElement('ul');
        const first = matches[0];
        summary.textContent = [label, Number.isFinite(first.distanceMm) && first.name, reading(first.distanceMm)].filter(Boolean).join(' · ');
        for (const place of matches) {
          const item = document.createElement('li'), link = document.createElement('a');
          link.textContent = place.name;
          link.href = place.source;
          item.append(link, ' · ' + reading(place.distanceMm));
          list.append(item);
        }
        details.append(summary, list);
        return details;
      }));
    } catch {
      if (selection !== current) return;
      requested = null;
      results.textContent = t('Could not load walks. Reopen to retry.', 'Matkoja ei voitu ladata. Yritä uudelleen avaamalla kohta.');
    }
  }
  panel.ontoggle = show;
  return (h, pin) => {
    panel.hidden = !h;
    if (current?.h !== h) {
      current = h ? { h, pin } : null;
      results.replaceChildren();
    }
    show();
  };
}
