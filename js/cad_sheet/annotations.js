/* The sheet's own annotations: control frames, datum features, surface finish,
   welds, the hole table and the revision table. One list in the document
   (doc.annotations), one place that turns it into sheet primitives.

   A symbol with a leader stores its target as a drawing reference (the same
   persistent-id anchors a dimension uses) plus dx, dy: paper millimetres from
   that target. Move the view or change the model and the symbol follows. One
   without a leader stands at x, y on the paper. */
import { LINE_STYLES, formatLength, line } from "../cad_sheet.js";
import { resolveDimAnchor } from "./dims.js";
import { sheetTextWidth } from "./title.js";
import { holeCallouts } from "../core/hole_callout.js";
import { holeTableItems, holeTableOrigin, holeTableRows, holeTagItems } from "../core/drawing_hole_table.js";
import { revisionTableItems } from "../core/drawing_revision_table.js";
import { controlFrameItems, datumFeatureItems, placeSymbol, surfaceFinishItems, symbolArrow, weldSymbolItems } from "../core/drawing_symbols.js";

export const ANNOTATION_KINDS = Object.freeze(["gdt", "datum", "finish", "weld", "holeTable", "revisionTable"]);

/* A tolerance needs more places than a size does: 0.013 mm must not print as
   0.01 because the sheet's dimensions stop at two. */
const TOLERANCE_PLACES = { mm: 4, cm: 5, m: 6, in: 5 };
export const formatTolerance = (value, doc) =>
  formatLength(value, { units: doc?.units, precision: TOLERANCE_PLACES[doc?.units] ?? 4, trailingZeros: false });

/* What an unnamed target lies on: the direction of its edge, or its rim. The
   point alone cannot tell that the geometry it was put on has moved away. */
export function leaderWitness(point, projection, on = null) {
  const near = Math.max(1, Math.abs(point.u), Math.abs(point.v)) * 1e-5;
  for (const round of on?.edge ? [] : projection?.circles || []) {
    if (round.kind !== "round" || Math.abs(Math.hypot(point.u - round.u, point.v - round.v) - round.radius) > near) continue;
    const rim = [round.u, round.v, round.radius];
    if (!on || rim.every((value, i) => Math.abs(value - on.rim[i]) <= near)) return { rim };
  }
  for (const { a, b } of on?.rim ? [] : [...(projection?.visible || []), ...(projection?.hidden || [])]) {
    const du = b.u - a.u, dv = b.v - a.v, length = Math.hypot(du, dv);
    if (length < 1e-9) continue;
    const t = ((point.u - a.u) * du + (point.v - a.v) * dv) / length;
    if (t < -near || t > length + near || Math.abs((point.u - a.u) * dv - (point.v - a.v) * du) / length > near) continue;
    const edge = [du / length, dv / length];
    if (!on || Math.abs(edge[0] * on.edge[1] - edge[1] * on.edge[0]) < 1e-3) return { edge };
  }
  return null;
}

/** A symbol's target now. Besides a dimension's anchors it may be a point part
 * way along a named edge ("t") or on a named rim ("rim", with its angle). */
export function resolveAnnotationTarget(ref, index, basis, projection) {
  if (!ref) return null;
  const frozen = { u: Number(ref.u) || 0, v: Number(ref.v) || 0, dangling: false };
  if (!ref.pid && projection && (Array.isArray(ref.on?.edge) || Array.isArray(ref.on?.rim)))
    return leaderWitness(frozen, projection, ref.on) ? frozen : { ...frozen, dangling: true, missing: [] };
  if (!ref.pid || !index) return frozen;
  let at = null;
  if (ref.at === "t") {
    const a = resolveDimAnchor({ ...ref, at: "a" }, index, basis), b = resolveDimAnchor({ ...ref, at: "b" }, index, basis);
    if (a && b) at = { u: a.u + (b.u - a.u) * ref.t, v: a.v + (b.v - a.v) * ref.t };
  } else if (ref.at === "rim") {
    const centre = resolveDimAnchor({ ...ref, at: "centre" }, index, basis), radius = Number(index.get(ref.pid)?.descriptor?.radius);
    if (centre && radius > 0) at = { u: centre.u + Math.cos(ref.angle) * radius, v: centre.v + Math.sin(ref.angle) * radius };
  } else at = resolveDimAnchor(ref, index, basis);
  return at ? { ...at, dangling: false } : { ...frozen, dangling: true, missing: [ref.pid] };
}

/** Which way the drawn geometry runs through a point: the paper direction of
 * the edge or rim it lies on, or null in free space. `away` picks between the
 * two edges of a corner: the one the symbol stands most square to. */
export function surfaceTangent(place, point, away) {
  const reach = .05 / place.k, found = [];
  for (const { a, b } of place.projection?.visible || []) {
    const du = b.u - a.u, dv = b.v - a.v, length = Math.hypot(du, dv);
    if (length < 1e-9) continue;
    const t = ((point.u - a.u) * du + (point.v - a.v) * dv) / (length * length);
    if (t < -reach / length || t > 1 + reach / length) continue;
    if (Math.abs((point.u - a.u) * dv - (point.v - a.v) * du) / length <= reach) found.push({ x: du / length, y: -dv / length });
  }
  for (const round of place.projection?.circles || []) {
    const du = point.u - round.u, dv = point.v - round.v, distance = Math.hypot(du, dv);
    if (round.kind === "round" && round.visible && Math.abs(distance - round.radius) <= reach) found.push({ x: dv / distance, y: du / distance });
  }
  const square = (t) => (away ? Math.abs(t.x * away.x + t.y * away.y) : 0);
  return found.sort((a, b) => square(a) - square(b))[0] || null;
}

const DIRECT = 3;            // closer than this, a finish mark stands on the surface itself

function leadered(items, from, target) {
  return items.concat(line(from.x, from.y, target.x, target.y, "dim"), symbolArrow(target.x, target.y, target.x - from.x, target.y - from.y));
}

/* A box's leader leaves the middle of the side nearer the target, level for
   3 mm first, the way both standards draw it. */
function boxLeader(built, at, target) {
  const right = target.x > at.x + built.w / 2, x = right ? at.x + built.w : at.x, y = at.y + built.h / 2, knee = x + (right ? 3 : -3);
  return leadered(placeSymbol(built.items, at).concat(line(x, y, knee, y, "dim")), { x: knee, y }, target);
}

function finishItems(note, at, target, place, point) {
  const local = surfaceFinishItems(note);
  if (!target) return placeSymbol(local.items, at);
  const dx = at.x - target.x, dy = at.y - target.y, near = Math.hypot(dx, dy) <= DIRECT;
  const tangent = place && surfaceTangent(place, point, near ? null : { x: dx, y: dy });
  if (near && tangent) {
    let n = { x: -tangent.y, y: tangent.x };
    if (n.x * dx + n.y * dy < 0 || (Math.hypot(dx, dy) < .05 && n.y > 0)) n = { x: -n.x, y: -n.y };
    const angle = Math.atan2(n.x, -n.y);
    /* Text has to read from the bottom or from the right of the sheet; a
       surface facing the other way takes a leader below instead. */
    if (angle >= -Math.PI / 2 - .02 && angle <= Math.PI / 3) return placeSymbol(local.items, { ...target, angle });
    at = { x: target.x + n.x * 9, y: target.y + n.y * 9 + (n.y > .3 ? 4 : 0) };
  }
  // The V stands on a shelf at the end of the leader.
  const shelf = 4, side = target.x > at.x ? 1 : -1, end = { x: at.x + side * shelf, y: at.y };
  return leadered(placeSymbol(local.items, at).concat(line(at.x - side * 2, at.y, end.x, end.y, "dim")), end, target);
}

function symbolItems(note, at, target, place, point, doc) {
  if (note.kind === "gdt") {
    const built = controlFrameItems(note, (value) => formatTolerance(value, doc));
    return target ? boxLeader(built, at, target) : placeSymbol(built.items, at);
  }
  if (note.kind === "datum") {
    const relative = target && { x: target.x - at.x, y: target.y - at.y };
    const tangent = target && surfaceTangent(place, point, { x: -relative.x, y: -relative.y });
    return placeSymbol(datumFeatureItems(note, relative, tangent).items, at);
  }
  if (note.kind === "finish") return finishItems(note, at, target, place, point);
  const items = placeSymbol(weldSymbolItems(note, { iso: doc.draftingStandard === "ISO", toRight: !target || target.x <= at.x }).items, at);
  return target ? leadered(items, at, target) : items;
}

function textSpan(item) {
  const length = sheetTextWidth(item.text, item.size), x = item.x - length * (item.anchor === "end" ? 1 : item.anchor === "middle" ? .5 : 0);
  return [x, x + length];
}

/* True for a part of a symbol that stands beside a view's caption, not over it.
   Such a symbol (a datum box under one corner) leaves the caption where it is;
   pushing it down would drop it into the view below. */
export function clearsCaption(item, x, width) {
  if (!item.annotationId) return false;
  const xs = item.type === "line" ? [item.x1, item.x2] : item.type === "poly" ? item.pts.map((point) => point.x)
    : item.type === "circle" || item.type === "arc" ? [item.cx - item.r, item.cx + item.r]
    : item.type === "rect" ? [item.x, item.x + item.w] : textSpan(item);
  return Math.max(...xs) < x - width / 2 - 1 || Math.min(...xs) > x + width / 2 + 1;
}

/* A view's caption goes under it, at `below`. When its own dimensions push it
   onto the view that stands there, it moves above the view instead. */
export function captionBaseline(record, items, placements, below, width) {
  const size = 3.5, hits = (y) => placements.some(({ id, box }) => id !== record.id
    && record.x - width / 2 < box.x + box.w && box.x < record.x + width / 2 && y - size < box.y + box.h && box.y < y);
  // nothing pushed it down: where the views stand is the layout's business
  if (below <= record.box.y + record.box.h + 7 || !hits(below)) return below;
  let top = record.box.y;
  for (const item of items) {
    if (item.viewId !== record.id) continue;
    const high = item.type === "line" ? Math.min(item.y1, item.y2) : item.type === "text" ? item.y - item.size
      : item.type === "arc" || item.type === "circle" ? item.cy - item.r
      : item.type === "poly" ? Math.min(...item.pts.map((point) => point.y)) : Infinity;
    if (high < top && high > record.box.y - 60) top = high;
  }
  const above = top - 3;
  return above - size > 0 && !hits(above) ? above : below;
}

/** Everything doc.annotations draws.
 * @param context {doc, byId, provider, indexFor, selected}
 * @returns {items, resolved: Map(id → {note, dangling, missing, at}), diagnostics} */
export function annotationSceneItems({ doc, byId, provider, indexFor, selected }) {
  const items = [], resolved = new Map(), diagnostics = [];
  const issue = (note, code, viewId) => diagnostics.push({ code, severity: "error", annotationId: note?.id, viewId });
  for (const note of doc.annotations || []) {
    const tag = (list, viewId, dangling) => {
      for (const item of list) {
        const marked = { ...item, annotationId: note.id };
        if (viewId) marked.viewId = viewId;
        const style = dangling ? "dimLost" : selected === note.id ? "highlight" : null;
        if (style) {
          if (item.type === "text") marked.color = LINE_STYLES[style].color;
          else if (item.type === "poly") marked.fill = LINE_STYLES[style].color;
          else if (!item.fill) marked.style = style;
        }
        items.push(marked);
      }
    };
    try {
      if (!note?.id || !ANNOTATION_KINDS.includes(note.kind)) { issue(note, "invalid-drawing-annotation"); continue; }
      if (note.kind === "revisionTable") {
        const built = revisionTableItems(doc);
        if (built) { tag(built.items); resolved.set(note.id, { note, dangling: false, missing: [], at: { x: built.x, y: built.y }, box: built }); }
        continue;
      }
      const viewId = note.kind === "holeTable" ? note.viewId : note.leader?.viewId, place = viewId ? byId.get(viewId) : null;
      if (viewId && !place) continue;
      const projection = place?.projection, index = place && indexFor(place.view);
      if (viewId && (!projection || projection.parentError)) { issue(note, "annotation-view-unavailable", viewId); continue; }
      if (note.kind === "holeTable") {
        const format = (value) => formatLength(value, doc), origin = holeTableOrigin(note.origin, index, projection);
        const holeRows = provider?.model && !provider.foreignSource?.(place.view) ? holeCallouts(provider.model, doc) : [];
        const rows = holeTableRows(projection, origin, { rows: holeRows, format });
        const at = { x: Number(note.x) || 0, y: Number(note.y) || 0 }, table = holeTableItems(rows, at.x, at.y, format, { lost: origin.dangling });
        tag(holeTagItems(rows, origin, place), viewId, origin.dangling);
        tag(table.items, null, origin.dangling);
        resolved.set(note.id, { note, dangling: origin.dangling, missing: origin.missing || [], at, rows, origin, box: { ...at, w: table.w, h: table.h } });
        continue;
      }
      const point = place && resolveAnnotationTarget(note.leader, index, projection.basis, projection), target = place && place.toSheet(point);
      if (place && !target) { issue(note, "break-hidden-note-anchor", viewId); continue; }
      const at = target ? { x: target.x + (Number(note.dx) || 0), y: target.y + (Number(note.dy) || 0) } : { x: Number(note.x) || 0, y: Number(note.y) || 0 };
      tag(symbolItems(note, at, target, place, point, doc), viewId, point?.dangling);
      resolved.set(note.id, { note, dangling: !!point?.dangling, missing: point?.missing || [], at, target });
    } catch (error) {
      // One record the rules refuse must not take the rest of the sheet with it.
      issue(note, "invalid-drawing-annotation");
    }
  }
  return { items, resolved, diagnostics };
}
