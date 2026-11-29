import { inside, project } from './spatial.js';

// A school campus has one physical site and may teach several stages.
export function serviceGroups(site) {
  if (site.recreationCategories) return site.recreationCategories;
  if (site.category === 'school') return site.schoolLevels ?? [];
  if (site.category === 'supermarket' || site.category === 'convenience') return ['grocery'];
  return [site.category];
}

// Business catchments aggregate all reviewed entrances of a station under one identity.
// Home routes retain the actual nearest entrance and its reference.
export function groupStations(points, selection) {
  const sites = [], stations = new Map();
  for (const point of points) {
    if (!point.stationId) {
      sites.push(point);
      continue;
    }
    let station = stations.get(point.stationId);
    if (!station) {
      station = { ...point, id: point.stationId, ref: null, accessPoints: [], accessPointIds: [] };
      stations.set(station.id, station);
      sites.push(station);
    }
    station.accessPoints.push(point.point);
    station.accessPointIds.push(point.id);
    for (const id of [point.id, ...(point.retiredIds ?? [])])
      if (selection.delete(id)) selection.add(station.id);
  }
  return sites;
}

// Only day care is refreshed from raw OSM. All other targets use the published city edition.
export function studyServices(osm, regional, box, crs) {
  const fixed = regional.services.filter((s) => s.category !== 'kindergarten');
  const reviewedIds = new Set(fixed.map((s) => s.id));
  const dayCare = osm.filter((s) => s.category === 'kindergarten' && !reviewedIds.has(s.id));
  return [...dayCare, ...fixed]
    .filter((s) => inside(project([s.lon, s.lat], crs), box))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
