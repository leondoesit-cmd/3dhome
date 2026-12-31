/* The planner's file/project and undo/redo actions, dispatched by runAction,
   split out of js/ui/run_action.js. It shares the editor's state through live
   imports from ../ui.js and ./ui_locals.js. */
import { startMsg } from "../studio_shell/start_strings.js";
import { syncBlueprintTraceControls } from "../blueprint_trace.js";
import { pointerEdit, settleBeforeRead } from "../wall_protection.js";
import { loadLocalProject, saveLocalProject } from "../core/project_store.js";
import { defaultApartment } from "../demo_house.js";
import { deliverExport } from "../export_delivery.js";
import { pushHistory, redo, undo } from "../history.js";
import { t } from "../i18n.js";
import { setTool } from "../interaction.js";
import { loadMEP } from "../mep.js";
import { getDirtyRevision, markSaved, rememberGestureSave, confirmFileBackup } from "../persist.js";
import { fitView, planImageCanvas, render2D, updatePlanGizmo } from "../plan2d.js";
import { waitForPlanPictures } from "../plan2d/items.js";
import { S, DEFAULT_HOUR } from "../state.js";
import { normalizeSurvey } from "../survey.js";
import { renderPanel as refreshMEPPanel } from "../ui_mep.js";
import { sayWallLocked } from "../interaction/wall_edit.js";
import { manuallyLocked } from "../layers.js";
import { fillProps, wallTakeoffRows } from "../ui_props.js";
import { exportCostCSV, refreshTree, withoutRoomPrompts } from "../ui_tree.js";
import { flash, readSettledPlan, serialize, syncEnvUI, prepareProjectImport, sceneRequestGuard } from "../ui.js";
import { importProject } from "../ui/project_import.js";
import { exportWallScheduleFile, saveTextDownload } from "../ui/wall_schedule.js";
import { applyEnv, frameView, has3D, snapshot3D } from "../view3d.js";
import { uiLocals } from "./ui_locals.js";
import { csvCell } from "../wall_schedule.js";
import { drawPngSheet } from "./png_sheet.js";

export const RUN_HISTORY_ACTIONS = new Set(["undo", "redo"]);

// split out of runAction()
async function runHistoryAction(act, ev) {
  if (act === "undo") undo();
  else if (act === "redo") redo();
}

export const RUN_FILE_ACTIONS = new Set([
  "exportWallSchedule", "newPlan", "photo", "reset", "save", "load", "exportjson", "importjson",
  "importBlueprint", "importBlueprintTrace", "roomScan", "png2d", "png3d", "exportgltf",
  "cutPlan", "exportCost", "uploadFloorTex", "uploadWallTex", "clearWallTex", "exportWallTakeoff",
  "proDrawing", "clearCache",
]);

// All requests waiting for a settled plan will read the same snapshot. Once
// captured, a new drag may need its own save while storage is still writing.
let waitingSave = null;
async function savePlan(dismiss) {
  let read = false;
  try {
    let savingRevision;
    const json = await readSettledPlan(() => {
      waitingSave = null;
      read = true;
      dismiss?.();
      savingRevision = getDirtyRevision();
      return serialize();
    });
    if (S.action) rememberGestureSave(json);
    await saveLocalProject(json);
    markSaved(savingRevision);
    flash(t("f_saved"), "success");
  } catch (err) {
    if (!read) waitingSave = null; // a wait that failed must not swallow the next save
    const quota = err && (err.name === "QuotaExceededError" ||
      err.name === "NS_ERROR_DOM_QUOTA_REACHED" || err.code === 22);
    flash(quota ? t("f_saveQuota") : t("f_saveFail"), "error");
  }
}

// split out of runAction()
async function runFileAction(act, ev) {
  if ((act === "save" || act === "load") && globalThis.__modelForgeCloud)
    return (await import("../workspace.js")).openWorkspace("project");
  if (act !== "save") settleBeforeRead(S);
  if (act === "exportWallSchedule") exportWallScheduleFile();
  // the construction sheet to the regional drafting standard (js/ui_pro_drawing.js)
  else if (act === "proDrawing") (await import("../ui_pro_drawing.js")).openProDrawing();
  else if (act === "newPlan") {
    if (window.__plannerChrome) window.__plannerChrome.openStartScreen();
  } else if (act === "clearCache") {
    // development aid: drop the service worker and its stored copies, reload
    (await import("../dev_cache.js")).clearAppCache();
  } else if (act === "photo") {
    // the photo studio lives in the 3D pane: from the plan alone it would open out of sight
    var pane = document.getElementById("view-3d");
    if (pane && !pane.offsetParent && typeof window.__setViewMode === "function") window.__setViewMode("3d");
    var photo = (await import("../photomode.js")).openPhotoMode();
    if (photo && photo.then) flash(t("ux_photoPreparing")); // a promise: the 3D scene is not up yet
    if (!(await photo)) flash(t("f_no3d"), "error");
  } else if (act === "reset") {
    if (typeof window !== "undefined" && !window.confirm(t("reset_confirm"))) return;
    const {startFreshDocument} = await import("../planner_chrome.js");
    if (!await startFreshDocument()) return;
    defaultApartment();
    S.blueprintTrace = null;
    syncBlueprintTraceControls();
    S.markers = []; // points belong to the plan that was reset away
    S.slabOpenings = [];
    S.annotations = [];
    S.surveyFeatures=[];
    S.workspace.survey=normalizeSurvey(null);
    Object.assign(S.workspace, { cameraViews: [], sun: undefined });
    S.hour = DEFAULT_HOUR;
    S.northAngle = 0;
    S.wallColor = 0xefe9dd;
    document.getElementById("wallcol").value = "#efe9dd";
    loadMEP(null);
    refreshMEPPanel();
    S.planRot = 0;
    S.viewAxis = "top";
    updatePlanGizmo();
    syncEnvUI();
    setTool("select");
    S.dirty3D = true;
    fitView();
    render2D();
    fillProps();
    withoutRoomPrompts(refreshTree); // the starter scene's room is not a discovery
    frameView();
    applyEnv();
  } else if (act === "save") {
    if (waitingSave) return waitingSave;
    if (!pointerEdit(S)) return savePlan();
    waitingSave = savePlan(flash(t("f_saveOnRelease")));
    return waitingSave;
  } else if (act === "load") {
    try {
      prepareProjectImport({});
      const current = sceneRequestGuard();
      var raw = await loadLocalProject();
      if (!current()) return;
      if (!raw) {
        flash(t("f_noSave"), "error");
        return;
      }
      // A saved project can carry custom models whose builder is not resident
      // yet, so applyData may be asynchronous — confirm only once it applied.
      importProject(raw).then(function (applied) {
        if (!applied) { flash(t("f_loadFail"), "error"); return; }
        markSaved();
        flash(t("f_loaded"), "success");
      }, function () { flash(t("f_loadFail"), "error"); });
    } catch (err) {
      flash(startMsg("badProject"), "error");
    }
  } else if (act === "exportjson") {
    try {
      const revision = getDirtyRevision();
      var blob = new Blob([serialize()], { type: "application/json" });
      var delivery = await deliverExport("home-plan.json", blob);
      delivery.closed?.then(used => { if (used) confirmFileBackup(revision); });
      if (delivery.saved) flash(t("f_downloaded"), "success");
    } catch (err) {
      flash(t("f_exportFail"), "error");
    }
  } else if (act === "importjson") {
    document.getElementById("importfile").click();
  } else if (act === "importBlueprint") {
    (await import("../ui_blueprint.js")).openBlueprintModal();
  } else if (act === "importBlueprintTrace") {
    (await import("../ui_blueprint_trace.js")).openBlueprintTraceModal();
  } else if (act === "roomScan") {
    (await import("../ui_room_scan.js")).openRoomScanModal();
  } else if (act === "png2d") {
    try {
      /* The plan is two stacked canvases now (model + HUD), so `#plan` alone
         is the model half and exporting it would lose selection chrome,
         guides and cursors. planImageCanvas() renders both synchronously and
         returns a composited offscreen copy. */
      var src = await waitForPlanPictures(planImageCanvas);
      if (!src) {
        flash(t("f_pngFail"), "error");
        return;
      }
      /* …but that copy is offscreen, so its `clientWidth` is 0 and the dpr
         below would silently collapse to 1, halving every label and rule on a
         retina export. Measure the LIVE element instead — it is the one with
         a layout box, and both canvases are sized from it. */
      var live = document.getElementById("plan");
      var dpr = src.width / Math.max(1, (live && live.clientWidth) || src.width);
      var extra = Math.round(56 * dpr);
      var out = document.createElement("canvas");
      out.width = src.width;
      out.height = src.height + extra;
      var ctx = out.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(src, 0, 0);
      drawPngSheet(ctx, { y: src.height, width: out.width, height: extra, dpr, title: S.workspace?.name });
      var pngBlob = await new Promise(resolve => out.toBlob(resolve, "image/png"));
      if (!pngBlob) throw new Error("PNG encoding failed");
      await deliverExport("home-plan-2d.png", pngBlob);
    } catch (err) {
      flash(t("f_pngFail"), "error");
    }
  } else if (act === "png3d") {
    // async: the GPU queue must drain before the canvas can be read back
    try {
      const url = await snapshot3D();
      if (!url) return flash(has3D() ? t("f_snapFail") : t("f_no3d"), "error");
      const blob = await (await fetch(url)).blob();
      await deliverExport("home-3d.png", blob);
    } catch {
      flash(t("f_snapFail"), "error");
    }
  } else if (act === "exportgltf") {
    /* Straight to the file when the modifier is held — the options are
       remembered, so the second export of an afternoon rarely needs the
       dialog (js/ui_blender.js). */
    var bx = await import("../ui_blender.js");
    if (!has3D()) flash(t("f_no3d"), "error");
    else if (ev && (ev.shiftKey || ev.altKey)) bx.runExport();
    else bx.openBlenderExport();
  } else if (act === "cutPlan") {
    (await import("../ui_nest.js")).openNestForPlan();
  } else if (act === "exportCost") {
    exportCostCSV();
    flash(t("f_downloaded"), "success");
  } else if (act === "uploadFloorTex") {
    uiLocals.currentTexTarget = "floor";
    var texInput = document.getElementById("texInput");
    if (texInput) texInput.click();
  } else if (act === "uploadWallTex") {
    uiLocals.currentTexTarget = "wall";
    var texInput = document.getElementById("texInput");
    if (texInput) texInput.click();
  } else if (act === "clearWallTex" && S.sel && S.sel.kind === "wall") {
    if (manuallyLocked(S,"wall",S.sel.ref)) return sayWallLocked();
    pushHistory();
    delete S.sel.ref.tex;
    S.dirty3D = true;
    fillProps();
    render2D();
  } else if (act === "exportWallTakeoff" && S.sel && S.sel.kind === "wall") {
    /* The quantities shown for the selected wall, as the same CSV shape the
       project schedule exports — one wall's worth, so a single elevation can
       be priced without exporting the whole building. */
    var toWall = S.sel.ref;
    var toCsv = [['"Wall"', '"Item"', '"Detail"', '"Quantity"'].join(",")];
    wallTakeoffRows(toWall).forEach(function (r) {
      toCsv.push([toWall.id, r.k, r.s || "", r.v]
        .map(csvCell).join(","));
    });
    saveTextDownload("wall-" + toWall.id + "-takeoff.csv", toCsv.join("\r\n"));
    flash(t("f_downloaded"), "success");
  }
}

export { runFileAction, runHistoryAction };
