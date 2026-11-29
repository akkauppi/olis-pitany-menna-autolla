// EPSG:3879. Keep Path2D coordinates local so shoreline detail survives at street zoom.
const file = new URL('./city-water.json.gz', import.meta.url);
const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
export function waterGeometry(data) {
  if (data.schema !== 'espoo-water/v1' || data.crs !== 'EPSG:3879' || data.unitsPerMetre !== 10)
    throw Error('Incompatible city water geometry.');
  const [west, south, east, north] = data.extent;
  const width = east - west,
    height = north - south;
  const faces = data.polygons.map((p) => ({
    ...p,
    rings: p.rings.map((coords) => {
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < coords.length; i += 2) {
        const x = coords[i] / 10,
          y = coords[i + 1] / 10;
        bounds[0] = Math.min(bounds[0], x);
        bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x);
        bounds[3] = Math.max(bounds[3], y);
      }
      return { coords, bounds };
    }),
  }));
  return {
    draw(ctx, bounds) {
      const local = [bounds[0] - west, bounds[1] - south, bounds[2] - west, bounds[3] - south];
      ctx.save();
      ctx.translate(west, south);
      ctx.fillStyle = '#d3e3df';
      for (const face of faces) {
        if (!intersects(face.rings[0].bounds, local)) continue;
        const shape = new Path2D();
        for (const ring of face.rings) {
          if (!intersects(ring.bounds, local)) continue;
          if (!ring.path) {
            const p = new Path2D(),
              a = ring.coords;
            p.moveTo(a[0] / 10, a[1] / 10);
            for (let i = 2; i < a.length; i += 2) p.lineTo(a[i] / 10, a[i + 1] / 10);
            p.closePath();
            ring.path = p;
          }
          shape.addPath(ring.path);
        }
        ctx.fill(shape, 'evenodd');
      }
      ctx.restore();
    },
    // Search only the shore belonging to this destination. At the clipping frame
    // the geographic evidence is incomplete. A clipped edge is never a shore.
    shoreGap(point, kind, waterbody, radius = 250, reviewedCode = null) {
      const lakeCode = reviewedCode ?? data.reviewedLakes?.[waterbody];
      if (!point || !['sea', 'lake'].includes(kind) || (kind === 'lake' && !lakeCode)) return null;
      const x = point[0] - west,
        y = point[1] - south;
      if (Math.min(x, y, width - x, height - y) <= radius) return null;
      const search = [x - radius, y - radius, x + radius, y + radius];
      let best = Infinity;
      for (const face of faces) {
        if (
          face.kind !== kind ||
          (kind === 'lake' && face.lakeCode !== lakeCode) ||
          !intersects(face.rings[0].bounds, search)
        )
          continue;
        for (const { coords: a, bounds } of face.rings) {
          if (!intersects(bounds, search)) continue;
          for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
            const ax = a[j] / 10,
              ay = a[j + 1] / 10,
              dx = a[i] / 10 - ax,
              dy = a[i + 1] / 10 - ay;
            const length2 = dx * dx + dy * dy;
            if (!length2) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2));
            best = Math.min(best, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
          }
        }
      }
      return best <= radius * radius ? Math.sqrt(best) : null;
    },
  };
}
let loading;
export function loadCityWater() {
  loading ??= (async () => {
    const response = await fetch(file);
    if (!response.ok) throw Error('Could not load Espoo shoreline.');
    const bytes = await response.arrayBuffer();
    const zipped = new Uint8Array(bytes)[0] === 31;
    const stream = new Blob([bytes]).stream();
    const input = await new Response(
      zipped ? stream.pipeThrough(new DecompressionStream('gzip')) : stream,
    ).json();
    return waterGeometry(input);
  })().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
