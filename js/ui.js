import { pointerEdit, settleBeforeRead } from "./wall_protection.js";
import { floorList } from "./floor_scene.js";
import "./export_delivery.js";
import { normalizeSurvey, normalizeSurveyFeatures } from "./survey.js";
import { normalizeNavigationProfile } from "./navigation_profile.js";
import "./room_summary.js";
import "./ui_planning_guide.js";
import { newDocumentKey, normalizeBaselines, normalizeRedesign, mergeBaselineArchives } from "./redesign.js";
import { normalizePlanningGuide } from "./planning_guide.js";
import { normalizeDrawings } from "./saved_drawings.js";
import { displayUnit, fmtLen, writeLen, parseLen } from "./display_units.js";
import { inferDomainFromElementId } from "./unit_settings.js";
import "./pro_shell.js";
// UI controller: property panels, control wiring, ownership tree, save/load.
import { canEditPlan, S, uid, fin, hexStr, touchItem3D } from "./state.js";
import {
  wallGeom, nodeDegree, wallDimSide,
} from "./geometry.js";
import { FURN, flabel } from "./furniture.js";
import { fitItemToSurfaces, surfaceTurnPosition } from "./item_surface_limits.js";
import "./demo_house.js";
import { t } from "./i18n.js";
import { snapshotSmart, loadSmart, ensureSmartHome } from "./smarthome.js";
import "./smarthome_connect.js";
import { plan, render2D, fitView, dropPoint, updatePlanGizmo } from "./plan2d.js";
import { restoreVisiblePlanRotation } from "./plan2d/reference_floor.js";
import { saveLayers } from "./layers.js";
import { syncBackdropUI } from "./ui/backdrop_controls.js";
import { placeToasts, prepareToast } from "./ui/toast_place.js";
import {
  loadClears, CLEAR_RULE,
} from "./constraint_engine.js";
import { renderWarnPanel } from "./ui_warn.js";
import "./item_align.js"; import { loadProjectBoards, projectBoards } from "./cabinet/custom_boards.js"; import { keptOnLoad } from "./item_keep_plan.js";
import {
  markManualRot, rotStep,
} from "./item_orient.js";
import "./ui_params.js";
import {
  applyEnv, frameView, walkViewMode, isFreeMove, setQualityPreset, toggleEdit3D,
  setDrawingOptions, has3D,
} from "./view3d.js";
import { allowPlanFrameBeforeFloorRebuild } from "./view3d/rebuild_hold.js";
import { normalizeCutaway } from "./wall_cut.js";
import { isPhysicsEnabled } from "./physics_facade.js";
import "./interaction.js";
import { applyRemove, guardedWallTool, sayWallLocked } from "./interaction/wall_edit.js";
import { manuallyLocked } from "./layers.js";
import { protectedOpening } from "./wall_protection.js";
import "./wall_draw.js";
import {
  pinnedNodes, angleSectorAtNode, sectorAngle, jointAngleLengthImpact, rememberWallSolve,
} from "./wall_constraints.js";
import { projectIdStart, repairDuplicateIds, normalizeProjectScenes } from "./core/project_store.js";
import { wallCurveGeom, wallHeights } from "./wall_curves.js";
import { applyWallPlan, previewSquare } from "./ui/wall_edit_actions.js";
import {
  pushHistory, cancelPending, commitPending, currentHistoryId, beginHistoryTransaction,
  commitHistoryTransaction, abortHistoryTransaction,
} from "./history.js";
import { usedCustomModels, refreshCatalogSelect, attachMeshModels, registerProjectMeshModels } from "./model_catalog.js";
import { loadModeler, modelerNow, projectNeedsBuilder } from "./modeler_launch.js";

import { select, fillProps } from "./ui_props.js";
import {
  updateCost,
  exportCostCSV,
  refreshTree,
  withoutRoomPrompts,
} from "./ui_tree.js";
import "./persist.js";
import {
  reseat,
  rotateWith,
  descendantsOf,
  releaseLockedRiders, normalizeStacks,
} from "./stack.js";
import { refLocked } from "./user_layers.js";

import { checkpointCommandHistory } from "./history.js";

const UI_COMMAND_HISTORY = Object.freeze({
  checkpoint: checkpointCommandHistory,
  current: currentHistoryId,
  begin: beginHistoryTransaction,
  commit: commitHistoryTransaction,
  abort: abortHistoryTransaction,
});
import { loadMEP } from "./mep.js";
import { renderPanel as refreshMEPPanel } from "./ui_mep.js";
import {
  markerItem, markerLabel, placeOnMarker, normalizeMarkers,
} from "./markers.js";
import { normalizeSlabOpenings } from "./slab_openings.js";
import { syncStairVoids } from "./stair_floors.js";
import { planDocumentChanged, isApplyingRemote } from "./plan_sync.js";
import "./ui_libpick.js";
import {
  exportParametricProject, importParametricProject, rebuildProject,
} from "./core/project.js";
import { exportSpatialProject, sceneDefaults } from "./core/spatial_project.js";
import "./parametric_cabinet.js";
import "./elevation.js";
import { ensureWallTypes } from "./wall_types.js";
import "./wall_curves.js";
import "./wall_schedule.js";
import "./wall_framing.js";
import "./cad_to_walls.js";
import "./geojson_to_walls.js";
import { packSheet, unpackSheet, syncBlueprintTraceControls } from "./blueprint_trace.js";
import "./chrome_posture.js";
import "./dropdown_menus.js";
import { normalizePlanStyle, planStyle } from "./plan_style.js";
import { initUI } from "./ui/init_ui.js";
import { savedItemFinish, savedWallFinish } from "./item_finishes.js";
import { armPreset, savedProduct } from "./catalog/placing.js";
import {
  furniturePlacementEnv, placeFurnAt, fitBetweenInPlanner,
} from "./ui/furniture_placement.js";
export { furniturePlacementEnv, placeFurnAt, fitBetweenInPlanner };
export { initUI };

export { select, fillProps, updateCost, exportCostCSV, refreshTree };
// for js/ui/init_ui.js (live bindings: it sees every reassignment)
export {
  UI_COMMAND_HISTORY, applyRoomFloor, bindLength, bindNum, compass, download,
  fmtHour, initDrawingPanel, lavaModule, loadLavaModule, loadRCModule,
  loadZombieModule, parseFieldLength, rcModule, restack, syncWalkView,
  turnItem, writeFieldLength, zombieModule,
};
// for js/ui/furniture_placement.js (live bindings: it sees every reassignment)
export { armToastDismiss, set_armToastDismiss };

var rcModule = null;
function loadRCModule() {
  return rcModule ? Promise.resolve(rcModule) : import("./rc.js").then(function (m) {
    rcModule = m;
    return m;
  });
}

// Night Shift (zombie survival) is lazy-loaded the same way — it pulls in a
// pile of procedural textures/audio nobody needs unless they ask for it.
var zombieModule = null;
function loadZombieModule() {
  return zombieModule
    ? Promise.resolve(zombieModule)
    : import("./zombies.js").then(function (m) {
        zombieModule = m;
        return m;
      });
}

var lavaModule = null;
function loadLavaModule() {
  return lavaModule
    ? Promise.resolve(lavaModule)
    : import("./lava.js").then(function (m) {
        lavaModule = m;
        return m;
      });
}

/* ---- stacking (js/stack.js) from the inspector ----
   Two edits in the inspector move a piece the stack has to follow: its HEIGHT
   (whatever stands on it has to rise or drop with its top) and its ROTATION
   (a stack turns with its host instead of sliding off the corner). Both are
   funnelled through these two so no field can forget one of them. */
/* A stairwell void is bound to its flight by `stairsId`, and usually lives on
   the storey above — so moving the stairs has to reach the active scene AND
   the stored floor scenes. Before this the link was written and never read,
   and the void simply stayed where it was. */
export { syncStairVoids };
function restack(it) {
  reseat(it);
  syncStairVoids(it);
  descendantsOf(it, new Set([it]), []).forEach(function (c) {
    touchItem3D(c, "move");
  });
}
function turnItem(it, deg) {
  if (refLocked(it)) return false;
  const position = surfaceTurnPosition(it, deg);
  if (!position) return false;
  var d = deg - (it.rot || 0);
  if (d % 360) releaseLockedRiders(it);
  it.rot = deg;
  /* Typed or clicked, this angle is the user's. The automatic facing
     (js/item_orient.js) never touches the piece again until "face by
     surroundings" hands it back. */
  markManualRot(it);
  syncStairVoids(it);
  rotateWith(it, d, new Set([it])).forEach(function (c) {
    touchItem3D(c, "move");
  });
  fitItemToSurfaces(it, position);
}

/* `mode` picks the 3D update this field needs. Fields that only touch the
   SELECTED PIECE take the per-item path — typing in a width box used to rebuild
   the whole scene on every keystroke, which is what made the size fields feel
   like they lagged. Omit it (walls, openings, rooms…) for a full rebuild. */
function bindInspectorEdit(id,edit) {
  if (!/^(w_|o_|nd_)/.test(id)) return edit;
  return function () {
    const sel = S.sel;
    if ((sel?.kind === "wall" && manuallyLocked(S,"wall",sel.ref)) ||
        (sel?.kind === "opening" && protectedOpening(S,sel.ref))) {
      fillProps();
      return sayWallLocked();
    }
    // A joined end needs a preview. Keep the dial's requested value and
    // focus until Done sends the final change, then ask once for approval.
    if (id === "w_len" && sel?.kind === "wall" && this.classList?.contains?.("dim-knob-live")) {
      const wall = sel.ref, end = editEnd(wall);
      if ((end !== "b" && nodeDegree(wall.a) > 1) || (end !== "a" && nodeDegree(wall.b) > 1)) return;
    }
    if (guardedWallTool(()=>{ edit.call(this); return true; }) === null) fillProps();
  };
}

function bindNum(id, fn, mode, eventName, validateFirst = false) {
  document.getElementById(id).addEventListener(eventName || "input", bindInspectorEdit(id,function () {
    if (!canEditPlan()) return;
    var v = parseFloat(this.value);
    if (isNaN(v)) return;
    if (!validateFirst) commitPending();
    var normalized = fn(v);
    if (validateFirst) {
      if (!fin(normalized)) return cancelPending();
      commitPending();
    }
    // A committed field must show the value that was actually accepted. This
    // matters for wall lengths, whose safety bounds used to leave (say) "2"
    // in the box while the model had already been clamped to 5 cm.
    if (fin(normalized)) this.value = normalized;
    if (mode && S.sel && S.sel.kind === "item") touchItem3D(S.sel.ref, mode);
    else S.dirty3D = true;
    render2D();
  }));
}

function lengthUnit(idOrEl) {
  var id = typeof idOrEl === "string" ? idOrEl : (idOrEl && idOrEl.id);
  var dom = inferDomainFromElementId(id);
  return displayUnit(dom || "plan");
}

function parseFieldLength(text, idOrEl) {
  var id = typeof idOrEl === "string" ? idOrEl : (idOrEl && idOrEl.id);
  var dom = inferDomainFromElementId(id);
  var cm = parseLen(text, dom || lengthUnit(idOrEl));
  return Number.isFinite(cm) ? cm : NaN;
}

function writeFieldLength(input, cm) {
  if (!input) return;
  writeLen(input, cm);
}

function bindLength(id, fn, mode, eventName, validateFirst = false) {
  var el = document.getElementById(id);
  if (!el) return;
  if (id === "w_th") el.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    this.blur();
  });
  el.addEventListener(eventName || "change", bindInspectorEdit(id,function () {
    if (!canEditPlan()) return;
    var v = parseFieldLength(this.value, id);
    if (!Number.isFinite(v)) return;
    if (!validateFirst) commitPending();
    var normalized = fn(v);
    if (validateFirst) {
      if (!fin(normalized)) return cancelPending();
      commitPending();
    }
    if (fin(normalized)) writeFieldLength(this, normalized);
    if (mode && S.sel && S.sel.kind === "item") touchItem3D(S.sel.ref, mode);
    else S.dirty3D = true;
    render2D();
  }));
}

/* ---- plan drawing style (js/plan_style.js) ----
   Switching style repaints the plan only: nothing in the model or the 3D scene
   depends on it. */
export function syncPlanStyleUI() {
  if (typeof document === "undefined") return;
  var cur = planStyle();
  document.querySelectorAll("[data-plan-style]").forEach(function (b) {
    var on = b.getAttribute("data-plan-style") === cur;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
  });
  document.body.classList.toggle("plan-presentation", cur === "presentation");
  var chip = document.querySelector(".plan-style-btn");
  if (chip) chip.setAttribute("aria-pressed", cur === "presentation" ? "true" : "false");
}
export function setPlanStyle(style) {
  var next = normalizePlanStyle(style);
  if (next === planStyle()) return;
  S.planStyle = next;
  syncPlanStyleUI();
  render2D();
}

/* ---- dollhouse cutaway (js/wall_cut.js) ----
   A view setting that saves with the scene, like the plan style. Every change
   rebuilds the walls, since the cut is geometry. */
export function syncCutawayUI() {
  if (typeof document === "undefined") return;
  var c = normalizeCutaway(S.cutaway);
  var cb = document.getElementById("cb_cutaway");
  if (cb) cb.checked = c.on;
  var opts = document.getElementById("cutawayOpts");
  if (opts) opts.hidden = !c.on;
  var h = document.getElementById("cutawayH");
  if (h && document.activeElement !== h) h.value = String(c.height);
  var out = document.getElementById("cutawayHOut");
  if (out) out.textContent = fmtLen(c.height);
  document.querySelectorAll("[data-cut-cap]").forEach(function (b) {
    var on = b.getAttribute("data-cut-cap") === c.cap;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
  });
  var chip = document.getElementById("dollhouseBtn");
  if (chip) chip.setAttribute("aria-pressed", c.on ? "true" : "false");
}
export function setCutaway(patch) {
  S.cutaway = normalizeCutaway(Object.assign({}, S.cutaway, patch || {}));
  syncCutawayUI();
  S.dirty3D = true;
  // the 3D view's Walls switch (js/ui_wall_view.js) shows the same bit
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("walls3d:changed"));
}

/* ---- persistence: one serializer shared by localStorage save and file export ---- */
// exported: the multiplayer visit flow (js/visit.js) snapshots/restores scenes
// Keep the final check and the read in the same turn. A second pointer can
// start while the first settlement is waking a suspended export or import.
export async function readSettledPlan(read) {
  while (pointerEdit(S)) await pointerEdit(S).settled;
  return read();
}

export function sceneObject(includeWorkspace, spatialOptions) {
  if (includeWorkspace) settleBeforeRead(S);
  const capture = S.presentationCapture?.workspace === S.workspace ? S.presentationCapture : null;
  const light = capture?.light;
  var data = {
    idc: S.idc,
    spatial: exportSpatialProject(S, spatialOptions),
    wallDrawDefaults: S.wallDrawDefaults,
    floorTex: S.floorTex,
    wallColor: S.wallColor,
    showCeiling: S.showCeiling,
    invisibleRoof: S.invisibleRoof,
    roof: S.roof,
    showDims: S.showDims,
    interiorDims: S.interiorDims,
    clearRule: CLEAR_RULE, // the rule its clearL values were measured under
    planStyle: S.planStyle,
    cutaway: S.cutaway,
    // acknowledged constraint warnings (js/constraint_engine.js) — an
    // "ignore this one" is a decision about the design, so it travels with it
    ignoredWarnings: S.ignoredWarnings,
    hour: light && light.floor === S.workspace.activeFloor && S.hour === light.lighting ? light.hour : S.hour,
    northAngle: S.northAngle,
    planRot: S.planRot,
    viewAxis: S.viewAxis,
    // real-world site params (lat/lon/zoom/overlay settings + fetched
    // footprint). Imagery itself is re-fetched on load, not stored.
    site: S.site,
    blueprintTrace: S.blueprintTrace,
    // MEP infrastructure networks (electrical/water/drain/comms) + view flags
    mep: S.mep
      ? {
          nodes: S.mep.nodes,
          runs: S.mep.runs,
          circuits: S.mep.circuits,
          branches: S.mep.branches,
          profile: S.mep.profile,
          show: S.mep.show,
          show3D: S.mep.show3D,
          xray: typeof S.mep.xray === "object" ? S.mep.xray : { walls: !!S.mep.xray, floor: false, ceiling: false },
          snapAngle: S.mep.snapAngle,
          wallRoute: S.mep.wallRoute,
          animate: S.mep.animate,
          layer: S.mep.layer,
          routePolicy: S.mep.routePolicy,
          vis: S.mep.vis,
          layerVis: S.mep.layerVis,
        }
      : undefined,
    smarthome: snapshotSmart(ensureSmartHome()),
    // embed custom-model definitions the scene uses, so exported files are
    // self-contained and load on machines without this browser's model library
    customModels: usedCustomModels(S.items), cabinetBoards: projectBoards(S.items), // and the user's own boards
    parametric: exportParametricProject(S),
  };
  if (includeWorkspace !== false && S.workspace) {
    // Keep the active floor current whenever any existing save/export path runs.
    var active = (S.workspace.floors || []).find(function (f) {
      return f.id === S.workspace.activeFloor;
    });
    if (active) active.scene = JSON.parse(JSON.stringify(data));
    data.workspace = S.workspace; attachMeshModels(data, S);
    // Keep live edits on the visited floor, but open the saved home where the presentation began.
    if (capture && active && capture.visiting === active.id && capture.floor !== active.id) {
      const original = S.workspace.floors.find(f => f.id === capture.floor);
      if (original?.scene) return {...original.scene, meshModels:data.meshModels, workspace:{...S.workspace,
        activeFloor:capture.floor, referenceFloor:capture.referenceFloor}};
    }
  }
  return data;
}
export function serialize() {
  return JSON.stringify(packSheet(sceneObject(true, { detached: false })));
}

export function applyData(d, { floorSwitch, beforeApply } = {}) {
  settleBeforeRead(S);
  // Accept either a parsed object or a raw JSON string (project store, visit
  // restore, and a few call sites pass one or the other). Reject anything else
  // up front so a corrupt import cannot partially wipe the live scene.
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch (err) {
      throw new Error("Invalid scene JSON");
    }
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) {
    throw new Error("Invalid scene data");
  }
  if (floorSwitch && d.workspace) d = { ...d, workspace: undefined };
  let scene = d.spatial ?? d;
  if (scene.items != null || scene.roomMeta != null) {
    d = structuredClone(d);
    normalizeProjectScenes(d);
    scene = d.spatial ?? d;
  }
  const { wallDefaults, acceptedAngles } = scene;
  const fields = ["nodes", "walls", "wallTypes", "openings", "markers", "slabOpenings", "annotations",
    "surveyFeatures", "cabinetPresets", "wallCons", "roomCons", "planVars"];
  d = { ...d, wallDefaults, acceptedAngles, items: floorList(d, "instances"), roomMeta: floorList(d, "rooms") };
  for (const field of fields) d[field] = floorList(d, field);
  return applyDataRequest(d, ++applyRequestGeneration, floorSwitch, beforeApply);
}

/* A request gets its place in the ordering before it can wait for the lazily
   loaded custom-model builder. Two requests may wait on the same import; the
   newest request, rather than the first promise callback registered, owns the
   right to commit once that import completes. */
var applyRequestGeneration = 0;

export function sceneRequestGuard() {
  const generation = applyRequestGeneration;
  return () => generation === applyRequestGeneration;
}

// Keep project preparation in the same ordering as scene loads and floor switches.
export function prepareProjectImport(project) {
  ++applyRequestGeneration;
  const current = sceneRequestGuard();
  if (projectNeedsBuilder(project) && !modelerNow())
    return loadModeler().then(current);
}

function applyDataRequest(d, requestGeneration, floorSwitch, beforeApply) {
  if (floorSwitch && !floorSwitch.current()) return Promise.resolve(false);
  // Resolve the builder before registering any catalogue entries.
  var customDefs = Array.isArray(d.customModels) ? d.customModels : [];
  /* projectNeedsBuilder() looks deeper than customDefs: a multi-storey project
     keeps each floor's definitions nested under workspace.floors[].scene, and
     switchFloor() applies those synchronously with no chance to await. Fetching
     once here, for the whole project, is what keeps every later floor switch
     correct. */
  if (projectNeedsBuilder(d)) {
    var modeler = modelerNow();
    if (!modeler) {
      /* Fetching the builder takes long enough for another scene request to
         arrive. Re-applying an older request then would silently overwrite the
         user's newer choice, so only the latest valid apply request may commit.
         Callers get false for a superseded request. */
      return loadModeler().then(async function () {
        // A press can start during the import. Recheck ownership after it settles.
        while (applyRequestGeneration === requestGeneration && pointerEdit(S))
          await pointerEdit(S).settled;
        if (applyRequestGeneration !== requestGeneration) return false;
        return applyDataRequest(d, requestGeneration, floorSwitch, beforeApply);
      });
    }
  }
  if (registerProjectMeshModels(d.meshModels)) refreshCatalogSelect();
  if (modeler) {
    var customAdded = 0;
    const floors = [d.workspace, ...(d.workspace?.designOptions || [])].flatMap(option => option?.floors || []);
    const stored = floors.flatMap(f=>f.scene?.customModels || []);
    stored.concat(customDefs).forEach(function (def) { if (modeler.registerCustomModel(def)) customAdded++; });
    if (customAdded) refreshCatalogSelect();
  }
  const nextId = projectIdStart(d);
  if (nextId == null) throw new Error("Invalid project IDs");
  const commit = beforeApply?.();
  if (commit === false) return Promise.resolve(false);
  floorSwitch?.activate();
  S.idc = repairDuplicateIds(d, nextId);
  importParametricProject(S, d.parametric || {}); loadProjectBoards(d.cabinetBoards);
  if (Array.isArray(d.cabinetPresets)) S.spatial.cabinetPresets = JSON.parse(JSON.stringify(d.cabinetPresets));
  loadPlanCatalogue(d);
  S.walls = (d.walls || [])
    .filter(function (w) {
      return w && S.nodes[w.a] && S.nodes[w.b];
    })
    .map(function (w) {
      const curve = wallCurveGeom(w, S.nodes);
      const profile = w.profile ?? w.heightProfile ?? w.wallProfile;
      return {
        id: w.id ?? uid(),
        locked: w.locked == null ? sceneDefaults.wall.locked : !!w.locked,
        ulayer: typeof w.ulayer === "string" ? w.ulayer : undefined,
        a: w.a,
        b: w.b,
        thickness: fin(w.thickness) ? w.thickness : sceneDefaults.wall.thickness,
        height: sceneDefaults.wall.height,
        ...wallHeights(w),
        wallTypeId: typeof w.wallTypeId === "string" ? w.wallTypeId : undefined,
        layers: Array.isArray(w.layers) ? JSON.parse(JSON.stringify(w.layers)) : undefined,
        flip: !!w.flip, ...(w.coreFace === true ? { coreFace: true } : {}),
        layersReversed: !!(w.layersReversed || w.reverseLayers || w.flip),
        datum: fin(w.datum) ? w.datum : ({
          "side-a": "side-a", "side-b": "side-b", "main-center": "main-center",
          outer: "exterior",
          mainOutside: "main-exterior",
          mainInside: "main-interior",
          inner: "interior",
          exterior: "exterior",
          "main-exterior": "main-exterior",
          center: "center",
          "main-interior": "main-interior",
          interior: "interior",
        })[w.datum] || sceneDefaults.wall.datum,
        kind: ["normal", "roomDivider", "half", "pony", "railing"].indexOf(w.kind) !== -1
          ? w.kind
          : sceneDefaults.wall.kind,
        phase: ["existing", "demolition", "demolish", "new"].indexOf(w.phase) !== -1
          ? (w.phase === "demolish" ? "demolition" : w.phase)
          : sceneDefaults.wall.phase,
        geometry: curve?.kind === "arc"
          ? { ...w.geometry, type: "arc", bulge: curve.bulge }
          : w.geometry && typeof w.geometry === "object"
          ? JSON.parse(JSON.stringify(w.geometry))
          : undefined,
        profile: profile && typeof profile === "object" ? structuredClone(profile) : undefined,
        physical: w.physical === false ? false : undefined,
        cornerTreatment: w.cornerTreatment && typeof w.cornerTreatment === "object"
          ? structuredClone(w.cornerTreatment) : undefined,
        baseProfile: Array.isArray(w.baseProfile)
          ? JSON.parse(JSON.stringify(w.baseProfile))
          : undefined,
        railing: w.railing && typeof w.railing === "object"
          ? JSON.parse(JSON.stringify(w.railing))
          : undefined,
        join: w.join && typeof w.join === "object"
          ? JSON.parse(JSON.stringify(w.join))
          : undefined,
        layerOverrides: Array.isArray(w.layerOverrides)
          ? JSON.parse(JSON.stringify(w.layerOverrides))
          : undefined,
        tex: w.tex || undefined, ...savedWallFinish(w),
        // dimension lock (js/constraint_engine.js). Absent in older files, and
        // absent means LOCKED — syncLocks() captures the measurements below
        // from the geometry that was just loaded.
        lock: typeof w.lock === "boolean" ? w.lock : undefined,
        lockL: fin(w.lockL) ? w.lockL : undefined,
        // face-length companion to lockL; older files get it from syncLocks()
        lockClearL: fin(w.lockClearL) ? w.lockClearL : undefined,
        lockAng: fin(w.lockAng) ? w.lockAng : undefined,
        // stated INTERIOR length (js/constraint_engine.js); syncClears() fills
        // it in for older files from the geometry as saved
        clearL: fin(w.clearL) ? w.clearL : undefined,
        // which face the stated length is measured along; absent = decide from
        // the drawing (js/geometry.js wallDimSide)
        dimSide: w.dimSide === 1 || w.dimSide === -1 || w.dimSide === 0
          ? w.dimSide
          : undefined,
        // which line of the wall S.nodes stores (js/geometry.js wallLocFace).
        // Absent = the centreline, which is what every older file means.
        loc: w.loc === "face" || w.loc === "center" ? w.loc : undefined,
        // "the user typed this length" — outranks derived lengths when an
        // over-constrained loop has to pick a wall to yield
        dimUser: w.dimUser ? 1 : undefined,
      };
    });
  S.openings = (d.openings || []).filter(function (o) {
    return o && fin(o.s) && fin(o.width);
  });
  for (const opening of S.openings) if (opening.id == null) opening.id = uid();
  ensureWallTypes(S);
  S.items = (d.items || [])
    .filter(function (it) {
      return (
        it &&
        FURN[it.type] &&
        fin(it.x) &&
        fin(it.z) &&
        fin(it.w) &&
        fin(it.d) &&
        fin(it.h)
      );
    })
    .map(function (it) {
      return {
        id: it.id ?? uid(),
        type: it.type,
        x: it.x,
        z: it.z,
        w: it.w,
        d: it.d,
        h: it.h,
        rot: fin(it.rot) ? it.rot : sceneDefaults.item.rot,
        embed: it.embed && typeof it.embed === "object" ? structuredClone(it.embed) : undefined,
        fit: it.fit?.wall != null && fin(it.fit.nx) && fin(it.fit.nz)
          ? { wall:it.fit.wall, nx:it.fit.nx, nz:it.fit.nz } : undefined,
        lightOn: it.lightOn,
        lightI: fin(it.lightI) ? it.lightI : undefined,
        lightColor: fin(it.lightColor) ? it.lightColor : undefined,
        // Spotlight shape from the inspector's light controls. This mapper
        // whitelists persisted item fields.
        spot: it.spot ? true : undefined,
        cone: fin(it.cone) ? it.cone : undefined,
        pitch: fin(it.pitch) ? it.pitch : undefined,
        // mounting height (world Y of the piece's bottom) — set when the piece
        // stands on a placeholder point that is up a wall or on the ceiling
        elev: fin(it.elev) ? it.elev : undefined,
        // the piece this one STANDS ON (js/stack.js). `elev` above is derived
        // from it and re-derived on load, so the link is the durable half.
        on: it.on != null ? it.on : undefined,
        /* The wall this piece is held flush against (js/item_align.js), so a
           kitchen run pushed against a wall is still against it after the file
           is reopened — and after that wall is later moved. */
        hold: it.hold && it.hold.wall != null
          ? {
              wall: it.hold.wall,
              gap: Number(it.hold.gap) || 0,
              side: it.hold.side === -1 ? -1 : 1, onWall: it.hold.onWall ? 1 : undefined,
            }
          : undefined,
        /* The angle was set by hand, so the automatic facing must keep its
           hands off it — a fact about the design, not about this session.
           (This mapper is a whitelist: without the line the flag is lost and
           a reopened plan starts re-turning pieces the user had aimed.) */
        ...savedRelations(it), rotUser: it.rotUser ? 1 : undefined, keep: keptOnLoad(it.keep), // kept distances (js/item_keep.js), cleaned
        locked: it.locked == null ? sceneDefaults.item.locked : !!it.locked,
        groupId: it.groupId, ...savedProduct(it), // js/catalog/placing.js
        ulayer: typeof it.ulayer === "string" && it.ulayer.length > 0 && it.ulayer.length <= 40 ? it.ulayer : undefined,
        // the piece's style variant (see furniture.js) — a plain id
        variant: typeof it.variant === "string" ? it.variant : undefined,
        ...savedItemFinish(it),
        /* A modular cabinet's whole design lives in `it.cab` (cabinet.js): its
           division, its fronts, the sheet each material role is bought as. It is
           plain JSON, and `normalizeSpec` re-validates whatever arrives here on
           first use, so a spec from an older file heals itself rather than
           throwing. Without this line a saved cabinet came back as the default
           preset for its size — the design, the materials and the price with it. */
        cab: it.cab && typeof it.cab === "object" ? it.cab : undefined,
        definitionId: typeof it.definitionId === "string" ? it.definitionId : undefined,
        parameterOverrides: it.parameterOverrides && typeof it.parameterOverrides === "object" ? it.parameterOverrides : undefined,
        materialOverrides: it.materialOverrides && typeof it.materialOverrides === "object" ? it.materialOverrides : undefined,
        configuration: it.configuration && typeof it.configuration === "object" ? it.configuration : undefined,
        runtimeState: it.runtimeState && typeof it.runtimeState === "object" ? it.runtimeState : undefined,
        // live smart-home state (lights / climate / appliances). Bindings live
        // on S.smarthome; this is the per-piece on/brightness/setpoint snapshot.
        smart: it.smart && typeof it.smart === "object" ? it.smart : undefined,
      };
    });
  // after S.items is final: a point whose object did not survive the filter
  // above simply loads as a free point
  S.markers = normalizeMarkers(d.markers, S.items);
  S.slabOpenings = normalizeSlabOpenings(d.slabOpenings);
  S.annotations = Array.isArray(d.annotations) ? d.annotations.filter(a => a && typeof a.kind === "string" && Number.isFinite(a.x) && Number.isFinite(a.z)) : [];
  S.surveyFeatures=normalizeSurveyFeatures(d.surveyFeatures);
  // …and a piece whose host did not survive simply loads on the floor. Mount
  // heights of stacked pieces are re-derived here rather than trusted, so a
  // file written before a model's shape changed still stacks correctly.
  normalizeStacks();
  if (d.workspace && typeof d.workspace === "object") {
    const previousWorkspace = S.workspace;
    S.workspace = { ...d.workspace, survey:normalizeSurvey(d.workspace.survey), navigationProfile:normalizeNavigationProfile(d.workspace.navigationProfile), guidance: normalizePlanningGuide(d.workspace.guidance) };
    if (Object.hasOwn(d.workspace, "drawings")) S.workspace.drawings = normalizeDrawings(d.workspace.drawings);
    S.workspace.documentKey = typeof d.workspace.documentKey === "string" && d.workspace.documentKey ? d.workspace.documentKey : newDocumentKey();
    S.workspace.baselines = normalizeBaselines(d.workspace.baselines);
    if ((typeof isApplyingRemote === "undefined" || !isApplyingRemote()) && previousWorkspace?.documentKey === S.workspace.documentKey)
      S.workspace.baselines = mergeBaselineArchives(previousWorkspace.baselines, S.workspace.baselines);
    S.workspace.redesign = normalizeRedesign(d.workspace.redesign, S.workspace.baselines);
    if (!Array.isArray(S.workspace.floors)) S.workspace.floors = [];
    if (!Array.isArray(S.workspace.constraints)) S.workspace.constraints = [];
    if (!Array.isArray(S.workspace.comments)) S.workspace.comments = [];
    if (!S.workspace.role) S.workspace.role = "owner";
    if (!S.workspace.quality) S.workspace.quality = "auto";
    setQualityPreset(S.workspace.quality);
  }
  if (!floorSwitch && !d.workspace) S.workspace = { ...S.workspace, documentKey: newDocumentKey(), baselines: Object.freeze([]), designOptions: undefined, designOption: undefined, redesign: {}, survey:normalizeSurvey(null), navigationProfile:normalizeNavigationProfile(), guidance: normalizePlanningGuide(null), cameraViews: [], sun: undefined };
  rebuildProject(S, FURN);
  if (!floorSwitch && typeof commit !== "function") planDocumentChanged();
  if (d.floorTex) S.floorTex = d.floorTex;
  if (fin(d.wallColor)) S.wallColor = d.wallColor;
  S.invisibleRoof = d.invisibleRoof === true;
  S.roof = d.roof && typeof d.roof === "object" ? d.roof : null;
  window.dispatchEvent(new Event("planner-navigation-restored"));
  if (d.showCeiling != null) S.showCeiling = d.showCeiling;
  if (d.showDims != null) S.showDims = d.showDims;
  if (d.interiorDims != null) S.interiorDims = !!d.interiorDims;
  // a file saved before plan styles existed opens as the technical plan
  S.planStyle = normalizePlanStyle(d.planStyle);
  S.cutaway = normalizeCutaway(d.cutaway);
  S.roomStamp=null;S.placeType=null;S.drawing=false;S.drawLanding=null;S.drawFrom=null;S.arcDraft=null;S.rectDraft=null;S.biteDraft=null;S.offsetDraft=null;S.joinPick=null;S.previewPt=null;S.action=null;S.drag=null;
  S.roomMeta = d.roomMeta || {};
  if (!floorSwitch) S.wallDefaults = structuredClone(d.wallDefaults || {});
  S.acceptedAngles = structuredClone(d.acceptedAngles || {});
  S.wallCons = Array.isArray(d.wallCons) ? JSON.parse(JSON.stringify(d.wallCons)) : [];
  S.roomCons = Array.isArray(d.roomCons) ? JSON.parse(JSON.stringify(d.roomCons)) : [];
  S.planVars = Array.isArray(d.planVars) ? JSON.parse(JSON.stringify(d.planVars)) : [];
  S.ignoredWarnings =
    d.ignoredWarnings && typeof d.ignoredWarnings === "object"
      ? d.ignoredWarnings
      : {};
  S.warnHover = S.warnSel = null;
  S.conHover = null;
  // an older file has no captured measurements — hold what it was saved with
  loadClears(d); // ...and its interior spans, re-read if saved under an older rule
  rememberWallSolve();
  if (fin(d.hour)) S.hour = d.hour;
  if (fin(d.northAngle)) S.northAngle = d.northAngle;
  S.planRot = fin(d.planRot) ? d.planRot : 0;
  S.viewAxis = d.viewAxis || "top";
  S.blueprintTrace = unpackSheet(d.blueprintTrace, floorSwitch ? null : S.workspace);
  syncBlueprintTraceControls();
  // a project without a location must not inherit the last project's units and sun
  if (!floorSwitch) S.site = Object.assign({}, BLANK_SITE);
  if (d.site && typeof d.site === "object") {
    // merge onto defaults so older files without newer fields stay valid
    S.site = Object.assign({}, S.site, d.site);
  }
  if (!floorSwitch || d.site) {
    // the site panel resyncs and refetches imagery (an event: ui_site.js imports ui.js)
    window.dispatchEvent(new CustomEvent("site:reload"));
  }
  loadMEP(d.mep);
  refreshMEPPanel();
  loadSmart(d.smarthome);
  syncDocumentControls();
  if (typeof window.__renderSmartHome === "function") window.__renderSmartHome();
  finishSceneApply(floorSwitch);
  if (typeof commit === "function") {
    commit();
    planDocumentChanged();
  }
  // Already applied — resolved, so `await applyData(...)` costs a microtask and
  // nothing else. Only the builder-fetch path above is genuinely asynchronous.
  return Promise.resolve(true);
}

/* What a piece belongs to and is for. The room checks (js/apartment_rules.js)
   read these: without them a reopened home warns that its dining table has no
   lamp and its kitchen no purpose. The generator's useZone and keepClear stay
   out: they are fixed boxes that go stale once the piece moves. */
function savedRelations(it) {
  const out = {};
  for (const key of ["facesId", "supportId", "anchorId", "mepNodeId"])
    if (typeof it[key] === "number" || typeof it[key] === "string") out[key] = it[key];
  for (const key of ["functionalZone", "source"])
    if (it[key] != null) out[key] = structuredClone(it[key]);
  for (const key of ["mounted", "estimated"]) if (it[key] === true) out[key] = true;
  return out;
}

// lifted out of applyDataRequest()
function loadPlanCatalogue(d) {
  S.nodes = loadPlanNodes(d.nodes);
  S.wallTypes = Array.isArray(d.wallTypes)
    ? JSON.parse(JSON.stringify(d.wallTypes))
    : [];
  S.wallDrawDefaults = Object.assign(
    { typeId: "generic", kind: "normal", datum: "center", loc: "center", dimSide: 0, from: "center", phase: "new", offsetDist: 120 },
    d.wallDrawDefaults && typeof d.wallDrawDefaults === "object"
      ? d.wallDrawDefaults
      : {},
  );
}

export const BLANK_SITE = Object.assign({}, S.site);

function loadPlanNodes(nodes) {
  const vertices = new Set();
  return (nodes || []).map(function (n) {
    const node = { x: fin(n && n.x) ? n.x : 0, z: fin(n && n.z) ? n.z : 0 };
    for (const key of ["locked", "fixed", "pinned"]) if (n?.[key] != null) node[key] = n[key];
    if (typeof n?.vid === "string" && n.vid.trim() && !vertices.has(n.vid)) {
      vertices.add(n.vid);
      node.vid = n.vid;
    }
    return node;
  });
}

// lifted out of applyDataRequest()
export function syncDocumentControls() {
  for (const [id, value] of [["cb_invisible_roof", S.invisibleRoof], ["cb_ceil", S.showCeiling],
    ["cb_dims", S.showDims], ["cb_interior", S.interiorDims]]) {
    const control = document.getElementById(id);
    if (control) control.checked = value;
  }
  const floor = document.getElementById("floorsel");
  if (floor) floor.value = S.floorTex;
  const wall = document.getElementById("wallcol");
  if (wall) wall.value = hexStr(S.wallColor);
  syncPlanStyleUI();
  syncCutawayUI();
  updatePlanGizmo();
  syncEnvUI();
}

function finishSceneApply(floorSwitch) {
  // rebuild the rooms/items tree — this also drives updateCost(), so without it
  // the panel keeps showing the PREVIOUS scene's rooms and price after a
  // load/import/visit. A loaded plan's rooms already exist, so no new-room
  // prompts for them.
  withoutRoomPrompts(refreshTree);
  select(null);
  S.dirty3D = true;
  if (!floorSwitch?.keepPlanView || !restoreVisiblePlanRotation(floorSwitch.previousPlanRot)) fitView();
  if (floorSwitch?.fromTab && plan?.offsetParent && has3D() && document.getElementById("view-3d")?.offsetParent)
    allowPlanFrameBeforeFloorRebuild();
  render2D();
  frameView();
  applyEnv();
  window.__plannerChrome?.renderFloorTabs();
  window.dispatchEvent(new CustomEvent("planner-units"));
}
// a changed unit setting (it carries the settings; a project load does not)
// must rewrite the open inspector's numbers together with their unit labels
if (typeof window !== "undefined" && window.addEventListener)
  window.addEventListener("planner-units", function (e) { if (e.detail) { fillProps(); render2D(); } });
function download(name, url) {
  var a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// Toast notifications (top-center, stacking, theme-aware). Every module's
// feedback goes through here, so the 2D hint bar stays a hint bar.
var toastRoot = null;
/* Global structure lock (the plan's padlock). Selecting a wall, corner, room
   or opening still works — only DRAGGING them is refused — so the lock can be
   left on for the whole furnishing pass without hiding the structure. */
export function setLockStruct(on) {
  S.lockStruct = !!on;
  var b = document.getElementById("lockStructBtn");
  if (b) {
    b.classList.toggle("active", S.lockStruct);
    var i = b.querySelector("i");
    if (i)
      i.className =
        "ph " + (S.lockStruct ? "ph-lock-simple" : "ph-lock-simple-open");
  }
  flash(t(S.lockStruct ? "lock_on" : "lock_off"), S.lockStruct ? "success" : null);
  /* S.lockStruct is a live accessor onto S.layers.structure.locked
     (js/state.js), so this button and the structure chip write the same bit.
     Persist it like any other layer preference and announce it: js/ui_layers.js
     re-syncs the chips off `layers:changed`, and js/view3d.js listens for the
     same event to re-apply layer state to the 3D roots. */
  saveLayers();
  window.dispatchEvent(new CustomEvent("layers:changed"));
  render2D();
  return S.lockStruct;
}

// 3D edit mode: drag pieces straight in the perspective view
export function setEdit3D(on) {
  var st = toggleEdit3D(!!on);
  var b = document.getElementById("edit3dBtn");
  if (b) b.classList.toggle("active", st);
  flash(t(st ? "edit3d_on" : "edit3d_off"), st ? "success" : null);
  return st;
}

/* Some gestures try an edit, measure it, and throw it away (see bestSquare).
   A discarded attempt must not announce itself, so the toasts raised inside one
   are dropped and the caller says what actually happened. */
var quiet = 0;
export function quietly(fn) {
  quiet++;
  try {
    return fn();
  } finally {
    quiet--;
  }
}

/* `action` ({ label, run }) adds one button to the toast — an immediate way to
   take back what the message announces — and keeps it up a little longer so
   there is time to reach for it. Returns a function that takes the toast down
   early, for a prompt that the user has just answered. */
export function flash(msg, kind, action) {
  if (quiet) return function () {};
  if (!toastRoot) {
    toastRoot = document.createElement("div");
    toastRoot.id = "toast-root";
    document.body.appendChild(toastRoot);
  }
  const toast = { msg, kind, action: action?.label };
  const existing = prepareToast(toastRoot, toast, action);
  if (existing) return existing;
  var el = document.createElement("div");
  el.className = "toast" + (kind === "error" ? " toast-error" : kind === "success" ? " toast-success" : "");
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  const icon = kind === "error" ? "!" : kind === "success" ? "✓" : "i";
  el.innerHTML = '<i aria-hidden="true">' + icon + '</i><span></span>';
  el.toast = toast;
  function dismiss() {
    if (toast.gone) return;
    toast.gone = true;
    clearTimeout(toast.timer);
    el.classList.remove("on");
    setTimeout(() => el.remove(), 300);
  }
  if (action && action.label && typeof action.run === "function") {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-act";
    btn.textContent = action.label;
    btn.addEventListener("click", function () { dismiss(); action.run(); });
    el.appendChild(btn);
  }
  toastRoot.appendChild(el);
  el.querySelector("span").textContent = msg;
  requestAnimationFrame(function () {
    placeToasts(toastRoot); // a frame later: the tool that was just armed has its bar up
    if (!toast.gone) el.classList.add("on");
  });
  toast.restart = next => {
    action = next;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(dismiss, action ? 4500 : 2400);
    return dismiss;
  };
  return toast.restart(action);
}

// Minimal shared modal on the .bp-overlay/.bp-modal theme classes.
// Returns {overlay, modal, body, actions, close, onClose}; Escape / backdrop click close it.
export function closePlannerOverlays() {
  document.querySelectorAll(".bp-overlay").forEach(function (o) {
    if (o.closePlannerModal) o.closePlannerModal();
    else if (o.parentNode) o.parentNode.removeChild(o);
  });
}

export function openModal(titleText) {
  closePlannerOverlays();
  var overlay = document.createElement("div");
  overlay.className = "bp-overlay";
  var modal = document.createElement("div");
  modal.className = "bp-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  if (titleText) modal.setAttribute("aria-label", titleText);
  var head = document.createElement("div");
  head.className = "modal-head-row";
  var h = document.createElement("h3");
  h.textContent = titleText;
  head.appendChild(h);
  var closeX = document.createElement("button");
  closeX.type = "button";
  closeX.className = "modal-close-x";
  closeX.setAttribute("aria-label", t("close"));
  closeX.textContent = "×";
  closeX.addEventListener("click", function () { close(); });
  head.appendChild(closeX);
  var body = document.createElement("div");
  body.style.display = "flex";
  body.style.flexDirection = "column";
  body.style.gap = "12px";
  var actions = document.createElement("div");
  actions.className = "bp-btnrow";
  modal.appendChild(head);
  modal.appendChild(body);
  modal.appendChild(actions);
  overlay.appendChild(modal);
  var closeHandlers = [];
  var closed = false;
  var observer;
  function close() {
    if (closed) return;
    closed = true;
    observer?.disconnect();
    document.removeEventListener("keydown", onKey);
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    for (var i = 0; i < closeHandlers.length; i++) {
      try { closeHandlers[i](); } catch (e) {}
    }
  }
  function onKey(e) {
    if (e.key === "Escape") { e.stopPropagation(); close(); } // the selection behind it stays
  }
  overlay.addEventListener("mousedown", function (e) {
    if (e.target === overlay) close();
  });
  overlay.addEventListener("pointerdown", function (e) {
    if (e.target === overlay) close();
  });
  document.addEventListener("keydown", onKey);
  overlay.closePlannerModal = close;
  document.body.appendChild(overlay);
  if (typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => { if (!overlay.isConnected) close(); });
    observer.observe(document.body, { childList: true });
  }
  return {
    overlay: overlay,
    modal: modal,
    body: body,
    actions: actions,
    close: close,
    onClose: function (fn) {
      if (typeof fn === "function") closeHandlers.push(fn);
    }
  };
}

function fmtHour(h) {
  var hh = Math.floor(h),
    mm = Math.round((h - hh) * 60);
  return (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm;
}
function compass(a) {
  a = ((a % 360) + 360) % 360;
  var d = t("c_dirs");
  return a + "° · " + t("c_north") + " " + d[Math.round(a / 45) % 8];
}
export function lockUI() {
  document.getElementById("workspace").style.pointerEvents = "none";
}
export function unlockUI() {
  document.getElementById("workspace").style.pointerEvents = "";
}
/* The two rotate buttons show the step they will actually apply, and the step
   chooser shows which one is live. One readout, so a 90° press can never look
   like a 15° one. */
export function syncRotStepUI() {
  var step = rotStep();
  document.querySelectorAll("[data-act^='rotStep']").forEach(function (b) {
    var v = parseInt(b.getAttribute("data-act").slice(7), 10);
    b.classList.toggle("active", v === step);
  });
  document.querySelectorAll(".rot-step-lbl").forEach(function (el) {
    el.textContent = step + "\u00b0";
  });
}

var armToastDismiss = null; // the open "Click the plan to place X" toast
function set_armToastDismiss(value) { return armToastDismiss = value; }

export function addFurnItem(type, preset = null) { // preset: a product at its real size (js/catalog/placing.js)
  if (!canEditPlan()) return;
  armPreset(preset);
  /* With a placeholder point selected, the library becomes that point's picker:
     the piece lands ON the point instead of in the middle of the view. This is
     the "add the object later" half of the feature — the point was placed and
     measured first, the object is chosen whenever you have decided. */
  var mk = S.sel && S.sel.kind === "marker" ? S.sel.ref : null;
  if (mk) {
    var held = markerItem(mk);
    if (refLocked(held)) return;
    if (!replaceMarkerItem(mk, type, held)) {
      flash(t("f_placeFail"), "error");
      return;
    }
    flash(t("f_mkPlaced", { name: flabel(type), pt: markerLabel(mk) }), "success");
    S.dirty3D = true;
    render2D();
    refreshTree();
    fillProps();
    return;
  }
  S.placeType = type;
  var planEl = document.getElementById("plan");
  if (planEl) planEl.style.cursor = "crosshair";
  window.dispatchEvent(new CustomEvent("planner-place"));
  armToastDismiss = flash(t("furn_place_armed", { name: preset?.traits?.product?.name || flabel(type) }));
}
function replaceMarkerItem(mk, type, held) {
  if (!canEditPlan()) return null;
  if (!FURN[type] || !fin(mk.x) || !fin(mk.z)) return null;
  cancelPending();
  const edit = beginHistoryTransaction();
  let placed;
  try {
    if (held && !applyRemove({ kind: "item", ref: held })) return null;
    placed = placeOnMarker(mk, type);
  } finally {
    if (placed) commitHistoryTransaction(edit);
    else {
      abortHistoryTransaction(edit);
      const marker = S.markers.find(m => m.id === mk.id);
      if (marker) select({ kind: "marker", ref: marker });
    }
  }
  return placed;
}
export function syncEnvUI() {
  document.getElementById("hour").value = S.hour;
  document.getElementById("hourval").textContent = fmtHour(S.hour);
  document.getElementById("north").value = S.northAngle;
  document.getElementById("northval").textContent = compass(S.northAngle);
  syncBackdropUI();
}

// show/hide + label the first/third-person + free-move toggle buttons
function syncWalkView(on, mode) {
  // the 3D view's own Walk / Third person toggles (planner_3d.js) follow too
  window.dispatchEvent(new Event("planner-navigation-restored"));
  var btn = document.getElementById("walkViewBtn");
  if (btn) {
    btn.style.display = on ? "" : "none";
    var m = mode || walkViewMode();
    var lbl = document.getElementById("walkViewLbl");
    if (lbl) lbl.textContent = m === "tpv" ? "TPV" : "FPV";
    btn.classList.toggle("active", m === "tpv");
  }
  var fb = document.getElementById("freeMoveBtn");
  if (fb) {
    fb.style.display = on ? "" : "none";
    fb.classList.toggle("active", isFreeMove());
  }
  var pb = document.getElementById("physicsBtn");
  if (pb) {
    pb.style.display = on ? "" : "none";
    pb.classList.toggle("active", isPhysicsEnabled());
  }
  var cdb = document.getElementById("clearDebrisBtn");
  if (cdb) {
    cdb.style.display = on ? "" : "none";
  }
  var hmb = document.getElementById("hitModeBtn");
  if (hmb) {
    hmb.style.display = on ? "" : "none";
  }
  var sw = document.getElementById("strengthWrap");
  if (sw) {
    sw.style.display = on ? "inline-flex" : "none";
  }
}

/* Which end of the selected wall a length/angle edit moves: the half the user
   picked (hover+click in the plan, or the inspector's segmented control), and
   only failing that the old heuristic — move the freer end. */
export function editEnd(w) {
  if (S.wallEditEnd === "a" || S.wallEditEnd === "b" || S.wallEditEnd === "mid")
    return S.wallEditEnd;
  return nodeDegree(w.a) < nodeDegree(w.b) ? "a" : "b";
}
/* Auto face selection depends on the surrounding room/joints. A length or
   angle edit can deliberately release one of those joints, so resolve and
   pin the face before moving anything; otherwise the same physical wall can
   silently switch to its opposite face halfway through the edit. */
export function pinDimSide(w) {
  if (w.dimSide !== 1 && w.dimSide !== -1 && w.dimSide !== 0)
    w.dimSide = wallDimSide(w);
}
export function afterWallDim(w, before, target, end) {
  const move = [w.a, w.b].map(node => ({ node, x: S.nodes[node].x, z: S.nodes[node].z }));
  for (const m of move) Object.assign(S.nodes[m.node], before[m.node]);
  return applyWallPlan({ move, activeWalls: [w.id], fit: { id: w.id, length: target, end } }, { recorded: true });
}

/* Put a floor material on a room. There are now three ways to ask for it — the
   inspector select, the contextual row's Floor button and a double-tap on the
   plan — and exactly one of them may own the rule that makes the pick stick.

   That rule is the custom-texture drop. An uploaded image on a room OVERRIDES
   its material in 3D (`cTex` beats `t` in view3d.js fmatFor), so choosing a
   preset on top of one used to change a value nothing renders: the tile you
   picked was simply not the floor you got, with nothing on screen saying why.
   The upload is discarded and the swap is named, because silently throwing
   away an image somebody chose is the other way to get this wrong. */
function applyRoomFloor(key, type) {
  if (!canEditPlan() || !key || !type) return false;
  var meta = (S.roomMeta[key] = S.roomMeta[key] || {});
  var hadTex = !!meta.floorTex;
  if (meta.floor === type && !hadTex) return false; // nothing to undo
  pushHistory();
  meta.floor = type;
  if (hadTex) delete meta.floorTex;
  S.dirty3D = true;
  fillProps();
  render2D();
  if (hadTex) flash(t("floor_custom_dropped"));
  return true;
}

/* What to say afterwards. A squaring that cost other walls their stated length
   says so and how many — the plan quietly changing size behind a cheerful
   "squared to 90°" is what made this operation untrustworthy. */
export function squaredMsg(score, okKey) {
  if (!score || !score.resized) return t(okKey || "f_jointSquared");
  return score.resized === 1
    ? t("f_squaredResized1")
    : t("f_squaredResized", { n: score.resized });
}
export function squareWall(w, end) {
  if (!w) return false;
  const pins = pinnedNodes();
  if (pins[w.a] && pins[w.b]) return false;
  const chosen = pins[w.a] ? "b" : pins[w.b] ? "a" : end || editEnd(w);
  const angle = Math.round(wallGeom(w).ang / (Math.PI / 2)) * 90;
  const plan = applyWallPlan({ input: { id: w.id, angle, end: chosen } });
  return plan.ok && { resized: plan.walls.filter(q => q.id !== w.id && q.lengthFrom !== q.lengthTo).length };
}

export function squareJoint(ni, wA, wB) {
  return previewSquare(ni, wA && wB ? [wA.id, wB.id] : undefined);
}

/* Numeric corner-angle authoring. A corner is enough geometry to state this
   dimension; selecting two corners remains the separate compare/equal-angle
   workflow. The first Apply is read-only. If the driven arm closes a loop (or
   its far-side component is pinned), the modal asks for explicit permission
   before the solver may trade any wall length for the requested angle. */
export function showJointAngleDialog(ni) {
  var sec = angleSectorAtNode(ni);
  if (!sec) {
    flash(t("nd_set_angle_need_two"), "error");
    return false;
  }
  var current = sectorAngle(sec), dlg = openModal(t("nd_set_angle_title"));
  var readout = document.createElement("p");
  readout.className = "t";
  readout.textContent = t("nd_set_angle_current", {
    v: Math.round((Number(current) || 0) * 10) / 10,
  });
  var label = document.createElement("label");
  label.className = "dim-row";
  var caption = document.createElement("span");
  caption.textContent = t("nd_set_angle_value");
  var input = document.createElement("input");
  input.type = "number";
  input.inputMode = "decimal";
  input.min = "0.1";
  input.max = "359.9";
  input.step = "0.1";
  input.value = Math.round((Number(current) || 90) * 10) / 10;
  label.appendChild(caption);
  label.appendChild(input);
  var note = document.createElement("small");
  note.className = "parametric-proposal-issue";
  note.hidden = true;
  dlg.body.appendChild(readout);
  dlg.body.appendChild(label);
  dlg.body.appendChild(note);

  var cancel = document.createElement("button");
  cancel.textContent = t("cancel");
  cancel.addEventListener("click", dlg.close);
  var apply = document.createElement("button");
  apply.className = "btn-accent";
  apply.textContent = t("nd_set_angle_apply");
  dlg.actions.appendChild(cancel);
  dlg.actions.appendChild(apply);

  function invalid() {
    note.hidden = false;
    note.textContent = t("nd_set_angle_invalid");
    input.focus();
  }
  function finish(value, allowLengthChange) {
    if (!canEditPlan()) return;
    const plan = applyWallPlan({ jointAngle: { sector: sec, value, allowLengthChange } }, { mode: "whole" });
    if (!plan.ok) return;
    dlg.close();
    if (!plan.unresolved.after.length) flash(t("nd_angle_set", { v: Math.round(value * 10) / 10 }), "success");
  }
  function submit() {
    var value = Number(input.value);
    if (!Number.isFinite(value) || value <= 0 || value >= 360) return invalid();
    var impact = jointAngleLengthImpact(sec, value);
    if (!impact.needsChange) return finish(value, false);

    /* Do not mutate the plan until this second, explicit choice. The Cancel
       path therefore needs no rollback and cannot leave a half-authored
       constraint behind. */
    note.hidden = false;
    note.textContent = t("nd_set_angle_length_warning", { n: impact.walls.length });
    input.disabled = true;
    apply.remove();
    var allow = document.createElement("button");
    allow.className = "btn-accent";
    allow.textContent = t("nd_set_angle_allow_lengths");
    allow.addEventListener("click", function () { finish(value, true); });
    dlg.actions.appendChild(allow);
  }
  apply.addEventListener("click", submit);
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); submit(); }
  });
  setTimeout(function () { input.focus(); input.select(); }, 0);
  return true;
}

/* The Drawing overlay's on-screen settings. Per-viewer preferences, so they
   live in localStorage (guarded: private windows throw) rather than the plan. */
var drawingPanelReady = false;
function initDrawingPanel() {
  if (drawingPanelReady) return;
  var panel = document.getElementById("drawing3dPanel");
  if (!panel) return;
  drawingPanelReady = true;
  var hiddenIn = document.getElementById("drawing3dHidden"),
    hoverIn = document.getElementById("drawing3dHover"),
    inkIn = document.getElementById("drawing3dHoverInk");
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem("home3d_drawing3d") || "{}") || {}; } catch (e) { saved = {}; }
  if (Number.isFinite(saved.hiddenOpacity)) hiddenIn.value = Math.round(saved.hiddenOpacity * 100);
  if (typeof saved.hover === "boolean") hoverIn.checked = saved.hover;
  if (Number.isFinite(saved.hoverOpacity)) inkIn.value = Math.round(saved.hoverOpacity * 100);
  function apply() {
    var prefs = setDrawingOptions({
      hiddenOpacity: Number(hiddenIn.value) / 100,
      hover: hoverIn.checked,
      hoverOpacity: Number(inkIn.value) / 100,
    });
    document.getElementById("drawing3dHiddenOut").textContent = hiddenIn.value + "%";
    document.getElementById("drawing3dHoverInkOut").textContent = inkIn.value + "%";
    inkIn.disabled = !hoverIn.checked;
    panel.classList.toggle("hover-off", !hoverIn.checked);
    try { localStorage.setItem("home3d_drawing3d", JSON.stringify(prefs)); } catch (e) {}
  }
  [hiddenIn, hoverIn, inkIn].forEach(function (input) {
    input.addEventListener("input", apply);
    input.addEventListener("change", apply);
  });
  apply();
}
