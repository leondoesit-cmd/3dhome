/* Where the 3D pane's tags are drawn (js/planner_3d.js), in screen space.
   Pure: boxes and a pane size in, centres out; no DOM, no planner state.
   A box is { x, y (centre), w, h } in CSS px, a pane { w, h }. */

var GAP = 2, EDGE = 4, NEAR = 16;

function hold(v, half, size) { return Math.max(half + EDGE, Math.min(size - half - EDGE, v)); }

/** The x that keeps a tag at the pane's side whole. */
export function clampTagX(box, pane) { return hold(box.x, box.w / 2, pane.w); }

/** Where `box` goes among the `placed` ones: its own spot (held inside the
 *  pane) when that is clear, else the clear spot nearest to it that touches a
 *  neighbour's edge (above / below, beside, or both); its own spot again when
 *  none is. A tag anchored above or below the pane is not dragged into it. */
export function placeTag(placed, box, pane) {
  var w = box.w, h = box.h, x = clampTagX(box, pane), seen = box.y >= 0 && box.y <= pane.h,
    y = seen ? hold(box.y, h / 2, pane.h) : box.y, own = { x: x, y: y };
  function free(px, py) {
    return placed.every(function (p) {
      return Math.abs(p.x - px) >= (p.w + w) / 2 + GAP - 1e-6 || Math.abs(p.y - py) >= (p.h + h) / 2 + GAP - 1e-6;
    });
  }
  if (!seen || free(x, y)) return own;
  function far(p) { return Math.abs(p.x - x) + Math.abs(p.y - y); }
  var xs = [x], ys = [y], spots = [];
  placed.slice().sort(function (a, b) { return far(a) - far(b); }).slice(0, NEAR).forEach(function (p) {
    var dx = (p.w + w) / 2 + GAP, dy = (p.h + h) / 2 + GAP;
    xs.push(p.x - dx, p.x + dx);
    ys.push(p.y - dy, p.y + dy);
  });
  xs.forEach(function (px) {
    if (hold(px, w / 2, pane.w) !== px) return;
    ys.forEach(function (py) { if (hold(py, h / 2, pane.h) === py) spots.push({ x: px, y: py }); });
  });
  spots.sort(function (a, b) { return far(a) - far(b); });
  return spots.find(function (s) { return free(s.x, s.y); }) || own;
}

/** Every box placed in order, the earlier ones staying put: -> [{ x, y }]. */
export function stackTags(boxes, pane) {
  var placed = [];
  return (boxes || []).map(function (box) {
    var at = placeTag(placed, box, pane);
    placed.push({ x: at.x, y: at.y, w: box.w, h: box.h });
    return at;
  });
}
