import { pointerEdit, settleBeforeRead } from "../js/wall_protection.js";
import { floorList } from "../js/floor_scene.js";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { S, canEditPlan, fin, hexStr, uid, DEFAULT_HOUR, cancelDraftGestures } from "../js/state.js";
import { planDocumentChanged } from "../js/plan_sync.js";
import { FURN } from "../js/furniture.js";
import { exportSpatialProject, importSpatialProject } from "../js/core/spatial_project.js";
import { exportParametricProject, importParametricProject, rebuildProject } from "../js/core/project.js";
import { ensureWallTypes } from "../js/wall_types.js";
import { loadClears, CLEAR_RULE } from "../js/constraint_engine.js";
import { normalizeMarkers } from "../js/markers.js";
import { normalizeSlabOpenings } from "../js/slab_openings.js";
import { normalizeStacks } from "../js/stack.js";
import { keptOnLoad } from "../js/item_keep_plan.js";
import { savedItemFinish, savedWallFinish } from "../js/item_finishes.js";
import { savedProduct } from "../js/catalog/placing.js";
import { loadMEP, ensureMEP } from "../js/mep.js";
import { ensureSmartHome, loadSmart, snapshotSmart } from "../js/smarthome.js";
import { usedCustomModels } from "../js/model_catalog.js";
import { loadProjectBoards, projectBoards } from "../js/cabinet/custom_boards.js";
import { normalizePlanStyle } from "../js/plan_style.js";
import { normalizeCutaway } from "../js/wall_cut.js";
import { packSheet, unpackSheet, normalizeBlueprintReference, clearBlueprintReference } from "../js/blueprint_trace.js";
import { normalizeSurvey, normalizeSurveyFeatures } from "../js/survey.js";
import { normalizeNavigationProfile } from "../js/navigation_profile.js";
import { ensureFloors, configureFloorIO } from "../js/floors.js";
import { resetLayers } from "../js/layers.js";
import { setStartWallLocation } from "../js/wall_draw.js";
import { isProjectFile, projectIdStart, repairDuplicateIds, normalizeProjectScenes } from "../js/core/project_store.js";
import { rememberWallSolve } from "../js/wall_constraints.js";
import { wallCurveGeom, wallHeights } from "../js/wall_curves.js";
import { startMsg } from "../js/studio_shell/start_strings.js";
import { normalizePlanningGuide } from "../js/planning_guide.js";
import { mergeBaselineArchives, newDocumentKey, normalizeBaselines, normalizeRedesign } from "../js/redesign.js";
import { attachMeshModels, registerProjectMeshModels } from "../js/mesh_models.js";
import {
  addDrawing, drawingById, drawingDiffers, drawingOptions, MAX_DRAWINGS, normalizeDrawings, removeDrawing, updateDrawing,
} from "../js/saved_drawings.js";

const uiFunctionSources = moduleFunctionTexts("js/ui.js", ["sceneObject", "serialize", "applyData", "applyDataRequest", "loadPlanCatalogue", "savedRelations", "loadPlanNodes", "finishSceneApply", "syncDocumentControls"]);

const initialWorkspace = structuredClone(S.workspace);
const choice = { floorId: "floor-1", phase: "demolition", furniture: false, standard: "il", paper: "A3", scale: "50" };
const entry = (id, overrides) => ({ id: "dr-" + id, name: "Demolition plan", ...choice, ...overrides });

beforeEach(() => {
  S.workspace = {
    ...structuredClone(initialWorkspace),
    draftingStandard: "us",
    floors: [{ id: "floor-1", name: "Ground" }, { id: "floor-2", name: "Upstairs" }],
  };
});

test("normalization trims names, ignores junk, deduplicates IDs and keeps the first 50 valid drawings", () => {
  assert.deepEqual(normalizeDrawings({ 0: entry("x") }), []);
  const valid = Array.from({ length: MAX_DRAWINGS + 1 }, (_, index) => entry(index));
  const first = entry(0, { name: "  Ground sheet  ", extra: true, scale: 100 });
  const junk = [
    null, 42, [], { id: "dr-junk" }, entry("empty", { name: " " }), entry("long", { name: "a".repeat(61) }),
    entry("id", { id: "bad" }), entry("floor", { floorId: 1 }), entry("phase", { phase: "unknown" }),
    entry("furniture", { furniture: "true" }), entry("standard", { standard: "UK" }),
    entry("paper", { paper: "a3" }), entry("paper-type", { paper: { toString: null } }),
    entry("paper-profile", { paper: "ArchD" }), entry("scale", { scale: "192" }),
  ];
  assert.deepEqual(normalizeDrawings([...junk, first, ...valid]), [
    entry(0, { name: "Ground sheet", scale: "100" }), ...valid.slice(1, MAX_DRAWINGS),
  ]);
  const automatic = entry("auto", { floorId: null, standard: "auto", paper: "ArchD", scale: "192" });
  assert.deepEqual(normalizeDrawings([automatic, entry("removed", { floorId: "missing" })]), [
    automatic, entry("removed", { floorId: "missing" }),
  ]);
});

test("add, update and remove are project edits with independent drafting choices", () => {
  assert.equal(addDrawing(choice, " "), null);
  const saved = addDrawing(choice, "  Demolition plan  ");
  const another = addDrawing(choice, "Demolition plan");
  assert.match(saved.id, /^dr-/);
  assert.notEqual(saved.id, another.id);
  assert.deepEqual(saved, { ...choice, id: saved.id, name: "Demolition plan" });
  assert.equal(drawingById(saved.id), saved);
  assert.equal(updateDrawing(saved.id, { ...choice, scale: "0" }), null);
  const next = { floorId: "floor-2", phase: "new", furniture: true, standard: "de", paper: "A2", scale: "200" };
  const updated = updateDrawing(saved.id, next);
  assert.deepEqual(updated, { ...next, name: saved.name, id: saved.id });
  assert.equal(drawingById(saved.id), updated);
  assert.equal(S.workspace.draftingStandard, "us");
  assert.equal(removeDrawing(saved.id), true);
  assert.equal(removeDrawing(saved.id), false);
  assert.equal(drawingById(saved.id), undefined);
  assert.deepEqual(S.workspace.drawings, [another]);
  S.workspace.drawings = Array.from({ length: MAX_DRAWINGS }, (_, index) => entry(index));
  assert.equal(addDrawing(choice, "One more"), null);
});

test("differs compares all six view choices and ignores drawing metadata", () => {
  assert.equal(drawingDiffers(choice, entry("saved")), false);
  const revisions = { floorId: null, phase: "all", furniture: true, standard: "auto", paper: "auto", scale: "auto" };
  for (const [field, value] of Object.entries(revisions))
    assert.equal(drawingDiffers({ ...choice, [field]: value }, choice), true, field);
});

test("the picker lists active-storey drawings first and labels other and removed storeys", () => {
  const drawings = [
    entry("upper", { name: "Upper", floorId: "floor-2" }),
    entry("removed", { name: "Old", floorId: "missing" }),
    entry("ground", { name: "Ground plan" }),
    entry("any", { name: "Unassigned", floorId: null }),
    entry("ground-2", { name: "Ground details" }),
  ];
  const labels = { unnamed: "Unnamed storey", other: (name, floor) => `${name} (${floor})`, removed: (name) => `${name} (storey removed)` };
  assert.deepEqual(drawingOptions(drawings, S.workspace.floors, S.workspace.activeFloor, labels), [
    { id: "dr-ground", label: "Ground plan" },
    { id: "dr-ground-2", label: "Ground details" },
    { id: "dr-upper", label: "Upper (Upstairs)" },
    { id: "dr-removed", label: "Old (storey removed)" },
    { id: "dr-any", label: "Unassigned" },
  ]);
});

const noop = () => {};
const window = new EventTarget();
const document = { body: { dataset: {} }, getElementById: () => null };

// Evaluate the real serialization and load paths with the browser effects stubbed,
// as in user_layers_persist.test.mjs.
function sceneCodec() {
  const context = {
    S, planDocumentChanged, BLANK_SITE: { ...S.site }, FURN, fin, hexStr, uid, document, window, CLEAR_RULE, loadClears, ensureWallTypes, keptOnLoad, savedItemFinish, savedWallFinish, savedProduct,
    floorList, projectIdStart, repairDuplicateIds, normalizeProjectScenes, rememberWallSolve, wallCurveGeom, wallHeights,
    exportSpatialProject, exportParametricProject, importParametricProject, rebuildProject,
    normalizeMarkers, normalizeSlabOpenings, normalizeStacks, normalizeSurvey, normalizeSurveyFeatures,
    normalizeNavigationProfile, normalizePlanningGuide, normalizeDrawings, mergeBaselineArchives, newDocumentKey,
    normalizeBaselines, normalizeRedesign, normalizePlanStyle, normalizeCutaway, packSheet, unpackSheet,
    pointerEdit, settleBeforeRead, loadMEP, ensureSmartHome, loadSmart, snapshotSmart, usedCustomModels, projectBoards, loadProjectBoards, attachMeshModels, registerProjectMeshModels, withoutRoomPrompts: (fn) => fn(),
    projectNeedsBuilder: () => false,
    syncPlanStyleUI: noop, syncCutawayUI: noop, syncBlueprintTraceControls: noop, setQualityPreset: noop,
    updatePlanGizmo: noop, refreshMEPPanel: noop, syncEnvUI: noop, refreshTree: noop,
    select: noop, fitView: noop, render2D: noop, frameView: noop, applyEnv: noop,
  };
  const declarations = uiFunctionSources.join("\n");
  return new Function(...Object.keys(context), `var applyRequestGeneration = 0;\n${declarations}\nreturn { serialize, applyData };`)
    (...Object.values(context));
}

test("serialize and applyData round-trip drawings and normalize the loaded list", async () => {
  const { serialize, applyData } = sceneCodec();
  const saved = addDrawing(choice, "Sheet 1");
  const serialized = serialize();
  assert.deepEqual(JSON.parse(serialized).workspace.drawings, [saved]);
  S.workspace.drawings = [];
  assert.equal(await applyData(serialized), true);
  assert.deepEqual(S.workspace.drawings, [saved]);
  assert.equal(S.workspace.draftingStandard, "us");

  const data = JSON.parse(serialized);
  data.workspace.drawings.push(null, { ...saved, name: "Duplicate" });
  assert.equal(await applyData(data), true);
  assert.deepEqual(S.workspace.drawings, [saved]);
  const { workspace, ...floorScene } = data;
  assert.equal(await applyData(floorScene), true);
  assert.deepEqual(S.workspace.drawings, [saved]);
  delete workspace.drawings;
  assert.equal(await applyData(data), true);
  assert.equal(S.workspace.drawings, undefined);
});

test("undo restores a deleted drawing from the workspace snapshot", async (context) => {
  const historyURL = new URL("../js/history.js", import.meta.url).href;
  const stubs = {
    "./plan2d.js": "export const render2D = () => {}",
    "./ui.js": "export const fillProps = () => {}, refreshTree = () => {}, flash = () => {}, serialize = () => '{}', syncDocumentControls = () => {}",
    "./ui_tree.js": "export const withoutRoomPrompts = fn => fn()",
    "./ui_mep.js": "export const renderPanel = () => {}",
    "./persist.js": "export const markDirty = () => {}, keepBeforeNavigation = () => true, recoveryLineage = () => 0, restoreRecoveryLineage = () => {}",
    "./ui_props.js": "export const select = () => {}",
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === historyURL && Object.hasOwn(stubs, specifier))
        return next("data:text/javascript," + encodeURIComponent(stubs[specifier]), context);
      return next(specifier, context);
    },
  });
  const { pushHistory, undo } = await import("../js/history.js").finally(() => hooks.deregister());
  globalThis.window = window;
  context.after(() => { delete globalThis.window; });
  const drawing = addDrawing(choice, "Demolition");
  pushHistory("Delete drawing");
  assert.equal(removeDrawing(drawing.id), true);
  assert.equal(undo(), true);
  assert.deepEqual(drawingById(drawing.id), drawing);
});

test("Start resets an entire document and one undo restores both floors, blueprint and services", async context => {
  const { pushHistory, undo, currentHistoryId } = await import("../js/history.js");
  const { applyData } = sceneCodec();
  const project = moduleFunctionTexts("js/ui.js", ["freshWorkspace", "importProject"]).join("\n");
  const start = moduleFunctionTexts("js/planner_chrome.js", ["startFreshDocument","commitFreshDocument"]).join("\n");
  const deps = {
    S, canEditPlan, planDocumentChanged, pushHistory, applyData, isProjectFile, normalizeProjectScenes,
    startMsg, normalizePlanningGuide, newDocumentKey,
    importSpatialProject, importParametricProject, cancelDraftGestures, loadMEP, loadSmart,
    clearBlueprintReference, setStartWallLocation, resetLayers, ensureFloors, DEFAULT_HOUR,
    BLANK_SITE: { ...S.site }, window, saveLayers: noop, select: noop,
    prepareReplacement: async () => true,
  };
  const { importProject, startFreshDocument } = new Function(...Object.keys(deps),
    project + "\n" + start + "\nreturn { importProject, startFreshDocument };")(...Object.values(deps));
  configureFloorIO({ sceneObject: () => ({ spatial: exportSpatialProject(S), mep: S.mep, blueprintTrace: S.blueprintTrace }), applyData });
  globalThis.window = window;
  globalThis.document = { ...document, documentElement: { dataset: {} } };
  context.after(() => { delete globalThis.window; delete globalThis.document; });
  const previous = S.workspace;
  previous.activeFloor = "floor-2";
  previous.floors[0].scene = { nodes: [], walls: [], annotations: [{ id: 7 }] };
  previous.cameraViews = [{ name: "Garden" }];
  S.annotations = [{ id: 10 }];
  S.markers = [{ id: 11 }];
  S.blueprintTrace = normalizeBlueprintReference({ dataUrl: "data:image/png;base64,AA==", width: 10, height: 10, cmPerPx: 1 });
  ensureMEP().nodes = [{ id: 12, sys: "power", k: "socket", x: 0, z: 0 }];
  const before = currentHistoryId();
  assert.throws(() => importProject("{}"), /ModelForge/);
  assert.throws(() => importProject({ title: "notes" }), /ModelForge/);
  assert.equal(currentHistoryId(), before);
  assert.equal(S.workspace, previous);
  await startFreshDocument("recreate");
  assert.equal(S.workspace.floors.length, 1);
  assert.equal(S.workspace.cameraViews, undefined);
  assert.deepEqual([S.annotations, S.markers, S.blueprintTrace, S.mep.nodes], [[], [], null, []]);
  assert.ok(undo());
  assert.equal(currentHistoryId(), before);
  assert.equal(S.workspace.activeFloor, "floor-2");
  assert.deepEqual(S.workspace.floors[0].scene.annotations, [{ id: 7 }]);
  assert.deepEqual(S.workspace.cameraViews, previous.cameraViews);
  assert.equal(S.workspace.floors[1].scene.mep.nodes[0].id, 12);
  assert.equal(S.workspace.floors[1].scene.blueprintTrace.cmPerPx, 1);
  assert.deepEqual([S.annotations, S.markers], [[{ id: 10 }], [{ id: 11 }]]);
});

test("download names drop bidi controls and reserved characters but keep Hebrew", () => {
  const src = sourceFunctionText(moduleSource("js/ui_pro_drawing.js"), "drawingDownloadName");
  const drawingDownloadName = new Function(src + "; return drawingDownloadName;")();
  assert.equal(drawingDownloadName("קבלן‮gvs.exe"), "home3d-drawing-קבלןgvs.exe.svg");
  assert.equal(drawingDownloadName('a<b>:"c"/d\\e|f?g*'), "home3d-drawing-a-b---c--d-e-f-g-.svg");
  assert.equal(drawingDownloadName("  ..  "), "home3d-drawing-sheet.svg");
});
