// Local inspector data. All projected locations are absolute EPSG:3879 metres.
const source = new URL('../atlas/building-register.json.gz', import.meta.url);
let loading;

export function tileBuildingId(id, polygon, tileX, tileY) {
  if (id) return id;
  let hash = 0xcbf29ce484222325n;
  function add(value) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(value)) * 0x100000001b3n);
  }
  for (const ring of polygon) {
    add(ring.length);
    for (let i = 0; i < ring.length; i += 2) {
      add(tileX + ring[i]);
      add(tileY + ring[i + 1]);
    }
  }
  return 'footprint-' + hash.toString(16).padStart(16, '0');
}

function textKey(value) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/[,\s]+/g, ' ')
    .trim()
    .replace(/(\d)\s+([a-zåäö])(?=$|[-/])/gu, '$1$2');
}

function addressLookup(buildings) {
  let searchIndex;
  return function searchAddress(text, limit = 20) {
    if (typeof text !== 'string' || !Number.isSafeInteger(limit) || limit < 1) return [];
    let query = textKey(text)
      .replace(/(?:^| )(?:espoo|esbo)$/u, '')
      .trim();
    const postcode = query.match(/(?:^| )(\d{5})$/u)?.[1];
    if (postcode) query = query.slice(0, -5).trim();
    query = textKey(query);
    if (!query) return [];
    if (!searchIndex) {
      searchIndex = new Map();
      for (const b of buildings) {
        const names = new Set([b.address, b.addressFi, b.addressSv]);
        for (const name of names) {
          if (!name) continue;
          const key = textKey(name);
          if (!searchIndex.has(key)) searchIndex.set(key, []);
          const rows = searchIndex.get(key);
          if (rows.at(-1) !== b) rows.push(b);
        }
      }
    }
    const exact = searchIndex.get(query);
    const matches = [];
    if (exact) {
      for (const b of exact) {
        if (!postcode || postcode === b.postalCode) matches.push(b);
        if (matches.length === limit) break;
      }
      return matches;
    }
    if (/\d/u.test(query)) return [];
    // A street-only query can show several numbered buildings. Named addresses
    // (such as an island without a house number) are already exact-index hits.
    const seen = new Set();
    for (const [key, rows] of searchIndex) {
      if (!key.startsWith(query)) continue;
      for (const b of rows) {
        if (seen.has(b.id) || (postcode && b.postalCode !== postcode)) continue;
        matches.push(b);
        seen.add(b.id);
        if (matches.length === limit) return matches;
      }
    }
    return matches;
  };
}

export function decodeBuildingRegister(archive) {
  const { metadata, uses, streets } = archive;
  const columns = [
    'ids',
    'eastMm',
    'northMm',
    'isPoint',
    'units',
    'useIndex',
    'floors',
    'floorArea',
    'streetIndex',
    'houseNumber',
    'postalCode'
  ];
  if (
    metadata?.format !== 1 ||
    metadata.crs !== 'EPSG:3879' ||
    !Number.isSafeInteger(metadata.count) ||
    metadata.count <= 0 ||
    !metadata.sourceTimestamp ||
    !Array.isArray(metadata.coordOrigin) ||
    metadata.coordOrigin.length !== 2 ||
    !metadata.coordOrigin.every(Number.isFinite) ||
    !Array.isArray(uses) ||
    !Array.isArray(streets) ||
    columns.some((key) => !Array.isArray(archive[key]) || archive[key].length !== metadata.count)
  )
    throw new Error('Incomplete or incompatible building register.');
  const byId = new Map();
  const buildings = archive.ids.map((id, i) => {
    const use = uses[archive.useIndex[i]],
      names = streets[archive.streetIndex[i]];
    const east = archive.eastMm[i],
      north = archive.northMm[i],
      pointFlag = archive.isPoint[i];
    const units = archive.units[i],
      floors = archive.floors[i],
      floorArea = archive.floorArea[i];
    if (
      typeof id !== 'string' ||
      !id ||
      byId.has(id) ||
      !Number.isSafeInteger(east) ||
      !Number.isSafeInteger(north) ||
      (pointFlag !== 0 && pointFlag !== 1) ||
      !Array.isArray(use) ||
      use.length !== 2 ||
      !Array.isArray(names) ||
      names.length !== 3 ||
      ![units, floors].every((v) => v === null || (Number.isSafeInteger(v) && v >= 0)) ||
      !(floorArea === null || (Number.isFinite(floorArea) && floorArea >= 0))
    )
      throw new Error('Invalid municipal building record.');
    const [street, streetFi, streetSv] = names,
      houseNumber = archive.houseNumber[i];
    const address = (name) => (name ? (houseNumber ? name + ' ' + houseNumber : name) : null);
    const record = {
      id,
      permanentId: /^(?:footprint|point)-/.test(id) ? null : id,
      point: [
        (metadata.coordOrigin[0] * 1000 + east) / 1000,
        (metadata.coordOrigin[1] * 1000 + north) / 1000
      ],
      geometry: pointFlag ? 'point' : 'polygon',
      units,
      useCode: use[0],
      useLabel: use[1],
      floors,
      floorArea,
      street,
      houseNumber,
      address: address(street),
      addressFi: address(streetFi),
      addressSv: address(streetSv),
      postalCode: archive.postalCode[i]
    };
    byId.set(id, record);
    return record;
  });
  return { buildings, byId, metadata, searchAddress: addressLookup(buildings) };
}

export async function loadBuildingRegister() {
  if (!loading)
    loading = (async () => {
      const response = await fetch(source);
      if (!response.ok) throw new Error('Building register download failed (' + response.status + ').');
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2));
      const json =
        bytes[0] === 31 && bytes[1] === 139
          ? new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')))
          : new Response(buffer);
      return decodeBuildingRegister(await json.json());
    })().catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}
