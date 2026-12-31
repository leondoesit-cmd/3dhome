/* Drafting symbols on a sheet: feature control frames and datum features
   (ISO 1101 / ASME Y14.5), surface texture (ISO 1302 / ASME Y14.36) and weld
   symbols (ISO 2553 system A / AWS A2.4).

   Every symbol is emitted as the sheet's own primitives in paper millimetres
   (x right, y down), never as font glyphs: the canvas, the SVG page and the
   DXF then show the same strokes, whatever fonts the reader has. Nothing here
   reads a mesh or the DOM. js/cad_sheet/annotations.js places the results. */
import { ARROW_LENGTH, ARROW_WIDTH, LINE_STYLES, TEXT_SIZES, circle, line, poly, rect, text } from "../cad_sheet.js";
import { sheetTextWidth } from "../cad_sheet/title.js";

const TAU = Math.PI * 2, TAN60 = Math.tan(Math.PI / 3);
const arc = (cx, cy, r, a0, a1, style) => ({ type: "arc", cx, cy, r, a0, a1, style });
const label = (x, y, value, options = {}) =>
  text(x, y, value, { size: TEXT_SIZES.dim, color: LINE_STYLES.dim.color, ...options });
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };
const clean = (value, limit = 60) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);

/* ---- feature control frames --------------------------------------------- */

/* datums: "none" for form tolerances, "required" where the tolerance has no
   meaning without one, "optional" for position and profile.
   zone: whether the tolerance zone may be cylindrical (⌀).
   size: whether the feature can be a feature of size, i.e. take Ⓜ or Ⓛ. */
export const GDT_CHARACTERISTICS = Object.freeze({
  straightness:     { datums: "none",     zone: true,  size: true },
  flatness:         { datums: "none",     zone: false, size: true },
  circularity:      { datums: "none",     zone: false, size: false },
  cylindricity:     { datums: "none",     zone: false, size: false },
  profileLine:      { datums: "optional", zone: false, size: false },
  profileSurface:   { datums: "optional", zone: false, size: false },
  angularity:       { datums: "required", zone: true,  size: true },
  perpendicularity: { datums: "required", zone: true,  size: true },
  parallelism:      { datums: "required", zone: true,  size: true },
  position:         { datums: "optional", zone: true,  size: true },
  concentricity:    { datums: "required", zone: true,  size: false },
  symmetry:         { datums: "required", zone: false, size: false },
  circularRunout:   { datums: "required", zone: false, size: false },
  totalRunout:      { datums: "required", zone: false, size: false },
});

export const GDT_MODIFIERS = Object.freeze(["", "M", "L"]);
const DATUM_LETTERS = /^[A-HJ-NPR-Z]{1,2}(-[A-HJ-NPR-Z]{1,2})?$/;    // no I, O, Q

/** A feature control frame's record, checked. Lengths are centimetres, the
 * model's own unit, so a sheet switched from mm to inches still says the same
 * tolerance. Throws an Error whose `code` names the rule that was broken. */
export function validateControlFrame(value) {
  const rule = GDT_CHARACTERISTICS[value?.characteristic];
  if (!rule) fail("gdtCharacteristic");
  const tolerance = Number(value.tolerance);
  if (!(Number.isFinite(tolerance) && tolerance > 0)) fail("gdtTolerance");
  const modifier = GDT_MODIFIERS.includes(value.modifier) ? value.modifier : "";
  if (value.diameter && !rule.zone) fail("gdtDiameter");
  if (modifier && !rule.size) fail("gdtModifier");
  const projected = Number(value.projected) || 0;
  if (projected < 0) fail("gdtProjected");
  if (projected && !["position", "perpendicularity", "parallelism", "angularity"].includes(value.characteristic)) fail("gdtProjected");
  const datums = [];
  let ended = false;
  for (const entry of (value.datums || []).slice(0, 3)) {
    const letter = clean(entry?.letter, 5).toUpperCase();
    if (!letter) { ended = true; continue; }
    if (ended) fail("gdtDatumOrder");
    if (!DATUM_LETTERS.test(letter)) fail("gdtDatumLetter");
    if (datums.some((datum) => datum.letter === letter)) fail("gdtDatumRepeat");
    datums.push({ letter, modifier: GDT_MODIFIERS.includes(entry.modifier) ? entry.modifier : "" });
  }
  if (rule.datums === "none" && datums.length) fail("gdtDatumForbidden");
  if (rule.datums === "required" && !datums.length) fail("gdtDatumRequired");
  // A datum modifier refers to a size boundary, which runout never uses.
  if (/Runout$/.test(value.characteristic) && datums.some((datum) => datum.modifier)) fail("gdtModifier");
  return {
    characteristic: value.characteristic, tolerance, diameter: !!value.diameter, modifier, projected, datums,
    above: clean(value.above), below: clean(value.below),
  };
}

/* One characteristic, centred on (cx, cy), about `s` millimetres across. */
export function gdtGlyph(kind, cx, cy, s, style = "dim") {
  const h = s / 2, L = (x1, y1, x2, y2) => line(cx + x1 * h, cy + y1 * h, cx + x2 * h, cy + y2 * h, style);
  const C = (r, x = 0) => circle(cx + x * h, cy, r * h, style);
  const slantedArrow = (x) => [L(x - .55, .85, x + .4, -.75),
    glyphArrow(cx + (x + .4) * h, cy - .75 * h, .95, -1.6, s * .28)];
  if (kind === "straightness") return [L(-1, 0, 1, 0)];
  if (kind === "flatness") return [L(-1, .5, .4, .5), L(.4, .5, 1, -.5), L(1, -.5, -.4, -.5), L(-.4, -.5, -1, .5)];
  if (kind === "circularity") return [C(.8)];
  if (kind === "cylindricity") return [C(.52), L(-1, .8, -.05, -.8), L(.05, .8, 1, -.8)];
  if (kind === "profileLine") return [arc(cx, cy + .45 * h, .95 * h, Math.PI, TAU, style)];
  if (kind === "profileSurface") return [arc(cx, cy + .45 * h, .95 * h, Math.PI, TAU, style), L(-.95, .45, .95, .45)];
  if (kind === "angularity") return [L(1, .6, -1, .6), L(-1, .6, .8, -.6)];
  if (kind === "perpendicularity") return [L(-.9, .8, .9, .8), L(0, .8, 0, -.8)];
  if (kind === "parallelism") return [L(-.7, .8, .1, -.8), L(-.1, .8, .7, -.8)];
  if (kind === "position") return [C(.62), L(-1, 0, 1, 0), L(0, -1, 0, 1)];
  if (kind === "concentricity") return [C(.85), C(.45)];
  if (kind === "symmetry") return [L(-.6, -.55, .6, -.55), L(-1, 0, 1, 0), L(-.6, .55, .6, .55)];
  if (kind === "circularRunout") return slantedArrow(0);
  if (kind === "totalRunout") return [...slantedArrow(-.45), ...slantedArrow(.55), L(-1, .85, 0, .85)];
  return [];
}

function glyphArrow(x, y, dx, dy, length) {
  const size = Math.hypot(dx, dy) || 1, ux = dx / size, uy = dy / size, half = length * .36;
  return poly([{ x, y }, { x: x - ux * length - uy * half, y: y - uy * length + ux * half },
    { x: x - ux * length + uy * half, y: y - uy * length - ux * half }], "fill", { fill: LINE_STYLES.dim.color, closed: true });
}

/** A leader's arrowhead: the same size as a dimension's. */
export function symbolArrow(x, y, dx, dy) {
  const size = Math.hypot(dx, dy) || 1, ux = dx / size, uy = dy / size;
  const tx = x - ux * ARROW_LENGTH, ty = y - uy * ARROW_LENGTH;
  return poly([{ x, y }, { x: tx - uy * ARROW_WIDTH, y: ty + ux * ARROW_WIDTH }, { x: tx + uy * ARROW_WIDTH, y: ty - ux * ARROW_WIDTH }],
    "fill", { fill: LINE_STYLES.dim.color, closed: true, arrowhead: true });
}

// Read when drawing, not when loading: js/cad_sheet.js imports this module.
const frameHeight = () => TEXT_SIZES.dim * 2;
const circledSize = () => TEXT_SIZES.dim * 1.45;
const circled = (letter, x, cy) => [circle(x + circledSize() / 2, cy, TEXT_SIZES.dim * .68, "dim"),
  label(x + circledSize() / 2, cy + TEXT_SIZES.dim * .8 * .36, letter, { size: TEXT_SIZES.dim * .8, anchor: "middle" })];

/** The frame with its top-left corner at (0, 0).
 * @param format (centimetres) => the length as the sheet writes it.
 * @returns {items, w, h} */
export function controlFrameItems(value, format) {
  const frame = validateControlFrame(value), size = TEXT_SIZES.dim, FRAME_H = frameHeight(), circledWidth = circledSize(), cy = FRAME_H / 2, base = cy + size * .36;
  const items = [], dividers = [];
  let x = FRAME_H;
  items.push(...gdtGlyph(frame.characteristic, FRAME_H / 2, cy, size * 1.25));
  dividers.push(x);
  const word = (value_, at) => { items.push(label(at, base, value_)); return at + sheetTextWidth(value_, size) + .5; };
  let cursor = x + 1.2;
  if (frame.diameter) {
    const r = size * .42;
    items.push(circle(cursor + r, cy, r, "dim"), line(cursor + r * .3, cy + r * 1.35, cursor + r * 1.7, cy - r * 1.35, "dim"));
    cursor += r * 2 + .9;
  }
  cursor = word(format(frame.tolerance), cursor);
  if (frame.modifier) { items.push(...circled(frame.modifier, cursor, cy)); cursor += circledWidth + .4; }
  if (frame.projected) {
    items.push(...circled("P", cursor, cy)); cursor += circledWidth + .4;
    cursor = word(format(frame.projected), cursor);
  }
  x = cursor + .7;
  for (const datum of frame.datums) {
    dividers.push(x);
    const content = sheetTextWidth(datum.letter, size) + (datum.modifier ? circledWidth + .5 : 0);
    const w = Math.max(FRAME_H, content + 2.2);
    let at = x + (w - content) / 2;
    items.push(label(at, base, datum.letter));
    at += sheetTextWidth(datum.letter, size) + .5;
    if (datum.modifier) items.push(...circled(datum.modifier, at, cy));
    x += w;
  }
  items.unshift(rect(0, 0, x, FRAME_H, "dim", { fill: "#ffffff" }), ...dividers.map((at) => line(at, 0, at, FRAME_H, "dim")));
  if (frame.above) items.push(label(0, -1.1, frame.above));
  if (frame.below) items.push(label(0, FRAME_H + size + .4, frame.below));
  return { items, w: x, h: FRAME_H };
}

/* ---- datum feature ------------------------------------------------------- */

export function validateDatumFeature(value) {
  const letter = clean(value?.letter, 2).toUpperCase();
  if (!/^[A-HJ-NPR-Z]{1,2}$/.test(letter)) fail("gdtDatumLetter");
  return { letter };
}

/** The first letter no datum feature on the sheet uses yet. */
export function nextDatumLetter(annotations) {
  const used = new Set((annotations || []).filter((item) => item.kind === "datum").map((item) => item.letter));
  const letters = [..."ABCDEFGHJKLMNPRSTUVWXYZ"];
  return letters.find((letter) => !used.has(letter)) || letters.flatMap((a) => letters.map((b) => a + b)).find((pair) => !used.has(pair)) || "A";
}

/** The boxed letter, centred on (0, 0), with its triangle standing on
 * `target` along the surface direction `tangent` (paper coordinates). */
export function datumFeatureItems(value, target, tangent) {
  const { letter } = validateDatumFeature(value), size = TEXT_SIZES.dim;
  const h = frameHeight(), w = Math.max(h, sheetTextWidth(letter, size) + 2.2), items = [];
  if (target) {
    let n = tangent ? { x: -tangent.y, y: tangent.x } : { x: -target.x, y: -target.y };
    const length = Math.hypot(n.x, n.y) || 1;
    const sign = n.x * -target.x + n.y * -target.y < 0 ? -1 : 1;
    n = { x: sign * n.x / length, y: sign * n.y / length };
    const height = 2.6, half = 1.5, apex = { x: target.x + n.x * height, y: target.y + n.y * height };
    items.push(poly([apex, { x: target.x - n.y * half, y: target.y + n.x * half }, { x: target.x + n.y * half, y: target.y - n.x * half }],
      "fill", { fill: LINE_STYLES.dim.color, closed: true }));
    const edge = boxEdge(apex, w, h);
    items.push(line(apex.x, apex.y, edge.x, edge.y, "dim"));
  }
  items.push(rect(-w / 2, -h / 2, w, h, "dim", { fill: "#ffffff" }), label(0, size * .36, letter, { anchor: "middle" }));
  return { items, w, h };
}

// Where a line from `from` to the centre of a centred box crosses its border.
function boxEdge(from, w, h) {
  const t = Math.max(Math.abs(from.x) / (w / 2), Math.abs(from.y) / (h / 2), 1);
  return { x: from.x / t, y: from.y / t };
}

/* ---- surface texture ------------------------------------------------------ */

export const FINISH_PROCESSES = Object.freeze(["any", "machined", "none"]);
export const FINISH_LAYS = Object.freeze(["", "=", "⊥", "X", "M", "C", "R", "P"]);

export function validateSurfaceFinish(value) {
  const process = FINISH_PROCESSES.includes(value?.process) ? value.process : "any";
  const roughness = clean(value?.roughness, 40);
  if (process !== "none" && !roughness) fail("finishValue");
  // "Ra 1.6", "Rz 6.3", "U Ra 3.2; L Ra 0.8" or a bare number, which reads as Ra.
  if (roughness && !/\d/.test(roughness)) fail("finishValue");
  return {
    process, roughness: /^[\d.,]+$/.test(roughness) ? "Ra " + roughness.replace(",", ".") : roughness,
    method: clean(value?.method, 40), allowance: clean(value?.allowance, 12),
    lay: FINISH_LAYS.includes(value?.lay) ? value.lay : "", allAround: !!value?.allAround,
  };
}

/** The symbol with the point of its V at (0, 0), standing upwards. */
export function surfaceFinishItems(value) {
  const finish = validateSurfaceFinish(value), size = TEXT_SIZES.dim, H1 = size * 1.4, H2 = size * 2.9;
  const topX = H2 / TAN60, shortX = H1 / TAN60, items = [];
  items.push(line(0, 0, -shortX, -H1, "dim"), line(0, 0, topX, -H2, "dim"));
  if (finish.process === "machined") items.push(line(-shortX, -H1, shortX, -H1, "dim"));
  if (finish.process === "none") items.push(circle(0, -H1 * .667, H1 * .333, "dim"));
  const rows = [finish.roughness, finish.method].map((value_) => sheetTextWidth(value_, size));
  const width = Math.max(4, ...rows) + 1.4;
  if (finish.roughness || finish.method || finish.allAround) items.push(line(topX, -H2, topX + width, -H2, "dim"));
  if (finish.roughness) items.push(label(topX + .7, -H2 + size + .5, finish.roughness));
  if (finish.method) items.push(label(topX + .7, -H2 - .9, finish.method));
  if (finish.allowance) items.push(label(-shortX - .7, -.4, finish.allowance, { anchor: "end" }));
  if (finish.lay) items.push(...layGlyph(finish.lay, shortX + 1.9, -size * .5, size));
  if (finish.allAround) items.push(circle(topX, -H2, .9, "dim"));
  return { items, w: topX + width, h: H2, left: -shortX };
}

function layGlyph(lay, cx, cy, size) {
  const h = size * .42;
  if (lay === "=") return [line(cx - h, cy - h * .45, cx + h, cy - h * .45, "dim"), line(cx - h, cy + h * .45, cx + h, cy + h * .45, "dim")];
  if (lay === "⊥") return [line(cx - h, cy + h, cx + h, cy + h, "dim"), line(cx, cy + h, cx, cy - h, "dim")];
  return [label(cx, cy + size * .36, lay, { anchor: "middle" })];
}

/* ---- welds ---------------------------------------------------------------- */

export const WELD_TYPES = Object.freeze(["", "fillet", "square", "v", "bevel", "u", "j", "plug", "spot", "seam"]);
export const WELD_CONTOURS = Object.freeze(["", "flush", "convex", "concave"]);

function weldSide(side) {
  const type = WELD_TYPES.includes(side?.type) ? side.type : "";
  if (!type) return null;
  return {
    type, size: clean(side.size, 14), length: clean(side.length, 18), angle: clean(side.angle, 8), root: clean(side.root, 8),
    contour: WELD_CONTOURS.includes(side.contour) ? side.contour : "", finish: clean(side.finish, 2).toUpperCase(),
  };
}

export function validateWeldSymbol(value) {
  const arrow = weldSide(value?.arrow), other = weldSide(value?.other);
  if (!arrow && !other) fail("weldType");
  return { arrow, other, allAround: !!value.allAround, field: !!value.field, tail: clean(value.tail, 40) };
}

/* The weld's own mark at (cx, 0) on the reference line. s = 1 draws it below
   the line (arrow side), s = -1 above it (other side). */
function weldGlyph(type, cx, s) {
  const h = 3.2, w = 1.7, L = (x1, y1, x2, y2) => line(cx + x1, s * y1, cx + x2, s * y2, "dim");
  const half = (r, y, from) => (s > 0 ? arc(cx, y, r, from, from + Math.PI, "dim") : arc(cx, -y, r, from + Math.PI, from + TAU, "dim"));
  // The straight leg stands on the left whatever the joint looks like.
  if (type === "fillet") return [L(-w, 0, -w, h), L(-w, h, w, 0)];
  if (type === "square") return [L(-.8, 0, -.8, h), L(.8, 0, .8, h)];
  if (type === "v") return [L(0, 0, -w, h), L(0, 0, w, h)];
  if (type === "bevel") return [L(-.6, 0, -.6, h), L(-.6, 0, w, h)];
  if (type === "u") return [L(0, 0, 0, h * .42), half(w, h * .42 + w, Math.PI)];
  if (type === "j") {
    const r = w * 1.2, y = h * .3 + r;
    return [L(-.6, 0, -.6, h), s > 0 ? arc(cx - .6, y, r, Math.PI * 1.5, TAU, "dim") : arc(cx - .6, -y, r, 0, Math.PI / 2, "dim")];
  }
  if (type === "plug") return [L(-w, 0, -w, h * .7), L(-w, h * .7, w, h * .7), L(w, h * .7, w, 0)];
  if (type === "spot") return [circle(cx, s * 1.6, 1.6, "dim")];
  if (type === "seam") return [circle(cx, s * 1.6, 1.6, "dim"), L(-2.5, 1.1, 2.5, 1.1), L(-2.5, 2.1, 2.5, 2.1)];
  return [];
}

function weldContour(side, cx, s) {
  const y = side.type === "fillet" ? 2.6 : ["spot", "seam"].includes(side.type) ? 3.9 : side.type === "plug" ? 2.9 : 3.9, items = [];
  if (!side.contour) return items;
  if (side.type === "fillet") {
    // The contour of a fillet lies along its sloping face.
    const mid = { x: cx + .75, y: s * 2.35 }, u = { x: .728, y: -.686 * s }, n = { x: .686, y: .728 * s };
    const p = (a, b) => ({ x: mid.x + u.x * a + n.x * b, y: mid.y + u.y * a + n.y * b });
    const bulge = side.contour === "flush" ? 0 : side.contour === "convex" ? .7 : -.7;
    const a = p(-1.5, 0), b = p(1.5, 0), c = p(0, bulge);
    items.push(...(bulge ? [threePointArc(a, c, b)] : [line(a.x, a.y, b.x, b.y, "dim")]));
    if (side.finish) { const at = p(0, 1.9); items.push(label(at.x, at.y + .8, side.finish, { size: 2.5, anchor: "middle" })); }
    return items;
  }
  const bulge = side.contour === "flush" ? 0 : side.contour === "convex" ? .7 : -.7;
  items.push(bulge ? threePointArc({ x: cx - 1.6, y: s * y }, { x: cx, y: s * (y + bulge) }, { x: cx + 1.6, y: s * y })
    : line(cx - 1.6, s * y, cx + 1.6, s * y, "dim"));
  if (side.finish) items.push(label(cx, s > 0 ? y + 3.1 : -y - 1, side.finish, { size: 2.5, anchor: "middle" }));
  return items;
}

function threePointArc(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  const sq = (p) => p.x * p.x + p.y * p.y;
  const cx = (sq(a) * (b.y - c.y) + sq(b) * (c.y - a.y) + sq(c) * (a.y - b.y)) / d;
  const cy = (sq(a) * (c.x - b.x) + sq(b) * (a.x - c.x) + sq(c) * (b.x - a.x)) / d;
  const at = (p) => Math.atan2(p.y - cy, p.x - cx), turn = (v) => ((v % TAU) + TAU) % TAU;
  const start = turn(at(b) - at(a)) <= turn(at(c) - at(a)) ? at(a) : at(c), sweep = turn((start === at(a) ? at(c) : at(a)) - start);
  return arc(cx, cy, Math.hypot(a.x - cx, a.y - cy), start, start + sweep, "dim");
}

/** The whole symbol, its reference line running from (0, 0) away from the
 * leader: towards +x when `toRight`, towards -x otherwise.
 * ISO 2553 system A adds the dashed identification line on the other side. */
export function weldSymbolItems(value, { iso = false, toRight = true } = {}) {
  const weld = validateWeldSymbol(value), size = TEXT_SIZES.dim, items = [];
  const sides = [[weld.arrow, 1], [weld.other, -1]].filter(([side]) => side);
  const widthOf = (key) => Math.max(0, ...sides.map(([side]) => sheetTextWidth(side[key], size)));
  const lead = 3 + (weld.allAround ? 1.4 : 0) + (weld.field ? 1.5 : 0), left = widthOf("size") + .8, right = widthOf("length") + .8;
  const length = Math.max(20, lead + left + 5 + right + 2);
  // Text always reads left to right, so the line is laid out from its left end.
  const x0 = toRight ? 0 : -length, cx = x0 + (toRight ? lead : 2) + left + 2.5;
  items.push(line(x0, 0, x0 + length, 0, "dim"));
  if (iso && !(weld.arrow && weld.other && weld.arrow.type === weld.other.type)) items.push(line(x0, -1.1, x0 + length, -1.1, "dimRef"));
  const gap = (s) => (iso && s < 0 ? -1.1 : 0);
  for (const [side, s] of sides) {
    const shift = gap(s) && !(weld.arrow && weld.other && weld.arrow.type === weld.other.type) ? -1.1 : 0;
    const drawn = [...weldGlyph(side.type, cx, s), ...weldContour(side, cx, s)];
    const base = s > 0 ? size + .4 : -.9, wide = side.type === "seam" ? .6 : 0;
    if (side.size) drawn.push(label(cx - 2.6 - wide, base, side.size, { anchor: "end" }));
    if (side.length) drawn.push(label(cx + 2.8 + wide + (side.type === "fillet" && side.contour ? (side.finish ? 2.6 : 1) : 0), base, side.length));
    if (side.root) drawn.push(label(cx, s > 0 ? 3 : -1.2, side.root, { size: 2.5, anchor: "middle" }));
    if (side.angle) drawn.push(label(cx, (s > 0 ? 6.4 : -4.4) + (side.contour ? s * 1.4 : 0) + (side.finish ? s * 3 : 0), side.angle, { size: 2.5, anchor: "middle" }));
    items.push(...(shift ? placeSymbol(drawn, { x: 0, y: shift }) : drawn));
  }
  if (weld.allAround) items.push(circle(0, 0, 1.4, "dim"));
  if (weld.field) items.push(line(0, 0, 0, -6, "dim"), poly([{ x: 0, y: -6 }, { x: toRight ? 3 : -3, y: -4.9 }, { x: 0, y: -3.8 }], "fill", { fill: LINE_STYLES.dim.color, closed: true }));
  if (weld.tail) {
    const end = toRight ? length : -length, d = toRight ? 1 : -1;
    items.push(line(end, 0, end + d * 3, -3, "dim"), line(end, 0, end + d * 3, 3, "dim"));
    items.push(label(end + d * 3.2, size * .36, weld.tail, { anchor: toRight ? "start" : "end" }));
  }
  return { items, length };
}

/* ---- placing --------------------------------------------------------------- */

/** Local items moved to (x, y) after a turn of `angle` radians. */
export function placeSymbol(items, { x = 0, y = 0, angle = 0 }) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const at = (px, py) => ({ x: x + px * c - py * s, y: y + px * s + py * c });
  return items.map((item) => {
    if (item.type === "line") { const a = at(item.x1, item.y1), b = at(item.x2, item.y2); return { ...item, x1: a.x, y1: a.y, x2: b.x, y2: b.y }; }
    if (item.type === "poly") return { ...item, pts: item.pts.map((p) => at(p.x, p.y)) };
    if (item.type === "circle") { const p = at(item.cx, item.cy); return { ...item, cx: p.x, cy: p.y }; }
    if (item.type === "arc") { const p = at(item.cx, item.cy); return { ...item, cx: p.x, cy: p.y, a0: item.a0 + angle, a1: item.a1 + angle }; }
    const p = at(item.x, item.y);
    if (item.type === "text") return { ...item, x: p.x, y: p.y, rotate: (item.rotate || 0) + angle * 180 / Math.PI };
    return { ...item, x: p.x, y: p.y };                          // rects are only ever placed upright
  });
}
