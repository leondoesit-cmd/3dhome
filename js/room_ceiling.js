import { inRoom, roomBoundaries } from "./geometry/room_boundary.js";
/* The ceiling design of a room (S.roomMeta[key].ceiling): a finished flat
   ceiling, a dropped tray round the walls or a dropped raft in the middle, a
   cove (either of the two with a hidden LED strip), wooden slats, or beams.
   Geometry and the cove's light as plain arrays, no three.js here;
   js/view3d/room_finishes3d.js builds the meshes and the lights.

   Heights are measured down from the room's ceiling (room.ceilH), lengths in
   cm. The structural ceiling slab stays where it is. */
import { S, WALL_H } from "./state.js";
import { detectRooms, pointInPoly } from "./geometry.js";
import { polygonCells, polygonDifferenceArea } from "./polygon_area.js";
import { newBuffer, pushQuad, roomInnerOutline, sweepRun } from "./room_finishes.js";

export const CEILING_TYPES = Object.freeze(["flat", "tray", "cove", "slats", "beams"]);
export const LED_COLORS = Object.freeze({ 2700: 0xffa757, 3000: 0xffb16e, 4000: 0xffd1a3, 6500: 0xfff9fd });
/* 600 lm per metre of strip. Half of it leaves the cove: the rest is lost on
   the shelf, behind the lip and in the ceiling paint. */
export const COVE_LAMP = Object.freeze({ lumens: 600, ratedLength: 100, color: LED_COLORS[3000], dist: 500 });
export const COVE_YIELD = 0.5;
/* Every live light costs every lit pixel: a room's cove gets a few, and all the
   coves of a storey together stay within MAX_STOREY_COVE_LIGHTS (one each at
   the least). The flux is shared out, so fewer lights are not a dimmer room. */
export const MAX_COVE_LIGHTS = 4, MAX_STOREY_COVE_LIGHTS = 12;
const  BOARD = 2, PANEL_GAP = 0.3;

const DEFAULTS = {
  flat: {},
  tray: { drop: 12, margin: 45 },
  cove: { drop: 18, margin: 35 },
  slats: { margin: 0, width: 4, gap: 3, depth: 4, tex: "mat:veneer_oak", back: 0x2c2926 },
  beams: { width: 14, depth: 18, gap: 100, tex: "mat:oak_natural" },
};
const RANGES = { drop: [4, 100], margin: [0, 300], width: [1, 60], gap: [0.5, 500], depth: [1, 80] };

export function ceilingOf(meta) {
  const src = meta?.ceiling;
  if (!src || !CEILING_TYPES.includes(src.type)) return null;
  const base = DEFAULTS[src.type], out = { type: src.type };
  for (const key in RANGES) {
    const n = src[key] == null || src[key] === "" ? NaN : Number(src[key]);
    if (base[key] != null) out[key] = Math.max(RANGES[key][0], Math.min(RANGES[key][1], Number.isFinite(n) ? n : base[key]));
  }
  out.color = Number.isInteger(src.color) ? src.color : null;
  // null is a choice (paint); only a design never given a finish takes the default
  out.tex = src.tex === undefined && out.color == null ? base.tex || null : src.tex || null;
  out.scale = Number(src.scale) > 0 ? Math.min(1000, Number(src.scale)) : null;
  if (out.type === "tray" || out.type === "cove") out.place = src.place === "centre" ? "centre" : "perimeter";
  if (out.type === "slats" || out.type === "beams") out.dir = src.dir === "across" ? "across" : "along";
  if (out.type === "slats") out.back = src.back === null ? null : Number.isInteger(src.back) ? src.back : base.back;
  if (out.type === "cove") out.led = {
    on: src.led?.on !== false,
    color: Number.isInteger(src.led?.color) ? src.led.color : COVE_LAMP.color,
    level: Math.max(0, Math.min(2, Number.isFinite(src.led?.level) ? src.led.level : 1)),
  };
  return out;
}

/* A tray or cove as it is really built: a low room takes less of a drop, a
   narrow one less of a margin, and round the walls it needs some width. */
function trayOf(room, spec) {
  const H = room.ceilH || WALL_H, edge = insetOutline(roomInnerOutline(room), spec.margin);
  return { edge, drop: Math.min(spec.drop, H - 150 > 4 ? H - 150 : 4), built: spec.place === "centre" || edge.d > 4 };
}

/* How far below the slab the ceiling meets the walls: where a cornice goes. */
export function ceilingEdgeDrop(meta, room) {
  const c = ceilingOf(meta);
  if (!c) return 0;
  if ((c.type === "tray" || c.type === "cove") && c.place === "perimeter") { const tray = trayOf(room, c); return tray.built ? tray.drop : 0; }
  return c.type === "slats" && c.margin < 1 ? c.depth : 0;
}

/* ---- outlines ---- */
const area2 = pts => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p.x * q.z - q.x * p.z; }, 0);
export const outlineArea = pts => Math.abs(area2(pts)) / 2;

/* The outline as a closed run: every corner with its mitre vector. */
export function outlineRun(pts) {
  const n = pts.length, normals = pts.map((p, i) => {
    const q = pts[(i + 1) % n], l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return [-(q.z - p.z) / l, (q.x - p.x) / l];
  });
  return pts.map((p, i) => {
    const a = normals[(i + n - 1) % n], b = normals[i], det = a[0] * b[1] - a[1] * b[0];
    if (Math.abs(det) < 0.01) return { ...p, mx: b[0], mz: b[1] };
    return { ...p, mx: (b[1] - a[1]) / det, mz: (a[0] - b[0]) / det };
  });
}

function insetOnce(run, d) {
  const out = run.map(p => ({ x: p.x + p.mx * d, z: p.z + p.mz * d })), n = run.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if ((run[j].x - run[i].x) * (out[j].x - out[i].x) + (run[j].z - run[i].z) * (out[j].z - out[i].z) <= 0) return null;
  }
  return area2(out) > 100 && !crossesItself(out) ? out : null;
}
/* Do two sides that are not neighbours meet? The offsets of a narrow neck do. */
function crossesItself(pts) {
  const n = pts.length, box = pts.map((p, i) => { const q = pts[(i + 1) % n]; return [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.z, q.z), Math.max(p.z, q.z)]; });
  const turn = (a, b, c) => { const v = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x); return Math.abs(v) < 1e-6 ? 0 : Math.sign(v); };
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const s = box[i], t = box[j];
    if (s[0] > t[1] + 1e-6 || t[0] > s[1] + 1e-6 || s[2] > t[3] + 1e-6 || t[2] > s[3] + 1e-6) continue;
    const a = pts[i], b = pts[i + 1], c = pts[j], d = pts[(j + 1) % n];
    if (turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0) return true;
  }
  return false;
}
/* Pull an outline in by d, or as far as the room lets it: {pts, d}. */
export function insetOutline(pts, d) {
  const run = outlineRun(pts);
  let out = insetOnce(run, d);
  if (out || d <= 0) return { pts: out || pts, d: out ? d : 0 };
  let lo = 0, hi = d;
  for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (insetOnce(run, mid)) lo = mid; else hi = mid; }
  lo *= 0.9; // leave an opening, not a slit
  return { pts: insetOnce(run, lo) || pts, d: lo };
}

/* Parallel strips across an outline: [{u0, u1, v0, v1}] in a frame turned by
   `angle`. A strip keeps only the length on which its full width is inside. */
export function stripsInOutline(pts, angle, width, pitch, count, start) {
  const c = Math.cos(angle), s = Math.sin(angle), local = pts.map(p => ({ u: p.x * c + p.z * s, v: -p.x * s + p.z * c }));
  const crossings = v => {
    const us = [];
    local.forEach((p, i) => {
      const q = local[(i + 1) % local.length];
      if ((p.v <= v) !== (q.v <= v)) us.push(p.u + (q.u - p.u) * (v - p.v) / (q.v - p.v));
    });
    us.sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i + 1 < us.length; i += 2) out.push([us[i], us[i + 1]]);
    return out;
  };
  const out = [];
  for (let k = 0; k < count; k++) {
    const v0 = start + k * pitch, v1 = v0 + width;
    let spans = crossings(v0 + 0.01);
    for (const v of [(v0 + v1) / 2, v1 - 0.01]) {
      const other = crossings(v);
      spans = spans.flatMap(a => other.map(b => [Math.max(a[0], b[0]), Math.min(a[1], b[1])])).filter(r => r[1] - r[0] > 2);
    }
    spans.forEach(([u0, u1]) => out.push({ u0, u1, v0, v1 }));
  }
  return out;
}

function longestEdgeAngle(pts) {
  let best = 0, angle = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], l = Math.hypot(q.x - p.x, q.z - p.z);
    if (l > best + 0.5) { best = l; angle = Math.atan2(q.z - p.z, q.x - p.x); }
  });
  return angle;
}

function stripBoxes(buf, strips, angle, y0, y1) {
  const c = Math.cos(angle), s = Math.sin(angle), P = (u, y, v) => [u * c - v * s, y, u * s + v * c];
  const side = [-s, 0, c], end = [c, 0, s], neg = n => n.map(x => -x);
  strips.forEach(({ u0, u1, v0, v1 }, i) => {
    // every board takes another part of the grain
    const w = v1 - v0, h = y1 - y0, a = u0 + i * 37, b = u1 + i * 37, v = i * 53;
    // the grain of the wood finishes runs up the picture (v)
    pushQuad(buf, P(u0, y0, v0), P(u1, y0, v0), P(u1, y0, v1), P(u0, y0, v1), [0, -1, 0], [0, -1, 0], [[v, a], [v, b], [v + w, b], [v + w, a]]);
    pushQuad(buf, P(u0, y0, v0), P(u1, y0, v0), P(u1, y1, v0), P(u0, y1, v0), neg(side), neg(side), [[v, a], [v, b], [v - h, b], [v - h, a]]);
    pushQuad(buf, P(u0, y0, v1), P(u1, y0, v1), P(u1, y1, v1), P(u0, y1, v1), side, side, [[v + w, a], [v + w, b], [v + w + h, b], [v + w + h, a]]);
    for (const [u, n] of [[u0, neg(end)], [u1, end]])
      pushQuad(buf, P(u, y0, v0), P(u, y0, v1), P(u, y1, v1), P(u, y1, v0), n, n, [[v, 0], [v + w, 0], [v + w, h], [v, h]]);
  });
}

function flatPolygon(buf, pts, y, triangulate) {
  triangulate(pts).forEach(t => {
    let [a, b, c] = t.map(i => pts[i]);
    if ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x) < 0) [b, c] = [c, b];
    // counter-clockwise in (x, z) faces down
    for (const p of [a, b, c]) { buf.pos.push(p.x, y, p.z); buf.nrm.push(0, -1, 0); buf.uv.push(p.x, p.z); }
  });
}

/* Points spread evenly over an area, for the few lights that stand for it. */
export function spreadPoints(pts, count, inside = () => true) {
  const xs = pts.map(p => p.x), zs = pts.map(p => p.z), x0 = Math.min(...xs), z0 = Math.min(...zs);
  const w = Math.max(...xs) - x0, d = Math.max(...zs) - z0, step = Math.max(8, Math.sqrt(w * d / 500)), cells = [];
  for (let x = x0 + step / 2; x < x0 + w; x += step) for (let z = z0 + step / 2; z < z0 + d; z += step)
    if (pointInPoly(x, z, pts) && inside(x, z)) cells.push({ x, z });
  if (!cells.length) return [];
  const dist = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2, heads = [cells[0]];
  while (heads.length < Math.min(count, cells.length))
    heads.push(cells.reduce((best, c) => { const m = Math.min(...heads.map(h => dist(h, c))); return m > best.m ? { m, c } : best; }, { m: -1, c: cells[0] }).c);
  for (let pass = 0; pass < 12; pass++) {
    const sums = heads.map(() => [0, 0, 0]);
    cells.forEach(c => { let k = 0; heads.forEach((h, i) => { if (dist(h, c) < dist(heads[k], c)) k = i; }); sums[k][0] += c.x; sums[k][1] += c.z; sums[k][2]++; });
    sums.forEach((s, i) => { if (s[2]) heads[i] = { x: s[0] / s[2], z: s[1] / s[2] }; });
  }
  // a mean can fall outside an L or a ring: stand on the nearest cell instead
  return heads.map(h => pointInPoly(h.x, h.z, pts) && inside(h.x, h.z) ? h : cells.reduce((a, b) => dist(b, h) < dist(a, h) ? b : a));
}

export function distanceToLoop(x, z, loop) {
  let best = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length], dx = q.x - p.x, dz = q.z - p.z;
    const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - p.x - t * dx, z - p.z - t * dz));
  }
  return best;
}
/* Light of a long strip on the ceiling above it, relative to right over it. */
export const coveFalloff = (distance, height) => 1 / (1 + (distance / height) ** 2);

/* Where the slats or beams of a design run: {zone, angle, strips}. */
function boardsOf(inner, spec) {
  const slats = spec.type === "slats", zone = slats ? insetOutline(inner, spec.margin).pts : inner;
  const angle = longestEdgeAngle(zone) + (spec.dir === "across" ? Math.PI / 2 : 0);
  const vs = zone.map(p => -p.x * Math.sin(angle) + p.z * Math.cos(angle)), v0 = Math.min(...vs), W = Math.max(...vs) - v0;
  let count, pitch, start;
  if (slats) {
    pitch = Math.max(spec.width + spec.gap, W / 400);
    count = Math.max(1, Math.floor((W + spec.gap) / pitch));
    start = v0 + (W - (count - 1) * pitch - spec.width) / 2;
  } else {
    // equal bays, wall to wall, as near the asked spacing as the room allows
    count = Math.max(1, Math.min(60, Math.round((W - spec.width) / (spec.gap + spec.width))));
    pitch = W / (count + 1);
    start = v0 + pitch - spec.width / 2;
  }
  return { zone, angle, strips: stripsInOutline(zone, angle, spec.width, pitch, count, start) };
}

/* Everything the design adds to a room:
   parts: [{role, tex, color, scale, buf}], cove: {panel, hole, loop, height,
   y, strip, length, lights} when it has a lit strip. */
export function ceilingGeometry(room, spec, triangulate) {
  const H = room.ceilH || WALL_H, inner = roomInnerOutline(room), parts = [];
  if (!spec || inner.length < 3 || !(area2(inner) > 100)) return { parts, cove: null };
  const add = (role, look) => { const part = { role, tex: null, color: null, scale: null, ...look, buf: newBuffer() }; parts.push(part); return part.buf; };
  const own = { tex: spec.tex, color: spec.color, scale: spec.scale };
  let cove = null;
  if (spec.type === "flat") {
    if (spec.tex || spec.color != null) flatPolygon(add("panel", own), inner, H - PANEL_GAP, triangulate);
  } else if (spec.type === "tray" || spec.type === "cove") {
    const lit = spec.type === "cove", { drop, edge, built } = trayOf(room, spec), m = edge.d;
    const buf = add("drop", own);
    if (spec.place === "perimeter") {
      const lip = Math.max(BOARD + 1, drop * 0.5), run = outlineRun(inner);
      const path = !lit ? [[0, -drop], [m, -drop], [m, 0]]
        : [[0, -drop], [m, -drop], [m, lip - drop], [m - BOARD, lip - drop], [m - BOARD, BOARD - drop], [0, BOARD - drop]];
      if (built) sweepRun(buf, run, path.map(([d, y]) => ({ d, y })), H, { closed: true });
      if (lit && m > 8) cove = { panel: inner, hole: null, loop: insetOutline(inner, m - 6).pts, height: drop - BOARD - 1 };
    } else {
      const outline = outlineRun(edge.pts), th = lit ? Math.min(6, drop * 0.4) : drop;
      sweepRun(buf, outline, [{ d: 0, y: th - drop }, { d: 0, y: -drop }], H, { closed: true });
      flatPolygon(buf, edge.pts, H - drop, triangulate);
      if (lit) {
        const core = insetOutline(edge.pts, 25), seat = insetOutline(edge.pts, 10);
        sweepRun(buf, outlineRun(core.pts), [{ d: 0, y: 0 }, { d: 0, y: th - drop }], H, { closed: true });
        sweepRun(buf, outline, [{ d: core.d, y: th - drop }, { d: 0, y: th - drop }], H, { closed: true });
        cove = { panel: inner, hole: core.pts, loop: seat.pts, height: drop - th - 1 };
      }
    }
  } else {
    const slats = spec.type === "slats", { zone, angle, strips } = boardsOf(inner, spec);
    if (slats && spec.back != null) flatPolygon(add("back", { color: spec.back }), zone, H - PANEL_GAP, triangulate);
    const buf = add(spec.type, own);
    stripBoxes(buf, strips, angle, H - spec.depth, H - (slats ? PANEL_GAP : 0));
    parts.at(-1).count = strips.length;
    parts.at(-1).cover = outlineArea(zone);
    parts.at(-1).length = strips.reduce((s, r) => s + r.u1 - r.u0, 0);
  }
  const holes = ceilingHoles(room);
  if (holes.length) {
    for (const part of parts) {
      part.buf = clipCeilingBuffer(part.buf, holes);
      if (part.length != null) {
        part.length = bufferArea(part.buf, y => y < -0.7) / spec.width;
        part.cover = polygonDifferenceArea([boardsOf(inner, spec).zone], holes);
      }
    }
  }
  if (cove) {
    cove.holes = holes;
    finishCove(cove, H);
    if (!cove.lights.length || !cove.length || !cove.area) cove = null;
  }
  return { parts, cove };
}

/* The strip itself, and the lights that stand for the lit ceiling: it is the
   ceiling over the cove that lights the room, a wide soft source facing down. */
function finishCove(cove, H) {
  const { panel, hole, loop } = cove, run = outlineRun(loop);
  cove.y = H - PANEL_GAP;
  cove.length = loop.reduce((s, p, i) => { const q = loop[(i + 1) % loop.length]; return s + Math.hypot(q.x - p.x, q.z - p.z); }, 0);
  cove.strip = newBuffer();
  sweepRun(cove.strip, run, [{ d: 0.6, y: 0 }, { d: 0.6, y: 0.5 }, { d: -0.6, y: 0.5 }, { d: -0.6, y: 0 }], H - cove.height, { closed: true });
  cove.area = outlineArea(panel) - (hole ? outlineArea(hole) : 0);
  if (cove.holes.length) {
    cove.strip = clipCeilingBuffer(cove.strip, cove.holes);
    cove.length = bufferArea(cove.strip, y => Math.abs(y) > 0.7) / 1.2;
    cove.area = polygonDifferenceArea([panel], hole ? [hole, ...cove.holes] : cove.holes);
  }
  cove.lights = coveLights(cove, hole ? MAX_COVE_LIGHTS : Math.max(1, Math.min(MAX_COVE_LIGHTS, Math.round(cove.area / 90000))));
}
function coveLights({ panel, hole, holes = [], loop, y }, count) {
  const open = (x, z) => !(hole && pointInPoly(x, z, hole)) && !holes.some(h => pointInPoly(x, z, h));
  let spots = spreadPoints(hole ? panel : loop, count, open);
  // a ring too thin for the grid: stand along the strip itself
  if (!spots.length) spots = loop.filter((_, i) => i % Math.ceil(loop.length / count) === 0);
  return spots.filter(p => !holes.length || open(p.x, p.z)).map(p => ({ x: p.x, y: y - 1.5, z: p.z }));
}
/* Take lights off the best supplied coves until the storey is within `max`. */
export function limitCoveLights(coves, max = MAX_STOREY_COVE_LIGHTS) {
  const counts = coves.map(c => c.lights.length);
  let total = counts.reduce((a, b) => a + b, 0);
  while (total > max) {
    let most = 0;
    counts.forEach((n, i) => { if (n > counts[most] || (n === counts[most] && coves[i].area < coves[most].area)) most = i; });
    if (counts[most] < 2) break;
    counts[most]--; total--;
  }
  coves.forEach((c, i) => { if (counts[i] < c.lights.length) c.lights = coveLights(c, counts[i]); });
}

/* How far the finished ceiling hangs under the slab at a point; `reach` is
   how far a fitting there spreads round it, for the beam it would run into. */
export function ceilingDropAt(room, spec, x, z, reach = 0) {
  if (!spec || spec.type === "flat" || room.holes && !inRoom(room, x, z)) return 0;
  if (spec.type === "slats") return pointInPoly(x, z, insetOutline(roomInnerOutline(room), spec.margin).pts) ? spec.depth : 0;
  if (spec.type === "beams") { // between the beams a lamp keeps to the slab
    const { angle, strips } = boardsOf(roomInnerOutline(room), spec), c = Math.cos(angle), s = Math.sin(angle), u = x * c + z * s, v = -x * s + z * c;
    return strips.some(b => u > b.u0 - reach && u < b.u1 + reach && v > b.v0 - reach && v < b.v1 + reach) ? spec.depth : 0;
  }
  const tray = trayOf(room, spec), inside = pointInPoly(x, z, tray.edge.pts);
  return tray.built && inside === (spec.place === "centre") ? tray.drop : 0;
}

/* Area of a buffer's triangles, or of those whose normal passes `facing`. */
export function bufferArea({ pos, nrm }, facing) {
  let area = 0;
  for (let i = 0; i < pos.length; i += 9) {
    if (facing && !facing(nrm[i + 1])) continue;
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2];
    const bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
    area += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
  }
  return area;
}

/* What each designed ceiling takes: [{roomKey, type, role, tex, color, area
   (cm² of finished surface; `down` faces the floor, `side` is upright, `cover`
   is the ceiling it spreads over), length, count}], and the LED strip as its
   own row with a length and its lumens. */
export function ceilingQuantities(triangulate, rooms = detectRooms()) {
  return rooms.flatMap(room => {
    const spec = ceilingOf(S.roomMeta?.[room.key]);
    if (!spec) return [];
    const { parts, cove } = ceilingGeometry(room, spec, triangulate);
    const rows = parts.map(p => ({ roomKey: room.key, type: spec.type, role: p.role, tex: p.tex, color: p.color,
      area: bufferArea(p.buf), down: bufferArea(p.buf, y => y < -0.7), side: bufferArea(p.buf, y => Math.abs(y) <= 0.7), cover: p.cover || 0, length: p.length || 0, count: p.count || 0 }));
    if (cove) rows.push({ roomKey: room.key, type: spec.type, role: "led", tex: null, color: spec.led.color, area: 0, down: 0, side: 0, cover: 0,
      length: cove.length, count: 1, lumens: cove.length / COVE_LAMP.ratedLength * COVE_LAMP.lumens });
    return rows;
  });
}

// A finish stops at the exposed wall face. The structural slab instead
// reaches the axis. Neither one is cut by a stairwell in the floor below.
function ceilingHoles(room) {
  return roomBoundaries(room).slice(1).map(loop => {
    const face = roomInnerOutline(loop);
    return face.length >= 3 ? face : loop.pts;
  });
}

// Subtract vertical prisms from all facets, including the upright sides
// of trays and beams. Split vertices retain the original texture mapping.
export function clipCeilingBuffer(buf, holes) {
  if (!holes?.length) return buf;
  const cuts = holes.flatMap(loop => polygonCells(loop, []));
  const out = newBuffer();
  function subtract(poly, cut) {
    const outside = [];
    for (let i = 0; i < cut.length; i++) {
      const a = cut[i], b = cut[(i + 1) % cut.length];
      const side = p => (b.x - a.x) * (p[2] - a.z) - (b.z - a.z) * (p[0] - a.x);
      if (poly.every(p => side(p) < 0)) return [poly, ...outside];
      const keep = [], rest = [];
      for (let j = 0; j < poly.length; j++) {
        const p = poly[j], q = poly[(j + 1) % poly.length], u = side(p), v = side(q);
        if (u <= 0) keep.push(p);
        if (u >= 0) rest.push(p);
        if (u * v < 0) {
          const hit = p.map((x, k) => x + (q[k] - x) * u / (u - v));
          keep.push(hit);
          rest.push(hit);
        }
      }
      if (keep.length >= 3 && keep.some(p => side(p) < 0)) outside.push(keep);
      if (rest.length < 3) break;
      poly = rest;
    }
    return outside;
  }
  const vertex = i => [...buf.pos.slice(i*3,i*3+3), ...buf.nrm.slice(i*3,i*3+3), ...buf.uv.slice(i*2,i*2+2)];
  for (let i = 0; i < buf.pos.length / 3; i += 3) {
    let pieces = [[vertex(i), vertex(i+1), vertex(i+2)]];
    for (const cut of cuts) pieces = pieces.flatMap(poly => subtract(poly, cut));
    for (const poly of pieces) for (let j = 2; j < poly.length; j++) {
      for (const p of [poly[0], poly[j-1], poly[j]]) {
        out.pos.push(p[0],p[1],p[2]);
        out.nrm.push(p[3],p[4],p[5]);
        out.uv.push(p[6],p[7]);
      }
    }
  }
  return out;
}
