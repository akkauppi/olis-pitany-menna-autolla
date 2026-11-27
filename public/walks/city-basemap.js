import { tileBuildingId } from './building-register.js';

// Only fetch geometry visible at street scale. Distances use the unrounded routing graph.
const directory = new URL('../atlas/city-tiles/', import.meta.url);
export function cityBasemap(onChange) {
  const cache = new Map(),
    requests = new Map();
  const abort = new AbortController();
  let manifest,
    loading = false;
  async function getIndex() {
    if (loading) return;
    loading = true;
    try {
      const r = await fetch(new URL('index.json', directory), { signal: abort.signal });
      if (!r.ok) throw Error();
      manifest = await r.json();
      if (!abort.signal.aborted) onChange();
    } catch {
      loading = false;
    }
  }
  async function load(name, x, y) {
    if (requests.has(name)) return;
    requests.set(name, true);
    try {
      const r = await fetch(new URL(name, directory), { signal: abort.signal });
      if (!r.ok) throw Error();
      const bytes = await r.arrayBuffer();
      const zipped = new Uint8Array(bytes, 0, 2)[0] === 31;
      const obj = await (
        zipped
          ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')))
          : new Response(bytes)
      ).json();
      const roads = new Path2D(),
        buildings = new Path2D(),
        footprints = new Map();
      for (let i = 0; i < obj.roads.length; i += 4) {
        roads.moveTo(x + obj.roads[i], y + obj.roads[i + 1]);
        roads.lineTo(x + obj.roads[i + 2], y + obj.roads[i + 3]);
      }
      for (const [index, polygon] of obj.buildings.entries()) {
        const path = new Path2D();
        for (const ring of polygon) {
          path.moveTo(x + ring[0], y + ring[1]);
          for (let i = 2; i < ring.length; i += 2) path.lineTo(x + ring[i], y + ring[i + 1]);
          path.closePath();
        }
        buildings.addPath(path);
        const id = tileBuildingId(obj.ids?.[index], polygon, x, y);
        if (id) footprints.set(id, path);
      }
      if (cache.size >= 40) cache.delete(cache.keys().next().value);
      cache.set(name, { roads, buildings, footprints });
      if (!abort.signal.aborted) onChange();
    } catch {
      /* Keep scores and routes available if a display tile fails. */
    } finally {
      requests.delete(name);
    }
  }
  const hitContext = document.createElement('canvas').getContext('2d');
  return {
    buildingAt(point) {
      if (!manifest) return null;
      const side = manifest.side,
        x = Math.floor(point[0] / side) * side,
        y = Math.floor(point[1] / side) * side;
      const tile = cache.get(manifest.tiles[x + ',' + y]);
      if (tile)
        for (const [id, path] of tile.footprints) {
          if (hitContext.isPointInPath(path, point[0], point[1], 'evenodd'))
            return id;
        }
      return null;
    },
    draw(g, bounds, scale, selectedId) {
      if (scale < 0.11) return;
      if (!manifest) {
        getIndex();
        return;
      }
      const side = manifest.side;
      for (let x = Math.floor(bounds[0] / side) * side; x <= bounds[2]; x += side) {
        for (let y = Math.floor(bounds[1] / side) * side; y <= bounds[3]; y += side) {
          const name = manifest.tiles[x + ',' + y];
          if (!name) continue;
          if (!cache.has(name)) {
            load(name, x, y);
            continue;
          }
          const tile = cache.get(name);
          g.save();
          g.beginPath();
          g.rect(x, y, side, side);
          g.clip();
          g.strokeStyle = '#bdc2b5';
          g.lineWidth = 0.85 / scale;
          g.stroke(tile.roads);
          g.fillStyle = '#cdd1c4';
          g.fill(tile.buildings, 'evenodd');
          const selected = tile.footprints.get(selectedId);
          if (selected) {
            g.fillStyle = '#f1d9b4';
            g.fill(selected, 'evenodd');
            g.strokeStyle = '#a04b2a';
            g.lineWidth = 1.6 / scale;
            g.stroke(selected);
          }
          g.restore();
        }
      }
    },
    destroy() {
      abort.abort();
      cache.clear();
    }
  };
}
