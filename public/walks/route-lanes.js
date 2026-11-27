// Topology uses projected metres. All styling, taper lengths and radii use CSS pixels.
const tolerance = 0.025;
const pitch = 6.4;
const cache = new WeakMap();
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const vector = (a, b) => {
  const d = distance(a, b) || 1;
  return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
};

// At each fork, favour the lane on the side where the route leaves the common
// street. Use one ordering throughout a connected corridor so bends and small
// changes in membership cannot exchange the remaining lanes.
function orderLanes(corridor, nodes, order) {
  const votes = new Map();
  function vote(a, b, amount) {
    if (!votes.has(a)) votes.set(a, new Map());
    const scores = votes.get(a);
    scores.set(b, (scores.get(b) ?? 0) + amount);
  }
  for (const edge of corridor) {
    const [dx, dy] = vector(nodes[edge.a], nodes[edge.b]);
    for (const end of [0, 1]) {
      const node = end ? edge.b : edge.a;
      const angles = edge.members.map((i) => {
        const next = edge.ends.get(i)[end];
        if (next == null) return 0;
        const [ox, oy] = vector(nodes[node], nodes[next]);
        return edge.orientation * (dx * oy - dy * ox);
      });
      for (let i = 0; i < angles.length; i++)
        for (let j = i + 1; j < angles.length; j++) {
          const difference = angles[i] - angles[j];
          vote(edge.members[i], edge.members[j], difference);
          vote(edge.members[j], edge.members[i], -difference);
        }
    }
  }
  const ranked = [];
  for (const { i } of order) {
    const scores = votes.get(i);
    if (!scores) continue;
    let best = ranked.length,
      cost = 0,
      minimum = 0;
    for (let j = ranked.length - 1; j >= 0; j--) {
      cost += scores.get(ranked[j]) ?? 0;
      if (cost < minimum - 1e-6) {
        best = j;
        minimum = cost;
      }
    }
    ranked.splice(best, 0, i);
  }
  for (const edge of corridor) edge.members.sort((a, b) => ranked.indexOf(a) - ranked.indexOf(b));
}

// A route may carry an extra vertex on a straight shared segment. Split only
// along the actual segment, with the same centimetre tolerance as the node join.
function segmentVertices(nodes) {
  const sorted = [0, 1].map((axis) => nodes.map((_, i) => i).sort((a, b) => nodes[a][axis] - nodes[b][axis]));
  function bound(axis, value) {
    const list = sorted[axis];
    let low = 0,
      high = list.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (nodes[list[mid]][axis] < value) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  const cache = new Map();
  return (start, end) => {
    const a = Math.min(start, end),
      b = Math.max(start, end),
      key = a + '/' + b;
    if (!cache.has(key)) {
      const p = nodes[a],
        q = nodes[b],
        dx = q[0] - p[0],
        dy = q[1] - p[1];
      const sq = dx * dx + dy * dy,
        limit = Math.sqrt(sq) * tolerance;
      const ranges = [0, 1].map((axis) => [
        bound(axis, Math.min(p[axis], q[axis]) - tolerance),
        bound(axis, Math.max(p[axis], q[axis]) + tolerance)
      ]);
      const axis = ranges[0][1] - ranges[0][0] < ranges[1][1] - ranges[1][0] ? 0 : 1;
      const inside = [];
      for (let i = ranges[axis][0]; i < ranges[axis][1]; i++) {
        const id = sorted[axis][i];
        if (id === a || id === b) continue;
        const x = nodes[id][0] - p[0],
          y = nodes[id][1] - p[1],
          s = x * dx + y * dy;
        if (s > 0 && s < sq && Math.abs(x * dy - y * dx) <= limit) inside.push([s, id]);
      }
      inside.sort((u, v) => u[0] - v[0]);
      cache.set(key, [a, ...inside.map((row) => row[1]), b]);
    }
    const ids = cache.get(key);
    return a === start ? ids : ids.toReversed();
  };
}

function topology(routes) {
  const last = cache.get(routes[0]);
  if (last?.routes.length === routes.length && last.routes.every((r, i) => r === routes[i])) return last;
  const nodes = [],
    bins = new Map(),
    edges = new Map();
  function node(p) {
    const x = Math.floor(p[0] / tolerance),
      y = Math.floor(p[1] / tolerance);
    for (let j = y - 1; j <= y + 1; j++)
      for (let i = x - 1; i <= x + 1; i++) {
        const bucket = bins.get(i + ',' + j);
        if (bucket) for (const id of bucket) if (distance(nodes[id], p) <= tolerance) return id;
      }
    const k = x + ',' + y;
    if (!bins.has(k)) bins.set(k, []);
    const id = nodes.push(p) - 1;
    bins.get(k).push(id);
    return id;
  }

  const order = routes
    .map((r, i) => ({ i, key: String(r.key ?? r.id ?? r.color ?? i) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i));
  const vertices = new Array(routes.length);
  for (const { i } of order) vertices[i] = routes[i].points.map(node);
  const subdivide = segmentVertices(nodes);
  const lines = new Array(routes.length);
  for (const { i } of order) {
    const segments = [],
      route = routes[i];
    const ids = vertices[i];
    for (let j = 1; j < ids.length; j++) {
      if (ids[j] === ids[j - 1]) continue;
      const parts = subdivide(ids[j - 1], ids[j]);
      for (let k = 1; k < parts.length; k++) {
        const a = parts[k - 1],
          b = parts[k];
        const key = Math.min(a, b) + '/' + Math.max(a, b);
        if (!edges.has(key))
          edges.set(key, { a, b, members: [], orientation: 0, joins: [], ends: new Map() });
        const edge = edges.get(key);
        if (edge.members.at(-1) !== i) edge.members.push(i);
        segments.push({ edge, direction: a === edge.a ? 1 : -1, a, b });
      }
    }
    lines[i] = { segments, route };
  }

  // Orient the entire common corridor, independent of coordinate-axis direction.
  // A route going back along the corridor keeps its lane on the same physical side.
  for (const { i: routeIndex } of order) {
    const { segments } = lines[routeIndex];
    for (let i = 0; i < segments.length; i++) {
      const { edge, direction } = segments[i];
      if (edge.members.length < 2) continue;
      const before = segments[i - 1]?.a,
        after = segments[i + 1]?.b;
      edge.ends.set(routeIndex, direction > 0 ? [before, after] : [after, before]);
    }
    for (let i = 1; i < segments.length; i++) {
      const a = segments[i - 1],
        b = segments[i];
      if (a.edge.members.length < 2 || b.edge.members.length < 2 || a.edge === b.edge) continue;
      const sign = a.direction * b.direction;
      a.edge.joins.push([b.edge, sign]);
      b.edge.joins.push([a.edge, sign]);
    }
  }
  for (const seed of edges.values()) {
    if (seed.members.length < 2 || seed.orientation) continue;
    seed.orientation = 1;
    const queue = [seed];
    for (const edge of queue)
      for (const [next, sign] of edge.joins) {
        if (next.orientation) continue;
        next.orientation = edge.orientation * sign;
        queue.push(next);
      }
    orderLanes(queue, nodes, order);
  }
  for (const { i } of order) {
    const runs = [];
    for (const { edge, direction, a, b } of lines[i].segments) {
      const half = (edge.members.length - 1) / 2;
      const side = half ? (edge.members.indexOf(i) - half) * edge.orientation * direction : 0;
      const signature = edge.members.join('/');
      const prev = runs.at(-1);
      if (prev && prev.side === side && prev.signature === signature) prev.ids.push(b);
      else runs.push({ ids: [a, b], half, side, signature });
    }
    lines[i] = { route: routes[i], runs };
  }
  const value = { routes: [...routes], nodes, lines };
  cache.set(routes[0], value);
  return value;
}

// Remove nearly straight, finely sampled vertices before constructing the offset.
// A subpixel segment between two sharp bends would otherwise create an offset spike.
function simplify(points) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length),
    stack = [[0, points.length - 1]];
  keep[0] = keep[points.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop();
    const start = points[a],
      end = points[b];
    const dx = end[0] - start[0],
      dy = end[1] - start[1],
      sq = dx * dx + dy * dy;
    let best = 0.7 ** 2,
      selected = -1;
    for (let i = a + 1; i < b; i++) {
      const x = points[i][0] - start[0],
        y = points[i][1] - start[1];
      const t = sq ? Math.min(1, Math.max(0, (x * dx + y * dy) / sq)) : 0;
      const dist = (x - t * dx) ** 2 + (y - t * dy) ** 2;
      if (dist > best) {
        best = dist;
        selected = i;
      }
    }
    if (selected >= 0) {
      keep[selected] = 1;
      stack.push([a, selected], [selected, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function offsetRun(run, screen, handedness) {
  const points = simplify(run.ids.map((id) => screen[id]));
  const dirs = points.slice(1).map((p, i) => vector(points[i], p));
  const length = points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0);
  // At overview scale an entire short street can occupy less space than a pin.
  const spacing = Math.min(pitch, length / Math.max(4, 2 * run.half + 2));
  const side = run.side * spacing * handedness,
    baseRadius = 5 + run.half * spacing;
  const shifted = [];
  function at(p, normal, radius) {
    shifted.push({ p: [p[0] - normal[1] * side, p[1] + normal[0] * side], radius });
  }
  at(points[0], dirs[0], 0);
  for (let i = 1; i < points.length - 1; i++) {
    const a = dirs[i - 1],
      b = dirs[i];
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]));
    const turn = Math.sign(a[0] * b[1] - a[1] * b[0]);
    const radius = Math.max(2, baseRadius - turn * side);
    if (dot < -0.72 && side !== 0) {
      // Bevel sharp reversals rather than extending their shifted lines into a long spike.
      at(points[i], a, radius);
      at(points[i], b, radius);
    } else {
      const d = Math.max(0.01, 1 + dot);
      at(points[i], [(a[0] + b[0]) / d, (a[1] + b[1]) / d], radius);
    }
  }
  at(points.at(-1), dirs.at(-1), 0);
  const positions = [0];
  for (let i = 1; i < shifted.length; i++)
    positions.push(positions[i - 1] + distance(shifted[i - 1].p, shifted[i].p));
  return { shifted, positions, side, length: positions.at(-1) };
}

function clipRun(run, startTrim, endTrim) {
  const { shifted, positions, length } = run;
  function sample(s) {
    let i = 1;
    while (i < positions.length - 1 && positions[i] < s) i++;
    const a = shifted[i - 1].p,
      b = shifted[i].p;
    return {
      p: mix(a, b, (s - positions[i - 1]) / (positions[i] - positions[i - 1] || 1)),
      dir: vector(a, b)
    };
  }
  const start = sample(startTrim),
    end = sample(length - endTrim);
  const vertices = shifted.filter((_, i) => positions[i] > startTrim && positions[i] < length - endTrim);
  return { start, end, vertices: [{ p: start.p, radius: 0 }, ...vertices, { p: end.p, radius: 0 }] };
}

function rounded(commands, vertices) {
  // arcTo produces a true tangent circular fillet. Each corner uses at most half
  // of each adjacent segment, so successive fillets never double back.
  for (let i = 1; i < vertices.length - 1; i++) {
    const a = vertices[i - 1].p,
      { p, radius } = vertices[i],
      b = vertices[i + 1].p;
    const u = vector(a, p),
      v = vector(p, b);
    const dot = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]));
    const tan = Math.sqrt((1 - dot) / Math.max(1e-9, 1 + dot));
    const r = Math.min(radius, (0.49 * Math.min(distance(a, p), distance(p, b))) / Math.max(1e-9, tan));
    if (dot > 0.9999 || r < 0.15) commands.push(['lineTo', ...p]);
    else commands.push(['arcTo', ...p, ...b, r]);
  }
  commands.push(['lineTo', ...vertices.at(-1).p]);
}

function bridge(commands, a, b, dirA, dirB, trimA, trimB) {
  if (a[0] === b[0] && a[1] === b[1]) return;
  if (distance(a, b) < 0.01) {
    commands.push(['lineTo', ...b]);
    return;
  }
  commands.push([
    'bezierCurveTo',
    a[0] + dirA[0] * trimA,
    a[1] + dirA[1] * trimA,
    b[0] - dirB[0] * trimB,
    b[1] - dirB[1] * trimB,
    ...b
  ]);
}

export function routeLanes(routes, toScreen) {
  const active = routes.filter((r) => r.points?.length);
  if (!active.length) return [];
  const topo = topology(active),
    screen = topo.nodes.map(toScreen);
  const [x, y] = topo.nodes[0],
    origin = screen[0];
  const east = toScreen([x + 1, y]),
    north = toScreen([x, y + 1]);
  const handedness =
    Math.sign(
      (east[0] - origin[0]) * (north[1] - origin[1]) - (north[0] - origin[0]) * (east[1] - origin[1])
    ) || 1;
  return topo.lines.map(({ route, runs }) => {
    const original = route.points.map(toScreen),
      start = original[0],
      end = original.at(-1);
    const commands = [['moveTo', ...start]];
    const shapes = runs.map((run) => offsetRun(run, screen, handedness));
    const sections = shapes.map((shape, i) => {
      const prev = shapes[i - 1],
        next = shapes[i + 1];
      const trim = (other) =>
        Math.min(shape.length * 0.3, 7 + 1.35 * Math.abs(shape.side - (other?.side ?? 0)));
      const head = !prev && !shape.side ? 0 : trim(prev);
      const tail = !next && !shape.side ? 0 : trim(next);
      return { ...clipRun(shape, head, tail), head, tail };
    });
    let last;
    for (const section of sections) {
      const a = last?.end.p ?? start,
        dir = last?.end.dir ?? section.start.dir;
      bridge(
        commands,
        a,
        section.start.p,
        dir,
        section.start.dir,
        last ? last.tail * 0.62 : section.head * 0.44,
        section.head * 0.62
      );
      rounded(commands, section.vertices);
      last = section;
    }
    if (last)
      bridge(commands, last.end.p, end, last.end.dir, last.end.dir, last.tail * 0.62, last.tail * 0.44);
    // A sequence of sub-tolerance original vertices can collapse to a single node.
    if (!last) commands.push(['lineTo', ...end]);
    return { ...route, screen: original, commands };
  });
}
