// Vector floor-plan recognition: the primitives of a PDF page
// (pdf_primitives.js) → walls with thickness, plus doors, windows and
// passages, in sheet units with a drawing scale.
//
// Walls are found the way a drafter draws them — as two parallel faces a wall
// thickness apart — whatever the export style: filled poché polygons, plain
// line pairs, outlines with hatching; or as one stroke as wide as the wall.
// Pipeline:
//   1. segments   every straight edge of every painted path; curved spans
//                 become arcs (door swings); dashed strokes and white work are
//                 dropped
//   2. lines      near-parallel lines are snapped onto shared directions, so
//                 every later comparison of offsets happens in one frame, and
//                 collinear pieces of one pen merge
//   3. scale      dimension labels (dimensions.js); else door-swing radii;
//                 else an assumed sheet size — the weak ones are re-checked
//                 against room labels (room_scale.js) once walls exist.
//                 Ambiguous label units (mm vs cm) are decided by which
//                 reading gives plausible walls; a printed apartment area
//                 favours the reading whose footprint matches it, and gives
//                 the scale when none does (area_scale.js)
//   4. hatching   keep the fill between cut faces, discard the strokes
//   5. pairing    parallel faces 4–65 cm apart become wall centrelines; a face
//                 bounds one wall only, nothing parallel may lie between the
//                 faces, and pairs over dark fill go first. Unpaired strokes as
//                 wide as a wall are walls themselves
//   6. openings   gaps along a wall line: an arc hinged at the gap is a door,
//                 glazing lines across it a window, otherwise a passage; the
//                 wall is rejoined across the opening
//   7. junctions  wall ends snap onto the centreline they butt into
//   8. pruning    walls not connected to the main wall network (furniture,
//                 title blocks, dimension pairs) are dropped
// Steps 4–8 run twice: the pens the first pass's walls are drawn in are the
// wall pens, and the second pass only lets those be faces.

import { dimensionScale, scaleNotes } from "./dimensions.js";
import { bandLabelScale, roomLabelScale, runsRoomScale } from "./room_scale.js";
import { bandThickness, floorEdge, lightWallFills, onFloor, spanHasInk } from "./wall_tones.js";
import { statedAreas } from "./area_labels.js";
import { areaCheck, mainDrawingBox, seedScale, footprintShare } from "./area_scale.js";
import { convertCadToWalls } from "../cad_to_walls.js";
import { arcScale, outlinedDoorScale } from "./door_scale.js";
import { keepMainNetwork, distinctWalls, pruneFittings } from "./wall_network.js";
import { glazedWalls } from "./glazed_walls.js";
import { visibleInk } from "./hidden_ink.js";
import { withoutGlyphs, textBand } from "./wall_text.js";
import { hatchBands, hatchEvidence, removeHatching } from "./hatch_walls.js";
import { arcOf, chainArcs, markTessellatedArcs } from "./plan_arcs.js";
export { removeHatching };
export { byDirection, levelIndex };
export { arcScale };
// for js/plan_recog/door_scale.js (live bindings: it sees every reassignment)
export { DEG, DOOR_PRIOR_CM };
// for js/plan_recog/wall_network.js (live bindings: it sees every reassignment)
export { dot, len, segmentsCross, sub, unionFind };

const DEG = Math.PI / 180;
const ANGLE_TOL = 0.6 * DEG;
const WALL_MIN_CM = 4, WALL_MAX_CM = 65;
const STROKE_WALL_MIN_CM = 6;
// …and a pen that wide on paper (sheet units are PDF points): a hairline at a
// coarse scale is still a hairline, not a wall
const STROKE_WALL_MIN_PEN = 1.5;
const OPENING_MIN_CM = 45, OPENING_MAX_CM = 320;
// the commonest interior door leaf: 80 cm in Israel and most of Europe, 32" (81 cm) in the US
const DOOR_PRIOR_CM = 80;
const HATCH_PITCH_MAX_CM = 15;
// a fill this broad on average (2 · area / perimeter) is a floor
const FLOOR_MIN_CM = 80;
// …and this much wall-wide fill edge makes a sheet of filled walls
const FILLED_FACES_MIN_CM = 6000;
const CAVITY_MIN_CM = 1, CAVITY_MAX_CM = 12;
// with nothing to measure, assume the drawing spans about this much
const ASSUMED_PLAN_CM = 1000;

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
// bounds of many points without spreading them into Math.min/max (a large
// sheet overflows the argument limit)
function boundsOf(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}
const dot = (a, b) => a.x * b.x + a.y * b.y;
const len = (a) => Math.hypot(a.x, a.y);

function luminance(c) {
  return Array.isArray(c) ? 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] : 128;
}

// Union–find with path compression and union by size; iterative, so a long
// chain (20 000 hatch lines) cannot overflow the stack.
function unionFind(n) {
  const parent = new Int32Array(n), size = new Int32Array(n).fill(1);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i) => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    while (parent[i] !== r) {
      const next = parent[i];
      parent[i] = r;
      i = next;
    }
    return r;
  };
  const union = (a, b) => {
    a = find(a);
    b = find(b);
    if (a === b) return;
    if (size[a] < size[b]) [a, b] = [b, a];
    parent[b] = a;
    size[a] += size[b];
  };
  return { find, union, size: (i) => size[find(i)] };
}

// ------------------------------------------------------------ 1. segments

export function collectSegments(prims) {
  const { segments, arcs } = drawingInk(prims);
  return { segments, arcs };
}

function drawingInk(prims) {
  prims = withoutGlyphs(prims, boundsOf);
  const pale = lightWallFills(prims.paths, Math.max(prims.width || 0, prims.height || 0) || 1000);
  const segments = [], arcs = [], visible = visibleInk(prims.paths, (p) => luminance(p.fill) < 245, boundsOf);
  for (const [order, path] of prims.paths.entries()) {
    // a dash pattern only affects the stroke: dashed strokes (hidden or
    // overhead lines) are dropped, the fill of the same path is not
    const strokeInk = path.stroke && !path.dashed && luminance(path.stroke) < 235;
    // A verified pale wall band supplies faces as well as interior ink.
    const band = pale(path);
    const fillInk = path.fill && (luminance(path.fill) < 235 || band);
    if (!strokeInk && !fillInk) continue;
    const penWidth = fillInk && !strokeInk ? bandThickness(path) : Infinity;
    for (const sp of path.subpaths) {
      const pts = sp.points;
      const kinds = sp.curvedSeg || pts.map((_, i) => i > 0 && !!sp.curved);
      const closed = sp.closed || (fillInk && pts.length >= 3);
      const all = closed ? pts.concat([pts[0]]) : pts;
      let allKinds = closed ? kinds.concat([false]) : kinds;
      if (strokeInk) allKinds = markTessellatedArcs(all, allKinds);
      // straight edges stay segments even when the subpath also has curves
      // (a wall polygon with one rounded corner); each run of curve pieces is
      // offered as an arc when stroked
      let run = null;
      const endRun = () => {
        if (run && strokeInk) {
          const arc = arcOf(run);
          if (arc) arcs.push(arc);
        }
        run = null;
      };
      for (let i = 1; i < all.length; i++) {
        const a = all[i - 1], b = all[i];
        if (allKinds[i]) {
          if (!run) run = [a];
          run.push(b);
          continue;
        }
        endRun();
        if (!(Math.hypot(b.x - a.x, b.y - a.y) >= 0.2)) continue;
        for (const [p, q] of fillInk ? [[a, b]] : visible(a, b, order)) segments.push({
          a: p, b: q,
          fill: fillInk ? path.fill : null,
          band: !!band, penWidth,
          lineWidth: strokeInk ? path.lineWidth : 0,
          strokeInk: strokeInk ? luminance(path.stroke) : 255,
        });
      }
      endRun();
    }
  }
  return { prims, pale, segments: chainArcs(segments, arcs), arcs };
}

// Dark fills (poché, or a hatch pattern): a pair of faces with fill between
// them is almost certainly a wall. Each path is tested as a whole with its
// own fill rule, so a wall ring around a room hole leaves the room empty.
function fillIndex(prims, pale, bands = []) {
  const fills = bands.map((ring) => ({ rings: [ring], tone: 0, ...boundsOf(ring) }));
  // pale wall fills count too, where the sheet draws walls in a pale band
  for (const path of prims.paths) {
    if (!path.fill || !(luminance(path.fill) < 200 || pale(path))) continue;
    const rings = path.subpaths.filter((sp) => sp.points.length >= 3).map((sp) => sp.points);
    if (!rings.length) continue;
    fills.push({ rings, evenOdd: !!path.evenOdd, tone: luminance(path.fill), ...boundsOf(rings.flat()) });
  }
  fills.forEach((f, i) => { f.order = i; });
  const insideFill = (p, f) => {
    let winding = 0, crossings = 0;
    for (const pts of f.rings) {
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[j], b = pts[i];
        if ((a.y > p.y) === (b.y > p.y)) continue;
        const x = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y);
        if (x <= p.x) continue;
        crossings++;
        winding += b.y > a.y ? 1 : -1;
      }
    }
    return f.evenOdd ? crossings % 2 === 1 : winding !== 0;
  };
  // a coarse grid of fill boxes, so a query tests only the fills near it
  const CELL = 32, grid = new Map(), wide = [];
  for (const f of fills) {
    const cx0 = Math.floor(f.x0 / CELL), cx1 = Math.floor(f.x1 / CELL), cy0 = Math.floor(f.y0 / CELL), cy1 = Math.floor(f.y1 / CELL);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 256) { wide.push(f); continue; }
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const key = cx + "," + cy;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(f);
    }
  }
  const hit = (p, f) => p.x >= f.x0 && p.x <= f.x1 && p.y >= f.y0 && p.y <= f.y1 && insideFill(p, f);
  const near = (p) => grid.get(Math.floor(p.x / CELL) + "," + Math.floor(p.y / CELL)) || [];
  const filled = (p) => wide.some((f) => hit(p, f)) || near(p).some((f) => hit(p, f));
  // tone of the fill painted last at p, null on bare paper
  filled.tone = (p) => {
    let top = null;
    for (const list of [wide, near(p)]) for (let i = list.length - 1; i >= 0; i--) {
      const f = list[i];
      if (top && f.order < top.order) break;
      if (hit(p, f)) { top = f; break; }
    }
    return top && top.tone;
  };
  return filled;
}

// A line along the edge of a fill: on most samples one side is filled and
// the other not.
function bordersFill(l, inFill) {
  let edge = 0;
  const L = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) || 1;
  const nx = -(l.b.y - l.a.y) / L, ny = (l.b.x - l.a.x) / L;
  for (const f of [0.25, 0.5, 0.75]) {
    const x = l.a.x + (l.b.x - l.a.x) * f, y = l.a.y + (l.b.y - l.a.y) * f;
    if (inFill({ x: x + nx * 0.6, y: y + ny * 0.6 }) !== inFill({ x: x - nx * 0.6, y: y - ny * 0.6 })) edge++;
  }
  return edge >= 2;
}

// ------------------------------------------------------------- line model

// A line in normal form: direction angle θ, unit u, normal n, offset
// c = n·p, and extent [t0, t1] along u.
export function lineOf(seg) {
  const d = sub(seg.b, seg.a), L = len(d);
  let th = Math.atan2(d.y, d.x);
  if (th < 0) th += Math.PI;
  // fold the wrap-around: 179.9° and 0.1° are the same direction
  if (th >= Math.PI - 0.5 * DEG) th -= Math.PI;
  const out = { ...seg, L };
  reframe(out, th);
  return out;
}

function reframe(l, th) {
  const u = { x: Math.cos(th), y: Math.sin(th) }, n = { x: -u.y, y: u.x };
  const mid = { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 };
  const ta = dot(l.a, u), tb = dot(l.b, u);
  l.th = th;
  l.u = u;
  l.n = n;
  l.c = dot(mid, n);
  l.t0 = Math.min(ta, tb);
  l.t1 = Math.max(ta, tb);
  return l;
}

// Snap every line onto a shared direction. Directions live on a circle
// (mod 180°), so the list is cut open at its widest gap — a cluster
// straddling 0°/180° stays whole — then split wherever neighbours are more
// than ANGLE_TOL apart, and any cluster still wider than 2·ANGLE_TOL is split
// at its widest inner gap, so no line turns by more than about ANGLE_TOL.
// Each cluster takes its length-weighted mean angle; offsets and extents of
// nearly parallel lines are then comparable — two faces 0.4° apart far from
// the page origin pair like any others.
function snapAngles(lines) {
  if (!lines.length) return lines;
  const sorted = lines.slice().sort((a, b) => a.th - b.th);
  let cut = 0, widest = sorted[0].th + Math.PI - sorted[sorted.length - 1].th;
  for (let i = 1; i < sorted.length; i++) {
    const g = sorted[i].th - sorted[i - 1].th;
    if (g > widest) {
      widest = g;
      cut = i;
    }
  }
  const seq = sorted.slice(cut).map((l) => ({ l, v: l.th }))
    .concat(sorted.slice(0, cut).map((l) => ({ l, v: l.th + Math.PI })));
  const split = (arr) => {
    if (arr.length < 2 || arr[arr.length - 1].v - arr[0].v <= 2 * ANGLE_TOL) return [arr];
    let at = 1;
    for (let i = 2; i < arr.length; i++) if (arr[i].v - arr[i - 1].v > arr[at].v - arr[at - 1].v) at = i;
    return split(arr.slice(0, at)).concat(split(arr.slice(at)));
  };
  let start = 0;
  for (let i = 1; i <= seq.length; i++) {
    if (i < seq.length && seq[i].v - seq[i - 1].v <= ANGLE_TOL) continue;
    for (const cluster of split(seq.slice(start, i))) {
      let sw = 0, sv = 0;
      for (const { l, v } of cluster) {
        sw += l.L;
        sv += v * l.L;
      }
      let th = sw > 0 ? sv / sw : cluster[0].v;
      while (th >= Math.PI - 0.5 * DEG) th -= Math.PI;
      while (th < -0.5 * DEG) th += Math.PI;
      for (const { l } of cluster) reframe(l, th);
    }
    start = i;
  }
  return lines;
}

// Lines grouped by (snapped) direction, each group sorted by offset.
function byDirection(items) {
  const groups = new Map();
  items.forEach((l, i) => {
    if (!groups.has(l.th)) groups.set(l.th, []);
    groups.get(l.th).push(i);
  });
  for (const idx of groups.values()) idx.sort((p, q) => items[p].c - items[q].c);
  return groups;
}

// Items of one direction bucketed into offset levels (offsets within `tol`
// of the level's first item), each level sorted by t0 — so "items at offsets
// in [cLo, cHi] overlapping [t0, t1]" is a binary search per level instead of
// a scan of every collinear piece (50 000 pieces on one line stay linear).
function levelIndex(items, ids, tol = 0.3) {
  const levels = [];
  for (const i of ids) {
    const it = items[i];
    let lv = levels[levels.length - 1];
    if (!lv || it.c - lv.c0 > tol) {
      lv = { c0: it.c, ids: [], maxLen: 0 };
      levels.push(lv);
    }
    lv.ids.push(i);
    lv.maxLen = Math.max(lv.maxLen, it.t1 - it.t0);
  }
  for (const lv of levels) {
    lv.ids.sort((p, q) => items[p].t0 - items[q].t0);
    lv.t0s = lv.ids.map((i) => items[i].t0);
  }
  const firstLevel = (c) => {
    let lo = 0, hi = levels.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (levels[m].c0 < c) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  return {
    each(cLo, cHi, t0, t1, fn) {
      for (let L = firstLevel(cLo - tol); L < levels.length && levels[L].c0 <= cHi; L++) {
        const lv = levels[L];
        let lo = 0, hi = lv.t0s.length;
        while (lo < hi) {
          const m = (lo + hi) >> 1;
          if (lv.t0s[m] <= t1) lo = m + 1;
          else hi = m;
        }
        for (let m = lo - 1; m >= 0 && lv.t0s[m] >= t0 - lv.maxLen; m--) {
          const it = items[lv.ids[m]];
          if (it.c < cLo || it.c > cHi || it.t1 < t0) continue;
          if (fn(lv.ids[m]) === false) return;
        }
      }
    },
  };
}

const angleDiff = (a, b) => {
  const d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
};

// Principal axis: the length-weighted dominant direction (mod 90°).
function principalAxis(lines) {
  const bins = new Float64Array(180);
  for (const l of lines) bins[Math.round((((l.th / DEG) % 90) + 90) % 90 * 2) % 180] += l.L;
  let best = 0;
  for (let i = 1; i < 180; i++) if (bins[i] > bins[best]) best = i;
  return (best / 2) * DEG;
}

// Drawing style of a line: fill tone and/or pen weight + tone. CAD exports
// draw each layer in its own style, so walls share a few styles and
// furniture, dimensions and glazing use others.
export function styleKey(l) {
  const fill = l.fill ? (luminance(l.fill) >= 235 ? "band" : "F" + Math.round(luminance(l.fill) / 40)) : "";
  const pen = l.lineWidth > 0 ? Math.round(l.lineWidth * 5) / 5 + ":" + Math.round(l.strokeInk / 40) : "";
  return fill + "|" + pen;
}

// Merge collinear overlapping/touching lines of one style (polylines chopped
// into pieces, clipped outlines) into single faces. Styles are separated
// first, and a run of offsets never spreads beyond offTol, so a dense family
// of lighter lines cannot drag two real faces together. Linear after sorting.
export function mergeCollinear(lines, offTol = 0.3, gapTol = 0.6) {
  const out = [];
  const groups = new Map();
  lines.forEach((l) => {
    const key = l.th + "/" + styleKey(l);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  });
  for (const group of groups.values()) {
    group.sort((p, q) => p.c - q.c);
    let k = 0;
    while (k < group.length) {
      let e = k + 1;
      while (e < group.length && group[e].c - group[k].c <= offTol) e++;
      const run = group.slice(k, e).sort((p, q) => p.t0 - q.t0);
      k = e;
      const c = run.reduce((s, l) => s + l.c * l.L, 0) / (run.reduce((s, l) => s + l.L, 0) || 1);
      let cur = null;
      for (const l of run) {
        if (cur && l.t0 <= cur.t1 + gapTol) {
          cur.t1 = Math.max(cur.t1, l.t1);
          // a floor's edge running on into a wall's: the wall's breadth counts
          cur.penWidth = Math.min(cur.penWidth, l.penWidth);
        }
        else {
          if (cur) out.push(cur);
          cur = { th: l.th, u: l.u, n: l.n, c, t0: l.t0, t1: l.t1, fill: l.fill, penWidth: l.penWidth, lineWidth: l.lineWidth, strokeInk: l.strokeInk };
        }
      }
      if (cur) out.push(cur);
    }
  }
  for (const l of out) {
    l.L = l.t1 - l.t0;
    l.a = { x: l.u.x * l.t0 + l.n.x * l.c, y: l.u.y * l.t0 + l.n.y * l.c };
    l.b = { x: l.u.x * l.t1 + l.n.x * l.c, y: l.u.y * l.t1 + l.n.y * l.c };
  }
  return out;
}

// ------------------------------------------------------------- intervals

function subtract(intervals, cuts) {
  let out = intervals;
  for (const [c0, c1] of cuts) {
    const next = [];
    for (const [a, b] of out) {
      if (c1 <= a || c0 >= b) next.push([a, b]);
      else {
        if (c0 > a) next.push([a, c0]);
        if (c1 < b) next.push([c1, b]);
      }
    }
    out = next;
    if (!out.length) break;
  }
  return out;
}

const endpoint = (w, t) => ({ x: w.u.x * t + w.n.x * w.c, y: w.u.y * t + w.n.y * w.c });

// -------------------------------------------------------------- 5. pairing

// Returns { walls, used } — used[i]: stretches of line i that bound a wall.
// `faceOk(line)` limits which lines may be faces (all lines still block pairs
// across them).
function pairFaces(lines, groups, k, inFill, faceOk, strong = () => true, preferCut = false, solid = false) {
  const tMin = WALL_MIN_CM / k, tMax = WALL_MAX_CM / k, minLen = Math.max(1, 8 / k);
  // A face normally bounds one wall. A door leaf or a counter edge
  // must not pair with the open side of an occupied face.
  // Lines lying on top of each other (a fill edge, its outline, a hairline)
  // are one drawn face: they share one record of where they bound a wall.
  const faceOf = new Int32Array(lines.length);
  let faces = 0;
  for (const idx of groups.values()) {
    let prev = null;
    for (const i of idx) {
      if (prev == null || lines[i].c - lines[prev].c > 0.3) faces++;
      faceOf[i] = faces - 1;
      prev = i;
    }
  }
  const usedFace = Array.from({ length: faces }, () => []);
  // A short hatched partition can abut a longer solid wall along part
  // of its face. Keep both sections where the two fills meet. Record
  // which side each interval used, so even a filled pair cannot claim
  // the same side twice. Unfilled pairs still block both sides.
  const mixed = lines.some((l) => l.hatched);
  const occupied = (face, side, filled, hatch) => {
    const spans = usedFace[face];
    if (!mixed || !filled || !spans.length) return spans;
    return spans.filter(([, , usedSide, wasHatch]) => usedSide !== -side || !(hatch || wasHatch));
  };
  const eligible = lines.map((l) => !l.annotation && faceOk(l));
  const pale = lines.map(l => !!l.fill && luminance(l.fill) >= 235);
  const candidates = [];
  const indexes = new Map();
  for (const [th, idx] of groups) {
    const index = levelIndex(lines, idx);
    indexes.set(th, index);
    for (const i of idx) {
      const li = lines[i];
      if (!eligible[i]) continue;
      index.each(li.c + tMin, li.c + tMax, li.t0 + minLen, li.t1 - minLen, (j) => {
        if (!eligible[j]) return;
        const lj = lines[j];
        // at least one face drawn as a wall is drawn: a fill edge or a cut pen
        if (!strong(li) && !strong(lj)) return;
        const o0 = Math.max(li.t0, lj.t0), o1 = Math.min(li.t1, lj.t1);
        if (o1 - o0 < minLen) return;
        const mid = (li.c + lj.c) / 2, tm = (o0 + o1) / 2;
        const filled = inFill({ x: li.u.x * tm + li.n.x * mid, y: li.u.y * tm + li.n.y * mid }) &&
          !(inFill.tone && onFloor(li, mid, o0, o1, inFill.tone, 75 / k));
        // A hairline fitting beside a pale band can borrow the wall face.
        // Require a physical partition width before treating it as a wall.
        if ((lj.c - li.c) * k < 6 && ((!lj.fill && pale[i]) || (!li.fill && pale[j]))) return;
        // On mixed sheets the hatch outlines teach us the cut pen. A
        // matching pair ending at the same jamb beats a closer fixture.
        const cut = preferCut && strong(li) && strong(lj) && Math.abs(li.t0 - lj.t0) < 0.3 && Math.abs(li.t1 - lj.t1) < 0.3;
        // A pale facing cannot take a filled wall's edge and leave a false opening.
        candidates.push({ lo: i, hi: j, d: lj.c - li.c, o0, o1, filled, cut, facing: filled && (pale[i] || pale[j]) });
      });
    }
  }
  candidates.sort((p, q) => (q.filled - p.filled) || (q.cut - p.cut) || (p.facing - q.facing) || p.d - q.d);
  const walls = [];
  for (const cnd of candidates) {
    const L = lines[cnd.lo], H = lines[cnd.hi];
    const hatch = L.hatched || H.hatched;
    const lo = faceOf[cnd.lo], hi = faceOf[cnd.hi];
    let spans = subtract([[cnd.o0, cnd.o1]], occupied(lo, 1, cnd.filled, hatch));
    spans = subtract(spans, occupied(hi, -1, cnd.filled, hatch));
    if (!spans.length) continue;
    // nothing parallel strictly between the faces
    indexes.get(L.th).each(L.c + 0.25, H.c - 0.25, cnd.o0, cnd.o1, (m) => {
      const lm = lines[m];
      spans = subtract(spans, [[lm.t0, lm.t1]]);
      if (!spans.length) return false;
    });
    for (const [s0, s1] of spans) {
      if (s1 - s0 < Math.max(1, Math.min(0.5 * cnd.d, 10 / k))) continue;
      let backed = cnd.filled;
      // An outlined pen can be a face of an unfilled partition.
      // Leave those for the junction test, just like stroked faces.
      if (solid && Math.min(L.penWidth, H.penWidth) * k < 2) {
        backed = spanHasInk(L, H, s0, s1, inFill);
        // Two outlined pens with nothing between them can still be a
        // partition, whole or in pieces beside a doorway. Once openings are
        // joined it must meet walls at both ends, as every unfilled wall here.
        if (!backed && (cnd.d * k < 7 || cnd.d * k > 16 || (s1 - s0) * k < 30)) continue;
      }
      usedFace[lo].push([s0, s1, backed ? 1 : 0, hatch]);
      usedFace[hi].push([s0, s1, backed ? -1 : 0, hatch]);
      walls.push({ th: L.th, u: L.u, n: L.n, c: (L.c + H.c) / 2, t0: s0, t1: s1, thickness: cnd.d, filled: backed, styles: [styleKey(L), styleKey(H)] });
    }
  }
  return { walls, used: lines.map((_, i) => usedFace[faceOf[i]]) };
}

// A line with dark fill on both sides is a seam inside the poché (between a
// structure layer and an insulation layer, or two fill shapes meeting), not a
// face: it neither bounds a wall nor blocks the pair of outer faces across it.
function removeSeams(lines, inFill, k) {
  return lines.filter((l) => {
    if (floorEdge(l, inFill.tone, 75 / k)) return true;
    // fill on both sides along (nearly) the whole line — a face that runs
    // into a neighbouring wall's fill at a corner, for part of its length, is
    // still a face. Probed close by as well, so a seam a hair inside the
    // wall's outer face (a thin strip) is still a seam
    const seamAt = (d) => {
      let both = 0;
      for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const t = l.t0 + (l.t1 - l.t0) * f;
        const side = (s) => inFill({ x: l.u.x * t + l.n.x * (l.c + s), y: l.u.y * t + l.n.y * (l.c + s) });
        if (side(d) && side(-d)) both++;
      }
      return both >= 4;
    };
    return !(seamAt(0.6) || seamAt(0.15));
  });
}

// A stroke as wide as a wall, with no face partner, is a wall drawn as its
// centreline at its true thickness. Pens of at least STROKE_WALL_MIN_PEN
// always qualify; thinner ones only when the sheet has no face pairs at all
// (a single-line drawing at a small scale) — otherwise a hairline read at a
// coarse scale would pass for a wall.
function strokeWalls(lines, used, k, faceOk, thinPens) {
  const walls = [];
  lines.forEach((l, i) => {
    if (l.annotation || l.fill || !faceOk(l)) return;
    const w = l.lineWidth * k;
    if (!((thinPens || l.lineWidth >= STROKE_WALL_MIN_PEN) && w >= STROKE_WALL_MIN_CM && w <= WALL_MAX_CM)) return;
    for (const [s0, s1] of subtract([[l.t0, l.t1]], used[i])) {
      if ((s1 - s0) * k < 30) continue;
      walls.push({ th: l.th, u: l.u, n: l.n, c: l.c, t0: s0, t1: s1, thickness: l.lineWidth, filled: false, stroke: true, styles: [styleKey(l)] });
    }
  });
  return walls;
}

// Collinear walls of one thickness, touching or within `gap`, become one.
function mergeWalls(walls, gap) {
  const uf = unionFind(walls.length);
  for (const idx of byDirection(walls).values()) {
    const index = levelIndex(walls, idx);
    for (const i of idx) {
      const w = walls[i];
      index.each(w.c, w.c + 0.25 * w.thickness, w.t0 - gap, w.t1 + gap, (j) => {
        const o = walls[j];
        if (j === i || o.c - w.c > 0.25 * Math.min(o.thickness, w.thickness)) return;
        if (Math.abs(o.thickness - w.thickness) > 0.25 * Math.max(o.thickness, w.thickness)) return;
        uf.union(i, j);
      });
    }
  }
  const comps = new Map();
  walls.forEach((w, i) => {
    const r = uf.find(i);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r).push(w);
  });
  return [...comps.values()].map((ws) => {
    if (ws.length === 1) return ws[0];
    const L = ws.map((w) => w.t1 - w.t0), sum = L.reduce((s, v) => s + v, 0) || 1;
    return {
      ...ws[0],
      c: ws.reduce((s, w, i) => s + w.c * L[i], 0) / sum,
      thickness: ws.reduce((s, w, i) => s + w.thickness * L[i], 0) / sum,
      t0: ws.reduce((m, w) => Math.min(m, w.t0), Infinity),
      t1: ws.reduce((m, w) => Math.max(m, w.t1), -Infinity),
      filled: ws.some((w) => w.filled),
      stroke: ws.every((w) => w.stroke),
      styles: [...new Set(ws.flatMap((w) => w.styles || []))],
    };
  });
}

// A cavity wall is drawn as two filled leaves with a narrow empty gap (the
// cavity) between them; the planner wants it as one wall through all its
// layers. Two filled walls side by side across a cavity
// (CAVITY_MIN_CM–CAVITY_MAX_CM; touching pieces are seams or junction caps),
// narrow next to the leaves (a cupboard set off a wall is not), and mostly
// overlapping, become one wall where they overlap; what either leaf has
// beyond that stays a wall of its own (a leaf running on past a window,
// a corner return). Repeats, so a long inner leaf takes each outer piece.
function mergeLeaves(walls, k) {
  const lo = (w) => w.c - w.thickness / 2, hi = (w) => w.c + w.thickness / 2;
  const reach = (WALL_MAX_CM + CAVITY_MAX_CM) / k;
  const out = walls.filter((w) => !w.filled);
  for (const idx of byDirection(walls).values()) {
    let pool = idx.map((i) => walls[i]).filter((w) => w.filled);
    for (let merged = true, round = 0; merged && round < 64; round++) {
      merged = false;
      pool.sort((p, q) => p.c - q.c);
      const used = new Set(), next = [];
      for (let i = 0; i < pool.length; i++) {
        const w = pool[i];
        if (used.has(w)) continue;
        // walls sorted by offset: only those within a wall + cavity of w
        for (let j = i + 1; j < pool.length && pool[j].c - w.c <= reach; j++) {
          const o = pool[j];
          if (used.has(o)) continue;
          const gap = Math.max(lo(o) - hi(w), lo(w) - hi(o));
          if (gap * k < CAVITY_MIN_CM || gap * k > CAVITY_MAX_CM || gap >= 0.5 * Math.min(w.thickness, o.thickness)) continue;
          const s0 = Math.max(w.t0, o.t0), s1 = Math.min(w.t1, o.t1);
          if (s1 - s0 < 0.8 * Math.min(w.t1 - w.t0, o.t1 - o.t0)) continue;
          const a = Math.min(lo(w), lo(o)), b = Math.max(hi(w), hi(o));
          if ((b - a) * k > WALL_MAX_CM) continue;
          used.add(w).add(o);
          next.push({ ...w, c: (a + b) / 2, thickness: b - a, t0: s0, t1: s1, styles: [...new Set([...(w.styles || []), ...(o.styles || [])])] });
          // the rest of each leaf, where it is long enough to be wall
          for (const x of [w, o]) {
            if (s0 - x.t0 >= x.thickness) next.push({ ...x, t1: s0 });
            if (x.t1 - s1 >= x.thickness) next.push({ ...x, t0: s1 });
          }
          merged = true;
          break;
        }
        if (!used.has(w)) next.push(w);
      }
      pool = next;
    }
    out.push(...pool);
  }
  return out;
}

// Drop walls lying mostly inside a thicker wall (cap edges of overlapping
// poché pieces, duplicate fill + outline pairs).
function pruneContained(walls) {
  const box = walls.map((w) => {
    const a = endpoint(w, w.t0), b = endpoint(w, w.t1), h = w.thickness / 2;
    return { x0: Math.min(a.x, b.x) - h, x1: Math.max(a.x, b.x) + h, y0: Math.min(a.y, b.y) - h, y1: Math.max(a.y, b.y) + h };
  });
  const inside = (wi, oi) => {
    const w = walls[wi], o = walls[oi];
    if (o.thickness < w.thickness * 0.999) return false;
    const bw = box[wi], bo = box[oi];
    if (bw.x0 > bo.x1 + 1 || bw.x1 < bo.x0 - 1 || bw.y0 > bo.y1 + 1 || bw.y1 < bo.y0 - 1) return false;
    if (angleDiff(o.th, w.th) > 1 * DEG) {
      // crossing wall: inside if the whole short wall sits in o's band
      const pts = [endpoint(w, w.t0), endpoint(w, w.t1)];
      return pts.every((p) => Math.abs(dot(p, o.n) - o.c) <= o.thickness / 2 + 0.5 && dot(p, o.u) >= o.t0 - 0.5 && dot(p, o.u) <= o.t1 + 0.5);
    }
    if (Math.abs(w.c - o.c) + w.thickness / 2 > o.thickness / 2 + 0.5) return false;
    const ov = Math.min(w.t1, o.t1) - Math.max(w.t0, o.t0);
    return ov >= 0.8 * (w.t1 - w.t0);
  };
  return walls.filter((_, i) => !walls.some((__, j) => j !== i && inside(i, j)));
}

// Wall lines: walls sharing one centreline and roughly one thickness.
// Only pieces within `reach` of each other along the line are linked: further
// apart, nothing between them is an opening anyway.
function wallLines(walls, reach = Infinity, normalReach = reach) {
  const uf = unionFind(walls.length);
  for (const idx of byDirection(walls).values()) {
    const index = levelIndex(walls, idx);
    for (const i of idx) {
      const p = walls[i];
      index.each(p.c, p.c + 0.3 * p.thickness, p.t0 - reach, p.t1 + reach, (j) => {
        const q = walls[j];
        if ((!p.filled || !q.filled) && Math.max(q.t0 - p.t1, p.t0 - q.t1) > normalReach) return;
        if (j === i || q.c - p.c > 0.3 * Math.min(p.thickness, q.thickness)) return;
        if (Math.abs(p.thickness - q.thickness) > 0.35 * Math.max(p.thickness, q.thickness)) return;
        uf.union(i, j);
      });
    }
  }
  const out = new Map();
  walls.forEach((w, i) => {
    const r = uf.find(i);
    if (!out.has(r)) out.set(r, []);
    out.get(r).push(w);
  });
  return [...out.values()].map((ws) => ws.sort((p, q) => p.t0 - q.t0));
}

// Glazing drawn as several parallel lines pairs up into thin "walls" stacked
// inside a window opening (and may chain from one window to the next along a
// facade). Anything clearly thinner than a wall line, inside its band, with a
// piece of that wall line before and after it, and no longer than an opening
// can be, is that — not a wall. A filled one is a thinner wall: glass is not.
function dropGlazingStacks(walls, k) {
  const drop = new Set();
  const groups = byDirection(walls);
  for (const line of wallLines(walls)) {
    if (line.length < 2) continue;
    const T = line.reduce((m, w) => Math.min(m, w.thickness), Infinity);
    const c = line.reduce((s, w) => s + w.c, 0) / line.length;
    for (const i of groups.get(line[0].th) || []) {
      const w = walls[i];
      if (w.filled || w.thickness * 1.5 > T || Math.abs(w.c - c) > T / 2 || (w.t1 - w.t0) * k > OPENING_MAX_CM) continue;
      let before = -Infinity, after = Infinity;
      for (const p of line) {
        if (p.t1 <= w.t0 + 0.5) before = Math.max(before, p.t1);
        if (p.t0 >= w.t1 - 0.5) after = Math.min(after, p.t0);
      }
      // flanked on both sides; a thin wall that only continues the line past
      // its end (an exterior wall turning into a partition) stays
      if (before > -Infinity && after < Infinity) drop.add(w);
    }
  }
  return walls.filter((w) => !drop.has(w));
}

// ------------------------------------------------------------- 6. openings

function classifyGap(th, c, T, g0, g1, groupLines, arcs, k) {
  const width = g1 - g0;
  const u = { x: Math.cos(th), y: Math.sin(th) }, n = { x: -u.y, y: u.x };
  const at = (t) => ({ x: u.x * t + n.x * c, y: u.y * t + n.y * c });
  // glazing: lines parallel to the wall inside its band spanning the gap
  let glazing = 0;
  for (const l of groupLines) {
    if (Math.abs(l.c - c) > T / 2 + 0.5) continue;
    if (Math.min(l.t1, g1) - Math.max(l.t0, g0) > 0.7 * width) glazing++;
  }
  // door: a swing arc hinged at either jamb, radius ≈ the gap; the side it
  // sweeps is where the arc itself lies, not where its centre sits
  let door = null;
  const hingedAt = (a, t, leaf) => {
    const hinge = at(t);
    const dn = dot(sub(a.center, hinge), n), du = dot(sub(a.center, hinge), u);
    return Math.abs(du) <= Math.max(2, 0.15 * leaf) && Math.abs(dn) <= T / 2 + Math.max(2, 10 / k);
  };
  for (const a of arcs) {
    if (Math.abs(a.r - width) > 0.3 * width) continue;
    for (const [t, side] of [[g0, "start"], [g1, "end"]]) {
      if (hingedAt(a, t, width)) door = { hinge: side, swing: dot(a.mid, n) - c >= 0 ? 1 : -1 };
    }
  }
  // a double door: two leaves of half the gap, one hinged at each jamb,
  // each closing to the middle of the gap (one end of its arc there) and
  // both opening to the same side
  if (!door) {
    const M = at((g0 + g1) / 2), leaf = width / 2;
    const closes = (a) => [a.start, a.end].some((p) => Math.hypot(p.x - M.x, p.y - M.y) <= T / 2 + Math.max(2, 0.25 * leaf));
    const side = (a) => (dot(a.mid, n) - c >= 0 ? 1 : -1);
    const half = (t) => arcs.filter((a) => Math.abs(a.r - leaf) <= 0.3 * leaf && hingedAt(a, t, leaf) && closes(a));
    const lefts = half(g0), rights = half(g1);
    const left = lefts.find((a) => rights.some((b) => side(b) === side(a)));
    if (left) door = { hinge: "both", swing: side(left), double: true };
  }
  return { type: door ? "door" : glazing >= 1 ? "window" : "passage", door, glazing };
}

function solidBetween(solids, a, b) {
  const gap = b.t0 - a.t1, T = Math.max(a.thickness, b.thickness);
  return !!solids && solids.some((w) => w !== a && w !== b && Math.abs(w.c - (a.c + b.c) / 2) < T / 2 &&
    w.thickness >= 0.3 * T && Math.min(w.t1, b.t0) - Math.max(w.t0, a.t1) > 0.7 * gap);
}

// Walk each wall line in order; a gap of opening size between consecutive
// pieces is classified and, if it is an opening, the pieces are joined with
// the opening on the joined wall.
function joinOpenings(walls, lines, lineGroups, arcs, k, hatched) {
  const minGap = OPENING_MIN_CM / k, maxGap = OPENING_MAX_CM / k;
  const out = [], openings = [], gaps = [];
  // Long sliding banks need solid piers and two rails spanning the gap.
  const bank = 600 / k;
  const solids = new Map();
  for (const w of walls) if (w.filled) solids.set(w.th, (solids.get(w.th) || []).concat(w));
  for (const line of wallLines(walls, bank, maxGap)) {
    const groupLines = (lineGroups.get(line[0].th) || []).map((i) => lines[i]);
    let cur = { ...line[0] };
    for (let m = 1; m < line.length; m++) {
      const q = line[m];
      const gap = q.t0 - cur.t1;
      let joined = false;
      // pieces are grouped transitively; only join neighbours that really
      // share a centreline, so offsets cannot drift along a chain
      if (Math.abs(q.c - cur.c) > 0.3 * Math.min(q.thickness, cur.thickness)) joined = false;
      // A change of section (e.g. 30 to 20 cm) where two runs meet
      // should not average their thicknesses across the entire facade.
      else if (gap <= 0) joined = !hatched || gap < -0.3 || Math.min(cur.thickness, q.thickness) >= 0.75 * Math.max(cur.thickness, q.thickness);
      // a thinner solid wall between two piers is no opening
      else if (gap >= minGap && cur.filled && q.filled && solidBetween(solids.get(cur.th), cur, q)) joined = false;
      else if (gap >= minGap && (gap <= maxGap || (gap <= bank && cur.filled && q.filled))) {
        const T = (cur.thickness + q.thickness) / 2, c = (cur.c + q.c) / 2;
        const info = classifyGap(cur.th, c, T, cur.t1, q.t0, groupLines, arcs, k);
        // a bare gap is only a passage when it is wall-like on both sides
        // (long enough to be wall, not a stub of something else)
        const bare = info.type === "passage" && (gap > 250 / k || cur.t1 - cur.t0 < cur.thickness || q.t1 - q.t0 < q.thickness);
        if (!bare && (gap <= maxGap || info.glazing >= 2)) {
          openings.push({ type: info.type, th: cur.th, c, t: (cur.t1 + q.t0) / 2, width: gap, door: info.door, glazing: info.glazing });
          gaps.push({ th: cur.th, c, band: T, g0: cur.t1, g1: q.t0 });
          joined = true;
        }
      }
      if (joined) {
        const L0 = cur.t1 - cur.t0, L1 = q.t1 - q.t0;
        cur = {
          ...cur,
          t1: Math.max(cur.t1, q.t1),
          c: (cur.c * L0 + q.c * L1) / (L0 + L1),
          thickness: (cur.thickness * L0 + q.thickness * L1) / (L0 + L1),
          filled: cur.filled || q.filled,
          styles: [...new Set([...(cur.styles || []), ...(q.styles || [])])],
        };
      } else {
        out.push(cur);
        cur = { ...q };
      }
    }
    out.push(cur);
  }
  // thin pieces glazing produced inside an opening are not walls
  const kept = out.filter((w) => !gaps.some((g) => g.th === w.th && Math.abs(w.c - g.c) < g.band / 2 + 0.5 &&
    w.t0 >= g.g0 - 0.5 && w.t1 <= g.g1 + 0.5 && w.thickness < 0.8 * g.band));
  return { walls: kept, openings };
}

// ------------------------------------------------------------- 7. junctions

function healJunctions(walls, k) {
  const tol = 3 / k;
  const ends = [];
  walls.forEach((w) => {
    w.A = endpoint(w, w.t0);
    w.B = endpoint(w, w.t1);
    ends.push({ w, key: "A", out: { x: -w.u.x, y: -w.u.y } }, { w, key: "B", out: w.u });
  });
  for (const e of ends) {
    const w = e.w, p = w[e.key];
    let best = null;
    for (const o of walls) {
      if (o === w || angleDiff(o.th, w.th) < 10 * DEG) continue;
      // intersection of w's centreline with o's
      const denom = dot(e.out, o.n);
      if (Math.abs(denom) < 1e-6) continue;
      const s = (o.c - dot(p, o.n)) / denom; // distance along e.out
      const reach = o.thickness / 2 + w.thickness / 2 + tol;
      if (s > reach || s < -reach) continue;
      const X = { x: p.x + e.out.x * s, y: p.y + e.out.y * s };
      const along = dot(X, o.u);
      if (along < o.t0 - w.thickness / 2 - o.thickness - tol || along > o.t1 + w.thickness / 2 + o.thickness + tol) continue;
      if (!best || Math.abs(s) < Math.abs(best.s)) best = { s, X };
    }
    if (best) e.snap = best.X;
  }
  for (const e of ends) if (e.snap) e.w[e.key] = e.snap;
  return walls.map((w) => ({ a: w.A, b: w.B, thickness: w.thickness, filled: w.filled, line: w }));
}

// ------------------------------------------------------------- 8. pruning

// p (an end of wall w) lies on another wall's band
function anchored(p, w, walls, k) {
  const tol = 4 / k;
  return walls.some((o) => {
    if (o === w) return false;
    const d = sub(o.b, o.a), L = len(d) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, o.a), d) / (L * L)));
    return Math.hypot(p.x - (o.a.x + d.x * t), p.y - (o.a.y + d.y * t)) <= o.thickness / 2 + tol;
  });
}

function segmentsCross(p1, p2, q1, q2) {
  const o = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = o(q1, q2, p1), d2 = o(q1, q2, p2), d3 = o(p1, p2, q1), d4 = o(p1, p2, q2);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

// ------------------------------------------------------------------ main

// How believable a recognition is at its scale: share of wall length with a
// buildable thickness, of openings with a doorway / window width, and how much
// of the drawing the walls cover (in sheet units, so scale-independent) — a
// lone pair of furniture lines read as a wall covers almost nothing. Walls
// that are only wide strokes count half: at a wrong, coarse scale hairlines
// turn into "walls" too. Used to choose between readings of ambiguous
// dimension units.
function plausibility(result, extent) {
  const length = (w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const total = result.walls.reduce((s, w) => s + length(w), 0);
  if (!total) return 0;
  const good = result.walls.reduce((s, w) => s + (w.thickness >= 6 && w.thickness <= 45 ? length(w) : 0), 0);
  const ops = result.openings;
  const okOps = ops.length ? ops.filter((o) => o.width >= 55 && o.width <= 250).length / ops.length : 0.5;
  const coverage = Math.min(1, total / (2 * extent));
  const strokeOnly = result.diagnostics && result.diagnostics.strokeOnly ? 0.5 : 1;
  return strokeOnly * (good / total + 0.5 * okOps + coverage);
}

/**
 * prims: { width, height, paths, texts, images } from readPagePrimitives.
 * options.cmPerUnit forces the scale (e.g. from a manual calibration).
 * Returns { cmPerUnit, scale: { source, support, confidence }, walls:
 * [{ a, b, thickness(cm), filled }], openings: [{ type, center, width(cm),
 * wall (index), hinge? ("start" | "end" | "both"), swing?, double? }],
 * rasterOnly, diagnostics } — coordinates in
 * sheet units. rasterOnly: no vector walls but embedded images (a scan).
 * scale.source "none" means nothing on the sheet gave a scale: geometry is
 * right up to an assumed size and the caller should ask for a calibration.
 */
export function recognizeVectorPlan(sheet, options = {}) {
  const { prims, pale, segments, arcs } = drawingInk(sheet);
  let lines = snapAngles(segments.map(lineOf));
  const axis = principalAxis(lines);
  lines = mergeCollinear(lines);
  const linesAll = lines;
  const box = boundsOf(linesAll.flatMap((l) => [l.a, l.b]));
  const extent = linesAll.length ? Math.max(box.x1 - box.x0, box.y1 - box.y0) || 1 : 1;

  // Annotation that must never become a wall face: validated dimension lines
  // with their bounding ticks / extension lines (found while reading the
  // scale), and the sheet border / title-block frame hugging the page edge.
  const annotation = new Set();
  const inFill = fillIndex(prims, pale);
  const W = prims.width || 0, H = prims.height || 0;
  if (W && H) {
    const nearEdge = (v, size) => v < 0.05 * size || v > 0.95 * size;
    for (const l of linesAll) {
      const horizontal = Math.abs(l.a.y - l.b.y) < 0.5, vertical = Math.abs(l.a.x - l.b.x) < 0.5;
      if (horizontal && l.L > 0.5 * W && nearEdge(l.a.y, H)) annotation.add(l);
      if (vertical && l.L > 0.5 * H && nearEdge(l.a.x, W)) annotation.add(l);
    }
  }

  // ---- scale candidates
  let candidates = [], measured = false;
  // the sheet's line work spans roughly 3–100 m
  const plausible = (k) => extent * k >= 300 && extent * k <= 10000;
  if (options.cmPerUnit > 0) candidates = [{ cmPerUnit: options.cmPerUnit, source: "given", support: 0, confidence: 1 }];
  else {
    const dims = dimensionScale(prims.texts || [], linesAll, plausible);
    // printed scales ("1:50", 1/4" = 1'-0") are exact when the PDF is at
    // paper size; a note the dimensions agree with (within 4%) replaces their
    // reading, otherwise every reading competes on how believable it makes
    // the plan
    const notes = scaleNotes(prims.texts || []).filter((n) => plausible(n.cmPerUnit));
    if (dims && dims.support >= 2) {
      measured = dims.measured;
      // a line with fill on one side is a wall face, even when a dimension
      // measures to it in the dimension's own pen
      dims.annotation.forEach((l) => { if (!bordersFill(l, inFill)) annotation.add(l); });
      const agree = notes.find((n) => Math.abs(n.cmPerUnit / dims.cmPerUnit - 1) <= 0.04);
      candidates = agree
        ? [{ cmPerUnit: agree.cmPerUnit, source: "scale-note", support: dims.support, confidence: 1, unit: dims.unit, note: agree.text, preferred: true }]
        : [dims, ...(dims.alternatives || [])].map((d) => ({
            cmPerUnit: d.cmPerUnit, source: "dimensions", support: d.support, confidence: d.confidence, unit: d.unit, preferred: d === dims, loose: !!d.loose,
          })).concat(notes.map((n) => ({ cmPerUnit: n.cmPerUnit, source: "scale-note", support: 0, confidence: 0.6, note: n.text, at: n.at })));
    } else {
      candidates = notes.map((n) => ({ cmPerUnit: n.cmPerUnit, source: "scale-note", support: 0, confidence: 0.7, note: n.text, at: n.at }));
    }
  }
  if (!measured && candidates.length && candidates.every(c => c.source === "dimensions" && c.confidence < 0.9)) {
    const sizes = bandLabelScale(prims.texts || [], segments.filter(l => l.band).map(lineOf));
    // A stray chain can choose the wrong unit. Only replace weak chains
    // contradicted by more independent room measurements.
    if (sizes && plausible(sizes.cmPerUnit) && candidates.every(c =>
      c.support < sizes.support && Math.abs(c.cmPerUnit / sizes.cmPerUnit - 1) > 0.1)) candidates = [sizes];
  }
  if (!candidates.length) {
    const outlined = outlinedDoorScale(prims.paths, linesAll, arcOf);
    const strokes = arcScale(arcs);
    let fromArcs = strokes;
    if (outlined && plausible(outlined.cmPerUnit)) {
      if (!strokes || !plausible(strokes.cmPerUnit)) fromArcs = outlined;
      else if (Math.abs(outlined.cmPerUnit / strokes.cmPerUnit - 1) > 0.15) {
        // As within a single pen family, a much smaller repeated radius
        // is probably furniture. Prefer strokes for comparable sizes.
        const larger = strokes.cmPerUnit > 1.5 * outlined.cmPerUnit ? outlined : strokes;
        fromArcs = { ...larger, confidence: 0.2 };
      }
    }
    candidates = [fromArcs || { cmPerUnit: ASSUMED_PLAN_CM / extent, source: "none", support: 0, confidence: 0 }];
  }
  // door swings as a check between competing readings: a believable scale
  // makes them 55–110 cm leaves (some sheets draw them half open, at 45°)
  const swings = arcs.filter((a) => a.sweep > 40 * DEG && a.sweep < 110 * DEG);
  const doorFit = (k) => (swings.length < 2 ? 0 : swings.filter((a) => a.r * k >= 55 && a.r * k <= 110).length / swings.length);

  lines = lines.map((l) => (annotation.has(l) ? { ...l, annotation: true } : l));
  const bands = hatchBands(lines);
  const run = (scale) => {
    const hatch = hatchEvidence(bands, lines, scale);
    const inHatch = hatch.rings.length && fillIndex({ paths: [] }, pale, hatch.rings);
    const filled = (p) => (inHatch && inHatch(p)) || inFill(p);
    filled.tone = (p) => (inHatch && inHatch(p) ? 0 : inFill.tone(p));
    return recognizeAtScale(hatch.lines, arcs, scale, filled, options, lines.length, prims.texts);
  };

  // ambiguous units (mm vs cm labels): keep the reading with believable walls
  const runs = candidates.map((scale) => ({ scale, r: run(scale) }));
  // room labels (areas, "W x L", or the bare inside sizes sales sheets print)
  // against the rooms the walls enclose: a reading in its own right, and a
  // check on the others (room_scale.js)
  let rooms = options.cmPerUnit > 0 ? null : runsRoomScale(prims.texts || [], runs, axis);
  // bare sizes alone need five labels (three agree by chance too often), and
  // never displace a printed scale the dimensions confirmed
  const usableRooms = s => !!s && s.support >= (s.sizesOnly ? 5 : 3) && plausible(s.cmPerUnit);
  let roomsOk = usableRooms(rooms);
  const confirmed = candidates.some((c) => c.confidence >= 0.9);
  if (roomsOk && !confirmed && !runs.some((x) => Math.abs(x.scale.cmPerUnit / rooms.cmPerUnit - 1) < 0.03)) {
    const scale = { ...rooms, confidence: Math.min(1, rooms.support / 4) };
    runs.push({ scale, r: run(scale) });
  }
  const labelFit = (k) => (roomsOk && Math.abs(k / rooms.cmPerUnit - 1) <= 0.04 ? Math.min(1, rooms.support / 4) : 0);
  // the apartment area printed on the sheet ("שטח דירה 87 מ"ר"): a reading
  // whose wall footprint matches it is believed more, and when none does the
  // footprint itself gives the scale — sqrt(stated / footprint), iterated
  // because a wrong scale finds fewer walls (area_scale.js)
  const stated = options.cmPerUnit > 0 ? null : statedAreas(prims.texts || []).apartment;
  // a fit counts only when the walls span the drawing: at a wrong scale a
  // fragment (a logo, one wing) can match the stated area by chance
  const mainBox = stated ? mainDrawingBox(linesAll) : null;
  const areaOf = (x) => {
    if (x.area !== undefined) return x.area;
    const a = stated ? areaCheck(x.r.walls, x.r.cmPerUnit, stated) : null;
    const share = a ? footprintShare(a.footprint, x.r.cmPerUnit, mainBox) : 0;
    return (x.area = a && { ...a, share, fit: share < 0.3 ? 0 : a.fit });
  };
  // only where no reading is strong: a printed scale the dimensions confirm,
  // or four labels in tight agreement, outranks a stated area (which may be
  // gross, include storage, or meet a footprint that misses a wing)
  const strong = (roomsOk && rooms.support >= 4) || candidates.some((c) => c.confidence >= 0.9 || (c.source === "dimensions" && !c.loose && c.support >= 4));
  // a reading from the stated area and the drawing's size, for sheets where
  // every other cue misleads (it is refined below, and checked by the rooms)
  let seed = null;
  const k0 = stated && !strong ? seedScale(mainBox, stated) : null;
  if (k0 && plausible(k0) && !runs.some((x) => Math.abs(x.scale.cmPerUnit / k0 - 1) < 0.1)) {
    seed = { scale: { cmPerUnit: k0, source: "stated-area", support: 0, confidence: 0.5, area: stated }, r: null };
    seed.r = run(seed.scale);
    runs.push(seed);
  }
  if (stated && !strong && !runs.some((x) => areaOf(x)?.fit)) {
    // walls the recognizer misses shrink the footprint and push the suggested
    // scale up without end, so the drawing-size reading bounds the walk
    const near0 = k0 ? runs.find((x) => Math.abs(x.scale.cmPerUnit / k0 - 1) < 0.1) : null;
    let from = seed || near0 || runs.reduce((a, b) => (plausibility(b.r, extent) > plausibility(a.r, extent) ? b : a));
    for (let i = 0; i < 3; i++) {
      const k = areaOf(from)?.suggest;
      if (!k || !plausible(k) || (k0 && Math.abs(k / k0 - 1) > 0.25) || runs.some((x) => Math.abs(x.scale.cmPerUnit / k - 1) < 0.03)) break;
      from = { scale: { cmPerUnit: k, source: "stated-area", support: 0, confidence: 0.6, area: stated }, r: null };
      from.r = run(from.scale);
      runs.push(from);
      if (areaOf(from)?.fit) break;
    }
  }
  // the area-led runs may be the first to close the rooms
  if (seed && !roomsOk) {
    rooms = runsRoomScale(prims.texts || [], runs, axis);
    roomsOk = usableRooms(rooms);
    if (roomsOk && !runs.some((x) => Math.abs(x.scale.cmPerUnit / rooms.cmPerUnit - 1) < 0.03)) {
      const scale = { ...rooms, confidence: Math.min(1, rooms.support / 4) };
      runs.push({ scale, r: run(scale) });
    }
  }
  // printed scales captioning different drawings: the caption nearest the
  // plan is the plan's own (the others label elevations, details). "The
  // plan" is what every reading finds — a wrong scale adds walls elsewhere
  let nearest = null;
  const positioned = runs.filter((x) => x.scale.at && x.scale.at.length);
  if (positioned.length > 1) {
    // walls every reading found, matched by midpoint on a 2-unit grid
    const mid = (w) => ({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 });
    const cellOf = (x, y) => Math.floor(x / 2) + "," + Math.floor(y / 2);
    const grids = runs.slice(1).map((x) => {
      const g = new Map();
      for (const w of x.r.walls) {
        const m = mid(w), key = cellOf(m.x, m.y);
        if (!g.has(key)) g.set(key, []);
        g.get(key).push(m);
      }
      return g;
    });
    const found = (g, m) => {
      const cx = Math.floor(m.x / 2), cy = Math.floor(m.y / 2);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const o of g.get(cx + dx + "," + (cy + dy)) || []) if (Math.hypot(o.x - m.x, o.y - m.y) < 2) return true;
      }
      return false;
    };
    const common = runs[0].r.walls.filter((w) => grids.every((g) => found(g, mid(w))));
    if (common.length) {
      const core = boundsOf(common.flatMap((w) => [w.a, w.b]));
      const gapOf = (x) => Math.min(...x.scale.at.map((p) => Math.hypot(Math.max(core.x0 - p.x, 0, p.x - core.x1), Math.max(core.y0 - p.y, 0, p.y - core.y1))));
      const ranked = positioned.map((x) => ({ x, gap: gapOf(x) })).sort((p, q) => p.gap - q.gap);
      // only a clear winner: captions tied (both inside the plan, or as far)
      // say nothing about which drawing is which
      if (ranked[1].gap - ranked[0].gap > 10) nearest = ranked[0].x;
    }
  }
  // a footprint under half or over twice the stated area, or a fragment of
  // the drawing that matches it, is a wrong scale
  // (or walls mostly missed, which costs every reading alike)
  // the drawing-size reading does not depend on which walls were found, so
  // it settles readings whose footprints match the stated area by chance
  // four or more agreeing room labels outrank both (as they outrank a
  // stated area above, even when the rooms closed only on an area-led run)
  const roomsStrong = roomsOk && rooms.support >= 4;
  const nearSeed = (k) => (!roomsStrong && k0 && Math.abs(k / k0 - 1) <= 0.12 ? 1 : 0);
  const areaMiss = (x) => { const a = areaOf(x); return a && (a.ratio < 0.5 || a.ratio > 2 || a.share < 0.3) ? 1 : 0; };
  let result = null, bestScore = -Infinity;
  const scored = [];
  for (const x of runs) {
    const { scale, r } = x;
    const score = plausibility(r, extent) + 0.5 * doorFit(scale.cmPerUnit) + (scale.preferred ? 0.05 : 0) + (x === nearest ? 0.3 : 0) + (roomsStrong ? 0 : 0.6 * (areaOf(x)?.fit || 0) - 0.4 * areaMiss(x)) + 0.3 * nearSeed(scale.cmPerUnit) + 0.6 * labelFit(scale.cmPerUnit);
    scored.push({ cmPerUnit: +scale.cmPerUnit.toFixed(4), source: scale.source, support: scale.support, plausibility: +plausibility(r, extent).toFixed(3), doorFit: +doorFit(scale.cmPerUnit).toFixed(2), labels: labelFit(scale.cmPerUnit), area: areaOf(x)?.ratio ?? null, score: +score.toFixed(3) });
    if (score > bestScore) {
      bestScore = score;
      result = r;
    }
  }
  if (runs.length > 1) result.scale = { ...result.scale, alternatives: runs.length - 1 };

  // weak scales get a second opinion from the room labels
  if (!options.cmPerUnit && (result.scale.source === "door-swings" || result.scale.source === "none")) {
    const k0 = result.cmPerUnit;
    const unitWalls = result.walls.map((w) => ({ a: w.a, b: w.b, thickness: w.thickness / k0 }));
    const rooms = roomLabelScale(prims.texts || [], unitWalls, axis);
    if (rooms && rooms.support >= 2) result = run({ ...rooms, confidence: Math.min(1, rooms.support / 4) });
  }
  result.diagnostics = { ...result.diagnostics, scaleRuns: scored, segments: segments.length, lines: linesAll.length, arcs: arcs.length, axisDeg: axis / DEG, images: prims.images || 0 };
  // a scanned sheet: the plan is a picture inside the PDF, so the caller
  // should rasterize the page and use the image recognizer instead
  pruneFittings(result);
  result.rasterOnly = !result.walls.length && (prims.images || 0) > 0;
  return result;
}

// Which faces can bound a wall on this sheet. Section cuts — walls — are
// drawn with the heaviest pen in real use, or as a fill; things below the cut
// plane (balcony parapets, counters), tiles, fixtures, furniture and hatching
// use lighter pens. The heaviest pen is judged on long lines only (1.2 m and
// more), so short heavy strokes like door leaves don't set it; a pen counts
// as heavy from 0.75× that width. On a sheet drawn in one pen that is every
// pen, and nothing changes.
export function strongFaces(lines, k = 1) {
  const byWidth = new Map();
  let total = 0;
  for (const l of lines) {
    if (!(l.lineWidth > 0) || l.annotation || l.L * k < 120) continue;
    const w = Math.round(l.lineWidth * 20) / 20;
    byWidth.set(w, (byWidth.get(w) || 0) + l.L);
    total += l.L;
  }
  let heaviest = 0;
  for (const [w, L] of byWidth) if (L >= 0.02 * total && w > heaviest) heaviest = w;
  const minPen = 0.75 * heaviest;
  return (l) => !!l.fill || !!l.hatched || (l.lineWidth > 0 && l.lineWidth >= minPen);
}

// The edge of a floor (a tiled balcony) is no wall face on a sheet of filled
// walls: they have edges of their own. White walls may have no other face.
function withoutFloors(lines, k) {
  const breadth = (l) => (l.fill && isFinite(l.penWidth) ? l.penWidth * k : 0);
  const faces = lines.reduce((s, l) => s + (breadth(l) >= 6 && breadth(l) <= WALL_MAX_CM && l.L * k >= 60 ? l.L * k : 0), 0);
  if (faces < FILLED_FACES_MIN_CM) return lines;
  return lines.filter((l) => l.lineWidth > 0 || breadth(l) <= FLOOR_MIN_CM);
}

function recognizeAtScale(allLines, arcs, scale, inFill, options, lineCount, texts) {
  const k = scale.cmPerUnit;
  // seams first: a wall drawn as several adjacent fill strips must lose its
  // inner edges before the hatch test counts lines
  const lines = removeHatching(removeSeams(withoutFloors(allLines, k), inFill, k), HATCH_PITCH_MAX_CM / k);
  const hatched = lines.some((l) => l.hatched);
  const groups = byDirection(lines);
  const strong = options.allFaces ? () => true : strongFaces(lines, k);
  const trace = options.debug ? [] : null;
  const snap = (stage, walls) => {
    if (trace) trace.push({ stage, walls: walls.map((w) => (w.a && w.b ? { a: w.a, b: w.b, thickness: w.thickness } : { a: endpoint(w, w.t0), b: endpoint(w, w.t1), thickness: w.thickness, styles: w.styles })) });
    return walls;
  };
  let strokeOnly = false;
  const build = (faceOk, poche = false, preferCut = false) => {
    const paired = pairFaces(lines, groups, k, inFill, faceOk, strong, preferCut, poche);
    const strokes = strokeWalls(lines, paired.used, k, faceOk, paired.walls.length === 0);
    strokeOnly = paired.walls.length === 0 && strokes.length > 0;
    let walls = snap("pairs", paired.walls.concat(strokes));
    walls = snap("merged", mergeWalls(walls, Math.max(1, 30 / k)));
    // shorter than thick: the gap between a wall end and a jamb, not a wall
    // (and it must go before containment, or it swallows the real wall)
    walls = snap("long-enough", walls.filter((w) => w.t1 - w.t0 >= Math.max(0.6 * w.thickness, 8 / k)));
    walls = snap("uncontained", pruneContained(walls));
    walls = snap("leaves", mergeLeaves(walls, k));
    walls = snap("no-glazing", dropGlazingStacks(walls, k));
    const joined = joinOpenings(walls, lines, groups, arcs, k, hatched);
    walls = snap("joined", mergeWalls(joined.walls, Math.max(1, 30 / k)));
    if (poche) for (const w of glazedWalls(walls, lines, k, inFill.tone)) {
      walls.push(w);
      joined.openings.push({ type: "window", th: w.th, c: w.c, t: (w.t0 + w.t1) / 2, width: w.t1 - w.t0, door: null, glazing: 2 });
    }
    // openings sit on the wall line they were found on
    for (const op of joined.openings) {
      op.wall = walls.find((w) => w.th === op.th && Math.abs(w.c - op.c) < 0.3 * w.thickness && op.t >= w.t0 && op.t <= w.t1) || null;
    }
    let healed = snap("healed", healJunctions(walls, k));
    // a sheet that draws its walls as poché draws (nearly) all of them that
    // way: an unfilled wall there has to span between other walls, as a real
    // outline partition does; a sofa or a glazing pair touches at most one
    if (poche) {
      // A white wall mask can sit over a fully outlined furniture drawing.
      // Unfilled contours there cannot vouch for one another.
      const hosts = lines.some(l => l.fill && luminance(l.fill) >= 245) ? healed.filter(w => w.filled) : healed;
      healed = snap("anchored", healed.filter(w => w.filled || (anchored(w.a, w, hosts, k) && anchored(w.b, w, hosts, k))));
    }
    return { healed: snap("network", keepMainNetwork(healed, k, arcs)), openings: joined.openings };
  };
  const first = build(() => true);
  const styleLength = new Map();
  let total = 0, filledLength = 0;
  for (const w of first.healed) {
    const L = len(sub(w.b, w.a));
    total += L;
    if (w.filled) filledLength += L;
    // A junction can stretch a short mark to the next centreline.
    // Only the original run contributes to the sheet's pen weights.
    const drawn = w.line.t1 - w.line.t0;
    for (const key of new Set(w.line.styles || [])) styleLength.set(key, (styleLength.get(key) || 0) + drawn);
  }
  const top = Math.max(0, ...styleLength.values());
  // Hatch faces already qualify directly. Require more support before
  // admitting a secondary pen everywhere (often a fixture or dimension).
  const minSupport = (hatched ? 0.2 : 0.15) * top;
  const wallStyles = new Set([...styleLength].filter(([, v]) => v >= minSupport).map(([key]) => key));
  // Section hatching is often reserved for concrete only. Keep outline
  // partitions unless the drawing is overwhelmingly filled.
  const poche = total > 0 && filledLength >= (hatched ? 0.75 : 0.45) * total;
  // A rare cut pen can mark just the outside edge of a glazed facade.
  // Admit the individual stroke only where it bounds actual fill.
  let cutWidth = 0;
  if (poche) for (const l of lines) if (l.lineWidth > cutWidth && wallStyles.has(styleKey(l))) cutWidth = l.lineWidth;
  const supported = l => l.hatched || wallStyles.has(styleKey(l)) ||
    (poche && !l.fill && l.lineWidth > cutWidth && strong(l) && l.L * k >= 120 && bordersFill(l, inFill));
  const second = wallStyles.size ? build(supported, poche, hatched) : first;
  // Shading behind a heading stands alone; a tagged pier meets a wall.
  const healed = distinctWalls(second.healed.filter(w => !textBand(w.line, texts) ||
    anchored(w.a, w, second.healed, k) || anchored(w.b, w, second.healed, k)), k, wallStyles, ANGLE_TOL);
  const lineIndex = new Map(healed.map((w, i) => [w.line, i]));
  const openings = second.openings.filter((op) => op.wall && lineIndex.has(op.wall)).map((op) => ({
    type: op.type,
    center: endpoint(op.wall, op.t),
    width: op.width * k,
    wall: lineIndex.get(op.wall),
    hinge: op.door ? op.door.hinge : undefined,
    double: op.door && op.door.double ? true : undefined,
    swing: op.door ? op.door.swing : undefined,
    glazing: op.glazing,
  }));
  return {
    cmPerUnit: k,
    scale,
    walls: healed.map((w) => ({ a: w.a, b: w.b, thickness: w.thickness * k, filled: w.filled, styles: w.line.styles || [] })),
    openings,
    trace,
    diagnostics: { wallStyles: [...wallStyles], poche, strokeOnly, hatchRemoved: lineCount - lines.length },
  };
}

// ------------------------------------------------- annotation-tool helpers

/**
 * Every face pair (and wide stroke) the first pass would consider at a given
 * scale, merged but before any pruning — the menu ground-truth annotation
 * (tools/plan_gt.mjs) picks real walls from. Sheet units; thickness in units.
 */
export function wallCandidates(sheet, cmPerUnit) {
  const k = cmPerUnit;
  const { prims, pale, segments, arcs } = drawingInk(sheet);
  const lines = removeHatching(mergeCollinear(snapAngles(segments.map(lineOf))), HATCH_PITCH_MAX_CM / k);
  const groups = byDirection(lines);
  const paired = pairFaces(lines, groups, k, fillIndex(prims, pale), () => true);
  const walls = mergeWalls(paired.walls.concat(strokeWalls(lines, paired.used, k, () => true, paired.walls.length === 0)), Math.max(1, 30 / k));
  return {
    walls: walls.map((w) => ({ a: endpoint(w, w.t0), b: endpoint(w, w.t1), thickness: w.thickness, filled: w.filled })),
    lines: lines.map((l) => ({ a: l.a, b: l.b, th: l.th, c: l.c, t0: l.t0, t1: l.t1, styleKey: styleKey(l) })),
    arcs,
  };
}

/** Snap wall ends onto the centrelines they butt into (sheet units). */
export function healWalls(walls, cmPerUnit) {
  const internal = walls.map((w) => {
    const l = lineOf({ a: w.a, b: w.b });
    return { th: l.th, u: l.u, n: l.n, c: l.c, t0: l.t0, t1: l.t1, thickness: w.thickness };
  });
  return healJunctions(internal, cmPerUnit).map((w) => ({ a: w.a, b: w.b, thickness: w.thickness }));
}

/** Sheet units → centimetres about `origin` (sheet units), x right, z down. */
export function planToCentimetres(plan, origin = { x: 0, y: 0 }) {
  const k = plan.cmPerUnit;
  const P = (p) => ({ x: (p.x - origin.x) * k, z: (p.y - origin.y) * k });
  return {
    cmPerPx: k,
    walls: plan.walls.map((w) => ({ a: P(w.a), b: P(w.b), thickness: w.thickness })),
    openings: plan.openings.map((o) => ({ type: o.type, center: P(o.center), width: o.width, wall: o.wall, hinge: o.hinge, swing: o.swing, double: o.double })),
  };
}

/**
 * A recognized plan as the planner's own wall graph ({ nodes, walls,
 * openings, nextId }), through js/cad_to_walls.js so junction splitting and
 * opening placement are the same as every other CAD import. Centred on the
 * walls' bounding box; doors keep their hinge side and swing (plan2d's
 * swingDir: L/R = hinge at the wall's a/b end, OUT = towards the wall's left
 * normal). Walls arrive already paired, so pairing is switched off.
 */
export function vectorPlanToPlanner(plan, options = {}) {
  const wb = boundsOf(plan.walls.flatMap((w) => [w.a, w.b]));
  const origin = plan.walls.length ? { x: (wb.x0 + wb.x1) / 2, y: (wb.y0 + wb.y1) / 2 } : { x: 0, y: 0 };
  const rec = planToCentimetres(plan, origin);
  const records = rec.openings.map((o, i) => ({ id: i, type: o.type, center: o.center, width: o.width,
    height: o.type === "window" ? 120 : 205, sill: o.type === "window" ? 90 : 0 }));
  const graph = convertCadToWalls(
    { lines: rec.walls.map((w) => ({ a: w.a, b: w.b, thickness: Math.round(w.thickness * 10) / 10, layer: "walls" })), doors: records },
    { singleLineWalls: true, minWidth: Infinity, nodeTolerance: 2, firstId: options.firstId, height: options.height, phase: options.phase || "existing" },
  );
  // convertCadToWalls keeps record order (minus rejects); re-attach swing by
  // nearest centre, which is unambiguous since openings never overlap
  const byId = new Map(graph.walls.map((w) => [w.id, w]));
  for (const op of graph.openings) {
    const w = byId.get(op.wall), a = graph.nodes[w.a], b = graph.nodes[w.b];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const c = { x: a.x + ((b.x - a.x) * op.s) / L, z: a.z + ((b.z - a.z) * op.s) / L };
    let best = null, bd = Infinity;
    rec.openings.forEach((o) => {
      const d = Math.hypot(o.center.x - c.x, o.center.z - c.z);
      if (d < bd) { bd = d; best = o; }
    });
    if (!best || best.type !== "door" || !best.hinge) continue;
    // the recognizer's frame runs along its own wall line; flip both senses
    // when the converted wall points the other way
    const src = plan.walls[best.wall];
    const su = { x: src.b.x - src.a.x, z: src.b.y - src.a.y };
    const same = su.x * (b.x - a.x) + su.z * (b.z - a.z) >= 0;
    const atStart = (best.hinge === "start") === same;
    const out = (best.swing > 0) === same;
    // a pair of leaves: the planner's double door, opening to the same side
    if (best.double) op.isDouble = true;
    op.swingDir = (atStart ? "L" : "R") + "_" + (out ? "OUT" : "IN");
  }
  return { ...graph, origin, cmPerUnit: plan.cmPerUnit };
}
