import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { decodeCityHomes } from '../public/walks/city-data.js';
import { openWorkplaceGraph } from '../public/atlas/workplace-worker.js';
import { project } from '../public/atlas/spatial.js';
import { groupStations, serviceGroups, studyServices } from '../public/atlas/service-catalogue.js';
import { settings } from '../public/walks/controls.js';

const edition = JSON.parse(readFileSync(new URL('../public/atlas/espoo-services.json', import.meta.url)));
const campuses = edition.services.filter((s) => s.category === 'school');

test('reviewed campus grades and programmes determine each of the three school destinations', () => {
  assert.equal(campuses.length, 82);
  assert.equal(new Set(campuses.map((s) => s.id)).size, campuses.length);
  assert(!campuses.some((s) => /Omnia|Espoon kuvataidekoulu|Keinumäen koulu/.test(s.name)));
  const byAddress = new Map(campuses.map((s) => [s.address, s]));
  assert.deepEqual(serviceGroups(byAddress.get('Opintie 1')), ['lowerSecondary', 'upperSecondary']);
  assert.deepEqual(serviceGroups(byAddress.get('Matinsyrjä 1')), ['primary', 'lowerSecondary', 'upperSecondary']);
  assert.deepEqual(serviceGroups(byAddress.get('Iivisniementie 1')), ['lowerSecondary']);
  const olari = campuses.filter((s) => s.name.startsWith('Olarin koulu'));
  assert.deepEqual(olari.map((s) => [s.grades, s.schoolLevels]).sort(), [
    ['1-4', ['primary']], ['5-9', ['primary', 'lowerSecondary']]
  ]);
  for (const s of campuses) {
    const [lo, hi] = s.grades.split('-').map(Number);
    assert.equal(s.schoolLevels.includes('primary'), Boolean(lo && lo <= 6));
    assert.equal(s.schoolLevels.includes('lowerSecondary'), Boolean(hi && hi >= 7));
    assert(s.evidence.length && s.address);
  }
});

test('neighbourhood refresh retains co-located stages as one campus and ignores generic OSM schools', () => {
  const campus = campuses.find((s) => s.name === 'Tapiolan koulu ja lukio');
  const old = { ...campus, schoolLevels: undefined };
  const shop = { ...old, category: 'supermarket', id: 'test/shop' };
  const dayCare = { ...old, category: 'kindergarten', id: 'test/day-care' };
  const merged = studyServices([old, { ...old, id: 'test/vocational' }, shop, dayCare, { ...dayCare, id: campus.id }],
    { services: [campus] }, [0, 0, 30000000, 8000000], 'EPSG:3879');
  assert.deepEqual(merged.map((s) => s.id), [dayCare.id, campus.id].sort());
  assert.deepEqual(serviceGroups(merged.find((s) => s.id === campus.id)), ['lowerSecondary', 'upperSecondary']);
});

test('saved custom school weights retain their combined weight after repeated loads', (t) => {
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v)
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  for (let weight = 0; weight <= 5; weight++) {
    storage.set('espoo-walk-preferences-v1', JSON.stringify({ profile: 'custom', weights: { school: weight, bus: 4 } }));
    const { weights } = settings('school-test').state;
    assert.equal(weights.primary + weights.lowerSecondary + weights.upperSecondary, weight);
    assert.equal(weights.bus, 4);
    assert(!Object.hasOwn(weights, 'school'));
    assert.deepEqual(settings('school-test').state.weights, weights);
  }
});

test('the catalogue records all four review editions and confirmed pharmacy additions', () => {
  const files = edition.publicSources.destinationReview.files;
  assert.equal(Object.keys(files).length, 4);
  for (const [file, expected] of Object.entries(files)) {
    const bytes = readFileSync(new URL('../docs/' + file, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected);
    const records = parse(bytes, { columns: true, skip_empty_lines: true });
    if (file === 'rail-destination-review.csv') {
      for (const station of records.filter((r) => r.decision === 'accept')) {
        const points = edition.services.filter((s) => s.stationId === 'station/' + station.mode + '/' + station.name);
        const ids = points.flatMap((p) => [p.id, ...(p.retiredIds ?? [])]);
        assert.deepEqual(ids.sort(), station.source_ids.split(' | ').sort());
      }
    } else {
      const categories = file === 'destination-review.csv' ? ['school', 'supermarket', 'convenience']
        : file === 'library-destination-review.csv' ? ['library'] : ['pharmacy'];
      const accepted = records.filter((r) => r.study_scope === 'espoo' && ['accept', 'add'].includes(r.decision));
      const sites = edition.services.filter((s) => categories.includes(s.category));
      assert.deepEqual(sites.map((s) => s.id).sort(), accepted.map((r) => r.source_id).sort());
    }
  }
  const count = (key) => edition.services.filter((s) => serviceGroups(s).includes(key)).length;
  assert.deepEqual(['grocery', 'pharmacy', 'library', 'bus'].map(count), [88, 21, 16, 2237]);
  assert.deepEqual(edition.services.filter((s) => s.pointSource === 'directory-point')
    .map((s) => s.name).sort(), ['Kalajärven sivuapteekki', 'Mankkaan OmaApteekki']);
  assert(!edition.services.some((s) => /^(KKJ|Wolt Market Lepuski|Thai Market Olari)$/.test(s.name)));
});

test('Aalto metro counts the union of its two entrances as one business location', () => {
  function unpack(name) {
    const bytes = gunzipSync(readFileSync(new URL('../public/atlas/' + name, import.meta.url)));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  const rail = edition.services.filter((s) => s.category === 'rail')
    .map((s) => ({ ...s, point: project([s.lon, s.lat]) }));
  assert.equal(groupStations(rail, new Set()).length, 29);
  const points = rail.filter((s) => s.name === 'Aalto-yliopisto' && s.mode === 'metro');
  assert.deepEqual(points.map((s) => s.ref).sort(), ['A', 'B']);
  const selection = new Set([points[0].id, points[1].id]);
  const [station] = groupStations(points, selection);
  assert.deepEqual([...selection], [station.id]);
  const houses = packCityHomes(decodeCityHomes(unpack('city-homes.bin.gz')).homes);
  const graph = openWorkplaceGraph(unpack('espoo-walk.bin.gz')).city;
  const separate = graph.catchments(houses, packCitySites(points), 750, points.map((s) => s.id));
  const combined = graph.catchments(houses, packCitySites([station]), 750, [station.id], station.id);
  assert(combined.union > Math.max(...separate.counts));
  assert(combined.union < separate.counts.reduce((a, b) => a + b));
  assert.equal(combined.union, separate.union);
  assert.deepEqual(combined.counts, [separate.union]);
});
