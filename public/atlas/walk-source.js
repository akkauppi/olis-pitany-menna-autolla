// Query read-only public Overpass instances. Only the selected extent and fixed
// tag filters go upstream. Both the browser and the bounded local relay use these URLs.
const overpass = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

function queryBox(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite))
    throw Error('Choose a finite Espoo neighbourhood extent.');
  const [w, s, e, n] = bbox;
  if (w < 24.15 || e > 25.1 || s < 59.75 || n > 60.5 || e <= w || n <= s || e - w > 0.13 || n - s > 0.065)
    throw Error('Choose a neighbourhood-sized area in Espoo.');
  return [s, w, n, e].map((x) => x.toFixed(6)).join(',');
}

const requestURLs = (query) =>
  overpass.map((endpoint) => endpoint + '?' + new URLSearchParams({ data: query }));

export function walkRequests(bbox) {
  const box = queryBox(bbox);
  // Way members supply their shared OSM vertex IDs and node-level barriers.
  // "body" excludes edit history and contributor metadata.
  return requestURLs(
    '[out:json][timeout:30];way[highway](' + box + ')->.roads;(.roads;node(w.roads););out body qt;out count;'
  );
}

export function serviceRequests(bbox) {
  const box = queryBox(bbox);
  return requestURLs('[out:json][timeout:25];nwr[amenity=kindergarten](' + box + ');out center;out count;');
}

function readResponse(text) {
  const response = JSON.parse(text);
  if (response.remark) throw Error('Overpass reported an incomplete query: ' + response.remark);
  if (!Array.isArray(response.elements))
    throw Error('The walking-data server returned an unexpected format.');
  const elements = response.elements;
  const count = elements.at(-1);
  if (
    count?.type !== 'count' ||
    !Number.isSafeInteger(Number(count.tags?.total)) ||
    Number(count.tags.total) !== elements.length - 1
  )
    throw Error('The OpenStreetMap response is incomplete. Retry the area.');
  return { elements: elements.slice(0, -1), timestamp: response.osm3s?.timestamp_osm_base || null };
}

// Local outdoor through-walking defaults. Busy carriageways and cycleways need
// mapped pedestrian permission or a sidewalk. Service roads signed for
// destination/customers only, separately mapped sidewalks and private paths are excluded.
const pedestrianDefaults = new Set([
  'footway',
  'pedestrian',
  'steps',
  'path',
  'living_street',
  'residential',
  'unclassified',
  'service',
  'track',
  'tertiary',
  'tertiary_link'
]);
const roadTypes = new Set([
  ...pedestrianDefaults,
  'cycleway',
  'secondary',
  'secondary_link',
  'primary',
  'primary_link',
  'trunk',
  'trunk_link'
]);
const publicFoot = new Set(['yes', 'designated', 'permissive', 'official', 'public']);
const passableBarriers = new Set([
  'entrance',
  'gate',
  'lift_gate',
  'swing_gate',
  'kissing_gate',
  'bollard',
  'cycle_barrier',
  'stile',
  'turnstile',
  'bus_trap',
  'cattle_grid',
  'sally_port',
  'no'
]);

function restrictsWalking(tags) {
  return Boolean(
    tags['foot:conditional'] ||
      (!tags.foot && tags['access:conditional']) ||
      ((tags.foot || tags.access) && !publicFoot.has(tags.foot || tags.access))
  );
}

function openDirection(tags, direction) {
  // A direction-specific permission takes precedence over the general mode.
  const specific = tags['foot:' + direction];
  const foot = specific || tags.foot;
  const permission = foot || tags.access;
  if (
    tags['foot:' + direction + ':conditional'] ||
    (!specific && tags['foot:conditional']) ||
    (!foot && tags['access:conditional']) ||
    (permission && !publicFoot.has(permission))
  )
    return false;
  if (publicFoot.has(foot)) return true;
  if (tags.sidewalk === 'separate' || tags['sidewalk:both'] === 'separate') return false;
  if (tags.highway === 'service' && ['driveway', 'drive-through', 'emergency_access'].includes(tags.service))
    return false;
  return (
    pedestrianDefaults.has(tags.highway) ||
    ['sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right'].some((key) =>
      ['yes', 'both', 'left', 'right'].includes(tags[key])
    )
  );
}

function eligibleWay(way) {
  const t = way.tags || {};
  // Closed public pedestrian areas contribute their mapped perimeter edges.
  // Access, barriers and foot-specific directions apply to those edges as usual.
  if (t.area === 'yes' && !(
    ['pedestrian', 'footway'].includes(t.highway) &&
    (t.indoor ?? 'no') === 'no' && t.location !== 'indoor' &&
    way.nodes?.length >= 4 && way.nodes[0] === way.nodes.at(-1)
  )) return false;
  return (
    roadTypes.has(t.highway) &&
    t.indoor !== 'yes' &&
    t.motorroad !== 'yes' &&
    !t.construction &&
    !t['oneway:foot:conditional']
  );
}

function blockedNode(tags) {
  return (
    tags.locked === 'yes' ||
    restrictsWalking(tags) ||
    (tags.barrier && !publicFoot.has(tags.foot) && !passableBarriers.has(tags.barrier))
  );
}

function validPoint(p) {
  return Number.isFinite(p?.lon) && Math.abs(p.lon) <= 180 && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90;
}

export function parseWalks(text) {
  const { elements, timestamp } = readResponse(text);
  const sourceNodes = new Map(elements.filter((e) => e.type === 'node').map((e) => [e.id, e]));
  const blocked = new Set(
    elements.filter((e) => e.type === 'node' && blockedNode(e.tags || {})).map((e) => e.id)
  );
  const ways = elements
    .filter((e) => e.type === 'way' && eligibleWay(e))
    .sort((a, b) => a.id - b.id);
  const nodes = [],
    edges = [],
    index = new Map(),
    links = new Set(),
    plazaSegments = [],
    plazaNeighbours = new Map();

  function vertex(id, p) {
    if (!index.has(id)) {
      index.set(id, nodes.length);
      nodes.push({ id, lon: p.lon, lat: p.lat });
    }
    return index.get(id);
  }
  function add(u, v) {
    const key = u + ',' + v;
    if (!links.has(key)) {
      links.add(key);
      edges.push([u, v]);
    }
  }
  function addSegment(a, b, p, q, forward, backward) {
    const u = vertex(a, p), v = vertex(b, q);
    if (forward) add(u, v);
    if (backward) add(v, u);
  }
  function plazaNeighbour(a, b) {
    if (!plazaNeighbours.has(a)) plazaNeighbours.set(a, new Set());
    plazaNeighbours.get(a).add(b);
  }
  for (const way of ways) {
    const geometry = way.geometry ?? way.nodes?.map((id) => sourceNodes.get(id));
    if (
      !Array.isArray(way.nodes) ||
      way.nodes.length !== geometry?.length ||
      !geometry.every(validPoint) ||
      !way.nodes.every(Number.isSafeInteger)
    )
      throw Error('A returned walking way has incomplete geometry. Retry the area.');
    const t = way.tags,
      oneway = t['oneway:foot'];
    // OSM's ordinary oneway describes vehicular traffic. Foot-specific
    // directional access applies independently in the two directions.
    const forward = !['-1', 'reverse'].includes(oneway) && openDirection(t, 'forward');
    const backward = !['yes', '1', 'true'].includes(oneway) && openDirection(t, 'backward');
    if (!forward && !backward) continue;
    for (let i = 1; i < way.nodes.length; i++) {
      const a = way.nodes[i - 1],
        b = way.nodes[i];
      if (a === b || blocked.has(a) || blocked.has(b)) continue;
      const p = geometry[i - 1],
        q = geometry[i];
      if (p.lon === q.lon && p.lat === q.lat) continue;
      if (t.area === 'yes') {
        plazaSegments.push([a, b, p, q, forward, backward]);
        plazaNeighbour(a, b);
        plazaNeighbour(b, a);
      } else addSegment(a, b, p, q, forward, backward);
    }
  }
  // Attach rims only through shared OSM nodes, including adjacent pedestrian areas.
  const joined = new Set([...plazaNeighbours.keys()].filter(id => index.has(id)));
  for (const id of joined) for (const neighbour of plazaNeighbours.get(id)) joined.add(neighbour);
  for (const segment of plazaSegments) if (joined.has(segment[0])) addSegment(...segment);
  if (!edges.length) throw Error('No mapped public walking links were found in this area.');
  return { nodes, edges, timestamp };
}

function serviceCategory(tags) {
  if (['supermarket', 'convenience'].includes(tags.shop)) return tags.shop;
  if (['pharmacy', 'school', 'kindergarten'].includes(tags.amenity)) return tags.amenity;
  return null;
}

export function parseServices(text) {
  const { elements, timestamp } = readResponse(text);
  const services = [];
  for (const feature of elements) {
    const t = feature.tags || {};
    const category = serviceCategory(t);
    if (!category) continue;
    if (['private', 'no'].includes(t.access) || t.disused === 'yes' || t.abandoned === 'yes') continue;
    const point = feature.type === 'node' ? feature : feature.center;
    if (
      !validPoint(point) ||
      !Number.isSafeInteger(feature.id) ||
      !['node', 'way', 'relation'].includes(feature.type)
    )
      throw Error('A mapped service is missing its identifier or representative location.');
    services.push({
      id: feature.type + '/' + feature.id,
      category,
      name: t['name:fi'] || t.name || '',
      lon: point.lon,
      lat: point.lat,
      pointSource: feature.type === 'node' ? 'node' : 'bounds-centre'
    });
  }
  services.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { services, timestamp };
}
