/* Dock drop targets, insertion positions and floating previews, split out of
   js/plan_tools_dock.js. It shares the editor's state through live imports from
   ../plan_tools_dock.js. */
import {
  EDGE_ZONES, FLUSH, FREE, JOIN_PAD, SNAP_PAD, ZONES, drag, els, members,
  pane, statusH, wraps, zoneState,
} from "../plan_tools_dock.js";

function targetFor(px, py, pw, ph, axisNow, noDock) {
  var d = { left: px, right: pw - px, top: py, bottom: ph - py };
  var edge = "left";
  ["right", "top", "bottom"].forEach(function (k) { if (d[k] < d[edge]) edge = k; });
  var horiz = edge === "top" || edge === "bottom";
  var wantAxis = horiz ? "h" : "v";

  if (noDock) return { zone: FREE, axis: axisNow || wantAxis };

  /* Dropped ON or immediately beside a panel: join that group. Do not require
     the nearest pane edge to match — a column on the left is still the target
     when the pointer is 10px off it, even if the top edge is closer. */
  var best = null;
  ZONES.forEach(function (id) {
    var R = occupied(id);
    if (!R) return;
    var near = Math.max(
      px < R.x ? R.x - px : px > R.r ? px - R.r : 0,
      py < R.y ? R.y - py : py > R.b ? py - R.b : 0,
    );
    if (near <= JOIN_PAD && (!best || near < best.d)) best = { id: id, d: near };
  });
  // Inside the explicit edge band, Shift chooses that edge or corner. A
  // nearby palette must not steal a deliberate corner drop.
  if (best && Math.min(d.left, d.right, d.top, d.bottom) > SNAP_PAD) return { zone: best.id, axis: axisNow || zoneState(best.id).axis };

  /* Nowhere near an edge and not on a group: the drop means the plan.
     A free panel keeps the axis it already had. */
  if (Math.min(d.left, d.right, d.top, d.bottom) > SNAP_PAD) {
    return { zone: FREE, axis: axisNow || wantAxis };
  }

  var along = horiz ? px / Math.max(1, pw) : py / Math.max(1, ph);
  var end = along < 1 / 3 ? 1 : along > 2 / 3 ? 2 : 0;
  var cand = EDGE_ZONES[edge][end];
  // If the candidate corner is already occupied by a panel with a conflicting axis,
  // target the edge's main zone (top, bottom, left, right) instead of corrupting the corner.
  if (cand !== edge && occupied(cand) && zoneState(cand).axis !== wantAxis) {
    cand = edge;
  }
  return { zone: cand, axis: wantAxis };
}

// The union of what is already in the zone, in pane coordinates.
function occupied(id) {
  var pr = pane.getBoundingClientRect(), box = null;
  members(id, true).forEach(function (k) {
    var r = wraps[k].getBoundingClientRect();
    var b = { x: r.left - pr.left, y: r.top - pr.top, r: r.right - pr.left, b: r.bottom - pr.top };
    box = box
      ? { x: Math.min(box.x, b.x), y: Math.min(box.y, b.y), r: Math.max(box.r, b.r), b: Math.max(box.b, b.b) }
      : b;
  });
  if (!box) return null;
  box.w = box.r - box.x;
  box.h = box.b - box.y;
  return box;
}

/* Beside, or under? Determines flow and lead from spatial intent: along the
   rail's primary axis (column for vertical rails, row for horizontal rails) by
   default, or across the rail if dragged sideways into the pane. */
function insertion(id, px, py) {
  var R = occupied(id);
  if (!R) return { flow: zoneState(id).flow, lead: true, rect: null };
  var f = FLUSH[id], axis = zoneState(id).axis;
  var pr = pane.getBoundingClientRect();
  var band = SNAP_PAD + 8;
  /* A pointer in the snap band is choosing the edge, not "under the pill
     already there". Stacking in that band is what parked a column 46px down. */
  if (f.indexOf("top") >= 0 && py <= band) {
    return { flow: "row", lead: px < R.x + R.w / 2, rect: R };
  }
  if (f.indexOf("bottom") >= 0 && (pr.height - py) <= band) {
    return { flow: "row", lead: px < R.x + R.w / 2, rect: R };
  }
  if (f.indexOf("left") >= 0 && px <= band) {
    return { flow: "column", lead: py < R.y + R.h / 2, rect: R };
  }
  if (f.indexOf("right") >= 0 && (pr.width - px) <= band) {
    return { flow: "column", lead: py < R.y + R.h / 2, rect: R };
  }
  var flow, lead;
  if (axis === "v") {
    // Vertical rail (left / right edge):
    // The natural layout along the rail is a column. If the cursor is near or past
    // the top or bottom of what is already there, stack vertically.
    // Only if the cursor is vertically alongside the group and clearly dragged into
    // the pane does it tile horizontally into a row.
    if (py > R.b - 20) {
      flow = "column";
      lead = false;
    } else if (py < R.y + 20) {
      flow = "column";
      lead = true;
    } else {
      flow = "row";
      if (f.indexOf("left") >= 0) {
        lead = px < R.x + 24;
      } else if (f.indexOf("right") >= 0) {
        lead = px > R.r - 24;
      } else {
        lead = px < R.x + R.w / 2;
      }
    }
  } else {
    // Horizontal rail (top / bottom edge):
    // The natural layout along the rail is a row. If the cursor is near or past
    // the start or end of the row, tile horizontally.
    // Only if the cursor is horizontally inside the group and clearly dragged down/up
    // into the pane does it stack vertically into a second row.
    if (px > R.r - 20) {
      flow = "row";
      lead = f.indexOf("right") >= 0;
    } else if (px < R.x + 20) {
      flow = "row";
      lead = f.indexOf("left") >= 0;
    } else {
      flow = "column";
      if (f.indexOf("top") >= 0) {
        lead = py < R.y + 24;
      } else if (f.indexOf("bottom") >= 0) {
        lead = py > R.b - 24;
      } else {
        lead = py < R.y + R.h / 2;
      }
    }
  }
  return { flow: flow, lead: lead, rect: R };
}

/* Where the panel lands. The slot is the card they are holding, parked
   against the edge — not a restyled row/column the dock guessed for them. */
function previewRect(target, ins, pw, ph) {
  var f = FLUSH[target.zone], R = ins.rect;
  var w = Math.min(drag.w, pw), h = drag.h;
  var bottom = ph - statusH();
  if (!R) {
    return {
      x: f.indexOf("left") >= 0 ? 0 : f.indexOf("right") >= 0 ? pw - w : (pw - w) / 2,
      y: f.indexOf("top") >= 0 ? 0 : f.indexOf("bottom") >= 0 ? bottom - h : (bottom - h) / 2,
      w: w, h: h,
    };
  }
  var flow = ins.flow;
  if (flow === "row" && R.w + w > pw) {
    flow = "column";
    ins.flow = "column";
  }
  if (flow === "row") {
    var atEnd = f.indexOf("right") >= 0;
    return {
      x: ins.lead ? (atEnd ? R.r - w : R.x) : atEnd ? R.x - w : R.r,
      y: R.y, w: w, h: h,
    };
  }
  var atBottom = f.indexOf("bottom") >= 0;
  return {
    x: R.x,
    y: ins.lead ? (atBottom ? R.b - h : R.y) : atBottom ? R.y - h : R.b,
    w: w, h: h,
  };
}

/* What the panel measures on its own, laid out along `axis`. Measured rather
   than guessed by swapping width for height: a tool column is 54 wide and 596
   tall, but the same tools in a row are 578 × 44 and wrap to 290 × 146 in a
   narrow pane — no arithmetic on the column's box predicts that. Cached per
   axis, so a drag that crosses the pane measures twice at most. */
function natural(key, axis) {
  var w = wraps[key], cached = drag && drag.sizes[axis];
  if (cached) return cached;
  var el = els[key];
  var wasW = w.style.width, wasH = w.style.height;
  var wasAxis = w.getAttribute("data-axis");
  w.style.width = "";
  w.style.height = "";
  w.setAttribute("data-axis", axis);
  el.setAttribute("data-axis", axis);
  var r = w.getBoundingClientRect();
  var size = { w: Math.round(r.width), h: Math.round(r.height) };
  if (wasAxis) { w.setAttribute("data-axis", wasAxis); el.setAttribute("data-axis", wasAxis); }
  w.style.width = wasW;
  w.style.height = wasH;
  if (drag) drag.sizes[axis] = size;
  return size;
}

function floatAt(x, y) {
  var w = wraps[drag.key];
  w.style.left = Math.round(x) + "px";
  w.style.top = Math.round(y) + "px";
}

export { floatAt, insertion, natural, previewRect, targetFor };
