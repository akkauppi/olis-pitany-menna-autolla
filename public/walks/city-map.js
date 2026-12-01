import { t, locale } from '../atlas/i18n.js';
import { cityBasemap } from './city-basemap.js';
import { reachedColour } from './colour-key.js';
import { drawRoutes } from './route-drawing.js';

const mounted = new WeakMap();
const priority = [
  'Espoon keskus',
  'Leppävaara',
  'Kauklahti',
  'Kalajärvi',
  'Nuuksio',
  'Matinkylä',
  'Tapiola',
  'Espoonlahti',
  'Suvisaaristo',
  'Lakisto',
  'Otaniemi',
  'Niipperi',
  'Bodom'
];
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function outline(rings) {
  const path = new Path2D();
  for (const ring of rings) {
    if (!ring.length) continue;
    path.moveTo(...ring[0]);
    for (let i = 1; i < ring.length; i++) path.lineTo(...ring[i]);
    path.closePath();
  }
  return path;
}

function landExtent(districts) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const d of districts)
    for (const ring of d.landRings)
      for (const [x, y] of ring) {
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
  return box;
}

const touches = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const samePoint = (a, b) => a && b && Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;

export function cityMap(container, { districts, water, homes, cells, cellSize = 250, onPick }) {
  mounted.get(container)?.destroy();
  const homeIndices = new Map(homes.map((h, i) => [h.id, i]));
  const areas = districts.districts ?? districts;
  const landBounds = districts.landBounds ?? landExtent(areas);
  const centreAtFit = [(landBounds[0] + landBounds[2]) / 2, (landBounds[1] + landBounds[3]) / 2];
  const widthMetres = landBounds[2] - landBounds[0],
    heightMetres = landBounds[3] - landBounds[1];
  const areaPaths = areas
    .map((d) => ({
      ...d,
      land: outline(d.landRings),
      water: outline(d.rings),
      rank: priority.includes(d.name) ? priority.indexOf(d.name) : priority.length
    }))
    .sort((a, b) => a.rank - b.rank);
  const canvas = document.createElement('canvas');
  container.replaceChildren(canvas);
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'group');
  canvas.setAttribute('aria-label', t('Espoo walking access map', 'Espoon kävelysaavutettavuuskartta'));
  const g = canvas.getContext('2d');
  const indices = new Map();
  const homeCells = new Int32Array(homes.length).fill(-1);
  const half = cellSize / 2;
  const west = (cells[0]?.point[0] ?? 0) - half,
    south = (cells[0]?.point[1] ?? 0) - half;
  const key = (x, y) => x + ',' + y;
  const tileX = (x) => Math.floor((x - west) / cellSize);
  const tileY = (y) => Math.floor((y - south) / cellSize);
  cells.forEach((c, i) => indices.set(key(tileX(c.point[0]), tileY(c.point[1])), { index: i, homes: [] }));
  homes.forEach((h, i) => {
    const k = key(tileX(h.point[0]), tileY(h.point[1]));
    if (!indices.has(k)) indices.set(k, { index: -1, homes: [] });
    const cell = indices.get(k);
    cell.homes.push(i);
    homeCells[i] = cell.index;
  });

  let centre = [...centreAtFit],
    factor = 1,
    frame = 0,
    detail = null,
    keyboard = false,
    pointer = null;
  let view = { mode: 'homes', locations: [], routes: [] },
    reached = null;
  let markers = [],
    gesture = null;
  const pointers = new Map();
  const events = new AbortController();
  const on = (type, handler, options = {}) =>
    canvas.addEventListener(type, handler, { ...options, signal: events.signal });
  const basemap = cityBasemap(schedule);

  function camera() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const pad = Math.min(28, Math.min(w, h) * 0.06);
    const base = Math.max(0.00001, Math.min((w - 2 * pad) / widthMetres, (h - 2 * pad) / heightMetres));
    const scale = base * factor,
      x = centre[0],
      y = centre[1];
    return {
      w,
      h,
      scale,
      base,
      bounds: [x - w / 2 / scale, y - h / 2 / scale, x + w / 2 / scale, y + h / 2 / scale],
      screen: (p) => [w / 2 + (p[0] - x) * scale, h / 2 - (p[1] - y) * scale],
      world: (p) => [x + (p[0] - w / 2) / scale, y - (p[1] - h / 2) / scale]
    };
  }
  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  }
  function fit() {
    centre = [...centreAtFit];
    factor = 1;
    schedule();
  }
  function zoom(amount, anchor = centre) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const old = factor;
    factor = clamp(factor * amount, 0.7, 12 / camera().base);
    centre = centre.map((v, i) => anchor[i] + ((v - anchor[i]) * old) / factor);
    schedule();
  }
  function focus(point, spanMetres = 900) {
    if (!point?.every(Number.isFinite) || !(spanMetres > 0)) return;
    const c = camera();
    centre = [...point];
    factor = clamp(Math.min(c.w, c.h) / (spanMetres * c.base), 0.7, 12 / c.base);
    schedule();
  }
  function update(next) {
    if (next.reachable !== view.reachable) {
      reached = null;
      if (next.reachable) {
        reached = new Float64Array(cells.length);
        for (const i of next.reachable) {
          const j = homeCells[i];
          if (j >= 0) reached[j] += homes[i].units ?? 0;
        }
      }
    }
    view = next;
    canvas.style.cursor = view.drop ? 'crosshair' : 'grab';
    schedule();
  }
  function isDetailed(c) {
    return c.scale * cellSize >= 36;
  }

  function backdrop(c, ratio, close) {
    const [w, s, e, n] = c.bounds;
    g.fillStyle = '#ecece2';
    g.fillRect(0, 0, c.w, c.h);
    g.save();
    const [dx, dy] = c.screen([0, 0]);
    g.setTransform(ratio * c.scale, 0, 0, -ratio * c.scale, ratio * dx, ratio * dy);
    g.fillStyle = '#d3e3df';
    if (!water) for (const a of areaPaths) g.fill(a.water, 'evenodd');
    g.fillStyle = '#f1f0e3';
    g.strokeStyle = '#abb7a6';
    g.lineWidth = 0.65 / c.scale;
    for (const a of areaPaths) {
      const boundary = water ? a.water : a.land;
      g.fill(boundary, 'evenodd');
      g.stroke(boundary);
    }
    if (close) water?.draw(g,c.bounds);
    if (isDetailed(c)) basemap.draw(g, c.bounds, c.scale, view.selectedHomeId);
    g.restore();

    if (!isDetailed(c)) {
      const raw = 70 / c.scale,
        power = 10 ** Math.floor(Math.log10(raw));
      const step = ([1, 2, 5, 10].find((i) => i * power >= raw) ?? 10) * power;
      g.strokeStyle = '#87978d32';
      g.lineWidth = 0.6;
      g.beginPath();
      for (let x = Math.ceil(w / step) * step; x <= e; x += step) {
        const px = c.screen([x, s])[0];
        g.moveTo(px, 0);
        g.lineTo(px, c.h);
      }
      for (let y = Math.ceil(s / step) * step; y <= n; y += step) {
        const py = c.screen([w, y])[1];
        g.moveTo(0, py);
        g.lineTo(c.w, py);
      }
      g.stroke();
    }
  }

  function inView(p, c, pad) {
    return (
      p[0] >= c.bounds[0] - pad &&
      p[0] <= c.bounds[2] + pad &&
      p[1] >= c.bounds[1] - pad &&
      p[1] <= c.bounds[3] + pad
    );
  }
  function forHomes(bounds, visit) {
    for (let y = tileY(bounds[1]); y <= tileY(bounds[3]); y++) {
      for (let x = tileX(bounds[0]); x <= tileX(bounds[2]); x++) {
        for (const i of indices.get(key(x, y))?.homes ?? []) visit(i);
      }
    }
  }
  function drawHomes(c, close) {
    if (!view.colourScale) return;
    const homesMode = view.mode === 'homes';
    if (!close) {
      const side = cellSize * c.scale,
        width = Math.max(0.7, side - Math.min(0.85, side * 0.08));
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        if (!inView(cell.point, c, half)) continue;
        const scored = homesMode ? view.cellResult(i) : null;
        if (scored?.status === 'empty') continue;
        const [x, y] = c.screen(cell.point);
        g.fillStyle = homesMode ? view.colourScale.colour(scored) : '#c1c4b5';
        g.fillRect(x - width / 2, y - width / 2, width, width);
        if (!homesMode && reached?.[i] > 0) {
          g.fillStyle = reachedColour;
          g.globalAlpha = 0.35 + 0.65 * Math.min(1, reached[i] / Math.max(1, cell.units));
          g.fillRect(x - width / 2, y - width / 2, width, width);
          g.globalAlpha = 1;
        }
      }
      return;
    }
    const radius = clamp(Math.sqrt(c.scale) * 3.5, 1.6, 6);
    forHomes(c.bounds, (i) => {
      const h = homes[i];
      const [x, y] = c.screen(h.point);
      g.fillStyle = homesMode
        ? view.colourScale.colour(view.homeResult?.(i))
        : view.reachable?.has(i)
          ? reachedColour
          : '#b6b9ac';
      g.beginPath();
      g.arc(x, y, radius, 0, Math.PI * 2);
      g.fill();
      if (radius > 2.3) {
        g.lineWidth = 0.7;
        g.strokeStyle = '#fbfaf0';
        g.stroke();
      }
    });
  }

  function drawSites(c) {
    markers = [];
    if (view.mode !== 'sites') return;
    const max = view.colourScale.bands.at(-1)?.max ?? 0;
    for (const site of view.locations ?? []) {
      if (!inView(site.point, c, 14 / c.scale)) continue;
      const fraction =
        Number.isFinite(site.coverage) && site.coverage >= 0 ? site.coverage / Math.max(1, max) : null;
      const r = (isDetailed(c) ? 4 : 2.6) + (fraction === null ? 0 : Math.sqrt(clamp(fraction, 0, 1)) * 3);
      const [x, y] = c.screen(site.point);
      markers.push({ id: site.id, x, y, r });
      g.fillStyle = view.colourScale.colour(site.coverage);
      g.strokeStyle = '#f3f2ec';
      g.lineWidth = isDetailed(c) ? 1.2 : 0.75;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      if (samePoint(site.point, view.selectedPoint)) {
        g.strokeStyle = '#fffdf4';
        g.lineWidth = 1.4;
        g.stroke();
      }
    }
  }

  function labels(c, occupied, close) {
    g.font = '600 11px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    for (const a of areaPaths) {
      if (!close && a.rank >= priority.length && c.scale * cellSize < 9) continue;
      const [x, y] = c.screen(a.centre),
        w = g.measureText(a.name).width;
      const offset = close ? 12 : 7;
      const candidates = [
        [x, y - offset],
        [x, y + offset],
        [x + w / 2 + 8, y],
        [x - w / 2 - 8, y]
      ];
      for (const [px, py] of candidates) {
        const box = [px - w / 2 - 4, py - 8, px + w / 2 + 4, py + 8];
        if (
          box[0] < 5 ||
          box[1] < 5 ||
          box[2] > c.w - 5 ||
          box[3] > c.h - 5 ||
          occupied.some((b) => touches(box, b))
        )
          continue;
        g.lineJoin = 'round';
        g.lineWidth = 3.5;
        g.strokeStyle = '#f8f7ec';
        g.strokeText(a.name, px, py);
        g.fillStyle = '#3b4e41';
        g.fillText(a.name, px, py);
        occupied.push(box);
        break;
      }
    }
  }

  function scaleBar(c) {
    const max = Math.min(100, c.w * 0.22) / c.scale,
      power = 10 ** Math.floor(Math.log10(max));
    const distance = ([5, 2, 1].find((v) => v * power <= max) || 1) * power;
    const width = distance * c.scale,
      x = 13,
      y = c.h - 12;
    const value = distance >= 1000 ? distance / 1000 : distance;
    const label =
      value.toLocaleString(locale, { maximumFractionDigits: 1 }) + (distance >= 1000 ? ' km' : ' m');
    g.fillStyle = '#fffef4e8';
    g.fillRect(x - 5, y - 18, width + 10, 26);
    g.fillStyle = g.strokeStyle = '#35483c';
    g.font = '11px system-ui, sans-serif';
    g.textBaseline = 'bottom';
    g.textAlign = 'center';
    g.fillText(label, x + width / 2, y - 3);
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x, y - 3);
    g.lineTo(x, y);
    g.lineTo(x + width, y);
    g.lineTo(x + width, y - 3);
    g.stroke();
    const nx = c.w - 21,
      ny = 16;
    g.fillStyle = '#fffef4e8';
    g.fillRect(nx - 10, ny - 11, 20, 37);
    g.fillStyle = '#35483c';
    g.fillText(t('N', 'P'), nx, ny + 4);
    g.beginPath();
    g.moveTo(nx, ny + 5);
    g.lineTo(nx + 4, ny + 22);
    g.lineTo(nx, ny + 18);
    g.lineTo(nx - 4, ny + 22);
    g.closePath();
    g.fill();
  }

  function target([x, y], active) {
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.arc(0, 0, 7, 0, Math.PI * 2);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      g.moveTo(6 * dx, 6 * dy);
      g.lineTo(12 * dx, 12 * dy);
    }
    g.strokeStyle = '#fffdf4';
    g.lineWidth = 4.3;
    g.stroke();
    g.strokeStyle = active ? '#a04424' : '#273d31';
    g.lineWidth = 1.8;
    g.stroke();
    g.restore();
  }
  function draw() {
    const c = camera(),
      ratio = Math.min(3, devicePixelRatio || 1);
    if (!c.w || !c.h) return;
    const w = Math.round(c.w * ratio),
      h = Math.round(c.h * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const close = isDetailed(c) || view.individualPercentiles;
    if (close !== detail) {
      detail = close;
      const layer = close
        ? t('Individual building origins.', 'Yksittäiset rakennukset.')
        : t(`Overview of ${cellSize} m cells.`, `Yleiskartta, ${cellSize} metrin ruudut.`);
      canvas.setAttribute(
        'aria-description',
        layer +
          ' ' +
          t(
            'Arrow keys pan, plus and minus zoom, Home fits Espoo and Enter selects the centre.',
            'Siirrä karttaa nuolilla, lähennä ja loitonna plus- ja miinusnäppäimillä. Home näyttää koko Espoon. Enter valitsee keskipisteen.'
          )
      );
    }
    backdrop(c, ratio, close);
    drawHomes(c, close);
    // Coastal housing cells keep their full population. Paint open water over their
    // seaward portion at overview scale; individual origins and routes stay visible.
    if (!close && water) {
      g.save();
      const [dx,dy] = c.screen([0,0]);
      g.setTransform(ratio*c.scale,0,0,-ratio*c.scale,ratio*dx,ratio*dy);
      water.draw(g,c.bounds);
      g.restore();
    }
    const shoreSections = view.shoreSections ?? (view.watersideSection?.length ? [view.watersideSection] : []);
    if (shoreSections.length) {
      g.save();
      g.beginPath();
      for (const section of shoreSections) section.forEach((point, i) => {
        const [x, y] = c.screen(point);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.lineWidth = 3;
      g.strokeStyle = '#644494';
      g.setLineDash([5, 3]);
      g.stroke();
      g.restore();
    }
    drawSites(c);
    const boxes = drawRoutes(g, view.routes, c.screen, c.w, c.h);
    boxes.push([0, c.h - 36, Math.min(120, c.w * 0.28), c.h], [c.w - 35, 0, c.w, 45]);
    if (view.selectedPoint) {
      const [x, y] = c.screen(view.selectedPoint);
      boxes.push([x - 12, y - 12, x + 12, y + 12]);
    }
    labels(c, boxes, close);
    if (view.selectedPoint) target(c.screen(view.selectedPoint), true);
    if (keyboard || (view.drop && pointer && !gesture))
      target(keyboard ? [c.w / 2, c.h / 2] : pointer, false);
    scaleBar(c);
  }

  function hitAt(at, tolerance) {
    const c = camera(),
      point = c.world(at),
      result = { point, homeIndex: null, cellIndex: null, siteId: null };
    if (!view.drop) {
      if (view.mode === 'sites') {
        let best = Infinity;
        for (const m of markers) {
          const distance = Math.hypot(m.x - at[0], m.y - at[1]);
          if (distance < best && distance <= m.r + tolerance) {
            result.siteId = m.id;
            best = distance;
          }
        }
      }
      if (isDetailed(c) || view.individualPercentiles) {
        const footprint = basemap.buildingAt(point);
        if (footprint !== null) {
          result.buildingId = footprint;
          result.homeIndex = homeIndices.get(footprint) ?? null;
          return result;
        }
        let best = (tolerance / c.scale) ** 2;
        const r = tolerance / c.scale;
        forHomes([point[0] - r, point[1] - r, point[0] + r, point[1] + r], (i) => {
          const [x, y] = homes[i].point;
          const dist = (x - point[0]) ** 2 + (y - point[1]) ** 2;
          if (dist < best) {
            best = dist;
            result.homeIndex = i;
          }
        });
      } else {
        const cell = indices.get(key(tileX(point[0]), tileY(point[1])));
        if (cell?.index >= 0 && (view.mode === 'sites' ||
            (view.cellSelectable ? view.cellSelectable(cell.index) : view.colourScale && Number.isFinite(view.cellResult(cell.index).recordedCandidateMean)))) result.cellIndex = cell.index;
      }
    }
    return result;
  }
  const pick = (at,tolerance) => onPick(hitAt(at,tolerance));

  const position = (e) => {
    const rect = canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };
  function touchGeometry() {
    const [a, b = a] = pointers.values();
    return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], gap: Math.hypot(a[0] - b[0], a[1] - b[1]) };
  }
  function startGesture(moved) {
    const { at, gap } = touchGeometry();
    gesture = { at, gap, moved, anchor: camera().world(at), factor };
  }
  on('pointerdown', (e) => {
    if (e.button !== 0) return;
    keyboard = false;
    pointers.set(e.pointerId, position(e));
    startGesture(pointers.size > 1);
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
  });
  on('pointermove', (e) => {
    pointer = position(e);
    if (!pointers.has(e.pointerId)) {
      if (view.drop) schedule();
      else if (view.mode === 'homes' && view.tooltip) canvas.title = view.tooltip(hitAt(pointer,6));
      return;
    }
    pointers.set(e.pointerId, pointer);
    const { at, gap } = touchGeometry(),
      drag = gesture;
    if (!drag.moved && Math.hypot(at[0] - drag.at[0], at[1] - drag.at[1]) < 4) return;
    drag.moved = true;
    if (drag.gap) factor = clamp((drag.factor * gap) / drag.gap, 0.7, 12 / camera().base);
    const c = camera();
    centre = [drag.anchor[0] - (at[0] - c.w / 2) / c.scale, drag.anchor[1] + (at[1] - c.h / 2) / c.scale];
    schedule();
  });
  function finish(e) {
    if (!pointers.has(e.pointerId)) return;
    const tap = e.type === 'pointerup' && !gesture.moved;
    pointers.delete(e.pointerId);
    if (pointers.size) startGesture(true);
    else gesture = null;
    canvas.style.cursor = view.drop ? 'crosshair' : 'grab';
    if (tap) pick(position(e), e.pointerType === 'touch' ? 15 : 8);
    schedule();
  }
  on('pointerup', finish);
  on('pointercancel', finish);
  on('lostpointercapture', finish);
  on('pointerleave', () => {
    pointer = null; canvas.removeAttribute('title');
    if (view.drop) schedule();
  });
  on(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 0.07 : 0.003), -0.6, 0.6)), camera().world(position(e)));
    },
    { passive: false }
  );
  on('keydown', (e) => {
    const c = camera(),
      step = (e.shiftKey ? 130 : 40) / c.scale;
    switch (e.key) {
      case 'ArrowUp':
        centre[1] += step;
        break;
      case 'ArrowDown':
        centre[1] -= step;
        break;
      case 'ArrowLeft':
        centre[0] -= step;
        break;
      case 'ArrowRight':
        centre[0] += step;
        break;
      case '+':
      case '=':
        zoom(1.5);
        break;
      case '-':
        zoom(1 / 1.5);
        break;
      case 'Home':
        fit();
        break;
      case 'Enter':
      case ' ':
        pick([c.w / 2, c.h / 2], 9);
        break;
      default:
        return;
    }
    keyboard = true;
    e.preventDefault();
    schedule();
  });
  on('blur', () => {
    keyboard = false;
    schedule();
  });
  const observer = new ResizeObserver(schedule);
  observer.observe(container);
  const api = {
    update,
    fit,
    zoom,
    focus,
    viewport() {
      if (factor === 1 && samePoint(centre, centreAtFit)) return null;
      const c = camera();
      return { point: [...centre], span: Math.min(c.w, c.h) / c.scale };
    },
    destroy() {
      observer.disconnect();
      events.abort();
      basemap.destroy();
      if (frame) cancelAnimationFrame(frame);
      canvas.remove();
      mounted.delete(container);
    }
  };
  mounted.set(container, api);
  schedule();
  return api;
}
