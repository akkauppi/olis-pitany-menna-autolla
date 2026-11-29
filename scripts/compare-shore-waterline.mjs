// Replay a shoreline-source change with the same homes, public walk graph and reviewed venues.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { recreationPois } from '../public/walks/recreation.js';
import published from '../public/walks/shore-access-data.js';

const asset = (f) => readFileSync(new URL('../public/atlas/' + f, import.meta.url));
function unpack(file) {
  const b = gunzipSync(asset(file));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}
const { homes, metadata } = decodeCityHomes(unpack('city-homes.bin.gz'));
const graph = openWorkplaceGraph(unpack('espoo-walk.bin.gz'));
const origins = packCityHomes(homes);
const file = process.argv[2];
if (!file) throw Error('Supply the JS output from prepare-shore-access.py --water-file');
const trial = JSON.parse(readFileSync(file, 'utf8').split('export default ')[1].trim().replace(/;$/, ''));
assert.equal(trial.graph, published.graph);
assert.equal(trial.graph, graph.metadata.version);
assert.equal(trial.shorelineSha256, createHash('sha256').update(asset('city-water.json.gz')).digest('hex'));
const summary = {
  housing: metadata.version,
  graph: trial.graph,
  shorelineSha256: trial.shorelineSha256,
  candidateCoordinates: 'EPSG:3879 easting and northing in metres',
  buildings: homes.length,
  apartments: metadata.units,
};
for (const category of ['sea', 'lake']) {
  function observations(edition) {
    const sites = new Map();
    const add = (id, point, group) => sites.set(String(id), {
      id: String(id), point, district: group?.district, water: group?.water,
    });
    for (const p of recreationPois.filter(
      (p) => !p.id.slice('recreation/'.length).includes('/') && p.recreationCategories.includes(category),
    ))
      p.accessPointIds.forEach((id, i) => add(id, p.accessPoints[i]));
    const groups = edition.places.filter((p) => (p.water === 'sea' ? 'sea' : 'lake') === category);
    for (const p of groups)
      for (const [, rows] of p.sections) for (const [id, , x, y] of rows) add(id, [x, y], p);
    const { distances } = graph.city.customDistances(origins, packCitySites([...sites.values()]));
    let within500m = 0;
    homes.forEach((h, i) => {
      if (distances[i] >= 0 && distances[i] <= 500000) within500m += h.units;
    });
    return {
      distances,
      sites,
      stats: {
        inferredGroups: groups.length,
        distinctArrivals: sites.size,
        apartmentsWithin500m: within500m,
      },
    };
  }
  const a = observations(published),
    b = observations(trial);
  const uniqueTo = (left, right) => [...left.values()]
    .filter(site => !right.has(site.id))
    .sort((x, y) => x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
  summary[category] = {
    candidateChanges: {
      added: uniqueTo(b.sites, a.sites),
      removed: uniqueTo(a.sites, b.sites),
    },
    published: a.stats,
    comparison: b.stats,
    sharedArrivals: [...a.sites.keys()].filter((k) => b.sites.has(k)).length,
    previouslyOutsideNowWithin500m: 0,
    previouslyWithinNowOutside500m: 0,
    examples: {},
  };
  const s = summary[category];
  homes.forEach((h, i) => {
    const old = a.distances[i],
      next = b.distances[i],
      near = (d) => d >= 0 && d <= 500000;
    if (near(old) && !near(next)) s.previouslyWithinNowOutside500m += h.units;
    if (near(next) && !near(old)) s.previouslyOutsideNowWithin500m += h.units;
    if (['103944623B', '1014164789', '1027625200', '101329321S', '101843289C'].includes(h.id))
      s.examples[h.id] = {
        publishedM: old < 0 ? null : old / 1000,
        comparisonM: next < 0 ? null : next / 1000,
      };
  });
}
console.log(JSON.stringify(summary, null, 2));
