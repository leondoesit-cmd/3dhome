// Drawing scale from room labels, for sheets without dimension chains. Plans
// print each room's floor area ("12.4 m²", "12.4 מ"ר", "134 sq ft") or its
// size ("3.40 x 4.20", "12'6\" x 10'0\""). Once walls are known in sheet units
// (at a provisional scale — wall pairing tolerates ±20%), flooding the room
// around each label gives its area / extent in sheet units, and the label
// gives it in cm: the ratio is the scale. Labels state net (inside-face)
// areas; the flood is bounded by wall faces, so it measures the same thing.
import { parseLength } from "./dimensions.js";

const SQFT = 929.0304; // cm² per square foot

/** cm² for an area label, or null. */
export function parseArea(str) {
  const s = String(str).trim().replace(/\s+/g, " ");
  const m = s.match(/(\d{1,4}(?:[.,]\d{1,2})?)\s*(m²|m2|sq\.? ?ft\.?|ft²|sf|מ"ר|מ״ר|מ'ר|מר)/i);
  if (!m) return null;
  const v = Number(m[1].replace(",", "."));
  if (!(v > 0.5)) return null;
  return /ft|sf/i.test(m[2]) ? v * SQFT : v * 1e4;
}

/** [[a cm candidates], [b cm candidates]] for a "W x L" label, or null. */
export function parseRoomSize(str) {
  const t = String(str).trim();
  // "296/481": two whole centimetre sizes (Israeli sales sheets)
  const slash = /^(\d{2,4})\s*\/\s*(\d{2,4})$/.exec(t);
  if (slash) {
    const a = Number(slash[1]), b = Number(slash[2]);
    return a >= 60 && b >= 60 && a <= 2000 && b <= 2000 ? [[{ cm: a }], [{ cm: b }]] : null;
  }
  const parts = t.split(/\s*[x×X*]\s*/);
  if (parts.length !== 2) return null;
  const a = parseLength(parts[0]), b = parseLength(parts[1]);
  return a.length && b.length ? [a, b] : null;
}

/**
 * cm for a bare room-size label — "319" or "-334-", one inside size printed
 * in the room (marketing sheets print width and length as two such labels) —
 * or null. Whole centimetres 60–1500 only.
 */
export function parseRoomDim(str) {
  const m = /^[-–]?\s*(\d{2,4})\s*[-–]?$/.exec(String(str).trim());
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 60 && v <= 1500 ? v : null;
}

// Rasterize walls (sheet units; each { a, b, thickness } with thickness in
// sheet units) into a blocked-cell grid covering `bounds`.
function wallGrid(walls, bounds, cell) {
  const w = Math.ceil((bounds.x1 - bounds.x0) / cell) + 3, h = Math.ceil((bounds.y1 - bounds.y0) / cell) + 3;
  const grid = new Uint8Array(w * h);
  const gx = (x) => (x - bounds.x0) / cell + 1, gy = (y) => (y - bounds.y0) / cell + 1;
  for (const wall of walls) {
    const dx = wall.b.x - wall.a.x, dy = wall.b.y - wall.a.y, L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L, half = wall.thickness / 2;
    // ends pushed out by half a thickness so corners close
    const ax = wall.a.x - ux * half, ay = wall.a.y - uy * half, bx = wall.b.x + ux * half, by = wall.b.y + uy * half;
    const pts = [
      { x: ax - uy * half, y: ay + ux * half }, { x: bx - uy * half, y: by + ux * half },
      { x: bx + uy * half, y: by - ux * half }, { x: ax + uy * half, y: ay - ux * half },
    ].map((p) => ({ x: gx(p.x), y: gy(p.y) }));
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.y)))), y1 = Math.min(h - 1, Math.ceil(Math.max(...pts.map((p) => p.y))));
    for (let y = y0; y <= y1; y++) {
      const sy = y + 0.5, xs = [];
      for (let i = 0, j = 3; i < 4; j = i++) {
        const p = pts[i], q = pts[j];
        if ((p.y > sy) !== (q.y > sy)) xs.push(p.x + ((sy - p.y) * (q.x - p.x)) / (q.y - p.y));
      }
      if (xs.length < 2) continue;
      // thin walls must still block: widen each span to at least one cell
      const lo = Math.min(...xs), hi = Math.max(...xs);
      const x0 = Math.max(0, Math.floor(lo)), x1 = Math.min(w - 1, Math.max(x0, Math.ceil(hi) - 1));
      for (let x = x0; x <= x1; x++) grid[y * w + x] = 1;
    }
  }
  return { grid, w, h, gx, gy, stamp: 1 };
}

// Flood the free region around a point: { cells, minU, maxU, minV, maxV } in
// cell units projected on the axis (u) and its normal (v), or null when the
// region leaks to the border (not an enclosed room).
function flood(g, p, axis, maxCells) {
  const sx = Math.floor(g.gx(p.x)), sy = Math.floor(g.gy(p.y));
  if (sx < 0 || sy < 0 || sx >= g.w || sy >= g.h || g.grid[sy * g.w + sx] === 1) return null;
  // Wall cells stay at 1. Reuse free cells for visit stamps, including when
  // an exterior flood returns early with a partially visited region.
  if (g.stamp === 255) {
    for (let i = 0; i < g.grid.length; i++) if (g.grid[i] !== 1) g.grid[i] = 0;
    g.stamp = 1;
  }
  const stamp = ++g.stamp;
  const stack = [sy * g.w + sx];
  g.grid[stack[0]] = stamp;
  const cu = Math.cos(axis), su = Math.sin(axis);
  let cells = 0, minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  while (stack.length) {
    const i = stack.pop();
    const x = i % g.w, y = (i / g.w) | 0;
    if (x === 0 || y === 0 || x === g.w - 1 || y === g.h - 1) return null;
    if (++cells > maxCells) return null;
    const u = (x + 0.5) * cu + (y + 0.5) * su, v = -(x + 0.5) * su + (y + 0.5) * cu;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    for (const j of [i - 1, i + 1, i - g.w, i + g.w]) {
      if (g.grid[j] !== 1 && g.grid[j] !== stamp) {
        g.grid[j] = stamp;
        stack.push(j);
      }
    }
  }
  return { cells, minU, maxU, minV, maxV };
}

function labelPoint(t) {
  const c = Math.cos(t.angle), s = Math.sin(t.angle);
  return { x: t.x + c * t.width / 2 + s * t.size * 0.35, y: t.y + s * t.width / 2 - c * t.size * 0.35 };
}

/**
 * Scale from room labels. walls: [{ a, b, thickness }] in sheet units;
 * axis: the plan's principal direction (radians). Returns { cmPerUnit,
 * support, source } or null.
 */
export function roomLabelScale(texts, walls, axis = 0) {
  if (!walls.length || !texts.length) return null;
  const bounds = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const w of walls) {
    for (const p of [w.a, w.b]) {
      bounds.x0 = Math.min(bounds.x0, p.x);
      bounds.x1 = Math.max(bounds.x1, p.x);
      bounds.y0 = Math.min(bounds.y0, p.y);
      bounds.y1 = Math.max(bounds.y1, p.y);
    }
  }
  const extent = Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0);
  const thin = walls.reduce((m, w) => Math.min(m, w.thickness), Infinity);
  // cells a third of the thinnest wall: fine enough that areas come out
  // within a percent, capped so a huge sheet stays a few million cells
  const cell = Math.max(thin / 3, extent / 2500);
  const g = wallGrid(walls, bounds, cell);
  // a room may fill most of the grid (a one-room plan); leaking to the
  // border is what marks the outside, not size
  const maxCells = g.w * g.h;
  const readings = [];
  texts.forEach((t, i) => {
    const area = parseArea(t.str);
    const size = area ? null : parseRoomSize(t.str);
    const dim = area || size ? null : parseRoomDim(t.str);
    if (!area && !size && !dim) return;
    const room = flood(g, labelPoint(t), axis, maxCells);
    if (!room || room.cells < 20) return;
    if (area) {
      readings.push({ k: Math.sqrt(area / (room.cells * cell * cell)), i, kind: "area" });
    } else if (dim) {
      // which side it measures is not known: one reading for each
      readings.push({ k: dim / ((room.maxU - room.minU + 1) * cell), i, kind: "dim" });
      readings.push({ k: dim / ((room.maxV - room.minV + 1) * cell), i, kind: "dim" });
    } else {
      const ext = [(room.maxU - room.minU + 1) * cell, (room.maxV - room.minV + 1) * cell].sort((p, q) => p - q);
      for (const ca of size[0]) {
        for (const cb of size[1]) {
          const cm = [ca.cm, cb.cm].sort((p, q) => p - q);
          const k0 = cm[0] / ext[0], k1 = cm[1] / ext[1];
          if (Math.abs(k0 / k1 - 1) < 0.06) readings.push({ k: (k0 + k1) / 2, i, kind: "size" });
        }
      }
    }
  });
  if (!readings.length) return null;
  // bare sizes are rounded and each gives two readings, one of them wrong:
  // they agree within 4% and count only from three labels on
  let best = null;
  for (const r of readings) {
    const agree = readings.filter((q) => Math.abs(q.k / r.k - 1) <= (q.kind === "dim" || r.kind === "dim" ? 0.04 : 0.03));
    const labels = new Set(agree.map((q) => q.i)).size;
    const firm = agree.some((q) => q.kind !== "dim");
    if (!firm && labels < 3) continue;
    if (!best || labels > best.labels) best = { labels, agree, firm };
  }
  if (!best) return null;
  const ks = best.agree.map((q) => q.k).sort((p, q) => p - q);
  return { cmPerUnit: ks[Math.floor(ks.length / 2)], support: best.labels, source: "room-labels", ...(best.firm ? {} : { sizesOnly: true }) };
}

/**
 * The best-supported room-label scale over several recognition runs (each
 * { r: { walls (thickness cm), cmPerUnit } }): rooms close on whichever run
 * found the partitions, whatever scale it was run at.
 */
export function runsRoomScale(texts, runs, axis = 0) {
  let best = null;
  for (const { r } of runs) {
    if (!r || !r.walls.length) continue;
    const unitWalls = r.walls.map((w) => ({ a: w.a, b: w.b, thickness: w.thickness / r.cmPerUnit }));
    const s = roomLabelScale(texts, unitWalls, axis);
    if (s && (!best || s.support > best.support)) best = s;
  }
  return best;
}

// Bare inside sizes also work in rooms open to a corridor. Cast along the
// label baseline to the nearest opposing band faces. Demand wall thickness
// behind both faces, agreement across rooms and two measurement directions.
export function bandLabelScale(texts, faces) {
  if (!faces.length || texts.length < 5) return null;
  const readings = [];
  for (const t of texts) {
    const cm = parseRoomDim(t.str);
    if (!cm) continue;
    const u = Math.cos(t.angle || 0), v = Math.sin(t.angle || 0);
    const x = t.x + u * t.width / 2 + v * t.size * 0.35;
    const y = t.y + v * t.width / 2 - u * t.size * 0.35;
    const left = [], right = [];
    for (const l of faces) {
      const cos = u * l.n.x + v * l.n.y;
      if (Math.abs(cos) < 0.999) continue;
      const d = (l.c - x * l.n.x - y * l.n.y) / cos;
      const along = (x + d * u) * l.u.x + (y + d * v) * l.u.y;
      if (along >= l.t0 && along <= l.t1) (d < 0 ? left : right).push(Math.abs(d));
    }
    if (left.length < 2 || right.length < 2) continue;
    left.sort((a, b) => a - b);
    right.sort((a, b) => a - b);
    const k = cm / (left[0] + right[0]);
    // a face shared by two shapes, or painted twice, counts once
    const wall = (ds) => {
      const far = ds.find(d => (d - ds[0]) * k > 0.5);
      return (far - ds[0]) * k >= 6 && (far - ds[0]) * k <= 60;
    };
    if (wall(left) && wall(right)) readings.push({ k, u, v, cm });
  }
  let best = [];
  for (const r of readings) {
    const group = readings.filter(p => Math.abs(p.k / r.k - 1) <= 0.04);
    if (group.length <= best.length || !group.some(p => Math.abs(p.u * r.u + p.v * r.v) < 0.1)) continue;
    if (new Set(group.map(p => p.cm)).size >= 3) best = group;
  }
  if (best.length < 5) return null;
  best.sort((a, b) => a.k - b.k);
  return { cmPerUnit: best[Math.floor(best.length / 2)].k, source: "room-labels", support: best.length, confidence: 0.9, sizesOnly: true };
}
