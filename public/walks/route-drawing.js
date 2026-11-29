import { routeLanes } from './route-lanes.js';

// Draw routes and their distance labels in CSS-pixel space.
export function drawRoutes(context, routes, toScreen, width, height) {
  if (!routes?.length || width < 40 || height < 30) return [];
  const g = context,
    lines = routeLanes(routes, toScreen),
    boxes = [],
    margin = 4;
  const visible = ([x, y]) => x >= margin && x <= width - margin && y >= margin && y <= height - margin;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const line of lines) {
    const path = new Path2D();
    for (const [method, ...args] of line.commands) path[method](...args);
    line.path = path;
    g.strokeStyle = '#fffdf4';
    g.lineWidth = 5.2;
    g.stroke(path);
  }
  for (const line of lines) {
    g.strokeStyle = line.color;
    g.lineWidth = 2.7;
    g.stroke(line.path);
  }

  // Multiple services can share one real front door. Ring sectors leave each
  // route represented without moving its destination symbol off the entrance.
  const doors = [];
  for (const line of lines) {
    const point = line.terminalPoint ? toScreen(line.terminalPoint) : line.screen.at(-1);
    if (!visible(point)) continue;
    const same = doors.find((d) => Math.hypot(d.point[0] - point[0], d.point[1] - point[1]) < 1);
    if (same) same.colors.push(line.color);
    else doors.push({ point, colors: [line.color] });
  }
  for (const { point, colors } of doors) {
    g.lineCap = 'butt';
    g.beginPath();
    g.arc(...point, 4.4, 0, Math.PI * 2);
    g.fillStyle = '#fffdf4';
    g.fill();
    for (let i = 0; i < colors.length; i++) {
      const start = -Math.PI / 2 + (2 * Math.PI * i) / colors.length;
      g.beginPath();
      g.arc(...point, 4.4, start, start + (2 * Math.PI) / colors.length);
      g.strokeStyle = colors[i];
      g.lineWidth = 2.2;
      g.stroke();
    }
  }
  g.font = '600 11px system-ui, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  for (const line of lines) {
    const label = line.mapLabel ?? line.label;
    if (!label) continue;
    // When a route ends outside the viewport, keep its label on the visible section.
    const anchor = line.screen.findLast(visible);
    if (!anchor) continue;
    const [x, y] = anchor;
    const w = Math.min(width - margin * 2, Math.ceil(g.measureText(label).width) + 13),
      h = 18;
    const slots = [];
    for (let tier = 0; tier <= boxes.length + 1; tier++) {
      for (const above of [true, false]) {
        for (const right of [true, false]) {
          const left = Math.min(width - w - margin, Math.max(margin, right ? x + 8 : x - w - 8));
          const top = Math.min(
            height - h - margin,
            Math.max(margin, above ? y - h - 5 - tier * 21 : y + 5 + tier * 21)
          );
          slots.push([left, top, left + w, top + h]);
        }
      }
    }
    const rect =
      slots.find(
        (r) => !boxes.some((b) => r[0] < b[2] + 2 && r[2] > b[0] - 2 && r[1] < b[3] + 2 && r[3] > b[1] - 2)
      ) || slots[0];
    boxes.push(rect);
    const [left, top, right, bottom] = rect;
    g.strokeStyle = line.color;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(Math.min(right, Math.max(left, x)), Math.min(bottom, Math.max(top, y)));
    g.stroke();
    g.fillStyle = '#fffdf7';
    g.fillRect(left, top, w, h);
    g.strokeRect(left + 0.5, top + 0.5, w - 1, h - 1);
    g.fillStyle = '#29392f';
    g.fillText(label, left + 6, top + h / 2 + 0.5, w - 11);
  }
  g.restore();
  return boxes;
}
