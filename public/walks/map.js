import { reachedColour } from './colour-key.js';
import { drawRoutes } from './route-drawing.js';
import { t } from '../atlas/i18n.js';

const mounted = new WeakMap();
const tau = 2 * Math.PI;
function polygon(rings) {
  const path = new Path2D();
  for (const ring of rings) {
    if (ring.length < 3) continue;
    path.moveTo(...ring[0]);
    for (const p of ring.slice(1)) path.lineTo(...p);
    path.closePath();
  }
  return path;
}

function extent(points) {
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity;
  for (const [x, y] of points) {
    w = Math.min(w, x);
    s = Math.min(s, y);
    e = Math.max(e, x);
    n = Math.max(n, y);
  }
  return [w, s, e, n];
}

function cartography(data) {
  const roads = new Path2D(),
    water = new Path2D(),
    buildings = new Path2D(),
    cells = new Path2D();
  const segments = new Set();
  for (const [a, b] of data.edges) {
    const key = Math.min(a, b) * data.nodes.length + Math.max(a, b);
    if (segments.has(key)) continue;
    segments.add(key);
    roads.moveTo(...data.nodes[a]);
    roads.lineTo(...data.nodes[b]);
  }
  for (const surface of data.water ?? []) water.addPath(polygon(surface));
  const footprints = new Map();
  for (const building of data.buildings) {
    const path = polygon(building.rings);
    const [x, y] = building.point;
    if (!building.rings.length) path.arc(x, y, 4, 0, Math.PI * 2);
    footprints.set(building.id, {
      path,
      bounds: building.rings.length ? extent(building.rings[0]) : [x - 4, y - 4, x + 4, y + 4]
    });
    buildings.addPath(path);
  }
  for (const cell of data.cells) cells.addPath(polygon(cell.rings));
  const bounds = extent(data.cells.flatMap((c) => c.rings[0]));
  return { roads, water, buildings, cells, footprints, bounds };
}

export function scoreMap(container, data, { onPick }) {
  mounted.get(container)?.destroy();
  const { roads, water, buildings, cells, footprints, bounds } = cartography(data);
  const canvas = document.createElement('canvas'),
    base = document.createElement('canvas');
  container.replaceChildren(canvas);
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', t('Interactive walking access map', 'Kävelysaavutettavuuden kartta'));
  canvas.setAttribute(
    'aria-description',
    t(
      'Arrow keys pan, plus and minus zoom, and Enter selects the map centre.',
      'Nuolinäppäimet siirtävät karttaa, plus ja miinus muuttavat mittakaavaa ja Enter valitsee kartan keskipisteen.'
    )
  );
  const g = canvas.getContext('2d'),
    background = base.getContext('2d');
  const fitW = Math.max(150, (bounds[2] - bounds[0]) * 1.1);
  const fitH = Math.max(150, (bounds[3] - bounds[1]) * 1.1);
  let centre = [(bounds[2] + bounds[0]) / 2, (bounds[3] + bounds[1]) / 2],
    factor = 1;
  let view = { mode: 'homes', homes: [], locations: [], inspectedPoint: null, dropMode: false };
  let homeStyle = [],
    markerStyle = [];
  let raf = 0,
    lastBaseKey = '',
    pointer = null,
    keyboard = false;
  const pointers = new Map();
  let gesture = null;
  const events = new AbortController();
  const event = (type, handler, options = {}) =>
    canvas.addEventListener(type, handler, { ...options, signal: events.signal });

  function camera() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      scale = Math.min(w / fitW, h / fitH) * factor || 1;
    return { w, h, scale, dx: w / 2 - centre[0] * scale, dy: h / 2 + centre[1] * scale };
  }
  const world = ([x, y], c) => [(x - c.dx) / c.scale, (c.dy - y) / c.scale];
  const screen = ([x, y], c) => [c.dx + x * c.scale, c.dy - y * c.scale];
  function schedule() {
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0;
        draw();
      });
  }
  function fit() {
    centre = [(bounds[2] + bounds[0]) / 2, (bounds[3] + bounds[1]) / 2];
    factor = 1;
    schedule();
  }
  function zoom(amount, anchor = centre) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const old = factor;
    factor = Math.max(0.4, Math.min(24, old * amount));
    centre = centre.map((value, i) => anchor[i] + ((value - anchor[i]) * old) / factor);
    schedule();
  }

  function basemap(c, ratio) {
    const key = [c.w, c.h, c.scale, c.dx, c.dy, ratio].join('/');
    if (key === lastBaseKey) return;
    lastBaseKey = key;
    base.width = canvas.width;
    base.height = canvas.height;
    background.setTransform(ratio, 0, 0, ratio, 0, 0);
    background.fillStyle = '#eeeDE4';
    background.fillRect(0, 0, c.w, c.h);
    background.transform(c.scale, 0, 0, -c.scale, c.dx, c.dy);
    background.fillStyle = '#f6f4e9';
    background.fill(cells);
    background.fillStyle = '#c7dcd9';
    background.strokeStyle = '#a4c1b9';
    background.lineWidth = 0.7 / c.scale;
    background.fill(water, 'evenodd');
    background.stroke(water);
    background.lineJoin = 'round';
    background.lineCap = 'round';
    background.lineWidth = 2.8 / c.scale;
    background.strokeStyle = '#fdfcf6';
    background.stroke(roads);
    background.lineWidth = 0.65 / c.scale;
    background.strokeStyle = '#b7b9aa';
    background.stroke(roads);
    background.fillStyle = '#ced0c2';
    background.fill(buildings, 'evenodd');
    background.strokeStyle = '#a9aea1';
    background.lineWidth = 0.55 / c.scale;
    background.stroke(buildings);
  }

  function target(x, y, hover) {
    g.lineWidth = 3.8;
    g.strokeStyle = '#fffefa';
    g.beginPath();
    g.arc(x, y, hover ? 8 : 7, 0, tau);
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1]
    ]) {
      g.moveTo(x + 9 * dx, y + 9 * dy);
      g.lineTo(x + 14 * dx, y + 14 * dy);
    }
    g.stroke();
    g.lineWidth = 1.8;
    g.strokeStyle = hover ? '#262f2a' : '#a34524';
    g.stroke();
    g.beginPath();
    g.arc(x, y, 1.7, 0, tau);
    g.fillStyle = g.strokeStyle;
    g.fill();
  }
  function furniture(c) {
    const max = Math.min(105, c.w * 0.22) / c.scale;
    const magnitude = 10 ** Math.floor(Math.log10(max));
    const length = [5, 2, 1].find((n) => magnitude * n <= max) * magnitude;
    const bar = length * c.scale;
    g.fillStyle = 'rgba(249,249,241,.94)';
    g.fillRect(8, c.h - 31, bar + 14, 24);
    g.font = '10px Mono, monospace';
    g.fillStyle = '#344a40';
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillText(length >= 1000 ? length / 1000 + ' km' : length + ' m', 14, c.h - 18);
    g.strokeStyle = '#344a40';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(14, c.h - 14);
    g.lineTo(14, c.h - 10);
    g.lineTo(14 + bar, c.h - 10);
    g.lineTo(14 + bar, c.h - 14);
    g.stroke();
    g.fillStyle = 'rgba(249,249,241,.9)';
    g.fillRect(c.w - 30, 8, 23, 42);
    g.fillStyle = '#344a40';
    g.textAlign = 'center';
    g.fillText(t('N', 'P'), c.w - 18.5, 21);
    g.beginPath();
    g.moveTo(c.w - 18.5, 25);
    g.lineTo(c.w - 23, 41);
    g.lineTo(c.w - 18.5, 38);
    g.lineTo(c.w - 14, 41);
    g.closePath();
    g.fill();
  }
  function draw() {
    const c = camera();
    if (!c.w || !c.h) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const width = Math.round(c.w * ratio),
      height = Math.round(c.h * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    basemap(c, ratio);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(base, 0, 0);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (view.homes.length) {
      g.save();
      g.transform(c.scale, 0, 0, -c.scale, c.dx, c.dy);
      g.lineWidth = 0.7 / c.scale;
      for (const { path, fill } of homeStyle) {
        g.fillStyle = fill;
        g.fill(path, 'evenodd');
        g.strokeStyle = '#677c6b';
        g.stroke(path);
      }
      g.restore();
    }
    for (const { item, fill, radius } of markerStyle) {
      const [x, y] = screen(item.point, c);
      if (x < -15 || x > c.w + 15 || y < -15 || y > c.h + 15) continue;
      g.fillStyle = fill;
      g.strokeStyle = '#fffdf5';
      g.lineWidth = view.mode === 'homes' ? 0.8 : 1.5;
      g.beginPath();
      g.arc(x, y, radius, 0, tau);
      g.fill();
      g.stroke();
      if (view.mode === 'sites' && item.selected) {
        g.fillStyle = '#fffdf5';
        g.strokeStyle = '#274d3c';
        g.lineWidth = 0.9;
        g.beginPath();
        g.arc(x, y, 2.1, 0, tau);
        g.fill();
        g.stroke();
      }
      if (item.focused) {
        g.beginPath();
        g.arc(x, y, radius + 3, 0, tau);
        g.strokeStyle = '#fff9e7';
        g.lineWidth = 3.8;
        g.stroke();
        g.strokeStyle = '#ad512d';
        g.lineWidth = 1.8;
        g.stroke();
      }
    }
    if (view.inspectedPoint) target(...screen(view.inspectedPoint, c), false);
    if (view.dropMode || keyboard) {
      const at = keyboard ? [c.w / 2, c.h / 2] : pointer;
      if (at) target(...at, true);
    }
    if (view.routes?.length) drawRoutes(g, view.routes, (p) => screen(p, c), c.w, c.h);
    furniture(c);
  }
  function update(next) {
    view = next;
    homeStyle = [];
    if (view.homes.length) {
      for (const h of view.homes) {
        const part = footprints.get(h.id);
        if (part)
          homeStyle.push({
            id: h.id,
            point: h.point,
            ...part,
            fill: view.mode === 'sites' ? reachedColour : view.colourScale.colour(h.score)
          });
      }
    }
    const max = view.locations.reduce((v, s) => Math.max(v, s.coverage || 0), 0);
    markerStyle = view.locations
      .map((item) => {
        const relative = max > 0 ? (item.coverage || 0) / max : 0;
        const homes = view.mode === 'homes';
        return {
          item,
          fill: homes ? '#5a746c' : view.colourScale.colour(item.coverage),
          radius: homes ? 2.2 : 4.5 + 3.5 * Math.sqrt(relative)
        };
      })
      .sort(
        (a, b) =>
          Number(!!a.item.focused) - Number(!!b.item.focused) ||
          Number(!!a.item.selected) - Number(!!b.item.selected)
      );
    canvas.style.cursor = view.dropMode ? 'crosshair' : 'grab';
    schedule();
  }
  function pick(at, threshold) {
    const c = camera(),
      point = world(at, c);
    let buildingId = null,
      locationId = null,
      best = threshold ** 2;
    // Snap taps to the nearest marker, prioritising the active layer for ambiguous hits.
    for (const { item, radius } of markerStyle) {
      const [x, y] = screen(item.point, c),
        d = (x - at[0]) ** 2 + (y - at[1]) ** 2;
      if (d <= best && d <= (radius + threshold * 0.65) ** 2) {
        best = d;
        locationId = item.id;
      }
    }
    g.save();
    g.resetTransform();
    for (const h of homeStyle) {
      const [w, s, e, n] = h.bounds;
      if (
        point[0] >= w &&
        point[0] <= e &&
        point[1] >= s &&
        point[1] <= n &&
        g.isPointInPath(h.path, ...point, 'evenodd')
      ) {
        buildingId = h.id;
        break;
      }
    }
    g.restore();
    if (!buildingId && view.mode === 'homes') {
      best = threshold ** 2;
      for (const h of homeStyle) {
        const [x, y] = screen(h.point, c),
          d = (x - at[0]) ** 2 + (y - at[1]) ** 2;
        if (d < best) {
          best = d;
          buildingId = h.id;
        }
      }
    }
    onPick({ point, buildingId, locationId });
  }
  function localEvent(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  function beginGesture() {
    const positions = [...pointers.values()];
    const a = positions[0],
      b = positions[1] || a;
    const at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return {
      at,
      centre: [...centre],
      factor,
      scale: camera().scale,
      distance: Math.hypot(a[0] - b[0], a[1] - b[1]),
      moved: positions.length > 1
    };
  }
  event('pointerdown', (e) => {
    if (e.button !== 0) return;
    keyboard = false;
    const at = localEvent(e);
    pointers.set(e.pointerId, at);
    gesture = beginGesture();
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
    pointer = null;
    schedule();
  });
  event('pointermove', (e) => {
    const at = localEvent(e);
    if (!pointers.has(e.pointerId)) {
      pointer = at;
      keyboard = false;
      if (view.dropMode) schedule();
      return;
    }
    pointers.set(e.pointerId, at);
    const positions = [...pointers.values()],
      a = positions[0],
      b = positions[1] || a;
    const x = (a[0] + b[0]) / 2,
      y = (a[1] + b[1]) / 2,
      initial = gesture;
    if (!initial.moved && Math.hypot(x - initial.at[0], y - initial.at[1]) < 4) return;
    initial.moved = true;
    factor =
      initial.distance > 0
        ? Math.max(
            0.4,
            Math.min(24, (initial.factor * Math.hypot(a[0] - b[0], a[1] - b[1])) / initial.distance)
          )
        : initial.factor;
    const c = camera(),
      scale = c.scale;
    centre = [
      initial.centre[0] + (initial.at[0] - c.w / 2) / initial.scale - (x - c.w / 2) / scale,
      initial.centre[1] - (initial.at[1] - c.h / 2) / initial.scale + (y - c.h / 2) / scale
    ];
    schedule();
  });
  function endGesture(e) {
    if (!pointers.has(e.pointerId)) return;
    const isTap = e.type === 'pointerup' && !gesture.moved;
    pointers.delete(e.pointerId);
    if (pointers.size) {
      gesture = beginGesture();
      gesture.moved = true;
    } else gesture = null;
    canvas.style.cursor = view.dropMode ? 'crosshair' : 'grab';
    if (isTap) pick(localEvent(e), e.pointerType === 'touch' ? 16 : 9);
  }
  event('pointerup', endGesture);
  event('pointercancel', endGesture);
  event('lostpointercapture', endGesture);
  event('pointerleave', () => {
    pointer = null;
    if (view.dropMode) schedule();
  });
  event(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(-Math.sign(e.deltaY) * 0.21), world(localEvent(e), camera()));
    },
    { passive: false }
  );
  event('keydown', (e) => {
    const c = camera(),
      step = (e.shiftKey ? 120 : 38) / c.scale;
    const shifts = {
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0]
    };
    if (shifts[e.key]) {
      centre = centre.map((v, i) => v + shifts[e.key][i]);
    } else if (e.key === '+' || e.key === '=') zoom(1.5);
    else if (e.key === '-') zoom(1 / 1.5);
    else if (e.key === 'Home') fit();
    else if (e.key === 'Enter' || e.key === ' ') pick([c.w / 2, c.h / 2], 9);
    else return;
    e.preventDefault();
    keyboard = true;
    schedule();
  });
  event('blur', () => {
    keyboard = false;
    schedule();
  });
  const observer = new ResizeObserver(schedule);
  observer.observe(container);
  const api = {
    update,
    fit,
    zoom,
    frame(points) {
      if (!points.length) return;
      const [w, s, e, n] = extent(points),
        c = camera();
      centre = [(w + e) / 2, (s + n) / 2];
      const fitScale = Math.min(c.w / fitW, c.h / fitH);
      factor = Math.max(
        0.02,
        Math.min(
          24,
          Math.min(c.w / Math.max(150, (e - w) * 1.24), c.h / Math.max(150, (n - s) * 1.24)) / fitScale
        )
      );
      schedule();
    },
    focus(point) {
      if (!point || !point.every(Number.isFinite)) return;
      centre = [...point];
      factor = Math.min(24, Math.max(factor, Math.min(fitW, fitH) / 650));
      schedule();
    },
    destroy() {
      observer.disconnect();
      events.abort();
      if (raf) cancelAnimationFrame(raf);
      canvas.remove();
      mounted.delete(container);
    }
  };
  mounted.set(container, api);
  schedule();
  return api;
}
