// Replay the hand-reviewed catalogue and the expanded shoreline definition on the same graph.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { recreationSites, recreationPois, reviewedDestinations, recreationDistances } from '../public/walks/recreation.js';

function snapshot(name) {
  const bytes = gunzipSync(readFileSync(new URL('../public/atlas/' + name + '.bin.gz', import.meta.url)));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

const graph = openWorkplaceGraph(snapshot('espoo-walk'));
const { homes, metadata } = decodeCityHomes(snapshot('city-homes'));
const origins = packCityHomes(homes), sites = packCitySites(recreationSites);
console.log(graph.metadata.version, metadata.version);
for (const category of ['sea', 'lake']) {
  const places = recreationPois.filter(p => p.recreationCategories.includes(category));
  for (const expanded of [false, true]) {
    const ids = new Set(places.filter(p => expanded || !p.id.startsWith('recreation/shore/')).flatMap(p => p.accessPointIds));
    const { distances } = graph.city.customDistances(origins, packCitySites(recreationSites.filter(s => ids.has(s.id))));
    const apartments = homes.reduce((sum, h, i) => sum + (distances[i] >= 0 && distances[i] <= 500000 ? h.units : 0), 0);
    console.log(category, expanded ? 'including accepted inferred groups' : 'individually reviewed venues', ids.size, 'arrival vertices,', apartments, 'apartments within 500 m');
  }
}
for (const [id, category] of [
  ['103944623B', 'sea'], ['1014164789', 'sea'], ['1027625200', 'sea'], ['101329321S', 'lake'], ['101843289C', 'lake']
]) {
  const h = homes.find(h => h.id === id);
  const places = recreationDistances(graph.city.access(h.point, sites, false, h));
  for (const activity of ['any', 'path', 'bathing']) {
    const ranked = reviewedDestinations(places, category, activity);
    const previous = ranked.find(p => !p.id.startsWith('shore/')), next = ranked[0];
    console.log(id, activity, previous.distanceMm, '->', next.distanceMm, next.name, next.endpoint?.id, next.source);
  }
}
