/* The planner's tool helpers and MEP routing, split out of js/interaction.js.
   It shares the editor's state through live imports from ../interaction.js. */
import { wallHeights, wallIntersections } from "../wall_curves.js";
import { cancelRoomPick } from "../room_pick.js";
import { turnOpening } from "../opening_turn.js";
import { closeEntry, onDrawEnded, updateCadHud } from "../cad_hud.js";
import { roomRequest } from "../commands/room_create.js";
import { executeCommand, roomCreateCommand, wallDrawCommand } from "../commands/index.js";
import { captureClear, captureLock, settleNewWalls } from "../constraint_engine.js";
import { detectRooms, nodeDegree, normalizeStructure, pendingCuts, pendingSide, wallById, wallClearLength, wallCuts, wallGeom, wallNodeGeom, wallPointAt, wallProject, wallTangentAt } from "../geometry.js";
import { beginHistory, onPendingPoint, currentHistoryId, pushHistory } from "../history.js";
import { fmtLimit, fmtSizeText } from "../display_units.js";
import { t, tTouch } from "../i18n.js";
import { hitWall } from "../interaction/hit_test.js";
import { adoptMergedRoomMeta } from "../interaction/room_tools.js";
import { applyRemove, blockedWallBody, openingClearance, landingClearance, draftLanding, resolveAfterSplit, getOrMakeNode, healDrawnWallEnds, copyTypedEnds, keepTypedEnds, guardedWallTool, sayWallLocked, materializePlannerWall, resolveLanding, splitWallAt, straightSpan } from "../interaction/wall_edit.js";
import { isLayerLocked } from "../layers.js";
import { cancelMEP, cancelRoute, conduitsChanged, ensureMEP, finishRoute, linkRunEndpoints, mepXrayKey, nodePos, runCrossesOpening, snapMEPPoint } from "../mep.js";
import { plan, render2D } from "../plan2d.js";
import { wallSeparates } from "../room_graph.js";
import { afterWallEdit, pointerEdit, protectedBoundary, refuseWallEdit } from "../wall_protection.js";
import { roomPreset } from "../room_presets.js";
import { S, uid, previewingWalls, withWallDocument } from "../wall_context.js";
import { wallEditSnapshot } from "../wall_solve_plan.js";
import { previewPlanIds, canEditPlan, validateDraftTargets, SNAP_GRID, WALL_H, WALL_T, fin } from "../state.js";
import { cancelTouchPrecisionTrial } from "../touch_precision_ui.js";
import { setConstraintHover } from "../ui_warn.js";
import { fillProps, flash, refreshTree, select } from "../ui.js";
import { pruneCons } from "../wall_constraints.js";
import { saySplitRelation } from "./wall_edit.js";
import { applyWallDrawDefaults, isWallDrawTool, joinProposal, offsetGhost, offsetSideFromCursor, paintWallWithDefaults, resetDrawDirLock, resolveWallDrawDefaults, reverseWallStyle, throughCrossings } from "../wall_draw.js";
import {
  PLANNER_COMMAND_HISTORY, STRUCTURE_AUTHOR_TOOLS, isElevation,
} from "../interaction.js";

export function setTool(toolName) {
  if (!canEditPlan()) {
    toolName = "select";
    S.placeType = null;
  }
  const gesture = pointerEdit(S);
  if (!gesture?.running && (gesture || S.action) && (S.tool !== toolName || !canEditPlan()))
    window.dispatchEvent(new CustomEvent("planner-cancel-gesture"));
  cancelRoomPick();
  cancelTouchPrecisionTrial();
  if (!toolName) toolName = "select";
  if (isElevation() && isWallDrawTool(toolName)) {
    flash(t("tool_plan_only"));
    toolName = "select";
  }
  if (STRUCTURE_AUTHOR_TOOLS[toolName] && isLayerLocked("structure")) {
    flash(t("tool_structure_locked"), "error");
    toolName = "select";
  }
  if (S.tool !== toolName) {
    closeEntry();
    if (S.tool === "rect" || S.tool === "slabvoid") {
      S.rectDraft = S.previewPt = S.rectPress = null;
      if (S.action === "rectDraw") S.action = null;
    }
  }
  S.tool = toolName;
  if (S.conHover != null) setConstraintHover(null);
  S.eraseHover = null;
  S.freshWall = null; // picking any tool ends the just-drawn run
  if (toolName !== "wall") finishDraw();
  if (toolName !== "arcwall") S.arcDraft = null;
  if (toolName !== "rect" && toolName !== "slabvoid") S.rectDraft = null;
  if (toolName !== "roomstamp") { S.roomGhost = null; S.roomPrepared = null; }
  /* Picking the tool from the toolbar or with 0 has to arm SOMETHING, or the
     first move over the plan shows nothing and the tool looks broken. The last
     preset used survives, so this default only ever fires once a session. */
  if (toolName === "roomstamp" && !S.roomStamp) {
    var firstPreset = roomPreset("bedroom");
    if (firstPreset)
      S.roomStamp = { id: firstPreset.id, rot: 0, w: firstPreset.w, d: firstPreset.d, connMode: "auto", doorWallIndex: 0 };
  }
  if (toolName !== "walloffset") S.offsetDraft = null;
  if (toolName !== "walljoin") S.joinPick = null;
  if (toolName !== "wallbite") S.biteDraft = null;
  if (toolName !== "point") {
    S.markerPreview = null;
    S.snapGuides = [];
  }
  if (toolName !== "select") S.placeType = null;
  // leaving the MEP tools clears any armed palette entry + in-progress route
  if (toolName.indexOf("mep") !== 0) cancelMEP();
  document.querySelectorAll(".tool").forEach(function (b) {
    b.classList.toggle("active", b.getAttribute("data-tool") === toolName);
  });
  if (plan && plan.style) plan.style.cursor = toolName === "select" && !S.placeType ? "default" : "crosshair";
  if (toolName !== "point") S.snapInfo = null;
  if (document.documentElement) document.documentElement.setAttribute("data-tool", toolName || "select");
  window.dispatchEvent(new CustomEvent("planner-tool"));
  updateCadHud();
  syncElevationTools();
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("planner-draw-defaults"));
}

export function syncElevationTools() {
  var elev = isElevation();
  if (elev && (S.tool === "wall" || S.tool === "arcwall")) {
    S.tool = "select";
    if (plan) plan.style.cursor = "default";
  }
  if (typeof document === "undefined") return;
  document.querySelectorAll(".tool[data-tool]").forEach(function (b) {
    var tool = b.getAttribute("data-tool");
    var blocked = elev && isWallDrawTool(tool);
    var locked = !!STRUCTURE_AUTHOR_TOOLS[tool] && isLayerLocked("structure");
    b.disabled = !!blocked || locked;
    b.classList.toggle("elev-blocked", blocked);
    b.classList.toggle("layer-blocked", locked);
    b.classList.toggle("active", b.getAttribute("data-tool") === S.tool);
    if (blocked) b.title = t("tool_plan_only");
    else if (locked) b.title = t("tool_structure_locked");
    else if (b.getAttribute("data-i18n-title")) b.title = t(b.getAttribute("data-i18n-title"));
  });
}

/* ---- MEP tool helpers ---- */
// finish the in-progress route into a run (or discard if <2 points)
function commitRoute() {
  if (!canEditPlan() || !validateDraftTargets(() => flash(t("draft_removed"), "error"))) return;
  var m = ensureMEP();
  if (!m.route) return;
  var xray0 = mepXrayKey();
  if (m.route.pts.length >= 2) {
    if (runCrossesOpening(m.route)) {
      flash(t("mep_doorBlocked"), "error");
      return;
    }
    pushHistory();
    var run = finishRoute();
    select({ kind: "mepRun", ref: run });
    setTool("select");
  } else {
    cancelRoute();
  }
  conduitsChanged(xray0);
  render2D();
  refreshTree();
}
// arm a drag on the hit MEP entity (node move / vertex move / whole-run move)
function beginMEPDrag(hm, px, pz) {
  S.action = "mep";
  beginHistory();
  if (hm.kind === "mepNode") {
    var p = nodePos(hm.ref);
    S.mepDrag = { mode: "node", ref: hm.ref, ox: px - p.x, oz: pz - p.z };
  } else if (hm.vi >= 0) {
    S.mepDrag = { mode: "vertex", ref: hm.ref, vi: hm.vi };
  } else {
    S.mepDrag = {
      mode: "run", ref: hm.ref, sx: px, sz: pz,
      orig: hm.ref.pts.map(function (p) { return { x: p.x, z: p.z }; }),
    };
  }
}
function dragMEP(px, pz, beforeChange) {
  var d = S.mepDrag;
  if (!d) return false;
  if (d.mode === "node") {
    var sp = snapMEPPoint(px - d.ox, pz - d.oz, d.ref);
    // only wall-plane devices ride a wall; ceiling/floor devices stay free
    var onWall = d.ref.layer === "wall" && sp.wall != null;
    if (d.ref.x === sp.x && d.ref.z === sp.z && (d.ref.wall ?? null) === (onWall ? sp.wall : null) &&
        (d.ref.s ?? null) === (onWall ? sp.s : null)) return false;
    beforeChange?.();
    d.ref.wall = onWall ? sp.wall : null;
    d.ref.s = onWall ? sp.s : null;
    d.ref.x = sp.x;
    d.ref.z = sp.z;
    for (const run of ensureMEP().runs) {
      if (!run.pts?.length) continue;
      if (run.a === d.ref.id) Object.assign(run.pts[0], { x: sp.x, z: sp.z });
      if (run.b === d.ref.id) Object.assign(run.pts[run.pts.length - 1], { x: sp.x, z: sp.z });
    }
  } else if (d.mode === "vertex") {
    var sp2 = snapMEPPoint(px, pz);
    const point = d.ref.pts[d.vi];
    if (point.x === sp2.x && point.z === sp2.z) return false;
    const pts = d.ref.pts.slice();
    pts[d.vi] = { ...point, x: sp2.x, z: sp2.z };
    if (runCrossesOpening({ ...d.ref, pts })) return false;
    beforeChange?.();
    point.x = sp2.x;
    point.z = sp2.z;
    if (d.vi === 0 || d.vi === d.ref.pts.length - 1) {
      if (d.ref.explicit) {
        const id = sp2.node?.sys === d.ref.sys ? sp2.node?.id ?? null : null;
        if (d.vi === 0) d.ref.a = id;
        if (d.vi === d.ref.pts.length - 1) d.ref.b = id;
      } else linkRunEndpoints(d.ref);
    }
  } else if (d.mode === "run") {
    var dx = Math.round((px - d.sx) / SNAP_GRID) * SNAP_GRID;
    var dz = Math.round((pz - d.sz) / SNAP_GRID) * SNAP_GRID;
    if (!d.orig.length || (d.ref.pts[0].x === d.orig[0].x + dx && d.ref.pts[0].z === d.orig[0].z + dz)) return false;
    const pts = d.orig.map((p, i) => ({ ...d.ref.pts[i], x: p.x + dx, z: p.z + dz }));
    if (runCrossesOpening({ ...d.ref, pts })) return false;
    beforeChange?.();
    d.ref.pts = pts;
    if (d.ref.explicit) d.ref.a = d.ref.b = null;
    else linkRunEndpoints(d.ref);
  } else return false;
  return true;
}
function startWallDraft(p) {
  const hosts = p.hosts || [];
  if (hosts.some(w => protectedBoundary(S, wallById(w.id)))) return sayWallLocked();
  resetDrawDirLock();
  S.drawFromSplit = hosts.some(ref=>ref.end == null);
  S.drawWalls = [];
  S.drawLanding = null;
  if (p.node == null) S.drawLanding = draftLanding(p);
  S.drawFrom = p.node ?? -1;
  S.drawStart = S.drawFrom;
  S.drawing = true;
  afterWallEdit(S,()=>window.dispatchEvent(new CustomEvent("planner-draw-start")));
  S.previewPt = {x:S.drawLanding?.x ?? p.x, z:S.drawLanding?.z ?? p.z};
  render2D();
  return null;
}

function hasFirstLanding() {
  return S.drawing && S.drawWalls.length === 0;
}

export function cancelFirstLanding() {
  if (!hasFirstLanding()) return false;
  finishDraw();
  return true;
}

onPendingPoint(cancelFirstLanding, hasFirstLanding);

export function finishDraw() {
  if (!S.drawing) return;
  const completed = S.drawWalls.length > 0;
  if (completed) {
    const result = guardedWallTool(()=>{
      if (canEditPlan() && validateDraftTargets(() => flash(t("draft_removed"), "error"))) {
        healDrawnWallEnds();
        if (S.drawWalls.length) settleNewWalls(S.drawWalls, false);
      }
    }, true);
    if (result?.ok === false) return;
  }
  S.drawing = false;
  S.drawLanding = null;
  S.drawFrom = null;
  S.drawStart = null;
  S.drawFromSplit = false;
  S.drawWalls = [];
  S.wallPress = null;
  S.previewPt = null;
  S.snapGuides = [];
  S.snapInfo = null;
  resetDrawDirLock();
  onDrawEnded();
  render2D();
  if (completed) refreshTree();
}

// A length is the finished distance along the selected measuring line, between
// its two face cuts. Follow the entered ray to the actual joint (including an
// arc or corner) and join only if that measurement matches. Otherwise keep the
// ray and length with a free end. A centre location can also measure a face.
function rayLanding(typed) {
  if (S.osnap === false) return null;
  const a = S.drawLanding || S.nodes[S.drawFrom];
  if (!a) return null;
  const dx = typed.x-a.x, dz = typed.z-a.z, run = Math.hypot(dx,dz);
  if (!run) return null;
  const ray = {a,dx,dz,L:run,ux:dx/run,uz:dz/run};
  const thickness = resolveWallDrawDefaults().thickness;
  let nearest = Infinity, target;
  for (const wall of S.walls) {
    if (wall.phase === "demolition") continue;
    const g = wallNodeGeom(wall);
    for (const node of [wall.a,wall.b]) {
      const n = S.nodes[node];
      if (Math.hypot(n.x-typed.x,n.z-typed.z) <= 1e-6) return {x:n.x,z:n.z,node};
    }
    for (const hit of wallIntersections(ray,g)) {
      if (hit.ta <= 1e-9 || hit.tb < -1e-9 || hit.tb > 1+1e-9) continue;
      const distance = Math.abs(hit.ta*run-run);
      if (distance > nearest) continue;
      const s = Math.max(0,Math.min(g.L,hit.tb*g.L));
      const tangent = g.curve ? wallTangentAt(wall,s) : {x:g.ux,z:g.uz};
      const sine = Math.abs(ray.ux*tangent.z - ray.uz*tangent.x);
      if (distance * sine > wall.thickness + thickness) continue;
      nearest = distance;
      target = {...hit,wall,s,automatic:true};
    }
  }
  if (!target) return null;
  const crossing = resolveLanding({x:target.x,z:target.z},true);
  const landing = crossing.hosts?.length > 1 ? crossing : resolveLanding(target);
  const end = landing.anchor || landing;
  if (Math.abs((end.x-a.x)*ray.uz-(end.z-a.z)*ray.ux) > 1e-6) return null;
  return landing;
}

function drawingTrial(point, join) {
  const draft = wallEditSnapshot(S);
  if (S.drawWalls.length >= 2) copyTypedEnds(draft.nodes);
  const original = new Set(draft.walls), nodes = draft.nodes.length;
  const landing = {};
  for (const key of ["drawLanding","drawWalls","wallDrawDefaults","acceptedAngles","arcDraft","conPick","joinPick","offsetDraft"])
    draft[key] = structuredClone(S[key]);
  for (const key of ["drawFrom","drawStart","drawFromSplit","drawing","osnap","SC","snapStrength","tool","workSet"])
    draft[key] = S[key];
  previewPlanIds(draft,S);
  return withWallDocument(draft,()=>{
    const result = drawWallPoint(point,join,landing);
    if (!result?.id) return {kind:"blocked",walls:[],x:point.x,z:point.z,reason:result?.reason};
    const end = S.nodes[S.drawFrom], start = S.nodes[result.a];
    const walls = S.walls.filter(w=>w.a===S.drawFrom || w.b===S.drawFrom);
    const joined = walls.filter(w=>original.has(w));
    const corner = S.drawFrom < nodes;
    const kind = walls.length === 1 ? "free" : corner ? "corner" : walls.length > 3 ? "cross" : "wall";
    const ids = corner ? joined.map(w=>w.id) : landing.ids;
    const axis = Math.hypot(end.x-start.x,end.z-start.z);
    const last = S.drawFrom === result.b ? result : S.walls.find(w=>w.b===S.drawFrom && S.drawWalls.includes(w.id));
    const length = last === result ? wallClearLength(result) : axis-wallCuts(result).a-wallCuts(last).b;
    return {kind,walls:ids,x:end.x,z:end.z,length,axis};
  });
}

export function previewWallPoint(point) {
  if (!S.drawing || !canEditPlan()) return {kind:"blocked",walls:[],x:point.x,z:point.z};
  let join = !!point.typedLength && !!rayLanding(point);
  let end = drawingTrial(point,join);
  if (join && (end.reason === "LENGTH_BLOCKED" || end.reason === "OPENING_BLOCKED")) {
    join = false;
    end = drawingTrial(point,false);
  }
  return {...end,join};
}

export function wallPoint(p) {
  const join = p?.typedLength && S.drawing && previewWallPoint(p).join;
  return drawWallPoint(p,join);
}

function drawWallPoint(p,join,preview) {
  return guardedWallTool(()=>{
    if (!canEditPlan() || !validateDraftTargets(key => flash(t(key), "error"), S)) return null;
    if (!p || !fin(p.x) || !fin(p.z)) return null;
    const typed = p.typedLength && p;
    const coordinates = !pointerEdit(S) && !p.wall && !p.walls;
    p = typed ? (join ? rayLanding(p) : p) : resolveLanding(p, true);
    if (!p) return {ok:false,reason:"LENGTH_BLOCKED"};
    if (preview) preview.ids = p.hosts?.map(h=>h.id) || [];
    const end = p.anchor || p;
    const landing = S.drawLanding;
    if (p.blockedOpening != null || p.missing) {
      refuseWallEdit(S, "wall_end_in_opening");
      return {ok:false,reason:"OPENING_BLOCKED"};
    }
    if (!S.drawing) return startWallDraft(p);
    const origin = landing || S.nodes[S.drawFrom];
    if (Math.hypot(end.x-origin.x,end.z-origin.z) < 1e-6) return null;
    // The split and the visible segment share one history step and dirty revision.
    if (!previewingWalls()) pushHistory();
    const first = landing && resolveLanding({...landing,wall:wallById(landing.wallId)});
    // A snapped landing only describes the ends. Capture every opening before
    // splitting hosts so the finished stroke can also be checked between them.
    const checkAll = typed || coordinates || S.osnap === false || !landing;
    const startClearance = checkAll ? openingClearance() : landingClearance(first);
    const endClearance = checkAll ? [] : landingClearance(p);
    if (landing) {
      S.drawFrom = getOrMakeNode(first,p);
      S.drawStart = S.drawFrom;
      S.drawLanding = null;
      p = resolveAfterSplit(p);
      if (p.blockedOpening != null) {
        refuseWallEdit(S,"wall_end_in_opening");
        return {ok:false,reason:"OPENING_BLOCKED"};
      }
    }
    /* The INTERIOR span the user just drew — the very number the rubber band was
       showing — read before the wall exists, because the corners it lands on cut
       into it and the intent is what was on screen, not what the geometry will
       measure afterwards. */
    var from = S.nodes[S.drawFrom],
      drawn = from
        ? Math.max(
            0,
            Math.hypot(p.x - from.x, p.z - from.z) -
              (S.interiorDims !== false ? pendingCuts(S.drawFrom, p) : 0),
          )
        : 0;
    // A split changes the joint's measured face, even for a straight run.
    var cleanEnds = !S.drawFromSplit && !p.hosts?.some(ref=>ref.end == null);
    var drawDefaults = resolveWallDrawDefaults();
    var fromNodeId = S.drawFrom;
    var fromPoint = S.nodes[fromNodeId];
    if (typed && S.wallDrawDefaults.dimSide == null && S.interiorDims !== false)
      drawDefaults.dimSide = pendingSide(fromNodeId,p.x-fromPoint.x,p.z-fromPoint.z);
    var commandResult = executeCommand(wallDrawCommand, {
      from: { x: fromPoint.x, z: fromPoint.z },
      to: { x: p.x, z: p.z },
      type: drawDefaults.typeId,
      kind: drawDefaults.kind,
      loc: drawDefaults.loc,
      dimSide: drawDefaults.dimSide,
      ...wallHeights(drawDefaults),
      thickness: drawDefaults.thickness,
      datum: drawDefaults.datum,
      layersReversed: drawDefaults.layersReversed,
      phase: drawDefaults.phase,
    }, {
      domain: "planner",
      state: S,
      version: { current: currentHistoryId },
      services: {
        materializeWall: function (params, env) {
          return materializePlannerWall(params, env, {
            fromNodeId: fromNodeId,
            toLanding: p,
          });
        },
      },
    }, { history: false });
    if (!commandResult.ok) {
      if (!refuseWallEdit(S) && !previewingWalls()) cancelFirstLanding();
      return commandResult;
    }
    var madeEntry = commandResult.ok && commandResult.created.find(function (entry) {
      return entry.kind === "wall";
    });
    var made = madeEntry ? wallById(madeEntry.id) : null;
    if (preview && commandResult.results?.[0]?.reusedEnd != null)
      return {ok:false,reason:"WALL_OVERLAP"};
    var nb = made ? made.b : commandResult.results?.[0]?.reusedEnd ?? fromNodeId;
    const reused = !made && cleanEnds && !S.drawWalls.length && nb !== fromNodeId;
    S.dirty3D = true;
    /* Chief-style continuous placement: the far endpoint becomes the origin of
       the next segment. The tool stays armed and the live dimensions immediately
       restart from that joint; right-click, double-click or Escape ends the run.
       All commits still pass through this one function, so click-drag, click-click
       and typed polar input create identical topology. */
    if (made) {
      if (typed) {
        if (join && S.interiorDims !== false && made.dimSide === 0 &&
            Math.abs(wallClearLength(made)-typed.typedLength) > 1e-6) {
          made.dimSide = pendingSide(made.a,p.x-fromPoint.x,p.z-fromPoint.z);
          if (Math.abs(wallClearLength(made)-typed.typedLength) > 1e-6) made.dimSide *= -1;
        }
        if (!join) {
          const g = wallGeom(made);
          const delta = typed.typedLength - wallClearLength(made);
          S.nodes[made.b].x += g.ux*delta;
          S.nodes[made.b].z += g.uz*delta;
        }
        drawn = typed.typedLength;
        keepTypedEnds(made);
        if (Math.abs(wallClearLength(made)-drawn) > 1e-6) {
          refuseWallEdit(S,"wall_edit_blocked");
          return {ok:false,reason:"LENGTH_BLOCKED"};
        }
      }
      if (blockedWallBody(made,startClearance,endClearance)) return {ok:false,reason:"OPENING_BLOCKED"};
      S.drawWalls.push(made.id);
      if (drawn > 0) made.clearL = drawn;
      // A chained step also keeps the ends of all earlier segments fixed.
      settleNewWalls(S.drawWalls, cleanEnds, S.nodes.map((_,index)=>index));
      splitCrossedByNewWall(made);
    }
    S.drawFrom = nb;
    S.drawFromSplit = !!p.hosts?.some(ref=>ref.end == null);
    S.drawing = true;
    if (!previewingWalls()) resetDrawDirLock();
    S.previewPt = { x: S.nodes[nb].x, z: S.nodes[nb].z };
    S.freshWall = null;
    if (!previewingWalls()) render2D();
    /* A closed loop is a room the moment the last wall lands, not when the user
       right-clicks to stop. Auto-close also ends the run so the next click is
       not a stray continuation out of the new room. */
    if (made && S.drawStart != null && nb === S.drawStart && (S.drawWalls || []).length >= 3) {
      if (previewingWalls()) {
        healDrawnWallEnds();
        settleNewWalls(S.drawWalls,false);
      } else finishDraw();
      return made;
    }
    if (made && !previewingWalls()) refreshTree();
    return reused ? {reused:true} : made;
  }, true);
}

export function splitCrossedByNewWall(made, run = S.drawWalls) {
  const hits = throughCrossings(made).map(hit=>({...hit,hosts:[
    {id:hit.hostId,s:hit.hostS},{id:made.id,s:hit.alongMade}
  ]}));
  for (const [i,hit] of hits.entries()) {
    const landing = resolveLanding({...hit,walls:hit.hosts});
    if (!landing.hosts || landing.blockedOpening != null || landing.hosts.some(ref=>ref.end != null)) continue;
    const count = S.walls.length;
    getOrMakeNode(landing,{hosts:hits.slice(i+1).flatMap(next=>next.hosts)});
    if (S.walls.length === count+2) run.push(S.walls.at(-1).id);
  }
}

function commitPaintWall(wall) {
  return guardedWallTool(()=>commitPaintWallEdit(wall));
}

function commitPaintWallEdit(wall) {
  if (!wall) return;
  pushHistory();
  paintWallWithDefaults(wall);
  S.dirty3D = true;
  select({ kind: "wall", ref: wall });
  fillProps();
  render2D();
  refreshTree();
  afterWallEdit(S,()=>flash(t("wd_painted"), "success"));
}

function handleOffsetClick(px, pz) {
  if (!S.offsetDraft) {
    var host = hitWall(px, pz);
    if (!host) { flash(t("wd_offset_need")); return; }
    S.offsetDraft = {
      hostId: host.id,
      dist: resolveWallDrawDefaults().offsetDist,
      side: offsetSideFromCursor(host, px, pz),
    };
    render2D();
    return;
  }
  var host2 = wallById(S.offsetDraft.hostId);
  if (!host2) { S.offsetDraft = null; flash(t("draft_removed"), "error"); return; }
  guardedWallTool(()=>{
    S.offsetDraft.side = offsetSideFromCursor(host2, px, pz);
    commitOffsetWallEdit();
  }, true);
}

function commitOffsetWall() {
  return guardedWallTool(()=>commitOffsetWallEdit(), true);
}

function commitOffsetWallEdit() {
  var d = S.offsetDraft, host = d && wallById(d.hostId);
  if (!host) { if (d) { S.offsetDraft = null; flash(t("draft_removed"), "error"); } return; }
  var ghost = offsetGhost(host, d.dist, d.side);
  if (!ghost) return;
  pushHistory();
  const first = resolveLanding(ghost.a,true), last = resolveLanding(ghost.b,true);
  if (first.blockedOpening != null || last.blockedOpening != null) {
    refuseWallEdit(S,"wall_end_in_opening");
    return {ok:false,reason:"OPENING_BLOCKED"};
  }
  const startClearance = landingClearance(first), endClearance = landingClearance(last);
  var a = getOrMakeNode(first,last);
  var b = getOrMakeNode(resolveAfterSplit(last));
  if (a === b) { flash(tTouch("hint_tool_rect")); return; }
  var made = applyWallDrawDefaults({
    id: null, a: a, b: b, thickness: WALL_T, height: WALL_H,
  });
  if (blockedWallBody(made,startClearance,endClearance)) return {ok:false,reason:"OPENING_BLOCKED"};
  const existing = straightSpan(a,b,made);
  if (existing) {
    S.offsetDraft = null;
    S.dirty3D = true;
    select({kind:"wall",ref:existing});
    render2D();
    refreshTree();
    return;
  }
  made.id = uid();
  S.walls.push(made);
  if (wallClearLength(made) > 0) made.clearL = wallClearLength(made);
  captureLock(made); captureClear(made);
  S.drawWalls = [made.id];
  healDrawnWallEnds();
  if (!S.walls.includes(made)) made = straightSpan(made.a,made.b,made);
  settleNewWalls(S.drawWalls, false); // nothing that was there moves
  S.drawWalls = [];
  S.offsetDraft = null;
  S.wallDrawDefaults = Object.assign({}, S.wallDrawDefaults || {}, { offsetDist: d.dist });
  S.dirty3D = true;
  select({ kind: "wall", ref: made });
  render2D();
  refreshTree();
}

function handleBreakClick(px, pz) {
  var w = hitWall(px, pz);
  if (!w) { flash(t("wd_break_need")); return; }
  if (protectedBoundary(S,w)) return sayWallLocked();
  var pr = wallProject(w, px, pz), g = wallGeom(w);
  if (!pr || pr.s < 8 || pr.s > g.L - 8) { flash(t("wd_break_end")); return; }
  return guardedWallTool(()=>handleBreakClickEdit(w,pr.s));
}

function handleBreakClickEdit(w,station) {
  pushHistory();
  splitWallAt(w,station);
  S.dirty3D = true;
  render2D();
  refreshTree();
}

/* Bite a span out of a wall.
 *
 * The eraser removes a wall whole, and a passage cuts a hole with a lintel
 * over it. Between those two there was nothing, and "open this partition up
 * for two metres" is a normal thing to want — the alcove, the pass-through,
 * the half-wall that opens a kitchen onto a living room. What is left after a
 * bite is the two stubs, with nothing above the gap: the wall genuinely stops
 * and starts again, which is what makes it different from a passage.
 *
 * Biting a party wall opens one space into the other, exactly as erasing it
 * whole does, so it goes through the same metadata repair — otherwise the
 * merged space takes whichever of the two names the generic reconciler reaches
 * first. */
function commitWallBite() {
  return guardedWallTool(()=>commitWallBiteEdit());
}

function commitWallBiteEdit() {
  var draft = S.biteDraft;
  S.biteDraft = null;
  if (!draft) return;
  var wall = wallById(draft.wall);
  if (!wall) return;
  var g = wallGeom(wall);
  var lo = Math.max(0, Math.min(draft.s0, draft.s1));
  var hi = Math.min(g.L, Math.max(draft.s0, draft.s1));
  if (hi - lo < 20) { flash(t("wd_bite_short")); return; }

  pushHistory();
  var merging = wallSeparates(detectRooms(), wall.id);
  var middle = wall;
  /* Two cuts, in this order: the leading stub first, so the second cut is
     measured along what is left rather than along the original. splitWallAt
     keeps the near half in place and returns the new far half at the end of
     the wall list. */
  if (lo > 8) {
    splitWallAt(middle, lo);
    middle = S.walls[S.walls.length - 1];
  }
  var rest = wallGeom(middle);
  if (hi - lo < rest.L - 8) splitWallAt(middle, hi - lo);
  applyRemove({ kind: "wall", ref: middle });
  pruneCons();
  if (S.sel && S.sel.kind === "wall" && S.sel.ref === middle) select(null);
  if (merging) adoptMergedRoomMeta(merging);
  S.dirty3D = true;
  normalizeStructure();
  render2D();
  refreshTree();
  fillProps();
  afterWallEdit(S,()=>flash(merging ? t("rp_merged") : t("wd_bite_done", { n: Math.round(hi - lo) })));
}

function handleJoinClick(px, pz) {
  return guardedWallTool(()=>handleJoinClickEdit(px, pz));
}

function handleJoinClickEdit(px, pz) {
  var w = hitWall(px, pz);
  if (!w) { flash(t("wd_join_need")); return; }
  if (!S.joinPick) {
    S.joinPick = w;
    select({ kind: "wall", ref: w });
    flash(t("wd_join_second"));
    render2D();
    return;
  }
  const first = wallById(S.joinPick.id);
  if (!first) { S.joinPick = null; flash(t("draft_removed"), "error"); return; }
  var prop = joinProposal(first, w);
  if (prop && nodeDegree(prop.shared) > 2) {
    flash(t("wall_edit_blocked"),"error");
    return;
  }
  if (!prop) {
    S.joinPick = w;
    select({ kind: "wall", ref: w });
    flash(t("wd_join_colin"), "error");
    return;
  }
  if (!prop.finish) {
    flash(t("wall_join_finishes"), "error");
    return;
  }
  pushHistory();
  var keep = prop.keep, drop = prop.drop;
  var pts = S.openings.filter(function (o) {
    return o.wall === keep.id || o.wall === drop.id;
  }).map(function (o) {
    var host = o.wall === keep.id ? keep : drop;
    return { o: o, p: wallPointAt(host, o.s) };
  });
  // keep runs the way it did: turned round, its layers, stated side and door
  // swings would all change faces
  const before = keep.b === prop.shared;
  if (prop.finish.spans) {
    delete keep.tex;
    delete keep.texSide;
    delete keep.texScale;
  }
  if (prop.finish.zones.length) keep.finishZones = prop.finish.zones;
  keep[before ? "b" : "a"] = prop.farDrop;
  delete keep.geometry;
  delete keep.curve;
  pts.forEach(function (entry) {
    if (!entry.p) return;
    var pr = wallProject(keep, entry.p.x, entry.p.z);
    if (!pr) return;
    // a door of a wall that ran the other way keeps its hinge and its swing
    if (entry.o.wall === drop.id && before === (drop.b === prop.shared)) turnOpening(entry.o);
    entry.o.wall = keep.id;
    entry.o.s = pr.s;
  });
  S.walls = S.walls.filter(function (x) { return x.id !== drop.id; });
  S.openings = S.openings.filter(function (o) { return o.wall !== drop.id; });
  captureLock(keep); captureClear(keep);
  pruneCons();
  S.joinPick = null;
  S.dirty3D = true;
  select({ kind: "wall", ref: keep });
  render2D();
  refreshTree();
  afterWallEdit(S,()=>flash(t("wd_joined"), "success"));
}

function handleReverseClick(px, pz) {
  return guardedWallTool(()=>handleReverseClickEdit(px, pz));
}

function handleReverseClickEdit(px, pz) {
  var w = hitWall(px, pz);
  if (!w) { flash(t("wd_reverse_need")); return; }
  pushHistory();
  reverseWallStyle(w);
  S.dirty3D = true;
  select({ kind: "wall", ref: w });
  fillProps();
  render2D();
  afterWallEdit(S,()=>flash(t("wd_reversed"), "success"));
}

export function roomCreateEnvironment() {
  return {
    domain: "planner",
    state: S,
    history: PLANNER_COMMAND_HISTORY,
    version: { current: currentHistoryId },
    services: { materializeWall: materializePlannerWall, splitRoomHost: splitWallAt, detectRooms },
  };
}

export function roomRefusalText(result) {
  if (result.reason === "ROOM_TOO_SMALL") return t("rect_small", {limit:fmtLimit(20)});
  if (result.moveStart) return t("rect_moveStart");
  if (result.available) return t("rect_available",{size:fmtSizeText(result.available.width,result.available.depth)});
  const keys = {
    OPENING_BLOCKED:"rect_join_opening", ROOM_WALL_OVERLAP:"rect_overlap",
    ROOM_WALL_CROSSED:"rect_crossed", ROOM_GAP_TOO_SMALL:"rect_gap",
    ROOM_LOCKED:"rect_room_locked", ROOM_RECT_HELD:"rect_held",
    ROOM_FACE_MISMATCH:"rect_faces", HOST_WALL_LOCKED:"rect_locked",
    ROOM_EXISTS:"ux_roomExists",
  };
  return t(keys[result.reason] ?? "rect_invalid");
}

function commitRectFromTo(a, b, { history = true, inside, accepted } = {}) {
  var defaults = resolveWallDrawDefaults();
  var result = executeCommand(roomCreateCommand,roomRequest(a,b,defaults,inside,accepted),
    roomCreateEnvironment(), { label: t("h_addRoom"), history });
  if (!result.ok) {
    if (result.adjustment) return {adjustment:result.adjustment};
    if (result.relation) return saySplitRelation(result.relation);
    if (result.reason === "HOST_WALL_LOCKED" && refuseWallEdit(S,"rect_locked")) return null;
    flash(roomRefusalText(result),"error");
    return null;
  }
  var wallIds = result.created.filter(function (entry) { return entry.kind === "wall"; })
    .map(function (entry) { return entry.id; });
  settleNewWalls(wallIds, false); // each side states what it measures; nothing old moves
  var walls = S.walls.filter(function (wall) { return wallIds.indexOf(wall.id) >= 0; });
  S.dirty3D = true;
  render2D();
  refreshTree({ created: result.effects.events.map(e => e.roomKey) });
  afterWallEdit(S,()=>window.dispatchEvent(new CustomEvent("planner-room-created", { detail: { walls: walls } })));
  return walls;
}

export {
  beginMEPDrag, commitPaintWall, commitRectFromTo, commitRoute,
  commitWallBite, dragMEP, handleBreakClick, handleJoinClick,
  handleOffsetClick, handleReverseClick,
};
