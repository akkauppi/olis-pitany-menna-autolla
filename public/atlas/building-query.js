import { readSource } from './source-requests.js';
import { parseEspooBuildings } from './espoo.js';
import { t } from './i18n.js';

// WFS returns whole footprints for intersecting boxes. Deduplicate across
// adjoining tiles using the source identifier before assigning interior points.
export async function readBuildings(
  bounds,
  options,
  request = async (box) => readSource('buildings', box, parseEspooBuildings, options)
) {
  const tiles = [],
    records = new Map();
  async function visit(box, depth) {
    options.signal?.throwIfAborted();
    const response = await request(box);
    if (response.value.atLimit) {
      if (depth >= 4)
        throw Error(
          t(
            'The register still truncates a small tile. Choose a smaller square.',
            'Rekisteri rajaa pienimmänkin karttapalan. Valitse pienempi ruutu.'
          )
        );
      const [w, s, e, n] = box,
        cx = (w + e) / 2,
        cy = (s + n) / 2;
      for (const sub of [
        [w, s, cx, cy],
        [cx, s, e, cy],
        [w, cy, cx, n],
        [cx, cy, e, n]
      ])
        await visit(sub, depth + 1);
      return;
    }
    if (!response.value.complete)
      throw Error(
        t(
          'Espoo returned incomplete building geometry. Please retry.',
          'Espoo palautti puutteellista rakennusgeometriaa. Yritä uudelleen.'
        )
      );
    for (const b of response.value.buildings) {
      const existing = records.get(b.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(b))
        throw Error(
          t(
            'A building record changed between tiles. Retry the study.',
            'Rakennustieto muuttui hakujen välillä. Luo tutkimus uudelleen.'
          )
        );
      records.set(b.id, b);
    }
    tiles.push(response);
  }
  await visit(bounds, 0);
  const first = tiles[0];
  return {
    ...first,
    urls: tiles.map((t) => t.url),
    value: { ...first.value, returnedCount: records.size, buildings: [...records.values()] }
  };
}
