import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeBuildingRegister, tileBuildingId } from '../public/walks/building-register.js';

const atlas = new URL('../public/atlas/', import.meta.url);
const archive = JSON.parse(gunzipSync(readFileSync(new URL('building-register.json.gz', atlas))));
const register = decodeBuildingRegister(archive);

test('every registered building including point-only features has an inspectable record', () => {
  const expected = [
    ['101562533R', 0, '0513', 'Pysäköintitalot ja -hallit', 2, 482, 'polygon'],
    ['101562532P', 96, '0121', 'Asuinkerrostalot', 4, 4928, 'polygon'],
    ['103620350X', 0, '1911', 'Talousrakennukset', 1, 16, 'point']
  ];
  for (const [id, ...values] of expected) {
    const b = register.byId.get(id);
    assert.deepEqual([b.units, b.useCode, b.useLabel, b.floors, b.floorArea, b.geometry], values);
  }
  assert.equal(register.byId.size, 63665);
  assert.equal(register.buildings.filter((b) => b.geometry === 'point').length, 16);
  assert.equal(register.buildings.filter((b) => b.permanentId === null).length, 1878);
  const withMissing = { ...archive, units: archive.units.slice() };
  withMissing.units[0] = null;
  assert.equal(decodeBuildingRegister(withMissing).buildings[0].units, null);
  assert.throws(() => decodeBuildingRegister({ ...archive, units: [0] }), /Incomplete/);
});

test('Finnish and Swedish address lookups return specific buildings and preserve house-number distinctions', () => {
  const ids = (q, limit) => register.searchAddress(q, limit).map((b) => b.id);
  assert(ids('Jämeräntaival 8a').includes('101562533R'));
  assert.deepEqual(ids('Bistervägen 8 A, 02150 Esbo'), ids('Jämeräntaival 8a'));
  assert.deepEqual(ids('Bistervägen 8a, 02100 Espoo'), []);
  assert(!ids('Jämeräntaival 8').includes('101562533R'));
  assert(ids('Jämeräntaival 10', 50).includes('101562532P'));
  assert(!ids('Jämeräntaival 1', 1000).includes('101562532P'));
  assert.equal(ids('jämer', 3).length, 3);
  assert.deepEqual(ids(''), []);
});

test('all display polygons resolve to register records, including shapes lacking municipal identifiers', () => {
  const { tiles } = JSON.parse(readFileSync(new URL('city-tiles/index.json', atlas)));
  const found = new Set();
  for (const [key, name] of Object.entries(tiles)) {
    const [x, y] = key.split(',').map(Number);
    const tile = JSON.parse(gunzipSync(readFileSync(new URL('city-tiles/' + name, atlas))));
    tile.buildings.forEach((p, i) => {
      const id = tileBuildingId(tile.ids[i], p, x, y);
      assert.equal(register.byId.get(id)?.geometry, 'polygon');
      found.add(id);
    });
  }
  assert.equal(found.size, register.buildings.length - register.metadata.pointCount);
});

test('recorded apartment counts and routing origins match every building in the housing score archive', () => {
  const bytes = gunzipSync(readFileSync(new URL('city-homes.bin.gz', atlas)));
  // Read only the source columns. Service categories can change independently.
  const start = 12 + bytes.readUInt32LE(8);
  const metadata = JSON.parse(bytes.subarray(12, start));
  const ids = bytes.toString('utf8', bytes.length - metadata.idBytes).split('\n');
  const value = (column, row) => bytes.readInt32LE(start + 4 * (column * metadata.homes + row));
  assert.equal(register.metadata.sourceSha256, metadata.sourceSha256);
  for (const [i, id] of ids.entries()) {
    const building = register.byId.get(id);
    assert.equal(building.units, value(2, i));
    assert.deepEqual(
      building.point,
      metadata.coordOrigin.map((origin, axis) => origin + value(axis, i) / 1000)
    );
  }
});
