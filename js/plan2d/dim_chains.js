/* The plan's outside dimension chains (js/dim_chain.js builds them): on all
   four sides of the building (the overall size stands outside the top and
   left ones),
   every wall thickness and every clear span between walls in plan order. The
   per-wall numbers that used to sit inside the rooms are left off for every
   wall a chain states, and for every wall of a room whose clear size its
   label prints (drawWall asks chainCoveredWall; drawRoomLabels asks
   roomInteriorSize) — the sales-plan / home-design-app convention: rooms
   carry their size, the walls stay clean, and a wall's own length appears
   when it is hovered or selected. Hovering or selecting a wall lights its
   own numbers here, with dashed leaders back to it. */
import { fmtLen } from "../display_units.js";
import { arcWallDimensionPoints, chainSegsOf, dimChain, dimensionWallBounds } from "../dim_chain.js";
import { jointContext, roomHidden, wallGeom, wallOutline } from "../geometry.js";
import { roomMeasurements } from "../room_summary.js";
import { planRotRad, rotatePx, sx, sz } from "../plan_view.js";
import { STAMP_FAINT, dimLabelShift, mepStampObstacles } from "./stamp_slots.js";
import { S } from "../state.js";
import { normalizeWallKind } from "../wall_curves.js";
import { pc } from "../plan2d.js";

/* Screen px from the building's outer face to the chain line; the overall
   dimension (drawOverallDims) stands outside it at OVERALL_DIM_PX. */
var CHAIN_DIM_PX = 18;
var OVERALL_DIM_PX = 46;
var CHAIN_HOT = "#2c5560";
var CHAIN_FONT = "'Inter', system-ui, 'Segoe UI', sans-serif";

var planChains = null, planChainsKey;

/* Rebuilt once per model paint from the walls on screen (`hid` is the paint's
   hidden-set map), before any wall is drawn, so drawWall knows which walls
   the chains already dimension. `rooms` are the paint's detected rooms: a
   rectangular one gets its clear size (roomMeasurements) and its walls drop
   their own numbers. */
function refreshDimChains(hid, rooms, paintKey) {
  const key = JSON.stringify((rooms || []).map(r => r && [r.key, roomHidden(r.key)]));
  if (paintKey != null && planChainsKey?.paintKey === paintKey && planChainsKey.key === key) return planChains;
  var walls = [], context = jointContext(undefined, S.walls || []);
  const catalogue = { wallTypes: S.wallTypes, walls: [] };
  (S.walls || []).forEach(function (w) {
    if (!w || (hid && hid.walls && hid.walls[w.id])) return;
    if (!S.nodes[w.a] || !S.nodes[w.b] || normalizeWallKind(w) === "roomDivider") return;
    var g = wallGeom(w);
    if (!g || !(g.L > 0.5)) return;
    const arc = g.kind === "arc";
    const pts = arc ? arcWallDimensionPoints(g.curve, w, catalogue) : wallOutline(w, undefined, context);
    if (pts?.length) walls.push({ id: w.id, ang: g.ang, arc, pts });
  });
  var pts = {};
  walls.forEach(function (w) { pts[w.id] = w.pts; });
  var side = chainSides(walls), chains = {
    top: dimChain(side.top, "x"), bottom: dimChain(side.bottom, "x", true),
    left: dimChain(side.left, "z"), right: dimChain(side.right, "z", true),
  }, covered = {};
  walls.forEach(function (w) {
    if (!w.arc && Object.values(chains).some(chain => chain.walls[w.id])) covered[w.id] = true;
  });
  var sizes = {};
  (rooms || []).forEach(function (r) {
    if (!r || roomHidden(r.key)) return;
    var m = roomMeasurements(S, r);
    if (!m || !m.interior) return;
    sizes[r.key] = m.interior;
    String(r.key).split(",").forEach(function (id) { covered[id] = true; });
  });
  planChains = { chains: chains, pts: pts, exterior: side.exterior, covered: covered, sizes: sizes };
  planChainsKey = { paintKey, key };
  return planChains;
}

/* A room's clear size { width, depth } (cm) when it is a plain rectangle the
   label states, else null. */
function roomInteriorSize(key) {
  return (planChains && planChains.sizes[key]) || null;
}

/* Which walls each outside chain reads, and which walls are the building's
   shell. A chain along the top states what you meet walking along the top
   face — the walls that reach it — not every partition anywhere in the plan
   projected onto it: a bathroom/corridor wall in the middle column used to
   cut Bedroom 2's left-side span (390) into 240 + 10 + 140, numbers that
   belong to no room on that side. Walls the chains leave out keep their own
   number on the plan (chainCovers). A wall is exterior when its footprint
   lies on the building's outer bounds. */
function chainSides(walls) {
  const shell = dimensionWallBounds(walls);
  const straight = walls.filter(w => !w.arc);
  const bb = dimensionWallBounds(straight) || shell;
  const firstThickness = new Map();
  for (const wall of S.walls || []) {
    if (wall && !firstThickness.has(wall.id)) firstThickness.set(wall.id, wall.thickness);
  }
  const band = walls.reduce((max, w) => Math.max(max, firstThickness.get(w.id) || 0), 0) + 2;
  var top = [], bottom = [], left = [], right = [], exterior = {};
  walls.forEach(function (w) {
    const bound = dimensionWallBounds([w]);
    if (!bound) return;
    const { minx, minz, maxx, maxz } = bound;
    // A curve can set a new extremum along a chain on an adjacent face.
    const projectsX = w.arc && (minx < bb.minx - 0.5 || maxx > bb.maxx + 0.5);
    const projectsZ = w.arc && (minz < bb.minz - 0.5 || maxz > bb.maxz + 0.5);
    const sides = w.arc ? shell : bb;
    if (projectsX || minz <= sides.minz + band) top.push(w);
    if (projectsX || maxz >= sides.maxz - band) bottom.push(w);
    if (projectsZ || minx <= sides.minx + band) left.push(w);
    if (projectsZ || maxx >= sides.maxx - band) right.push(w);
    var horiz = Math.abs(Math.cos(w.ang)) > Math.abs(Math.sin(w.ang));
    if (horiz ? (minz <= bb.minz + 0.5 || maxz >= bb.maxz - 0.5)
      : (minx <= bb.minx + 0.5 || maxx >= bb.maxx - 0.5)) exterior[w.id] = true;
  });
  return { top: top, bottom: bottom, left: left, right: right, exterior: exterior };
}

function chainCoveredWall(w) {
  return !!(w && S.showDims && planChains && planChains.covered[w.id]);
}

/* The walls whose numbers are lit: the one under the cursor and the selected. */
function hotWallIds() {
  var ids = [];
  if (S.hoverWall && S.hoverWall.id != null) ids.push(S.hoverWall.id);
  var s = S.sel;
  if (s && s.kind === "wall" && s.ref) ids.push(s.ref.id);
  else if (s && s.kind === "walls" && s.refs) s.refs.forEach(function (w) { if (w) ids.push(w.id); });
  return ids;
}

/* The numbers outside the building on the plan now, in true-screen boxes: the
   selection's action bar keeps off them. */
let outsideDims = [];
const outsideDimBoxes = () => S.showDims ? outsideDims : [];
const noteOutsideDim = box => { if (box) outsideDims.push(box); };

/* A chain number, upright whatever the plan rotation, centred at (X, Y) on a
   small backing so it reads on a dark grid too. Returns its extent along the
   chain, in px, so the caller can keep neighbours apart. */
function chainText(X, Y, txt, alongX, hot, quiet) {
  var a = planRotRad(), t = (alongX ? 0 : Math.PI / 2) + a;
  while (t >= Math.PI / 2 - 1e-6) t -= Math.PI;
  while (t < -Math.PI / 2 - 1e-6) t += Math.PI;
  pc.save();
  pc.font = chainFont(hot, quiet);
  var tw = pc.measureText(txt).width;
  pc.translate(X, Y);
  pc.rotate(t - a);
  pc.textAlign = "center";
  pc.textBaseline = "middle";
  // solid paper under every number: at part opacity it went grey on grey over
  // the dark canvas. A number out of focus has quieter ink instead.
  pc.fillStyle = quiet ? "#f1eee8" : "#fff";
  pc.fillRect(-tw / 2 - 2.5, quiet ? -6 : -6.5, tw + 5, quiet ? 12 : 13);
  pc.fillStyle = hot ? CHAIN_HOT : quiet ? "#6b6356" : "#3d372e";
  pc.fillText(txt, 0, 0.5);
  pc.restore();
  const p = rotatePx(X, Y), c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  noteOutsideDim({ x: p.x, y: p.y, w: (tw + 5) * c + 13 * s, h: (tw + 5) * s + 13 * c });
  return tw + 5;
}
function chainFont(hot, quiet) {
  return (hot ? "700 11px " : quiet ? "500 9.5px " : "600 11px ") + CHAIN_FONT;
}
function chainTextWidth(txt, hot, quiet) {
  pc.save();
  pc.font = chainFont(hot, quiet);
  var w = pc.measureText(txt).width + 5;
  pc.restore();
  return w;
}

/* Where a chain number goes with MEP device badges on the plan (`badges`,
   true-screen boxes from mepStampObstacles; null outside the Services work
   set): `at` slid along the chain line, at most `room` px, off any badge, the
   way room stamps step aside (stamp_slots.js). `shift` is how far it slid;
   `faint` when no slot is free, so the badge it sits on still reads. */
function chainLabelPlace(at, w, alongX, room, badges) {
  if (!badges) return { at: at, shift: 0, faint: false };
  var a = planRotRad(), ax = alongX ? [Math.cos(a), Math.sin(a)] : [-Math.sin(a), Math.cos(a)];
  var p = rotatePx(at[0], at[1]);
  var box = { x: p.x, y: p.y, w: Math.abs(w * ax[0]) + Math.abs(13 * ax[1]), h: Math.abs(w * ax[1]) + Math.abs(13 * ax[0]) };
  var shift = dimLabelShift(box, badges, ax, Math.max(0, room));
  if (shift === null) return { at: at, shift: 0, faint: true };
  return { at: alongX ? [at[0] + shift, at[1]] : [at[0], at[1] + shift], shift: shift, faint: false };
}

/* One chain: `alongX` = a row along x (top or bottom), else a column (left or
   right); `far` = the bottom / right side. `o` is the outward direction in
   screen px (-1 above / left of the building, +1 below / right). */
function drawChain(chain, bb, alongX, far, hot, badges) {
  if (!chain || !chain.segs.length) return;
  var o = far ? 1 : -1,
    face = alongX ? sz(far ? bb.maxz : bb.minz) : sx(far ? bb.maxx : bb.minx),
    line = face + o * CHAIN_DIM_PX,
    P = function (v, off) { return alongX ? [sx(v), off] : [off, sz(v)]; },
    toPx = alongX ? sx : sz;
  var pts = [];
  chain.segs.forEach(function (s, i) {
    if (!i) pts.push(s.a);
    pts.push(s.b);
  });
  pc.save();
  pc.lineCap = "butt";
  pc.strokeStyle = "#9a8f78"; // the overall size's line: it reads on light and dark paper
  pc.lineWidth = 1;
  pc.beginPath();
  var p0 = P(pts[0], line), p1 = P(pts[pts.length - 1], line);
  pc.moveTo(p0[0], p0[1]);
  pc.lineTo(p1[0], p1[1]);
  // witness line from near the building to past the chain, and the oblique
  // tick architectural chains are read by
  pts.forEach(function (v) {
    var e0 = P(v, face + o * 3), e1 = P(v, line + o * 4), c = P(v, line);
    const witness = chain.witnesses?.get(v);
    if (witness) e0 = [sx(witness.x), sz(witness.z)];
    pc.moveTo(e0[0], e0[1]);
    pc.lineTo(e1[0], e1[1]);
    pc.moveTo(c[0] - 3, c[1] + 3);
    pc.lineTo(c[0] + 3, c[1] - 3);
  });
  pc.stroke();
  pc.restore();
  var lit = [];
  hot.forEach(function (id) {
    chainSegsOf(chain, id).forEach(function (s) { if (lit.indexOf(s) === -1) lit.push(s); });
  });
  if (lit.length) {
    pc.save();
    pc.strokeStyle = CHAIN_HOT;
    pc.lineWidth = 2.2;
    pc.beginPath();
    lit.forEach(function (s) {
      var a = P(s.a, line), b = P(s.b, line);
      pc.moveTo(a[0], a[1]);
      pc.lineTo(b[0], b[1]);
    });
    pc.stroke();
    // dashed leaders from the lit wall's own ends out to its numbers
    pc.lineWidth = 1;
    pc.setLineDash([4, 3]);
    pc.beginPath();
    hot.forEach(function (id) {
      var e = chain.walls[id], wp = planChains.pts[id];
      if (!e || !wp) return;
      var near = far ? -Infinity : Infinity;
      wp.forEach(function (p) {
        var v = alongX ? p.z : p.x;
        near = far ? Math.max(near, v) : Math.min(near, v);
      });
      var from = alongX ? sz(near) : sx(near);
      [e.lo, e.hi].forEach(function (v) {
        var a = P(v, from), b = P(v, line);
        pc.moveTo(a[0], a[1]);
        pc.lineTo(b[0], b[1]);
      });
    });
    pc.stroke();
    pc.restore();
  }
  /* Each number on the outer side of the line when it fits its segment. A
     wall thickness too narrow for its number drops to the inner side, between
     the line and the building, where the clear spans never write; a clear
     span too narrow is left off. A lit segment always shows its number. */
  /* Emphasis: with nothing hovered or selected the clear spans lead and the
     wall thicknesses stand back; a hovered or selected wall takes the lead for
     its numbers and everything else stands back. */
  var baseAlpha = pc.globalAlpha;
  var innerEnd = -Infinity, outerEnd = -Infinity;
  chain.segs.forEach(function (s) {
    var c0 = toPx(s.a), c1 = toPx(s.b), lo = Math.min(c0, c1), hi = Math.max(c0, c1),
      mid = (lo + hi) / 2, isLit = lit.indexOf(s) !== -1,
      txt = fmtLen(s.b - s.a, { domain: "plan", suffix: false }),
      quiet = hot.length ? !isLit : s.kind === "wall",
      w = chainTextWidth(txt, isLit, quiet);
    var room = (hi - lo - w - 2) / 2, put;
    if (w + 2 <= hi - lo || (isLit && mid - w / 2 > outerEnd)) {
      put = chainLabelPlace(alongX ? [mid, line + o * 7] : [line + o * 7, mid], w, alongX, room, badges);
      pc.globalAlpha = baseAlpha * (put.faint ? STAMP_FAINT : 1);
      chainText(put.at[0], put.at[1], txt, alongX, isLit, quiet);
      outerEnd = mid + put.shift + w / 2;
    } else if (s.kind === "wall" && mid - w / 2 > innerEnd + 2) {
      put = chainLabelPlace(alongX ? [mid, line - o * 8] : [line - o * 8, mid], w, alongX, 0, badges);
      pc.globalAlpha = baseAlpha * (put.faint ? STAMP_FAINT : 1);
      chainText(put.at[0], put.at[1], txt, alongX, isLit, quiet);
      innerEnd = mid + w / 2;
    }
  });
  pc.globalAlpha = baseAlpha;
}

function drawDimChains(bb) {
  outsideDims = [];
  if (!bb || !planChains) return;
  var hot = hotWallIds();
  var c = planChains.chains;
  var badges = mepStampObstacles(); // null unless Services is the work set
  drawChain(c.top, bb, true, false, hot, badges);
  drawChain(c.bottom, bb, true, true, hot, badges);
  drawChain(c.left, bb, false, false, hot, badges);
  drawChain(c.right, bb, false, true, hot, badges);
}

export { OVERALL_DIM_PX, chainCoveredWall, drawDimChains, noteOutsideDim, outsideDimBoxes, refreshDimChains, roomInteriorSize };
