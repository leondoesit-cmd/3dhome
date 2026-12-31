/* The plan view's pointer-move handling (hover, drags, previews), lifted out of
   initInteraction, split out of js/interaction.js. It shares the editor's state
   through live imports from ../interaction.js. */
import { entryOpen, rectFollowsPointer } from "../cad_hud.js";
import { fitCabHover, fitCabMove } from "../interaction/fit_cabinet_tool.js";
import { canWeld, hitWarning, snapshotNodes } from "../constraint_engine.js";
import { elevDragItemTo, elevDragOpeningTo, elevDragTo, elevPick, elevationHit, panElevation } from "../elevation.js";
import { itemVSpan } from "../furniture.js";
import { equalWallAngleTranslation, snapAdj, usedNodes, wallById, wallGeom, wallProject } from "../geometry.js";
import { commitPending } from "../history.js";
import { stillPressing } from "../interaction/press_slack.js";
import { openingDragStation, hitItem, hitNode, hitWall, planPickSurface, tolCm, updateWallProbe } from "../interaction/hit_test.js";
import { auditDragProxy, groupWallMove, moveItemTo, weldNodes } from "../interaction/layout_drag.js";
import { itemRotateMove } from "../interaction/item_rotate.js";
import { roomDraftBounds } from "../commands/room_create.js";
import { dragMEP, roomCreateEnvironment } from "../interaction/mep_tools.js";
import { corridorHasBothWalls, roomOwnWalls, updateRoomGhost } from "../interaction/room_tools.js";
import { furniturePickAt } from "./pointer_down.js";
import { pickErase, resolveLanding, wallHalfAt } from "../interaction/wall_edit.js";
import { snapPoint, snapWallPoint } from "../interaction/wall_snap.js";
import { gripModeMove } from "../interaction/grip_modes.js";
import { layerRank } from "../layers.js";
import { hitMarker, markerItem, moveMarker } from "../markers.js";
import { ensureMEP, routeResolve, wallPath } from "../mep.js";
import { sendPlanCursor } from "../plan_sync.js";
import { mepOverlayOnHud, plan, render2D, render2DObjectMove, render2DViewport, requestRenderHUD, requestRenderHUDVisual } from "../plan2d.js";
import { modelHoverUnchanged } from "../plan2d/select_hover.js";
import { inputScale, planRotRad, wx, wz } from "../planner_input.js";
import { corridorRect, solveDock, translateRect } from "../room_dock.js";
import { carryChildren, descendantsOf, detach as stackDetach, inLockedStack, refreshSupport, releaseLockedRiders, reseat, withStackIndex } from "../stack.js";
import { snapOpeningStation } from "../opening_snap.js";
import { canEditPlan, S, SNAP_GRID, clamp, fin, touchItem3D } from "../state.js";
import { touchPrecisionTrialOwns, updateTouchPrecisionTrial } from "../touch_precision_ui.js";
import { setConstraintHover, syncWarnHighlight } from "../ui_warn.js";
import { fillProps, select } from "../ui.js";
import { refreshDraggedWall } from "../ui_props/cons.js";
import { pinnedNodes } from "../wall_constraints.js";
import { offsetSideFromCursor, resolveWallDrawDefaults } from "../wall_draw.js";
import {
  armDragProxy, dropDragProxy, interactionLocals, isElevation, pickCon,
} from "../interaction.js";

/* Shift flips ORTHO the moment it goes down or up, not at the next mouse move:
   the last pointer position is replayed through planMove, so the rubber band
   and its angle arc jump to the constrained (or freed) aim with the mouse
   still. The window losing focus releases it. */
var lastMovePtr = null;
// a press is a position too: Shift right after it must not replay an older hover
export function notePointer(e) {
  if (e.pointerType !== "touch" && fin(e.offsetX) && fin(e.offsetY)) lastMovePtr = { x: e.offsetX, y: e.offsetY };
}
function replayOrthoHold(on) {
  if (S.orthoHold === on) return;
  S.orthoHold = on;
  var live = S.drawing || S.action === "node" || S.action === "wall";
  if (live && lastMovePtr && interactionLocals.planMove)
    interactionLocals.planMove({ offsetX: lastMovePtr.x, offsetY: lastMovePtr.y, pointerType: "mouse", shiftKey: on });
}
function wireOrthoHoldKeys() {
  if (typeof window === "undefined") return;
  window.addEventListener("keydown", function (e) { if (e.key === "Shift") replayOrthoHold(true); });
  window.addEventListener("keyup", function (e) { if (e.key === "Shift") replayOrthoHold(false); });
  window.addEventListener("blur", function () { replayOrthoHold(false); });
}

function movePlanElevItem(it, e) {
  const target = elevDragItemTo({ ...it }, e.offsetX, e.offsetY, S.elevGrab);
  if (!target || (target.x === it.x && target.z === it.z && target.elev === itemVSpan(it).lo)) return;
  commitPending();
  releaseLockedRiders(it, interactionLocals.releasedRiders);
  if (it.on != null) stackDetach(it);
  carryChildren(it, target.x - it.x, target.z - it.z, new Set([it]));
  Object.assign(it, target);
  reseat(it);
  for (const rider of descendantsOf(it)) touchItem3D(rider, "move");
  if (S.elevGrab) S.elevGrab.moved = true;
  touchItem3D(it, "move");
  S.dirty3D = true;
  render2D();
}

function movePlanItemGroup(x, z) {
  return withStackIndex(() => moveIndexedGroup(x, z));
}
function moveIndexedGroup(x, z) {
  const orig = S.dragOrig, released = interactionLocals.releasedRiders;
  if (!orig.length) return;
  const cx = orig.reduce((sum, o) => sum + o.x, 0) / orig.length;
  const cz = orig.reduce((sum, o) => sum + o.z, 0) / orig.length;
  const shift = groupWallMove(orig, Math.round(x / 2) * 2 - cx, Math.round(z / 2) * 2 - cz);
  const moves = orig.filter(o => !inLockedStack(o.it, released)).map(o => ({
    it: o.it, dx: o.x + shift.dx - o.it.x, dz: o.z + shift.dz - o.it.z,
  }));
  const changed = moves.filter(o => o.dx || o.dz);
  if (!changed.length) return false;
  commitPending();
  releaseLockedRiders(changed.map(o => o.it), released);
  armDragProxy(true);
  const moved = new Set(moves.map(o => o.it));
  for (const { it, dx, dz } of changed) {
    it.x += dx;
    it.z += dz;
    touchItem3D(it, "move");
  }
  for (const { it, dx, dz } of changed) {
    for (const child of carryChildren(it, dx, dz, moved)) touchItem3D(child, "move");
  }
  for (const { it } of changed) refreshSupport(it);
  return true;
}

function moveRoomItems(room, dx, dz) {
  if (!room.items) return;
  if (!room.itemsMoving) {
    if (!dx && !dz) return;
    room.items = room.items.filter(o => !inLockedStack(o.it));
    releaseLockedRiders(room.items.map(o => o.it), interactionLocals.releasedRiders);
    room.itemsMoving = true;
  }
  for (const o of room.items) {
    o.it.x = o.x + dx;
    o.it.z = o.z + dz;
  }
}

function readPlanDragModifiers(e) {
  /* Hold Alt to drag WITHOUT the dimension solver pulling back. Every
     constraint system needs this escape hatch: when the drawing fights you,
     suppressing one gesture has to be cheaper than finding and suppressing
     the constraint, and far cheaper than deleting it and authoring it again.
     Read per move rather than latched at pointerdown, so the key can be
     taken and released mid-drag. */
  S.conOverride = !!(e && e.altKey);
  /* Hold Shift to flip ORTHO for this stretch of the gesture (snapPoint's
     orthoActive), read per move for the same reason as Alt above. A replayed
     move without key state (auto-pan) leaves it as the key listener set it. */
  if (e && "shiftKey" in e) S.orthoHold = !!e.shiftKey;
}

// lifted out of initInteraction()
function moveElevationViewport(e) {
  const start = S.panStart;
  panElevation(e.offsetX - start.px, e.offsetY - start.py);
  start.px = e.offsetX;
  start.py = e.offsetY;
  render2D();
}

function wirePlanMove() {
  wireOrthoHoldKeys();
  interactionLocals.planMove = function (e) {
    const editable = canEditPlan();
    if (!editable && S.action) return;
    if (isElevation()) {
      if (S.navigation === "pan") return moveElevationViewport(e);
      if (!editable || stillPressing(S.action, e)) return;
      if (S.action === "markerElev" && S.sel && S.sel.kind === "marker") {
        commitPending();
        var dp = elevDragTo(S.sel.ref, e.offsetX, e.offsetY);
        if (dp) {
          moveMarker(S.sel.ref, dp.x, dp.y, dp.z);
          touchItem3D(markerItem(S.sel.ref), "move");
          render2D();
        }
        return;
      }
      if (S.action === "itemElev" && S.sel && S.sel.kind === "item") {
        movePlanElevItem(S.sel.ref, e);
        return;
      }
      if (S.action === "openingElev" && S.sel && S.sel.kind === "opening") {
        commitPending();
        elevDragOpeningTo(S.sel.ref, e.offsetX, e.offsetY, S.elevGrab);
        S.dirty3D = true;
        render2D();
        return;
      }
      if (editable && S.tool === "point") {
        S.markerPreview = elevPick(e.offsetX, e.offsetY);
        render2D();
      }
      if (editable && S.tool === "erase") {
        var ee = elevationHit(e.offsetX, e.offsetY);
        S.eraseHover = ee && ee.kind !== "room" ? ee : null;
        if (S.action === "erase" && S.eraseHover) (0, interactionLocals.strokeErase)(S.eraseHover);
        render2D();
      }
      return;
    }
    if (e.pointerType === "touch" && touchPrecisionTrialOwns(e.pointerId)) {
      updateTouchPrecisionTrial(e.pointerId, e.offsetX, e.offsetY);
      return;
    }
    if (e.pointerType === "touch" && interactionLocals.pointers[e.pointerId])
      interactionLocals.pointers[e.pointerId] = { x: e.offsetX, y: e.offsetY };
    readPlanDragModifiers(e);
    notePointer(e);
    (0, interactionLocals.trackLongPress)(e);
    if (S.navigation === "pinch") {
      (0, interactionLocals.updatePinch)();
      return;
    }
    // after the bookkeeping: a second finger or Shift needs the true position
    if (stillPressing(S.action, e)) return;
    var movePoint = editable ? (0, interactionLocals.planPrecisionPoint)(e, e.offsetX, e.offsetY, null, false)
      : { x: e.offsetX, y: e.offsetY };
    var px = wx(movePoint.x, movePoint.y),
      pz = wz(movePoint.x, movePoint.y);
    sendPlanCursor(px, pz);
    /* "How far along this wall am I?" — answered for EVERY gesture, before any
       of the per-action branches return: hovering, dragging a piece, or drawing
       the next wall. It is the question you are asking whenever the cursor is
       over a wall, and it used to need a measure-tool detour. */
    updateWallProbe(px, pz);
    if (S.navigation === "pan") {
      // before the tool branches (a middle / Space drag pans under any tool); screen drag -> base-frame shift rotated by −planRot
      var pa = -planRotRad();
      var dpx = e.offsetX - S.panStart.px, dpy = e.offsetY - S.panStart.py;
      // A finger that moves the drawing chooses nothing: what was selected stays selected.
      if (S.touchDrag && !S.panStart.moved && Math.hypot(dpx, dpy) > 8) {
        S.panStart.moved = true;
        if (S.sel !== interactionLocals.preTouchSel) select(interactionLocals.preTouchSel || null);
      }
      S.OX = S.panStart.ox + dpx * Math.cos(pa) - dpy * Math.sin(pa);
      S.OY = S.panStart.oy + dpx * Math.sin(pa) + dpy * Math.cos(pa);
      render2DViewport();
      return;
    }
    if (editable && S.action === "fitcab") { fitCabMove(px, pz); return; }
    if (editable && S.tool === "fitcab" && !S.action) { fitCabHover(px, pz); return; }
    if (editable && S.tool === "wall") {
      /* The four-way overlay and snap mark follow the cursor from the moment
         the tool is armed — not only after the first click — so you can read
         distances to walls and objects before placing the start corner. */
      if (S.drawing && S.drawFrom != null) {
        /* Once a dimension is being typed the keyboard owns the endpoint: a
           nudge of the mouse must not silently overwrite the number just
           entered. Same rule as every CAD's dynamic input. */
        if (entryOpen()) return;
        var p = snapWallPoint(px, pz, S.drawFrom);
        S.previewPt = { x: p.x, z: p.z };
        requestRenderHUDVisual(); // band, dims, angle arc, snap mark, probe: HUD only (auto-pan paints in full)
        return;
      }
      var p0 = snapPoint(px, pz, null);
      S.previewPt = fin(p0.x) && fin(p0.z) ? { x: p0.x, z: p0.z } : null;
      requestRenderHUDVisual();
      return;
    }
    if (editable && S.tool === "walloffset") {
      if (S.offsetDraft && S.offsetDraft.hostId != null) {
        var oh = wallById(S.offsetDraft.hostId);
        if (oh) {
          S.offsetDraft.side = offsetSideFromCursor(oh, px, pz);
          S.previewPt = { x: px, z: pz };
        }
      } else {
        S.previewPt = { x: px, z: pz };
      }
      render2D();
      return;
    }
    if (S.action === "wallbite" && S.biteDraft) {
      var bWall = wallById(S.biteDraft.wall);
      var bProj = bWall && wallProject(bWall, px, pz);
      if (bProj) S.biteDraft.s1 = clamp(bProj.s, 0, wallGeom(bWall).L);
      render2D();
      return;
    }
    if (editable && (S.tool === "wallbreak" || S.tool === "walljoin" || S.tool === "wallreverse" || S.tool === "wallpaint" || S.tool === "wallbite")) {
      S.previewPt = { x: px, z: pz };
      render2D();
      return;
    }
    if (editable && S.tool === "erase") {
      S.eraseHover = pickErase(px, pz, e.offsetX, e.offsetY);
      if (S.action === "erase" && S.eraseHover) (0, interactionLocals.strokeErase)(S.eraseHover);
      render2D();
      return;
    }
    if (editable && S.tool === "arcwall") {
      var ap = snapPoint(px, pz, null);
      S.previewPt = fin(ap.x) && fin(ap.z) ? { x: ap.x, z: ap.z } : null;
      requestRenderHUDVisual(); // the arc's rubber band: HUD only, as the wall tool's
      return;
    }
    if (editable && (S.tool === "rect" || S.tool === "slabvoid")) {
      var rrp = snapPoint(px, pz, null);
      if (S.tool === "rect" && S.rectDraft && fin(rrp.x) && fin(rrp.z) && !rectFollowsPointer(rrp)) return;
      S.previewPt = fin(rrp.x) && fin(rrp.z) ? { x: rrp.x, z: rrp.z } : null;
      if (S.tool === "rect" && S.rectDraft && S.previewPt) checkRestingRoom(S.rectDraft,S.previewPt);
      requestRenderHUDVisual(); // the rectangle's ghost: HUD only, as the wall tool's
      return;
    }
    if (editable && S.tool === "roomstamp") {
      S.previewPt = fin(px) && fin(pz) ? { x: px, z: pz } : null;
      updateRoomGhost(px, pz);
      render2D();
      return;
    }
    if (editable && S.placeType && (!S.tool || S.tool === "select")) {
      // the raw point: the click seats the piece itself (placeFurnAt), not on corners
      S.previewPt = { x: px, z: pz };
      S.snapGuides = [];
      requestRenderHUDVisual(); // the ghost is drawn on the HUD
      return;
    }
    if (editable && (S.tool === "door" || S.tool === "window" || S.tool === "passage")) {
      S.previewPt = { x: px, z: pz };
      render2D(); // the ghost, and the direct-touch lens, while sliding along its host
      return;
    }
    // placeholder-point tool: ghost the snapped landing spot (snapPoint also
    // fills S.snapGuides, so the alignment run to a corner is visible too)
    if (editable && S.tool === "point") {
      var pp = snapPoint(px, pz, null);
      S.markerPreview = fin(pp.x) && fin(pp.z) ? planPickSurface(pp, px, pz) : null;
      render2D();
      return;
    }
    // MEP route rubber-band + CAD angle readout
    if (editable && S.tool === "mepRoute") {
      var mr = ensureMEP();
      if (mr.route && mr.route.pts.length) {
        var last = mr.route.pts[mr.route.pts.length - 1];
        var res = routeResolve(last, px, pz);
        // delta angle vs. the previous committed segment
        if (mr.route.pts.length >= 2) {
          var pv = mr.route.pts[mr.route.pts.length - 2];
          var pang = Math.atan2(last.z - pv.z, last.x - pv.x);
          var da = Math.abs(((res.ang - pang) * 180) / Math.PI);
          da = da % 360; if (da > 180) da = 360 - da;
          res.dAng = Math.round(da);
        }
        // in wall-follow mode show the path that will actually be committed,
        // recomputed only when the resolved end has really moved
        if (mr.wallRoute) {
          var pk = Math.round(res.x) + "," + Math.round(res.z);
          if (mr.route._pk !== pk) {
            mr.route._pk = pk;
            mr.route.previewPath = wallPath(last, res, mr.layer);
            mr.route.previewBlocked = !mr.route.previewPath;
          }
        } else { mr.route.previewPath = null; mr.route.previewBlocked = false; }
        mr.route.preview = res;
        render2D();
      }
      return;
    }
    // MEP drag (node / vertex / whole run)
    if (S.action === "mep" && S.mepDrag) {
      if (!dragMEP(px, pz, commitPending)) return;
      S.mep3D = true; // a device or run moved: only the conduits change in 3D
      // flow animating: the overlay is on the HUD, the model canvas did not change
      if (mepOverlayOnHud()) requestRenderHUD(); else render2D();
      return;
    }
    // always-on distance overlay: track the cursor + the item under it while
    // idle on the select tool (over empty floor it measures from the point).
    if (!S.action && (!editable || S.tool === "select")) {
      /* Hover follows the FOCUSED layers only — rank 0, not merely "hittable".
         Rank 1 stays clickable on purpose, but hover is the readout that runs
         with no click at all, and a hover card that keeps inspecting the wall
         while you are aiming at the TV in front of it re-creates exactly the
         problem the two-pass pick chain removes. So each band below asks for
         rank 0 rather than reusing the hit test's Infinity gate. */
      var focus = {
        structure: layerRank("structure") === 0,
        furniture: layerRank("furniture") === 0,
        annotations: layerRank("annotations") === 0,
      };
      S.hoverItem = focus.furniture ? furniturePickAt(px, pz) : null;
      S.hoverPt = { x: px, z: pz };
      // a point under the cursor reads itself out without being selected —
      // same precedence as the click path, where a point wins over the piece
      // standing on it
      S.hoverMarker = focus.annotations ? hitMarker(px, pz, inputScale()) : null;
      // ...and a corner under it reads out the same way, so "what meets here,
      // at what angle" is answerable without clicking anything
      S.hoverNode = focus.structure && S.hoverMarker == null ? hitNode(px, pz) : null;
      // ...and a wall under it lights its own numbers in the dimension chains
      // outside the plan, so which of those numbers is this wall is never a
      // matter of counting walls (js/plan2d/dim_chains.js). Any clickable wall,
      // not only a focused one: lighting a number outside the plan opens no
      // card, so it cannot get in the way of what is being aimed at
      S.hoverWall = !S.hoverItem && S.hoverMarker == null && S.hoverNode == null
        ? hitWall(px, pz) : null;
      // Constraint labels are real pick targets, so hovering one must reveal
      // the same relation that a click would select (and the same row in the
      // side panel). Screen coordinates are used because pickCon records the
      // exact boxes rendered by the canvas.
      var hoverCon = focus.annotations ? pickCon(e.offsetX, e.offsetY) : null;
      setConstraintHover(hoverCon);
      plan.style.cursor = hoverCon ? "pointer" : "default";
      // hovering the selected wall highlights the half you'd be resizing
      S.wallHoverHalf =
        focus.structure && S.sel && S.sel.kind === "wall" && hitWall(px, pz) === S.sel.ref
          ? wallHalfAt(S.sel.ref, px, pz)
          : null;
      /* Passing over a glowing corner lights up its row in the warning list —
         and hovering that row lights up the corner. Same field, both ways
         round, so the plan and the list are never telling different stories. */
      var hoverWarn = focus.annotations ? hitWarning(px, pz, tolCm(14)) : null;
      var hk = hoverWarn ? hoverWarn.key : null;
      if (hk !== S.warnHover) {
        S.warnHover = hk;
        syncWarnHighlight();
      }
      if (modelHoverUnchanged()) requestRenderHUDVisual(); else render2D();
      return;
    }
    if (!S.action) return;
    // dragging a placeholder point: same drafting snap as placing it, and the
    // object standing on it comes along (moveMarker carries it)
    if (S.action === "marker" && S.sel && S.sel.kind === "marker") {
      commitPending();
      var mps = snapPoint(px - S.dragOff.x, pz - S.dragOff.z, null);
      // the plan edits x/z only — a point's height belongs to the elevations
      moveMarker(S.sel.ref, mps.x, S.sel.ref.y, mps.z);
      touchItem3D(markerItem(S.sel.ref), "move");
      render2DObjectMove();
      return;
    }
    if (S.action === "slabvoid" && S.sel && S.sel.kind === "slabvoid") {
      commitPending();
      var snapped = snapPoint(px - S.dragOff.x, pz - S.dragOff.z, null);
      S.sel.ref.x = snapped.x;
      S.sel.ref.z = snapped.z;
      S.dirty3D = true;
      render2D();
      return;
    }
    if (S.action === "itemRotate") return void itemRotateMove(e, px, pz);
    if (S.action === "item" && S.sel && (S.sel.kind === "item" || S.sel.kind === "items")) {
      // Alt suspends automatic facing for this drag only.
      S.orientHold = !!e.altKey;
      var tx = px - S.dragOff.x, tz = pz - S.dragOff.z, moved = false;
      if (S.sel.kind === "items") moved = movePlanItemGroup(tx, tz);
      else moveItemTo(S.sel.ref, tx, tz, {
        released: interactionLocals.releasedRiders,
        onMove: () => { moved = true; armDragProxy(true); },
      });
      // nothing but the piece's own transform moved — a whole-scene rebuild per
      // pointermove is what made dragging feel like it lagged a second behind.
      // While a snap holds the piece in place nothing in the model changed
      // (the stack label and snap flash are HUD), so the spatial index stays
      // valid too; before the piece first moves the drag proxy is not up yet,
      // and render2D() would repaint the whole plan on every move of the hold.
      if (moved) render2DObjectMove();
      else requestRenderHUDVisual();
      return;
    }
    if (S.action === "node" && S.nodeDrag) {
      var ni = S.nodeDrag.node;
      if (!S.nodes[ni]) return;
      if (pinnedNodes()[ni] || S.nodes[ni].locked) return;
      commitPending();
      if (gripModeMove(e, px, pz)) return; // Rotate / Move grip modes (Tab)
      const active = S.walls.filter(w => w.a === ni || w.b === ni).map(w => w.id);
      // Every wall meeting this corner is a valid angle reference, plus the
      // corner itself so it can't snap onto its own position. Using only the
      // first neighbour (as this did) let one edge of a rectangle stay square
      // while the other drifted off-angle.
      var connected = [ni];
      S.walls.forEach(function (w) {
        if (w.a === ni) connected.push(w.b);
        if (w.b === ni) connected.push(w.a);
      });
      var before = snapshotNodes();
      // same rule as the wall tool: dropped near a wall's own corner, it IS
      // that corner — splitting there would leave a stub with no length
      var p = resolveLanding(snapPoint(px, pz, connected));
      if (p.node != null) {
        S.nodeDrag.landOn = null; // a corner-to-corner weld is not a wall landing
        S.nodes[ni].x = S.nodes[p.node].x;
        S.nodes[ni].z = S.nodes[p.node].z;
        auditDragProxy(before);
        if (canWeld(p.node, ni, active)) {
          weldNodes(p.node, ni);
          S.nodeDrag.topologyChanged = true;
          // a weld renumbers S.nodes, and the proxy's corner list is indices —
          // there is nothing to remap it to, so the gesture finishes unproxied
          dropDragProxy();
          ni = p.node;
          if (!S.nodeDrag.wall) select({ kind: "node", ref: ni });
          S.nodeDrag.node = ni;
        }
      } else if (p.wall || p.walls?.length) {
        /* Dropping a corner onto a wall joins it there — but that join is a
           topology commit (a split AND a weld), and doing it on every
           pointermove shredded the host. Each frame split what was left of it
           again: dragging one corner of a room along the wall next to it left a
           chain of stubs, a pile of coincident corners and a shape that no
           longer closed. Preview it as a plain move, remember the host, and
           commit once when the gesture ends. */
        S.nodes[ni].x = p.x;
        S.nodes[ni].z = p.z;
        if (p.wall) S.nodeDrag.landOn = p.wall.id;
        else S.nodeDrag.landOn = { x: p.x, z: p.z, walls: p.walls };
        auditDragProxy(before);
      } else {
        S.nodes[ni].x = p.x;
        S.nodes[ni].z = p.z;
        S.nodeDrag.landOn = null;
        auditDragProxy(before);
      }
      S.dirty3D = true;
      refreshDraggedWall();
      render2D();
      return;
    }
    /* Whole-wall translation. Both corners move by the same vector, so the
       wall itself is not being re-dimensioned — only whatever else hangs off
       those corners is. Alignment works like the room drag: the pair of
       corners snaps to any other corner they line up with, so a wall slid
       across the plan still lands square with the rest of it. */
    if (S.action === "wall" && S.wallDrag) {
      var wd = S.wallDrag;
      var wdx = Math.round((px - wd.sx) / SNAP_GRID) * SNAP_GRID,
        wdz = Math.round((pz - wd.sz) / SNAP_GRID) * SNAP_GRID,
        WTHR = 12 / inputScale();
      // A side handle has one degree of freedom. Remove off-axis pointer
      // motion before angle snapping, otherwise symmetry can turn it into an
      // unwanted change of the room's width or depth.
      if (wd.edge) { if (wd.edge.axis === "x") wdz = 0; else wdx = 0; }
      var mine = {};
      wd.orig.forEach(function (o) {
        mine[o.i] = 1;
      });
      var oxs = [],
        ozs = [],
        used = usedNodes();
      for (var uk in used) {
        if (mine[uk]) continue;
        oxs.push(S.nodes[uk].x);
        ozs.push(S.nodes[uk].z);
      }
      var wxs = wd.orig.map(function (o) {
          return o.x + wdx;
        }),
        wzs = wd.orig.map(function (o) {
          return o.z + wdz;
        });
      var wax = snapAdj(
        [Math.min.apply(null, wxs), Math.max.apply(null, wxs)],
        oxs,
        WTHR,
      );
      var waz = snapAdj(
        [Math.min.apply(null, wzs), Math.max.apply(null, wzs)],
        ozs,
        WTHR,
      );
      var moveX = wdx + wax,
        moveZ = wdz + waz,
        base = {
          a: { x: wd.orig[0].x, z: wd.orig[0].z },
          b: { x: wd.orig[1].x, z: wd.orig[1].z },
        },
        symmetryOn =
          S.osnap !== false &&
          (!S.snapKinds || S.snapKinds.symmetry !== false),
        equal = symmetryOn
          ? equalWallAngleTranslation(wd.wall, base, moveX, moveZ)
          : null,
        strength = fin(S.snapStrength) ? S.snapStrength : 1,
        catchDist = (8 * strength) / inputScale(),
        previewDist = (28 * strength) / inputScale();
      S.wallAngleGuide = null;
      if (equal && equal.correction <= previewDist) {
        var caught = equal.correction <= catchDist;
        S.wallAngleGuide = {
          wall: wd.wall,
          pair: equal.pair,
          angleA: caught ? equal.angle : equal.rawA,
          angleB: caught ? equal.angle : equal.rawB,
          correctionX: equal.correctionX,
          correctionZ: equal.correctionZ,
          snapped: caught,
        };
        if (caught) {
          moveX = equal.dx;
          moveZ = equal.dz;
        }
      }
      /* A room-edge drag is the same move with two rules on it: the side may
         only travel along its own normal, and it may not be pushed so far in
         that the room stops being one. Applied here rather than at the start
         so the grid quantisation and the equal-angle snap above still get
         their say about how far along that normal it lands. */
      if (wd.edge) {
        if (wd.edge.axis === "x") moveZ = 0; else moveX = 0;
        var lim = wd.limit;
        if (lim) {
          var from = wd.edge.axis === "x" ? wd.orig[0].x : wd.orig[0].z;
          var to = from + (wd.edge.axis === "x" ? moveX : moveZ);
          if (lim.sign * (to - lim.opposite) < lim.minSpan) {
            to = lim.opposite + lim.sign * lim.minSpan;
            if (wd.edge.axis === "x") moveX = to - from; else moveZ = to - from;
          }
        }
      }
      const pins = pinnedNodes();
      if (wd.orig.some(o => pins[o.i] || S.nodes[o.i].locked)) return;
      commitPending();
      var beforeWall = snapshotNodes();
      wd.orig.forEach(function (o) {
        S.nodes[o.i].x = o.x + moveX;
        S.nodes[o.i].z = o.z + moveZ;
      });
      auditDragProxy(beforeWall);
      S.dirty3D = true;
      render2D();
      return;
    }
    if (S.action === "opening" && S.sel && S.sel.kind === "opening") {
      var o = S.sel.ref,
        w = wallById(o.wall),
        gm = wallGeom(w);
      const station = snapOpeningStation(w, openingDragStation(w, px, pz, gm) - S.dragOff.s, o.width, S, 8 / inputScale(), o, true);
      if (station === o.s) return;
      commitPending();
      o.s = station;
      S.dirty3D = true;
      render2D();
      return;
    }
    if (S.action === "room" && S.dragRoom) {
      if (!S.dragRoom.started) {
        if (Math.hypot(px - S.dragRoom.sx, pz - S.dragRoom.sz) * inputScale() < 3) return;
        const pins = pinnedNodes();
        if (S.dragRoom.orig.some(o => pins[o.i] || S.nodes[o.i].locked)) return;
        S.dragRoom.started = true;
      }
      commitPending();
      var dx = Math.round((px - S.dragRoom.sx) / SNAP_GRID) * SNAP_GRID,
        dz = Math.round((pz - S.dragRoom.sz) / SNAP_GRID) * SNAP_GRID,
        THR = 12 / inputScale();
      var inR = {};
      S.dragRoom.orig.forEach(function (o) {
        inR[o.i] = 1;
      });
      var ox = [],
        oz = [],
        u = usedNodes();
      for (var k in u) {
        if (inR[k]) continue;
        ox.push(S.nodes[k].x);
        oz.push(S.nodes[k].z);
      }
      var xs = S.dragRoom.orig.map(function (o) {
          return o.x + dx;
        }),
        zs = S.dragRoom.orig.map(function (o) {
          return o.z + dz;
        });
      var ax = snapAdj(
        [Math.min.apply(null, xs), Math.max.apply(null, xs)],
        ox,
        THR,
      );
      var az = snapAdj(
        [Math.min.apply(null, zs), Math.max.apply(null, zs)],
        oz,
        THR,
      );
      /* The same magnet the preset tool places rooms with.
       *
         snapAdj above lines the room's bounding box up with other CORNERS, so
         it only helps when something already sits at that exact coordinate.
         Pushing a room against the side of a longer wall — the "drag them
         together until they share a wall" gesture this whole feature is for —
         matched nothing, and the room came to rest two or three centimetres
         off. Two or three centimetres is worse than either touching or being
         clearly apart: the drop's weld tolerance is 2 cm, so it looks joined
         and is not.

         So the dock solver gets first refusal, exactly as it does while
         stamping, and only falls back to the corner alignment. Its own walls
         are excluded, or the room would dock against itself.

         A corridor answer is allowed here too, and drawn while the drag is
         still live: hold a room roughly a corridor's width off a wall and the
         hallway that would be built appears in the gap, outlined, before
         anything is committed. That preview is the whole licence for the mode
         — a room springing into existence on release that the user was never
         shown would be the app inventing geometry. */
      var roomRect = {
        x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs),
        z0: Math.min.apply(null, zs), z1: Math.max.apply(null, zs),
      };
      var roomDock = solveDock(S, roomRect, {
        snap: 40 * (fin(S.snapStrength) ? S.snapStrength : 1),
        skipWalls: roomOwnWalls(S.dragRoom),
      });
      if (roomDock) { ax = roomDock.dx; az = roomDock.dz; }
      S.dragRoom.dock = roomDock;
      /* The gap is measured from where the room is ABOUT to be, not where the
         pointer left it — the snap above is part of the proposal. */
      S.dragRoom.corridor = roomDock && roomDock.mode === "corridor"
        ? corridorRect(translateRect(roomRect, roomDock.dx, roomDock.dz), roomDock)
        : null;
      S.dragRoom.orig.forEach(function (o) {
        S.nodes[o.i].x = o.x + dx + ax;
        S.nodes[o.i].z = o.z + dz + az;
      });
      moveRoomItems(S.dragRoom, dx + ax, dz + az);
      if (S.dragRoom.corridor && !corridorHasBothWalls(S.dragRoom.corridor, S.dragRoom.dock)) S.dragRoom.corridor = null;
      S.dirty3D = true;
      render2D();
      return;
    }
  };
  interactionLocals.planMove = guardPlanMove(interactionLocals.planMove);
}

function guardPlanMove(move) {
  return e=>{
    const gesture = interactionLocals.wallGesture;
    const running = gesture?.running;
    if (gesture) gesture.running = true;
    try {
      if (gesture && e.pointerId != null && e.pointerId !== gesture.pointerId) return;
      return move(e);
    } catch (error) {
      gesture?.cancel();
      throw error;
    } finally {
      if (gesture) gesture.running = running;
    }
  };
}

export { wirePlanMove };

// A full trial can checkpoint a large plan. During movement draw only the
// rubber band. Each pointer sample is a fresh object, also after typing.
let roomTimer;
function checkRestingRoom(start,point) {
  clearTimeout(roomTimer);
  point.roomPending = true;
  roomTimer = setTimeout(()=>{
    if (S.tool!=="rect" || S.rectDraft!==start || S.previewPt!==point) return;
    delete point.roomPending;
    point.roomPreview = roomDraftBounds(S,start,point,resolveWallDrawDefaults(),undefined,roomCreateEnvironment());
    requestRenderHUDVisual();
  },80);
}
