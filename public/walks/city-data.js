import { checkAssetHash } from './housing-integrity.js';
export const CITY_CATEGORIES = Object.freeze([
  'grocery',
  'pharmacy',
  'library',
  'primary',
  'lowerSecondary',
  'upperSecondary',
  'kindergarten',
  'bus',
  'rail'
]);
const source = new URL('../atlas/city-homes.bin.gz', import.meta.url);
const text = new TextDecoder('utf-8', { fatal: true });
let loading;

export function decodeCityHomes(buffer) {
  if (buffer.byteLength < 12 || text.decode(new Uint8Array(buffer, 0, 8)) !== 'ECHOM1\0\0')
    throw new Error('Unrecognised Espoo housing archive.');
  const headerBytes = new DataView(buffer).getUint32(8, true),
    start = 12 + headerBytes;
  if (headerBytes % 4 || start > buffer.byteLength) throw new Error('Incomplete housing archive header.');
  const metadata = JSON.parse(text.decode(new Uint8Array(buffer, 12, headerBytes)));
  const count = metadata.homes,
    groups = CITY_CATEGORIES.length,
    fields = 5 + 2 * groups;
  if (
    !Number.isSafeInteger(count) ||
    count <= 0 ||
    !Number.isSafeInteger(metadata.idBytes) ||
    metadata.idBytes <= 0 ||
    metadata.crs !== 'EPSG:3879' ||
    !Array.isArray(metadata.categoryOrder) ||
    metadata.categoryOrder.length !== groups ||
    !CITY_CATEGORIES.every((c, i) => metadata.categoryOrder[i] === c) ||
    start + count * fields * 4 + metadata.idBytes !== buffer.byteLength
  )
    throw new Error('Incomplete or incompatible housing archive.');
  const columns = new Int32Array(buffer, start, fields * count);
  const ids = text.decode(new Uint8Array(buffer, start + columns.byteLength, metadata.idBytes)).split('\n');
  if (ids.length !== count || ids.some(id => !id) || new Set(ids).size !== count)
    throw new Error('Housing archive identifier mismatch.');
  const homes = new Array(count),
    [east, north] = metadata.coordOrigin;
  for (let i = 0; i < count; i++) {
    const distances = new Array(groups),
      nearest = new Array(groups);
    for (let g = 0; g < groups; g++) {
      const d = columns[(5 + g) * count + i];
      if (d < -1) throw Error('Invalid negative route distance in housing archive.');
      distances[g] = d === -1 ? null : d;
      nearest[g] = columns[(5 + groups + g) * count + i];
    }
    const connector = columns[4 * count + i];
    homes[i] = {
      id: ids[i],
      point: [east + columns[i] / 1000, north + columns[count + i] / 1000],
      units: columns[2 * count + i],
      node: columns[3 * count + i],
      connectorMm: connector < 0 ? null : connector,
      distances,
      nearest
    };
  }
  for (const [index, initialNode, initialConnectorMm, points, ways, kind = 'mapped'] of metadata.homeAccess
    ?.records ?? []) {
    if (
      !Number.isInteger(index) ||
      !homes[index] ||
      homes[index].access ||
      !Number.isInteger(initialNode) ||
      initialNode < 0 ||
      !Number.isInteger(initialConnectorMm) ||
      initialConnectorMm < 0 ||
      !Array.isArray(points) ||
      points.length < 2 ||
      !points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) ||
      !Array.isArray(ways) ||
      !['mapped', 'inferred'].includes(kind) ||
      !ways.length ||
      (kind === 'mapped' && ways.length !== 1) ||
      !ways.every((id) => Number.isSafeInteger(id) && id > 0)
    )
      throw new Error('Invalid mapped housing access path.');
    homes[index].access = { initialNode, initialConnectorMm, points, ways, kind };
  }
  return { homes, metadata };
}

export async function loadCityHomes() {
  if (!loading)
    loading = (async () => {
      const response = await fetch(source);
      if (!response.ok)
        throw new Error('The Espoo housing archive could not be loaded (' + response.status + ').');
      let bytes = await response.arrayBuffer();
      const first = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
      if (first[0] === 0x1f && first[1] === 0x8b) {
        bytes = await new Response(
          new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
        ).arrayBuffer();
      }
      const housing = decodeCityHomes(bytes);
      const start = 12 + new DataView(bytes).getUint32(8, true);
      await checkAssetHash(new Uint8Array(bytes, start), housing.metadata.payloadSha256, 'Housing matrix');
      return housing;
    })().catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

// Reuse a city first leg in a clipped study only when the building is still
// attached to the same source vertex and the public entry exists in the clip.
export function studyHomeEntries(data, housing) {
  if (
    !data.cityNodes ||
    data.provenance.crs !== 'EPSG:3879' ||
    !data.provenance.sources.some(
      (s) => s.transport === 'bundled' && s.version === housing.metadata.graphVersion
    )
  )
    return data;
  const localNodes = new Map(data.cityNodes.map((node, i) => [node, i]));
  const attached = new Map(housing.homes.filter((h) => h.access).map((h) => [h.id, h]));
  const buildings = data.buildings.map((b) => {
    const h = attached.get(b.id);
    if (
      !h ||
      !b.residentialUse ||
      !b.units ||
      data.cityNodes[b.node] !== h.access.initialNode ||
      !localNodes.has(h.node)
    )
      return b;
    const connectorMm = b.connectorMm + h.connectorMm - h.access.initialConnectorMm;
    if (connectorMm > 250000) return b;
    return {
      ...b,
      node: localNodes.get(h.node),
      connectorMm,
      networkEntry: {
        kind: h.access.kind,
        ways: h.access.ways,
        node: h.node,
        connectorMm,
        points: h.access.points,
        graphVersion: housing.metadata.graphVersion
      },
      approachPoints: h.access.points.map((p) => p.map((v, i) => v - data.origin[i]))
    };
  });
  return {
    ...data,
    buildings,
    provenance: { ...data.provenance, graphVersion: housing.metadata.graphVersion }
  };
}
