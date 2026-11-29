import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { connectivity, reverseReachable } from '../scripts/directed-connectivity.mjs';
import { validateHousingCatalogue, checkAssetHash } from '../public/walks/housing-integrity.js';
import { CITY_CATEGORIES, decodeCityHomes } from '../public/walks/city-data.js';

test('one-way bridges distinguish a directed route failure from weak disconnection', () => {
  // 0 <-> 1 -> 2, 3 isolated.
  const off = [0, 1, 2, 3, 3],
    incoming = [1, 0, 1];
  const { strong, weak } = connectivity(off, incoming);
  assert.deepEqual([...strong.id], [0, 0, 2, 3]);
  assert.equal(strong.size[0], 2);
  assert.deepEqual([...weak.id], [0, 0, 0, 3]);
  assert.equal(weak.size[0], 3);
  assert.deepEqual([...reverseReachable(off, incoming, [0])], [1, 1, 0, 0]);
  assert.deepEqual([...reverseReachable(off, incoming, [2])], [1, 1, 1, 0]);
});

test('matrix and catalogue reject stale byte order, absent destination joins and measured disconnected origins', async () => {
  const source = {
    services: [
      { id: 'a', category: 'bus' },
      { id: 'b', category: 'rail' },
    ],
    graphVersion: 'g',
    version: 'p',
    timestamp: 't',
  };
  const meta = { graphVersion: 'g', serviceVersion: 'p', serviceTimestamp: 't', sourceServiceCount: 2 };
  const h = { id: 'home', node: 1, nearest: [0, -1], distances: [0, null] };
  const verify = (home = h, s = source) => validateHousingCatalogue([home], meta, s, ['bus', 'rail']);
  assert.doesNotThrow(() => verify());
  assert.throws(() => verify(h, { ...source, version: 'old' }), /editions/);
  assert.throws(() => verify(h, { ...source, services: [...source.services].reverse() }), /join/);
  for (const edit of [
    { node: -1 },
    { nearest: [-1, -1] },
    { distances: [null, null] },
    { distances: [-1, null] },
    { nearest: [2, -1] },
  ])
    assert.throws(() => verify({ ...h, ...edit }), /join/);
  const bytes = Buffer.from(JSON.stringify(source)),
    digest = createHash('sha256').update(bytes).digest('hex');
  await checkAssetHash(bytes, digest, 'catalogue');
  await assert.rejects(
    checkAssetHash(Buffer.concat([bytes, Buffer.from('\n')]), digest, 'catalogue'),
    /checksum/,
  );
});

test('historically valid housing joins remain intact and corruption cannot masquerade as missing evidence', () => {
  const base = new URL('../public/atlas/', import.meta.url);
  const raw = gunzipSync(readFileSync(new URL('city-homes.bin.gz', base)));
  const b = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
    { homes, metadata } = decodeCityHomes(b);
  validateHousingCatalogue(
    homes,
    metadata,
    JSON.parse(readFileSync(new URL('espoo-services.json', base))),
    CITY_CATEGORIES,
  );
  const start = 12 + raw.readUInt32LE(8);
  new DataView(b).setInt32(start + metadata.homes * 5 * 4, -2, true);
  assert.throws(() => decodeCityHomes(b), /negative route/);
});

test('LAN preview verifies an in-memory asset when SubtleCrypto is unavailable', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} });
  const bytes = Buffer.from('walking matrix');
  const expected = createHash('sha256').update(bytes).digest('hex');
  try {
    await checkAssetHash(bytes, expected, 'test asset');
    await assert.rejects(checkAssetHash(Buffer.from('other matrix'), expected, 'test asset'), {
      code: 'version_mismatch',
    });
  } finally {
    Object.defineProperty(globalThis, 'crypto', descriptor);
  }
});

test('the audited missing stock and controlled resident experiment reconcile to the pinned editions', () => {
  const output = new URL('../docs/validation/routes/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('route-manifest.json', output)));
  for (const [name, digest] of Object.entries(manifest.outputs)) {
    assert.equal(
      createHash('sha256')
        .update(readFileSync(new URL(name, output)))
        .digest('hex'),
      digest,
      name,
    );
  }
  const rows = gunzipSync(readFileSync(new URL('missing-buildings.jsonl.gz', output)))
    .toString()
    .trim()
    .split('\n')
    .map(JSON.parse);
  const counts = JSON.parse(readFileSync(new URL('route-summary.json', output)));
  assert.equal(new Set(rows.map((row) => row.buildingId)).size, rows.length);
  assert.equal(rows.length, counts.investigated.buildings);
  assert.equal(
    rows.reduce((sum, r) => sum + r.apartments, 0),
    counts.investigated.apartments,
  );
  for (const edition of ['before', 'after']) {
    const stock = Object.values(counts.city[edition]);
    assert.equal(
      stock.reduce((sum, s) => sum + s.buildings, 0),
      counts.city.buildings,
    );
    assert.equal(
      stock.reduce((sum, s) => sum + s.apartments, 0),
      counts.city.apartments,
    );
  }
  if (manifest.origins === 'espoo-homes-008bafd6247233f5') {
    assert.deepEqual(counts.investigated, { buildings: 638, apartments: 3968 });
    assert.deepEqual(counts.districts.Espoonlahti.before.no_routes_resolved_origin, {
      buildings: 86,
      apartments: 1027,
    });
    assert.deepEqual(counts.districts.Espoonlahti.after.no_routes_resolved_origin, {
      buildings: 4,
      apartments: 36,
    });
    const example = rows.find((row) => row.buildingId === '101484468H');
    assert.equal(example.cause, 'separate_weak_components');
    assert.equal(example.trial.populationStatus, 'complete');
    const local = rows.find((row) => row.buildingId === '101426219H');
    assert.deepEqual(local.existingRoutes, ['kindergarten']);
    assert.equal(local.egressTrial, 'existing_category_route_retained');
  }
});
