import { t } from './i18n.js';
import { corners, inside, interiorPoint, footprintArea, project, snap } from './spatial.js';

export const SIDES = [500, 750, 1000, 1500];
export const BUFFER = 1000;
const roundMm = (v) => Math.round(v * 1000) / 1000;

export function apartmentWeight(b, footprintM2, estimateMissing, areaPerUnit) {
  if (b.recordedUnits !== null) return { units: b.recordedUnits, weightSource: 'recorded' };
  if (estimateMissing && b.residentialUse) {
    const measured = b.floorArea > 0,
      floorArea = measured ? b.floorArea : footprintM2 * (b.storeys || 0);
    if (floorArea > 0)
      return {
        units: Math.max(1, Math.round(floorArea / areaPerUnit)),
        weightSource: measured ? 'estimated-floor-area' : 'estimated-footprint-storeys'
      };
  }
  return { units: 0, weightSource: 'missing' };
}

export async function makeArea({
  bounds,
  records,
  network,
  estimateMissing,
  areaPerUnit,
  name,
  sources,
  calibrate = false
}) {
  const [w, s, e, n] = bounds,
    side = e - w;
  if (!SIDES.includes(side) || side !== n - s || w % 250 !== 0 || s % 250 !== 0)
    throw Error(t('Select a square on the 250 m grid.', 'Valitse neliö 250 metrin ruudukosta.'));
  if (!Number.isFinite(areaPerUnit) || areaPerUnit < 20 || areaPerUnit > 250)
    throw Error(
      t(
        'Use 20–250 m² of gross floor area per assumed apartment.',
        'Valitse kerrosalaksi 20–250 m² huoneistoa kohti.'
      )
    );
  const origin = [w, s];
  const local = ([x, y]) => [roundMm(x - w), roundMm(y - s)];
  const nodes = network.nodes.map((v) => local(project([v.lon, v.lat])));
  if (nodes.length < 2 || !network.edges.length)
    throw Error(
      t(
        'No walking network found. Choose another area.',
        'Alueelta ei löytynyt kävelyverkkoa. Valitse toinen alue.'
      )
    );
  const edges = network.edges.map(([i, j]) => [
    i,
    j,
    Math.max(1, Math.round(1000 * Math.hypot(nodes[i][0] - nodes[j][0], nodes[i][1] - nodes[j][1])))
  ]);
  const cells = [];
  const cols = side / 250;
  for (let y = 0; y < cols; y++)
    for (let x = 0; x < cols; x++) {
      const point = [x * 250 + 125, y * 250 + 125];
      cells.push({
        id: 'G' + (x + 1) + '-' + (y + 1),
        point,
        ...snap(nodes, point),
        rings: [corners([x * 250, y * 250, (x + 1) * 250, (y + 1) * 250])]
      });
    }
  const prepared = records
    .map((rec) => ({ rec, globalPoint: rec.sourcePoint || interiorPoint(rec.rings) }))
    .filter((b) => inside(b.globalPoint, bounds));
  const donors = prepared
    .map((b) => b.rec)
    .filter((b) => b.residentialUse && b.recordedUnits > 0 && b.floorArea > 0);
  const observed = donors.map((b) => b.floorArea / b.recordedUnits).sort((a, b) => a - b);
  const median = observed.length
    ? (observed[Math.floor((observed.length - 1) / 2)] + observed[Math.floor(observed.length / 2)]) / 2
    : null;
  const effectiveFactor = calibrate && observed.length >= 5 ? median : areaPerUnit;
  const buildings = [],
    keys = new Set();
  const counts = {
    recordedBuildings: 0,
    recordedUnits: 0,
    recordedZero: 0,
    estimatedBuildings: 0,
    estimatedUnits: 0,
    missingBuildings: 0,
    pointRecords: 0
  };
  for (const { rec, globalPoint } of prepared) {
    if (keys.has(rec.id))
      throw Error(
        t(
          'Overlapping source records have the same building identifier. Choose a smaller area.',
          'Päällekkäisillä lähdetiedoilla on sama rakennustunnus. Valitse pienempi alue.'
        )
      );
    keys.add(rec.id);
    const point = local(globalPoint),
      footprintM2 = rec.rings.length ? footprintArea(rec.rings) : null;
    if (rec.sourcePoint) counts.pointRecords++;
    const weight = apartmentWeight(rec, footprintM2, estimateMissing, effectiveFactor);
    if (weight.weightSource === 'recorded') {
      counts.recordedBuildings++;
      counts.recordedUnits += weight.units;
      if (!weight.units) counts.recordedZero++;
    } else if (weight.weightSource === 'missing') counts.missingBuildings++;
    else {
      counts.estimatedBuildings++;
      counts.estimatedUnits += weight.units;
    }
    const cell = Math.floor((globalPoint[1] - s) / 250) * cols + Math.floor((globalPoint[0] - w) / 250);
    buildings.push({
      id: rec.id,
      cell,
      rings: rec.rings.map((r) => r.map(local)),
      point,
      ...snap(nodes, point),
      ...weight,
      recordedUnits: rec.recordedUnits,
      floorArea: rec.floorArea,
      storeys: rec.storeys,
      footprintM2: footprintM2 === null ? null : roundMm(footprintM2),
      useCode: rec.useCode,
      residentialUse: rec.residentialUse
    });
  }
  buildings.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!buildings.some((b) => b.units > 0))
    throw Error(
      t(
        'No positive apartment weights in this square. Try a residential neighbourhood or enable estimation for missing counts.',
        'Ruudussa ei ole positiivisia huoneistomääriä. Valitse asuinalue tai ota puuttuvien määrien arviointi käyttöön.'
      )
    );
  // Coverage-independent shortlist. Start at the centre then spread points across the square.
  const eligible = nodes
    .map((p, i) => ({ p, i, min: Infinity }))
    .filter((v) => inside(v.p, [0, 0, side, side]));
  if (eligible.length < 2)
    throw Error(
      t(
        'Too few walking vertices inside the square. Move the study area.',
        'Ruudussa on liian vähän kävelyverkon solmuja. Siirrä tutkimusaluetta.'
      )
    );
  let chosen = eligible.reduce((best, v) =>
    Math.hypot(v.p[0] - side / 2, v.p[1] - side / 2) < Math.hypot(best.p[0] - side / 2, best.p[1] - side / 2)
      ? v
      : best
  );
  const sites = [];
  while (sites.length < 16) {
    sites.push({ id: String.fromCharCode(65 + sites.length), node: chosen.i });
    let next = null;
    for (const v of eligible) {
      v.min = Math.min(v.min, (v.p[0] - chosen.p[0]) ** 2 + (v.p[1] - chosen.p[1]) ** 2);
      if (!next || v.min > next.min) next = v;
    }
    if (next.min < 1) break;
    chosen = next;
  }
  if (sites.length < 2)
    throw Error(
      t(
        'Too few distinct walking vertices inside the square.',
        'Ruudussa on liian vähän erillisiä kävelyverkon solmuja.'
      )
    );
  const area = {
    bounds,
    side,
    buffer: BUFFER,
    estimateMissing,
    areaPerUnit,
    calibrate,
    effectiveFactor,
    donorBuildings: observed.length,
    localMedianM2: median,
    counts
  };
  const data = {
    version: 1,
    origin,
    nodes,
    ...(network.version && network.nodes.every((v) => Number.isInteger(v.cityNode))
      ? { cityNodes: network.nodes.map((v) => v.cityNode) }
      : {}),
    edges,
    sites,
    cells,
    buildings,
    water: [],
    provenance: {
      study: name + ' · Espoo',
      crs: 'EPSG:3879',
      kind: 'live-espoo',
      area,
      sources,
      unitField: 'HUONEISTOT',
      grid: '250 m squares aligned to multiples of 250 in EPSG:3879',
      candidates:
        'Nearest vertex to square centre, then farthest from already selected vertices inside square, up to 16.',
      network:
        'OpenStreetMap foot-accessible way segments, 1 km study buffer. Straight connectors from interior points to nearest retained vertices.'
    }
  };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(data)));
  data.provenance.snapshot =
    'espoo-' +
    Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
  return data;
}
