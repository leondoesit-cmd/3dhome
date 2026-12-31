import { pointAtWall } from "../wall_curves.js";

/* Where the selection bar goes: geometry only, tested without a page. */

export function selectionKey(sel) {
  if (!sel) return "";
  const id = ref => JSON.stringify(ref?.id ?? ref);
  const refs = sel.refs ? sel.refs.map(id).sort() : [id(sel.ref)];
  return JSON.stringify([sel.kind, refs]);
}

/* Run the inspector's normal edit against the object that supplied the field.
   A selection change can happen before the browser delivers change or blur. */
export function commitSheetSize(doc, target, source, value, roomExists) {
  const list = { item: doc.items, wall: doc.walls, opening: doc.openings }[target.kind];
  const exists = target.kind === "room" ? roomExists(target.ref) : list?.includes(target.ref);
  if (!exists || !source) return;
  const selected = doc.sel, previous = source.value;
  const moved = selected?.ref !== target.ref || selected?.kind !== target.kind;
  if (moved) doc.sel = target;
  try {
    source.dispatchEvent(new Event("focus"));
    source.value = value;
    for (const type of ["input", "change"]) source.dispatchEvent(new Event(type, { bubbles: true }));
    source.dispatchEvent(new Event("blur"));
    return source.value;
  } finally {
    if (moved) {
      source.value = previous;
      doc.sel = selected;
    }
  }
}

export function hideUndo(titleWidth, hidden, buttonWidth) {
  return titleWidth - (hidden ? buttonWidth : 0) < 90;
}

export function sheetLift(box, foot) {
  return Math.max(0, Math.min(box.bottom - foot, box.top - 56));
}

/* The same for a panel beside the drawing (a phone on its side): how far to move
   the drawing left (negative: right) so the picked box stands clear of it. */
export function besideShift(box, panel, width) {
  if (box.right <= panel.left - 12 || box.left >= panel.right + 12) return 0;
  if (panel.left + panel.right > width) return Math.max(0, Math.min(box.right - panel.left + 12, box.left - 12));
  return -Math.max(0, Math.min(panel.right + 12 - box.left, width - 12 - box.right));
}

export function phoneState({ editor, view, overlay, busy, held, selected }) {
  const plan = editor === "plan" && !overlay;
  return { armed: plan && (busy || view === "3d"), pick: plan && !busy && !held && selected };
}

// A selection can be published inside pointer-down, before the drag offset
// has been computed. Only take the request after the last pointer has ended.
export function pendingClearance() {
  const held = new Set();
  let requested = "";
  return {
    get busy() { return !!held.size; },
    begin(id) { held.add(id); },
    end(id) { return held.delete(id); },
    request(sel) { requested = selectionKey(sel); },
    cancel() { held.clear(); requested = ""; },
    take(sel) {
      if (held.size || !requested) return false;
      const same = requested === selectionKey(sel);
      requested = "";
      return same;
    },
  };
}

export function pinsFit(width, rail, dock, inspector) {
  return width - rail - dock - inspector >= 420;
}

/* The selection's box on screen. `at(x, z)` turns plan centimetres into pixels;
   `outline(key)` gives a room's corner points. Null when there is nothing to
   stand beside. */
export function selectionBox(sel, doc, at, outline) {
  const points = selectionPoints(sel, doc, outline);
  if (!points.length) return null;
  const px = points.map(p => at(p[0], p[1]));
  const xs = px.map(p => p[0]), ys = px.map(p => p[1]);
  if (![...xs, ...ys].every(Number.isFinite)) return null;
  const left = Math.min(...xs), top = Math.min(...ys);
  return { left, top, right: Math.max(...xs), bottom: Math.max(...ys) };
}

function itemCorners(item) {
  const a = (item.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), w = (item.w || 0) / 2, d = (item.d || 0) / 2;
  return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([x, z]) => [item.x + x * c - z * s, item.z + x * s + z * c]);
}
function wallEnds(wall, doc) {
  const a = wall && doc.nodes[wall.a], b = wall && doc.nodes[wall.b];
  return a && b ? [[a.x, a.z], [b.x, b.z]] : [];
}
function selectionPoints(sel, doc, outline) {
  if (!sel) return [];
  if (sel.kind === "item" || sel.kind === "marker") return sel.ref && Number.isFinite(sel.ref.x) ? itemCorners(sel.ref) : [];
  if (sel.kind === "items") return (sel.refs || []).flatMap(itemCorners);
  if (sel.kind === "wall") return wallEnds(sel.ref, doc);
  if (sel.kind === "opening") {
    const o = sel.ref, wall = doc.walls.find(w => w.id === o.wall);
    if (!wall) return [];
    const half = (o.width || 0) / 2;
    const points = [o.s - half, o.s, o.s + half].map(s => pointAtWall(wall, s, doc.nodes));
    return points.every(Boolean) ? points.map(p => [p.x, p.z]) : [];
  }
  if (sel.kind === "room") return (outline && outline(sel.ref)) || [];
  return [];
}

/* Where the bar stands: the nearest of under the box, over it and beside it,
   where a number or a room's name it would cover costs more than some distance;
   just inside the bottom of the free region when nothing fits. Always whole
   inside the region. `gap` clears the selection's own handles; `labels` are the
   boxes painted near it, each with the `cost` of covering it when it is not a
   full one. Over or under the box it may slide sideways off a number. `last` is the side it stands on now: it changes sides
   only for a clear gain, so zooming does not make it jump. Null when the box is
   out of sight. */
const COVERED = 100, OVER = 30, BESIDE = 40, STAY = 24, SLIDE = 0.25, WITHIN = 120;
const SLIDES = [0, 30, -30, 60, -60, 100, -100, 150, -150, 200, -200];
export function choosePlace(box, bar, region, gap = 28, labels = [], last) {
  if (!box || box.right < region.left || box.left > region.right || box.bottom < region.top || box.top > region.bottom) return null;
  if (bar.width > region.right - region.left || bar.height > region.bottom - region.top) return null;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const left = clamp((box.left + box.right) / 2 - bar.width / 2, region.left, region.right - bar.width);
  const under = Math.max(region.top, box.bottom + gap), over = Math.min(box.top - gap, region.bottom) - bar.height;
  const middle = clamp((box.top + box.bottom - bar.height) / 2, region.top, region.bottom - bar.height);
  const places = [
    ...SLIDES.flatMap(by => {
      const x = left + by, cost = Math.abs(by) * SLIDE;
      return [
        { side: "under", left: x, top: under, cost },
        { side: "under", left: x, top: pastLabels(under, x, bar, labels, 1), cost },
        { side: "over", left: x, top: over, cost: cost + OVER },
        { side: "over", left: x, top: pastLabels(over, x, bar, labels, -1), cost: cost + OVER },
      ];
    }),
    { side: "right", left: box.right + gap, top: middle, cost: BESIDE },
    { side: "left", left: box.left - gap - bar.width, top: middle, cost: BESIDE },
  ];
  // a room far larger than the bar has space of its own when its surroundings are full
  if (box.bottom - box.top > bar.height * 5 && box.right - box.left > bar.width * 0.7)
    for (const by of SLIDES) for (const [top, way] of [[box.bottom - gap - bar.height, -1], [box.top + gap, 1]]) {
      const x = left + by;
      places.push({ side: "within", left: x, top: pastLabels(top, x, bar, labels, way), cost: WITHIN + Math.abs(by) * SLIDE });
    }
  let best = null;
  for (const p of places) {
    if (p.top < region.top || p.top + bar.height > region.bottom || p.left < region.left || p.left + bar.width > region.right) continue;
    p.cost += Math.max(p.top - box.bottom, box.top - p.top - bar.height, p.left - box.right, box.left - p.left - bar.width, 0)
      + labels.reduce((sum, l) => sum + (meets(l, p.left, p.top, bar) ? l.cost ?? COVERED : 0), 0) - (p.side === last ? STAY : 0);
    if (!best || p.cost < best.cost) best = p;
  }
  return best || { side: "inside", left, top: region.bottom - bar.height };
}
export function placeBar(...given) {
  const at = choosePlace(...given);
  return at && { left: at.left, top: at.top };
}

function meets(p, left, top, bar) {
  return p.x + p.w / 2 > left && p.x - p.w / 2 < left + bar.width && p.y + p.h / 2 > top - 4 && p.y - p.h / 2 < top + bar.height + 4;
}
// the first place free of numbers going down (1) or up (-1) from `top`
function pastLabels(top, left, bar, labels, way) {
  for (const p of [...labels].sort((a, b) => way * (a.y - b.y)))
    if (meets(p, left, top, bar)) top = way > 0 ? p.y + p.h / 2 + 8 : p.y - p.h / 2 - 8 - bar.height;
  return top;
}

/* How far left the view must pan so a box is not under the panel at the right.
   Zero when it already is clear, or is too wide to ever be. */
export function coveredBy(box, region) {
  if (!box || box.left < region.left || box.right <= region.right) return 0;
  return Math.min(box.right - region.right, box.left - region.left);
}
