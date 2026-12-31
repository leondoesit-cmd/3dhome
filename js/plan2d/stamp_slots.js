/* Room stamps out from under MEP device badges.

   With services as the work set, the plan shows every device as a badge, and
   one standing on a room's centroid printed over the room's name and area
   (drawRoomLabels, js/plan2d/room_labels.js). There the badges are obstacles
   for the stamp: it takes the nearest free slot inside its room, and when the
   room has none it keeps its spot and is drawn faint so the badge reads. Any
   other work set places stamps exactly as before (mepStampObstacles answers
   null). Boxes are true-screen pixels, centred: { x, y, w, h }. */
import { ensureMEP, nodeKindDef } from "../mep.js";
import { nodePos, withNodePosMemo } from "../mep/topology.js";
import { isLayerVisible } from "../layers.js";
import { rotatePx, sx, sz } from "../plan_view.js";
import { S } from "../state.js";

export var STAMP_FAINT = 0.35; // a stamp left under a badge

// Screen offsets a stamp may move by, nearest first: rings 6 px apart out to
// 96 px, each starting straight up. Built once.
export var STAMP_OFFSETS = (function () {
  var out = [[0, 0]];
  for (var r = 6; r <= 96; r += 6) {
    var n = Math.max(8, Math.round((2 * Math.PI * r) / 10));
    for (var i = 0; i < n; i++) {
      var a = -Math.PI / 2 + (i / n) * 2 * Math.PI;
      out.push([Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)]);
    }
  }
  return out;
})();

function rotatedFootprintHits(o, x, y, hw, hh) {
  // The screen AABB was already tested. Check the footprint's two axes as well.
  for (const [ux, uy, half] of o.axes) {
    const projected = Math.abs((x - o.x) * ux + (y - o.y) * uy);
    if (projected >= half + hw * Math.abs(ux) + hh * Math.abs(uy)) return false;
  }
  return true;
}
export function stampFootprintBox(corners) {
  const [a, b, c, d] = corners;
  const u = [b.x - a.x, b.y - a.y], v = [d.x - a.x, d.y - a.y];
  const width = Math.hypot(...u), depth = Math.hypot(...v);
  if (!(width > 0 && depth > 0)) return null;
  return {
    x: (a.x + c.x) / 2, y: (a.y + c.y) / 2,
    w: Math.abs(u[0]) + Math.abs(v[0]), h: Math.abs(u[1]) + Math.abs(v[1]),
    axes: [[u[0] / width, u[1] / width, width / 2], [v[0] / depth, v[1] / depth, depth / 2]],
  };
}
function hits(b, dx, dy, obstacles) {
  var x = b.x + dx, y = b.y + dy;
  for (var i = 0; i < obstacles.length; i++) {
    var o = obstacles[i];
    const hw = b.w / 2 + 2, hh = b.h / 2 + 2;
    if (Math.abs(x - o.x) < hw + o.w / 2 && Math.abs(y - o.y) < hh + o.h / 2 &&
      (!o.axes || rotatedFootprintHits(o, x, y, hw, hh))) return true;
  }
  return false;
}
// even-odd point-in-polygon over [{ x, y }] screen points
export function insidePoly(x, y, poly) {
  var inside = false;
  for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    var a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
export function symbolRadius(zoom, normal, small, selected) {
  if (selected || zoom >= .5) return normal;
  const t = Math.max(0, (zoom - .2) / .3);
  return small + (normal - small) * t * t * (3 - 2 * t);
}

// Sample interior spans, scoring their midpoints against every boundary edge.
// A wide span alone can sit right against the inside of a concave corner.
export function stampAnchor(center, poly, holes = []) {
  if (poly.length < 3 || (!holes.length && insidePoly(center.x, center.y, poly))) return center;
  const ys = poly.map(p => p.y), low = Math.min(...ys), high = Math.max(...ys);
  let best = center, score = -1;
  for (let row = 0; row < 21; row++) {
    const y = low + (high - low) * (row + .5) / 21;
    const xs = [];
    for (const loop of [poly, ...holes]) for (let i = 0, a = loop.at(-1); i < loop.length; a = loop[i++]) {
      const b = loop[i];
      if ((a.y > y) !== (b.y > y)) xs.push(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y));
    }
    xs.sort((a, b) => a - b);
    for (let j = 1; j < xs.length; j += 2) {
      const x = (xs[j - 1] + xs[j]) / 2;
      let d = Infinity;
      for (const loop of [poly, ...holes]) for (let i = 0, a = loop.at(-1); i < loop.length; a = loop[i++]) {
        const dx = loop[i].x - a.x, dy = loop[i].y - a.y;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        d = Math.min(d, (x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2);
      }
      if (d > score) { best = { x, y }; score = d; }
    }
  }
  return best;
}

export function dragStamp(boxes, obstacles, dx, dy, named) {
  if (hits(boxes[0], dx, dy, obstacles)) return 0;
  if (boxes.length > 1 && hits(boxes[1], dx, dy, obstacles)) return named ? 1 : 0;
  return boxes.length;
}

function boxInside(b, dx, dy, poly) {
  var x0 = b.x + dx - b.w / 2, x1 = b.x + dx + b.w / 2, y0 = b.y + dy - b.h / 2, y1 = b.y + dy + b.h / 2;
  return insidePoly(x0, y0, poly) && insidePoly(x1, y0, poly) && insidePoly(x0, y1, poly) && insidePoly(x1, y1, poly);
}

// How far each offset list moves a stamp at most, per axis.
var offsetReach = new WeakMap([[STAMP_OFFSETS, { x: 96, y: 96 }]]);
function reachOf(offsets) {
  var r = offsetReach.get(offsets);
  if (r) return r;
  r = { x: 0, y: 0 };
  for (var i = 0; i < offsets.length; i++) {
    r.x = Math.max(r.x, Math.abs(offsets[i][0]));
    r.y = Math.max(r.y, Math.abs(offsets[i][1]));
  }
  offsetReach.set(offsets, r);
  return r;
}
/* The obstacles some slot of `offsets` could touch. The search tests hundreds
   of slots, and most of a plan's badges and pills stand in other rooms. */
export function reachableObstacles(boxes, obstacles, offsets) {
  if (!obstacles || !obstacles.length) return obstacles;
  var reach = reachOf(offsets || STAMP_OFFSETS);
  return obstacles.filter(function (o) {
    return boxes.some(function (b) {
      return Math.abs(b.x - o.x) <= reach.x + b.w / 2 + o.w / 2 + 3 && Math.abs(b.y - o.y) <= reach.y + b.h / 2 + o.h / 2 + 3;
    });
  });
}

/* stampSlot, remembered per `key` in `memo` (a Map): a hover or an animation
   frame repaints the labels with every stamp and nearby obstacle where it was.
   The numbers the search reads are compared, not object identities, and only
   the reachable obstacles count, so a change in another room is no miss.
   Callers must not change the pair they get. */
export function rememberedStampSlot(memo, key, boxes, obstacles, poly, offsets) {
  offsets = offsets || STAMP_OFFSETS;
  var near = reachableObstacles(boxes, obstacles, offsets) || [], read = [boxes.length, near.length], i;
  for (i = 0; i < boxes.length; i++) read.push(boxes[i].x, boxes[i].y, boxes[i].w, boxes[i].h);
  for (i = 0; i < poly.length; i++) read.push(poly[i].x, poly[i].y);
  for (i = 0; i < near.length; i++) {
    var o = near[i];
    read.push(o.x, o.y, o.w, o.h, o.axes ? 1 : 0);
    if (o.axes) for (const axis of o.axes) read.push(axis[0], axis[1], axis[2]);
  }
  var saved = memo.get(key);
  if (saved && saved.offsets === offsets && saved.read.length === read.length &&
    saved.read.every(function (v, j) { return Object.is(v, read[j]); })) return saved.slot;
  var slot = stampSlot(boxes, near, poly, offsets);
  if (memo.size > 400) memo.clear(); // rooms come and go with wall edits
  memo.set(key, { offsets: offsets, read: read, slot: slot });
  return slot;
}

/* Where a stamp (its pills, `boxes`) goes: [dx, dy] screen pixels to move it
   by — [0, 0] when nothing covers it — or null when every slot inside the
   room's screen polygon `poly` is taken (keep the spot, draw it faint). */
export function stampSlot(boxes, obstacles, poly, offsets) {
  offsets = offsets || STAMP_OFFSETS;
  obstacles = reachableObstacles(boxes, obstacles, offsets);
  var clear = function (dx, dy) {
    for (var i = 0; i < boxes.length; i++) if (hits(boxes[i], dx, dy, obstacles)) return false;
    return true;
  };
  if (!obstacles || !obstacles.length || clear(0, 0)) return [0, 0];
  for (var k = 1; k < offsets.length; k++) {
    var dx = offsets[k][0], dy = offsets[k][1];
    if (!clear(dx, dy)) continue;
    var inside = true;
    for (var j = 0; j < boxes.length && inside; j++) inside = boxInside(boxes[j], dx, dy, poly);
    if (inside) return offsets[k];
  }
  return null;
}

/* The outside dimension chains' numbers (js/plan2d/dim_chains.js) meet the
   same badges where a device sits on or by an outer wall. A number slides
   along its chain line, `axis` the line's true-screen unit direction, at most
   `room` px either way (what its segment leaves free), nearest first through
   stampSlot. Answers the shift in px along the line (0 when nothing covers
   it), or null when every slot is covered (draw it faint, as a stamp). */
export function dimLabelShift(box, obstacles, axis, room, step) {
  if (!obstacles || !obstacles.length) return 0;
  step = step || 4;
  var offsets = [[0, 0]], shifts = [0];
  for (var s = step; s <= room; s += step) {
    offsets.push([axis[0] * s, axis[1] * s], [-axis[0] * s, -axis[1] * s]);
    shifts.push(s, -s);
  }
  // the reach is limited by `offsets`: the lane polygon only has to hold them all
  var R = room + box.w + box.h + 4;
  var lane = [{ x: box.x - R, y: box.y - R }, { x: box.x + R, y: box.y - R }, { x: box.x + R, y: box.y + R }, { x: box.x - R, y: box.y + R }];
  var pick = stampSlot([box], obstacles, lane, offsets);
  if (!pick) return null;
  var at = offsets.indexOf(pick); // stampSlot answers a fresh [0, 0] when already clear
  return at > 0 ? shifts[at] : 0;
}

/* The visible device badges as stamp obstacles, or null unless services are
   the work set and the MEP layer is shown. Same filters as drawMEP; a badge's
   box covers its disc and the corner tags (js/mep/drawing.js drawNode). */
export function mepStampObstacles() {
  if (S.workSet !== "mep" || !isLayerVisible("mep")) return null;
  var m = ensureMEP();
  if (!m.show || !m.nodes.length) return null;
  var out = [];
  withNodePosMemo(function () {
    m.nodes.forEach(function (n) {
      if (m.vis[n.sys] === false || m.layerVis[n.layer || "wall"] === false) return;
      var def = nodeKindDef(n.sys, n.k) || {}, R = def.hub ? 9 : 7, p = nodePos(n);
      var s = rotatePx(sx(p.x), sz(p.z));
      out.push({ x: s.x, y: s.y, w: 2 * (R + 5), h: 2 * (R + 5) });
    });
  });
  return out;
}

// A room's outline in true-screen pixels.
export function roomScreenPoly(r) {
  return (r.pts || []).map(function (p) {
    return rotatePx(sx(p.x), sz(p.z));
  });
}
