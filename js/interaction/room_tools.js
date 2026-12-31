/* The planner's preset rooms, room stamps and room fusing, split out of
   js/interaction.js. It shares the editor's state through live imports from
   ../interaction.js. */
import { executePrepared, prepareCommand, roomStampCommand } from "../commands/index.js";
import { captureClear, captureLock, settleNewWalls } from "../constraint_engine.js";
import { detectRoomCycles, detectRooms, reconcileRoomMeta, roomByKey, roomEdgeHandles, usedNodes, wallById, wallGeom, wallProject } from "../geometry.js";
import { wallRoomFaces } from "../room_finishes.js";
import { pushHistory } from "../history.js";
import { t, tTouch } from "../i18n.js";
import { pointInPolyR } from "../interaction/hit_test.js";
import { weldCoincidentNodes } from "../interaction/layout_drag.js";
import { manuallyLocked } from "../layers.js";
import { commitRectFromTo, setTool, wallPoint, splitCrossedByNewWall } from "../interaction/mep_tools.js";
import { agentCommandEnvironment, blockedWallBody, landingClearance, draftLanding, resolveAfterSplit, getOrMakeNode, guardedWallTool, sayWallLocked, resolveLanding, splitWallAt } from "../interaction/wall_edit.js";
import { render2D } from "../plan2d.js";
import { inputScale } from "../planner_input.js";
import { wallPhase, wallLocationOffset } from "../wall_types.js";
import { roomMetaKey } from "../room_graph.js";
import { afterWallEdit, guardWallEdit, pointerEdit, refuseWallEdit, transferDockFinish } from "../wall_protection.js";
import { fusedWallZones } from "../wall_face_finish.js";
import { dockFaces } from "../room_dock.js";
import { turnOpening } from "../opening_turn.js";
import { CONNECTION_MODES, rectInterior, roomPreset } from "../room_presets.js";
import { connectionForWall, cutOpening, placeRoom } from "../room_stamp.js";
import { openingFromRect } from "../slab_openings.js";
import { canEditPlan, validateDraftTargets, S, WALL_H, WALL_T, fin, uid } from "../state.js";
import { renderWarnPanel } from "../ui_warn.js";
import { flash, refreshTree, select } from "../ui.js";
import { prepareStableAnchors, pruneCons } from "../wall_constraints.js";
import { saySplitRelation } from "./wall_edit.js";
import { makeArcFromThreePoints, wallHeights } from "../wall_curves.js";
import { applyWallDrawDefaults, resolveWallDrawDefaults, wallRunForLength } from "../wall_draw.js";
import { applyCornerRestore, applyCornerTreatmentUpdate, applyWallChamfer, applyWallFillet, proposeCornerRestore, proposeCornerTreatmentUpdate, proposeWallChamfer, proposeWallFillet } from "../wall_fillet.js";

/* ---- preset rooms --------------------------------------------------------
   Drawing a flat one wall at a time asks the user to hold the whole plan in
   their head. Stamping asks them for one thing at a time: pick "bedroom",
   move it until it snaps against the wall it should share, click.

   Three pieces do that, and only the middle one lives here:

     js/room_presets.js  what a bedroom is (clear size, floor, door width)
     js/room_dock.js     where the rectangle wants to land, given the drawing
     js/room_graph.js    building it so the result is still a planar graph,
                         reusing the wall it landed against instead of laying a
                         second one on top of it

   This file only turns pointer positions into those calls and puts the result
   through the planner's own choreography — history, the 3D rebuild, the tree.

   The armed preset SURVIVES a placement. Laying out a flat is "bedroom,
   bedroom, bathroom, corridor", and going back to the palette between every
   one of those is the difference between a tool and a chore. Escape or the
   right button disarms it. */
export function armRoomStamp(presetId, options) {
  if (!canEditPlan()) return false;
  var preset = roomPreset(presetId);
  if (!preset) return null;
  var opts = options || {};
  S.roomStamp = {
    id: preset.id,
    checklistId: opts.checklistId || "",
    rot: Number(opts.rot) || 0,
    w: fin(opts.w) ? opts.w : preset.w,
    d: fin(opts.d) ? opts.d : preset.d,
    connMode: opts.connMode || (S.roomStamp && S.roomStamp.connMode) || "auto",
    doorWallIndex: opts.doorWallIndex != null ? Number(opts.doorWallIndex) : 0,
  };
  S.roomGhost = null;
  setTool("roomstamp");
  window.dispatchEvent(new CustomEvent("planner-room-stamp"));
  return S.roomStamp;
}

export function disarmRoomStamp() {
  S.roomStamp = null;
  S.roomGhost = null;
  S.roomPrepared = null;
  window.dispatchEvent(new CustomEvent("planner-room-stamp"));
}

/* R while stamping turns the rectangle a quarter turn — the preset's clear
   size swaps rather than the rectangle rotating, because a room stamped at 37
   degrees would dock against nothing. */
export function rotateRoomStamp() {
  if (!S.roomStamp) return;
  S.roomStamp.rot = (S.roomStamp.rot + 90) % 360;
  if (S.previewPt) updateRoomGhost(S.previewPt.x, S.previewPt.z);
  render2D();
  window.dispatchEvent(new CustomEvent("planner-room-stamp"));
}

export function setRoomStampConnMode(mode) {
  var st = S.roomStamp;
  if (!st) return;
  if (CONNECTION_MODES.indexOf(mode) === -1) return;
  st.connMode = mode;
  if (S.previewPt) updateRoomGhost(S.previewPt.x, S.previewPt.z);
  render2D();
  window.dispatchEvent(new CustomEvent("planner-room-stamp"));
}

export function cycleRoomStampConnMode() {
  var st = S.roomStamp;
  if (!st) return;
  var cur = st.connMode || "auto";
  var idx = CONNECTION_MODES.indexOf(cur);
  var next = CONNECTION_MODES[(idx + 1) % CONNECTION_MODES.length];
  setRoomStampConnMode(next);
}

export function flipRoomStampDoorWall() {
  var st = S.roomStamp;
  if (!st) return;
  st.doorWallIndex = ((st.doorWallIndex || 0) + 1) % 4;
  if (S.previewPt) updateRoomGhost(S.previewPt.x, S.previewPt.z);
  render2D();
  window.dispatchEvent(new CustomEvent("planner-room-stamp"));
}

/* Manual dimensions may fall below advisory furnishing preferences. */
export function resizeRoomStamp(dw, dd) {
  var st = S.roomStamp, preset = st && roomPreset(st.id);
  if (!preset) return;
  st.w = Math.max(20, st.w + (dw || 0));
  st.d = Math.max(20, st.d + (dd || 0));
  if (S.previewPt) updateRoomGhost(S.previewPt.x, S.previewPt.z);
  render2D();
  window.dispatchEvent(new CustomEvent("planner-room-stamp"));
}

export function setRoomStampSize(w, d) {
  var st = S.roomStamp;
  if (!st) return;
  if (fin(w)) st.w = Math.max(20, w);
  if (fin(d)) st.d = Math.max(20, d);
  if (S.previewPt) updateRoomGhost(S.previewPt.x, S.previewPt.z);
  render2D();
  window.dispatchEvent(new CustomEvent("planner-room-stamp", { detail: { reason: "size" } }));
}

function roomStampSpec() {
  var defaults = resolveWallDrawDefaults(S.roomStamp?.id === "safeRoom" ? "mamad" : undefined);
  return {
    thickness: defaults.thickness,
    ...wallHeights(defaults),
    wallTypeId: defaults.typeId,
    kind: defaults.kind,
    loc: defaults.loc,
    dimSide: defaults.dimSide,
    datum: defaults.datum,
    layersReversed: defaults.layersReversed,
    phase: defaults.phase,
  };
}

/* Where the armed room would land if the click happened now. The dock solver
   gets first refusal; only when nothing is in reach does the grid have a say,
   because a room snapped to the grid but 3 cm off its neighbour is worse than
   one flush against it and off the grid. */
export function updateRoomGhost(px, pz) {
  var st = S.roomStamp;
  if (!st || !roomPreset(st.id)) { S.roomGhost = null; return null; }
  /* The ghost is a PREPARED PLAN, not a second opinion about where the room
     goes. Everything the click is about to do — the rectangle, the grid
     fallback, the dock, the refusal — is decided once, in
     js/commands/room_stamp.js, and drawn from the result. The two used to be
     separate pieces of arithmetic that happened to agree.

     A refusal still carries its rectangle (see that module), so a stamp over an
     existing room keeps a ghost to draw, in red, where the pointer is. */
  S.roomPrepared = prepareCommand(roomStampCommand, roomStampParams(px, pz), roomCommandEnvironment());
  var prep = S.roomPrepared;
  if (prep.ok) {
    var p = prep.plan.params;
    S.roomGhost = {
      rect: p.rect, dock: p.dock, preset: p.preset,
      corridor: p.corridor, size: p.size, blocked: null,
      connMode: p.connMode, doorWallIndex: p.doorWallIndex,
    };
  } else if (prep.rect) {
    S.roomGhost = {
      rect: prep.rect, dock: null, preset: st.id, corridor: null,
      size: rectInterior(prep.rect, roomStampSpec().thickness),
      blocked: prep.room != null ? prep.room : true,
      blockedReason: prep.reason || "ROOM_STAMP_FAILED",
      connMode: st.connMode || "auto", doorWallIndex: st.doorWallIndex || 0,
    };
  } else {
    S.roomGhost = null;
  }
  return S.roomGhost;
}

function roomStampParams(px, pz) {
  var st = S.roomStamp, spec = roomStampSpec();
  return {
    preset: st.id,
    checklistId: st.checklistId || "",
    x: px,
    z: pz,
    rot: st.rot,
    w: st.w,
    d: st.d,
    connMode: st.connMode || "auto",
    doorWallIndex: st.doorWallIndex != null ? st.doorWallIndex : 0,
    spec: spec,
  };
}

/* The planner's own services, on top of the shared agent environment: the face
   trace the overlap guard needs, and the wall split that re-homes openings. */
function roomCommandEnvironment() {
  var env = agentCommandEnvironment();
  env.services = Object.assign({}, env.services, {
    detectRooms: detectRooms,
    splitWall: splitPlannerWallAt,
  });
  return env;
}

export function commitRoomStamp() {
  if (!canEditPlan()) return false;
  var ghost = S.roomGhost, st = S.roomStamp, prepared = S.roomPrepared;
  if (!ghost || !st) return null;
  if (!prepared || !prepared.ok) {
    var prepareReason = prepared && prepared.reason;
    if (prepared?.relation) return saySplitRelation(prepared.relation);
    if (prepareReason === "ROOM_LOCKED") return sayWallLocked();
    flash(prepareReason === "ROOM_OVERLAPS" ? t("rp_overlap")
      : t("rp_failed_reason", { reason: prepareReason || "ROOM_STAMP_FAILED" }), "error");
    return null;
  }
  /* Apply the plan the ghost was drawn from, rather than re-deriving it. The
     executor re-runs prepare and refuses if the two disagree, which is exactly
     the guarantee worth having here: what is committed is what was shown. */
  var result = executePrepared(prepared, roomCommandEnvironment(), { label: t("rp_placed") });
  if (!result.ok) {
    if (result.reason === "ROOM_LOCKED") return sayWallLocked();
    if (result.relation) return saySplitRelation(result.relation);
    ghost.blocked = ghost.blocked || true;
    ghost.blockedReason = result.reason || "ROOM_STAMP_FAILED";
    S.roomPrepared = null;
    flash(result.reason === "ROOM_OVERLAPS" ? t("rp_overlap")
      : t("rp_failed_reason", { reason: result.reason || "ROOM_STAMP_FAILED" }), "error");
    render2D();
    return null;
  }
  var madeWallIds = result.created
    .filter(function (entry) { return entry.kind === "wall"; })
    .map(function (entry) { return entry.id; });
  // every wall the stamp built records its clear span, the same way a wall
  // drawn by hand does — otherwise the first dimension edit on one of them
  // has nothing to hold — and an existing wall it docked onto re-reads its
  // own if the stamp really cut its face; nothing that was there moves
  settleNewWalls(madeWallIds, false);
  var walls = S.walls.filter(function (w) { return madeWallIds.indexOf(w.id) >= 0; });
  reconcileRoomMeta();
  render2D();
  refreshTree();
  afterWallEdit(S,()=>window.dispatchEvent(new CustomEvent("planner-room-created", { detail: { walls: walls } })));
  var dock = prepared.plan.params.dock;
  var opened = result.created.some(function (entry) { return entry.kind === "opening"; });
  var isConnOpen = prepared.plan.params.connMode === "open";
  /* Docked but unopened is worth saying out loud: it means the shared wall was
     too short, or too full, to take a door, and the room is sealed until the
     user cuts one. */
  afterWallEdit(S,()=>flash(dock && isConnOpen ? t("rp_placedOpen")
    : dock && dock.mode === "corridor" ? t("rp_placedCorridor")
    : dock && dock.mode === "insert" ? t("rp_placedInsert")
    : opened ? t("rp_placedDocked")
    : dock ? t("rp_noDoor") : t("rp_placed"),
    dock && dock.mode !== "insert" && dock.mode !== "corridor" && !opened && !isConnOpen ? "error" : undefined));
  S.roomPrepared = null;
  if (st.checklistId) { disarmRoomStamp(); setTool("select"); }
  return result;
}

/* The planner's own wall split, in the shape js/room_graph.js asks for: cut at
   a point, hand back the node the halves now share. splitWallAt() re-homes
   openings, MEP devices, dimension locks and anchors onto that node, none of
   which the headless fallback in room_graph.js knows about. */
/* Follow a room that has just been dragged to its new key.
 *
   Its bounding walls change identity the moment it docks — one of them is now
   the neighbour's wall, another is half of what it was — so the key its name,
   floor and lock hang from stops naming anything. The generic repair in
   geometry.js cannot help here: it re-homes an orphan by the centroid the
   entry RECORDS, and a room that has just been dragged is no longer at the
   centroid it recorded. It is at the one the gesture just put it at, which is
   the only thing that knows.

   Also re-points the selection, because everything downstream in this
   pointerup — the corridor pass included — looks the room up by S.sel.ref. */
function rehomeDraggedRoom(drag, oldKey) {
  if (!oldKey) return;
  var meta = S.roomMeta[oldKey];
  var rooms = detectRooms();
  if (!meta || rooms.some(function (r) { return r.key === oldKey; })) return;
  var cx = 0, cz = 0, n = 0;
  (drag.orig || []).forEach(function (o) {
    var p = S.nodes[o.i];
    if (!p) return;
    cx += p.x; cz += p.z; n++;
  });
  if (!n) return;
  cx /= n; cz /= n;
  var home = rooms.find(function (r) {
    return !S.roomMeta[r.key] && pointInPolyR(cx, cz, r.pts);
  });
  if (!home) return;
  delete S.roomMeta[oldKey];
  meta.cx = home.cx;
  meta.cz = home.cz;
  S.roomMeta[home.key] = meta;
  if (S.sel && S.sel.kind === "room" && S.sel.ref === oldKey) S.sel.ref = home.key;
}

/* The edge handle under the pointer, for the room that is currently selected.
   The radius is in pixels so it stays grabbable at any zoom. */
function pickRoomEdge(px, pz) {
  if (!S.sel || S.sel.kind !== "room") return null;
  var reach = 11 / inputScale(), best = null;
  roomEdgeHandles(S.sel.ref).forEach(function (h) {
    var d = Math.hypot(h.x - px, h.z - pz);
    if (d <= reach && (!best || d < best.d)) best = Object.assign({ d: d }, h);
  });
  return best;
}

/* Keep a positive clear span; preset furnishing minima remain advisory. */
function roomEdgeLimit(key, handle) {
  var room = roomByKey(key);
  if (!room) return null;
  var clearMin = 20;
  var along = handle.axis === "x" ? "x" : "z";
  var lo = Infinity, hi = -Infinity;
  room.pts.forEach(function (p) {
    lo = Math.min(lo, p[along]);
    hi = Math.max(hi, p[along]);
  });
  var here = handle.axis === "x" ? handle.x : handle.z;
  // the side of the room this handle is NOT on
  var opposite = Math.abs(here - lo) < Math.abs(here - hi) ? hi : lo;
  return {
    axis: handle.axis,
    opposite: opposite,
    /* Which side of the far wall this one started on. Distance alone is not a
       limit: pushed far enough, the side sails straight through the opposite
       one and out the other side, and the room comes back the "right" size
       again — inside out, with its walls crossed. */
    sign: here >= opposite ? 1 : -1,
    minSpan: clearMin + (Number(handle.wall.thickness) || WALL_T),
  };
}

/* Build the hallway a room drag proposed, and open it at both ends.
 *
 * The corridor's two long walls are laid exactly on the faces they separate —
 * the dragged room's near side and the wall it stopped short of — so stampRect
 * finds both of them already standing and reports them as SHARED rather than
 * building a second wall on top of either. That is what makes the corridor a
 * space between two rooms instead of a box wedged between them, and it is why
 * the openings go through the shared walls rather than through anything new.
 *
 * Only ever called for a drop whose preview showed the corridor. */
export function corridorHasBothWalls(gap, dock, state = S) {
  if (!gap || dock?.mode !== "corridor") return false;
  const vertical = dock.axis === "v";
  const [lo, hi] = vertical ? [gap.z0, gap.z1] : [gap.x0, gap.x1];
  const sides = vertical ? [gap.x0, gap.x1] : [gap.z0, gap.z1];
  const faces = dockFaces(state).filter(f => f.axis === dock.axis);
  return sides.every(at => {
    let end = lo;
    const spans = faces.filter(f => Math.abs(f.at - at) < 1).sort((a,b) => a.lo-b.lo);
    for (const span of spans) {
      if (span.lo > end + 1) break;
      end = Math.max(end, span.hi);
    }
    return hi > lo && end >= hi - 1;
  });
}

function buildDragCorridor(drag) {
  var gap = drag && drag.corridor;
  if (!corridorHasBothWalls(gap, drag?.dock)) return;
  var built = placeRoom(S, {
    preset: "corridor",
    rect: gap,
    spec: roomStampSpec(),
    dock: null,
    connect: false,
    // the gap between two rooms, by construction: nothing to overlap
    allowOverlap: true,
    detectRooms: detectRooms,
    splitWall: splitPlannerWallAt,
  });
  if (!built.ok) return built;
  var live = detectRooms();
  var opened = 0;
  built.shared.forEach(function (id) {
    const wall = wallById(id);
    if (!wall || manuallyLocked(S,"wall",wall)) return;
    if (cutOpening(S, id, connectionForWall(S, id, live))) opened++;
  });
  settleNewWalls(built.created, false); // as a stamped room: re-read, never moved
  S.dirty3D = true;
  reconcileRoomMeta();
  refreshTree();
  afterWallEdit(S,()=>flash(opened ? t("rp_placedCorridor") : t("rp_placed")));
}

/* The walls a dragged room owns outright — both ends among the corners the
   gesture is moving. They are excluded from the dock solver, which would
   otherwise find the room's own far wall and pull it onto itself. */
function roomOwnWalls(drag) {
  var mine = {};
  (drag.orig || []).forEach(function (o) { mine[o.i] = 1; });
  var ids = new Set();
  S.walls.forEach(function (w) { if (mine[w.a] && mine[w.b]) ids.add(w.id); });
  return ids;
}

/* One space, one name. Merging a bathroom into a bedroom leaves two orphaned
   metadata entries whose centroids both fall inside the room that is left, and
   the generic reconciler in geometry.js hands the survivor whichever it reaches
   first — so knocking a cupboard through into a living room could rename the
   living room "Store". The room that contributed the most floor keeps its name,
   its finish and its lock; the smaller entry is dropped rather than left
   orphaned in the save. */
function adoptMergedRoomMeta(before) {
  var ranked = before.slice().sort(function (a, b) { return (b.area || 0) - (a.area || 0); });
  /* Through roomMetaKey, not S.roomMeta[key]. Today's caller hands over keys
     from a trace taken moments earlier, so they happen to be live — but the
     day a structural edit lands between the trace and the merge, reading by
     key alone silently makes the LARGER room the one with no metadata, and the
     small room's name wins. That is exactly how the open-mode merge broke. */
  var metaKeys = ranked.map(function (o) { return roomMetaKey(S, o); });
  var winner = metaKeys.map(function (k) { return k && S.roomMeta[k]; }).find(Boolean);
  if (!winner) return;
  var merged = detectRooms().find(function (r) {
    return before.every(function (o) { return o.key !== r.key; })
      && pointInPolyR(ranked[0].cx, ranked[0].cz, r.pts);
  });
  if (!merged) return;
  before.forEach(function (o) { delete S.roomMeta[o.key]; });
  metaKeys.forEach(function (k) { if (k) delete S.roomMeta[k]; });
  winner.cx = merged.cx;
  winner.cz = merged.cz;
  S.roomMeta[merged.key] = winner;
}

/* What happens when a room is DROPPED against another one.
 *
 * The drag itself only moves corners, so a room pushed up against its
 * neighbour arrives with two walls lying exactly on top of each other: one the
 * room brought, one the neighbour already had. That is not a party wall, it is
 * a defect — the face trace finds a zero-width room between them, the 3D view
 * builds both, and there is no single wall to hang a door on. It also looks
 * completely correct on screen, which is what makes it worth an explicit pass.
 *
 * So dropping finishes the join the drag implied, in the order the topology
 * needs:
 *
 *   1. a corner that landed in the MIDDLE of somebody else's wall splits it,
 *      turning a touch into a junction;
 *   2. corners that are now in the same place become one corner;
 *   3. two walls that now run between the same pair of corners become one —
 *      the survivor keeps the openings of both, because a door the user cut
 *      into either of them is a door they still want;
 *   4. and if that leaves a shared wall with nothing through it, the rooms get
 *      the door the gesture was obviously asking for.
 *
 * A drop that touches nothing does nothing here. */
function fuseDroppedRoom(drag) {
  const result = guardWallEdit(S,()=>fuseRoomSides(drag),"ROOM_LOCKED",{force:true});
  if (result?.reason === "wall_join_finishes" && !pointerEdit(S)) flash(t(result.reason),"error");
  return result;
}

function fuseRoomSides(drag) {
  if (!drag || !drag.orig || !drag.orig.length) return null;
  /* Corners the room owns. It GROWS: splitting one of the room's own walls
     gives it a new corner, and both halves are still the room's. */
  var mineNode = new Set(drag.orig.map(function (o) { return o.i; }));
  var isMine = function (w) { return mineNode.has(w.a) && mineNode.has(w.b); };

  // 1. somebody else's wall under one of my corners
  drag.orig.forEach(function (o) { cutUnder(o.i, function (w) { return !isMine(w); }); });
  /* 2. ...and MY wall under somebody else's corner, which is the same event
     seen from the other side. Cutting only one way looks symmetrical until the
     two walls are different lengths: drop a 330 cm corridor against a 310 cm
     room and none of the corridor's corners land inside the room's wall, so
     nothing was cut, nothing welded, and the two walls stayed overlapping —
     visibly joined, structurally two walls with a sliver between them. */
  var foreign = [], used = usedNodes();
  for (var uk in used) if (!mineNode.has(Number(uk))) foreign.push(Number(uk));
  foreign.forEach(function (ni) {
    var made = cutUnder(ni, isMine);
    if (made != null) mineNode.add(made);
  });

  /* Split whichever wall passing `accept` this corner is sitting in the middle
     of, and return the corner the two halves now share. One host per corner: a
     second pass would only find the half just made. */
  function cutUnder(ni, accept) {
    var p = S.nodes[ni];
    if (!p) return null;
    for (var k = 0; k < S.walls.length; k++) {
      var w = S.walls[k];
      if (wallPhase(w) === "demolition" || !accept(w) || w.a === ni || w.b === ni) continue;
      var g = wallGeom(w), hit = wallProject(w, p.x, p.z);
      if (!g || !hit || !fin(g.L) || hit.distance > 2) continue;
      if (hit.s <= 2 || hit.s >= g.L - 2) continue;
      var cut = splitWallAt(w, hit.s);
      return fin(cut) ? cut : null;
    }
    return null;
  }
  // After splitting, every piece has its own room boundary. Welding would
  // make both rooms trace the same wall and lose the other face's owner.
  const cycles = detectRoomCycles(), sides = new Map();
  for (const w of S.walls) {
    const faces = wallRoomFaces(w,cycles);
    if (faces.length === 1) sides.set(w.id,faces[0].side);
  }
  weldCoincidentNodes();
  var fused = dedupeCoincidentWalls(sides);
  if (fused?.ok === false || !fused.length) return fused;
  S.dirty3D = true;
  reconcileRoomMeta();
  refreshTree();
  return fused;
}

/* Cut the connection through each wall the drop turned into a party wall.
 *
   Split out from the fuse, and run AFTER the dragged room has been re-keyed,
   because what the opening should BE is read off the two rooms' presets — and
   a room whose metadata key is still the pre-drop one looks, to that lookup,
   like a room with no preset at all. Doing this inside the fuse gave a corridor
   an 80 cm door instead of the passage it asks for. */
function connectFusedWalls(fused) {
  if (!fused || !fused.length) return;
  var live = detectRooms();
  var opened = 0;
  fused.forEach(function (id) {
    const wall = wallById(id);
    if (!wall || manuallyLocked(S,"wall",wall)) return;
    var made = cutOpening(S, id, connectionForWall(S, id, live));
    if (made) opened++;
  });
  if (opened) S.dirty3D = true;
  afterWallEdit(S,()=>flash(opened ? t("rp_placedDocked") : t("rp_placed")));
}

/* Two walls between the same pair of corners are one wall. The survivor is the
   older one — it is the wall the rest of the drawing already refers to, in
   dimensions, in constraints and in whatever the user has selected. Returns
   the ids of the walls that turned out to be shared. */
function dedupeCoincidentWalls(sides) {
  var byPair = {}, fused = [], dead = {};
  for (let w of S.walls) {
    var lo = Math.min(w.a, w.b), hi = Math.max(w.a, w.b), key = lo + "_" + hi;
    if (wallGeom(w).kind !== "line" || wallPhase(w) === "demolition") continue;
    var keep = byPair[key];
    if (!keep) { byPair[key] = w; continue; }
    // A protected boundary takes precedence over the older wall.
    if (manuallyLocked(S,"wall",w) && !manuallyLocked(S,"wall",keep)) {
      byPair[key] = w;
      [keep,w] = [w,keep];
    }
    const length = wallGeom(w).L, finish = fusedWallZones(keep,w,length,
      {keepSide:sides.get(keep.id),dropSide:sides.get(w.id)});
    if (!finish) {
      refuseWallEdit(S, "wall_join_finishes");
      return {ok:false, reason:"wall_join_finishes"};
    }
    if (finish.look) transferDockFinish(S,keep,finish.look);
    else if (finish.zones?.length) keep.finishZones = finish.zones;
    sides.delete(keep.id);
    dead[w.id] = {host:keep.id, reverse:w.a !== keep.a, length};
    if (fused.indexOf(keep.id) === -1) fused.push(keep.id);
  }
  if (!fused.length) return fused;
  // Check final stations against the survivor and earlier transfers before
  // changing any opening. The enclosing press owns the rollback.
  const staying = S.openings.filter(o => !dead[o.wall]);
  const moved = [];
  for (const opening of S.openings) {
    const transfer = dead[opening.wall];
    if (!transfer) continue;
    const {host, reverse, length} = transfer;
    const s = reverse ? length - opening.s : opening.s;
    if (staying.concat(moved).some(q => q.wall === host &&
        Math.abs(q.s - s) < (q.width + opening.width) / 2)) {
      refuseWallEdit(S, "room_dock_openings");
      return {ok:false, reason:"room_dock_openings"};
    }
    moved.push({opening, wall:host, s, width:opening.width, reverse});
  }
  for (const {opening, wall, s, reverse} of moved) {
    if (reverse) turnOpening(opening);
    opening.wall = wall;
    opening.s = s;
  }
  // Publish the transferred openings through the spatial project binding.
  S.openings = staying.concat(moved.map(entry=>entry.opening));
  S.walls = S.walls.filter(function (w) { return !dead[w.id]; });
  pruneCons();
  if (S.sel && S.sel.kind === "wall" && dead[S.sel.ref.id]) select(null);
  return fused;
}

function splitPlannerWallAt(state, wall, point) {
  var proj = wallProject(wall, point.x, point.z);
  if (!proj || !fin(proj.s)) return null;
  var ni = splitWallAt(wall, proj.s);
  return fin(ni) ? ni : null;
}

function commitSlabFromTo(a, b) {
  var x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  var z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  if (x1 - x0 < 40 || z1 - z0 < 40) {
    flash(tTouch("hint_tool_slabvoid"));
    return null;
  }
  pushHistory();
  var o = openingFromRect(a, b);
  if (!o) return null;
  S.dirty3D = true;
  render2D();
  refreshTree();
  select({ kind: "slabvoid", ref: o });
  return o;
}

/* Replace a sharp shared corner with a true tangent arc.  Validation happens
   before history is pushed, so an infeasible radius never creates a ghost
   undo step.  The two original wall ids survive (important for dimensions and
   schedules); only their meeting ends move to the tangent points. */
export function filletSelectedWalls(radius) {
  var walls = S.sel && S.sel.kind === "walls" ? S.sel.refs : null;
  if (!walls || walls.length !== 2) return { ok: false, reason: "selection" };
  var proposal = proposeWallFillet(S, walls[0], walls[1], radius);
  if (!proposal.ok) {
    if (proposal.reason === "locked") sayWallLocked();
    return proposal;
  }
  pushHistory();
  prepareStableAnchors();
  var result = applyWallFillet(S, walls[0], walls[1], radius, { makeId: uid });
  if (!result.ok) return result;
  captureLock(walls[0]); captureClear(walls[0]);
  captureLock(walls[1]); captureClear(walls[1]);
  captureLock(result.wall); captureClear(result.wall);
  pruneCons();
  S.dirty3D = true;
  select({ kind: "wall", ref: result.wall });
  refreshTree();
  renderWarnPanel(true);
  render2D();
  return result;
}

/* Cut back both arms by the same authored distance and bridge them with a
   straight semantic wall.  This is a wall operation, not a decorative line,
   so the diagonal participates in rooms, layers, schedules and 3D. */
export function chamferSelectedWalls(distance) {
  var walls = S.sel && S.sel.kind === "walls" ? S.sel.refs : null;
  if (!walls || walls.length !== 2) return { ok: false, reason: "selection" };
  var proposal = proposeWallChamfer(S, walls[0], walls[1], distance);
  if (!proposal.ok) {
    if (proposal.reason === "locked") sayWallLocked();
    return proposal;
  }
  pushHistory();
  prepareStableAnchors();
  var result = applyWallChamfer(S, walls[0], walls[1], distance, { makeId: uid });
  if (!result.ok) return result;
  captureLock(walls[0]); captureClear(walls[0]);
  captureLock(walls[1]); captureClear(walls[1]);
  captureLock(result.wall); captureClear(result.wall);
  pruneCons();
  S.dirty3D = true;
  select({ kind: "wall", ref: result.wall });
  refreshTree();
  renderWarnPanel(true);
  render2D();
  return result;
}

/* Collapse a generated arc/diagonal connector and extend its two original
   arms back to their current line intersection. */
export function restoreSelectedSharpCorner() {
  var connector = S.sel && S.sel.kind === "wall" ? S.sel.ref : null;
  var proposal = proposeCornerRestore(S, connector);
  if (!proposal.ok) {
    if (proposal.reason === "locked") sayWallLocked();
    return proposal;
  }
  pushHistory();
  prepareStableAnchors();
  var result = applyCornerRestore(S, connector);
  if (!result.ok) return result;
  result.arms.forEach(function (wall) { captureLock(wall); captureClear(wall); });
  pruneCons();
  S.dirty3D = true;
  select({ kind: "node", ref: result.jointNode });
  refreshTree();
  renderWarnPanel(true);
  render2D();
  return result;
}

/* Parametric edit/convert for a generated corner connector. */
export function updateSelectedCornerTreatment(type, value) {
  var connector = S.sel && S.sel.kind === "wall" ? S.sel.ref : null;
  var proposal = proposeCornerTreatmentUpdate(S, connector, type, value);
  if (!proposal.ok) {
    if (proposal.reason === "locked") sayWallLocked();
    return proposal;
  }
  pushHistory();
  prepareStableAnchors();
  var result = applyCornerTreatmentUpdate(S, connector, type, value);
  if (!result.ok) return result;
  result.arms.forEach(function (wall) { captureLock(wall); captureClear(wall); });
  captureLock(result.wall); captureClear(result.wall);
  pruneCons();
  S.dirty3D = true;
  select({ kind: "wall", ref: result.wall });
  refreshTree();
  renderWarnPanel(true);
  render2D();
  return result;
}

/* Three-point circular wall: start, a point on the desired arc, then end.
   Endpoints participate in the normal topology/splitting model; the through
   point is geometric control only. */
export function arcWallPoint(p) {
  return guardedWallTool(()=>arcWallPointEdit(p), true);
}

function arcWallPointEdit(p) {
  if (!canEditPlan() || !validateDraftTargets(() => flash(t("draft_removed"), "error"))) return null;
  if (!p || !fin(p.x) || !fin(p.z)) return null;
  var draft = S.arcDraft;
  if (!draft) {
    p = resolveLanding(p, true);
    if (p.blockedOpening != null || p.missing) {
      refuseWallEdit(S,"wall_end_in_opening");
      return {ok:false,reason:"OPENING_BLOCKED"};
    }
    // Keep the first point detached until a complete arc can be committed.
    // Cancelling or switching views must not leave a node or split a host.
    S.arcDraft = { startNode: p.node ?? null, startPoint: p.node == null ? draftLanding(p) : null, through: null };
    S.previewPt = { x: p.x, z: p.z };
    render2D();
    return null;
  }
  if (!draft.through) {
    draft.through = { x: p.x, z: p.z };
    S.previewPt = { x: p.x, z: p.z };
    render2D();
    return null;
  }
  p = resolveLanding(p, true);
  if (p.blockedOpening != null || p.missing) {
    refuseWallEdit(S,"wall_end_in_opening");
    return {ok:false,reason:"OPENING_BLOCKED"};
  }
  const start = S.nodes[draft.startNode] || draft.startPoint;
  const first = draft.startNode == null ? resolveLanding({...start,wall:wallById(start.wallId)}) : null;
  const arc = makeArcFromThreePoints(start,draft.through,p.anchor || p);
  if (!arc) { flash(t("f_placeFail"), "error"); return null; }
  pushHistory();
  const startClearance = landingClearance(first), endClearance = landingClearance(p);
  const startNode = draft.startNode ?? getOrMakeNode(first,p);
  p = resolveAfterSplit(p);
  if (p.blockedOpening != null) {
    refuseWallEdit(S,"wall_end_in_opening");
    return {ok:false,reason:"OPENING_BLOCKED"};
  }
  const endNode = getOrMakeNode(p);
  if (endNode === startNode) return {ok:false,reason:"ZERO_LENGTH_WALL"};
  const made = applyWallDrawDefaults({
    id: uid(), a: startNode, b: endNode, thickness: WALL_T, height: WALL_H,
    geometry: { type: "arc", bulge: arc.bulge },
  });
  if (blockedWallBody(made,startClearance,endClearance)) return {ok:false,reason:"OPENING_BLOCKED"};
  S.walls.push(made);
  captureLock(made); captureClear(made);
  const run = [made.id];
  splitCrossedByNewWall(made,run);
  settleNewWalls(run, false);
  S.arcDraft = { startNode: endNode, through: null };
  S.previewPt = { x: S.nodes[endNode].x, z: S.nodes[endNode].z };
  S.dirty3D = true;
  captureLock(made);
  render2D(); refreshTree();
  return made;
}

/* Place the next wall point at an exact length + absolute angle from the
   corner being drawn from. Degrees follow the inspector's ANGLE field —
   atan2(dz,dx), 0 = east, -90 = up the plan — so a length/angle pair typed
   here and the same pair read back off a selected wall are the same numbers. */
export function wallPointPolar(len, angDeg) {
  if (!S.drawing || S.drawFrom == null) return null;
  if (!validateDraftTargets(key => flash(t(key), "error"))) return null;
  var a = (S.drawLanding || S.nodes[S.drawFrom]);
  if (!a || !fin(len) || len <= 0) return null;
  var r = (angDeg * Math.PI) / 180;
  /* A typed length is an INTERIOR measurement like every other length in the
     editor, so the corner this wall grows out of is added back before the far
     end is placed — type 300 next to a 10 cm wall and the finished wall reads
     300 inside, not 295. */
  var run = wallRunForLength(S.drawFrom, len, r);
  return wallPoint({
    typedLength:len,
    x: a.x + Math.cos(r) * run,
    z: a.z + Math.sin(r) * run,
    node: null,
    wall: null,
  });
}

/* The rectangle / slab-void tools' second corner from a typed width and depth
   (js/cad_hud.js). Same outcome as the second click: commit, then back to
   select. Signs pick the quadrant the rubber band was pointing into. */
export function rectPointTyped(w, d, inside, accepted) {
  if (!S.rectDraft || (S.tool !== "rect" && S.tool !== "slabvoid")) return null;
  if (!fin(w) || !fin(d) || !w || !d) return null;
  var a = S.rectDraft;
  if (S.tool === "rect" && !inside) {
    const defaults = resolveWallDrawDefaults();
    const border = defaults.thickness + 2 * wallLocationOffset(defaults, S);
    inside = {width: Math.abs(w) - border, depth: Math.abs(d) - border};
  }
  var to = { x: a.x + w, z: a.z + d };
  var made = S.tool === "rect" ? commitRectFromTo(a, to, {inside, accepted}) : commitSlabFromTo(a, to);
  if (made?.adjustment) return made;
  if (!made) return null;
  setTool("select");
  S.rectDraft = null;
  S.previewPt = null;
  render2D();
  return made;
}

// smallest signed angular difference a-b, wrapped to [-π,π]
function angDelta(a, b) {
  var d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export {
  adoptMergedRoomMeta, angDelta, buildDragCorridor, commitSlabFromTo,
  connectFusedWalls, fuseDroppedRoom, pickRoomEdge, rehomeDraggedRoom,
  roomEdgeLimit, roomOwnWalls,
};
