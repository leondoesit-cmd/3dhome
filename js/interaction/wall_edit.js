/* The planner's new-dimension far-side picking and structural wall edits, split
   out of js/interaction.js. It shares the editor's state through live imports
   from ../interaction.js. */
import { applyDefaultLayers } from "../wall_limits.js";
import { executeCommand, executeCommandBatch, itemDuplicateCommand, plannerCommand, prepareCommand, previewPrepared } from "../commands/index.js";
import { applyPreset } from "../catalog/app_preset.js";
import { reseatHeldItems } from "../item_align.js";
import { captureClear, captureLock } from "../constraint_engine.js";
import { FURN, itemVSpan, mkItem } from "../furniture.js";
import { detectRooms, hiddenSets, nearestWallLanding, openingAtWallPosition, wallById, wallClearLength, wallGeom, wallNodeGeom, wallNodeFromAxis, wallOutline, wallPointAt, wallProject, wallTangentAt } from "../geometry.js";
import { captureHistorySession, gestureSelection, prepareHistoryGesture, currentHistoryId, pushHistory, restoreHistorySession } from "../history.js";
import { t } from "../i18n.js";
import { hitItem, hitNode, hitOpening, hitRoom, hitWall } from "../interaction/hit_test.js";
import { afterPlacementCommandBatch, beforePlacementCommandBatch, cleanupPlacementCommandBatch, commitItemPlacement, deleteRoom, normalizedRotation, ownedNodeAnchor, validatePlacementRelations, weldNodes } from "../interaction/layout_drag.js";
import { cancelFirstLanding, setTool } from "../interaction/mep_tools.js";
import { wallJoinTolerance } from "../interaction/wall_snap.js";
import { itemCategory, itemCategoryLocked } from "../item_categories.js";
import { applyAutoFace } from "../item_orient.js";
import { aiCanMove, canDrag, isLayerLocked, layerOf, layerRank } from "../layers.js";
import { afterWallEdit, beginPointerEdit, captureWallLocks, guardWallEdit, preserveWallLandings, pointerEdit, refuseWallEdit, splitDependencies } from "../wall_protection.js";
import { deleteMarker, hitMarker } from "../markers.js";
import { deleteMEP, detachNodesFromWalls, hitMEP } from "../mep.js";
import { newPiecesFit } from "./placement_preview.js";
import { canonicalPlacementItem, canonicalPlacementWall, placementWallFingerprint } from "../placement_resolver.js";
import { pruneKeptRefs } from "../item_keep_edit.js";
import { leaveEditorsOf } from "../pro_shell.js";
import { render2D } from "../plan2d.js";
import { inputIs3D, inputScale, wx, wz } from "../planner_input.js";
import { captureProtectedStructure, generatedChangePermission, validateProtectedStructure } from "../redesign.js";
import { hitSlabOpening, removeSlabOpening } from "../slab_openings.js";
import { findSupport, orphanChildren, releaseLockedRiders } from "../stack.js";
import { removeStairVoids } from "../stair_floors.js";
import { S, uid, previewingWalls } from "../wall_context.js";
import { canEditPlan, validateDraftTargets, rememberDraftHost, fin } from "../state.js";
import { renderWarnPanel } from "../ui_warn.js";
import { fillProps, flash, refreshTree, select } from "../ui.js";
import { itemUserUnpickable, refLocked, userLayerOf } from "../user_layers.js";
import { settleRelation } from "../ui/wall_edit_actions.js";
import { afterPress } from "./after_press.js";
import { offerWallDistance } from "../ui/wall_distance_dialog.js";
import { addDistance, addJointAngle, addMidpoint, addOpeningAlign, addPointOnLine, addPointWallDistance, addSymmetric, addWallAngle, addWallRelation, conCurrent, nodeAnchor, prepareStableAnchors, pruneCons, rehomeAnchorOwner, removeCon, setConReport, stabilizeOpeningCornerRefs } from "../wall_constraints.js";
import { normalizeWallKind, openingAtLanding, wallIntersections, projectToWall, splitWallCurve, wallHeights, wallSplitEndpoint } from "../wall_curves.js";
import { wallPhase, setWallDatum } from "../wall_types.js";
import { fusedWallZones } from "../wall_face_finish.js";
import { WALL_LOOK_FIELDS } from "../zone_spans.js";
import { PLANNER_COMMAND_HISTORY, pickCon } from "../interaction.js";
import { conLabelText } from "../wall_constraints.js";

/* ---- picking the far side of a new dimension ----------------------------
   startConPick() is called by the wall inspector with the wall the dimension
   belongs to and which kind is being authored; the next click on the plan
   resolves the target and creates the constraint. Everything about WHAT gets
   picked is decided here rather than in the UI module, because only this file
   knows how a plan coordinate becomes a corner, a wall or a reference point. */
export function startConPick(kind, wall, end, report = false) {
  if (!wall) return false;
  S.conPick = { kind: kind, wall: wall.id, end: end === "b" ? "b" : "a", report: !!report };
  setTool("select");
  render2D();
  return true;
}

/* Armed pick for "line this opening up with that one": the second opening is
   a piece of geometry on another wall, so it is clicked, not chosen from a
   list. */
export function startOpeningAlignPick(opening, axis) {
  if (!opening) return false;
  S.conPick = { kind: "openAlign", opening: opening.id, axis: axis === "z" ? "z" : "x" };
  setTool("select");
  render2D();
  fillProps();
  return true;
}

/* The same armed-pick flow, started from a pair of selected CORNERS instead of
   a selected wall. Symmetry is the case that needs it: two corners are only
   half the relation — the mirror line is a third piece of geometry, and there
   is no honest way to name a wall in a dropdown. */
export function startNodeConPick(kind, nodes) {
  if (!nodes || nodes.length !== 2) return false;
  S.conPick = { kind: kind, nodes: nodes.slice() };
  setTool("select");
  render2D();
  fillProps();
  return true;
}
export function endConPick(msg) {
  S.conPick = null;
  if (msg) flash(msg, "error");
  render2D();
  fillProps();
}
export function conPickActive() {
  return !!S.conPick;
}

function finishConPick(px, pz) {
  if (!canEditPlan() || !validateDraftTargets(() => flash(t("draft_removed"), "error"))) return;
  var pick = S.conPick;

  /* An opening-alignment pick resolves against another OPENING, not a wall or
     a corner, so it is answered before either of those hit tests. */
  if (pick.kind === "openAlign") {
    var other = hitOpening(px, pz);
    if (!other || other.id === pick.opening) return endConPick(t("wc_needOpening"));
    var alignMade = addOpeningAlign(pick.opening, other.id, pick.axis, pushHistory);
    if (!alignMade) return endConPick(t("wc_failed"));
    S.conPick = null;
    var openResult = settleRelation(alignMade.id);
    S.dirty3D = true;
    render2D();
    fillProps();
    refreshTree();
    renderWarnPanel(true);
    flash(openResult.unresolved
      ? t("wc_unresolved", { n: openResult.unresolved })
      : t("wc_added", { v: t("wc_openAlign") }), openResult.unresolved ? "error" : undefined);
    return;
  }

  /* Picks armed from a corner pair resolve their third piece of geometry
     here. Handled before the wall-based picks below because these carry no
     `wall` at all — they were started from a selection of corners. */
  if (pick.nodes) {
    var axisWall = hitWall(px, pz);
    if (!axisWall) return endConPick(t("wc_needWall"));
    pushHistory();
    var symA = ownedNodeAnchor(pick.nodes[0]),
      symB = ownedNodeAnchor(pick.nodes[1]),
      symMade = addSymmetric(symA, symB, {
        k: pick.kind === "symmetricPerp" ? "perp" : "wall",
        id: axisWall.id,
      });
    if (!symMade) return endConPick(t("wc_failed"));
    S.conPick = null;
    var symResult = settleRelation(symMade.id);
    S.dirty3D = true;
    render2D();
    fillProps();
    refreshTree();
    renderWarnPanel(true);
    flash(symResult.unresolved
      ? t("wc_unresolved", { n: symResult.unresolved })
      : t("wc_added", { v: t("wc_addSymmetric") }), symResult.unresolved ? "error" : undefined);
    return;
  }

  var w = wallById(pick.wall);
  if (!w) return endConPick(null);
  if (pick.kind !== "offset") pushHistory();
  var made = null;

  if (pick.kind === "dist") {
    // a corner first, then a reference point — the two things a distance can
    // sensibly be measured to. A bare wall has no single point to measure to.
    var ni = hitNode(px, pz),
      target = null;
    if (ni != null) {
      var own = S.walls.find(function (q) {
        return q.a === ni || q.b === ni;
      });
      if (own) target = { k: "wall", id: own.id, end: own.a === ni ? "a" : "b" };
    }
    if (!target) {
      var mk = hitMarker(px, pz, inputScale());
      if (mk) target = { k: "marker", id: mk.id };
    }
    if (!target) return endConPick(t("wc_needPoint"));
    var from = { k: "wall", id: w.id, end: pick.end };
    // the wall's own end must not be measured to itself
    if (target.k === "wall" && target.id === w.id && target.end === pick.end)
      return endConPick(t("wc_needPoint"));
    // hold the TARGET and drive this wall's corner: the user selected this
    // wall, so this wall is the thing they expect to move
    made = addDistance(target, from, null, "a");
  } else if (pick.kind === "angle") {
    var other = hitWall(px, pz);
    if (!other || other.id === w.id) return endConPick(t("wc_needWall"));
    // the joint is whichever corner the two walls share
    var shared = null;
    [w.a, w.b].forEach(function (n) {
      if (other.a === n || other.b === n) shared = n;
    });
    if (shared == null) return endConPick(t("wc_needJoint"));
    var jointAn = { k: "wall", id: w.id, end: w.a === shared ? "a" : "b" };
    // the wall that was clicked is held; the selected one swings
    made = addJointAngle(jointAn, other.id, w.id, null, { report: pick.report });
  } else if (pick.kind === "offset") {
    var ref = hitWall(px, pz);
    if (!ref || ref.id === w.id) return endConPick(t("wc_needWall"));
    afterPress(() => { const said = offerWallDistance(w.id, ref.id); if (said !== true) flash(said || t("wc_failed"), "error"); });
    return endConPick(null);
  } else if (pick.kind === "pointWall") {
    var distRef = hitWall(px, pz);
    if (!distRef || distRef.id === w.id) return endConPick(t("wc_needWall"));
    made = addPointWallDistance(nodeAnchor(pick.end === "b" ? w.b : w.a, w.id, pick.end), distRef.id);
  } else if (pick.kind === "wallAngle") {
    var angRef = hitWall(px, pz);
    if (!angRef || angRef.id === w.id) return endConPick(t("wc_needWall"));
    made = addWallAngle(w.id, angRef.id, null);
  } else if (pick.kind === "midpoint" || pick.kind === "pointOnLine") {
    var lineRef = hitWall(px, pz);
    if (!lineRef || lineRef.id === w.id) return endConPick(t("wc_needWall"));
    var cornerAn = nodeAnchor(pick.end === "b" ? w.b : w.a, w.id, pick.end);
    made = pick.kind === "midpoint"
      ? addMidpoint(cornerAn, lineRef.id)
      : addPointOnLine(cornerAn, lineRef.id);
  } else {
    var relationRef = hitWall(px, pz);
    if (!relationRef || relationRef.id === w.id) return endConPick(t("wc_needWall"));
    made = addWallRelation(pick.kind, w.id, relationRef.id);
  }

  if (!made) return endConPick(t("wc_failed"));
  if (pick.report) setConReport(made.id, true);
  S.conPick = null;
  /* Numeric dimensions are seeded from the geometry as drawn. Geometric
     relations (parallel/perpendicular/etc.) still need a solve here; without
     it they were created red and inert until some unrelated later edit. */
  var madeResult = made.report || made.type === "offset" || made.type === "dist"
    ? { unresolved: 0 } : settleRelation(made.id);
  S.dirty3D = true;
  render2D();
  fillProps();
  refreshTree();
  renderWarnPanel(true);
  flash(madeResult.unresolved
    ? t("wc_unresolved", { n: madeResult.unresolved })
    : t("wc_added", { v: Math.round(conCurrent(made) || 0) }), madeResult.unresolved ? "error" : undefined);
}

/* Which half of `w` the point (px,pz) falls in — "a" (the a-end half) or "b".
   Used by the plan to let you pick which end a typed length edit moves. */
export function wallHalfAt(w, px, pz) {
  var g = wallGeom(w), projected = wallProject(w, px, pz);
  return (!projected || projected.s < g.L / 2) ? "a" : "b";
}

/* Split `w` at distance `s` from its a-end and return the new middle node.
   Everything that rides the wall parametrically has to be re-homed: openings
   keep their position by moving to whichever half now contains them, and MEP
   devices do the same (they resolve through `wall`+`s`, so leaving them on the
   shortened wall would slide them along it). */
function splitWallAt(w, s, shared) {
  const result = guardWallEdit(S,()=>splitPlannerWall(w,s,shared),"HOST_WALL_LOCKED",{keepsLocks:true});
  if (result?.relation && !previewingWalls()) return saySplitRelation(result.relation);
  return result?.ok === false ? null : result;
}

function splitPlannerWall(w, s, shared) {
  const g = wallGeom(w), rehome = splitDependencies(S,w,s,g.L);
  if (!rehome) return null;
  stabilizeOpeningCornerRefs(w);
  prepareStableAnchors();
  var splitPoint = wallNodeFromAxis(w, wallPointAt(w, s)), original = JSON.parse(JSON.stringify(w));
  var ni = shared ?? S.nodes.push({ x: splitPoint.x, z: splitPoint.z }) - 1;
  var oldB = w.b;
  w.b = ni;
  var w2 = {
    id: uid(),
    a: ni,
    b: oldB,
    thickness: w.thickness,
    ...wallHeights(w),
  };
  [...WALL_LOOK_FIELDS, "wallTypeId", "layers", "layersReversed", "datum", "coreFace", "kind", "phase",
   "railing", "join",
   "layerOverrides", "locked", "lock", "dimUser", "ulayer", "dimSide", "loc"].forEach(function (key) {
    if (original[key] !== undefined) w2[key] = JSON.parse(JSON.stringify(original[key]));
  });
  splitWallCurve(g, s, w, w2);
  S.walls.push(w2);
  rehome(w2);
  if (typeof window !== "undefined") {
    afterWallEdit(S,()=>window.dispatchEvent(new CustomEvent("wall-split", { detail: { from: w.id, to: w2.id } })));
  }
  rehomeAnchorOwner(oldB, w.id, w2.id, "b");
  // both halves are new dimensions the user asked for, so they hold THOSE —
  // leaving w's old full length recorded would make the next unrelated edit
  // try to restore a wall that is deliberately half as long now
  captureLock(w);
  captureLock(w2);
  // ...and neither half is holding the parent's interior span any more
  captureClear(w);
  captureClear(w2);
  return ni;
}

// A visible crossing picks the two walls. Their reference lines determine
// the one point at which both can be split without bending either wall.
function referenceCrossing(refs) {
  if (refs.length !== 2) return null;
  const walls = refs.map(ref=>wallById(ref.id));
  if (!walls.every(Boolean)) return null;
  const [a,b] = walls.map(wallNodeGeom);
  const hits = wallIntersections(a,b).filter(p=>p.ta>=-1e-9 && p.ta<=1+1e-9 && p.tb>=-1e-9 && p.tb<=1+1e-9);
  const distance = p=>Math.abs(p.ta*a.L-refs[0].s)+Math.abs(p.tb*b.L-refs[1].s);
  hits.sort((p,q)=>distance(p)-distance(q));
  const hit = hits[0];
  if (!hit) return null;
  return [hit.ta*a.L,hit.tb*b.L];
}

// Snap candidates describe intent. Resolve the whole set against current
// geometry, retaining the axis point for dimensions and the node-line point
// for topology. A pending target can outlive a split of any of its hosts.
export function resolveLanding(p, options) {
  if (!p || p.node != null) return p;
  const autoJoin = typeof options === "object" ? options.autoJoin !== false : !!options;
  const exclude = options?.exclude ?? (S.drawing ? [S.drawFrom] : []);
  let refs = p.walls?.slice() || [];
  if (p.wall && !refs.some(ref=>ref.id === p.wall.id)) refs.push({id:p.wall.id,s:p.s});
  let automatic = p.automatic;
  if (!refs.length && autoJoin && S.osnap !== false) {
    const tol = wallJoinTolerance();
    const origin = p;
    let near = nearestWallLanding(p.x,p.z,tol,exclude);
    // The angle snap can put the second point just off the start host.
    // Resolve that contact before the first split, not by moving an end later.
    if (!near && S.drawing && exclude.includes(S.drawFrom)) {
      const contact = nearestWallLanding(p.x,p.z,tol,[]);
      const endpoint = contact && wallSplitEndpoint(contact.wall,contact.s,wallGeom(contact.wall).L);
      if (contact && (!p.typedLength || endpoint != null || contact.d <= contact.wall.thickness/2 + 1e-6) &&
          (S.drawLanding || contact.wall.a === S.drawFrom || contact.wall.b === S.drawFrom))
        near = contact;
    }
    if (!near) return p;
    automatic = true;
    p = {...p,x:near.x,z:near.z};
    refs = [{id:near.wall.id,s:near.s}];
    // A typed point has no pointer snap metadata. Prefer the intersection
    // when both axes are under the target, including an arc's actual sweep.
    let best = tol;
    const a = wallGeom(near.wall);
    for (const other of S.walls) {
      if (other === near.wall || wallPhase(other) === "demolition") continue;
      const b = wallGeom(other);
      for (const hit of wallIntersections(a,b)) {
        if (hit.ta < 0 || hit.ta > 1 || hit.tb < 0 || hit.tb > 1) continue;
        // A finished corner already has its own node and measuring point.
        if (wallSplitEndpoint(near.wall,hit.ta*a.L,a.L) != null &&
            wallSplitEndpoint(other,hit.tb*b.L,b.L) != null) continue;
        const distance = Math.hypot(origin.x-hit.x,origin.z-hit.z);
        if (distance > best) continue;
        best = distance;
        refs = [{id:near.wall.id,s:hit.ta*a.L},{id:other.id,s:hit.tb*b.L}];
        p = {...p,x:hit.x,z:hit.z};
      }
    }
  }
  if (!refs.length) return p;
  const crossing = referenceCrossing(refs);
  if (refs.length === 2 && !crossing) return {...p,missing:true};
  const hosts = [];
  let blockedOpening = p.blockedOpening;
  for (const ref of refs) {
    const wall = wallById(ref.id);
    if (!wall) return {...p,missing:true};
    const g = wallGeom(wall);
    const s = crossing ? crossing[hosts.length] : fin(ref.s) ? ref.s : wallProject(wall,p.x,p.z).s;
    const end = crossing && s > 1e-6 && s < g.L-1e-6 ? null : wallSplitEndpoint(wall,s,g.L);
    const opening = automatic ? openingAtWallPosition(wall,s,0.05) : openingAtLanding(S.openings,wall,s);
    if (opening) blockedOpening = opening.id;
    const station = end === wall.a ? 0 : end === wall.b ? g.L : s;
    const axis = wallPointAt(wall,station);
    const anchor = end == null ? wallNodeFromAxis(wall,axis) : S.nodes[end];
    hosts.push({id:wall.id,s,end,anchor,station});
    if (end != null && openingAtLanding(S.openings,wall,station)) blockedOpening = true;
  }
  if (crossing) hosts.sort((a,b)=>Number(b.end != null)-Number(a.end != null));
  const first = hosts[0], wall = wallById(first.id);
  const anchor = first.anchor;
  const resolved = {...p,automatic,anchor,blockedOpening,hosts};
  if (hosts.length > 1) return {...resolved,walls:hosts,wall:null};
  if (first.end != null) return {...resolved,x:anchor.x,z:anchor.z,node:first.end,wall:null,walls:undefined};
  return {...resolved,wall,s:first.s,walls:undefined};
}

export function draftLanding(p) {
  const point = p.anchor || p;
  const draft = {x:point.x,z:point.z,automatic:p.automatic};
  const refs = p.hosts?.map(ref => rememberDraftHost(wallById(ref.id),ref));
  if (refs?.length > 1) draft.walls = refs;
  else if (refs?.length) Object.assign(draft,{host:refs[0],wallId:refs[0].id,s:refs[0].s});
  return draft;
}

// Record the opening in the host's local coordinates before splitting.
export function landingClearance(p, typed = false) {
  if (!p?.hosts || (!p.automatic && !typed)) return [];
  return p.hosts.flatMap(ref => {
    const wall = wallById(ref.id);
    const tangent = wallTangentAt(wall,ref.station);
    return S.openings.filter(o => o.wall === wall.id).map(o => ({
      tangent, anchor:wallPointAt(wall,ref.station), depth:wall.thickness/2,
      delta:o.s-ref.station, half:o.width/2
    }));
  });
}

// Free strokes and existing corners have no automatic landing metadata.
export function openingClearance() {
  return S.openings.flatMap(o => {
    const wall = wallById(o.wall);
    if (!wall) return [];
    return [{tangent:wallTangentAt(wall,o.s), anchor:wallPointAt(wall,o.s),
      depth:wall.thickness/2, delta:0, half:o.width/2}];
  });
}

// Clip the finished outline to the host strip. At an oblique join the
// intersection with the face can extend beyond the projected end cap.
function hitsOpening(outline, {tangent,anchor,depth,delta,half}) {
  const points = outline.map(p=>{
    const x = p.x-anchor.x, z = p.z-anchor.z;
    return {s:x*tangent.x+z*tangent.z, d:z*tangent.x-x*tangent.z};
  });
  let lo = Infinity, hi = -Infinity;
  function include(s) {
    lo = Math.min(lo,s);
    hi = Math.max(hi,s);
  }
  for (const [i,p] of points.entries()) {
    const q = points[(i+1)%points.length];
    if (Math.abs(p.d) <= depth+1e-6) include(p.s);
    for (const face of [-depth,depth]) {
      if ((p.d-face)*(q.d-face) < 0) include(p.s+(q.s-p.s)*(face-p.d)/(q.d-p.d));
    }
  }
  return lo < delta+half-1e-6 && hi > delta-half+1e-6;
}

export function blockedWallBody(made, start, end) {
  if (!start.length && !end.length) return false;
  const outline = wallOutline(made);
  if (!outline || ![...start,...end].some(ref=>hitsOpening(outline,ref))) return false;
  refuseWallEdit(S,"wall_end_in_opening");
  return true;
}

export function guardedWallTool(edit, drawing = false) {
  const result = guardWallEdit(S,drawing ? () => preserveWallLandings(S,edit) : edit,"HOST_WALL_LOCKED",{
    checkpoint:PLANNER_COMMAND_HISTORY.checkpoint, force:drawing, preview:previewingWalls(), detached:previewingWalls()
  });
  if (previewingWalls()) return result;
  if (result?.relation) return saySplitRelation(result.relation);
  if (result?.reason === "OPENING_BLOCKED" && !pointerEdit(S)) {
    if (S.drawing && !S.drawWalls.length) cancelFirstLanding();
    flash(t("wall_end_in_opening"), "error");
  }
  if (result?.reason === "LANDING_CHANGED" && !pointerEdit(S)) {
    flash(t("wall_opening_blocked"), "error");
    render2D();
  }
  if (result?.reason === "LENGTH_BLOCKED" && !pointerEdit(S)) {
    cancelFirstLanding();
    flash(t("wall_edit_blocked"),"error");
  }
  if (["HOST_WALL_LOCKED","ROOM_LOCKED","wallLocked","layerLocked","lockedOpening"].includes(result?.reason)) {
    render2D();
    return sayWallLocked();
  }
  return result;
}

// A pointer gesture can contain several commands, including a split on
// press and a second landing on release. Keep one pre-press history session.
export function startWallGesture(e,cancel) {
  const gesture = beginPointerEdit(S,{
    pointerId:e.pointerId, press:{x:e.clientX,y:e.clientY}, cancel,
    prepare:prepareHistoryGesture, running:true, selection:gestureSelection()
  });
  gesture.save = selection=>{
    gesture.capture(captureWallLocks(S),()=>{
      gesture.saved = captureHistorySession(false,selection);
      return ()=>restoreHistorySession(gesture.saved,true);
    });
    return gesture.saved;
  };
  return gesture;
}

/* A new wall would cut a locked one: nothing is drawn, and the reason is said. */
export function sayWallLocked() {
  if (refuseWallEdit(S, "wall_cut_locked")) return null;
  flash(t("wall_cut_locked"), "error");
  return null;
}

export function saySplitRelation(relation) {
  flash(t("split_relation",{relation:conLabelText(relation,t)}),"error");
  return null;
}

function splitIntersectionWalls(p, pending) {
  const landing = p.hosts ? p : resolveLanding(p);
  let base = null;
  for (const ref of landing.hosts || []) {
    const wall = wallById(ref.id);
    const node = ref.end ?? splitWallAt(wall,ref.s,base);
    if (ref.end == null && pending) {
      const tail = S.walls.at(-1);
      for (const next of pending.hosts || []) {
        if (next.id !== ref.id || next.s <= ref.s) continue;
        next.id = tail.id;
        next.s -= ref.s;
      }
    }
    if (base == null) base = node;
    else if (base !== node) weldNodes(base,node);
  }
  return base;
}

function getOrMakeNode(p, pending) {
  if (p.node != null) return p.node;
  if (p.hosts?.length || p.wall || p.walls?.length) return splitIntersectionWalls(p,pending);
  S.nodes.push({ x: p.x, z: p.z });
  return S.nodes.length - 1;
}

export function resolveAfterSplit(p) {
  if (!p.hosts) return p;
  const refs = p.hosts.map(({id,s})=>({id,s}));
  return resolveLanding({...p,node:null,walls:refs,wall:null});
}

/* A corner whose place is already decided (room.create): it joins the node or
   the wall it stands on and nothing further away, so a rectangle stays one. */
function exactLanding(p, exclude) {
  var near = 0.5, found = null;
  S.nodes.some(function (n, i) {
    if (!n || exclude.indexOf(i) >= 0 || Math.hypot(n.x - p.x, n.z - p.z) > near) return false;
    if (!S.walls.some(function (w) { return w.a === i || w.b === i; })) return false;
    found = { x: n.x, z: n.z, node: i, wall: null };
    return true;
  });
  if (found) return found;
  S.walls.some(function (w) {
    if (wallPhase(w) === "demolition" || exclude.indexOf(w.a) >= 0 || exclude.indexOf(w.b) >= 0) return false;
    var hit = projectToWall(w, p.x, p.z, S.nodes); // the reference line: rooms close on nodes
    if (!hit || hit.distance > near || hit.s <= near || hit.s >= wallGeom(w).L - near) return false;
    // A room corner is already fixed. A short tail is still a real split.
    found = { x: hit.x, z: hit.z, node: null, wall: w, s: hit.s, hosts:[{id:w.id,s:hit.s,end:null}] };
    return true;
  });
  return found || p;
}

// After both landings a split may already have supplied the requested span.
export function straightSpan(a,b,spec) {
  return S.walls.find(w=>w !== spec && ((w.a===a && w.b===b) || (w.b===a && w.a===b)) &&
    wallGeom(w).kind === "line" && wallPhase(w) !== "demolition");
}

/* Planner adapter for wall.draw. The command owns validation/default values;
   this adapter exposes the existing split/weld landing machinery instead of
   duplicating topology rules in the command core. */
function materializePlannerWall(params, env, context) {
  return guardWallEdit(S,()=>buildPlannerWall(params,env,context),"HOST_WALL_LOCKED");
}

function buildPlannerWall(params, env, context) {
  context = context || {};
  var oldNodeCount = S.nodes.length;
  function land(p, exclude) {
    return env && env.exactCorners ? exactLanding(p, exclude) : resolveLanding(p, { autoJoin: true, exclude: exclude });
  }
  var a = context.fromNodeId != null ? context.fromNodeId
    : getOrMakeNode(land({ x: params.from.x, z: params.from.z }, []));
  var b = context.toLanding
    ? getOrMakeNode(context.toLanding)
    : getOrMakeNode(land({ x: params.to.x, z: params.to.z }, [a]));
  if (a === b) return { ok: false, reason: "ZERO_LENGTH_WALL" };
  var wall = {
    id: null, a: a, b: b,
    thickness: params.thickness,
    ...wallHeights(params),
    wallTypeId: params.type,
    kind: params.kind,
    loc: params.loc,
    dimSide: params.dimSide,
  };
  if (params.datum) setWallDatum(wall, params.datum);
  if (params.layersReversed === true) wall.layersReversed = true;
  if (params.ulayer != null) wall.ulayer = params.ulayer;
  if (params.phase) wall.phase = params.phase;
  applyDefaultLayers(wall, S, params.thicknessGiven);
  const existing = straightSpan(a,b,wall);
  if (existing) return {ok:true,wall:existing,reused:true,end:b};
  wall.id = uid();
  S.walls.push(wall);
  var clear = wallClearLength(wall);
  if (clear > 0) wall.clearL = clear;
  var createdNodeIds = [];
  for (var i = oldNodeCount; i < S.nodes.length; i++) createdNodeIds.push(i);
  var result = {
    ok: true,
    wall: wall,
    createdNodeIds: createdNodeIds,
    changedNodeIds: [a, b].filter(function (id) { return id < oldNodeCount; }),
  };
  return result;
}

/* `ai`: an AI proposal (preview or confirmed apply) — item moves answer to
   aiCanMove(), which skips the work-set rule; everything else is unchanged. */
function agentCommandEnvironment(options) {
  var ai = !!(options && options.ai);
  return {
    domain: "planner",
    state: S,
    movingItemIds: options && options.movingItemIds || [],
    history: PLANNER_COMMAND_HISTORY,
    version: { current: currentHistoryId },
    itemCatalog: FURN,
    services: {
      canPlaceItem: function (item) {
        return !!item && !item.locked && (ai ? aiCanMove : canDrag)({ kind: "item", ref: item });
      },
      validatePlacementGuard: validatePlacementGuard,
      commitItemPlacement: commitItemPlacement,
      beforeCommandBatchApply: beforePlacementCommandBatch,
      afterCommandBatchApply: afterPlacementCommandBatch,
      cleanupCommandBatchApply: cleanupPlacementCommandBatch,
      postValidateCommands: validatePlacementRelations,
      materializeWall: materializePlannerWall,
      splitRoomHost: splitWallAt,
      createItem: mkItem,
      replaceItem: function (item, preset) { const done = applyPreset(item, preset); if (done) reseatHeldItems(); return done; },
      applyAutoFace: function (item, x, z) {
        applyAutoFace(item, x, z, { host: findSupport(item, x, z) });
      },
      presentCommandResult: function (result, presentation) {
        if (result.effects && result.effects.dirty3D) S.dirty3D = true;
        if (presentation && presentation.selectCreated && result.created.length) {
          var entry = result.created.find(function (item) { return item.kind !== "node"; });
          var ref = entry && (entry.kind === "wall" ? wallById(entry.id)
            : entry.kind === "opening" ? S.openings.find(function (o) { return o.id === entry.id; })
            : entry.kind === "item" ? S.items.find(function (it) { return it.id === entry.id; }) : null);
          if (ref) select({ kind: entry.kind, ref: ref });
        }
        if (presentation && presentation.switchToolTo) setTool(presentation.switchToolTo);
        render2D();
        if (result.effects && result.effects.refreshTree) refreshTree({ created: (result.effects.events || []).map(e => e.roomKey) });
        if (result.effects && result.effects.refreshInspector) fillProps();
        (result.effects && result.effects.events || []).forEach(function (event) {
          afterWallEdit(S,()=>window.dispatchEvent(new CustomEvent(event.type, { detail: event })));
        });
      },
    },
  };
}

function currentPlacementWallFingerprint(id) {
  var sampled = canonicalPlacementWall(wallById(id), {
    wallGeom: wallGeom, wallPointAt: wallPointAt, normalizeWallKind: normalizeWallKind,
  });
  return placementWallFingerprint(sampled);
}

function currentPlacementScene() {
  var geometry = { wallGeom: wallGeom, wallPointAt: wallPointAt, normalizeWallKind: normalizeWallKind };
  return {
    items: (S.items || []).map(function(item) {
      return placementItemProjection(item);
    }),
    walls: (S.walls || []).map(function(wall) { return canonicalPlacementWall(wall, geometry); }).filter(Boolean),
    rooms: detectRooms().map(function(room) {
      return { key: room.key, area: room.area, pts: room.pts,
        wallIds: String(room.key || "").split(",").filter(Boolean) };
    }),
  };
}

function placementItemProjection(item) {
  return canonicalPlacementItem(item, { itemVSpan: itemVSpan });
}

function validatePlacementGuard(guard) {
  if (!guard || typeof guard !== "object") return false;
  if (guard.hostWall) {
    if (String(guard.hostWall.fingerprint || "") !==
        String(currentPlacementWallFingerprint(guard.hostWall.id) || "")) return false;
  }
  if (guard.referenceItem) {
    var expected = guard.referenceItem;
    var item = (S.items || []).find(function(candidate) { return String(candidate.id) === String(expected.id); });
    var rotationDelta = Math.abs(normalizedRotation(item && item.rot) - normalizedRotation(expected.rot));
    if (!item || Math.abs(Number(item.x) - Number(expected.x)) > 0.05 ||
        Math.abs(Number(item.z) - Number(expected.z)) > 0.05 ||
        Math.min(rotationDelta, 360 - rotationDelta) > 0.05) return false;
  }
  if (guard.targetHold != null && Array.isArray(guard.excludedItemIds) && guard.excludedItemIds.length) {
    var targetId = String(guard.excludedItemIds[0]);
    var target = (S.items || []).find(function(item) { return String(item.id) === targetId; });
    if (!target || JSON.stringify(target.hold || null) !== String(guard.targetHold)) return false;
  }
  return true;
}

export function previewPlannerCommand(commandId, params, options) {
  const permission = generatedChangePermission(S, commandId, params);
  if (!permission.ok) return permission;
  var command = plannerCommand(commandId), env = agentCommandEnvironment(options);
  if (!command) return { ok: false, reason: "INVALID_COMMAND" };
  var prepared = prepareCommand(command, params || {}, env);
  if (!prepared.ok) return prepared;
  if (options?.ai && command.id === "item.place") {
    const { ok, ...why } = newPiecesFit([{ commandId: command.id, plan: prepared.plan }], currentPlacementScene(), options.movingItemIds);
    if (!ok) return { ok, reason: "INVALID_ITEM_POSITION", ...why };
  }
  var preview = previewPrepared(prepared, env);
  if (!preview.ok) return preview;
  var result = {
    ok: true,
    commandId: command.id,
    params: prepared.params,
    plan: prepared.plan,
    preview: preview.preview,
  };
  if (command.id === "item.move") {
    var moveParams = prepared.plan && prepared.plan.params;
    var target = moveParams && (S.items || []).find(function(item) {
      return String(item.id) === String(moveParams.itemId);
    });
    if (target && target.hold && moveParams.holdWallId == null)
      result.warnings = ["PRESERVED_WALL_HOLD"];
  }
  return result;
}

const movedItemIds = (entries) => entries.filter(entry => entry?.commandId === "item.move").map(entry => entry.params?.itemId ?? entry.plan?.params?.itemId);
export function executePlannerProposal(proposal, options = {}) {
  if (!canEditPlan())
    return { ok: false, reason: "PERMISSION_DENIED" };
  var proposals = proposal && Array.isArray(proposal.commands) ? proposal.commands : [proposal];
  if (!proposals.length) return { ok: false, reason: "INVALID_PLAN" };
  var env = agentCommandEnvironment({ ...options, movingItemIds: movedItemIds(proposals) }), requests = [];
  for (var i = 0; i < proposals.length; i++) {
    var entry = proposals[i];
    if (!entry || !entry.commandId || !entry.plan) return { ok: false, reason: "INVALID_PLAN" };
    const permission = generatedChangePermission(S, entry.commandId, entry.params || entry.plan.params);
    if (!permission.ok) return permission;
    var command = plannerCommand(entry.commandId);
    if (!command) return { ok: false, reason: "INVALID_COMMAND" };
    var refreshed = prepareCommand(command, entry.params || entry.plan.params || {}, env);
    if (!refreshed.ok) return refreshed;
    if (JSON.stringify(refreshed.plan.params) !== JSON.stringify(entry.plan.params))
      return { ok: false, reason: "PREVIEW_INVALIDATED" };
    requests.push({ command: command, params: refreshed.params, plan: refreshed.plan });
  }
  const protectedBefore = captureProtectedStructure(S);
  return executeCommandBatch(requests, env, {
    postValidate: () => {
      const protectedResult = validateProtectedStructure(protectedBefore, S);
      if (!protectedResult.ok) return protectedResult;
      return options.postValidate ? options.postValidate() : protectedResult;
    },
    label: proposals.length > 1 ? "AI: batch change" : "AI: " + requests[0].command.id,
    presentation: { selectCreated: true, switchToolTo: "select" },
  });
}

const typedEnds = new WeakSet();

export function copyTypedEnds(nodes) {
  for (const [i,node] of S.nodes.entries()) if (typedEnds.has(node)) typedEnds.add(nodes[i]);
}

export function keepTypedEnds(wall) {
  typedEnds.add(S.nodes[wall.a]);
  typedEnds.add(S.nodes[wall.b]);
}

/* Final connection repair for the walls committed in THIS run only. A wall
   endpoint can visually touch a host yet remain loose when a grid/furniture
   snap outranks the wall snap. Chief-style placement treats that as a wall
   intersection. Restricting the repair to `drawWalls` preserves deliberate
   gaps and old survey geometry elsewhere in the plan. */
function healDrawnWallEnds() {
  var ids = S.drawWalls || [];
  if (!ids.length) return 0;
  var made = {};
  ids.forEach(function (id) { made[id] = 1; });
  var joinTol = wallJoinTolerance(),
    healed = 0;
  if (!(joinTol > 0)) return 0;

  // Snapshot the candidate ends; splitting a host adds walls while we iterate.
  var ends = [];
  S.walls.forEach(function (w) {
    if (!made[w.id]) return;
    ends.push({ wall: w, end: "a", node: w.a });
    ends.push({ wall: w, end: "b", node: w.b });
  });
  ends.forEach(function (e) {
    var ni = e.end === "a" ? e.wall.a : e.wall.b,
      n = S.nodes[ni];
    if (!n) return;
    var degree = 0;
    S.walls.forEach(function (w) {
      if (w.a === ni || w.b === ni) degree++;
    });
    if (degree !== 1) return; // already a real joint
    if (typedEnds.has(n) || S.openings.some(o=>o.wall === e.wall.id)) return;
    var near = nearestWallLanding(n.x, n.z, joinTol, [ni]);
    if (!near || openingAtWallPosition(near.wall, near.s, 0.05)) return;
    var land = resolveLanding({
      x: near.x, z: near.z, node: null, wall: near.wall, s: near.s,
    });
    // An already committed end cannot be moved by finishing the run.
    const anchor = land.anchor || land;
    if (land.blockedOpening != null || Math.hypot(anchor.x-n.x,anchor.z-n.z) > 1e-6) return;
    var target = getOrMakeNode(land);
    if (target == null || target === ni) return;
    weldNodes(target, ni);
    healed++;
  });
  // Angle snapping can leave the end just off a host until healing splits it.
  // Keep the host segment (and its openings) when both landings now coincide.
  for (const id of ids) {
    const wall = wallById(id);
    if (!wall || wallGeom(wall).kind !== "line") continue;
    const existing = straightSpan(wall.a,wall.b,wall);
    if (!existing) continue;
    const finish = fusedWallZones(existing,wall,wallGeom(wall).L,{drawn:true});
    if (!finish) {
      if (!refuseWallEdit(S,"wall_join_finishes")) flash(t("wall_join_finishes"),"error");
      continue;
    }
    if (finish.zones?.length) existing.finishZones = finish.zones;
    S.walls.splice(S.walls.indexOf(wall),1);
    S.drawWalls = S.drawWalls.filter(value=>value !== id);
    pruneCons();
  }
  if (healed) S.dirty3D = true;
  return healed;
}

/* ---- structural edit operations ---- */
// Hit-test a screen point (canvas-local px,py) and select the topmost element
// under it, mirroring the select-tool precedence. Returns the resulting S.sel
// (or null). Used by the right-click contextual menu.
export function selectAtScreen(ox, oy) {
  var px = wx(ox, oy),
    pz = wz(ox, oy);
  var hmk = hitMarker(px, pz, inputScale());
  var ho = hmk ? null : hitOpening(px, pz);
  if (hmk) {
    select({ kind: "marker", ref: hmk });
  } else if (ho) {
    select({ kind: "opening", ref: ho });
  } else {
    var hi = hitItem(px, pz);
    // right-clicking a piece of the current multi-selection acts on all of it
    if (hi && S.sel && S.sel.kind === "items" && (S.sel.refs || []).includes(hi)) return S.sel;
    if (hi) {
      var toSelect = [hi];
      if (hi.groupId) {
        var hid = hiddenSets();
        toSelect = S.items.filter(function (it) {
          return it.groupId === hi.groupId && !hid.items[it.id] && !itemUserUnpickable(it);
        });
      }
      select(
        toSelect.length > 1
          ? { kind: "items", refs: toSelect }
            : { kind: "item", ref: hi },
      );
    } else {
      var hv = hitSlabOpening(px, pz);
      if (hv) {
        select({ kind: "slabvoid", ref: hv });
      } else {
      var hw = hitWall(px, pz);
      if (hw) {
        select({ kind: "wall", ref: hw });
      } else {
        var hk = hitRoom(px, pz);
        if (hk) select({ kind: "room", ref: hk });
        else select(null);
      }
      }
    }
  }
  render2D();
  return S.sel;
}

/* Is this selection locked against being moved or removed?

   Two independent padlocks answer here. The LAYER's lock covers everything on
   it at once (`S.lockStruct` is the structure layer's, so the old L-key
   behaviour arrives through this branch), and the OBJECT's own `locked` flag
   covers the one thing the user pinned. Either is enough.

   It used to understand items and nothing else, which meant a locked wall or a
   pinned MEP device refused a drag (the pointerdown chain checked `lockStruct`
   by hand) but was still deleted without complaint. The object test is now the
   generic one, so it extends to structure and MEP for free: a multi-selection
   counts as locked only when EVERY member is — a marquee that caught one
   pinned chair among ten should still move the other nine — and `kind: "room"`
   is the odd one out because its `ref` is a room KEY, with the flag living in
   S.roomMeta. `canDrag` in js/layers.js mirrors these same two rules
   deliberately; keep them in step. Rank is NOT consulted here: refusing to
   delete an off-work-set object is a different, harsher policy than refusing
   to drag it, and only `canDrag` makes that call. */
function targetLocked(sel) {
  if (!sel) return false;
  var id = layerOf(sel.kind);
  if (id && isLayerLocked(id)) return true;
  if (sel.kind === "room") {
    var meta = S.roomMeta && S.roomMeta[sel.ref];
    return !!(meta && meta.locked);
  }
  // refLocked checks the object's pin and its user layer and group padlocks.
  if (Array.isArray(sel.refs))
    return sel.refs.length > 0 && sel.refs.every(refLocked);
  return refLocked(sel.ref);
}

/* A drag was asked for and refused. The reason is worth showing at the cursor —
   "this layer isn't the one you're editing" and "this thing is pinned" call for
   completely different next actions — but this module owns no DOM, so it says
   so on the window and js/ui_layers.js draws the pill.

   `reason` is the FIRST gate that failed, in the order canDrag() tests them:
     "rank"   — the layer is visible but off the work set (or unreachable)
     "layer"  — the layer's own padlock is closed
     "object" — the thing itself is pinned
     "ulayer" — the user layer it is on is locked (`ulayer` is that layer's id)
     "category" — its Interior group is locked (`category` is the group id)
   `layer` is the layer id, or null for a kind that belongs to no layer. */
function blockedDrag(sel) {
  if (!canEditPlan() || !sel || typeof window === "undefined" || !window.dispatchEvent) return;
  var id = layerOf(sel.kind),
    reason = "object",
    ul = null,
    category = null;
  if (!id || layerRank(id) !== 0) reason = "rank";
  else if (isLayerLocked(id)) reason = "layer";
  else {
    var first = sel.ref || (sel.refs && sel.refs[0]),
      L = first && !first.locked ? userLayerOf(first) : null;
    if (L && L.locked) {
      reason = "ulayer";
      ul = L.id;
    } else if (id === "furniture" && first && !first.locked && itemCategoryLocked(first)) {
      reason = "category";
      category = itemCategory(first);
    }
  }
  window.dispatchEvent(
    new CustomEvent("layers:blocked-drag", {
      // `where` lets one pill serve both panes; js/view3d.js emits "3d".
      detail: { sel: sel, layer: id, reason: reason, ulayer: ul, category: category, where: inputIs3D()?"3d":"2d" },
    }),
  );
}

function applyRemove(sel) {
  if (!sel || !canEditPlan()) return false;
  // an editor open on a piece being deleted (the cabinet designer) closes first
  if (sel.kind === "item" || sel.kind === "items") {
    var targets = sel.kind === "item" ? [sel.ref] : sel.refs;
    var removed = targets.filter(function (i) { return !refLocked(i); });
    if (!removed.length) return false;
    var lockedSkipped = targets.length - removed.length;
    leaveEditorsOf(removed);
    releaseLockedRiders(removed);
    var dead = new Set(removed);
    S.items = S.items.filter(function (i) { return !dead.has(i); });
    if (lockedSkipped) flash(t("f_someLockedSkipped", { n: lockedSkipped }));
    removeStairVoids(removed);
    orphanChildren(null);
  } else if (sel.kind === "opening") {
    S.openings = S.openings.filter(function (o) { return o !== sel.ref; });
  } else if (sel.kind === "wall") {
    var id = sel.ref.id;
    detachNodesFromWalls(function (wid) { return wid === id; });
    S.walls = S.walls.filter(function (w) { return w !== sel.ref; });
    S.openings = S.openings.filter(function (o) { return o.wall !== id; });
  } else if (sel.kind === "walls") {
    var wallIds = new Set(sel.refs.map(function (w) { return w.id; }));
    detachNodesFromWalls(function (wid) { return wallIds.has(wid); });
    S.walls = S.walls.filter(function (w) { return !wallIds.has(w.id); });
    S.openings = S.openings.filter(function (o) { return !wallIds.has(o.wall); });
  } else if (sel.kind === "node") {
    var ni = sel.ref, goneW = {};
    S.walls.forEach(function (w) {
      if (w.a === ni || w.b === ni) goneW[w.id] = 1;
    });
    detachNodesFromWalls(goneW);
    S.walls = S.walls.filter(function (w) { return w.a !== ni && w.b !== ni; });
    S.openings = S.openings.filter(function (o) { return !goneW[o.wall]; });
  } else if (sel.kind === "marker") {
    deleteMarker(sel.ref);
  } else if (sel.kind === "slabvoid") {
    removeSlabOpening(sel.ref);
  } else if (sel.kind === "mepNode" || sel.kind === "mepRun") {
    deleteMEP(sel);
  } else if (sel.kind === "con" && sel.ref) {
    removeCon(sel.ref.id);
  } else {
    return false;
  }
  return true;
}

function finishRemove() {
  validateDraftTargets();
  pruneCons();
  pruneKeptRefs(); // kept distances to what was removed go with it
  select(null);
  S.dirty3D = true;
  render2D();
  refreshTree();
}

function pickErase(px, pz, ox, oy) {
  if (ox != null) {
    var hc = pickCon(ox, oy);
    if (hc) return { kind: "con", ref: hc };
  }
  var hm = hitMEP(px, pz, inputScale());
  if (hm) return hm;
  var hmk = hitMarker(px, pz, inputScale());
  if (hmk) return { kind: "marker", ref: hmk };
  var ho = hitOpening(px, pz);
  if (ho) return { kind: "opening", ref: ho };
  var hi = hitItem(px, pz);
  if (hi) return { kind: "item", ref: hi };
  var hv = hitSlabOpening(px, pz, 4);
  if (hv) return { kind: "slabvoid", ref: hv };
  var hw = hitWall(px, pz);
  if (hw) return { kind: "wall", ref: hw };
  return null;
}

function eraseKey(hit) {
  if (!hit) return "";
  if (hit.kind === "node") return "node:" + hit.ref;
  var id = hit.ref && hit.ref.id != null ? hit.ref.id : hit.ref;
  return hit.kind + ":" + id;
}

export function deleteSel() {
  if (!S.sel || !canEditPlan()) return;
  // Lock has to be honoured BEFORE pushHistory, or refusing to delete still
  // leaves a no-op entry on the undo stack that swallows the next Ctrl+Z.
  if (targetLocked(S.sel)) {
    flash(t("f_targetLockedDel"), "error");
    return;
  }
  if (S.sel.kind === "room") {
    deleteRoom(S.sel.ref); // pushes its own history entry
    return;
  }
  function remove() {
    pushHistory();
    applyRemove(S.sel);
    finishRemove();
  }
  if (["wall","walls","node","opening"].includes(S.sel.kind)) return guardedWallTool(remove);
  remove();
}
export function dupSel() {
  if (S.sel && S.sel.kind === "item") {
    var result = executeCommand(itemDuplicateCommand, {
      sourceId: S.sel.ref.id, offsetX: 30, offsetZ: 30, regroup: false,
    }, agentCommandEnvironment(), {
      label: "Duplicate item", presentation: { selectCreated: true },
    });
    if (!result.ok) flash(t("f_placeFail"), "error");
  } else if (S.sel && S.sel.kind === "items") {
    var many = executeCommand(itemDuplicateCommand, {
      sourceIds: S.sel.refs.map(function(item) { return item.id; }),
      offsetX: 30, offsetZ: 30, regroup: true,
    }, agentCommandEnvironment(), { label: "Duplicate items" });
    if (!many.ok) { flash(t("f_placeFail"), "error"); return; }
    var madeIds = new Set(many.created.map(function(entry) { return String(entry.id); }));
    select({ kind: "items", refs: S.items.filter(function(item) { return madeIds.has(String(item.id)); }) });
    render2D();
  }
}

export {
  agentCommandEnvironment, applyRemove, blockedDrag, currentPlacementScene,
  eraseKey, finishConPick, finishRemove, getOrMakeNode, healDrawnWallEnds,
  materializePlannerWall, pickErase, splitIntersectionWalls, splitWallAt,
  targetLocked,
};
