import { init, forward, inverse } from '../vendor/etmerc.js';

const rad = Math.PI / 180;
const f = 1 / 298.257222101;
function projection(longitude, x0, scale) {
  const parameters = { a: 6378137, es: f * (2 - f), long0: longitude * rad, x0, k0: scale };
  init.call(parameters);
  return parameters;
}
const systems = {
  'EPSG:3879': projection(25, 25500000, 1),
  'EPSG:3067': projection(27, 500000, 0.9996)
};
export function project([lon, lat], crs = 'EPSG:3879') {
  const p = forward.call(systems[crs], { x: lon * rad, y: lat * rad });
  return [p.x, p.y];
}
export function unproject([x, y], crs = 'EPSG:3879') {
  const p = inverse.call(systems[crs], { x, y });
  return [p.x / rad, p.y / rad];
}
export function extent(points) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    box[0] = Math.min(box[0], x);
    box[2] = Math.max(box[2], x);
    box[1] = Math.min(box[1], y);
    box[3] = Math.max(box[3], y);
  }
  return box;
}
export function corners([w, s, e, n]) {
  return [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s]
  ];
}
export function geographicBox(bounds, crs = 'EPSG:3879') {
  return extent(corners(bounds).map((p) => unproject(p, crs))).map(
    (v, i) => (i < 2 ? Math.floor(v * 1e6) : Math.ceil(v * 1e6)) / 1e6
  );
}
export function inside([x, y], [w, s, e, n]) {
  return x >= w && y >= s && x < e && y < n;
}
export function studyBox([x, y], side) {
  const w = Math.round((x - side / 2) / 250) * 250,
    s = Math.round((y - side / 2) / 250) * 250;
  return [w, s, w + side, s + side];
}
function signedArea(ring) {
  const [ox, oy] = ring[0];
  let sum = 0;
  for (let i = 1; i < ring.length; i++) {
    const [x, y] = ring[i - 1],
      [a, b] = ring[i];
    sum += (x - ox) * (b - oy) - (a - ox) * (y - oy);
  }
  return sum / 2;
}
export function footprintArea(rings) {
  if (!rings.length) return null;
  return Math.abs(signedArea(rings[0])) - rings.slice(1).reduce((a, r) => a + Math.abs(signedArea(r)), 0);
}
// Intersect a horizontal interior scanline with the exterior and all holes.
// Consecutive even–odd crossings delimit interior spans.
export function interiorPoint(rings) {
  const box = extent(rings[0]);
  const levels = [...new Set(rings.flat().map((p) => p[1]))].sort((a, b) => a - b);
  const mid = (box[1] + box[3]) / 2;
  let j = levels.findIndex((y) => y >= mid);
  if (j <= 0) j = 1;
  const y = (levels[j - 1] + levels[j]) / 2,
    hits = [];
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1],
        [bx, by] = ring[i];
      if (ay > y !== by > y) hits.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    }
  }
  hits.sort((a, b) => a - b);
  let width = 0,
    x;
  for (let i = 0; i + 1 < hits.length; i += 2) {
    const w = hits[i + 1] - hits[i];
    if (w > width) {
      width = w;
      x = (hits[i + 1] + hits[i]) / 2;
    }
  }
  if (!(width > 0)) throw Error('A source footprint has no usable interior point.');
  return [x, y];
}

export function snap(nodes, point) {
  let node = -1,
    min = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const dx = point[0] - nodes[i][0],
      dy = point[1] - nodes[i][1],
      d = dx * dx + dy * dy;
    if (d < min) {
      min = d;
      node = i;
    }
  }
  return { node, connectorMm: Math.round(1000 * Math.sqrt(min)) };
}
