/* Cabinets under a sloped ceiling. `sp.slope = {side, low, run}`: the ceiling
   is `low` cm above the cabinet's base at its left, right or back edge and
   climbs to the cabinet's full height over `run` cm. The layout pass builds the
   square cabinet and hands it here; every board is then cut to the slope, a
   sloping top is added and whatever cannot be cut (a drawer box, an appliance)
   is reported instead of silently poking through. Pure geometry. */
import { clipHalf, boundsUV, prism, topAt } from "./shapes.js";

export const SLOPE_SIDES = ["left", "right", "back"];

/* Why this cabinet cannot follow a slope, or null. */
export function slopeBlocked(sp) {
  if (sp.corner === "diag") return "corner";
  if (sp.carcass === "float") return "float";
  if (sp.top > 0) return "worktop";
  return null;
}
export function cleanSlope(slope, w, h, d) {
  if (!slope || !SLOPE_SIDES.includes(slope.side)) return null;
  const low = Number(slope.low), run = Number(slope.run);
  if (!(low >= 0) || !(run > 0) || !(low < h - 0.5)) return null;
  return { side: slope.side, low, run };
}

/* The slope as functions of the cabinet's own coordinates. */
export function slopeOf(sp, w, h, d) {
  const s = slopeBlocked(sp) ? null : cleanSlope(sp.slope, w, h, d);
  if (!s) return null;
  const m = (h - s.low) / s.run, cos = 1 / Math.hypot(1, m), t = sp.panel,
    q = (x, z) => (s.side === "left" ? x + w / 2 : s.side === "right" ? w / 2 - x : z + d / 2),
    at = (v) => Math.min(h, s.low + m * Math.max(0, v));
  return {
    ...s, m, cos, h, w, d, t,
    angle: (Math.atan(m) * 180) / Math.PI,
    axis: s.side === "back" ? "x" : "z", // the slope's cross-section is seen along this
    tv: t / cos, // the sloping board's thickness, measured plumb
    q, at,
    top: (x, z) => at(q(x, z)),
  };
}
// does the ceiling cut this rectangle of the front at all?
export function slopeCuts(sl, x0, x1, y1, z) {
  return Math.min(sl.top(x0, z), sl.top(x1, z)) < y1 - 0.01;
}

const HORIZONTAL = { bottom: 1, shelf: 1, fixedShelf: 1 };
const CUT_OUTER = { side: 1, back: 1, plinth: 1, endPanel: 1 };
const CUT_FRONT = { door: 1, doorPanel: 1, batten: 1, glazing: 1, drawerFront: 1, filler: 1 };
const CUT_INNER = { divider: 1, tvPanel: 1 };
const SOFT = { garment: 1, led: 1, handle: 1, hinge: 1, leg: 1, track: 1, grommet: 1 };

function clipLine(sl, off) {
  // side slope: u = x; back slope: u = z. Returns [a, b, c] of a*u + v <= c
  const s = sl.side === "right" ? 1 : -1, half = sl.side === "back" ? sl.d / 2 : sl.w / 2;
  return [s * sl.m, 1, sl.low + sl.m * half - off];
}
function boxProfile(p, sl) {
  const [u0, u1] = sl.side === "back" ? [p.z0, p.z1] : [p.x0, p.x1];
  return [{ u: u0, v: p.y0 }, { u: u1, v: p.y0 }, { u: u1, v: p.y1 }, { u: u0, v: p.y1 }];
}

/* One box against the slope lowered by `off`: the same box when it is clear,
   null when nothing is left, else a prism. */
function cutBox(p, sl, off) {
  const [a, b, c] = clipLine(sl, off), pts = clipHalf(boxProfile(p, sl), a, b, c);
  if (pts.length < 3) return null;
  const before = boxProfile(p, sl);
  if (pts.length === 4 && pts.every((q, i) => Math.abs(q.u - before[i].u) < 1e-6 && Math.abs(q.v - before[i].v) < 1e-6)) return p;
  const across = sl.side === "back" ? "z" : "x", // the direction the slope runs in
    dims = { x: p.x1 - p.x0, y: p.y1 - p.y0, z: p.z1 - p.z0 },
    thin = dims.x <= dims.y && dims.x <= dims.z ? "x" : dims.z <= dims.y ? "z" : "y",
    bounds = boundsUV(pts), extra = {};
  if (thin === across) {
    // the slope runs through the board's thickness: a bevelled end, not an outline
    const wide = sl.axis === "x" ? dims.x : dims.z, tall = bounds.v1 - bounds.v0;
    extra.board = { l: Math.max(tall, wide), w: Math.min(tall, wide), t: dims[thin], gl: tall, gw: wide };
    extra.bevel = Math.round(sl.angle * 10) / 10;
  }
  return prism(p, sl.axis, pts, extra);
}

/* A level board is not cut to a point: it stops where its upper face meets the
   underside of the slope. */
function trimLevel(p, sl) {
  const need = p.y1 + sl.tv, qMin = (need - sl.low) / sl.m, o = { ...p };
  if (need > sl.h + 1e-6 && qMin > sl.run) return p; // above the knee, under the flat top
  if (sl.side === "left") o.x0 = Math.max(p.x0, qMin - sl.w / 2);
  else if (sl.side === "right") o.x1 = Math.min(p.x1, sl.w / 2 - qMin);
  else o.z0 = Math.max(p.z0, qMin - sl.d / 2);
  if (o.x1 - o.x0 < 2 || o.z1 - o.z0 < 2) return null;
  return o.x0 === p.x0 && o.x1 === p.x1 && o.z0 === p.z0 ? p : { ...o, slopeShort: true };
}

function slopedTop(p, sl) {
  const back = sl.side === "back", q0 = sl.q(sl.side === "right" ? p.x1 : p.x0, p.z0),
    q1 = sl.q(sl.side === "right" ? p.x0 : p.x1, p.z1), knee = Math.min(q1, sl.run), out = [];
  if (knee - q0 < 0.5) return [p];
  const pos = (q) => (sl.side === "left" ? q - sl.w / 2 : sl.side === "right" ? sl.w / 2 - q : q - sl.d / 2),
    pts = [[q0, sl.at(q0) - sl.tv], [knee, sl.at(knee) - sl.tv], [knee, sl.at(knee)], [q0, sl.at(q0)]].map(([q, v]) => ({ u: pos(q), v }));
  // two plumb-cut ends: the blank has to be longer than the slope by the bevel
  const length = (knee - q0) / sl.cos + sl.t * sl.m, wide = back ? p.x1 - p.x0 : p.z1 - p.z0;
  out.push(prism(p, sl.axis, pts, {
    board: { l: Math.max(length, wide), w: Math.min(length, wide), t: sl.t, gl: length, gw: wide },
    bevel: Math.round(sl.angle * 10) / 10, sloped: true,
  }));
  if (q1 - knee > 0.5) {
    const flat = { ...p };
    if (sl.side === "left") flat.x0 = pos(knee);
    else if (sl.side === "right") flat.x1 = pos(knee);
    else flat.z0 = pos(knee);
    out.push(flat);
  }
  return out;
}

/* Which compartment a shelf or a hanging rail serves, kept beside the parts so
   the parts themselves stay as they were. `at` is the part's index. */
export function noteFitting(L, kind, cell, at, i) {
  if (L.slope) (L.fittings ||= []).push({ kind, cell, at, i });
}
/* After the cut: a shelf that is gone needs no pins, one that lost an end has
   pins at the other end only, and a rail is as long as what is left of it. */
function settleFittings(L, before, result) {
  const cells = new Set();
  for (const f of L.fittings || []) {
    const was = before[f.at], now = result.get(was), cell = f.cell;
    if (!cells.has(cell)) { cells.add(cell); cell.shelfCuts = {}; cell.railCm = 0; if (cell.rails) cell.rails = 0; }
    if (f.kind === "rail") { if (now) { cell.rails = (cell.rails || 0) + 1; cell.railCm += now.hgt + 1; } continue; }
    if (now !== was) cell.shelfCuts[f.i] = now ? { left: now.x0 <= was.x0 + 0.05, right: now.x1 >= was.x1 - 0.05, back: Math.max(0, now.z0 - was.z0) } : null;
  }
}

export function applySlope(L, hingeCountFor) {
  const sl = L.slope;
  if (!sl) return L;
  const conflicts = (L.slopeConflicts = []), shortShelves = (L.slopeShelves = []), next = [], gap = L.sp.gap;
  const colOf = (x) => { const i = L.cols.findIndex((c) => x >= c.x0 - 0.5 && x <= c.x1 + 0.5); return i < 0 ? 0 : i; };
  const mid = (p) => (p.x != null ? p.x : (p.x0 + p.x1) / 2);
  const clash = (p) => {
    const kind = p.role === "drawerBox" || p.role === "drawerBottom" || p.role === "drawerFront" ? "drawer" : p.role.startsWith("appl") ? "appliance" : p.role.startsWith("tv") ? "tv" : p.role.startsWith("safe") ? "safe" : p.role;
    const col = colOf(mid(p));
    if (!conflicts.some((c) => c.kind === kind && c.col === col)) conflicts.push({ kind, col });
  };
  const result = new Map(), keep = (was, now) => { result.set(was, now); next.push(now); };
  for (const p of L.parts) {
    if (p.k === "cyl" || p.k === "sph") {
      if (p.role === "hinge" || p.role === "leg") { next.push(p); continue; }
      const roof = (x) => sl.top(x, p.z) - sl.tv - (p.r || 1);
      if (p.role === "rail" && p.rz) {
        // a hanging rail stops at the slope, as long as a useful length remains
        let a = p.x - p.hgt / 2, b = p.x + p.hgt / 2;
        const qMin = (p.y + p.r + sl.tv - sl.low) / sl.m;
        if (sl.side === "left") a = Math.max(a, qMin - sl.w / 2);
        else if (sl.side === "right") b = Math.min(b, sl.w / 2 - qMin);
        else if (roof(p.x) < p.y) b = a;
        if (b - a < 25) { clash(p); continue; }
        if (b - a < p.hgt - 0.01) { keep(p, { ...p, x: (a + b) / 2, hgt: b - a, slopeShort: true }); continue; }
      } else if (p.role !== "handle" && Math.min(roof(p.x - (p.r || 0)), roof(p.x + (p.r || 0))) < p.y) {
        if (!SOFT[p.role]) clash(p);
        continue;
      }
      keep(p, p);
      continue;
    }
    if (p.scribe && p.axis === sl.axis) {
      const [a, b, c] = clipLine(sl, gap), pts = clipHalf(p.pts, a, b, c);
      if (pts.length > 2) next.push(prism(p, p.axis, pts, { outline: true }));
      continue;
    }
    if (p.k !== "box") { next.push(p); continue; }
    if (p.role === "top") { next.push(...slopedTop(p, sl)); continue; }
    if (HORIZONTAL[p.role]) {
      const cut = trimLevel(p, sl);
      if (cut) keep(p, cut);
      if (cut !== p && p.role !== "bottom") shortShelves.push({ col: colOf(mid(p)), y: p.y0, gone: !cut });
      continue;
    }
    if (CUT_FRONT[p.role]) {
      if (sl.side === "back") {
        const y1 = Math.min(p.y1, sl.top(0, p.z0) - gap);
        if (y1 - p.y0 > 1) next.push(y1 < p.y1 ? { ...p, y1 } : p);
      } else {
        const cut = cutBox(p, sl, gap);
        if (cut) next.push(cut);
      }
      continue;
    }
    if (p.role === "back" && sl.side === "back") {
      const y1 = Math.min(p.y1, sl.low);
      if (y1 - p.y0 > 1) next.push(y1 < p.y1 ? { ...p, y1 } : p);
      continue;
    }
    if (CUT_OUTER[p.role] || CUT_INNER[p.role]) {
      const cut = cutBox(p, sl, CUT_OUTER[p.role] ? 0 : sl.tv);
      if (cut) next.push(cut);
      continue;
    }
    const cut = cutBox(p, sl, sl.tv);
    if (cut === p) { next.push(p); continue; }
    if (!SOFT[p.role]) clash(p);
    if (cut && p.role !== "garment" && p.role !== "led") next.push(cut);
  }
  settleFittings(L, L.parts, result);
  L.parts = next;
  refitFronts(L, sl, gap, hingeCountFor);
  return L;
}

/* A cut leaf hangs on what is left of its hinge edge: the cups are spread over
   that height again, and the leaf's own rectangle becomes its bounds. */
function refitFronts(L, sl, gap, hingeCountFor) {
  L.slopeDoors = [];
  for (const f of L.fronts || []) {
    const face = L.parts.find((p) => p.unit === f.unit && p.role === f.role && (p.k === "poly" || p.k === "box")),
      cups = L.parts.filter((p) => p.role === "hinge" && p.unit === f.unit);
    const hung = cups[0] && L.cols.find((c) => cups[0].x >= c.x0 - 1 && cups[0].x <= c.x1 + 1);
    if (!face) { L.parts = L.parts.filter((p) => p.unit !== f.unit); f.gone = true; if (hung?.hinges) hung.hinges -= cups.length; continue; }
    const cutLeaf = face.k === "poly";
    if (!cutLeaf && Math.abs(face.y1 - f.y1) < 1e-6) continue;
    f.y1 = face.k === "poly" ? boundsUV(face.pts).v1 : Math.max(...L.parts.filter((p) => p.unit === f.unit && p.role === f.role && p.k === "box").map((p) => p.y1));
    f.pts = cutLeaf ? face.pts.map((q) => ({ ...q })) : undefined;
    if (!cups.length) continue;
    const left = cups[0].x < (f.x0 + f.x1) / 2, edge = cutLeaf ? topAt(face, left ? f.x0 : f.x1) : f.y1, rh = edge - f.y0;
    if (cutLeaf) {
      const other = topAt(face, left ? f.x1 : f.x0);
      L.slopeDoors.push({ col: L.cols.findIndex((c) => (f.x0 + f.x1) / 2 >= c.x0 && (f.x0 + f.x1) / 2 <= c.x1), key: f.key, left, lowHinge: edge < other - 1, edge: rh });
    }
    const n = Math.max(2, Math.min(cups.length, hingeCountFor ? hingeCountFor(rh) : cups.length)), seed = cups[0];
    L.parts = L.parts.filter((p) => !cups.includes(p));
    if (rh < 24) { if (hung?.hinges) hung.hinges -= cups.length; continue; } // no room for two hinges: reported by the checks
    for (let k = 0; k < n; k++) L.parts.push({ ...seed, y: f.y0 + 8 + ((rh - 16) * k) / (n - 1) });
    if (hung?.hinges) hung.hinges += n - cups.length;
  }
  const gone = new Set((L.fronts || []).filter((f) => f.gone).map((f) => f.unit));
  L.fronts = (L.fronts || []).filter((f) => !f.gone);
  if (gone.size && L.handleMounts) L.handleMounts = L.handleMounts.filter((m) => !gone.has(m.unit));
}

/* What a joiner would say about this design, as {code, level, col, ...}. */
export function slopeFindings(L) {
  const sl = L.slope, out = [];
  if (!sl) {
    const why = L.sp.slope && slopeBlocked(L.sp);
    if (why) out.push({ code: "blocked_" + why, level: "warn" });
    else if (L.sp.slope) out.push({ code: "badSlope", level: "warn" });
    return out;
  }
  for (const c of L.slopeConflicts || []) out.push({ code: "clash", level: "err", kind: c.kind, col: c.col });
  for (const d of L.slopeDoors || []) {
    if (d.edge < 24) out.push({ code: "hingeRoom", level: "err", col: d.col });
    else if (d.lowHinge) out.push({ code: "swing", level: "err", col: d.col });
  }
  const cols = new Set((L.slopeShelves || []).filter((s) => !s.gone && sl.side !== "back").map((s) => s.col));
  cols.forEach((col) => out.push({ code: "shelfEnd", level: "info", col }));
  L.cols.forEach((c, i) => {
    const type = c.ref?.door?.t, z = L.zc;
    if ((type === "sliding" || type === "lift" || type === "folding") && sl.side !== "back" && slopeCuts(sl, c.x0, c.x1, L.h - 0.5, z)) out.push({ code: "doorType", level: "err", col: i });
  });
  if (L.sp.front !== "flat" && (L.slopeDoors || []).length) out.push({ code: "slab", level: "info" });
  return out;
}
