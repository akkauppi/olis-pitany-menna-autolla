// The city graph and its two destination searches run in a worker on first use.
import { packCityHomes, packCitySites } from './city-routing.js';

let worker,
  sequence = 0;
const pending = new Map(),
  results = new WeakMap();
const homeInputs = new Map(),
  siteInputs = new Map();

function call(message, transfer = [], onSent) {
  if (!worker) {
    worker = new Worker(new URL('./workplace-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data.answer);
    };
    worker.onerror = () => {
      for (const request of pending.values())
        request.reject(new Error('The city walking worker could not start.'));
      pending.clear();
      homeInputs.clear();
      siteInputs.clear();
      worker.terminate();
      worker = null;
    };
  }
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    try {
      worker.postMessage({ ...message, id }, transfer);
      onSent?.();
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}

function checkJobs(jobs) {
  if (!Array.isArray(jobs) || jobs.length > 2) throw new RangeError('Choose up to two workplaces.');
  const keys = new Set();
  return jobs
    .map(({ id, lon, lat }) => {
      if (!['work1', 'work2'].includes(id) || keys.has(id))
        throw new Error('Workplaces need distinct work1/work2 IDs.');
      if (!Number.isFinite(lon) || Math.abs(lon) > 180 || !Number.isFinite(lat) || Math.abs(lat) > 90)
        throw new Error('Invalid workplace coordinates.');
      keys.add(id);
      return { id, lon, lat };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

export async function workplaceWalks(data, jobs, testPointLocal = null) {
  const chosen = checkJobs(jobs);
  if (
    testPointLocal !== null &&
    (!Array.isArray(testPointLocal) || testPointLocal.length !== 2 || !testPointLocal.every(Number.isFinite))
  )
    throw new Error('Invalid study point.');
  const area = {
    key: data.provenance.snapshot,
    origin: data.origin,
    crs: data.provenance.crs,
    graphVersion: data.provenance.graphVersion
  };
  if (!area.key) throw new Error('The study area needs a snapshot identifier.');
  const key = JSON.stringify(chosen);
  let entry = results.get(data);
  if (entry?.key !== key) {
    const homes = data.buildings
      .filter((b) => b.cell >= 0 && b.residentialUse)
      .map((b) => [b.id, b.point, b.networkEntry]);
    const answer = chosen.length
      ? call({ kind: 'homes', area: { ...area, homes }, jobs: chosen, testPoint: null })
      : Promise.resolve({
          homes: new Map(homes.map(([id]) => [id, { work1: null, work2: null }])),
          testHome: null,
          version: null,
          sourceTimestamp: null,
          jobs: [],
          maxConnectorMetres: 250
        });
    entry = { key, answer };
    results.set(data, entry);
    answer.catch(() => {
      if (results.get(data) === entry) results.delete(data);
    });
  }
  const base = await entry.answer;
  if (testPointLocal === null) return base;
  if (!chosen.length) return { ...base, testHome: { work1: null, work2: null } };
  const picked = await call({ kind: 'point', area, jobs: chosen, testPoint: testPointLocal });
  return { ...base, testHome: picked.testHome };
}

export function areaNetwork(bounds3879) {
  return call({ kind: 'area', bounds: bounds3879 });
}

// Arrays act as immutable snapshot handles. Only new inputs cross the worker
// boundary; both ends discard the same least recently used entry.
function cityInput(cache, rows, pack, transfer, sent) {
  const hit = cache.get(rows);
  if (hit) {
    sent.push(() => {
      cache.delete(rows);
      cache.set(rows, hit);
    });
    return { key: hit };
  }
  const packed = pack(rows);
  const key = ++sequence;
  const first = cache.size >= 4 ? cache.keys().next().value : undefined;
  const drop = cache.get(first);
  sent.push(() => {
    if (drop) cache.delete(first);
    cache.set(rows, key);
  });
  for (const column of Object.values(packed)) {
    if (ArrayBuffer.isView(column)) transfer.push(column.buffer);
  }
  return { key, drop, packed };
}

async function cityCall(message, sites, homes) {
  const transfer = [],
    sent = [];
  const siteInput = cityInput(siteInputs, sites, packCitySites, transfer, sent);
  const homeInput = homes ? cityInput(homeInputs, homes, packCityHomes, transfer, sent) : undefined;
  return call({ ...message, sites: siteInput, homes: homeInput }, transfer, () =>
    sent.forEach((update) => update())
  );
}

export async function cityCatchments(homes, sites, limitMetres, selectedIds = [], focusId = null) {
  if (!Number.isFinite(limitMetres) || limitMetres < 0) throw new Error('Invalid walking limit.');
  if (!sites.length || !homes.length) {
    const counts = Array(sites.length).fill(0);
    return { counts, additional: counts.slice(), union: 0, reachable: new Int32Array() };
  }
  return cityCall({ kind: 'catchments', limitMetres, selectedIds, focusId }, sites, homes);
}

export function cityCustomDistances(homes, customSites, graphVersion = null) {
  if (!customSites.length || !homes.length)
    return Promise.resolve({
      distances: new Int32Array(homes.length).fill(-1),
      nearest: new Int32Array(homes.length).fill(-1)
    });
  return cityCall({ kind: 'custom', graphVersion }, customSites, homes);
}

export function cityPointAccess(originAbsoluteXY, sites, entry = null, graphVersion = null) {
  if (!sites.length) return Promise.resolve([]);
  return cityCall({ kind: 'access', originPoint: originAbsoluteXY, entry, graphVersion }, sites);
}

export function cityRoutes(originAbsoluteXY, destinations = [], entry = null, graphVersion = null) {
  if (!destinations.length) return Promise.resolve([]);
  return cityCall({ kind: 'routes', originPoint: originAbsoluteXY, entry, graphVersion }, destinations);
}
