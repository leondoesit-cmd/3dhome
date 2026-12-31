/* The plan view's long-press tracking, pointer up/cancel handling and the
   remaining plan listeners, lifted out of initInteraction, split out of
   js/interaction.js. It shares the editor's state through live imports from
   ../interaction.js. */
import { finishTypedRectangle, hudKeydown, openEntry } from "../cad_hud.js";
import { canTranslateAssembly } from "../item_surface_limits.js";
import { executeCommand, openingPlaceCommand } from "../commands/index.js";
import { captureClear, captureLock } from "../constraint_engine.js";
import { elevNudge, elevNudgeItem, elevNudgeOpening } from "../elevation.js";
import { distSeg, wallById, wallGeom } from "../geometry.js";
import { cancelPending, canRedo, disarmHistoryGesture, gestureSpatial, pushHistory, redo, restoreHistorySession, undo } from "../history.js";
import { t } from "../i18n.js";
import { isDirty, markDirty } from "../persist.js";
import { hitItem, hitOpening, hitRoom } from "../interaction/hit_test.js";
import { trackMouseRelease } from "../interaction/lost_release.js";
import { finalizeItemPlacement, rotateRoom } from "../interaction/layout_drag.js";
import { itemRotateUp } from "../interaction/item_rotate.js";
import { cancelFirstLanding, commitRectFromTo, commitRoute, commitWallBite, finishDraw, setTool, syncElevationTools, wallPoint } from "../interaction/mep_tools.js";
import { arcWallPoint, armRoomStamp, buildDragCorridor, commitSlabFromTo, connectFusedWalls, cycleRoomStampConnMode, disarmRoomStamp, flipRoomStampDoorWall, fuseDroppedRoom, rehomeDraggedRoom, resizeRoomStamp, rotateRoomStamp } from "../interaction/room_tools.js";
import { rotateItems } from "../interaction/view3d_edit.js";
import { agentCommandEnvironment, deleteSel, endConPick, guardedWallTool, sayWallLocked, saySplitRelation } from "../interaction/wall_edit.js";
import { snapPoint, snapWallPoint } from "../interaction/wall_snap.js";
import { settleGroupKeeps } from "../item_keep_edit.js";
import { rotStep } from "../item_orient.js";
import { markerItem, moveMarker, releaseIfMoved } from "../markers.js";
import { cancelRoute, ensureMEP } from "../mep.js";
import { syncStructureIfChanged } from "../plan_sync.js";
import { finishGestureSave } from "../persist.js";
import { finishGripDrag, gripModeKey, hideGripChip } from "../interaction/grip_modes.js";
import { plan, render2D, render2DViewport } from "../plan2d.js";
import { render2DItemSelection } from "../plan2d/paint_requests.js";
import { inputBounds, inputIs3D, inputScale, registerPlannerController, setPlannerInputView, toBasePx, wx, wz } from "../planner_input.js";
import { carryChildren, descendantsOf, detach as detachRider, inLockedStack, refreshSupport, releaseLockedRiders, reseat, selectedStackRoots, withStackIndex } from "../stack.js";
import { cancelDraftGestures, canEditPlan, S, clamp, throttle, touchItem3D } from "../state.js";
import { canDrag } from "../layers.js";
import { afterWallEdit, captureWallLocks, refuseWallEdit, wallLocksIntact } from "../wall_protection.js";
import { cancelTouchPrecisionTrial, releaseTouchPrecisionTrial, touchPrecisionTrialOwns } from "../touch_precision_ui.js";
import { setConstraintHover, syncWarnHighlight } from "../ui_warn.js";
import { plannerOwnsShortcut, plannerShortcutKey } from "../ui/keyboard_input.js";
import { fillProps, flash, placeFurnAt, refreshTree, select, setLockStruct, syncStairVoids, turnItem } from "../ui.js";
import { refLocked } from "../user_layers.js";
import { isWalk } from "../view3d.js";
import { finishItemDrop3D } from "../view3d/items_layers.js";
import { cancelFitCab, fitCabUp } from "../interaction/fit_cabinet_tool.js";
import { settleWallGesture } from "../wall_edit_proposal.js";
import { refreshWallEdit, previewLockedMove } from "../ui/wall_edit_actions.js";
import { wallCardOpen } from "../studio_shell/wall_card.js";
import {
  dropDragProxy, endSnapSession, interactionLocals, isElevation,
 setPickSlop,
} from "../interaction.js";

/* What Escape does to the plan: end or drop the draft in hand, else put the
   tool down. Exported so the 3D pane's Cancel button (js/build3d_ui.js) runs
   exactly the keyboard's path. */
export function escapePlanDraft() {
  /* Esc in the middle of a drag that has already changed the plan puts it all
     back, the same rollback a cancelled pointer gets (endAction): the piece
     returns and anything it carried or left behind is re-linked as before. */
  if (interactionLocals.wallGesture || (S.action && S.action !== "pan")) {
    window.dispatchEvent(new CustomEvent("planner-cancel-gesture"));
    return;
  }
  if (!canEditPlan()) {
    cancelDraftGestures();
    S.placeType = S.roomStamp = null;
    setTool("select");
    render2D();
    return;
  }
  // Esc during a live drag abandons the gesture's selection while the
  // pointer is still down; the proxy is keyed on objects rather than the
  // selection, so it would otherwise stay up with nothing driving it.
  dropDragProxy();
  var cancelledTutorDraft = !!(S.drawing || S.offsetDraft || S.joinPick || S.arcDraft || S.rectDraft);
  S.freshWall = null; // "I'm done" ends the just-drawn run too
  if (S.conPick) endConPick(null);
  else if (S.drawing) finishDraw();
  else if (S.offsetDraft) { S.offsetDraft = null; S.previewPt = null; render2D(); }
  else if (S.joinPick) { S.joinPick = null; render2D(); }
  else if (S.arcDraft) { S.arcDraft = null; S.previewPt = null; render2D(); }
  else if (S.rectDraft) { S.rectDraft = null; S.previewPt = null; setTool("select"); }
  else if (S.roomStamp) { disarmRoomStamp(); S.previewPt = null; setTool("select"); }
  else if (S.placeType) {
    S.placeType = null;
    S.previewPt = null;
    window.dispatchEvent(new CustomEvent("planner-place"));
  }
  else if (S.tool === "mepRoute" && ensureMEP().route) cancelRoute();
  else if (S.tool && S.tool.indexOf("mep") === 0) setTool("select");
  else if (S.tool === "point" || S.tool === "slabvoid") setTool("select");
  else {
    // Esc always lands you back on the select tool, not just deselected —
    // "I'm done with this" means done with the tool too.
    select(null);
    if (S.tool !== "select") setTool("select");
  }
  render2D();
  if (cancelledTutorDraft) window.dispatchEvent(new CustomEvent("planner-draft-cancel"));
}

function refuseDrop(saved) {
  if (saved && !interactionLocals.wallGesture) restoreHistorySession(saved);
  S.dragRoom = S.wallDrag = S.nodeDrag = null;
  S.alignX = S.alignZ = null;
  refreshWallEdit();
  sayWallLocked();
}

/* A rectangle (a room, a slab opening) can be dragged out in one press, like a
   wall: the release sets the opposite corner. A click, or a few pixels of
   jitter, stays the first half of click-click placement. */
function finishRectPress(e) {
  const press = S.rectPress;
  if (!press || (e && e.pointerId !== press.pointerId)) return;
  S.rectPress = null;
  if (!e || e.type !== "pointerup" || !S.rectDraft || (S.tool !== "rect" && S.tool !== "slabvoid")) return;
  const bounds = inputBounds(plan), ox = e.clientX - bounds.left, oy = e.clientY - bounds.top;
  if (Math.hypot(ox - press.x, oy - press.y) <= 12) {
    // Discard the jitter sample before the size card can borrow its depth.
    S.previewPt = { x: S.rectDraft.x, z: S.rectDraft.z };
    if (S.tool === "rect") openEntry();
    render2D();
    return;
  }
  const at = (0, interactionLocals.planPrecisionPoint)(e, ox, oy, bounds, false);
  const corner = snapPoint(wx(at.x, at.y), wz(at.x, at.y), null);
  if (finishTypedRectangle()) return;
  const commit = S.tool === "rect" ? commitRectFromTo : commitSlabFromTo;
  if (!commit(S.rectDraft, corner)) return; // too small: keep the first corner and wait for a click
  // The gesture is complete. Switching tools while it is still active
  // cancels it and restores the snapshot taken before the rectangle.
  S.action = null;
  setTool("select");
  S.rectDraft = null;
  S.previewPt = null;
  render2D();
}

function finishPlanItemDrag(sel, released) {
  const roots = sel.kind === "item" ? [sel.ref] : sel.refs.filter(it => !inLockedStack(it, released));
  const heldWall = sel.kind === "item" && S.itemSnapWall != null ? wallById(S.itemSnapWall) : null;
  for (const item of roots) {
    finalizeItemPlacement(item, { releaseMarker: true, holdWallId: heldWall?.id, deferKeeps: true });
  }
  const moved = roots.length ? settleGroupKeeps(roots) : [];
  const affected = new Set([...roots, ...moved]);
  if (S.items.some(it => it.type === "stairs" && it.on != null)) {
    withStackIndex(() => { for (const item of [...affected]) descendantsOf(item, affected); });
  }
  let cutChanged = false;
  for (const item of affected) {
    if (syncStairVoids(item)) cutChanged = true;
  }
  if (cutChanged) render2D();
  fillProps();
  // The group inspector returns without refreshing the tree.
  if (sel.kind === "items") refreshTree();
}

// lifted out of initInteraction()
function finishCornerDrag() {
  if (S.action !== "node" || !S.nodeDrag) return;
  const drag = S.nodeDrag;
  // The corner was left resting on a wall: make that a real joint, once.
  if (drag.landOn != null) {
    const crossing = typeof drag.landOn === "object" ? drag.landOn : null;
    const host = crossing ? null : wallById(drag.landOn), index = drag.node, count = S.nodes.length;
    const active = S.walls.filter((w) => (w.a === index || w.b === index) && (!drag.wall || drag.wall === w.id));
    drag.node = (0, interactionLocals.landNodeOnWall)(index, host, active.map((w) => w.id), crossing);
    drag.topologyChanged ||= drag.node !== index || S.nodes.length !== count;
    drag.landOn = null;
    if (!drag.wall) select({ kind: "node", ref: drag.node });
  }
  // A landing can change the host's endpoints before the move is measured.
  if (drag.topologyChanged) {
    for (const w of S.walls) {
      if (w.id === drag.wall && (w.a === drag.node || w.b === drag.node)) {
        captureLock(w);
        captureClear(w);
      }
    }
  }
  finishGripDrag();
  fillProps();
}

export function endIdlePress(e) {
  finishWallGesture(e, () => {
    endSnapSession();
    disarmHistoryGesture();
    interactionLocals.gestureSession = null;
  });
}

function finishWallGesture(e,finishAction) {
  const gesture = interactionLocals.wallGesture;
  if (gesture && e?.pointerId != null && e.pointerId !== gesture.pointerId) return;
  if (gesture?.ending) return;
  if (!gesture && e?.type === "pointerup" && !S.navigation && !S.action && !interactionLocals.pointers[e.pointerId]) {
    // A click between draft points can finish its edit on pointerdown. Its
    // release still ends edge scrolling before the next point is picked.
    (0, interactionLocals.stopAutoPan)();
    return;
  }
  if (gesture) {
    gesture.ending = true;
    gesture.running = true;
  }
  let completed = false;
  try {
    if (gesture?.blocked && !gesture.refused && e?.type === "pointerup" &&
        Math.hypot(e.clientX-gesture.press.x,e.clientY-gesture.press.y)>3) sayWallLocked();
    finishAction(e);
    completed = true;
  } finally {
    const accept = completed && e?.type !== "pointercancel" && canEditPlan();
    if (gesture && !gesture.finish(accept)) {
      if (!(accept && S.tool === "wall" && cancelFirstLanding())) Object.assign(S,gesture.selection);
      S.action = S.navigation = S.drag = S.dragRoom = S.wallDrag = S.nodeDrag = null;
      S.mepDrag = S.elevGrab = S.stackHost = S.alignX = S.alignZ = S.panStart = null;
      S.wallPress = S.rectPress = S.touchContact = null;
      S.touchDrag = false;
      interactionLocals.eraseSeen = null;
      interactionLocals.erasePushed = false;
      refreshWallEdit();
      if (accept && gesture.relation) saySplitRelation(gesture.relation);
      else if (accept && gesture.refusal) flash(t(gesture.refusal), "error");
      else if (accept && !gesture.refused) sayWallLocked();
    }
    if (gesture) {
      finishGestureSave();
      syncStructureIfChanged();
    }
  }
}

function wireLongPressAndPointerUp() {
  const throttledPlanMove=throttle(function (e, point) {
    if (!point) {
      const rect = plan.getBoundingClientRect();
      point = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    const move={type:e.type,clientX:e.clientX,clientY:e.clientY,offsetX:point.x,offsetY:point.y,
      pointerId:e.pointerId,pointerType:e.pointerType,button:e.button,buttons:e.buttons,altKey:e.altKey,shiftKey:e.shiftKey,
      ctrlKey:e.ctrlKey,metaKey:e.metaKey,timeStamp:e.timeStamp,target:e.target,isTrusted:e.isTrusted,
      preventDefault:()=>{},stopPropagation:()=>{}};
    setPlannerInputView(null);
    (0, interactionLocals.autoPanFrom)(move);
    (0, interactionLocals.planMove)(move);
  });
  const release = trackMouseRelease();
  plan.addEventListener('pointerdown', release.down, true);
  plan.addEventListener('pointermove', function (e) {
    if (release.lost(e) && (interactionLocals.wallGesture || S.action || S.navigation || S.wallPress || S.rectPress)) { throttledPlanMove.flush(); endWallAction(e); }
    if (!S.action) setPickSlop(e.pointerType); // hover reaches as far as a click by this pointer will
    // Native offsets are relative to the target during event dispatch.
    const point = e.target === plan && Number.isFinite(e.offsetX) && Number.isFinite(e.offsetY)
      ? { x: e.offsetX, y: e.offsetY } : null;
    throttledPlanMove(e, point);
  });
  function endWallAction(e) {
    return finishWallGesture(e,endAction);
  }
  function endAction(e) {
    try {
    if (e?.type === "pointercancel" || (!canEditPlan() && (interactionLocals.wallGesture || S.action))) {
      const active = S.action;
      if (active === "fitcab") cancelFitCab();
      (0, interactionLocals.cancelLongPress)(); (0, interactionLocals.stopAutoPan)(); dropDragProxy(); endSnapSession();
      S.wallPress = S.rectPress = null;
      S.biteDraft = null;
      cancelPending();
      if (!interactionLocals.wallGesture && active && active !== "pan" && interactionLocals.gestureSession) restoreHistorySession(interactionLocals.gestureSession);
      S.action = null; S.drag = null; S.dragRoom = null; S.touchContact = null;
      render2D(); return;
    }
    ;(0, interactionLocals.cancelLongPress)();
    // Put the dragged object back on the model canvas before settling.
    var released = new Set(interactionLocals.releasedRiders);
    var itemMoved = dropDragProxy();
    endSnapSession();
    (0, interactionLocals.stopAutoPan)();
    if (e && touchPrecisionTrialOwns(e.pointerId)) {
      releaseTouchPrecisionTrial(e.pointerId, e.type === "pointercancel");
      S.touchDrag = false;
      S.touchContact = null;
      delete interactionLocals.pointers[e.pointerId];
      render2D();
      return;
    }
    if (canEditPlan() && interactionLocals.touchHostPlacement && (!e || e.pointerId === interactionLocals.touchHostPlacement.pointerId)) {
      var pendingHost = interactionLocals.touchHostPlacement;
      interactionLocals.touchHostPlacement = null;
      if (e && e.type === "pointerup") {
        var hostRect = inputBounds(plan);
        var hostX = e.clientX - hostRect.left, hostY = e.clientY - hostRect.top;
        var hostPoint = (0, interactionLocals.planPrecisionPoint)(e, hostX, hostY, hostRect, false);
        var hostPx = wx(hostPoint.x, hostPoint.y), hostPz = wz(hostPoint.x, hostPoint.y);
        if (pendingHost.placeType && S.placeType === pendingHost.placeType)
          placeFurnAt(pendingHost.placeType, hostPx, hostPz);
        else if (S.tool === pendingHost.tool)
          (0, interactionLocals.placeOpeningAt)(pendingHost.tool, hostPx, hostPz);
      }
    }
    /* A first wall may be drawn in one press-drag-release gesture. Keep a
       click (or tiny hand jitter) as the first half of click-click placement;
       only a deliberate drag commits here. Do this before clearing the one-shot
       snap override so the release resolves exactly like a normal wall click. */
    if (S.wallPress && (!e || e.pointerId === S.wallPress.pointerId)) {
      var wp = S.wallPress;
      S.wallPress = null;
      if (e && e.type === "pointerup" && S.tool === "wall" && S.drawing) {
        var wr = inputBounds(plan),
          wox = e.clientX - wr.left,
          woy = e.clientY - wr.top;
        var releasePoint = (0, interactionLocals.planPrecisionPoint)(e, wox, woy, wr, false);
        if (Math.hypot(wox - wp.x, woy - wp.y) > 5)
          {
            const result = wallPoint(snapWallPoint(wx(releasePoint.x, releasePoint.y), wz(releasePoint.x, releasePoint.y), S.drawFrom));
            if (result?.ok === false) return;
            const session = interactionLocals.wallGesture?.saved ?? interactionLocals.gestureSession;
            if (result?.reused && session) restoreHistorySession(session,true);
            /* A drag is Chief Architect's normal one-wall gesture: release
               commits that wall and ends its rubber band. The Wall tool stays
               armed, so the next wall starts with another independent drag.
               A stationary click deliberately keeps the precision click-click
               path available for typed length/angle entry. */
            finishDraw();
          }
      }
    }
    if (S.rectPress) finishRectPress(e);
    // the next drag starts with a clean slate, so re-snapping to the same wall
    // flashes again rather than staying silent
    S.snapFlashKey = null;
    /* Both snap overrides are per-gesture on purpose. A forced kind or a
       cycled alternative fixes THIS click; carrying either into the next one
       reproduces the problem it was invented to solve, where a momentary fix
       silently becomes a persistent setting. */
    S.snapOnly = null;
    S.snapCycle = 0;
    if (e && e.pointerType === "touch") {
      S.touchDrag = false;
      S.touchContact = null;
      delete interactionLocals.pointers[e.pointerId];
      // Both fingers gone, nothing zoomed: that was the undo gesture.
      if (!Object.keys(interactionLocals.pointers).length && (0, interactionLocals.tryTwoTap)()) return;
    }
    /* Settle the topology BEFORE anything reads it. A dropped room has walls
       to weld and duplicates to merge, and the corridor pass below works off
       "which walls does this room have" — asked too early, it answered with
       the pre-drop pair of overlapping walls and cut a passage through each of
       them. Re-homing runs here too, so the corridor pass looks the room up by
       a key that still exists. */
    if (!canEditPlan()) return;
    if (S.action === "room" && S.dragRoom && !S.dragRoom.started) {
      cancelPending(); S.action = null; S.dragRoom = null;
      render2D(); return;
    }
    const saved = interactionLocals.wallGesture?.saved ?? interactionLocals.gestureSession;
    const wallGesture = S.action === "node" || S.action === "wall" || S.action === "room";
    const original = wallGesture && saved ? gestureSpatial(saved) : null;
    const protectedWalls = interactionLocals.wallGesture?.before ?? (original && captureWallLocks({...original, workspace:S.workspace, layers:S.layers,
      structLocked:S.structLocked}));
    if (S.action === "room" && S.dragRoom) {
      if (S.dragRoom.itemsMoving) S.dragRoom.items.forEach(function (o) { releaseIfMoved(o.it); syncStairVoids(o.it); });
      var draggedKey = S.sel && S.sel.kind === "room" ? S.sel.ref : null;
      var fusedWalls = fuseDroppedRoom(S.dragRoom);
      if (["room_dock_openings","wall_join_finishes"].includes(fusedWalls?.reason)) return;
      if (fusedWalls?.ok === false) return refuseDrop(saved);
      rehomeDraggedRoom(S.dragRoom, draggedKey);
      connectFusedWalls(fusedWalls);
      if (buildDragCorridor(S.dragRoom)?.ok === false) return refuseDrop(saved);
    }
    if (S.action === "room" && S.sel && S.sel.kind === "room") {
      var rKey = S.sel.ref;
      var rMeta = S.roomMeta[rKey];
      /* A room stamped from a preset brings its own answer to "how do these
         two spaces connect" (js/room_presets.js), and the drop has already
         acted on it. This pass is the older, geometric one — every collinear
         overlap becomes a full-width opening, paired through `overlapL` — and
         it is what a corridor drawn by hand still wants. Running both gave the
         stamped corridor an opening as wide as the whole wall AND pairing
         metadata nobody asked for. */
      if (rMeta && rMeta.isCorridor && !rMeta.preset) {
        var wids = rKey.split(",");
        var corridorWalls = S.walls.filter(function(w) { return wids.indexOf(String(w.id)) > -1; });
        var otherWalls = S.walls.filter(function(w) { return wids.indexOf(String(w.id)) === -1; });
        var newOpenings = [];

        corridorWalls.forEach(function(cw) {
          var cg = wallGeom(cw);
          otherWalls.forEach(function(ow) {
            var og = wallGeom(ow);
            var dot = cg.ux * og.ux + cg.uz * og.uz;
            if (Math.abs(dot) > 0.999) {
              if (distSeg(cg.a.x, cg.a.z, og.a.x, og.a.z, og.b.x, og.b.z) < (cw.thickness + ow.thickness) / 2 + 6) {
                var ta = (og.a.x - cg.a.x) * cg.ux + (og.a.z - cg.a.z) * cg.uz;
                var tb = (og.b.x - cg.a.x) * cg.ux + (og.b.z - cg.a.z) * cg.uz;
                var tmin = Math.max(0, Math.min(ta, tb));
                var tmax = Math.min(cg.L, Math.max(ta, tb));
                var overlap = tmax - tmin;
                if (overlap > 40) {
                  var s = tmin + overlap / 2;
                  var width = overlap;
                  var Px = cg.a.x + cg.ux * s, Pz = cg.a.z + cg.uz * s;
                  S.walls.forEach(function(x) {
                    var g = wallGeom(x);
                    if (distSeg(Px, Pz, g.a.x, g.a.z, g.b.x, g.b.z) < x.thickness / 2 + 6) {
                      var ss = (Px - g.a.x) * g.ux + (Pz - g.a.z) * g.uz;
                      /* Anything already occupying that stretch of wall — not
                         just an opening whose CENTRE is within 20 cm. A door
                         cut by the drop's own fuse pass a moment earlier sits
                         at whatever station the wall had room for, so the old
                         centre test happily added a second opening beside it. */
                      var exists = S.openings.some(function(op) {
                        return op.wall === x.id
                          && op.s + op.width / 2 > ss - width / 2
                          && op.s - op.width / 2 < ss + width / 2;
                      });
                      if (!exists) {
                        /* Corridor inference is still a model creation path.
                           Route it through the same validated command as the
                           pointer, elevation and agent entry points; the room
                           drag already owns the surrounding history gesture. */
                        var corridorResult = executeCommand(openingPlaceCommand, {
                          wallId: x.id,
                          type: "passage",
                          s: ss,
                          width: width,
                          height: x.height,
                          sill: 0,
                        }, agentCommandEnvironment(), { history: false });
                        if (corridorResult.ok && corridorResult.created.length) {
                          var createdId = corridorResult.created[0].id;
                          var o = S.openings.find(function(op) { return op.id === createdId; });
                          if (o) {
                            o.overlapL = overlap;
                            o.overlapCenter = o.s;
                            newOpenings.push(o);
                          }
                        }
                      }
                    }
                  });
                }
              }
            }
          });
        });

        if (newOpenings.length > 0) {
          var oids = newOpenings.map(function(o) { return o.id; });
          newOpenings.forEach(function(o) { o.paired = oids; });
          rMeta.autoOpenings = oids;
          afterWallEdit(S,()=>flash(t("Auto-created opening. Check right panel to manage.")));
          S.dirty3D = true;
          render2D();
          fillProps();
        }
      }
    }

    if (S.action === "wallbite") commitWallBite();
    if (S.action === "fitcab") fitCabUp();
    if (S.action === "mep") {
      fillProps(); // refresh readouts (length, position) after a drag
      refreshTree(); // connectivity flags may have changed
    }
    // An object dragged clear of the point it was standing on frees that point.
    // Room drags carry their contents, so those count too.
    if (S.action === "itemRotate") itemRotateUp();
    if (S.action === "item") {
      if (itemMoved) {
        if (S.sel && (S.sel.kind === "item" || S.sel.kind === "items")) finishPlanItemDrag(S.sel, released);
        else refreshTree();
      }
      S.itemSnapWall = null;
      S.orientHold = false;
    }
    /* A side pushed up against the neighbouring room has to JOIN it, exactly
       as a whole dragged room does — otherwise resizing a room until it
       touches its neighbour leaves two walls in the same place and a sliver of
       nothing between them. Same repair, same code. */
    if (S.action === "wall" && S.wallDrag && S.wallDrag.edge) {
      var edgeKey = S.wallDrag.edge.room;
      var edgeFused = fuseDroppedRoom(S.wallDrag);
      if (["room_dock_openings","wall_join_finishes"].includes(edgeFused?.reason)) return;
      if (edgeFused?.ok === false) return refuseDrop(saved);
      rehomeDraggedRoom(S.wallDrag, edgeKey);
      connectFusedWalls(edgeFused);
    }
    finishCornerDrag();
    S.conOverride = false;
    if (wallGesture && saved) {
      if (!wallLocksIntact(protectedWalls,S)) return refuseDrop(saved);
      const result = settleWallGesture(S, original, {
        cancel: () => { if (!interactionLocals.wallGesture) restoreHistorySession(saved); },
        refresh: refreshWallEdit,
        previewLocked: (edit, options) => queueMicrotask(() => previewLockedMove(edit, options)),
      });
      if (result && !result.ok) {
        if (interactionLocals.wallGesture) refuseWallEdit(S);
        if (["wallLocked","layerLocked","lockedOpening"].includes(result.reason)) sayWallLocked();
        return;
      }
      if (!wallLocksIntact(protectedWalls,S)) return refuseDrop(saved);
      if (result?.unresolved.after.length && !wallCardOpen()) flash(t("wc_unresolved", { n: result.unresolved.after.length }), "error");
    }
    if (S.jointsReleased) {
      flash(t("f_jointReleased", { n: S.jointsReleased }));
      S.jointsReleased = 0;
    }
    if (S.action === "marker" || S.action === "markerElev" ||
        S.action === "itemElev" || S.action === "openingElev" || S.action === "slabvoid") fillProps();
    if (S.action === "room" || S.action === "node" ||
        S.action === "wall" || S.action === "marker" || S.action === "markerElev" ||
        S.action === "itemElev" || S.action === "openingElev" || S.action === "slabvoid")
      wallGesture ? refreshWallEdit() : refreshTree();
    if (S.action === "item" && itemMoved) finishItemDrop3D();
    else if (S.action === "marker" || S.action === "markerElev" ||
        S.action === "itemElev" || S.action === "openingElev" || S.action === "slabvoid")
      S.dirty3D = true;
    // drafting guides belong to the drag that produced them — corner and point
    // drags both go through snapPoint — so they end with it. Only those two:
    // the wall tool is mid-gesture on pointerup and still needs its guides.
    var dragUsedSnap = S.action === "marker" || S.action === "node";
    const itemClick = S.action === "item" && !itemMoved;
    cancelPending();
    S.action = null;
    if (itemClick) render2DItemSelection(S.sel);
    if (!interactionLocals.wallGesture) syncStructureIfChanged();
    interactionLocals.eraseSeen = null;
    interactionLocals.erasePushed = false;
    S.dragRoom = null;
    S.nodeDrag = null;
    S.wallDrag = null;
    if (S.wallAngleGuide && S.wallAngleGuide.snapped)
      S.wallAngleGuide.until = Date.now() + 900;
    else S.wallAngleGuide = null;
    S.mepDrag = null;
    S.elevGrab = null;
    var hadGuides = dragUsedSnap && S.snapGuides && S.snapGuides.length;
    if (hadGuides) S.snapGuides = [];
    // the "you are dropping onto THIS" highlight belongs to the drag as well
    var hadHost = !!S.stackHost;
    S.stackHost = null;
    if (S.alignX != null || S.alignZ != null || hadGuides || hadHost) {
      S.alignX = S.alignZ = null;
      render2D();
    }
    } finally {
      S.action = S.navigation = null;
      S.panStart = null;
      plan.classList.remove("is-panning");
      hideGripChip();
      disarmHistoryGesture();
      interactionLocals.gestureSession = null;
      if (!interactionLocals.wallGesture) finishGestureSave();
    }
  }
  function cancelAction(e) {
    const gesture = interactionLocals.wallGesture;
    if (gesture && e.pointerId != null && e.pointerId !== gesture.pointerId) return;
    try {
      throttledPlanMove.cancel();
      if (e.pointerId == null) {
        interactionLocals.pointers = {};
        cancelTouchPrecisionTrial();
      } else {
        delete interactionLocals.pointers[e.pointerId];
        releaseTouchPrecisionTrial(e.pointerId, true);
      }
      interactionLocals.touchHostPlacement = interactionLocals.twoTap = interactionLocals.pinch = null;
      S.touchDrag = false;
      S.wallDrag = S.nodeDrag = S.mepDrag = S.elevGrab = S.stackHost = S.alignX = S.alignZ = null;
      } finally {
      if (gesture) endWallAction(e); else endAction(e);
    }
  }
  interactionLocals.cancelAction = cancelAction;
  registerPlannerController({setPickSlop, down:interactionLocals.pointerDown, move:interactionLocals.planMove, up:endWallAction, cancel:cancelAction, double:doubleClick});
  window.addEventListener("planner-cancel-gesture", () => cancelAction({type:"pointercancel"}));
  plan.addEventListener("pointerup", e => { release.ended(); setPlannerInputView(null); throttledPlanMove.flush(); endWallAction(e); });
  plan.addEventListener("pointercancel", e => { release.ended(); cancelAction(e); });
  const cancelActive = e => {
    if (interactionLocals.wallGesture || S.action || S.navigation || S.wallPress || S.rectPress || interactionLocals.touchHostPlacement)
      cancelAction({type:"pointercancel",pointerId:e?.pointerId});
  };
  plan.addEventListener("lostpointercapture", cancelActive);
  window.addEventListener("blur", cancelActive);
  window.addEventListener("pagehide", cancelActive);
  window.addEventListener("plan:view-axis", cancelActive);
  if (typeof window !== "undefined")
    window.addEventListener("plan:view-axis", syncElevationTools);
  plan.addEventListener("pointerleave", function () {
    S.touchContact = null;
    // a captured drag keeps scrolling past the border; the wall/route tools are
    // between clicks with no capture, so losing the cursor must stop the scroll
    if (!S.action) (0, interactionLocals.stopAutoPan)();
    var draftHover =
      S.previewPt &&
      !S.drawing &&
      !S.arcDraft &&
      !S.rectDraft &&
      (S.placeType || ["wall", "arcwall", "rect", "slabvoid", "door", "window", "passage"].includes(S.tool));
    if (S.hoverItem || S.hoverPt || S.markerPreview || S.wallHoverHalf ||
        S.warnHover || S.conHover || S.wallProbe || S.hoverMarker || S.hoverNode != null || S.hoverWall ||
        S.eraseHover || draftHover) {
      S.hoverItem = null;
      S.hoverPt = null;
      S.hoverMarker = null;
      S.hoverNode = null;
      S.hoverWall = null;
      S.wallHoverHalf = null;
      S.wallProbe = null;
      S.markerPreview = null;
      S.eraseHover = null;
      if (draftHover) {
        S.previewPt = null;
        S.snapGuides = [];
        S.snapInfo = null;
      }
      if (S.conHover) setConstraintHover(null);
      if (S.tool === "select") plan.style.cursor = "default";
      if (S.warnHover) {
        S.warnHover = null;
        syncWarnHighlight();
      }
      render2D();
    }
  });
  function doubleClick(e) {
    if (!canEditPlan()) return;
    if (S.tool === "wall") return void finishDraw();
    if (S.tool === "arcwall" && S.arcDraft && S.arcDraft.through && S.previewPt)
      return void arcWallPoint(S.previewPt);
    if (S.tool === "mepRoute") return void commitRoute();
    if (S.tool && S.tool !== "select") return;
    if (isElevation()) return; // the elevation pane draws a side view, not a plan
    /* Direct manipulation for the verb each object is asked for most. Both are
       the same edit the contextual row offers, one tap cheaper, and both are
       cyclic — a second double-click undoes the first — so there is nothing to
       learn and nothing to lose by trying it.

       The hit test is repeated here rather than trusting S.sel: the two clicks
       that make a double-click have already selected whatever the FIRST one
       landed on, so acting on the selection alone would rotate the chair you
       had selected a minute ago when you double-click empty floor next to it. */
    var r = inputBounds(plan),
      ox = e.clientX - r.left,
      oy = e.clientY - r.top,
      px = wx(ox, oy),
      pz = wz(ox, oy);
    var op = hitOpening(px, pz);
    if (op && op.type === "door" && !op.isSliding && !op.isPocket) {
      if (window.__runAction) {
        select({ kind: "opening", ref: op });
        window.__runAction("flipSwing");
      }
      return;
    }
    var it = hitItem(px, pz);
    if (it && !it.locked && window.__runAction) {
      select({ kind: "item", ref: it });
      window.__runAction("rotSel90");
      return;
    }
    /* The floor is tried LAST because it is the biggest target on the plan:
       tested first it would swallow every piece and every door standing on it.
       Bare ground is not a room, so a double-tap outside the walls still means
       nothing at all. */
    var rk = hitRoom(px, pz);
    if (rk != null && window.__runAction) {
      select({ kind: "room", ref: rk });
      window.__runAction("roomFloor");
    }
  }
  plan.addEventListener("dblclick", e => { setPlannerInputView(null); doubleClick(e); });
}

// lifted out of initInteraction()
function wirePlanListeners() {
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden || document.visibilityState === "hidden") interactionLocals.wallGesture?.cancel();
  });
  plan.addEventListener(
    "wheel",
    function (e) {
      e.preventDefault();
      if (isElevation()) return; // elevations auto-fit; no zoom/pan
      var f = Math.pow(1.0015, -e.deltaY);
      var r = inputBounds(plan);
      var ox = e.clientX - r.left, oy = e.clientY - r.top;
      var bx = wx(ox, oy),
        bz = wz(ox, oy);
      S.SC = clamp(inputScale() * f, 0.08, 6);
      // keep the world point under the cursor fixed (in the rotated base frame)
      var base = toBasePx(ox, oy);
      S.OX = base.x - bx * inputScale();
      S.OY = base.y - bz * inputScale();
      render2DViewport();
    },
    { passive: false },
  );

  window.addEventListener("keydown", function (e) {
    // The modeler is a modal editor layered over the plan. Its shortcuts share
    // letters with planner commands (notably L: sketch Line vs structure
    // Lock), and the planner listener is registered first, so stopping the
    // event inside the modeler is already too late. Leave every key to the
    // visible modeler before the planner mutates hidden state behind it.
    if ((0, interactionLocals.modelerKeyboardOwnsInput)() || !plannerOwnsShortcut(e, document.activeElement)) return;
    // Browser extensions may dispatch a keydown-like event without a key.
    if (typeof e.key !== "string" || !e.key) return;
    const key = plannerShortcutKey(e).toLowerCase();
    const redoKey = key === "y" || (key === "z" && e.shiftKey);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && redoKey && (canEditPlan() || canRedo())) {
      e.preventDefault();
      redo();
      return;
    }
    if (!canEditPlan()) {
      if (e.key === "Escape") escapePlanDraft();
      else if (e.key === "1" && !e.ctrlKey && !e.metaKey && !e.altKey) setTool("select");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && key === "z") {
      e.preventDefault();
      undo();
      return;
    }
    if (gripModeKey(e)) return; // Tab cycles a wall-end drag's grip mode
    // Walk/drive modes own the keyboard (WASD, V, G, T…). Without this, keys
    // like Delete or 1-5 kept editing the plan behind the first-person view.
    if (isWalk() && inputIs3D() && /^(Key[WASD]|Arrow)/.test(e.code)) return;
    /* A digit typed while the wall tool is rubber-banding means "this exact
       length", not "switch to the door tool" — the precision entry gets first
       refusal on the key before the 1-6 shortcuts below can claim it. */
    if (hudKeydown(e)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // Ctrl-combos handled in ui.js
    if (e.key === "Escape") {
      escapePlanDraft();
    } else if (e.key === "Enter" && S.tool === "mepRoute") {
      commitRoute();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      deleteSel();
    } else if (S.tool === "roomstamp" && S.roomStamp && key === "m") {
      cycleRoomStampConnMode();
      return;
    } else if (S.tool === "roomstamp" && S.roomStamp && (key === "d" || e.key === "Tab")) {
      e.preventDefault();
      flipRoomStampDoorWall();
      return;
    } else if (S.tool === "roomstamp" && S.roomStamp && (e.key === "[" || e.key === "]")) {
      e.preventDefault();
      resizeRoomStamp(e.key === "[" ? -10 : 10, 0);
      return;
    } else if (S.tool === "roomstamp" && S.roomStamp && (e.key === "{" || e.key === "}")) {
      e.preventDefault();
      resizeRoomStamp(0, e.key === "{" ? -10 : 10);
      return;
    } else if (key === "r") {
      // while a preset room is armed R turns the RECTANGLE, not the selection:
      // that is the only thing on screen the user is steering
      if (S.tool === "roomstamp" && S.roomStamp) { rotateRoomStamp(); return; }
      /* The step is whatever the inspector is set to (15/45/90), and Shift
         turns the other way — one key for both directions beats two. */
      var rStep = rotStep() * (e.shiftKey ? -1 : 1);
      if (S.sel && S.sel.kind === "item") {
        if (refLocked(S.sel.ref)) return;
        pushHistory();
        turnItem(S.sel.ref, ((((S.sel.ref.rot || 0) + rStep) % 360) + 360) % 360);
        S.dirty3D = true;
        fillProps();
        render2D();
      } else if (S.sel && S.sel.kind === "items") {
        if (!S.sel.refs.some(refLocked)) rotateItems(rStep);
      } else if (S.sel && S.sel.kind === "room") rotateRoom(rStep);
      else if (S.sel && S.sel.kind === "slabvoid") {
        pushHistory();
        S.sel.ref.rot = (((S.sel.ref.rot + rStep) % 360) + 360) % 360;
        S.dirty3D = true;
        fillProps();
        render2D();
      }
    } else if (e.key === "1") setTool("select");
    else if (e.key === "2") setTool("wall");
    else if (e.key === "3") setTool("door");
    else if (e.key === "4") setTool("window");
    else if (e.key === "5") setTool("passage");
    else if (e.key === "6") setTool("point");
    else if (e.key === "7") setTool("arcwall");
    else if (e.key === "8") setTool("rect");
    else if (e.key === "9") setTool("slabvoid");
    else if (e.key === "0") armRoomStamp(S.roomStamp ? S.roomStamp.id : "bedroom");
    else if (key === "e") setTool("erase");
    // L toggles the structure lock — the same button the plan toolbar shows
    else if (key === "l") setLockStruct(!S.lockStruct);
    else if (e.key.indexOf("Arrow") === 0 && S.sel && S.sel.kind === "marker") {
      e.preventDefault();
      var nowM = Date.now();
      if (!interactionLocals.nudgeT || nowM - interactionLocals.nudgeT > 800) pushHistory();
      else if (!isDirty()) markDirty();
      interactionLocals.nudgeT = nowM;
      var stM = e.shiftKey ? 10 : 2,
        mk = S.sel.ref;
      // Arrows always move the point along the two axes the CURRENT view can
      // see: x/z from above, and horizontal-plus-HEIGHT in an elevation.
      var dU = e.key === "ArrowLeft" ? -stM : e.key === "ArrowRight" ? stM : 0;
      var dV = e.key === "ArrowUp" ? stM : e.key === "ArrowDown" ? -stM : 0;
      if (isElevation()) {
        var np = elevNudge(mk, dU, dV);
        moveMarker(mk, np.x, np.y, np.z);
      } else {
        moveMarker(mk, mk.x + dU, mk.y, mk.z - dV);
      }
      if (markerItem(mk)) S.dirty3D = true;
      fillProps();
      render2D();
    } else if (
      e.key.indexOf("Arrow") === 0 &&
      S.sel &&
      (S.sel.kind === "item" || S.sel.kind === "items")
    ) {
      e.preventDefault();
      var it = S.sel.kind === "item" ? S.sel.ref : null;
      var nudged = (it ? [it] : S.sel.refs).filter(r => canDrag({kind:"item",ref:r}) && !inLockedStack(r));
      if (!nudged.length) return;
      var st = e.shiftKey ? 10 : 2;
      var ndx = e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0,
        ndz = e.key === "ArrowUp" ? -st : e.key === "ArrowDown" ? st : 0;
      if (!isElevation() && !canTranslateAssembly(nudged, ndx, ndz)) return;
      var now = Date.now();
      if (!interactionLocals.nudgeT || now - interactionLocals.nudgeT > 800) pushHistory();
      else if (!isDirty()) markDirty();
      interactionLocals.nudgeT = now;
      releaseLockedRiders(nudged);
      if (isElevation()) {
        var dUe = e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0,
          dVe = e.key === "ArrowUp" ? st : e.key === "ArrowDown" ? -st : 0;
        const roots = selectedStackRoots(nudged), moved = new Set(roots);
        for (const root of roots) {
          const x = root.x, z = root.z;
          elevNudgeItem(root, dUe, dVe);
          if (root.on != null && dVe) {
            const height = root.elev;
            detachRider(root);
            root.elev = height;
          } else if (root.on != null) refreshSupport(root);
          carryChildren(root, root.x - x, root.z - z, moved);
        }
        for (const root of roots) {
          reseat(root); touchItem3D(root, "move"); syncStairVoids(root);
          for (const child of descendantsOf(root)) touchItem3D(child, "move");
        }
        fillProps();
        render2D();
        return;
      }
      var nSet = new Set(S.items.filter(refLocked));
      nudged.forEach(function (r) { r.x += ndx; r.z += ndz; nSet.add(r); });
      // whatever stands on a nudged piece is nudged with it
      const riders = [];
      nudged.forEach(function (r) { carryChildren(r, ndx, ndz, nSet, riders); });
      // a nudge is small, so a stacked piece normally stays on its host; it only
      // comes off once its centre has actually left the host's footprint
      nudged.forEach(refreshSupport);
      // nudged off its placeholder point -> that point is free again
      nudged.forEach(releaseIfMoved);
      for (const piece of [...nudged, ...riders]) { touchItem3D(piece, "move"); syncStairVoids(piece); }
      fillProps();
      render2D();
    } else if (
      e.key.indexOf("Arrow") === 0 &&
      isElevation() &&
      S.sel &&
      S.sel.kind === "opening"
    ) {
      e.preventDefault();
      guardedWallTool(()=>{
        var nowO = Date.now();
        if (!interactionLocals.nudgeT || nowO - interactionLocals.nudgeT > 800) pushHistory();
        else if (!isDirty()) markDirty();
        afterWallEdit(S,()=>{ interactionLocals.nudgeT = nowO; });
        var stO = e.shiftKey ? 10 : 2,
          dUo = e.key === "ArrowLeft" ? -stO : e.key === "ArrowRight" ? stO : 0,
          dVo = e.key === "ArrowUp" ? stO : e.key === "ArrowDown" ? -stO : 0;
        elevNudgeOpening(S.sel.ref, dUo, dVo);
        S.dirty3D = true;
        fillProps();
        render2D();
      });
    }
  });
}

export { wireLongPressAndPointerUp, wirePlanListeners };
