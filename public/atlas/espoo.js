// Espoo's Tekla service returns GML2 in its native ETRS-GK25FIN axes.
const ENDPOINT = 'https://kartat.espoo.fi/teklaogcweb/wfs.ashx';
export const ESPOO_FEATURE_LIMIT = 2001;
const RESIDENTIAL_CODES = new Set(['0110', '0111', '0112', '0120', '0121', '0130', '0140']);
const FIELDS = [
  'PYSYVARAKENNUSTUNNUS',
  'RAKENNUSTUNNUS',
  'HUONEISTOT',
  'KERROSALA',
  'KERROSLUKU',
  'KAYTTOTARKOITUS_KOODI',
  'Geometry'
];

export function buildingURL(bbox3879, limit = ESPOO_FEATURE_LIMIT) {
  if (
    !Array.isArray(bbox3879) ||
    bbox3879.length !== 4 ||
    !bbox3879.every(Number.isFinite) ||
    bbox3879[0] >= bbox3879[2] ||
    bbox3879[1] >= bbox3879[3]
  ) {
    throw new Error('Expected a bounding box in EPSG:3879 easting and northing.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > ESPOO_FEATURE_LIMIT) {
    throw new RangeError('Invalid Espoo feature limit.');
  }
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '1.1.0',
    REQUEST: 'GetFeature',
    TYPENAME: 'GIS:Rakennukset',
    BBOX: bbox3879.join(','),
    OUTPUTFORMAT: 'GML2',
    MAXFEATURES: String(limit),
    PROPERTYNAME: FIELDS.join(',')
  });
  return url.href;
}

function child(element, name) {
  return Array.from(element?.children ?? []).find((item) => item.localName === name);
}

function field(element, name) {
  const value = child(element, name);
  if (
    !value ||
    ['true', '1'].includes(value.getAttributeNS('http://www.w3.org/2001/XMLSchema-instance', 'nil'))
  )
    return null;
  return value.textContent.trim() || null;
}

function number(text, integer = false) {
  if (!text || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 && (!integer || Number.isSafeInteger(n)) ? n : null;
}

function readRing(boundary) {
  const coordinates = child(child(boundary, 'LinearRing'), 'coordinates');
  if (!coordinates) return null;
  if (
    (coordinates.getAttribute('decimal') ?? '.') !== '.' ||
    (coordinates.getAttribute('cs') ?? ',') !== ',' ||
    (coordinates.getAttribute('ts') ?? ' ') !== ' '
  )
    return null;
  const ring = [];
  for (const tuple of coordinates.textContent.trim().split(/\s+/)) {
    const axes = tuple.split(',');
    if (axes.length < 2 || axes.length > 3 || axes.some((value) => !value || !Number.isFinite(Number(value))))
      return null;
    ring.push([Number(axes[0]), Number(axes[1])]);
  }
  const [x, y] = ring[0] ?? [];
  const last = ring.at(-1);
  if (ring.length < 4 || last[0] !== x || last[1] !== y) return null;
  let doubleArea = 0;
  for (let i = 1; i < ring.length; i++) {
    doubleArea += (ring[i - 1][0] - x) * (ring[i][1] - y) - (ring[i][0] - x) * (ring[i - 1][1] - y);
  }
  return doubleArea ? ring : null;
}

function outlineId(rings) {
  const text = JSON.stringify(rings);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

function readBuilding(feature, envelopeCrs) {
  const geometry = child(feature, 'Geometry');
  const shape = geometry?.firstElementChild;
  if (!shape || geometry.children.length !== 1) return null;
  const crs = shape.getAttribute('srsName') || geometry.getAttribute('srsName') || envelopeCrs;
  if (!/(?:[:/#])3879$/i.test(crs || '')) return null;
  let rings = [],
    sourcePoint = null;
  if (shape.localName === 'Point') {
    const raw = child(shape, 'coordinates')?.textContent.trim();
    const coords = raw?.split(',').map((v) => (v.trim() ? Number(v) : NaN));
    if (!coords || coords.length < 2 || coords.length > 3 || !coords.every(Number.isFinite)) return null;
    sourcePoint = coords.slice(0, 2);
  } else if (shape.localName === 'Polygon') {
    const boundaries = Array.from(shape.children);
    const exterior = boundaries.filter((element) => element.localName === 'outerBoundaryIs');
    const holes = boundaries.filter((element) => element.localName === 'innerBoundaryIs');
    if (exterior.length !== 1 || holes.length + 1 !== boundaries.length) return null;
    rings = [exterior[0], ...holes].map(readRing);
    if (rings.some((ring) => !ring)) return null;
  } else return null;

  const permanentId = field(feature, 'PYSYVARAKENNUSTUNNUS');
  const municipalId = field(feature, 'RAKENNUSTUNNUS');
  const featureId = feature.getAttributeNS('http://www.opengis.net/gml', 'id') || feature.getAttribute('fid');
  const sourceId = permanentId || featureId || municipalId;
  // Some records have a shared municipal placeholder and no permanent ID.
  // Retain the original source identifier and distinguish these footprints using their exact outline.
  const id = permanentId || featureId || (municipalId || 'footprint') + '@' + outlineId(sourcePoint || rings);
  const useCode = field(feature, 'KAYTTOTARKOITUS_KOODI');
  return {
    id,
    sourceId,
    sourcePoint,
    rings,
    recordedUnits: number(field(feature, 'HUONEISTOT'), true),
    floorArea: number(field(feature, 'KERROSALA')),
    storeys: number(field(feature, 'KERROSLUKU'), true),
    useCode,
    residentialUse: RESIDENTIAL_CODES.has(useCode)
  };
}

export function parseEspooBuildings(xmlText, limit = ESPOO_FEATURE_LIMIT) {
  if (!Number.isInteger(limit) || limit < 1 || limit > ESPOO_FEATURE_LIMIT)
    throw new RangeError('Invalid Espoo feature limit.');
  const document = new DOMParser().parseFromString(xmlText, 'application/xml');
  const root = document.documentElement;
  if (
    document.getElementsByTagNameNS('*', 'parsererror').length ||
    root.localName !== 'FeatureCollection' ||
    root.namespaceURI !== 'http://www.opengis.net/wfs'
  ) {
    throw new Error('Espoo returned an invalid WFS feature collection.');
  }
  const members = Array.from(root.children).filter((item) => item.localName === 'featureMember');
  const envelope = child(child(root, 'boundedBy'), 'Envelope');
  const envelopeCrs = envelope?.getAttribute('srsName');
  const buildings = [];
  for (const member of members) {
    const feature = child(member, 'Rakennukset');
    if (!feature) continue;
    const building = readBuilding(feature, envelopeCrs);
    if (building) buildings.push(building);
  }
  const returnedCount = members.length;
  const declaredCount = number(root.getAttribute('numberOfFeatures'), true);
  const omittedGeometry = returnedCount - buildings.length;
  // Tekla reports the number actually returned, even when MAXFEATURES truncated the response.
  const atLimit = returnedCount >= limit || (declaredCount !== null && declaredCount >= limit);
  const complete = !atLimit && declaredCount === returnedCount && omittedGeometry === 0;
  return {
    buildings,
    returnedCount,
    declaredCount,
    atLimit,
    omittedGeometry,
    complete,
    timestamp: root.getAttribute('timeStamp'),
    crs: 'EPSG:3879'
  };
}
