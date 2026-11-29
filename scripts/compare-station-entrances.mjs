// Controlled before/after for a packed, grouped Aalto-yliopisto station. The archive
// keeps each entrance as its own service record; its Everyday distances are unchanged.
import assert from 'node:assert/strict';
import { packCityHomes, packCitySites } from '../public/atlas/city-routing.js';
import { deriveUtilityEvidence } from '../public/walks/access-score.js';
import { project } from '../public/atlas/spatial.js';

export function compareStationEntrances(graph, homes, districtFor, stations) {
  const id = 'station/metro/Aalto-yliopisto';
  const endpoints = stations.filter((s) => s.stationId === id);
  assert.equal(endpoints.length, 2);
  const doors = endpoints.map((s) => ({ id: s.id, point: project([s.lon, s.lat]) }));
  const site = { id, point: doors[0].point, accessPoints: doors.map((d) => d.point) };
  const origins = packCityHomes(homes);
  const single = graph.city.customDistances(origins, packCitySites([doors[0]])).distances;
  const independent = graph.city.customDistances(origins, packCitySites(doors)).distances;
  const grouped = graph.city.customDistances(origins, packCitySites([site])).distances;
  assert.deepEqual(grouped, independent);
  const floor = (distanceMm) =>
    distanceMm < 0
      ? 0
      : 100 *
        deriveUtilityEvidence(
          {
            routeStatus: 'routed',
            eligibilityVerified: true,
            candidateDistanceM: distanceMm / 1000,
            inventoryCoverage: 'unknown',
            graphCoverage: 'unknown',
          },
          500,
        ).lower;
  const table = {};
  const changed = [];
  for (const [i, h] of homes.entries()) {
    assert.ok(single[i] < 0 || (grouped[i] >= 0 && grouped[i] <= single[i]));
    const baselineFloor = floor(single[i]);
    const correctedFloor = floor(grouped[i]);
    if (grouped[i] !== single[i]) {
      changed.push({
        buildingId: h.id,
        districtId: districtFor[i].id,
        apartments: h.units,
        baselineMm: single[i] < 0 ? null : single[i],
        correctedMm: grouped[i] < 0 ? null : grouped[i],
        baselineFloor,
        correctedFloor,
        deltaPoints: correctedFloor - baselineFloor,
      });
    }
    for (const area of ['Espoo', districtFor[i].name]) {
      const r = (table[area] ??= {
        buildings: 0,
        apartments: 0,
        changedBuildings: 0,
        changedApartments: 0,
        gainedRouteApartments: 0,
        baselineWithin750m: 0,
        correctedWithin750m: 0,
        baselineSum: 0,
        correctedSum: 0,
      });
      r.buildings++;
      r.apartments += h.units;
      if (grouped[i] !== single[i]) {
        r.changedBuildings++;
        r.changedApartments += h.units;
      }
      if (grouped[i] >= 0 && single[i] < 0) r.gainedRouteApartments += h.units;
      if (single[i] >= 0 && single[i] <= 750000) r.baselineWithin750m += h.units;
      if (grouped[i] >= 0 && grouped[i] <= 750000) r.correctedWithin750m += h.units;
      r.baselineSum += h.units * baselineFloor;
      r.correctedSum += h.units * correctedFloor;
    }
  }
  for (const r of Object.values(table)) {
    r.baselineMeanFloor = r.baselineSum / r.apartments;
    r.correctedMeanFloor = r.correctedSum / r.apartments;
    delete r.baselineSum;
    delete r.correctedSum;
  }
  assert.equal(changed.length, table.Espoo.changedBuildings);
  assert.equal(
    changed.reduce((sum, r) => sum + r.apartments, 0),
    table.Espoo.changedApartments,
  );
  const meanDelta = changed.reduce((sum, r) => sum + r.apartments * r.deltaPoints, 0) / table.Espoo.apartments;
  assert.ok(Math.abs(meanDelta - (table.Espoo.correctedMeanFloor - table.Espoo.baselineMeanFloor)) <= 1e-9);
  const affected = homes.map((h, i) => i).filter((i) => single[i] !== grouped[i]);
  // Forward vs reverse on a deterministic sample of changed and unchanged records.
  for (const i of [0, ...affected.slice(0, 4)]) {
    const h = homes[i],
      route = graph.city.access(
        h.point,
        packCitySites([site]),
        true,
        h.node < 0
          ? undefined
          : { node: h.node, connectorMm: h.connectorMm, points: h.access?.points ?? [h.point] },
      )[0];
    assert.equal(route.distanceMm, grouped[i] < 0 ? null : grouped[i]);
    if (route.distanceMm !== null)
      assert.ok(doors.some((d) => d.point.every((v, j) => v === route.points.at(-1)[j])));
  }
  const summary = {
    id,
    changedBuildingFile: 'station-entrance-changes.jsonl.gz',
    entranceIds: doors.map((d) => d.id),
    baseline: 'legacy marker-only grouped access, equivalent to first entrance',
    corrected: 'least route across all mapped entrances',
    singleStationPreference: { weight: 1, normalizedWeight: 1, halfDistanceM: 500 },
    metric: 'full-stock mean lower bound of recorded walk to this particular station',
    city: table.Espoo,
    espoonlahti: table.Espoonlahti,
    benchmarkMatrixEffect: {
      buildings: 0,
      apartments: 0,
      scoreChange: 0,
      reason: 'Archived benchmark routes already include both individual entrance records.',
    },
  };
  return { summary, changed };
}
