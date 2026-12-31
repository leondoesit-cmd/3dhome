import { syncShell } from "../pro_shell.js";
import { sceneLists } from "../floor_scene.js";
/* Project files and saved plans share validation and one undo boundary. */
import { isProjectFile, normalizeProjectScenes } from "../core/project_store.js";
import { pushHistory, resetSharedDocumentHistory } from "../history.js";
import { startMsg } from "../studio_shell/start_strings.js";
import { pointerEdit } from "../wall_protection.js";
import { leaveForImport, isVisiting, visitRequestGuard } from "../visit.js";
import { saveProject } from "../project_store.js";
import { closeSharedHome, hasSharedPlan, reopenSharedDocument, isSharedCopy } from "../plan_sync.js";
import { isDirty, keepHome, startRecoveryLineage } from "../persist.js";
import { PRICE } from "../furniture_meta.js";
import { checkpointBoards } from "../cabinet/custom_boards.js";
import { unpackSheet, syncBlueprintTraceControls } from "../blueprint_trace.js";
import { readSettledPlan, applyData, fillProps, flash, prepareProjectImport, refreshTree, sceneRequestGuard, serialize, syncDocumentControls } from "../ui.js";
import { renderPanel as refreshMEPPanel } from "../ui_mep.js";
import { withoutRoomPrompts } from "../ui_tree.js";
import { render2D } from "../plan2d.js";
import { S } from "../state.js";
import { newDocumentKey, normalizeBaselines, normalizeRedesign } from "../redesign.js";
import { normalizePlanningGuide } from "../planning_guide.js";
import { importParametricProject, rebuildProject } from "../core/project.js";
import { FURN } from "../furniture_models.js";
import { normalizeSurvey } from "../survey.js";
import { normalizeNavigationProfile } from "../navigation_profile.js";
import { normalizeDrawings } from "../saved_drawings.js";
import { ensureWallTypes } from "../wall_types.js";
import { snapshotSmart } from "../smarthome.js";
import { t } from "../i18n.js";

// Run the model migrations on the detached input, including scenes that
// will only become active on a later floor or design-option switch.
function prepareScene(data) {
  if (data.smarthome) JSON.stringify(snapshotSmart(data.smarthome));
  const ws = data.workspace;
  unpackSheet(data.blueprintTrace, ws);
  if (ws) {
    ws.survey = normalizeSurvey(ws.survey);
    ws.navigationProfile = normalizeNavigationProfile(ws.navigationProfile);
    ws.guidance = normalizePlanningGuide(ws.guidance);
    ws.baselines = normalizeBaselines(ws.baselines);
    ws.redesign = normalizeRedesign(ws.redesign, ws.baselines);
    if (Object.hasOwn(ws, "drawings")) ws.drawings = normalizeDrawings(ws.drawings);
    prepareFloors(ws);
  }
  const spatial = data.spatial ?? data;
  const { items, walls, nodes, wallTypes, cabinetPresets } = sceneLists(data);
  const state = { items, walls, nodes, wallTypes, cabinetPresets };
  ensureWallTypes(state);
  spatial.wallTypes = state.wallTypes;
  importParametricProject(state, data.parametric || {});
  rebuildProject(state, FURN);
}

function prepareFloors(option) {
  for (const floor of option.floors || []) if (floor.scene) prepareScene(floor.scene);
  for (const nested of option.designOptions || []) prepareFloors(nested);
}

export function freshWorkspace(intention) {
  const { role, quality } = S.workspace;
  return {
    id: "project-default", name: "Home project", documentKey: newDocumentKey(), role, quality,
    activeFloor: "floor-1", floors: [], constraints: [], comments: [], baselines: Object.freeze([]), redesign: {},
    guidance: normalizePlanningGuide({ enabled: intention === "design" || intention === "recreate", intention: intention || "explore" }),
  };
}

// Validate before taking history, including the asynchronous custom model path.
// `wanted` belongs to an open nobody pressed for: it is asked again at every
// wait, so work done or a guest admitted meanwhile stops the replacement.
export function importProject(raw, {recovered = false, wanted = () => true, beforeInstall} = {}) {
  const data = typeof raw === "string" ? JSON.parse(raw) : JSON.parse(JSON.stringify(raw));
  normalizeProjectScenes(data);
  if (!isProjectFile(data)) throw new Error(startMsg("badProject"));
  prepareScene(data);
  JSON.stringify(data);
  const ready = prepareProjectImport(data);
  if (!ready) return openPreparedProject(data, recovered, wanted, beforeInstall);
  const visiting = isVisiting();
  const sameVisit = visitRequestGuard();
  return ready.then(current => {
    if (!wanted()) return false;
    if (current && sameVisit()) return openPreparedProject(data, recovered, wanted, beforeInstall);
    return visiting ? returnInterrupted() : false;
  });
}

function returnInterrupted() {
  flash(startMsg("returnInterrupted"), "error");
  return false;
}

// A fresh start, a drawing and an open all wait for the same durable copy.
// Recheck both request owners after storage yields to the event loop.
export async function prepareReplacement() {
  prepareProjectImport({});
  const returning = leaveForImport();
  const current = sceneRequestGuard();
  if (returning !== undefined && (!await returning || !current())) return returnInterrupted();
  const sameVisit = visitRequestGuard();
  const valid = () => current() && sameVisit();
  const kept = await readSettledPlan(()=>!valid() || !isDirty() || keepHome(serialize, valid));
  if (!kept) {
    if (valid() && !globalThis.__modelForgeCloud) flash(startMsg("keepHomeFailed"), "error");
    return false;
  }
  return valid();
}

async function openPreparedProject(data, recovered, wanted, beforeInstall) {
  if (!wanted()) return false;
  const returning = leaveForImport();
  if (returning !== undefined) {
    const current = sceneRequestGuard();
    if (!await returning || !current()) return returnInterrupted();
  }
  const project = { ...data, workspace: { ...(data.workspace || freshWorkspace()) } };
  // Returning restores a parked journal, but the old guests left the room.
  let shared = !returning && hasSharedPlan();
  const current = sceneRequestGuard();
  const sameVisit = visitRequestGuard();
  const valid = () => current() && sameVisit() && wanted();
  const kept = await readSettledPlan(()=>!valid() || !isDirty() || keepHome(serialize, valid));
  if (!kept) {
    if (valid() && !globalThis.__modelForgeCloud) flash(startMsg("keepFailed"), "error");
    return false;
  }
  if (!valid()) return false;
  shared ||= !returning && hasSharedPlan();
  const sameHome = hasSharedPlan() && isSharedCopy(project.workspace);
  if (isDirty() && shared && sameHome && project.workspace.role !== "viewer") {
    // A guest edit can arrive during the transaction. Keep the latest scene
    // before committing the replacement, or stop if another request won.
    let previous = await readSettledPlan(serialize);
    while (valid()) {
      try {
        await saveProject(S.workspace.id || newDocumentKey(), S.workspace.name, previous, startMsg("beforeOpen"));
      } catch {
        flash(startMsg("keepFailed"), "error");
        return false;
      }
      if (!valid()) return false;
      const latest = await readSettledPlan(()=>valid() && serialize());
      if (latest === previous) break;
      if (!valid() || !await readSettledPlan(()=>valid() && keepHome(serialize, valid))) {
        if (valid()) flash(startMsg("keepFailed"), "error");
        return false;
      }
      previous = await readSettledPlan(serialize);
    }
    shared ||= !returning && hasSharedPlan();
  }
  if (beforeInstall) {
    while (valid()) {
      if (!await beforeInstall()) return false;
      if (!pointerEdit(S)) break;
      await readSettledPlan(() => {});
    }
  }
  return readSettledPlan(()=>{
    if (!valid()) return false;
    if (hasSharedPlan() && sameHome) project.workspace.documentKey = newDocumentKey();
    return installProject(project, shared, returning, sameHome, recovered);
  });
}

function restoreFields(object, previous) {
  for (const key of Object.keys(object)) if (!Object.hasOwn(previous, key)) delete object[key];
  Object.defineProperties(object, previous);
}

function refreshAfterRollback() {
  // The failed load may have notified listeners or rendered only part of
  // the rejected scene. Give each panel a chance to repaint the restored one.
  for (const refresh of [syncDocumentControls, syncBlueprintTraceControls, refreshMEPPanel,
    () => withoutRoomPrompts(refreshTree), fillProps, render2D,
    () => window.__renderSmartHome?.(), () => window.__plannerChrome?.renderFloorTabs()]) {
    try { refresh(); } catch { /* Preserve the import error if a renderer still fails. */ }
  }
  window.dispatchEvent(new Event("planner-navigation-restored"));
  window.dispatchEvent(new CustomEvent("site:reload"));
  window.dispatchEvent(new CustomEvent("layers:changed"));
  window.dispatchEvent(new CustomEvent("planner-units"));
}

// Scene loaders write through S and its spatial aliases. Isolate the mutable
// containers, keeping the old objects available for rollback and Undo.
async function installProject(project, shared, returning, sameHome, recovered) {
  const previous = Object.getOwnPropertyDescriptors(S);
  const furniture = Object.getOwnPropertyDescriptors(FURN);
  const prices = Object.getOwnPropertyDescriptors(PRICE);
  const restoreBoards = checkpointBoards();
  let committed = false;
  function beforeApply() {
    S.spatial = {...S.spatial, cabinetPresets:[]};
    S.parametric = {...S.parametric};
    S.mep = structuredClone(S.mep);
    S.smarthome = {...S.smarthome};
    return () => {
      const installed = Object.getOwnPropertyDescriptors(S);
      restoreFields(S, previous);
      if (returning && hasSharedPlan()) closeSharedHome();
      if (hasSharedPlan() && sameHome) reopenSharedDocument();
      if (!shared) pushHistory(undefined, undefined, "project-import");
      restoreFields(S, installed);
      startRecoveryLineage(recovered ? undefined : serialize());
      committed = true;
    };
  }
  try {
    const applied = await applyData(project, {beforeApply});
    if (applied) syncShell();
    if (applied && shared) resetSharedDocumentHistory();
    if (applied && (S.roomCons.some(c => c.roomReview) || Object.values(S.roomMeta).some(m => m?.roomReview)))
      flash(t("roomReview"), "error");
    return applied;
  } catch (error) {
    if (!committed) {
      restoreFields(S, previous);
      restoreFields(FURN, furniture);
      restoreFields(PRICE, prices);
      restoreBoards();
      refreshAfterRollback();
    }
    throw error;
  }
}
