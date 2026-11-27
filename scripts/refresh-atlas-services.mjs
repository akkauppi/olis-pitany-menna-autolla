// Refreshes mapped services only. The frozen population, walking graph and sites stay pinned.
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { extent, geographicBox } from '../public/atlas/spatial.js';
import { studyServices } from '../public/atlas/service-catalogue.js';
import { serviceRequests, parseServices } from '../public/atlas/walk-source.js';

const {
  values: { at, output }
} = parseArgs({
  options: {
    at: { type: 'string' },
    output: {
      type: 'string',
      default: fileURLToPath(new URL('../public/atlas/reference-services.json', import.meta.url))
    }
  }
});
if (at && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(at) || !Number.isFinite(Date.parse(at))))
  throw Error('Use a UTC snapshot time such as 2026-11-26T23:00:00Z for --at.');

const reference = JSON.parse(
  await readFile(new URL('../public/atlas/geography.json', import.meta.url), 'utf8')
);
const [ox, oy] = reference.origin;
const cornerPoints = reference.cells.flatMap((cell) => cell.rings[0].map(([x, y]) => [ox + x, oy + y]));
const buffered = extent(cornerPoints).map((v, i) => v + (i < 2 ? -1000 : 1000));
const bbox = geographicBox(buffered, 'EPSG:3067');
const regional = JSON.parse(await readFile(new URL('../public/atlas/espoo-services.json', import.meta.url)));
const errors = [];
let asset;
for (const candidate of serviceRequests(bbox)) {
  const url = new URL(candidate);
  if (at) url.searchParams.set('data', url.searchParams.get('data').replace(';', '[date:"' + at + '"];'));
  console.log('Requesting the reference services from ' + url.hostname);
  try {
    const res = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(75000),
      headers: {
        'User-Agent': 'ResolutionAtlas/1.0 (Espoo public geographic study)',
        Accept: 'application/json'
      }
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw Error('HTTP ' + res.status);
    }
    const snapshot = parseServices(await res.text());
    if (!Number.isFinite(Date.parse(snapshot.timestamp))) throw Error('Missing OSM replication timestamp.');
    if (at && Date.parse(at) > Date.parse(snapshot.timestamp)) throw Error('Provider has not replicated the requested snapshot.');
    const services = studyServices(snapshot.services, regional, buffered, 'EPSG:3067');
    if (!services.length || new Set(services.map((s) => s.id)).size !== services.length)
      throw Error('Unexpected empty or duplicate service records.');
    asset = {
      services,
      publicSources: regional.publicSources,
      timestamp: at || snapshot.timestamp,
      url: url.href,
      bbox,
      retrieved: new Date().toISOString(),
      source: regional.source,
      licence: 'ODbL 1.0',
      attribution: '© OpenStreetMap contributors',
      attributionUrl: 'https://www.openstreetmap.org/copyright',
      licenceUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
      studySnapshot: reference.provenance.snapshot,
      scope:
        'Reviewed Espoo destinations, HSL bus stops and OSM day care within 1,000 m of the selected grid-cell bounding rectangle in EPSG:3067. The walking graph is clipped separately.'
    };
    break;
  } catch (error) {
    errors.push(url.hostname + ' — ' + error.message);
  }
}
if (!asset) throw Error('No complete service response. ' + errors.join(' / '));
const temp = output + '.' + randomUUID() + '.tmp';
try {
  await writeFile(temp, JSON.stringify(asset) + '\n', { flag: 'wx' });
  await rename(temp, output);
} finally {
  await rm(temp, { force: true });
}
console.log('Saved ' + asset.services.length + ' mapped services at ' + asset.timestamp + ' to ' + output);
