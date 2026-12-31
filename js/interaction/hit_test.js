import { inRoom } from "../geometry/room_boundary.js";
/* The planner's hit testing, broad phase, rank gates and smart alignment, split
   out of js/interaction.js. It shares the editor's state through live imports
   from ../interaction.js. */
import { isLamp } from "../furniture.js";
import { bevelEnd, branchEnd } from "../wall_junctions.js";
import { detectRooms, hiddenSets, jointContext, pointInPoly, usedNodes, wallById, wallCuts, wallGeom, wallOutline, wallPointAt, wallProject, wallTangentAt } from "../geometry.js";
import { snapMul } from "../interaction/wall_snap.js";
import { isLayerHidden, layerRank } from "../layers.js";
import { inputIs3D, inputScale, plannerInputView } from "../planner_input.js";
import { planIndex } from "../spatial_index.js";
import { S, clamp, fin } from "../state.js";
import { itemUserUnpickable } from "../user_layers.js";
import {
  KIND_CACHE, PICK_SLOP, SNAP_FLASH_MS, snapSession,
} from "../interaction.js";

// Screen px of tolerance -> world cm, slop applied. Guards the degenerate
// transform (SC 0/NaN) the same way the call sites used to do by hand.
function tolCm(px) {
  var v = (px * PICK_SLOP) / inputScale();
  return isFinite(v) && v > 0 ? v : px * PICK_SLOP;
}

export function openingDragStation(w, x, z, g) {
  if (g.kind === "arc") return wallProject(w, x, z).s;
  return (x - g.a.x) * g.ux + (z - g.a.z) * g.uz;
}

function kindList(kind) {
  return KIND_CACHE[kind] || (KIND_CACHE[kind] = [kind]);
}
/* Candidates of one kind within `r` of the cursor, in the array order the
   linear scans used. Sorting a handful of records per query is far below the
   scan it replaces, and it is what keeps an exact-tie winner identical. */
function nearRecs(px, pz, r, kind) {
  var out = planIndex.query(px, pz, r, kindList(kind));
  if (out.length > 1) out.sort(function (a, b) { return a.ord - b.ord; });
  return out;
}

/* The axis-aligned box of a wall's centreline, padded by a whole thickness.

   For an arc the box is the exact one: the two endpoints, plus each of the four
   axis extremes of the circle that falls inside the swept angle. Sampling the
   curve would not do — a sampled hull can cut a bulge, and a wall the grid
   forgets is a snap the user loses. */
function wallBoxOf(w, g) {
  var x0, x1, z0, z1;
  if (g.kind === "arc" && g.curve && g.curve.center && fin(g.curve.radius)) {
    var c = g.curve;
    var pts = [g.a, g.b, c.a, c.b];
    x0 = z0 = Infinity;
    x1 = z1 = -Infinity;
    pts.forEach(function (p) {
      if (!p || !fin(p.x) || !fin(p.z)) return;
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.z < z0) z0 = p.z;
      if (p.z > z1) z1 = p.z;
    });
    for (var q = 0; q < 4; q++) {
      var base = (q * Math.PI) / 2;
      for (var turn = -2; turn <= 2; turn++) {
        var ang = base + turn * 2 * Math.PI;
        var t = c.sweep ? (ang - c.startAngle) / c.sweep : -1;
        if (!(t >= 0 && t <= 1)) continue;
        var ex = c.center.x + Math.cos(ang) * c.radius,
          ez = c.center.z + Math.sin(ang) * c.radius;
        if (ex < x0) x0 = ex;
        if (ex > x1) x1 = ex;
        if (ez < z0) z0 = ez;
        if (ez > z1) z1 = ez;
        break;
      }
    }
  } else {
    x0 = Math.min(g.a.x, g.b.x);
    x1 = Math.max(g.a.x, g.b.x);
    z0 = Math.min(g.a.z, g.b.z);
    z1 = Math.max(g.a.z, g.b.z);
  }
  if (!fin(x0) || !fin(z0) || !fin(x1) || !fin(z1)) return null;
  var pad = Math.max(0, w.thickness || 0);
  return { minx: x0 - pad, minz: z0 - pad, maxx: x1 + pad, maxz: z1 + pad };
}

// A bridge or continuation can inherit a tip beyond the usual padding.
// Only pieces whose cuts could exhaust their length need a full solve.
// Even with a location offset each face lies within one thickness of
// the node line. Project both widths onto the axis to bound each cut.
function includeWallTips(boxes, byNode) {
  let context, byWall;
  function reach(box, arms) {
    const other = arms.first === box ? arms.second : arms.first;
    const sine = Math.abs(box.ux * other.uz - box.uz * other.ux);
    return (box.ref.thickness + other.ref.thickness) / sine;
  }
  function include(box, p) {
    if (!p || !box) return;
    box.minx = Math.min(box.minx, p.x);
    box.minz = Math.min(box.minz, p.z);
    box.maxx = Math.max(box.maxx, p.x);
    box.maxz = Math.max(box.maxz, p.z);
  }
  for (const box of boxes) {
    const w = box.ref, a = byNode[w.a], b = byNode[w.b];
    if (!a || !b) continue;
    if (a.walls.length < 3 && b.walls.length < 3 &&
        (!a.second || !b.second || reach(box,a) + reach(box,b) < box.length - 0.2)) continue;
    context ||= jointContext();
    for (const node of [w.a,w.b]) {
      const end = bevelEnd(w,node,undefined,context) || branchEnd(w,node,undefined,context);
      if (!end) continue;
      include(box,end[1]);
      include(box,end[-1]);
      for (const p of end.bends || []) include(box,p);
      if (end.bridge || end.run) {
        const arms = byNode[node];
        let other = arms.first === box ? arms.second : arms.first;
        if (arms.walls.length>2) {
          byWall ||= new Map(boxes.map(b=>[b.ref,b]));
          other=byWall.get(end.walls.find(a=>a!==w && (a.a===node || a.b===node)));
        }
        include(other,end[1]);
        include(other,end[-1]);
      }
    }
  }
}

function layerOpen(id) {
  if (snapSession) return snapSession.open[id] !== false;
  return !isLayerHidden(id);
}

/* Everything the pointer paths can land on, as index records. Called by the
   index itself on the first query after an invalidation, which is why it is
   handed over as a function rather than an array: a gesture that mutates the
   model twenty times pays for one rebuild, on the first query that needs it,
   instead of one per mutation.

   Node records carry the ids of the walls that use them because hitNode()
   refuses a corner left behind only by hidden walls, and that question cannot
   be answered from the corner alone. `usedNodes()` — the set snapPoint's corner
   pass reads — is the same set without the hidden filter, so both callers are
   served by one record list. */
function planIndexRecords(band) {
  var recs = [];
  if (band !== "objects" && layerOpen("structure")) {
    var byNode = {}, openingHosts = S.openings.length ? new Map() : null, boxes = [];
    S.walls.forEach(function (w, i) {
      var g = wallGeom(w);
      var box = g && g.a && g.b ? wallBoxOf(w, g) : null;
      if (openingHosts) {
        var key = String(w.id);
        if (!openingHosts.has(key)) openingHosts.set(key, fin(g?.L) ? box : null);
      }
      if (!g || !g.a || !g.b) return;
      if (box) {
        box.kind = "wall";
        box.id = w.id;
        box.ref = w;
        box.ord = i;
        box.length = g.L;
        box.ux = g.ux;
        box.uz = g.uz;
        boxes.push(box);
        recs.push(box);
      }
      [w.a, w.b].forEach(function (k) {
        var n = S.nodes[k];
        if (!n || !fin(n.x) || !fin(n.z)) return;
        var rec = byNode[k];
        if (!rec) {
          rec = byNode[k] = {
            kind: "node", id: +k, ord: +k, walls: [],
            minx: n.x, minz: n.z, maxx: n.x, maxz: n.z,
          };
          recs.push(rec);
        }
        rec.walls.push(w.id);
        if (!rec.first) rec.first = box;
        else rec.second = box;
      });
    });
    includeWallTips(boxes, byNode);
    /* An opening takes its whole host wall's box. Its jambs and the cursor
       projection both callers measure from lie on that wall, so the wall's box
       is a superset of anything either could reach — and one that is already
       arc-correct, where a box spanning only the two jamb points would cut the
       bulge of a curved wall between them. Openings are few per wall, so the
       coarser box costs a handful of rejected candidates and no scan. */
    S.openings.forEach(function (o, i) {
      var box = openingHosts.get(String(o.wall));
      if (!box) return;
      recs.push({ ...box, kind: "opening", id: o.id, ref: o, ord: i });
    });
  }
  if (band === "structure") return recs;
  if (layerOpen("furniture"))
    S.items.forEach(function (it, i) {
      if (!it || !fin(it.x) || !fin(it.z)) return;
      var a = ((it.rot || 0) * Math.PI) / 180,
        ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
      // half-extents of the axis-aligned hull of the rotated footprint
      var hx = (Math.abs(it.w || 0) * ca + Math.abs(it.d || 0) * sa) / 2,
        hz = (Math.abs(it.w || 0) * sa + Math.abs(it.d || 0) * ca) / 2;
      recs.push({
        kind: "item", id: it.id, ref: it, ord: i,
        minx: it.x - hx, maxx: it.x + hx, minz: it.z - hz, maxz: it.z + hz,
      });
    });
  if (layerOpen("annotations"))
    (S.markers || []).forEach(function (m, i) {
      if (!m || !fin(m.x) || !fin(m.z)) return;
      recs.push({
        kind: "marker", id: m.id, ref: m, ord: i,
        minx: m.x, maxx: m.x, minz: m.z, maxz: m.z,
      });
    });
  return recs;
}

/* ---- rank gates on the hit tests ----
   Every hit function below opens by asking its layer's rank and answering null
   at Infinity — ghosted or hidden geometry is not there as far as the pointer
   is concerned. Ranks 0 and 1 both still answer; separating those two is the
   pointerdown chain's job (see runSelectPass), not the hit test's, because a
   rank-1 wall must still be selectable and readable in the inspector. */
function hitNode(px, pz) {
  if (layerRank("structure") === Infinity) return null;
  // corners of the walls actually on the plan — a corner left only by hidden
  // walls isn't drawn, so it isn't grabbable either (mirrors plan2d drawNodes)
  var hid = hiddenSets(),
    thr = tolCm(10),
    best = null,
    bd = thr;
  /* Records arrive in ascending node index, which is the order the `for..in`
     over usedNodes() ran in — and `d < bd` is strict, so two coincident corners
     are still separated the same way round. */
  var near = nearRecs(px, pz, thr, "node");
  for (var i = 0; i < near.length; i++) {
    var rec = near[i], shown = false;
    for (var j = 0; j < rec.walls.length; j++)
      if (!hid.walls[rec.walls[j]]) { shown = true; break; }
    if (!shown) continue;
    var n = S.nodes[rec.id];
    if (!n) continue;
    var d = Math.hypot(px - n.x, pz - n.z);
    if (d < bd) {
      bd = d;
      best = rec.id;
    }
  }
  return best;
}
function hitOpening(px, pz) {
  if (layerRank("structure") === Infinity) return null;
  var hid = hiddenSets();
  // backwards, as the linear scan was: the opening latest in the array wins an
  // overlap. nearRecs() hands them back in array order, so reversing it here is
  // the same traversal over a shorter list.
  var nearOp = nearRecs(px, pz, tolCm(10), "opening");
  for (var i = nearOp.length - 1; i >= 0; i--) {
    var o = nearOp[i].ref,
      w = wallById(o.wall);
    if (!w || hid.walls[o.wall]) continue;
    var gm = wallGeom(w), projected = wallProject(w, px, pz);
    if (!projected) continue;
    var s = clamp(o.s, o.width / 2, gm.L - o.width / 2);
    if (Math.abs(projected.s - s) < o.width / 2 && projected.distance < w.thickness / 2 + tolCm(10))
      return o;
  }
  return null;
}
function inItem(px, pz, it, pad) {
  var A = (it.rot * Math.PI) / 180,
    ca = Math.cos(A),
    sa = Math.sin(A);
  var lx = (px - it.x) * ca + (pz - it.z) * sa,
    lz = -(px - it.x) * sa + (pz - it.z) * ca;
  return Math.abs(lx) <= it.w / 2 + pad && Math.abs(lz) <= it.d / 2 + pad;
}
// What is drawn is what can be picked: anything a hidden room took off the
// plan is skipped here too (hiddenSets costs nothing when nothing is hidden).
function hitItem(px, pz) {
  if (layerRank("furniture") === Infinity) return null;
  var i,
    it,
    hid = hiddenSets();
  /* The lamp pass grows the footprint by up to tolCm(16) + tolCm(6) along the
     item's OWN axes, so a point it accepts can sit as far as that times root
     two from the axis-aligned box the grid stores. 1.5 is the smallest tidy
     number above root two, and querying wide costs a few rejected candidates
     where querying short would lose a lamp at 45 degrees. */
  var near = nearRecs(px, pz, tolCm(22) * 1.5, "item");
  let footprint = null, expandedLamp = null;
  for (i = near.length - 1; i >= 0; i--) {
    it = near[i].ref;
    // hidden pieces, and pieces on a faded user layer, are not there to grab
    if (hid.items[it.id] || itemUserUnpickable(it)) continue;
    if (inItem(px, pz, it, 0)) {
      if (isLamp(it)) return it; // lamps draw above furniture
      footprint ??= it;
    } else if (!expandedLamp && isLamp(it)) {
      const slop = Math.max(0, tolCm(16) - Math.min(it.w, it.d) / 2) + tolCm(6);
      if (inItem(px, pz, it, slop)) expandedLamp = it;
    }
  }
  return footprint || expandedLamp;
}
function hitWall(px, pz) {
  if (layerRank("structure") === Infinity) return null;
  var best = null, inside = false, context,
    bd = 1e9,
    hid = hiddenSets();
  /* A wall record's box already carries a full thickness of padding, so a wall
     whose centreline is within thickness/2 + tolCm(8) of the cursor has its box
     within tolCm(8) of it. Records come back in S.walls order and the tie test
     stays strict, so an exact tie is still won by the earlier wall. */
  nearRecs(px, pz, tolCm(8), "wall").forEach(function (rec) {
    var w = rec.ref;
    if (hid.walls[w.id]) return;
    var projected = wallProject(w, px, pz);
    var d = projected ? projected.distance : Infinity;
    // Centreline distance limits pick slop only. A mitre can extend well
    // past the projected segment, especially at high zoom.
    context ||= jointContext();
    const hit = pointInPoly(px,pz,wallOutline(w,undefined,context) || []);
    if (!hit && (inside || d >= w.thickness / 2 + tolCm(8))) return;
    if (hit && !inside || d < bd) {
      inside = hit;
      bd = d;
      best = w;
    }
  });
  return best;
}
/* The wall under the cursor plus where along it the cursor sits, as the two
   distances a tape measure would give: from the wall's start to here, and from
   here to its end. Both are INTERIOR distances (the corner cuts are taken off
   the ends), so the pair adds up to the number the wall is labelled with. */
export function updateWallProbe(px, pz) {
  // before the first render the scale is 0, which makes hitWall's screen-space
  // tolerance infinite — every wall would answer
  var w = inputScale() > 0 ? hitWall(px, pz) : null;
  if (!w) {
    if (S.wallProbe) S.wallProbe = null;
    return;
  }
  var gm = wallGeom(w),
    c = wallCuts(w),
    projected = wallProject(w, px, pz),
    s = projected ? projected.s : 0,
    point = wallPointAt(w, s),
    /* Corner to corner by default; split at doors and windows only once this
       wall is selected — choosing the wall is how you say "I'm working on its
       pieces now", and a plain hover keeps the wall's own whole length. */
    picked = S.sel && ((S.sel.kind === "wall" && S.sel.ref === w) ||
      (S.sel.kind === "walls" && S.sel.refs && S.sel.refs.indexOf(w) !== -1)),
    span = picked ? probeSpan(w, s, c.a, gm.L - c.b) : { lo: c.a, hi: gm.L - c.b };
  S.wallProbe = {
    wall: w,
    x: point.x,
    z: point.z,
    lo: span.lo,
    hi: span.hi,
    fromA: Math.max(0, s - span.lo),
    toB: Math.max(0, span.hi - s),
  };
}
/* The stretch of a SELECTED wall the cursor is on. A door or window cuts a wall into
   pieces you build and furnish separately, so "how far along" is measured
   within the piece: from its corner (or the jamb before it) to the jamb (or
   corner) after it. Over an opening itself, the stretch is the opening, and
   the two numbers are the distances to its jambs. */
function probeSpan(w, s, lo, hi) {
  var cuts = [];
  (S.openings || []).forEach(function (o) {
    if (o.wall !== w.id || !(o.width > 0)) return;
    var j0 = Math.max(lo, o.s - o.width / 2), j1 = Math.min(hi, o.s + o.width / 2);
    if (j1 > j0) cuts.push([j0, j1]);
  });
  var a = lo, b = hi;
  for (var i = 0; i < cuts.length; i++) {
    var j0 = cuts[i][0], j1 = cuts[i][1];
    if (s >= j0 && s <= j1) return { lo: j0, hi: j1 };
    if (j1 <= s && j1 > a) a = j1;
    if (j0 >= s && j0 < b) b = j0;
  }
  return { lo: a, hi: b };
}
function hitRoom(px, pz) {
  if (layerRank("structure") === Infinity) return null;
  var rs = detectRooms(),
    best = null,
    ba = 1e18;
  for (var i = 0; i < rs.length; i++)
    if (inRoom(rs[i], px, pz, pointInPolyR) && rs[i].area < ba) {
      ba = rs[i].area;
      best = rs[i].key;
    }
  return best;
}
/* An entrance door opens into the home. The default swing ("R_IN") sweeps
   toward one face of the wall picked by the direction it was drawn in, so
   about half of all front doors came out opening onto the street. On a wall
   with a room on one side only, the leaf goes toward the room; between two
   rooms the default stands. Returns a swingDir, or null to keep the default. */
function exteriorDoorSwing(wall, s) {
  var g = wallGeom(wall);
  if (!g || g.kind === "arc" || !fin(g.L) || !(g.L > 0)) return null;
  var c = wallPointAt(wall, s), off = (Number(wall.thickness) || 10) / 2 + 20;
  // "IN" sweeps toward local -y of the plan's door drawing: world (uz, -ux)
  var nx = g.uz, nz = -g.ux;
  var rooms = detectRooms();
  function roomSide(sign) {
    var x = c.x + nx * off * sign, z = c.z + nz * off * sign;
    return rooms.some(function (r) { return inRoom(r, x, z, pointInPolyR); });
  }
  var inSide = roomSide(1), outSide = roomSide(-1);
  return outSide && !inSide ? "R_OUT" : null;
}
function pointInPolyR(x, z, pts) {
  var inside = false,
    i,
    j;
  for (i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    var xi = pts[i].x,
      zi = pts[i].z,
      xj = pts[j].x,
      zj = pts[j].z;
    if (zi > z != zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi)
      inside = !inside;
  }
  return inside;
}

/* ---- smart alignment: snap a dragged item to other items' edges/centers and wall corners ---- */
// axis-aligned half-extents of an item's footprint (accounts for rotation)
function halfExtents(it) {
  var w = it.w || 0,
    d = it.d || 0,
    a = ((it.rot || 0) * Math.PI) / 180,
    c = Math.abs(Math.cos(a)),
    s = Math.abs(Math.sin(a));
  return { hx: c * (w / 2) + s * (d / 2), hz: s * (w / 2) + c * (d / 2) };
}
// snap a dragged coordinate on one axis. `itemLines` are edge/center coords of
// other items (matched against the dragged item's near-edge/center/far-edge so
// items can sit flush, align sides, or share a center). `nodeLines` are wall
// corners (matched to the dragged center only). Returns {center, line} or null.
function snapAxis(v, half, itemLines, nodeLines, thr) {
  var best = null,
    bd = thr,
    handles = [0, -half, half],
    i,
    j;
  for (j = 0; j < itemLines.length; j++) {
    for (i = 0; i < handles.length; i++) {
      var center = itemLines[j] - handles[i],
        d = Math.abs(v - center);
      if (d < bd) {
        bd = d;
        best = { center: center, line: itemLines[j] };
      }
    }
  }
  for (i = 0; i < nodeLines.length; i++) {
    var dn = Math.abs(v - nodeLines[i]);
    if (dn < bd) {
      bd = dn;
      best = { center: nodeLines[i], line: nodeLines[i] };
    }
  }
  return best;
}

/* A snap that happens silently reads as the editor moving the piece on its own.
   The piece blinks for a moment when a snap ENGAGES (not on every frame it
   stays engaged, which would be a strobe) — `key` identifies what it snapped
   to, so sliding along one wall flashes once. */
function flashSnap(it, key) {
  if (!it) return;
  if (S.snapFlashKey === key) return;
  S.snapFlashKey = key;
  S.snapFlash = key ? { id: it.id, until: Date.now() + SNAP_FLASH_MS } : null;
  /* The same "it engaged" cue for a finger, which is covering the blink. Gated
     on the key change above, so sliding along one wall buzzes once rather than
     once per frame. */
  if (key && S.touchDrag && navigator.vibrate) navigator.vibrate(8);
}
/* Item/corner alignment for a dragged piece. Flush-to-wall is no longer done
   here: js/item_wall_snap.js resolves the walls first (moveItemTo), and a piece
   it left flush passes `opts.tangent` (the wall's unit direction) so it lines
   up with its neighbours ALONG the wall without being pulled off it: the snap
   on the axis nearer the wall's direction is reached by sliding along the
   wall, the other axis is left alone. `opts.flash === false` leaves the snap
   blink to the caller (it also knows about the wall); the key is returned. */
function alignItem(nx, nz, it, opts) {
  S.alignX = null;
  S.alignZ = null;
  if (S.snapObj === false) return { x: nx, z: nz, key: null };

  var mul = snapMul(),
    thr = (8 * mul) / inputScale(),
    he = it ? halfExtents(it) : { hx: 0, hz: 0 },
    itemsX = [],
    itemsZ = [],
    nodesX = [],
    nodesZ = [],
    u = usedNodes(),
    tan = opts && opts.tangent;
  for (var k in u) {
    nodesX.push(S.nodes[k].x);
    nodesZ.push(S.nodes[k].z);
  }
  var hiddenItems = hiddenSets().items;
  S.items.forEach(function (o) {
    if (o === it || hiddenItems[o.id] || itemUserUnpickable(o)) return;
    var oe = halfExtents(o);
    itemsX.push(o.x, o.x - oe.hx, o.x + oe.hx);
    itemsZ.push(o.z, o.z - oe.hz, o.z + oe.hz);
  });
  var bx = snapAxis(nx, he.hx, itemsX, nodesX, thr),
    bz = snapAxis(nz, he.hz, itemsZ, nodesZ, thr),
    out = { x: nx, z: nz };
  if (tan) {
    // along the wall only: one axis, reached by sliding on the wall's line
    if (Math.abs(tan.ux) >= Math.abs(tan.uz)) bz = null;
    else bx = null;
    if (bx) {
      out = { x: bx.center, z: nz + (tan.uz * (bx.center - nx)) / tan.ux };
    } else if (bz) {
      out = { x: nx + (tan.ux * (bz.center - nz)) / tan.uz, z: bz.center };
    }
  } else {
    out = { x: bx != null ? bx.center : nx, z: bz != null ? bz.center : nz };
  }
  var key = bx || bz ? "align:" + (bx ? bx.line : "-") + "," + (bz ? bz.line : "-") : null;
  if (!opts || opts.flash !== false) flashSnap(it, key);

  S.alignX = bx != null ? bx.line : null;
  S.alignZ = bz != null ? bz.line : null;
  out.key = key;
  return out;
}

/* A plan click resolved to a point spec for addMarker.

   From above, a click is a floor point — unless snapPoint landed it ON a wall,
   in which case the point belongs to that wall: record the wall and the normal
   pointing back toward where the cursor actually was, which is the side of the
   wall the user is working on. That is what lets the point later be raised up
   the wall in an elevation, and what makes a piece seated on it face the room.
   `raw` may already carry a wall from snapPoint's edge snap. */
function planPickSurface(p, cx, cz) {
  var surfaceHit = inputIs3D() ? plannerInputView()?.hit : null;
  var spec = { x: p.x, y: fin(surfaceHit?.point?.y) ? surfaceHit.point.y : 0, z: p.z, surface: "floor", wall: null, nx: 0, nz: 0 };
  var best = null,
    bd = tolCm(10);
  S.walls.forEach(function (w) {
    if (surfaceHit && (surfaceHit.kind !== "wall" || surfaceHit.ref.id !== w.id)) return;
    var g = wallGeom(w), projected = wallProject(w, p.x, p.z);
    var d = projected ? projected.distance : Infinity;
    if (d < (w.thickness || 0) / 2 + bd && (best === null || d < best.d)) {
      best = { w: w, g: g, d: d, projected: projected };
    }
  });
  if (!best) return spec;
  var g2 = best.g, localTangent = wallTangentAt(best.w, best.projected.s) || { x: g2.ux, z: g2.uz },
    nx = -localTangent.z,
    nz = localTangent.x;
  // point the normal at the side the cursor is on — that is the face the user
  // is looking at, and the side a piece should end up on
  var side = (cx - g2.a.x) * nx + (cz - g2.a.z) * nz;
  if (side < 0) { nx = -nx; nz = -nz; }
  spec.surface = "wall";
  spec.wall = best.w.id;
  spec.nx = nx;
  spec.nz = nz;
  return spec;
}

export {
  alignItem, exteriorDoorSwing, flashSnap, hitItem, hitNode, hitOpening, hitRoom,
  hitWall, nearRecs, planIndexRecords, planPickSurface, pointInPolyR, tolCm,
};
