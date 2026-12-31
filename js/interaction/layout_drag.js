/* The planner's smart auto-layout and drag proxy, split out of
   js/interaction.js. It shares the editor's state through live imports from
   ../interaction.js. */
import { wallHeights } from "../wall_curves.js";
import { wallPhase } from "../wall_types.js";
import { executeCommand, openingPlaceCommand, roomCreateCommand } from "../commands/index.js";
import { canWeld, captureClear, captureLock, settleNewWalls } from "../constraint_engine.js";
import { detectRoomCycles, detectRooms, itemsInRoom, roomByKey, usedNodes, wallById, wallGeom } from "../geometry.js";
import { commitPending, pushHistory } from "../history.js";
import { t } from "../i18n.js";
import { itemVSpan } from "../furniture_api.js";
import { alignItem, flashSnap } from "../interaction/hit_test.js";
import { snapMul } from "../interaction/wall_snap.js";
import { wallPlaneDrag, wallPlaneDrop } from "../interaction/wall_plane_drag.js";
import "../interaction/wall_plane_guides.js";
import "../distance_edit.js";
import { settleKept } from "../item_keep_edit.js";
import { canTranslateAssembly, fitsSurfacePose, stackDropElevation } from "../item_surface_limits.js";
import { setTool } from "../interaction/mep_tools.js";
import { agentCommandEnvironment, applyRemove, currentPlacementScene, guardedWallTool, sayWallLocked, startNodeConPick } from "../interaction/wall_edit.js";
import { holdToWall } from "../item_align.js";
import { applyAutoFace, markManualRot, orientMode, wallSnapSegments } from "../item_orient.js";
import { noteDragStop } from "../drag_stop.js";
import { prepareWallDrag, resolveItemDrag } from "../item_wall_snap.js";
import { groupLead, groupProxy } from "../group_frame.js";
import { generateLayouts, applyLayout } from "../layouts.js";
import { linkFurnishedSets } from "../layout_analysis.js";
import { canDrag } from "../layers.js";
import { releaseIfMoved } from "../markers.js";
import { detachNodesFromWalls } from "../mep.js";
import { placementBatchFitsScene, requiresTabletop } from "../placement_resolver.js";
import { dropPoint, render2D } from "../plan2d.js";
import { inputIs3D, plannerInputView } from "../planner_input.js";
import { attach as stackAttach, carryChildren, descendantsOf, detach as stackDetach, findSupport, hostOf, inLockedStack, releaseLockedRiders, reseat as stackReseat, rotateWith, topOf, wouldCycle } from "../stack.js";
import { S as wallState } from "../wall_context.js";
import { validateDraftTargets, canEditPlan, S, touchItem3D, uid } from "../state.js";
import { renderWarnPanel } from "../ui_warn.js";
import { fillProps, flash, refreshTree, select, syncStairVoids } from "../ui.js";
import { refLocked } from "../user_layers.js";
import { addAxisDistance, addDistance, addEqualAngle, addFixed, anchorNode, angleSectorAtNode, mergeAnchorNodes, nodeAnchor, pinnedNodes, pruneCons, removeCon, conIssues, wallCons } from "../wall_constraints.js";
import { applyWallPlan, settleRelation } from "../ui/wall_edit_actions.js";
import { resolveWallDrawDefaults } from "../wall_draw.js";
import {
  dropDragProxy, proxyNodes,
} from "../interaction.js";

export function autoArrangeAll() {
  var rooms = detectRooms();
  if (!rooms.length) {
    flash(t("f_needRoom"));
    return;
  }
  const alternative = generateLayouts().find(option => option.id !== "original");
  if (!alternative) return flash(t("layout_failure_no-fit"));
  pushHistory();
  applyLayout(alternative);
  select(null);
  S.dirty3D = true;
  render2D();
  refreshTree();
  flash(t("f_arranged"));
}

/* Repoint every wall that used `from` at `keep`, then drop any wall that has
   collapsed to zero length. Two corners at the same coordinates are NOT
   connected — detectRooms walks node indices, so a shape closed by a coincident
   pair reads as open and yields no room at all. */
export function weldNodes(keep, from) {
  const S = wallState;
  if (keep === from) return;
  mergeAnchorNodes(keep, from);
  S.walls.forEach(function (w) {
    if (w.a === from) w.a = keep;
    if (w.b === from) w.b = keep;
  });
  var dead = {};
  S.walls.forEach(function (w) {
    if (w.a === w.b) dead[w.id] = 1;
  });
  if (Object.keys(dead).length) {
    detachNodesFromWalls(dead);
    S.walls = S.walls.filter(function (w) {
      return !dead[w.id];
    });
    S.openings = S.openings.filter(function (o) {
      return !dead[o.wall];
    });
  }
}
function weldAt(ni) {
  var n = S.nodes[ni];
  if (!n) return;
  for (var k = 0; k < S.nodes.length; k++) {
    if (k === ni) continue;
    var m = S.nodes[k];
    if (m && Math.abs(m.x - n.x) < 2 && Math.abs(m.z - n.z) < 2 && canWeld(ni, k))
      weldNodes(ni, k);
  }
}
/* Merge every pair of corners sitting on top of each other. Dragging a corner
   onto another used to copy its coordinates and stop there, leaving a shape
   that looked closed but detected zero rooms; nothing outside openWall() ever
   welded. Runs after an edit settles, from normalizeStructure(). */
export function weldCoincidentNodes() {
  var idx = Object.keys(usedNodes()).map(Number), grid = new Map();
  // weldNodes rewires walls and anchors, but leaves node coordinates in place.
  var cells = idx.map(function (ni, i) {
    var n = S.nodes[ni];
    if (!n) return null;
    var x = Math.floor(n.x / 2), z = Math.floor(n.z / 2);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    var key = x + "," + z;
    if (!grid.has(key)) grid.set(key, { x, z, members: [] });
    var cell = grid.get(key);
    cell.members.push(i);
    return cell;
  });
  cells.forEach(function (cell, i) {
    if (!cell) return;
    // Merge the nine sorted lists once per occupied cell. canWeld reads
    // the wall topology left by earlier pairs, so traversal order matters.
    if (!cell.nearby) {
      var nearby = [];
      for (var x of new Set([cell.x - 1, cell.x, cell.x + 1])) {
        for (var z of new Set([cell.z - 1, cell.z, cell.z + 1])) {
          var other = grid.get(x + "," + z);
          if (other) for (var member of other.members) nearby.push(member);
        }
      }
      cell.nearby = nearby.sort(function (a, b) { return a - b; });
      cell.start = 0;
    }
    var a = S.nodes[idx[i]];
    while (cell.start < cell.nearby.length && cell.nearby[cell.start] <= i) cell.start++;
    for (var k = cell.start; k < cell.nearby.length; k++) {
      var j = cell.nearby[k];
      var b = S.nodes[idx[j]];
      /* The 2 cm gate is wider than the constraint engine's idea of "the same
         point", so an automatic weld could quietly drag a locked wall's end up
         to 2 cm and undo a joint the engine had just released. canWeld refuses
         exactly those; coincident corners (the normal case) still merge. */
      if (
        Math.abs(a.x - b.x) < 2 && Math.abs(a.z - b.z) < 2 &&
        canWeld(idx[i], idx[j])
      )
        weldNodes(idx[i], idx[j]);
    }
  });
}

function ownedNodeAnchor(ni) {
  var w = S.walls.find(function (q) { return q.a === ni || q.b === ni; });
  return nodeAnchor(ni, w && w.id, w ? (w.a === ni ? "a" : "b") : null);
}

/* Contextual relations for two explicitly selected corners. The order is
   meaningful: the first is the held reference, the second is driven. */
/* Pin the selected corner (or every corner of a multi-selection). Its own
   entry point because a pin is the one relation that needs exactly ONE piece
   of geometry — every other verb here is about a pair. */
export function togglePinSelected() {
  var nodes = S.sel && S.sel.kind === "nodes" ? S.sel.refs.slice()
    : S.sel && S.sel.kind === "node" ? [S.sel.ref] : [];
  if (!nodes.length) return false;
  pushHistory();
  var pins = pinnedNodes(), removed = 0, added = 0;
  nodes.forEach(function (ni) {
    if (pins[ni]) {
      // already pinned: the button is a toggle, so unpin it
      wallCons()
        .filter(function (c) { return c.type === "fixed" && anchorNode(c.a) === ni; })
        .forEach(function (c) { removeCon(c.id); removed++; });
    } else if (addFixed(ownedNodeAnchor(ni))) added++;
  });
  var pinResult = { unresolved: conIssues().length };
  S.dirty3D = true;
  fillProps();
  render2D();
  refreshTree();
  renderWarnPanel(true);
  flash(pinResult.unresolved
    ? t("wc_unresolved", { n: pinResult.unresolved })
    : added ? t("f_pinned", { n: added }) : t("f_unpinned", { n: removed }),
  pinResult.unresolved ? "error" : undefined);
  return true;
}

export function applyNodePairRelation(type) {
  if (!S.sel || S.sel.kind !== "nodes" || S.sel.refs.length !== 2) return false;
  var keep = S.sel.refs[0], drive = S.sel.refs[1], A = S.nodes[keep], B = S.nodes[drive];
  if (!A || !B || keep === drive) return false;
  if (type === "join") {
    var active = S.walls.filter(function (w) { return w.a === drive || w.b === drive; });
    var ids = active.map(function (w) { return w.id; });
    if (!canWeld(keep, drive, ids)) {
      flash(t("fl_join_blocked"), "error");
      return false;
    }
    pushHistory();
    B.x = A.x; B.z = A.z;
    weldNodes(keep, drive);
    active.forEach(function (w) { captureLock(w); captureClear(w); });
    var joinResult = { unresolved: conIssues().length };
    select({ kind: "node", ref: keep });
    S.dirty3D = true;
    render2D();
    refreshTree();
    renderWarnPanel(true);
    flash(joinResult.unresolved
      ? t("wc_unresolved", { n: joinResult.unresolved })
      : "Corners joined", joinResult.unresolved ? "error" : "success");
    return true;
  }
  /* Symmetry needs a third piece of geometry, so it arms a pick instead of
     completing here — the mirror line is a wall the user clicks next. */
  if (type === "symmetric" || type === "symmetricPerp") {
    startNodeConPick(type, [keep, drive]);
    flash(t("wc_pick_symmetric"));
    return true;
  }
  if (type === "alignX" || type === "alignZ" || type === "coincident") {
    return applyWallPlan({ corner: { type, keep, drive } }, { mode: "whole" }).ok;
  }
  pushHistory();
  var a = ownedNodeAnchor(keep), b = ownedNodeAnchor(drive), made = null;
  if (type === "distance") made = addDistance(a, b, null, "a");
  else if (type === "axisDistX" || type === "axisDistZ") made = addAxisDistance(type, a, b);
  else if (type === "equalAngle") {
    function selectedSector(ni) {
      var picked = S.nodePairAngles && S.nodePairAngles[ni];
      return picked ? angleSectorAtNode(ni, picked.w1, picked.w2) : angleSectorAtNode(ni);
    }
    made = addEqualAngle(selectedSector(keep), selectedSector(drive));
    /* A reference equal-angle is the "compare these two corners" verb: it
       measures both sectors and their difference without straightening
       anything. Same relation, no say in the geometry. */
    if (made && S.nodePairReport) made.report = true;
  }
  if (!made) {
    flash(t("fl_rel_corners"), "error");
    return false;
  }
  var relationResult = made.report ? { unresolved: 0 } : settleRelation(made.id);
  S.dirty3D = true;
  fillProps();
  render2D();
  refreshTree();
  renderWarnPanel(true);
  if (relationResult.unresolved) {
    flash(t("wc_unresolved", { n: relationResult.unresolved }), "error");
    return true;
  }
  flash(type === "equalAngle" ? "Angles made equal" : "Relation added", "success");
  return true;
}
/* The inspector uses the same single-host command as pointer placement. A
   selected wall is already an unambiguous target; nearby coincident walls are
   never inferred or modified as a side effect. */
export function placeOpeningOnSelected(type, opts) {
  if (!S.sel || S.sel.kind !== "wall") return null;
  type = type === "door" || type === "window" || type === "passage" ? type : "passage";
  var w = S.sel.ref, options = opts || {}, gm = wallGeom(w);
  var params = { wallId: w.id, type: type, s: options.s != null ? Number(options.s) : gm.L / 2 };
  ["width", "height", "sill"].forEach(function (key) { if (options[key] != null) params[key] = Number(options[key]); });
  var result = executeCommand(openingPlaceCommand, params, agentCommandEnvironment(), {
    label: t("f_openingPlaced", { name: t(type) }),
    presentation: { selectCreated: true },
  });
  if (result.reason === "HOST_WALL_LOCKED") return sayWallLocked();
  if (!result.ok || !result.created.length) return null;
  var made = S.openings.find(function (opening) { return opening.id === result.created[0].id; });
  if (!made) return null;
  S.segPreview = null;
  return made;
}

import { afterWallEdit } from "../wall_protection.js";

export function openWall() {
  if (!S.sel || S.sel.kind !== "wall") return;
  return guardedWallTool(openSelectedWall);
}

function openSelectedWall() {
  var w = S.sel.ref;
  pushHistory();
  weldAt(w.a);
  weldAt(w.b);
  var A = w.a,
    B = w.b,
    ids = {};
  S.walls.forEach(function (x) {
    if ((x.a === A && x.b === B) || (x.a === B && x.b === A)) ids[x.id] = 1;
  });
  var n = Object.keys(ids).length;
  detachNodesFromWalls(ids);
  S.walls = S.walls.filter(function (x) {
    return !ids[x.id];
  });
  S.openings = S.openings.filter(function (o) {
    return !ids[o.wall];
  });
  pruneCons(); // a dimension to a wall that is gone is worse than no dimension
  select(null);
  S.dirty3D = true;
  render2D();
  refreshTree(); // removing walls merges rooms — resync the tree + room metadata
  afterWallEdit(S,()=>flash(t("f_wallOpened", { n: n })));
}
export function addSpace(w, d, label, isCorridor) {
  var dp = dropPoint(); // never NaN, even with the plan pane hidden
  var cx = Math.round(dp.x / 10) * 10,
    cz = Math.round(dp.z / 10) * 10;
  var defaults = resolveWallDrawDefaults();
  var result = executeCommand(roomCreateCommand, {
    from: { x: cx - w / 2, z: cz - d / 2 }, to: { x: cx + w / 2, z: cz + d / 2 },
    type: defaults.typeId, kind: defaults.kind, loc: defaults.loc, dimSide: defaults.dimSide,
    ...wallHeights(defaults), thickness: defaults.thickness, datum: defaults.datum, phase: defaults.phase,
    layersReversed: defaults.layersReversed,
    name: label, isCorridor: !!isCorridor,
  }, agentCommandEnvironment(), { label: t("f_added", { label: label }) });
  if (!result.ok) { flash(t("f_placeFail"), "error"); return; }
  var made = result.created.filter(function (entry) { return entry.kind === "wall"; })
    .map(function (entry) { return entry.id; });
  settleNewWalls(made, false); // each side states what it measures; nothing old moves
  var key = made.slice().sort(function (a, b) { return a - b; }).join(",");
  setTool("select");
  select({ kind: "room", ref: key });
  render2D();
  flash(t("f_added", { label: label }));
}
// open a manual segment in the selected wall: a passage of given width/height centered at `s` (cm along wall).
// also cuts any wall coincident at that point (the adjacent room's matching wall) so both open.
export function openSegment(s, width, height) {
  var made = placeOpeningOnSelected("passage", { s: s, width: width, height: height, sill: 0 });
  if (made) flash(t("f_segOpened", { w: Math.round(made.width), h: Math.round(made.height) }));
}
/* Delete a whole room: its unlocked items, the walls that bound it alone, and their
   openings. A wall shared with a neighbouring room is kept — it still bounds
   that room — so deleting one of two rooms leaves the survivor intact and the
   party wall standing. Undoable like every other structural edit. */
export function deleteRoom(key) {
  return guardedWallTool(()=>removeRoom(key));
}

function removeRoom(key) {
  if (!canEditPlan()) return false;
  var r = roomByKey(key);
  if (!r) return false;
  if (S.roomMeta[key] && S.roomMeta[key].locked) {
    flash(t("f_roomLockedDel"), "error");
    return false;
  }
  pushHistory();
  var shared = {};
  detectRoomCycles().forEach(function (o) {
    if (o.key === key) return;
    o.key.split(",").forEach(function (id) {
      shared[id] = 1;
    });
  });
  var kill = {};
  key.split(",").forEach(function (id) {
    if (!shared[id] && wallPhase(wallById(Number(id))) !== "demolition") kill[id] = 1;
  });
  var dead = itemsInRoom(r).filter(it => !refLocked(it));
  if (dead.length) applyRemove({ kind: "items", refs: dead });
  detachNodesFromWalls(kill);
  S.walls = S.walls.filter(function (w) {
    return !kill[w.id];
  });
  S.openings = S.openings.filter(function (o) {
    return !kill[o.wall];
  });
  pruneCons();
  validateDraftTargets();
  delete S.roomMeta[key];
  var selGone =
    S.sel &&
    ((S.sel.kind === "room" && S.sel.ref === key) ||
      (S.sel.kind === "item" && dead.indexOf(S.sel.ref) !== -1) ||
      (S.sel.kind === "items" &&
        S.sel.refs.some(function (it) {
          return dead.indexOf(it) !== -1;
        })) ||
      (S.sel.kind === "wall" && kill[S.sel.ref.id]) ||
      (S.sel.kind === "opening" && kill[S.sel.ref.wall]));
  if (selGone) select(null);
  S.dirty3D = true;
  refreshTree();
  render2D();
  afterWallEdit(S,()=>flash(t("f_roomDeleted", { n: dead.length })));
  return true;
}

export function rotateRoom(deg) {
  return guardedWallTool(()=>rotateRoomEdit(deg));
}

function rotateRoomEdit(deg) {
  if (!S.sel || S.sel.kind !== "room" || !normalizedRotation(deg)) return;
  var r = roomByKey(S.sel.ref);
  if (!r || !canDrag(S.sel)) return;
  const rotating = new Set(r.nidx);
  if (detectRooms().some(room => S.roomMeta[room.key]?.locked && room.nidx.some(i => rotating.has(i)))) return;
  var items = itemsInRoom(r).filter(it => !inLockedStack(it));
  pushHistory();
  releaseLockedRiders(items);
  var a = (deg * Math.PI) / 180,
    ca = Math.cos(a),
    sa = Math.sin(a),
    cx = r.cx,
    cz = r.cz,
    seen = {};
  r.nidx.forEach(function (i) {
    if (seen[i]) return;
    seen[i] = 1;
    var n = S.nodes[i],
      dx = n.x - cx,
      dz = n.z - cz;
    n.x = Math.round((cx + dx * ca - dz * sa) * 10) / 10;
    n.z = Math.round((cz + dx * sa + dz * ca) * 10) / 10;
  });
  // items in the room rotate with it (position about the room center + own heading)
  items.forEach(function (it) {
    var dx = it.x - cx,
      dz = it.z - cz;
    it.x = Math.round((cx + dx * ca - dz * sa) * 10) / 10;
    it.z = Math.round((cz + dx * sa + dz * ca) * 10) / 10;
    it.rot = (((it.rot || 0) + deg) % 360 + 360) % 360;
    if (it.type === "stairs") syncStairVoids(it);
  });
  S.dirty3D = true;
  fillProps();
  render2D();
}

/* Did this frame move a corner the proxy never lifted? `before` is the
   snapshotNodes() array the corner drags already take for enforceLocks, so this
   costs one comparison pass over the corners and no extra snapshot. A change in
   the node array's own length is a topology commit (a split or a weld) and is
   treated as a miss without looking further. */
function auditDragProxy(before) {
  if (!proxyNodes || !before) return;
  if (S.nodes.length !== before.length) return void dropDragProxy();
  for (var i = 0; i < S.nodes.length; i++) {
    if (proxyNodes.indexOf(i) !== -1) continue;
    var b = before[i], n = S.nodes[i];
    if (!b !== !n) return void dropDragProxy();
    if (b && n && (b.x !== n.x || b.z !== n.z)) return void dropDragProxy();
  }
}

function normalizedRotation(value) {
  return ((Number(value) || 0) % 360 + 360) % 360;
}

function supportChanges(it, host) {
  return host ? it.on !== host.id || it.elev !== topOf(host) : it.on != null;
}

/* Apply an already-resolved translation. This is deliberately below every
   pointer/model intent resolver: it never grids, aligns, auto-faces or reads
   viewport/modifier state. Drag calls it once per frame; a prepared command
   calls it once inside its existing history transaction. */
function applyResolvedItemTranslation(it, x, z, options) {
  options = options || {};
  var oldX = Number(it.x), oldZ = Number(it.z), changed = [it];
  it.x = Number(x);
  it.z = Number(z);
  var host = null;
  if (options.resolveSupport !== false) {
    var oldOn = it.on, oldElev = it.elev;
    host = options.supportHost === undefined
      ? findSupport(it, it.x, it.z, options.released) : options.supportHost;
    if (host) stackAttach(it, host);
    else if (it.on != null) stackDetach(it);
    if (!host && options.bottom != null && itemVSpan(it).lo !== options.bottom) it.elev = options.bottom;
    /* Changing this item's own elevation changes the top inherited by every
       rider above it. Translation alone cannot repair that vertical chain. */
    stackReseat(it);
    if (oldOn !== it.on || oldElev !== it.elev) {
      descendantsOf(it, new Set([it]), []).forEach(function(child) {
        if (changed.indexOf(child) === -1) changed.push(child);
        if (options.touch3D) touchItem3D(child, "move");
      });
    }
    if (options.trackDragState) S.stackHost = host || null;
  }
  var moved = new Set(options.excludedItems || []); moved.add(it);
  carryChildren(it, it.x - oldX, it.z - oldZ, moved).forEach(function(child) {
    changed.push(child);
    if (options.touch3D) touchItem3D(child, "move");
  });
  if (options.touch3D) touchItem3D(it, "move");
  return changed;
}

/* Drop-time domain effects, shared by 2D/3D gestures and command commits.
   Absence of holdWallId means PRESERVE an existing hold; raw coordinates must
   never invent or silently release one. */
function finalizeItemPlacement(it, options) {
  options = options || {};
  if (!it) return;
  // dropped snapped onto a free wall point: held by it (wall_plane_drag.js)
  wallPlaneDrop(it);
  if (options.releaseMarker !== false) releaseIfMoved(it);
  if (options.holdWallId != null) {
    var wall = wallById(options.holdWallId);
    if (wall && !it.locked) holdToWall(it, wall, 0);
  }
  if (options.markRotationUser) markManualRot(it);
  if (!options.deferKeeps) settleKept(it);
}

/* One-shot exact-pose commit used by planner commands. Resolution has already
   happened, so re-running moveItemTo here would incorrectly apply zoom-aware
   snapping and drag-only auto-facing a second time. */
function commitItemPlacement(it, placement, env) {
  placement = placement || {};
  // The same gate the command validated with, so an AI proposal (exempt from
  // the work-set rule) commits exactly what it previewed.
  var allowed = env && env.services && typeof env.services.canPlaceItem === "function"
    ? env.services.canPlaceItem(it) : canDrag({ kind: "item", ref: it });
  if (!it || refLocked(it) || !allowed)
    return { ok: false, reason: refLocked(it) ? "ITEM_LOCKED" : "PERMISSION_DENIED" };
  var oldRot = normalizedRotation(it.rot);
  var nextRot = placement.rotationSpecified ? normalizedRotation(placement.rotation) : oldRot;
  var delta = nextRot - oldRot;
  if (Number(placement.x) === Number(it.x) && Number(placement.z) === Number(it.z) && !delta &&
      (placement.elev == null || placement.elev === it.elev)) {
    if (placement.holdWallId != null) {
      var wall = wallById(placement.holdWallId);
      if (wall) holdToWall(it, wall, 0);
    }
    if (placement.rotationSpecified && placement.markRotationUser) markManualRot(it);
    return { ok: true, changedIds: [it.id] };
  }
  var released = env?.placementReleasedRiders || new Set();
  var changed = [it, ...releaseLockedRiders(it, released)];
  env?.placementMovedItems?.add(it);
  if (placement.rotationSpecified) {
    it.rot = nextRot;
    var spun = new Set(env && env.placementBatchItems || []); spun.add(it);
    rotateWith(it, delta, spun).forEach(function(child) { changed.push(child); });
  }
  applyResolvedItemTranslation(it, placement.x, placement.z, {
    resolveSupport: !(env && env.placementBatchItems),
    excludedItems: env && env.placementBatchItems,
    released: released,
  }).forEach(function(entry) {
    if (changed.indexOf(entry) === -1) changed.push(entry);
  });
  if (Number.isFinite(placement.elev) && it.on == null) {
    it.elev = placement.elev;
    stackReseat(it);
    for (const child of descendantsOf(it, new Set([it]), [])) if (!changed.includes(child)) changed.push(child);
  }
  finalizeItemPlacement(it, {
    releaseMarker: true,
    holdWallId: placement.holdWallId,
    markRotationUser: placement.rotationSpecified && placement.markRotationUser,
  });
  syncStairVoids(it);
  return { ok: true, changedIds: changed.map(function(entry) { return entry.id; }) };
}

function beforePlacementCommandBatch(entries, env) {
  var items = new Set(), ids = new Set();
  (entries || []).forEach(function(entry) {
    if (!entry || entry.commandId !== "item.move") return;
    var id = entry.plan && entry.plan.params && entry.plan.params.itemId;
    if (ids.has(String(id))) return;
    ids.add(String(id));
    var item = (S.items || []).find(function(candidate) { return String(candidate.id) === String(id); });
    if (item) items.add(item);
  });
  var moveCount = (entries || []).filter(function(entry) { return entry && entry.commandId === "item.move"; }).length;
  if (ids.size !== moveCount) return { ok: false, reason: "AMBIGUOUS_ITEM_TARGET" };
  var semantic = (entries || []).filter(function(entry) {
    return entry && entry.commandId === "item.move" && entry.plan && entry.plan.params && entry.plan.params.placementGuard;
  }).map(function(entry) {
    var params = entry.plan.params;
    return { itemId: params.itemId, x: params.to.x, z: params.to.z,
      rot: params.rotationSpecified ? params.rotation : null };
  });
  if (semantic.length && !placementBatchFitsScene(currentPlacementScene(), semantic))
    return { ok: false, reason: "PLACEMENT_GEOMETRY_CHANGED" };
  env.placementBatchItems = items.size ? items : null;
  env.placementMovedItems = new Set();
  env.placementReleasedRiders = new Set();
  env.newItemCommands = entries.flatMap((entry, index) => entry.commandId === "item.place" ? [index] : []);
  env.furnishBatchStart = entries?.length > 1 && entries.every(e => e.commandId === "item.place") ? S.items.length : null;
  return { ok: true };
}

function afterPlacementCommandBatch(_entries, env) {
  if (env.furnishBatchStart != null) {
    const fresh = S.items.slice(env.furnishBatchStart), rooms = detectRooms();
    if (!rooms.length) linkFurnishedSets(fresh, uid);
    else for (const room of rooms) {
      const members = new Set(itemsInRoom(room));
      linkFurnishedSets(fresh.filter(item => members.has(item)), uid);
    }
  }
  var items = env.placementMovedItems;
  if (!items) return { ok: true };
  var changed = [];
  items.forEach(function(item) {
    var oldOn = item.on, oldElev = item.elev;
    var host = findSupport(item, item.x, item.z, env.placementReleasedRiders);
    if (supportChanges(item, host)) {
      for (const rider of releaseLockedRiders(item, env.placementReleasedRiders)) {
        changed.push({ kind: "item", id: rider.id });
      }
    }
    if (host) stackAttach(item, host);
    else if (item.on != null) stackDetach(item);
    stackReseat(item);
    changed.push({ kind: "item", id: item.id });
    if (oldOn !== item.on || oldElev !== item.elev) {
      descendantsOf(item, new Set([item]), []).forEach(function(child) {
        changed.push({ kind: "item", id: child.id });
      });
    }
  });
  return { ok: true, changed: changed };
}

function cleanupPlacementCommandBatch(_entries, env) {
  env.placementBatchItems = null;
  env.placementMovedItems = null;
  env.placementReleasedRiders = null;
  env.newItemCommands = null;
  env.furnishBatchStart = null;
}

function validatePlacementRelations(summary, env) {
  // These hooks belong to programmatic planner proposals. Check the actual
  // final pose after automatic facing and every move in the same transaction.
  if (env?.newItemCommands?.length) {
    const scene = currentPlacementScene();
    const placements = [];
    for (const index of env.newItemCommands) {
      const id = summary.results[index].created[0].id;
      const item = scene.items.find(it => it.id === id);
      if (!item || (requiresTabletop(item.type) && item.on == null)) return { ok: false, reason: "INVALID_ITEM_POSITION" };
      placements.push({ itemId: id, x: item.x, z: item.z, rot: item.rot });
    }
    if (!placementBatchFitsScene(scene, placements)) return { ok: false, reason: "INVALID_ITEM_POSITION" };
  }
  var changedIds = new Set((summary.changed || []).filter(function(entry) {
    return entry && entry.kind === "item";
  }).map(function(entry) { return String(entry.id); }));
  if (!changedIds.size) return { ok: true };
  var markerOwners = new Set();
  for (var i = 0; i < S.items.length; i++) {
    var item = S.items[i];
    if (!changedIds.has(String(item.id))) continue;
    if (!Number.isFinite(Number(item.x)) || !Number.isFinite(Number(item.z)) ||
        !Number.isFinite(Number(item.rot || 0))) return { ok: false, reason: "POST_VALIDATION_FAILED" };
    if (!fitsSurfacePose(item)) return { ok: false, reason: "INVALID_ITEM_POSITION" };
    if (item.on != null) {
      var host = hostOf(item);
      if (!host || wouldCycle(item, host) || !Number.isFinite(Number(item.elev)) ||
          Math.abs(Number(item.elev) - Number(topOf(host))) > 1e-6)
        return { ok: false, reason: "POST_VALIDATION_FAILED" };
    }
    if (item.hold && !wallById(item.hold.wall)) return { ok: false, reason: "POST_VALIDATION_FAILED" };
  }
  (S.markers || []).forEach(function(marker) {
    if (!marker || marker.itemId == null || !changedIds.has(String(marker.itemId))) return;
    var key = String(marker.itemId);
    if (markerOwners.has(key)) markerOwners.add("duplicate:" + key);
    else markerOwners.add(key);
  });
  if (Array.from(markerOwners).some(function(key) { return key.indexOf("duplicate:") === 0; }))
    return { ok: false, reason: "POST_VALIDATION_FAILED" };
  return { ok: true };
}

/* The wall this drag went flush to last frame (resolveItemDrag's hysteresis).
   Read only while S.itemSnapWall still names it, so it dies with the drag:
   endAction / the 3D edit clear S.itemSnapWall when a gesture ends. */
var wallSnapMemo = null;
function wallSnapPrev(it) {
  var m = wallSnapMemo;
  return m && S.itemSnapWall != null && m.id === it.id && String(m.wallId) === String(S.itemSnapWall) ? m : null;
}
/* The wall face under the cursor in the 3D pane (planner_3d.js puts it on the
   input view during an item drag as `drag.aim`); absent in 2D or before the
   3D side provides it. */
function dragAim() {
  if (!inputIs3D()) return null;
  var v = plannerInputView(), aim = v && v.drag && v.drag.aim;
  if (!aim || aim.wallId == null) return null;
  return [aim.nx, aim.nz, aim.x, aim.z].every(function (n) { return Number.isFinite(Number(n)); }) ? aim : null;
}

export function moveItemTo(it, nx, nz, options) {
  if (!it || refLocked(it)) return;
  const result = moveOneItem(it, nx, nz, options);
  noteDragStop(it, result, { x: nx, z: nz });
  return result;
}
function moveOneItem(it, nx, nz, { released = new Set(), onMove } = {}) {
  function beforeMove() {
    commitPending();
    releaseLockedRiders(it, released);
    onMove?.();
  }
  // a piece that lives on a wall is dragged across it (js/interaction/wall_plane_drag.js)
  const plane = wallPlaneDrag(it, nx, nz, { apply: applyResolvedItemTranslation, flash: flashSnap, beforeMove });
  if (plane) {
    wallSnapMemo = null;
    return plane;
  }
  const raw = S.snapObj === false || S.orientHold;
  var tx = raw ? nx : Math.round(nx / 2) * 2,
    tz = raw ? nz : Math.round(nz / 2) * 2;
  /* Which way it faces is settled BEFORE the position snap, not after: turning
     a piece changes its footprint, and the flush-to-wall snap below measures
     that footprint. Deciding afterwards left a bed snapped flush by its side
     and then turned, i.e. standing half inside the wall. (js/item_orient.js) */
  var host = findSupport(it, tx, tz, released), oldRot = it.rot;
  var faced = applyAutoFace(it, tx, tz, { host: host }), nextRot = it.rot, target, walls;
  try {
    // Alignment uses the original item's identity to skip its own edges.
    walls = prepareWallDrag(wallSnapSegments(it));
    target = resolveFloorItemDrag(it, nx, nz, tx, tz, host, walls);
  } finally {
    if (faced) it.rot = oldRot;
  }
  if (!faced && target.x === it.x && target.z === it.z) return target;
  if (target.x !== tx || target.z !== tz) host = findSupport(it, target.x, target.z, released);
  const bottom = stackDropElevation(it, target, faced || 0, host, walls);
  if (bottom == null) return { ...target, x: it.x, z: it.z, blocked: true, reason: target.reason || "surface" };
  S.stackHost = host;
  beforeMove();
  if (faced) {
    it.rot = nextRot;
    rotateWith(it, faced, new Set([it])).forEach(child => touchItem3D(child, "move"));
  }
  applyResolvedItemTranslation(it, target.x, target.z, { supportHost: host, bottom, touch3D: true });
  return target;
}

function resolveFloorItemDrag(it, nx, nz, tx, tz, host, walls) {
  /* Walls (js/item_wall_snap.js): flush to the aimed or nearest wall first,
     then item/corner alignment only along that wall, then the collision pass
     on the aligned point. Alt (S.orientHold) disables magnetic capture;
     S.snapObj === false drops the magnetic pull but walls still block. A piece
     standing on a host is not pulled to a wall. */
  var free = !!S.orientHold,
    // the aim point less the grab offset (nx, nz = cursor - S.dragOff): an
    // off-centre grab keeps its place along the wall instead of jumping
    aim0 = dragAim(), aim = aim0 && Object.assign({}, aim0, { x: nx, z: nz }),
    env = { item: it, mode: orientMode(it.type), aim: aim,
      prev: wallSnapPrev(it), free: free, mul: snapMul() };
  var w = resolveItemDrag(Object.assign({}, env, {
    target: { x: tx, z: tz }, collide: false,
    snap: S.snapObj !== false && !(host && host !== it),
  }), walls);
  var a = free || w.corner != null
    ? { x: w.x, z: w.z, key: null }
    : alignItem(w.x, w.z, it, { flash: false, tangent: w.flush ? w.tangent : null });
  var c = resolveItemDrag(Object.assign({}, env, {
    target: { x: a.x, z: a.z }, snap: false, keep: w.flush ? { wallId: w.wallId, side: w.side } : null,
  }), walls);
  var flushTo = w.flush ? w : c.flush ? c : null;
  S.itemSnapWall = flushTo ? flushTo.wallId : null;
  wallSnapMemo = flushTo ? { id: it.id, wallId: flushTo.wallId, side: flushTo.side, corner: w.corner } : null;
  flashSnap(it, flushTo ? "wall:" + flushTo.wallId : a.key);
  return c;
}

/* A multi-selection drag (a kitchen run, a table with its chairs): the set
   moves as one box in its largest piece's orientation (js/group_frame.js), so
   it goes flush to a wall and into a corner the way that piece alone would
   (its capture distance; S.snapObj === false keeps only the blocking), and
   walls block it. Alt disables capture. `orig` is S.dragOrig ({ it, x, z } per piece
   at the drag's start); (dx, dz) the wanted move from there. Returns the move
   to apply. */
var groupSnapMemo = null;
export function groupWallMove(orig, dx, dz) {
  if (!orig || !orig.length) { S.itemSnapWall = null; groupSnapMemo = null; return { dx: dx, dz: dz }; }
  var items = orig.map(function (o) { return o.it; }), lead = groupLead(items);
  var box = groupProxy(items, lead ? lead.rot : 0, orig);
  if (!box) return { dx: dx, dz: dz };
  var ox = Number(orig[0].it.x) - orig[0].x, oz = Number(orig[0].it.z) - orig[0].z,
    mode = lead ? orientMode(lead.type) : "free";
  if (mode === "hung") mode = "wall"; // a set is not hung as one piece
  var key = items.map(function (it) { return it.id; }).join(","),
    prev = groupSnapMemo && groupSnapMemo.key === key && S.itemSnapWall != null && String(groupSnapMemo.wallId) === String(S.itemSnapWall) ? groupSnapMemo : null;
  var r = resolveItemDrag({
    item: Object.assign({}, box, { x: box.x + (ox || 0), z: box.z + (oz || 0) }),
    target: { x: box.x + dx, z: box.z + dz }, walls: wallSnapSegments(items), mode: mode,
    prev: prev, mul: snapMul(), snap: S.snapObj !== false && !S.orientHold,
  });
  if (!canTranslateAssembly(items, r.x - box.x - ox, r.z - box.z - oz)) {
    S.itemSnapWall = null; groupSnapMemo = null;
    return { dx: ox, dz: oz };
  }
  S.itemSnapWall = r.flush ? r.wallId : null;
  groupSnapMemo = r.flush ? { key: key, wallId: r.wallId, side: r.side, corner: r.corner } : null;
  return { dx: r.x - box.x, dz: r.z - box.z };
}

export {
  afterPlacementCommandBatch, auditDragProxy, beforePlacementCommandBatch,
  cleanupPlacementCommandBatch, commitItemPlacement, finalizeItemPlacement,
  normalizedRotation, ownedNodeAnchor, validatePlacementRelations,
};
