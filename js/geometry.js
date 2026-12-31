import { captureLock, captureClear } from "./constraint_engine.js";
import { roomResizeCommand } from "./commands/room_resize.js";
import { roomDisplayName } from "./generator/room_names.js";
import { roomMeasurements } from "./room_summary.js";
import { wallLocationOffset } from "./wall_types.js";
import {shapeBoundarySignature} from "./room_shapes.js";
import { matchRoomBoundaries } from "./room_identity.js";
// Pure topology / geometry helpers over the wall graph (no DOM, no THREE).
import { WALL_H, WALL_T, fin, clamp } from "./state.js";
import { S, uid, withWallDocument } from "./wall_context.js";
import { hideUserLayerItems } from "./user_layers.js";
import { phaseHiddenWalls } from "./phase_view.js";
import { arcWallDimensionPoints, dimensionWallBounds } from "./dim_chain.js";
import {
  wallCurveGeom, mayCurve, arcIncludesAngle,
  pointAtWall,
  tangentAtWall,
  projectToWall,
  openingAtStation,
  splitWallCurve,
  curvedWallOutline,
  normalizeWallKind,
  halfWallTop,
} from "./wall_curves.js";
import { topologySignature } from "./topology_signature.js";
import { bevelEnd, branchEnd, faceClearShift, faceShiftAt } from "./wall_junctions.js";
import {
  savedRoomKeys, roomCyclesOf,
} from "./geometry/room_cycles.js";
import { pointInPoly, inRoom, boundaryWallIds } from "./geometry/room_boundary.js";
export { pointInPoly };
export { roomCyclesOf };
export { faceShiftAt, jointContext, jointOpenings };

var roomCycleCache = { sig: "", rooms: [] };
var contentBoundsCache = { sig: "", value: null };

function boundsSignature() {
  var out = topologySignature(S.nodes, S.walls, wallOffset) + "|" + S.items.length + "|" + (S.slabOpenings || []).length;
  S.items.forEach(function (it) {
    out += ";" + it.id + "," + it.x + "," + it.z + "," + it.w + "," + it.d + "," + it.rot;
  });
  (S.slabOpenings || []).forEach(function (o) {
    out += ";v" + o.id + "," + o.x + "," + o.z + "," + o.w + "," + o.d + "," + o.rot;
  });
  out += JSON.stringify(S.walls.map(w=>[w.thickness,w.bulge,w.loc,w.dimSide]));
  return out;
}

export function wallById(id) {
  var key = String(id);
  for (var i = 0; i < S.walls.length; i++)
    if (String(S.walls[i].id) === key) return S.walls[i];
  return null;
}
/* Return the opening whose empty span contains distance `s` along `w`.
   A new wall may terminate at either jamb, but not in the empty span: splitting
   a host there leaves the opening owned by only one half and creates an
   asymmetric cut in 3D. */
export function openingAtWallPosition(w, s, pad) {
  return openingAtStation(S.openings, w, s, pad);
}
/* ---- location line -------------------------------------------------------

   `S.nodes` stores a wall's LOCATION LINE, and `w.loc` says which line of the
   wall that is:

     "center"  (default, and what every older file means by omitting it)
     "face"    the node line IS the face named by "Measured along" (w.dimSide)

   A wall drawn on its face is how architects actually work — and it is the only
   way two collinear walls of DIFFERENT thickness can join flush: they meet at
   one node, so a shared node line is the only thing they can share. On the
   centreline that forces the faces to step by (t1-t2)/2 on each side; on the
   face it puts the whole step on the far side, which is what a plan reads.

   The offset is derived from the thickness and dimSide, or from the layer
   stack when coreFace marks an explicitly chosen core face.

   THE INVARIANT: S.nodes is the location line — topology, dragging, welding,
   corner snapping. wallGeom() is the wall's OWN centreline — drawing,
   measuring, mitres, openings, items, 3D. Never read one and write the other;
   go through setWallEnd()/wallNodeFromAxis() instead. */
export function wallLocFace(w, nodes = S.nodes) {
  return !!w && w.loc === "face" && (w.dimSide === 1 || w.dimSide === -1) &&
    !(mayCurve(w) && isCurvedWall(w, nodes));
}
function isCurvedWall(w, nodes = S.nodes) {
  var c = wallCurveGeom(w, nodes);
  // A wall whose ends are not in the live node array (a wall handed in from
  // another state, as the framing tests do) cannot be resolved here, so any arc
  // INTENT counts: erring toward "curved" only ever means "no offset".
  return c ? c.kind === "arc" : !!(w.geometry || w.curve || w.bulge);
}
/* Signed lateral distance from the node line to the wall's centreline, along
   the +1 normal (-uz, ux) of the a->b direction. */
export function wallOffset(w) {
  if (!wallLocFace(w)) return 0;
  return wallLocationOffset(w, S);
}
/* ...and the same thing as a world vector, which is what every joint needs. */
export function wallOffsetVec(w) {
  var off = wallOffset(w);
  if (!off) return { x: 0, z: 0 };
  var g = wallNodeGeom(w);
  return { x: -g.uz * off, z: g.ux * off };
}
/* The wall exactly as the node graph stores it. Directions and lengths are the
   same on either line — an offset is a lateral translation — so everything that
   reasons about topology, bearings or which way an arm points may use this and
   never has to know the location line exists. It is also what breaks the
   recursion: wallOffset() needs dimSide, and Auto's dimSide needs a geometry. */
export function wallNodeGeom(w) {
  var curve = wallCurveGeom(w, S.nodes),
    a = (curve ? curve.a : (S.nodes && w.a != null ? S.nodes[w.a] : null)) || w.p1 || { x: 0, z: 0 },
    b = (curve ? curve.b : (S.nodes && w.b != null ? S.nodes[w.b] : null)) || w.p2 || { x: 0, z: 0 },
    dx = b.x - a.x,
    dz = b.z - a.z,
    chord = Math.hypot(dx, dz) || 0.0001,
    L = curve ? curve.L : chord;
  return {
    a: a,
    b: b,
    dx: dx,
    dz: dz,
    L: L,
    ux: dx / chord,
    uz: dz / chord,
    ang: Math.atan2(dz, dx),
    curve: curve && curve.kind === "arc" ? curve : null,
    kind: curve ? curve.kind : "line",
    chord: chord,
  };
}
export function wallGeom(w) {
  var g = wallNodeGeom(w),
    off = wallOffset(w);
  if (!off) return g; // the default line: not one extra object in the hot path
  var nx = -g.uz * off,
    nz = g.ux * off;
  g.a = { x: g.a.x + nx, z: g.a.z + nz };
  g.b = { x: g.b.x + nx, z: g.b.z + nz };
  return g;
}
/* Map a point on the wall's own line back onto the node line — the inverse of
   the offset above. Every writer goes through here. */
export function wallNodeFromAxis(w, pt) {
  var v = wallOffsetVec(w);
  return { x: pt.x - v.x, z: pt.z - v.z };
}
/* The ONE way to move a wall's end. `pt` is on the wall's own line (i.e. it
   came out of wallGeom), so an offset wall lands where the caller meant rather
   than half a thickness away — and shifted again on every following edit. */
export function setWallEnd(w, end, pt) {
  if (!w || !pt) return;
  var i = end === "a" ? w.a : w.b;
  if (i == null) return;
  Object.assign(S.nodes[i], wallNodeFromAxis(w, pt));
}
/* wall_curves.js takes its nodes as an argument and only ever reads the wall's
   own two ends, so the offset is handed to it as a two-key stand-in rather than
   by teaching it about location lines. Curved walls never offset (an offset
   changes an arc's radius, it does not translate it), so the arc centre lookup
   inside wall_curves keeps working off the real node array.

   Takes the node array explicitly, so the modules written as pure functions over
   a passed-in state (wall_framing.js and friends) can place real timber on the
   wall's own line without reaching for the global. */
export function wallAxisNodes(w, nodes, state = S) {
  nodes = nodes || S.nodes;
  var off = wallLocFace(w, nodes) ? wallLocationOffset(w, state) : 0;
  if (!off) return nodes;
  var a = nodes[w.a],
    b = nodes[w.b];
  if (!a || !b) return nodes;
  var dx = b.x - a.x,
    dz = b.z - a.z,
    L = Math.hypot(dx, dz) || 1,
    nx = (-dz / L) * off, // the +1 normal (-uz, ux) of the a->b direction
    nz = (dx / L) * off,
    out = {};
  out[w.a] = { x: a.x + nx, z: a.z + nz };
  out[w.b] = { x: b.x + nx, z: b.z + nz };
  return out;
}
function axisNodes(w) {
  return wallAxisNodes(w, S.nodes);
}

export function wallPointAt(w, s) {
  return pointAtWall(w, s, axisNodes(w));
}
export function wallTangentAt(w, s) {
  return tangentAtWall(w, s, axisNodes(w));
}
export function wallProject(w, x, z) {
  return projectToWall(w, x, z, axisNodes(w));
}

export function intersectionStation(w, point) {
  return wallProject(w, point.x, point.z).s;
}

// Re-home the openings and fit them to the actual lengths of the two pieces.
// The preview supplies copies and its own node array.
export function splitWallOpenings(openings, first, second, s, nodes = S.nodes) {
  for (const o of openings) {
    if (o.wall !== first.id) continue;
    const host = o.s > s ? second : first;
    if (host === second) {
      o.wall = second.id;
      o.s -= s;
    }
    const length = wallCurveGeom(host, nodes)?.L ?? 0;
    const width = Math.max(0, Number(o.width) || 0);
    if (width > length) o.width = length;
    const half = Math.min(width, length) / 2;
    o.s = clamp(Number(o.s) || 0, half, length - half);
  }
}

/* Nearest point on an existing wall segment. Wall placement uses this as a
   commit-time safety net: at a low zoom level the visible wall face can sit
   outside the normal pointer snap radius even though the endpoint is plainly
   intended to join it. `excludeNodes` prevents a new segment from folding
   back onto a wall already leaving its active origin. */
export function isDraftHost(id) {
  return S.drawLanding?.wallId === id || S.drawLanding?.walls?.some(w=>w.id === id);
}

export function nearestWallLanding(x, z, maxDist, excludeNodes) {
  if (!fin(x) || !fin(z) || !fin(maxDist) || maxDist < 0) return null;
  var skip = {};
  (excludeNodes || []).forEach(function (ni) { if (ni != null) skip[ni] = 1; });
  var best = null;
  S.walls.forEach(function (w) {
    if (!w || skip[w.a] || skip[w.b]) return;
    if (skip[-1] && isDraftHost(w.id)) return;
    // wallProject, not projectToWall(..., S.nodes): a new wall must land on the
    // wall the user can see, which on a face location line is not the node line
    var g = wallGeom(w), hit = wallProject(w, x, z);
    if (!fin(g.L) || g.L <= 0.001 || !hit) return;
    var s = hit.s, px = hit.x, pz = hit.z, d = hit.distance;
    if (d <= maxDist && (!best || d < best.d))
      best = { wall: w, s: s, x: px, z: pz, d: d };
  });
  return best;
}

/* Classify a wall at a multi-arm node without relying on wall creation order.
   A T-junction contains one opposite (straight-through) pair and one branch.
   Both members of the opposite pair must end at the shared centre node in 3D;
   choosing only the lowest-id wall as "through" makes its continuation stop
   short and leaves the triangular tear that is especially visible in a
   corridor.  Crossings classify every arm as a continuation. */
export function wallJoinRole(w, nodeId, context) {
  if (!w || (w.a !== nodeId && w.b !== nodeId)) return null;
  var arms = [];
  (context ? context.arms.get(nodeId) || [] : S.walls).forEach(function (ow) {
    var other = ow.a === nodeId ? ow.b : ow.b === nodeId ? ow.a : null;
    if (other == null) return;
    var p = S.nodes[nodeId],
      q = S.nodes[other];
    if (!p || !q) return;
    var dx = q.x - p.x,
      dz = q.z - p.z,
      L = Math.hypot(dx, dz);
    if (L < 1) return;
    arms.push({ wall: ow, ux: dx / L, uz: dz / L });
  });
  if (arms.length < 3) return null;
  var hasThroughPair = false;
  for (var i = 0; i < arms.length; i++) {
    for (var j = i + 1; j < arms.length; j++) {
      var cross = arms[i].ux * arms[j].uz - arms[i].uz * arms[j].ux,
        dot = arms[i].ux * arms[j].ux + arms[i].uz * arms[j].uz;
      if (Math.abs(cross) >= 0.08 || dot >= -0.996) continue;
      hasThroughPair = true;
      if (arms[i].wall === w || arms[j].wall === w || w.id != null && (arms[i].wall.id === w.id || arms[j].wall.id === w.id)) return "continuation";
    }
  }
  return hasThroughPair ? "branch" : null;
}
/* ---- where a wall's stated length is measured -----------------------------

   A wall has three different lengths at once, and they differ by real
   centimetres at every corner: at a right-angle joint the face on the INSIDE
   of the corner stops half the neighbour's thickness early, the face on the
   OUTSIDE runs half a thickness past the node, and the centreline is exactly
   the node-to-node distance. So "the length of this wall" is meaningless until
   you say which face the tape is against — which is what `w.dimSide` records:

     +1 / -1  the face on that side of the wall (side +1 is the left-hand side
              of the a→b direction, i.e. the normal (-uz, ux))
      0       the centreline

   Unset means "decide from the drawing": the face turned toward the room this
   wall encloses, or failing that the concave side of its own corners — the
   inside of an L, which is where a person stands with the tape. */
export function wallSideNormal(g) {
  return { x: -g.uz, z: g.ux };
}
export function wallDimSide(w, context) {
  if (!w) return 0;
  if (S.interiorDims === false) return 0; // legacy: centreline dimensions
  if (w.dimSide === 1 || w.dimSide === -1 || w.dimSide === 0) return w.dimSide;
  return autoDimSide(w, context);
}
/* Reads the NODE line on purpose: the offset that a "face" location line adds
   is derived from the very answer this function produces, so asking wallGeom()
   here would be circular. Nothing below depends on the difference — directions,
   arm bearings and the room test are all offset-invariant to within half a
   thickness, and the room test has a 0.5 cm deadband of its own. */
function autoDimSide(w, context) {
  var g = wallNodeGeom(w),
    n = wallSideNormal(g),
    mx = (g.a.x + g.b.x) / 2,
    mz = (g.a.z + g.b.z) / 2;
  // a wall that encloses a room is measured on the face turned INTO that room
  var rooms = context?.arms ? (context.rooms ||= detectRooms()) : detectRooms(),
    wid = String(w.id);
  for (var i = 0; i < rooms.length; i++) {
    if (!boundingWalls(rooms[i]).has(wid)) continue;
    var d = (rooms[i].cx - mx) * n.x + (rooms[i].cz - mz) * n.z;
    if (Math.abs(d) > 0.5) return d > 0 ? 1 : -1;
  }
  /* otherwise the concave side of its own corners: the inside of the L.

     A collinear neighbour is not a corner and contributes exactly 0 here — but
     when the real corners CANCEL (a Z, or a straight run with a stub on each
     side) the total is zero too, and the answer was then decided by the last
     bit of floating-point noise. Thickening a wall three joints away moved a
     node by a hair, the sum changed sign, this wall's whole reference face
     flipped, and preserveClear() slid it by a full wall thickness to keep the
     same number on the other face. So: skip the straight-through arms, and
     treat a balanced sum as a tie with one fixed answer instead of a coin
     flip. Auto shows the face it resolved to, and it can always be pinned. */
  var acc = 0;
  [w.a, w.b].forEach(function (nid) {
    var mine = w.a === nid ? { x: g.ux, z: g.uz } : { x: -g.ux, z: -g.uz };
    (context?.arms?.get(nid) || S.walls).forEach(function (ow) {
      if (ow === w) return;
      var o = ow.a === nid ? ow.b : ow.b === nid ? ow.a : null;
      if (o == null) return;
      var p = S.nodes[nid],
        q = S.nodes[o];
      if (!p || !q) return;
      var dx = q.x - p.x,
        dz = q.z - p.z,
        L = Math.hypot(dx, dz) || 1;
      dx /= L;
      dz /= L;
      if (Math.abs(mine.x * dz - mine.z * dx) < 0.08 &&
        mine.x * dx + mine.z * dz < -0.996) return; // straight run, not a corner
      acc += dx * n.x + dz * n.z;
    });
  });
  /* Each arm contributes up to 1, so a total this small means the arms cancel
     (a Z, a stub each side) and there IS no concave side. Answer the tie the
     same way every time rather than following the residual. */
  return acc < -AUTO_SIDE_TIE ? -1 : 1;
}
const AUTO_SIDE_TIE = 0.02; // ~1° of arm disagreement counts as balanced
// a room object keeps its key for life; splitting it per wall per label did not
const roomWallSets = new WeakMap();
function boundingWalls(room) {
  let set = roomWallSets.get(room);
  if (!set) roomWallSets.set(room, set = new Set(String(room.key).split(",")));
  return set;
}

/* Is `w` built out of anything where it meets `nodeId`?

   Opening a segment and then drawing off one of its jambs splits the host at
   both jambs, which leaves a middle wall whose whole length is the passage —
   a wall that draws nothing at all. That ghost still stood at the jamb node as
   a straight-through arm, so the stub beside it was told "not a corner, don't
   mitre" and the wall drawn out of the jamb butted into a face that was never
   built: half its end hung into the empty doorway as a tongue. A full-height
   opening reaching a joint is the same situation without the extra split.

   Only an opening that takes the wall's whole HEIGHT disconnects the joint — a
   window leaves wall above and below it to carry the corner.

   `atHeight` is the bottom of a 3D vertical band. A half wall (or a railing
   curb) that stops below that height is not an arm of the joint there — the
   tall neighbour must run through square above the cap, not mitre as if the
   short wall continued to the ceiling. Omit it for the plan, which is a
   top-down of every wall's footprint. */
export function wallSolidTop(w) {
  if (!w) return 0;
  var kind = normalizeWallKind(w);
  if (kind === "roomDivider") return 0;
  if (kind === "half") return halfWallTop(w);
  if (kind === "railing") {
    var curb = firstFinite(w.curbHeight, w.baseHeight);
    return curb != null && curb > 0.5 ? curb : 0;
  }
  return firstFinite(w.height) || 0;
}
function firstFinite() {
  for (var i = 0; i < arguments.length; i++) {
    var v = arguments[i];
    if (typeof v === "number" && isFinite(v)) return v;
  }
  return null;
}
// A context lives for one synchronous geometry pass. No revision
// guess: opening reassignment, splice, undo and retained-reference edits are
// all visible on the very next public call. Within that calculation index the
// openings once, instead of scanning the project for every arm and face.
function jointContext(nodeIds, walls = S.walls) {
  var arms = new Map(nodeIds?.map(id => [id, []]));
  function add(id, wall) {
    var list = arms.get(id);
    if (list) list.push(wall);
    else if (!nodeIds) arms.set(id, [wall]);
  }
  walls.forEach(function (wall) {
    add(wall.a, wall);
    if (wall.b !== wall.a) add(wall.b, wall);
  });
  return { arms: arms, openings: null, walls, complete: !nodeIds };
}
function jointOpenings(context, id) {
  if (!context.openings) {
    context.openings = new Map();
    S.openings.forEach(function (opening) {
      if (!opening) return;
      var key = String(opening.wall), list = context.openings.get(key);
      if (!list) context.openings.set(key, list = []);
      list.push(opening);
    });
  }
  return context.openings.get(String(id)) || [];
}
export function wallSolidAtNode(w, nodeId, atHeight, context) {
  if (!w) return false;
  if (atHeight != null && wallSolidTop(w) <= atHeight + 0.5) return false;
  var atA = w.a === nodeId,
    atB = w.b === nodeId;
  if (!atA && !atB) return true;
  var L,
    H = w.height || 0,
    tol = 0.5,
    openings = context ? jointOpenings(context, w.id) : S.openings;
  for (var i = 0; i < openings.length; i++) {
    var o = openings[i];
    if (!o || String(o.wall) !== String(w.id) || !fin(o.s) || !fin(o.width)) continue;
    var y0 = o.sill || 0;
    if (y0 > 0.01 || y0 + (o.height || 0) < H - 0.01) continue;
    if (L === undefined) L = wallGeom(w).L;
    var half = Math.max(0, o.width) / 2;
    if (atA ? o.s - half <= tol : o.s + half >= L - tol) return false;
  }
  return true;
}

/* WHICH wall leaves `nodeId` running straight BACK along (ux,uz)? Then this is
   not a corner at all — it is one physical straight run that happens to be
   stored as two walls — and nothing here should be mitred. The wall itself is
   returned because a thickness edit has to translate the whole run rather than
   pull on this one shared node (see moveWallSideways in constraint_engine.js);
   `straightThroughAt` is the boolean the mitre code and the 3D builder ask. */
export function straightThroughWallAt(nodeId, ux, uz, except, atHeight, context) {
  context ||= jointContext([nodeId]);
  var hit = null;
  (context.arms.get(nodeId) || []).forEach(function (ow) {
    if (hit || ow === except || !wallSolidAtNode(ow, nodeId, atHeight, context)) return;
    var o = ow.a === nodeId ? ow.b : ow.b === nodeId ? ow.a : null;
    if (o == null) return;
    var p = S.nodes[nodeId],
      q = S.nodes[o];
    if (!p || !q) return;
    var dx = q.x - p.x,
      dz = q.z - p.z,
      L = Math.hypot(dx, dz);
    if (L < 1) return;
    dx /= L;
    dz /= L;
    if (Math.abs(ux * dz - uz * dx) < 0.08 && ux * dx + uz * dz < -0.996)
      hit = ow;
  });
  return hit;
}
/* Exported because the 3D builder has to make exactly the same call: whatever
   this says is not a corner gets no mitre, so the plain end cut it falls back
   on must already be right on its own. */
export function straightThroughAt(nodeId, ux, uz, except, atHeight, context) {
  return !!straightThroughWallAt(nodeId, ux, uz, except, atHeight, context);
}
/* Every node of the maximal STRAIGHT RUN through `w`: this wall plus every
   wall reachable from either end through a straight-through joint. Two
   collinear walls share one node, so their centrelines cannot be offset from
   each other — moving that node sideways for one of them can only BEND the
   other. Anything that has to slide a wall laterally therefore slides the
   whole run, which keeps every member's length and bearing exactly. */
export function straightRunNodes(w) {
  var out = {};
  if (!w) return out;
  out[w.a] = 1;
  out[w.b] = 1;
  ["a", "b"].forEach(function (end) {
    var cur = w,
      node = w[end],
      seen = {};
    seen[w.id] = 1;
    for (var guard = 0; guard < S.walls.length; guard++) {
      var g = wallNodeGeom(cur),
        ux = cur.a === node ? g.ux : -g.ux,
        uz = cur.a === node ? g.uz : -g.uz,
        next = straightThroughWallAt(node, ux, uz, cur);
      if (!next || seen[next.id]) break;
      seen[next.id] = 1;
      node = next.a === node ? next.b : next.a;
      cur = next;
      out[node] = 1;
    }
  });
  return out;
}

/* ---- equal-angle snap for a translated cut-corner wall -----------------

   A chamfer/cut-corner wall has exactly one neighbouring wall at each end.
   Translating it keeps its own length and bearing, but changes both joint
   angles.  These helpers find the closest translation at which those angles
   match.  They are kept in geometry.js so the drag policy and its regression
   tests share the same calculation, with no DOM or canvas dependency. */
export function wallAnglePair(w) {
  if (!w) return null;
  function at(node, otherEnd) {
    var arms = [];
    S.walls.forEach(function (ow) {
      if (ow === w) return;
      var other = ow.a === node ? ow.b : ow.b === node ? ow.a : null;
      if (other != null && other !== otherEnd && S.nodes[other])
        arms.push({ wall: ow, other: other });
    });
    return arms.length === 1 ? arms[0] : null;
  }
  var a = at(w.a, w.b),
    b = at(w.b, w.a);
  return a && b ? { a: a, b: b } : null;
}

function jointAngle(ax, az, bx, bz) {
  var al = Math.hypot(ax, az),
    bl = Math.hypot(bx, bz);
  if (al < 1 || bl < 1) return null;
  return Math.acos(clamp((ax * bx + az * bz) / (al * bl), -1, 1));
}

function translatedEndAngles(w, pair, base, dx, dz) {
  var pa = S.nodes[pair.a.other],
    pb = S.nodes[pair.b.other];
  if (!pa || !pb) return null;
  var ax = base.a.x + dx,
    az = base.a.z + dz,
    bx = base.b.x + dx,
    bz = base.b.z + dz,
    wx = bx - ax,
    wz = bz - az;
  let aa, ab;
  if (mayCurve(w) || mayCurve(pair.a.wall) || mayCurve(pair.b.wall)) {
    const nodes = Object.create(S.nodes);
    nodes[w.a] = {x:ax,z:az};
    nodes[w.b] = {x:bx,z:bz};
    const angle = (ni, other) => {
      const delta = jointBearing(w,ni,nodes) - jointBearing(other,ni,nodes);
      return Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta)));
    };
    aa = angle(w.a,pair.a.wall);
    ab = angle(w.b,pair.b.wall);
  } else {
    aa = jointAngle(wx, wz, pa.x - ax, pa.z - az);
    ab = jointAngle(-wx, -wz, pb.x - bx, pb.z - bz);
  }
  if (aa == null || ab == null) return null;
  return { a: aa, b: ab, diff: aa - ab };
}

/* Orthogonally project the requested translation onto the local equal-angle
   locus.  Each Newton step follows the angle-error gradient, which is the
   smallest visible correction instead of arbitrarily forcing x or z. */
export function equalWallAngleTranslation(w, base, dx, dz) {
  var pair = wallAnglePair(w);
  if (!pair || !base || !base.a || !base.b) return null;
  var raw = translatedEndAngles(w, pair, base, dx, dz);
  if (!raw) return null;
  var x = dx,
    z = dz,
    h = 0.25;
  for (var i = 0; i < 12; i++) {
    var cur = translatedEndAngles(w, pair, base, x, z);
    if (!cur) return null;
    if (Math.abs(cur.diff) < 1e-5) break;
    var xp = translatedEndAngles(w, pair, base, x + h, z),
      xm = translatedEndAngles(w, pair, base, x - h, z),
      zp = translatedEndAngles(w, pair, base, x, z + h),
      zm = translatedEndAngles(w, pair, base, x, z - h);
    if (!xp || !xm || !zp || !zm) return null;
    var gx = (xp.diff - xm.diff) / (2 * h),
      gz = (zp.diff - zm.diff) / (2 * h),
      g2 = gx * gx + gz * gz;
    if (g2 < 1e-10) return null;
    var scale = -cur.diff / g2,
      sx = gx * scale,
      sz = gz * scale,
      sl = Math.hypot(sx, sz);
    // Keep a poor first estimate local; the interaction deliberately previews
    // only nearby solutions, but this guard also prevents numerical leaps.
    if (sl > 40) {
      sx *= 40 / sl;
      sz *= 40 / sl;
    }
    x += sx;
    z += sz;
    if (Math.hypot(x - dx, z - dz) > 250) return null;
  }
  var solved = translatedEndAngles(w, pair, base, x, z);
  if (!solved || Math.abs(solved.diff) > 0.001) return null;
  return {
    dx: x,
    dz: z,
    correctionX: x - dx,
    correctionZ: z - dz,
    correction: Math.hypot(x - dx, z - dz),
    rawA: (raw.a * 180) / Math.PI,
    rawB: (raw.b * 180) / Math.PI,
    angle: ((solved.a + solved.b) * 90) / Math.PI,
    pair: pair,
  };
}
/* A T-branch meeting a mixed-thickness through-run cannot close with one
   sheared end: the two through walls end square at the node, so their near
   faces sit at different distances. The branch has to follow that STEP —
   each of its faces butts the through-wall on that side, and the outline
   picks up the two extra corners on the joint. Equal-thickness T's return
   null and keep the ordinary two-corner end. */
export function tJoinStep(w, end, atHeight, context) {
  if (!w || (end !== "a" && end !== "b")) return null;
  var nodeId = w[end];
  context ||= jointContext([nodeId]);
  if (wallJoinRole(w, nodeId, context) !== "branch" || branchEnd(w,nodeId,atHeight,context)) return null;
  var g = wallGeom(w),
    h = (w.thickness || 0) / 2,
    lim = cutLimit(g),
    node = S.nodes[nodeId];
  if (!g || !node || g.kind === "arc") return null;
  var leavingUx = end === "a" ? g.ux : -g.ux,
    leavingUz = end === "a" ? g.uz : -g.uz,
    sidePlus = end === "a" ? 1 : -1,
    tp = clampShift(faceShiftAt(nodeId, leavingUx, leavingUz, sidePlus, w, h, atHeight, context), lim),
    tm = clampShift(faceShiftAt(nodeId, leavingUx, leavingUz, -sidePlus, w, h, atHeight, context), lim);
  var nx = -g.uz,
    nz = g.ux;
  function along(shift) {
    return {
      x: node.x + leavingUx * shift,
      z: node.z + leavingUz * shift,
    };
  }
  function corner(shift, wallSide) {
    var p = along(shift);
    return { x: p.x + nx * wallSide * h, z: p.z + nz * wallSide * h };
  }
  // A step is a difference in depth from the run. A slanted branch reaches one
  // flat face at two different lengths, and that is an ordinary oblique cut.
  var run = (context.arms.get(nodeId) || []).find(function (ow) {
    return ow !== w && ow.id !== w.id && wallJoinRole(ow, nodeId, context) === "continuation";
  });
  if (!run) return null;
  var q = S.nodes[run.a === nodeId ? run.b : run.a], len = Math.hypot(q.x - node.x, q.z - node.z);
  function depth(p) {
    return Math.abs((p.x - node.x) * (q.z - node.z) - (p.z - node.z) * (q.x - node.x)) / len;
  }
  if (Math.abs(depth(corner(tp, 1)) - depth(corner(tm, -1))) < 0.5) return null;
  return {
    tp: tp,
    tm: tm,
    plusCorner: corner(tp, 1),
    minusCorner: corner(tm, -1),
    plusJoint: along(tp),
    minusJoint: along(tm),
  };
}
/* The four mitred end corners in world cm: [a+, b+, b-, a-].
   wallBandOutline interpolates these corners before wallOutline inserts any
   mixed-thickness T-step joints. atHeight excludes neighbours that stop below
   the 3D band so a cap does not affect the mitre above it. */
function wallBaseCorners(w, atHeight, context) {
  var g = wallGeom(w),
    h = (w.thickness || 0) / 2,
    lim = cutLimit(g);
  if (!g || g.kind === "arc") return null;
  context ||= jointContext([w.a, w.b]);
  const a = bevelEnd(w, w.a, atHeight, context) || branchEnd(w,w.a,atHeight,context);
  const b = bevelEnd(w, w.b, atHeight, context) || branchEnd(w,w.b,atHeight,context);
  function corner(s) {
    var nx = -g.uz * s,
      nz = g.ux * s,
      ta = !a?.[s] && clampShift(faceShiftAt(w.a, g.ux, g.uz, s, w, h, atHeight, context,true), lim),
      tb = !b?.[-s] && clampShift(faceShiftAt(w.b, -g.ux, -g.uz, -s, w, h, atHeight, context,true), lim);
    return [
      a?.[s] || { x: g.a.x + g.ux * ta + nx * h, z: g.a.z + g.uz * ta + nz * h },
      b?.[-s] || { x: g.b.x - g.ux * tb + nx * h, z: g.b.z - g.uz * tb + nz * h },
    ];
  }
  var p = corner(1),
    m = corner(-1);
  return { points:[p[0], p[1], m[1], m[0]], a:a?.bends, b:b?.bends, run:a?.run || b?.run };
}
export function wallOutline(w, atHeight, context) {
  var g = wallGeom(w);
  if (g && g.kind === "arc") return curvedWallOutline(w, w.thickness || 0, S.nodes);
  context ||= jointContext([w.a, w.b]);
  var base = wallBaseCorners(w, atHeight, context);
  if (!base) return null;
  var out = base.points, stepB = !base.b && tJoinStep(w, "b", atHeight, context),
    stepA = !base.a && tJoinStep(w, "a", atHeight, context);
  if (base.b) out.splice(2,0,...base.b);
  if (base.a) out.push(...base.a);
  if (stepB) out.splice(2, 0, stepB.plusJoint, stepB.minusJoint);
  if (stepA) out.push(stepA.minusJoint, stepA.plusJoint);
  return out;
}
/* A thickness band [offset0, offset1] from the centreline, mitred at both
   ends the same way wallOutline mitres the outer faces. Layer fills and the
   sampled 3D path share this so a half wall, pony wall or typed assembly
   meets its neighbours on the same lines the plan already draws.

   Built from the step-free base corners: a T-step inserts extra joints into
   wallOutline's polygon, so indexing THAT array assumes a length it no
   longer has (a b-end step shifted every later slot by two). */
// `measure`: every corner as the face meeting point (the mitre), for dimensions
export function wallBandOutline(w, offset0, offset1, atHeight, measure, context) {
  if (!w) return null;
  context ||= jointContext([w.a,w.b]);
  if (measure) context = { ...context, measure: true, historic: true };
  var ends = wallBaseCorners(w, atHeight, context), base = ends?.points,
    h = (w.thickness || 0) / 2;
  if (!base) return null;
  // A band that straddles a change of direction must keep that vertex.
  // Interpolate only within a single segment of the end, in face offsets.
  // A shifted seam also needs an exact footprint for clipping at jambs.
  if (ends.a || ends.b || ends.run) {
    const g = wallGeom(w);
    function section(minus,plus,bends,end) {
      // The opposite end can have two different stations at offset zero.
      // Approach zero on the side belonging to this layer, keeping both
      // joints only for a layer that spans the step.
      const step = !bends && tJoinStep(w,end,atHeight,context);
      if (step) {
        const at = (d,positive) => {
          const p = positive ? step.plusJoint : step.minusJoint;
          const q = positive ? step.plusCorner : step.minusCorner;
          const t = Math.abs(d)/h;
          return {x:p.x+t*(q.x-p.x),z:p.z+t*(q.z-p.z)};
        };
        const middle = offset0 < 0 && offset1 > 0 ? [step.minusJoint,step.plusJoint] : [];
        return [at(offset0,offset0>=0),...middle,at(offset1,offset1>0 || offset0>=0)];
      }
      bends ||= [];
      const line = [minus,...bends,plus];
      const offsets = [-h,...bends.map(p=>{
        const y=(p.z-g.a.z)*g.ux-(p.x-g.a.x)*g.uz;
        return Math.abs(y)<1e-8 ? 0 : y;
      }),h];
      function point(d,fromAbove) {
        let i=1;
        while (i<line.length-1 && (offsets[i]<d || fromAbove && offsets[i]===d)) i++;
        const t=(d-offsets[i-1])/(offsets[i]-offsets[i-1]), p=line[i-1], q=line[i];
        return {x:p.x+(q.x-p.x)*t,z:p.z+(q.z-p.z)*t};
      }
      return [point(offset0,true),...bends.filter((_,i)=>offsets[i+1]>offset0 && offsets[i+1]<offset1),
        point(offset1,offset0===offset1)];
    }
    const a=section(base[3],base[0],ends.a,"a"), b=section(base[2],base[1],ends.b?.slice().reverse(),"b");
    return {a0:a[0],a1:a.at(-1),b0:b[0],b1:b.at(-1),points:[a[0],...b,...a.slice(1).reverse()],
      branchA:!!ends.a,branchB:!!ends.b};
  }
  function at(minus, plus, offset) {
    var t = h > 1e-6 ? (offset + h) / (2 * h) : 0.5;
    return {
      x: minus.x + (plus.x - minus.x) * t,
      z: minus.z + (plus.z - minus.z) * t,
    };
  }
  return {
    a0: at(base[3], base[0], offset0),
    a1: at(base[3], base[0], offset1),
    b0: at(base[2], base[1], offset0),
    b1: at(base[2], base[1], offset1),
  };
}
/* A very shallow joint mitres to a spike; past the wall's own length the point
   is meaningless anyway, so the face is cut square there instead. */
export function clampShift(t, lim) {
  return t > lim ? lim : t < -lim ? -lim : t;
}
export function cutLimit(g) {
  return Math.max(0, (fin(g.L) ? g.L : 0) - 0.2);
}
/* The two end shifts of the wall's own measured face. The b end is entered
   from the opposite direction, and the same physical face is then on the
   opposite side of THAT direction — hence the two sign flips.

   Clamp the reference lines by the ordinary mitre limit, independently
   of the physical bevel. Without the limit the two disagreed
   exactly where it hurts most: a joint a hair off straight divides half a
   thickness by sin(angle), and a 145 cm wall was handed a 145 cm end cut —
   drawn square, measured as if it had vanished. preserveClear() then believed
   the wall was a metre and a half short and physically stretched it. */
export function wallCuts(w, context) {
  // Array.map also passes an index as its second argument.
  if (!context?.arms) context = jointContext([w.a, w.b]);
  var g = wallGeom(w),
    s = wallDimSide(w, context),
    h = wallLocFace(w) ? -wallOffset(w) * s : (w.thickness || 0) / 2,
    lim = cutLimit(g),
    ta = g.kind === "arc" ? wallTangentAt(w, 0) : { x: g.ux, z: g.uz },
    tb = g.kind === "arc" ? wallTangentAt(w, g.L) : { x: g.ux, z: g.uz };
  // The reference lines meet even when a short physical face disappears.
  return {
    a: clampShift(faceClearShift(w.a, ta.x, ta.z, s, w, h, undefined, context), lim),
    b: clampShift(faceClearShift(w.b, -tb.x, -tb.z, -s, w, h, undefined, context), lim),
  };
}
/* The wall's length as measured along its reference face — the number the plan
   labels, the inspector edits and the wall tool draws with. */
export function wallClearLength(w, context) {
  var gm = wallGeom(w),
    c = wallCuts(w, context);
  return Math.max(0, gm.L - c.a - c.b);
}
/* An opening's position along the wall, restated on the wall's REFERENCE FACE.

   `o.s` is a distance from the wall's start NODE, but every length the plan
   shows is measured along the face picked in "Measured along" — so a door
   dimensioned "80 from the corner" was not 80 from the finished face, and the
   number moved on its own whenever a neighbouring wall changed thickness. Both
   directions live here so the constraint solver and the labels agree. */
export function openFaceDist(w, s) {
  if (!w || !fin(s)) return s;
  return s - wallCuts(w).a;
}
export function openNodeDist(w, faceS) {
  if (!w || !fin(faceS)) return faceS;
  return faceS + wallCuts(w).a;
}

/* The pending segment uses its chosen face or the concave side for Auto. */
export function pendingCuts(fromNode, pt, startOnly = false) {
  var a = fromNode === -1 ? S.drawLanding : S.nodes[fromNode];
  if (!a || !pt) return 0;
  var dx = pt.x - a.x,
    dz = pt.z - a.z,
    L = Math.hypot(dx, dz);
  if (L < 1) return 0;
  var ux = dx / L,
    uz = dz / L;
  const start = fromNode === -1 ? landingCut(a, ux, uz) : pendingStart(fromNode, ux, uz);
  let cut = start.cut;
  var hit = startOnly ? null : nodeAtPoint(pt);
  if (hit != null && hit !== fromNode)
    cut += faceClearShift(hit, -ux, -uz, -start.side, null);
  return cut;
}
export function draftArmAngles() {
  const {preview, node} = landingPreview(S.drawLanding);
  const origin = preview.nodes[node];
  return preview.walls.filter(w=>w.a===node || w.b===node).map(w => {
    const far = preview.nodes[w.a === node ? w.b : w.a];
    return Math.atan2(far.z - origin.z, far.x - origin.x);
  });
}

function pendingStart(node, ux, uz) {
  const side = S.wallDrawDefaults?.loc === "face" ? S.wallDrawDefaults.dimSide : pendingSide(node, ux, uz);
  return {side, cut:faceClearShift(node, ux, uz, side, null)};
}

// Measure the same two arms that a split would put at the joint. In
// particular, the measuring lines of an arc follow the two node chords.
function landingPreview(landing) {
  let node = S.nodes.length;
  const walls = [];
  const nodes = S.nodes.concat(landing);
  const openings = S.openings.map(o => ({...o}));
  const endpoints = new Set();
  for (const ref of landing.walls || [landing.host]) {
    const wall = ref && wallById(ref.id);
    if (!wall) continue;
    const s = ref.s;
    const g = wallGeom(wall);
    const end = ref.end;
    if (end != null) {
      if (!walls.length && !endpoints.size) node = end;
      if (Math.hypot(nodes[end].x-landing.x,nodes[end].z-landing.z) <= 1e-9) endpoints.add(end);
      continue;
    }
    const next = -walls.length - 1;
    const first = {...wall, b:node}, second = {...wall, id:next, a:node};
    splitWallCurve(g, s, first, second);
    walls.push(first, second);
    splitWallOpenings(openings, first, second, s, nodes);
  }
  for (const wall of S.walls) {
    if (endpoints.has(wall.a) || endpoints.has(wall.b)) {
      walls.push({...wall, a:endpoints.has(wall.a) ? node : wall.a,
        b:endpoints.has(wall.b) ? node : wall.b});
    }
  }
  return {node, preview:{...S, nodes, walls, openings}};
}

function landingCut(landing, ux, uz) {
  if (S.wallDrawDefaults?.dimSide === 0) return {side:0,cut:0};
  const {preview, node} = landingPreview(landing);
  return withWallDocument(preview, () => pendingStart(node, ux, uz));
}

export function pendingSide(nodeId, ux, uz) {
  var nx = -uz,
    nz = ux,
    acc = 0;
  S.walls.forEach(function (ow) {
    var o = ow.a === nodeId ? ow.b : ow.b === nodeId ? ow.a : null;
    if (o == null) return;
    var p = S.nodes[nodeId],
      q = S.nodes[o];
    if (!p || !q) return;
    var dx = q.x - p.x,
      dz = q.z - p.z,
      L = Math.hypot(dx, dz) || 1;
    acc += (dx / L) * nx + (dz / L) * nz;
  });
  return acc < 0 ? -1 : 1;
}
// the corner standing on `pt`, if any — a click on top of an existing corner is
// that corner even before the plan has welded the two together
function nodeAtPoint(pt) {
  for (var i = 0; i < S.nodes.length; i++) {
    var n = S.nodes[i];
    if (n && Math.hypot(n.x - pt.x, n.z - pt.z) < 1 && nodeDegree(i) > 0)
      return i;
  }
  return null;
}
export function nodeDegree(i) {
  var n = 0;
  for (var k = 0; k < S.walls.length; k++) {
    const {a,b} = S.walls[k];
    if (a === i || b === i) n++;
  }
  return n;
}
/* Everything a corner knows about itself, for the inspector and the plan's
   hover card: which walls leave it, in which direction, and what the angles
   BETWEEN them are.

   Every arm angle is measured OUTGOING from this corner (the far end's
   bearing), which is the only convention under which the numbers between arms
   mean what they look like: 90° is a square corner, 180° a straight run
   through, and ~0° two walls lying on top of each other — the degenerate case
   the drafting snap refuses to aim at (see snapPoint) and the constraint
   engine flags after the fact. Arms come back sorted by angle so consecutive
   pairs are the gaps you actually see on the plan. */
// Outgoing plan-frame radians. Keep the original subtraction and atan2
// for straight walls, including the sign of zero on the negative x axis.
export function jointBearing(w, ni, nodes = S.nodes) {
  const start = nodes[ni], far = nodes[w.a === ni ? w.b : w.a];
  if (!start || !far) return null;
  const curve = mayCurve(w) && wallCurveGeom(w, nodes);
  if (curve?.kind !== "arc") return Math.atan2(far.z - start.z, far.x - start.x);
  const sign = w.a === ni ? 1 : -1;
  const tangent = tangentAtWall(w, sign === 1 ? 0 : curve.L, nodes);
  return Math.atan2(sign * tangent.z, sign * tangent.x);
}

// Rotating a fixed-bulge arc rotates its chord and tangent by the same amount.
export function jointChordTarget(w, ni, target) {
  const curve = mayCurve(w) && wallCurveGeom(w, S.nodes);
  if (curve?.kind !== "arc") return target;
  return target + (w.a === ni ? 1 : -1) * curve.sweep / 2;
}

export function jointInfo(ni) {
  var n = S.nodes[ni];
  if (!n) return null;
  var arms = [];
  S.walls.forEach(function (w) {
    var end = w.a === ni ? "a" : w.b === ni ? "b" : null;
    if (!end) return;
    var o = S.nodes[end === "a" ? w.b : w.a];
    if (!o) return;
    arms.push({
      wall: w,
      end: end,
      other: end === "a" ? w.b : w.a,
      ang: (jointBearing(w, ni) * 180) / Math.PI,
      len: wallClearLength(w),
    });
  });
  arms.sort(function (p, q) {
    return p.ang - q.ang;
  });
  var gaps = [];
  if (arms.length > 1)
    for (var i = 0; i < arms.length; i++) {
      var p = arms[i],
        q = arms[(i + 1) % arms.length];
      if (arms.length === 2 && i === 1) break; // a 2-arm corner has one gap
      var d = q.ang - p.ang;
      while (d < 0) d += 360;
      if (arms.length === 2 && d > 180 &&
          [p,q].some(arm => mayCurve(arm.wall) && wallCurveGeom(arm.wall,S.nodes)?.kind === "arc")) {
        gaps.push({ a: q.wall, b: p.wall, deg: 360-d });
        continue;
      }
      gaps.push({ a: p.wall, b: q.wall, deg: d });
    }
  return { node: ni, x: n.x, z: n.z, arms: arms, gaps: gaps, open: arms.length < 2 };
}

/* Outgoing directions (radians) of the walls already leaving this corner —
   what a new segment drawn from here must not be aimed straight along.

   `except` are node indices whose arms don't count, and it is what keeps this
   from blocking the very edit in progress: the corners taking part in the
   gesture (a dragged corner and its neighbours) are passed in, so dragging a
   corner ALONG its own wall — the ordinary way to lengthen one — stays legal,
   while folding that wall onto a different wall at the far corner does not. */
export function armAngles(ni, except) {
  var n = S.nodes[ni],
    out = [];
  if (!n) return out;
  S.walls.forEach(function (w) {
    var end = w.a === ni ? "a" : w.b === ni ? "b" : null;
    if (!end) return;
    var oi = end === "a" ? w.b : w.a;
    if (except && except.indexOf(oi) !== -1) return;
    var o = S.nodes[oi];
    if (!o) return;
    if (Math.hypot(o.x - n.x, o.z - n.z) < 1) return;
    out.push(jointBearing(w, ni));
  });
  return out;
}

export function usedNodes() {
  var s = {};
  S.walls.forEach(function (w) {
    s[w.a] = 1;
    s[w.b] = 1;
  });
  return s;
}

export function wallBounds() {
  const context = jointContext(), catalogue = { wallTypes: S.wallTypes, walls: [] };
  return dimensionWallBounds(S.walls.map(w => {
    const g = wallGeom(w);
    if (g.kind === 'arc') return { arc: true, pts: arcWallDimensionPoints(g.curve, w, catalogue) };
    return { pts: [S.nodes[w.a], S.nodes[w.b], ...(wallOutline(w, undefined, context) || [])] };
  }));
}
export function contentBounds(context) {
  var signature = boundsSignature();
  if (contentBoundsCache.sig === signature && contentBoundsCache.value)
    return contentBoundsCache.value;
  context ||= jointContext();
  var u = usedNodes(),
    minx = 1e9,
    minz = 1e9,
    maxx = -1e9,
    maxz = -1e9,
    any = false;
  for (var k in u) {
    var n = S.nodes[k];
    if (!n || !fin(n.x) || !fin(n.z)) continue;
    minx = Math.min(minx, n.x);
    maxx = Math.max(maxx, n.x);
    minz = Math.min(minz, n.z);
    maxz = Math.max(maxz, n.z);
    any = true;
  }
  S.walls.forEach(function (w) {
    wallOutline(w, undefined, context).forEach(function (n) {
      if (!n || !fin(n.x) || !fin(n.z)) return;
      minx = Math.min(minx, n.x); maxx = Math.max(maxx, n.x);
      minz = Math.min(minz, n.z); maxz = Math.max(maxz, n.z); any = true;
    });
  });
  S.items.forEach(function (it) {
    if (!fin(it.x) || !fin(it.z) || !fin(it.w) || !fin(it.d)) return;
    var angle=(it.rot||0)*Math.PI/180,c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
    var rx=(it.w*c+it.d*s)/2,rz=(it.w*s+it.d*c)/2;
    minx = Math.min(minx, it.x - rx);
    maxx = Math.max(maxx, it.x + rx);
    minz = Math.min(minz, it.z - rz);
    maxz = Math.max(maxz, it.z + rz);
    any = true;
  });
  (S.slabOpenings || []).forEach(function (o) {
    if (!fin(o.x) || !fin(o.z) || !(o.w > 0) || !(o.d > 0)) return;
    var angle=(o.rot||0)*Math.PI/180,c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
    var rx=(o.w*c+o.d*s)/2,rz=(o.w*s+o.d*c)/2;
    minx = Math.min(minx, o.x - rx);
    maxx = Math.max(maxx, o.x + rx);
    minz = Math.min(minz, o.z - rz);
    maxz = Math.max(maxz, o.z + rz);
    any = true;
  });
  if (!any) {
    minx = 0;
    minz = 0;
    maxx = 400;
    maxz = 300;
  }
  var value = {
    minx: minx,
    minz: minz,
    maxx: maxx,
    maxz: maxz,
    cx: (minx + maxx) / 2,
    cz: (minz + maxz) / 2,
    w: maxx - minx,
    d: maxz - minz,
  };
  contentBoundsCache = { sig: signature, value: value };
  return value;
}

/* find closed loops / faces of the wall graph -> rooms */
/* Every closed cycle in the wall graph, whether or not the user wants it
   treated as a room. Walls carrying doors/windows still enclose — an opening
   is a hole in a wall, not a gap in the graph — so an enclosure counts either
   way, which is what makes auto-detection work.
   Use this only where you genuinely need the raw topology (metadata
   reconciliation, new-enclosure detection). Everything user-facing wants
   detectRooms() below. */
export function detectRoomCycles() {
  if (!S.walls.length) {
    roomCycleCache = { sig: "empty", rooms: [] };
    return roomCycleCache.rooms;
  }
  var signature = topologySignature(S.nodes, S.walls, wallOffset);
  const saved = savedRoomKeys(S);
  const boundaryKey = saved.length ? JSON.stringify(saved) : "";
  if (roomCycleCache.sig === signature && roomCycleCache.boundaryKey === boundaryKey) return roomCycleCache.rooms;
  var rooms = roomCyclesOf(S.walls, S.nodes, S, saved);
  roomCycleCache = { sig: signature, boundaryKey, rooms: rooms };
  return rooms;
}

/* The rooms the app treats as rooms. An enclosure the user declined when it was
   auto-detected is marked `noRoom` and drops out here — which is the whole
   point of filtering at this single choke point: floors, the plan fill, name
   and area labels, the tree, the cost roll-up, MEP auto rough-in and
   auto-arrange all read through detectRooms(), so declining one place removes
   it everywhere without touching any of them. */
export function roomDeclined(key) {
  var meta = S.roomMeta;
  return !!(meta && meta[key] && meta[key].noRoom);
}
var roomListCache = { cycles: null, declined: "", rooms: [] };

export function roomsTopologyKey() {
  if (!S.walls.length) return "empty";
  detectRoomCycles();
  return roomCycleCache.sig;
}

export function detectRooms() {
  var cycles = detectRoomCycles();
  var meta = S.roomMeta || {};
  var declined = "";
  for (var k in meta)
    if (meta[k] && meta[k].noRoom) declined += k + ",";
  if (roomListCache.cycles === cycles && roomListCache.declined === declined)
    return roomListCache.rooms;
  var rooms = declined
    ? cycles.filter(function (r) {
        return !roomDeclined(r.key);
      })
    : cycles;
  roomListCache = { cycles, declined, rooms };
  return rooms;
}

/* Room metadata (name / floor / lock / hidden) is stored in `S.roomMeta` under a
   key made of the room's sorted bounding-wall ids. That key is not a stable
   identity: it changes whenever the SET of bounding walls changes, even if the
   room is geometrically identical. Deleting a wall and redrawing it in exactly
   the same place used to turn key "1,2,3,4" into "2,3,4,18" and silently drop
   the room's name, floor, lock and hidden state — with the old entry orphaned
   in state (and in every save) forever.

   Rather than re-key the whole model, each room with metadata carries its last
   known centroid (`cx`/`cz`). After a structural edit, an orphaned entry is
   handed to whichever current room still contains that point and has no
   metadata of its own. Geometry-preserving edits therefore keep their metadata,
   and genuine splits/merges fall through to defaults as before.

   Orphans that match nothing are deliberately KEPT: a delete-then-redraw passes
   through a transient state where the room does not exist, and pruning there
   would destroy exactly the data this is meant to save. Real deletions are
   cleaned up by deleteRoom(), which removes the entry outright. */
export function reconcileRoomMeta(rooms) {
  // raw cycles, so a DECLINED enclosure keeps its `noRoom` mark across wall
  // edits instead of resurfacing as a fresh prompt every time
  rooms = rooms || detectRoomCycles();
  const live = new Set(rooms.map(room => room.key));
  const orphans = Object.entries(S.roomMeta).filter(([key, meta]) => meta && !meta.roomReview && !live.has(key))
    .map(([key, meta]) => ({ ...meta, key }));
  if (orphans.length) {
    const matches = matchRoomBoundaries(orphans, rooms.filter(room => !S.roomMeta[room.key]));
    for (const [key, previousKey] of matches) {
      S.roomMeta[key] = S.roomMeta[previousKey];
      delete S.roomMeta[previousKey];
      for (const requirement of S.roomCons || []) {
        if (requirement.room === previousKey) requirement.room = key;
      }
    }
  }
  // refresh every live room's centroid so the NEXT structural edit can match
  rooms.forEach(function (r) {
    var m = S.roomMeta[r.key];
    if (m) {
      if(m.shape && m.shape.type!=="custom" && m.shape.signature!==shapeBoundarySignature(S,r.key))m.shape={version:1,type:"custom",wallIds:r.key.split(",")};
      m.cx = r.cx;
      m.cz = r.cz;
    }
  });
  /* An identity for the room that outlives its key. The key is a list of
     bounding walls, so it changes on every wall edit — fine for looking a room
     up right now, useless for saying "these two entries are the same room",
     which is exactly what the history tree has to say to keep a room's edits
     on one thread. The adoption above hands the whole metadata object over, so
     an id living inside it crosses re-keying for free. */
  Object.keys(S.roomMeta).forEach(function (k) {
    var m = S.roomMeta[k];
    if (m && !m.hid) m.hid = "r" + uid();
  });
  return rooms;
}

/* Repairs that keep the model self-consistent after a structural edit.
   Called from the same place as reconcileRoomMeta (refreshTree), i.e. after an
   edit settles rather than on every frame of a drag. */
export function normalizeStructure() {
  // An opening rides its wall by parametric distance `s`, which nothing used to
  // revisit when the wall changed. Dragging a corner so a 400cm wall became
  // 120cm left its door at s=360 — 280cm past the end, where the 3D builder
  // silently skipped it while the plan still claimed a door was there.
  // Clamp so the data matches what actually gets drawn.
  S.openings.forEach(function (o) {
    var w = wallById(o.wall);
    if (!w) return;
    var L = wallGeom(w).L;
    if (!fin(L) || L <= 0) return;
    if (o.width > L) o.width = L; // a door can't be wider than its wall
    o.s = clamp(o.s, o.width / 2, Math.max(o.width / 2, L - o.width / 2));
  });

  // Deleting group members down to one leaves a "group" of one, which behaves
  // like a lone item but keeps re-selecting itself as a group. Drop the marker.
  var count = {};
  S.items.forEach(function (it) {
    if (it.groupId) count[it.groupId] = (count[it.groupId] || 0) + 1;
  });
  S.items.forEach(function (it) {
    if (it.groupId && count[it.groupId] < 2) delete it.groupId;
  });
}

/* The draggable edges of a room, as handles.
 *
 * Resizing a room has always been possible — grab the wall and move it — but
 * only if you knew that was the gesture, aimed at the wall rather than at the
 * room, and did not mind that the wall was then free to travel in both axes at
 * once. A room you have just placed from a preset is a rectangle with a size,
 * and the obvious way to change that size is to pull its side.
 *
 * Only axis-aligned walls get one: "pull this side out" has a single meaning
 * for a wall that runs along an axis (move it along its normal, the two
 * neighbours stretch to follow) and no unambiguous meaning for an oblique one,
 * where every answer changes the shape as well as the size. The straight sides
 * of an L therefore get handles and its diagonal does not, which is exactly
 * what can be resized without redrawing the room.
 *
 * Returned in world coordinates with the outward normal, so the caller can
 * both draw the handle and constrain the drag without recomputing anything. */
export function roomEdgeHandles(key) {
  var room = roomByKey(key);
  if (!room) return [];
  var box = null;
  room.pts.forEach(function (p) {
    if (!box) box = { x0: p.x, x1: p.x, z0: p.z, z1: p.z };
    box.x0 = Math.min(box.x0, p.x); box.x1 = Math.max(box.x1, p.x);
    box.z0 = Math.min(box.z0, p.z); box.z1 = Math.max(box.z1, p.z);
  });
  if (!box) return [];
  var cx = (box.x0 + box.x1) / 2, cz = (box.z0 + box.z1) / 2;
  var out = [];
  String(key).split(",").forEach(function (id) {
    var w = wallById(Number(id));
    if (!w || (w.geometry && w.geometry.type === "arc")) return;
    var a = S.nodes[w.a], b = S.nodes[w.b];
    if (!a || !b) return;
    var horizontal = Math.abs(a.z - b.z) < 1 && Math.abs(a.x - b.x) >= 1;
    var vertical = Math.abs(a.x - b.x) < 1 && Math.abs(a.z - b.z) >= 1;
    if (!horizontal && !vertical) return;
    var mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    // outward: away from the middle of the room, so the handle reads as "pull
    // this side out" rather than as an arrow pointing at nothing
    var ux = vertical ? (mx >= cx ? 1 : -1) : 0;
    var uz = horizontal ? (mz >= cz ? 1 : -1) : 0;
    out.push({ wall: w, x: mx, z: mz, ux: ux, uz: uz, axis: vertical ? "x" : "z" });
  });
  return out;
}

export function roomFloor(key) {
  return (S.roomMeta[key] && S.roomMeta[key].floor) || S.floorTex;
}
export function roomName(key) {
  return roomDisplayName(S.roomMeta[key]);
}
export function roomHidden(key) {
  return !!(S.roomMeta[key] && S.roomMeta[key].hidden);
}
// Cheap pre-check: hiding is rare, so every consumer can skip the work below
// when nothing is hidden. Reads roomMeta only — no room detection.
export function anyRoomHidden() {
  for (var k in S.roomMeta) if (S.roomMeta[k].hidden) return true;
  return false;
}
/* What a hidden room takes out of the views, computed from ONE detectRooms()
   pass: the items standing inside it, and the walls used *only* by hidden rooms
   — a wall shared with a visible room still bounds that room, so it stays.
   Returns { items:{id:1}, walls:{id:1} }; both empty when nothing is hidden. */
export function hiddenSets(rooms) {
  var res = { items: {}, walls: {} };
  // pieces on a hidden user layer (js/user_layers.js) leave by the same door
  hideUserLayerItems(res.items);
  phaseHiddenWalls(S.walls, S.phaseView, res.walls);
  if (!anyRoomHidden()) return res;
  return hideRoomContents(S, rooms || detectRooms(), res);
}

export function hideRoomContents(scene, rooms, res = { items: {}, walls: {} }) {
  var hid = rooms.filter(function (r) {
    return scene.roomMeta?.[r.key]?.hidden;
  });
  if (!hid.length) return res;
  var vis = {};
  rooms.forEach(function (r) {
    if (scene.roomMeta?.[r.key]?.hidden) return;
    boundaryWallIds(r).forEach(function (id) {
      vis[id] = 1;
    });
  });
  hid.forEach(function (r) {
    boundaryWallIds(r).forEach(function (id) {
      if (!vis[id]) res.walls[id] = 1;
    });
  });
  scene.items.forEach(function (it) {
    for (var i = 0; i < hid.length; i++)
      if (inRoom(hid[i], it.x, it.z)) {
        res.items[it.id] = 1;
        return;
      }
  });
  return res;
}
export function roomByKey(key) {
  var rs = detectRooms();
  for (var i = 0; i < rs.length; i++) if (rs[i].key === key) return rs[i];
  return null;
}

// Compatibility for callers that use integer centimetres and an anchored side.
export function roomClearSize(key) {
  const room = roomByKey(key);
  const size = roomMeasurements(S, room)?.interior;
  if (!size) return null;
  const xs = room.pts.map(p => p.x), zs = room.pts.map(p => p.z);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  return { w:size.width, d:size.depth, x0, x1, z0, z1, t:x1-x0-size.width };
}

export function applyRoomClearSize(key, w, d, options = {}) {
  w = Math.max(fin(options.minW) ? options.minW : 60, Math.round(Number(w)));
  d = Math.max(fin(options.minD) ? options.minD : 60, Math.round(Number(d)));
  if (!fin(w) || !fin(d)) return { ok:false, reason:"INVALID_ROOM_BOUNDS" };
  const side = axis => options["side" + axis] ?? ({ low:"high", high:"low" })[options["anchor" + axis]];
  const env = { state:S, services:{ detectRooms:options.detectRooms || detectRooms, captureLock:wall=>{ captureLock(wall); captureClear(wall); } } };
  const result = roomResizeCommand.prepare({ roomKey:key, width:w, depth:d, sideX:side("X"), sideZ:side("Z") }, env);
  if (!result.ok) return result;
  const { nodes, sideX, sideZ } = result.plan.params;
  const moved = nodes.map(({ index:i }) => ({ i, x:S.nodes[i].x, z:S.nodes[i].z }));
  roomResizeCommand.apply(result.plan, env);
  return { ok:true, key, w, d, moved, moveX:sideX, moveZ:sideZ };
}
export function itemsInRoom(r) {
  var room = typeof r === "string" ? roomByKey(r) : r;
  if (!room || !Array.isArray(room.pts) || !room.pts.length) return [];
  return S.items.filter(function (it) {
    return inRoom(room, it.x, it.z);
  });
}

export function distSeg(px, pz, ax, az, bx, bz) {
  var dx = bx - ax,
    dz = bz - az,
    l2 = dx * dx + dz * dz;
  if (l2 < 1) return Math.hypot(px - ax, pz - az);
  var t = clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1);
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
export function snapAdj(edges, cands, thr) {
  var best = 0,
    bd = thr,
    i,
    j;
  for (i = 0; i < edges.length; i++)
    for (j = 0; j < cands.length; j++) {
      var dd = cands[j] - edges[i];
      if (Math.abs(dd) < bd) {
        bd = Math.abs(dd);
        best = dd;
      }
    }
  return best;
}

export function rayIntersect(px, pz, dx, dz, ax, az, bx, bz) {
  var denom = dx * (bz - az) - dz * (bx - ax);
  if (Math.abs(denom) < 1e-6) return null;
  var t = ((ax - px) * (bz - az) - (az - pz) * (bx - ax)) / denom;
  var u = ((ax - px) * dz - (az - pz) * dx) / denom;
  if (t > 0 && u >= 0 && u <= 1) return t;
  return null;
}
