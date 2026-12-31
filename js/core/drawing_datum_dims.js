/* Ordinate and baseline dimensions from one picked datum, placed in one pass.
   planDatumDimensions() decides which features of a view get a dimension and
   where its line sits; the sheet stores ordinary dimension records, each bound
   on its own. ordinateItems() draws the ordinate kind: one extension line and
   one value, no arrows, the crowded values fanned apart. */
import { LINE_STYLES, TEXT_SIZES, line, text } from "../cad_sheet.js";

const SMOOTH = Math.cos(26 * Math.PI / 180);
const RUN_STEP = 8;
/* Paper between the view and its first row of values: 10 mm, closing up to 3
   where the frame is near, so the values (about 9 mm long) stay inside it. */
const standoff = (room) => (Number.isFinite(room) ? Math.max(3, Math.min(10, room - 9)) : 10);

/* The corners a draughtsman would dimension: ends of real edges, not the
   vertices a tessellated curve is made of (their edges turn by a few degrees). */
export function cornerPoints(segments) {
  const nodes = new Map();
  const add = (p, q) => {
    const key = Math.round(p.u * 1e5) + "," + Math.round(p.v * 1e5), length = Math.hypot(q.u - p.u, q.v - p.v);
    if (!(length > 1e-7)) return;
    if (!nodes.has(key)) nodes.set(key, { u: p.u, v: p.v, directions: [] });
    nodes.get(key).directions.push({ x: (q.u - p.u) / length, y: (q.v - p.v) / length });
  };
  for (const { a, b } of segments || []) { add(a, b); add(b, a); }
  return [...nodes.values()].filter(({ directions }) => directions.length !== 2
    || -(directions[0].x * directions[1].x + directions[0].y * directions[1].y) < SMOOTH)
    .map(({ u, v }) => ({ u, v, kind: "end" }));
}

/** The dimensions one datum pick asks for.
 * @param place   {box, k, toSheet} of the view, as the sheet scene gives it
 * @param datum   {u, v} the picked origin
 * @param points  candidates {u, v, kind, radius?}; centres win over corners
 * @param options {style: "ordinate"|"baseline", direction: "both"|"x"|"y",
 *                 clear: {below, left, above, right} millimetres already used,
 *                 room: {…same sides} free millimetres up to the frame or the
 *                 next view; values go below and left unless they only fit on
 *                 the opposite side}
 * @returns [{axis: "x"|"y", point, offset}] in drawing order */
export function planDatumDimensions(place, datum, points, options = {}) {
  const plans = [], a = place.toSheet(datum), box = place.box;
  if (!a) return plans;
  const tolerance = Math.max(1e-6, 0.02 / place.k);              // 0.02 mm of paper
  for (const axis of ["x", "y"]) {
    if (options.direction && options.direction !== "both" && options.direction !== axis) continue;
    const along = axis === "x" ? "u" : "v", across = axis === "x" ? "v" : "u";
    /* One dimension per distinct position. The representative is a hole centre
       if one sits there, else the point nearest the side the values go to. */
    const picked = [];
    const ranked = points.filter((p) => Number.isFinite(p.u) && Number.isFinite(p.v))
      .sort((p, q) => (p.kind === "centre" ? 0 : 1) - (q.kind === "centre" ? 0 : 1) || p[across] - q[across]);
    for (const point of ranked) {
      if (Math.abs(point[along] - datum[along]) <= tolerance) continue;
      if (picked.some((other) => Math.abs(other[along] - point[along]) <= tolerance)) continue;
      picked.push(point);
    }
    if (!picked.length) continue;
    /* The usual side unless the values only fit on the other one: a view that
       stands close below must not have dimensions drawn across it. */
    const usual = axis === "x" ? "below" : "left", other = axis === "x" ? "above" : "right";
    const free = (side) => Number(options.room?.[side] ?? Infinity) - (Number(options.clear?.[side]) || 0);
    const below = picked.filter((p) => p[along] < datum[along]).length;
    const need = options.style === "baseline" ? 3 + Math.max(below, picked.length - below) * RUN_STEP : 12;
    const side = options.room?.[other] === undefined || free(usual) >= need || free(usual) >= free(other) ? usual : other;
    const clear = Number(options.clear?.[side]) || 0, gap = standoff(free(side));
    const out = side === "below" || side === "right" ? 1 : -1;          // away from the view, in paper mm
    const edge = (side === "below" ? box.y + box.h : side === "above" ? box.y : side === "left" ? box.x : box.x + box.w) + out * (gap + clear);
    if (options.style === "baseline") {
      /* Shortest nearest the part, so no dimension line crosses another's
         extension; the two sides of the datum share the same levels. */
      const levels = [0, 0];
      picked.sort((p, q) => Math.abs(p[along] - datum[along]) - Math.abs(q[along] - datum[along]));
      for (const point of picked) {
        const b = place.toSheet(point);
        if (!b) continue;
        const at = edge + out * levels[point[along] < datum[along] ? 0 : 1]++ * RUN_STEP;
        plans.push({ axis, point, offset: axis === "x" ? (a.y + b.y) / 2 - at : at - (a.x + b.x) / 2 });
      }
      continue;
    }
    picked.push({ ...datum, kind: "datum" });
    picked.sort((p, q) => p[along] - q[along]);
    for (const point of picked) if (place.toSheet(point)) plans.push({ axis, point, offset: axis === "x" ? a.y - edge : edge - a.x });
  }
  return plans;
}

/* Values closer than a line of text are spread evenly about their own centre;
   the order never changes, so no leader crosses another. */
export function spreadPositions(values, gap) {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  let clusters = order.map((entry) => ({ entries: [entry], centre: entry.value }));
  for (let merged = true; merged;) {
    merged = false;
    const next = [];
    for (const cluster of clusters) {
      const last = next.at(-1);
      if (last && last.centre + (last.entries.length - 1) * gap / 2 + gap > cluster.centre - (cluster.entries.length - 1) * gap / 2 + 1e-9) {
        const entries = last.entries.concat(cluster.entries);
        last.centre = entries.reduce((sum, entry) => sum + entry.value, 0) / entries.length;
        last.entries = entries;
        merged = true;
      } else next.push(cluster);
    }
    clusters = next;
  }
  const out = new Array(values.length);
  for (const { entries, centre } of clusters) entries.forEach((entry, i) => { out[entry.index] = centre + (i - (entries.length - 1) / 2) * gap; });
  return out;
}

/** Where every ordinate value of the sheet is written: id → millimetres along
 * the paper axis it measures. Members of one set declutter together. */
export function ordinateLabelPositions(dims, placeOf, resolve) {
  const sets = new Map(), out = new Map();
  for (const dim of dims || []) {
    if (dim.type !== "ordinate") continue;
    const place = placeOf(dim.viewId), shown = place && resolve(dim, place), b = shown?.refs?.[1] && place.toSheet(shown.refs[1]);
    if (!b) continue;
    const key = [dim.viewId, dim.set || dim.id, dim.axis, dim.offset < 0].join("|");
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push({ id: dim.id, value: dim.axis === "y" ? b.y : b.x });
  }
  for (const members of sets.values()) {
    const spread = spreadPositions(members.map((entry) => entry.value), TEXT_SIZES.dim * 1.35);
    members.forEach((entry, i) => out.set(entry.id, spread[i]));
  }
  return out;
}

/** One ordinate dimension: a sheet-space extension line ending in its value.
 * `offset` runs from the datum: upwards for X values, to the right for Y. */
export function ordinateItems(dim, a, b, label, style, position) {
  const items = [], offset = Number(dim.offset) || 0, vertical = dim.axis !== "y";
  // Work along (s) and across (t) the measured axis; map back at the end.
  const from = vertical ? { s: b.x, t: b.y } : { s: b.y, t: b.x };
  const end = vertical ? a.y - offset : a.x + offset, at = Number.isFinite(position) ? position : from.s;
  const sign = Math.sign(end - from.t) || 1;
  const push = (s1, t1, s2, t2) => items.push(vertical ? line(s1, t1, s2, t2, style) : line(t1, s1, t2, s2, style));
  const start = from.t + sign * 1.2, jog = Math.abs(at - from.s) > .05;
  if (jog) {
    const bend = Math.min(4, Math.abs(end - start) / 2), knee = end - sign * bend;
    push(from.s, start, from.s, knee); push(from.s, knee, at, end);
  } else push(from.s, start, from.s, end);
  push(at, end, at, end + sign * 1.5);
  const t = end + sign * 2.2, size = TEXT_SIZES.dim, shared = { size, color: LINE_STYLES[style].color, box: true };
  items.push(vertical
    ? text(at + size * .36, t, label, { ...shared, rotate: -90, anchor: sign > 0 ? "end" : "start" })
    : text(t, at + size * .36, label, { ...shared, anchor: sign > 0 ? "start" : "end" }));
  return items;
}

/** Dragging one ordinate moves its whole set: the values share one line. */
export function setOrdinateOffset(doc, dim, offset) {
  for (const other of doc.dims || []) {
    if (other === dim || (other.type === "ordinate" && dim.set && other.set === dim.set && other.axis === dim.axis && other.viewId === dim.viewId)) other.offset = offset;
  }
}
