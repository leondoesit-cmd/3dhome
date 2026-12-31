/* What a drawing sheet, and a sheet-metal flat pattern, look like as DXF.
   The sheet goes out from the same scene the canvas and the SVG draw, so the
   three always agree; this module sorts its items onto layers, turns paper
   millimetres into drawing units and gives curves their identity back. */
import { DxfDocument } from "./dxf_writer.js";
import { TEXT_SIZES, scaleLabel, scaleValue } from "../cad_sheet.js";
import { resolveDimAnchor } from "../cad_sheet/dims.js";

const TAU = Math.PI * 2;
export const DXF_LAYERS = Object.freeze({
  VISIBLE:   { color: 7, weight: 0.5 },
  HIDDEN:    { color: 8, weight: 0.25, linetype: "HIDDEN" },
  CENTER:    { color: 1, weight: 0.25, linetype: "CENTER" },
  PHANTOM:   { color: 6, weight: 0.25, linetype: "PHANTOM" },
  SECTION:   { color: 4, weight: 0.5, linetype: "PHANTOM" },
  HATCH:     { color: 9, weight: 0.18 },
  DIMENSION: { color: 3, weight: 0.25 },
  SYMBOL:    { color: 2, weight: 0.25 },
  SYMBOL_DASHED: { color: 2, weight: 0.25, linetype: "HIDDEN" },
  TEXT:      { color: 7, weight: 0.25 },
  BORDER:    { color: 5, weight: 0.35 },
});
// Pen down, pen up, in millimetres of paper: the sheet's own dash patterns.
const LINETYPES = { HIDDEN: [2.4, -1.2], CENTER: [7, -1.6, 1.6, -1.6], PHANTOM: [10, -2, 2, -2, 2, -2] };
const STYLE_LAYER = { outline: "VISIBLE", section: "VISIBLE", hidden: "HIDDEN", center: "CENTER", phantom: "PHANTOM", cutline: "SECTION", detail: "SECTION", hatch: "HATCH", border: "BORDER", frame: "BORDER", thin: "BORDER" };
const CAP = 0.72;                 // a capital's height as a share of the font size the sheet states

export function dxfLayerOf(item) {
  if (item.dimId) return "DIMENSION";
  if (item.type === "text") return "TEXT";
  if (item.annotationId && STYLE_LAYER[item.style] === "BORDER") return "BORDER";
  // An ISO weld's identification line says which side the weld is on by being dashed.
  if (item.annotationId && item.style === "dimRef") return "SYMBOL_DASHED";
  if (item.annotationId || item.noteId) return "SYMBOL";
  return STYLE_LAYER[item.style] || "SYMBOL";
}

/* ---- curves back from their chords ---------------------------------------- */

function circleThrough(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const sq = (p) => p[0] * p[0] + p[1] * p[1];
  const x = (sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d;
  const y = (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d;
  return { x, y, r: Math.hypot(a[0] - x, a[1] - y) };
}

const MAX_TURN = 26 * Math.PI / 180;      // a polygon of 14 sides or more is a curve somebody meshed

/** Loose segments [[x,y],[x,y]] → lines, arcs, circles and smooth polylines.
 * Arc vertices lie ON the curve, so the fit is exact to the mesh's precision
 * and a real polygon (whose corners turn further) stays a polygon. */
export function recoverCurves(segments) {
  const key = (p) => Math.round(p[0] * 1e4) + "," + Math.round(p[1] * 1e4), nodes = new Map(), used = new Array(segments.length).fill(false);
  segments.forEach((segment, i) => segment.forEach((p, end) => { const k = key(p); if (!nodes.has(k)) nodes.set(k, []); nodes.get(k).push([i, end]); }));
  const direction = (from, to) => Math.atan2(to[1] - from[1], to[0] - from[0]);
  const bend = (a, b) => { let d = b - a; while (d > Math.PI) d -= TAU; while (d <= -Math.PI) d += TAU; return d; };
  // Walk on from the end of a chain while exactly one other segment continues it smoothly.
  const extend = (points) => {
    for (;;) {
      const last = points.at(-1), around = nodes.get(key(last));
      if (around.length !== 2) return;
      const next = around.find(([i]) => !used[i]);
      if (!next) return;
      const to = segments[next[0]][1 - next[1]];
      if (Math.abs(bend(direction(points.at(-2), last), direction(last, to))) > MAX_TURN) return;
      used[next[0]] = true;
      points.push(to);
    }
  };
  const out = [];
  segments.forEach((segment, i) => {
    if (used[i]) return;
    used[i] = true;
    const points = [segment[0], segment[1]];
    extend(points);
    points.reverse();
    extend(points);
    out.push(...splitChain(points, key(points[0]) === key(points.at(-1)), bend, direction));
  });
  return out;
}

function splitChain(points, closed, bend, direction) {
  const out = [], n = points.length;
  let plain = [points[0]];
  const flush = () => {
    if (plain.length > 5 && plain.slice(2).some((p, i) => Math.abs(bend(direction(plain[i], plain[i + 1]), direction(plain[i + 1], p))) > 1e-4)) out.push({ type: "polyline", points: plain });
    else for (let i = 1; i < plain.length; i++) out.push({ type: "line", a: plain[i - 1], b: plain[i] });
  };
  for (let i = 0; i < n - 1;) {
    const fit = i + 4 < n && circleThrough(points[i], points[i + 1], points[i + 2]);
    let end = i;
    if (fit && fit.r < 1e6) {
      const tolerance = Math.max(3e-4, fit.r * 3e-5), on = (p) => Math.abs(Math.hypot(p[0] - fit.x, p[1] - fit.y) - fit.r) <= tolerance;
      const side = Math.sign(bend(direction(points[i], points[i + 1]), direction(points[i + 1], points[i + 2])));
      end = i + 2;
      while (end + 1 < n && on(points[end + 1]) && Math.sign(bend(direction(points[end - 1], points[end]), direction(points[end], points[end + 1]))) === side) end++;
      if (end - i >= 4) {
        flush();
        /* Refit on the far points: three neighbouring chords fix the centre of
           a large arc only to the noise of their coordinates. */
        const whole = closed && i === 0 && end === n - 1;
        const best = circleThrough(points[i], points[i + Math.floor((end - i) / 3)], points[i + Math.floor((end - i) * 2 / 3)]) || fit;
        if (whole) out.push({ type: "circle", x: best.x, y: best.y, r: best.r });
        else {
          const at = (p) => Math.atan2(p[1] - best.y, p[0] - best.x);
          out.push({ type: "arc", x: best.x, y: best.y, r: best.r, a0: at(points[side > 0 ? i : end]), a1: at(points[side > 0 ? end : i]) });
        }
        plain = [points[end]];
        i = end;
        continue;
      }
    }
    plain.push(points[i + 1]);
    i++;
  }
  flush();
  return out;
}

/** Touching arcs of one circle become one arc, a full turn a circle. */
export function joinArcs(arcs) {
  const groups = new Map(), out = [];
  for (const arc of arcs) {
    const k = [arc.x, arc.y, arc.r].map((value) => Math.round(value * 1e3)).join(",");
    if (!groups.has(k)) groups.set(k, []);
    const start = ((arc.a0 % TAU) + TAU) % TAU;
    groups.get(k).push({ ...arc, a0: start, a1: start + (((arc.a1 - arc.a0) % TAU) + TAU) % TAU });
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.a0 - b.a0);
    const slack = Math.max(1e-6, 2e-4 / list[0].r), joined = [list[0]];
    for (const arc of list.slice(1)) {
      const last = joined.at(-1);
      if (arc.a0 <= last.a1 + slack) last.a1 = Math.max(last.a1, arc.a1);
      else joined.push(arc);
    }
    const first = joined[0], last = joined.at(-1);
    if (joined.length > 1 && first.a0 + TAU <= last.a1 + slack) { last.a1 = Math.max(last.a1, first.a1 + TAU); joined.shift(); }
    for (const arc of joined) out.push(arc.a1 - arc.a0 >= TAU - slack ? { type: "circle", x: arc.x, y: arc.y, r: arc.r } : { type: "arc", x: arc.x, y: arc.y, r: arc.r, a0: arc.a0, a1: arc.a1 });
  }
  return out;
}

/* The straight edges the model names in a view, in sheet millimetres: facets
   drawn on purpose, which curve recovery must not round off. */
function straightEdges(place, index) {
  const basis = place?.projection?.basis, out = [];
  if (!index || !basis || place.foreign || place.projection.breakMap || place.projection.nonlinearProjection) return out;
  for (const [pid, entry] of index) {
    if (entry.kind !== "edge" || entry.descriptor?.curve !== "line") continue;
    const [a, b] = ["a", "b"].map((at) => { const p = resolveDimAnchor({ pid, kind: "edge", at }, index, basis); return p && place.toSheet(p); });
    if (a && b && Math.hypot(b.x - a.x, b.y - a.y) > 1e-6) out.push({ a, b });
  }
  return out;
}

function liesOn({ a, b }, x, y) {
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy), t = ((x - a.x) * dx + (y - a.y) * dy) / length;
  return t >= -1e-3 && t <= length + 1e-3 && Math.abs((x - a.x) * dy - (y - a.y) * dx) / length <= 1e-3;
}

/* ---- the sheet ------------------------------------------------------------- */

const ATTACH_COLUMN = { start: 0, middle: 1, end: 2 }, ATTACH_ROW = { top: 1, alphabetic: 7, bottom: 7 };

function mapped(item, map) {
  const point = (x, y) => map(x, y);
  if (item.type === "line") return { type: "line", a: point(item.x1, item.y1), b: point(item.x2, item.y2) };
  if (item.type === "circle") { const [x, y] = point(item.cx, item.cy); return { type: "circle", x, y, r: item.r * map.k }; }
  if (item.type === "arc") {
    // Sheet angles run clockwise on paper (y down); DXF arcs run anticlockwise (y up).
    const [x, y] = point(item.cx, item.cy), forward = !item.anticlockwise;
    return { type: "arc", x, y, r: item.r * map.k, a0: forward ? -item.a1 : -item.a0, a1: forward ? -item.a0 : -item.a1 };
  }
  return null;
}

/** The sheet as DXF.
 * @param options {unit: "mm"|"in", scale: "paper"|"model", viewId}
 *   paper: at the size it prints. model: full size, 1:1. viewId: that view
 *   alone, its lower left corner at 0,0, instead of the whole sheet.
 * @returns {dxf, layers: {name: entity count}, skipped: {shaded, images},
 *           otherScales: [labels of views not at the sheet's scale]} */
export function sceneToDxf(scene, { unit = "mm", scale = "paper", viewId = null } = {}) {
  const view = viewId ? scene.views.find((entry) => entry.id === viewId) : null;
  if (viewId && !view) throw new Error("View not found on the sheet");
  const drawn = view ? view.scale : scaleValue(scene.scale);
  const k = (scale === "model" ? 1 / drawn : 1) / (unit === "in" ? 25.4 : 1);
  const origin = view ? { x: view.box.x, y: view.box.y + view.box.h } : { x: 0, y: scene.paper.h };
  const map = Object.assign((x, y) => [(x - origin.x) * k, (origin.y - y) * k], { k });
  const out = new DxfDocument({ unit, layers: DXF_LAYERS, linetypes: Object.fromEntries(Object.entries(LINETYPES).map(([name, pattern]) => [name, pattern.map((part) => part * k)])) });
  const skipped = { shaded: 0, images: 0 }, strokes = new Map(), straight = new Map();
  const isStraight = (item) => {
    if (!straight.has(item.viewId)) straight.set(item.viewId, straightEdges(scene.views.find((entry) => entry.id === item.viewId), scene.topologyIndex));
    return straight.get(item.viewId).some((edge) => liesOn(edge, item.x1, item.y1) && liesOn(edge, item.x2, item.y2));
  };
  const emit = (layer, shape) => {
    if (shape.type === "line") { if (Math.hypot(shape.b[0] - shape.a[0], shape.b[1] - shape.a[1]) > 1e-9) out.line(layer, ...shape.a, ...shape.b); }
    else if (shape.type === "circle") out.circle(layer, shape.x, shape.y, shape.r);
    else if (shape.type === "arc") out.arc(layer, shape.x, shape.y, shape.r, shape.a0, shape.a1);
    else out.polyline(layer, shape.points);
  };
  for (const item of scene.items) {
    if (view && item.viewId !== viewId && item.viewLabel !== viewId && item.ofView !== viewId) continue;
    if (item.style === "paper") continue;
    if (item.type === "image") { skipped.images++; continue; }
    if (item.shaded) { skipped.shaded++; continue; }
    const layer = dxfLayerOf(item);
    if (item.type === "text") {
      if (!item.text) continue;
      const [x, y] = map(item.x, item.y);
      out.text(layer, x, y, item.text, { height: (item.size || TEXT_SIZES.meta) * CAP * k, rotate: -(item.rotate || 0),
        attach: (ATTACH_ROW[item.baseline] ?? 7) + (ATTACH_COLUMN[item.anchor] ?? 0) });
    } else if (item.type === "rect") {
      out.polyline(layer, [map(item.x, item.y + item.h), map(item.x + item.w, item.y + item.h), map(item.x + item.w, item.y), map(item.x, item.y)], true);
    } else if (item.type === "poly") {
      const points = item.pts.map((p) => map(p.x, p.y));
      if (item.fill && item.closed) out.fill(layer, points); else out.polyline(layer, points, !!item.closed);
    } else if (item.type === "ellipse") {
      const [x, y] = map(item.cx, item.cy), full = Math.abs(item.a1 - item.a0) >= TAU - 1e-10, turn = (a) => ((a % TAU) + TAU) % TAU;
      const [a0, a1] = item.anticlockwise ? [-item.a0, -item.a1] : [-item.a1, -item.a0];
      out.ellipse(layer, x, y, item.rx * k * Math.cos(item.rotation), -item.rx * k * Math.sin(item.rotation), item.ry / item.rx, full ? 0 : turn(a0), full ? TAU : turn(a1));
    } else {
      const shape = mapped(item, map);
      if (!shape) continue;
      // Model edges are gathered per view and pen, so a curve cut into pieces is whole again.
      if (["outline", "hidden", "section"].includes(item.style) && item.viewId && shape.type !== "circle" && !(shape.type === "line" && isStraight(item))) {
        const group = item.viewId + "|" + item.style;
        if (!strokes.has(group)) strokes.set(group, { layer, lines: [], arcs: [] });
        strokes.get(group)[shape.type === "line" ? "lines" : "arcs"].push(shape);
      } else emit(layer, shape);
    }
  }
  for (const { layer, lines, arcs } of strokes.values()) {
    // Curve recovery compares coordinates, so it runs in paper millimetres.
    const curves = recoverCurves(lines.map(({ a, b }) => [a.map((c) => c / k), b.map((c) => c / k)]));
    const back = (p) => p.map((c) => c * k), found = [];
    for (const curve of curves) {
      if (curve.type === "line") emit(layer, { type: "line", a: back(curve.a), b: back(curve.b) });
      else if (curve.type === "polyline") emit(layer, { type: "polyline", points: curve.points.map(back) });
      else if (curve.type === "circle") emit(layer, { type: "circle", x: curve.x * k, y: curve.y * k, r: curve.r * k });
      else found.push({ ...curve, x: curve.x * k, y: curve.y * k, r: curve.r * k });
    }
    for (const arc of joinArcs(found.concat(arcs))) emit(layer, arc);
  }
  const layers = {};
  for (const entity of out.entities) layers[entity.layer] = (layers[entity.layer] || 0) + 1;
  const otherScales = view || scale !== "model" ? [] : scene.views.filter((entry) => Math.abs(entry.scale - drawn) > 1e-9)
    .map((entry) => (entry.view.label || entry.view.dir) + " " + scaleLabel(entry.view.scale || entry.scale));
  return { dxf: out.toString(), layers, skipped, otherScales };
}

/* ---- sheet metal ------------------------------------------------------------ */

export const FLAT_LAYERS = Object.freeze({
  CUT:       { color: 7, weight: 0.35 },
  BEND_UP:   { color: 5, weight: 0.18, linetype: "CENTER" },
  BEND_DOWN: { color: 1, weight: 0.18, linetype: "HIDDEN" },
  NOTES:     { color: 3, weight: 0.18 },
});

/** A flat pattern (js/cad_sheet_metal.js flatPattern, centimetres) as a DXF a
 * laser and a press brake can both read: true size, the blank as one closed
 * polyline on CUT, each bend's centre line on BEND_UP or BEND_DOWN with its
 * note beside it on NOTES. A positive bend angle folds up, towards the viewer. */
export function flatPatternDxf(pattern, { unit = "mm", name = "", material = "", hemDown = false } = {}) {
  const k = unit === "in" ? 1 / 2.54 : 10, digits = unit === "in" ? 3 : 2;
  const x0 = Math.min(...pattern.outline.map((p) => p.x)), y0 = Math.min(...pattern.outline.map((p) => p.y));
  const at = (p) => [(p.x - x0) * k, (p.y - y0) * k], value = (cm) => String(Number((cm * k).toFixed(digits)));
  const w = Math.max(...pattern.outline.map((p) => at(p)[0])), h = Math.max(...pattern.outline.map((p) => at(p)[1]));
  const millimetre = unit === "in" ? 1 / 25.4 : 1, height = Math.max(1.5 * millimetre, Math.min(3.5 * millimetre, Math.min(w, h) * .05));
  const out = new DxfDocument({ unit, layers: FLAT_LAYERS, linetypes: { HIDDEN: [3 * millimetre, -1.5 * millimetre], CENTER: [8 * millimetre, -2 * millimetre, 2 * millimetre, -2 * millimetre] } });
  out.polyline("CUT", pattern.outline.map(at), true);
  for (const { points, circle } of pattern.cutouts || []) {
    if (circle) out.circle("CUT", ...at(circle), circle.r * k);
    else out.polyline("CUT", points.map(at), true);
  }
  const notes = [];
  for (const bend of pattern.bends) {
    const up = Number(bend.angle) >= 0 && !(hemDown && bend.kind === "rolled-hem"), a = at(bend.line[0]), b = at(bend.line[1]);
    out.line(up ? "BEND_UP" : "BEND_DOWN", ...a, ...b);
    const note = (bend.kind === "hem" ? "HEM " : bend.kind === "rolled-hem" ? "ROLL " : "") + (up ? "UP " : "DOWN ") + Number(Math.abs(bend.angle).toFixed(2)) + "° R" + value(bend.radius);
    let angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (angle > Math.PI / 2 + 1e-9 || angle <= -Math.PI / 2 + 1e-9) angle += angle > 0 ? -Math.PI : Math.PI;
    out.text("NOTES", (a[0] + b[0]) / 2 - Math.sin(angle) * height * .5, (a[1] + b[1]) / 2 + Math.cos(angle) * height * .5, note, { height, rotate: angle * 180 / Math.PI, attach: 8 });
    notes.push(note);
  }
  const rule = pattern.unfoldRule || {};
  const summary = [name, material, "T " + value(pattern.thickness) + " " + unit,
    rule.type === "table" ? "BEND TABLE " + (rule.name || "") : "K " + rule.kFactor, "BLANK " + Number(w.toFixed(digits)) + " x " + Number(h.toFixed(digits)) + " " + unit].filter(Boolean).join("\n");
  out.text("NOTES", 0, -height * 1.5, summary, { height, attach: 1 });
  return { dxf: out.toString(), notes, width: w, height: h };
}
