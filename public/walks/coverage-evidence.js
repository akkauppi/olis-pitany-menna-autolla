import { boardingRecord, boardingCoordinates } from './boarding-evidence-data.js';

export const coverageEdition = boardingRecord.id + '/' + boardingRecord.sourceSha256;
export { boardingRecord };
const pointOK = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

function tree(points, axis = 0) {
  if (!points.length) return null;
  points.sort((a,b) => a[axis] - b[axis] || a[1-axis] - b[1-axis]);
  const mid = points.length >> 1;
  return { point: points[mid], left: tree(points.slice(0,mid),1-axis), right: tree(points.slice(mid+1),1-axis) };
}
function nearestSquared(node, point, best = Infinity, axis = 0) {
  if (!node) return best;
  const delta = point[axis] - node.point[axis];
  const other = point[1-axis] - node.point[1-axis];
  best = Math.min(best, delta * delta + other * other);
  best = nearestSquared(delta < 0 ? node.left : node.right, point, best, 1-axis);
  if (delta * delta <= best) best = nearestSquared(delta < 0 ? node.right : node.left, point, best, 1-axis);
  return best;
}
let boardingTree;
const issued = new WeakSet();
const match = (r, c) => r.categoryId === c.categoryId && r.serviceVersion === c.serviceVersion &&
  r.graphVersion === c.graphVersion && r.eligibilityPolicyId === c.eligibilityPolicyId &&
  r.crs === c.crs && c.crs === 'EPSG:3879' && pointOK(c.point);
function bind(record, context, kind, radiusM) {
  if (!match(record, context) || !record.id || !record.checked || !record.source || !record.method ||
      !record.assumptions || !record.exclusions || !Number.isFinite(radiusM) || radiusM < 0) return null;
  const certificate = Object.freeze({ id: record.id, kind, radiusM, categoryId: context.categoryId, graphVersion: context.graphVersion,
    serviceVersion: context.serviceVersion, eligibilityPolicyId: context.eligibilityPolicyId, crs: context.crs,
    originId: context.originId, point: Object.freeze([...context.point]) });
  issued.add(certificate);
  return certificate;
}

// A reviewed radius is a routing-distance exclusion in this model, established
// for one specified origin. A nearby building cannot borrow its certificate.
export function localSearchCertificate(record, context) {
  if (!record || !match(record,context) || record.originId !== context.originId ||
      !pointOK(record.originPoint) || record.originPoint.some((v,i) => v !== context.point[i]) ||
      !['omitted_candidates','all_candidates'].includes(record.kind)) return null;
  return bind(record,context,record.kind,record.radiusM);
}
export function verifiedCertificate(observation, categoryId, scenario) {
  const c = observation.coverageCertificate, ctx = observation.coverageContext;
  if (!c || !ctx || !c.id || !pointOK(c.point) || !match(c,ctx) || c.originId !== ctx.originId ||
      c.point.some((v,i) => v !== ctx.point[i]) || (categoryId && categoryId !== c.categoryId) ||
      !['all_candidates','omitted_candidates'].includes(c.kind) || !Number.isFinite(c.radiusM) || c.radiusM < 0) return null;
  if (scenario && ((scenario.originId !== undefined && scenario.originId !== c.originId) ||
      (scenario.originPoint && c.point.some((v,i) => v !== scenario.originPoint[i])) ||
      (scenario.graphVersion && c.graphVersion !== scenario.graphVersion) ||
      (scenario.serviceVersion && c.serviceVersion !== scenario.serviceVersion))) return null;
  if (issued.has(c)) return c;
  // JSON cannot carry an attestation. Recompute the published certificate and
  // compare its actual radius on replay. Local study records must be reissued
  // from their reviewed source via localSearchCertificate.
  if (c.id === boardingRecord.id && c.kind === 'all_candidates') {
    const computed = boardingCertificate(ctx);
    if (computed && c.radiusM === computed.radiusM) return computed;
  }
  return null;
}

export function boardingCertificate(context) {
  if (!match(boardingRecord, context)) return null;
  boardingTree ??= tree([...boardingCoordinates]);
  const d = Math.sqrt(nearestSquared(boardingTree,context.point));
  // Coordinate quantisation moves the stop by at most sqrt(.5) m. Two connector
  // roundings can lose 1 mm combined. An integer-mm edge rounded to the nearest
  // mm and clamped to >=1 mm retains at least 2/3 of its geometric length.
  const radiusM = Math.max(0, Math.floor((d - 2) * 2 / 3));
  return bind(boardingRecord, context, 'all_candidates', radiusM);
}
