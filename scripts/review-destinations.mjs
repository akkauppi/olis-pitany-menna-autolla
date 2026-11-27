// Current routing impact of grocery candidates and reviewed school campuses.
// Run: node scripts/review-destinations.mjs > artifacts/destination-review.csv
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeCityHomes, CITY_CATEGORIES } from '../public/walks/city-data.js';

const base = new URL('../public/atlas/', import.meta.url);
const catalogue = JSON.parse(readFileSync(new URL('espoo-services.json', base)));
const raw = gunzipSync(readFileSync(new URL('city-homes.bin.gz', base)));
const { homes, metadata } = decodeCityHomes(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
if (metadata.serviceVersion !== catalogue.version) throw Error('Housing and catalogue editions differ.');
const rows = new Map();
for (const [index, site] of catalogue.services.entries()) {
  if (['supermarket', 'convenience', 'school'].includes(site.category))
    rows.set(index, { site, apartments: 0, within500: 0 });
}
for (const home of homes) {
  const counted = new Set();
  for (const category of ['grocery', 'primary', 'lowerSecondary', 'upperSecondary']) {
    const slot = CITY_CATEGORIES.indexOf(category);
    const id = home.nearest[slot];
    const row = rows.get(id);
    if (!row || counted.has(id)) continue;
    counted.add(id);
    row.apartments += home.units;
    if (home.distances[slot] <= 500000) row.within500 += home.units;
  }
}
const fields = [
  'source_id',
  'source_category',
  'name',
  'lon',
  'lat',
  'nearest_for_apartments',
  'nearest_within_500m_apartments',
  'map_record',
  'decision',
  'evidence',
  'checked_on'
];
const quote = (value) => '"' + String(value).replaceAll('"', '""') + '"';
console.log(fields.join(','));
const queue = [...rows.values()].sort(
  (a, b) => b.within500 - a.within500 || b.apartments - a.apartments || a.site.id.localeCompare(b.site.id)
);
for (const { site, apartments, within500 } of queue) {
  console.log(
    [
      site.id,
      site.category,
      site.name,
      site.lon,
      site.lat,
      apartments,
      within500,
      'https://www.openstreetmap.org/' + site.id,
      '',
      '',
      ''
    ]
      .map(quote)
      .join(',')
  );
}
