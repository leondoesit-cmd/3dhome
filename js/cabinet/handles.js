/* Where a handle sits on its front. `sp.hw.place` holds a rule for all doors,
   one for all drawers and any number of overrides for single fronts:
     { cc, door:{from,dist,inset,dir,align}, drawer:{...}, fronts:{key:{...}} }
   Distances are what the shop drills to: from the edge of the front to the
   nearest screw hole (cm). A front without a rule keeps the original position.
   Pure: no DOM, no state. */
export const HANDLE_FROM = ["auto", "top", "middle", "bottom", "floor"];
export const HANDLE_CC = [9.6, 12.8, 16, 19.2, 22.4, 25.6, 32];
export const DEFAULT_CC = 9.6;
const EDGE_TYPES = { push: 1, edge: 1, gola: 1 };
const SINGLE = { knob: 1, leather: 1 };
const HOLE_MARGIN = 1.2; // a 5 mm hole needs sound board round it

/* A name for one front that survives a resize: the column (or compartment) it
   belongs to plus its position there. Two leaves of a pair are two fronts. */
export function doorKey(col, run, leaf) {
  return "d:" + (col.ref?.hid || col.i) + ":" + run + ":" + leaf;
}
export function drawerKey(col, cell, index) {
  return "w:" + (cell.ref?.hid || col.i + "." + cell.i) + ":" + index;
}

export function handleHasPosition(type) {
  return !EDGE_TYPES[type];
}
export function handleRule(sp, key, role) {
  const place = sp.hw?.place;
  if (!place) return null;
  return place.fronts?.[key] || place[role === "drawerFront" ? "drawer" : "door"] || null;
}

const clampTo = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));

/* The handle's centre, direction, hole spacing and bar length for one front.
   `base` is the position the layout pass would use on its own; `front` is the
   leaf's rectangle; `limitY(x)` is how high the front reaches at x (a sloped
   ceiling cuts it). */
export function placeHandle({ sp, base, front, limitY }) {
  const type = sp.hw?.handle,
    single = !!SINGLE[type],
    wantCC = Number(sp.hw?.place?.cc) > 0 ? Number(sp.hw.place.cc) : DEFAULT_CC;
  let { cx, cy, dir } = base, ruled = false;
  if (!front || EDGE_TYPES[type]) return { cx, cy, dir, cc: DEFAULT_CC, len: 0, ruled };
  const w = front.x1 - front.x0, h = front.y1 - front.y0,
    rule = handleRule(sp, front.key, front.role);
  if (rule?.dir === "v" || rule?.dir === "h") dir = rule.dir;
  // the widest listed spacing that this front can take
  const along = dir === "v" ? h : w;
  let cc = wantCC;
  if (!single && cc > along - 2 * HOLE_MARGIN)
    cc = HANDLE_CC.filter((c) => c <= along - 2 * HOLE_MARGIN).pop() || DEFAULT_CC;
  const half = single ? 0 : cc / 2,
    hx = dir === "h" ? half : 0, hy = dir === "v" ? half : 0;
  if (rule) {
    const dist = Number.isFinite(rule.dist) ? rule.dist : 6,
      inset = Number.isFinite(rule.inset) ? rule.inset : 5;
    if (rule.from === "top") cy = front.y1 - dist - hy;
    else if (rule.from === "bottom") cy = front.y0 + dist + hy;
    else if (rule.from === "middle") cy = (front.y0 + front.y1) / 2;
    else if (rule.from === "floor") cy = dist - (sp.elev || 0);
    const align = rule.align || (front.role === "drawerFront" || front.openSide === "none" ? "center" : "open");
    if (align === "center") cx = (front.x0 + front.x1) / 2;
    else {
      const right = align === "right" || (align === "open" && front.openSide === "right");
      cx = right ? front.x1 - inset - hx : front.x0 + inset + hx;
    }
    cx = clampTo(cx, front.x0 + hx + HOLE_MARGIN, front.x1 - hx - HOLE_MARGIN);
    cy = clampTo(cy, front.y0 + hy + HOLE_MARGIN, front.y1 - hy - HOLE_MARGIN);
    ruled = true;
  }
  if (limitY) {
    const roof = Math.min(limitY(cx - hx), limitY(cx + hx));
    if (cy + hy + HOLE_MARGIN + 3 > roof) cy = Math.max(front.y0 + hy + HOLE_MARGIN, roof - hy - HOLE_MARGIN - 3);
  }
  let len = dir === "v" ? Math.min(30, Math.max(12, h * 0.22)) : Math.min(32, Math.max(12, w * 0.4));
  // a wider hole spacing needs a longer bar, and no bar may pass the front
  if (cc !== DEFAULT_CC) len = Math.max(len, cc + 3);
  if (ruled) {
    const room = 2 * (dir === "v" ? Math.min(cy - front.y0, front.y1 - cy) : Math.min(cx - front.x0, front.x1 - cx));
    len = Math.max(cc + 1.6, Math.min(len, room - 0.6));
  }
  return { cx, cy, dir, cc, len, ruled };
}

/* The rule that reproduces where this front's handle is now — what the panel
   shows before anything has been changed. */
export function ruleOfFront(front, mounts, dir) {
  const own = (mounts || []).filter((m) => m.unit === front.unit);
  if (!own.length) return null;
  const xs = own.map((m) => m.x), ys = own.map((m) => m.y),
    r = (v) => Math.round(v * 100) / 100,
    vertical = dir || (Math.max(...ys) - Math.min(...ys) > 0.1 ? "v" : "h"),
    openRight = front.openSide === "right";
  return {
    from: "top", dir: vertical,
    dist: r(front.y1 - Math.max(...ys)),
    inset: r(openRight ? front.x1 - Math.max(...xs) : Math.min(...xs) - front.x0),
    align: front.role === "drawerFront" || front.openSide === "none" ? "center" : "open",
  };
}

/* Store one rule. scope: "door" | "drawer" | a front key. Null clears it, and
   an empty `place` disappears so an untouched project stays untouched. */
export function setHandleRule(sp, scope, rule) {
  sp.hw = sp.hw || {};
  const place = sp.hw.place || (sp.hw.place = {});
  if (scope === "door" || scope === "drawer") {
    if (rule) place[scope] = { ...rule };
    else delete place[scope];
  } else {
    place.fronts = place.fronts || {};
    if (rule) place.fronts[scope] = { ...rule };
    else delete place.fronts[scope];
    if (!Object.keys(place.fronts).length) delete place.fronts;
  }
  if (!Object.keys(place).length) delete sp.hw.place;
}

// overrides of fronts that no longer exist are dropped, never kept as ghosts
export function pruneHandleRules(sp, fronts) {
  const own = sp.hw?.place?.fronts;
  if (!own) return 0;
  const live = new Set((fronts || []).map((f) => f.key));
  let n = 0;
  for (const key of Object.keys(own)) if (!live.has(key)) { delete own[key]; n++; }
  if (!Object.keys(own).length) delete sp.hw.place.fronts;
  return n;
}
