import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { S, fin, hexStr, uid } from "../js/state.js";
import { FURN } from "../js/furniture.js";
import { t } from "../js/i18n.js";
import { addUserLayer, assignUserLayer, itemOwnUserLocked, layerChoiceOf, nextUserLayerName, removeUserLayer, userLayerOf, userLayers } from "../js/user_layers.js";
import { categoryState } from "../js/item_categories.js";
import { configureFloorIO, switchFloorAndWait } from "../js/floors.js";
import { exportSpatialProject } from "../js/core/spatial_project.js";
import { exportParametricProject, importParametricProject, rebuildProject } from "../js/core/project.js";
import { ensureWallTypes } from "../js/wall_types.js";
import { loadClears, CLEAR_RULE } from "../js/constraint_engine.js";
import { normalizeMarkers } from "../js/markers.js";
import { normalizeSlabOpenings } from "../js/slab_openings.js";
import { normalizeStacks } from "../js/stack.js";
import { keptOnLoad } from "../js/item_keep_plan.js";
import { loadMEP } from "../js/mep.js";
import { ensureSmartHome, loadSmart, snapshotSmart } from "../js/smarthome.js";
import { usedCustomModels } from "../js/model_catalog.js";
import { normalizePlanStyle } from "../js/plan_style.js";
import { normalizeCutaway } from "../js/wall_cut.js";
import { normalizeBlueprintReference } from "../js/blueprint_trace.js";
import { normalizeSurvey, normalizeSurveyFeatures } from "../js/survey.js";
import { normalizeNavigationProfile } from "../js/navigation_profile.js";
import { normalizePlanningGuide } from "../js/planning_guide.js";
import { mergeBaselineArchives, newDocumentKey, normalizeBaselines, normalizeRedesign } from "../js/redesign.js";

const plannerSources = moduleFunctionTexts("js/ui.js", ["sceneObject", "serialize", "applyData", "applyDataRequest", "finishSceneApply"]);

const noop = () => {};
const document = { body: { dataset: {} }, getElementById: () => null };
const window = new EventTarget();
const withoutRoomPrompts = (fn) => fn();

// Load the planner's real history codec and stack with its browser UI effects stubbed.
async function loadHistory() {
  const historyURL = new URL("../js/history.js", import.meta.url).href;
  const stubs = {
    "./plan2d.js": "export const render2D = () => {}",
    "./ui.js": "export const fillProps = () => {}, refreshTree = () => {}",
    "./ui_tree.js": "export const withoutRoomPrompts = fn => fn()",
    "./ui_mep.js": "export const renderPanel = () => {}",
    "./persist.js": "export const markDirty = () => {}",
    "./ui_props.js": "export const select = () => {}",
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === historyURL && Object.hasOwn(stubs, specifier))
        return next("data:text/javascript," + encodeURIComponent(stubs[specifier]), context);
      return next(specifier, context);
    },
  });
  try {
    return await import("../js/history.js");
  } finally {
    hooks.deregister();
  }
}

// Run the browser entry points with the real planner data modules and no renderer.
function runFunctions(path, names, context, result) {
  const source = moduleSource(path);
  return runDeclarations(names.map((name) => sourceFunctionText(source, name)), context, result);
}

function runDeclarations(sources, context, result, prelude = "") {
  const declarations = sources.join("\n");
  return new Function(...Object.keys(context), `${prelude}\n${declarations}\nreturn ${result};`)(...Object.values(context));
}

let builder;
const scene = runDeclarations(plannerSources, {
  S, FURN, fin, hexStr, uid, document, window, CLEAR_RULE, loadClears, ensureWallTypes, keptOnLoad,
  exportSpatialProject, exportParametricProject, importParametricProject, rebuildProject,
  normalizeMarkers, normalizeSlabOpenings, normalizeStacks, normalizeSurvey, normalizeSurveyFeatures,
  normalizeNavigationProfile, normalizePlanningGuide, mergeBaselineArchives, newDocumentKey,
  normalizeBaselines, normalizeRedesign, normalizePlanStyle, normalizeCutaway, normalizeBlueprintReference,
  loadMEP, ensureSmartHome, loadSmart, snapshotSmart, usedCustomModels, withoutRoomPrompts,
  projectNeedsBuilder: data => Boolean(data.customModels?.length),
  modelerNow: () => builder?.modeler,
  loadModeler: () => builder.ready,
  refreshCatalogSelect: noop,
  syncPlanStyleUI: noop, syncCutawayUI: noop, syncBlueprintTraceControls: noop, setQualityPreset: noop,
  updatePlanGizmo: noop, refreshMEPPanel: noop, syncEnvUI: noop, refreshTree: noop,
  select: (sel) => { S.sel = sel; }, fitView: noop, render2D: noop, frameView: noop, applyEnv: noop,
}, "{ sceneObject, serialize, applyData }", "var applyRequestGeneration = 0;");

const workspace = structuredClone(S.workspace);
const piece = (id, ulayer) => ({ id, ulayer, type: "sofa", x: 0, z: 0, w: 100, d: 50, h: 80, rot: 0 });

function setup() {
  S.workspace = { ...structuredClone(workspace), userLayers: [] };
  S.items = [piece("a")];
  S.sel = null;
  configureFloorIO(scene);
}

test("serialize and applyData preserve valid user-layer ids and drop invalid ones", async () => {
  setup();
  const layer = addUserLayer("Kitchen");
  assignUserLayer(S.items, layer.id);
  const maxLengthId = "u".repeat(40);
  S.items.push(piece("b", 17), piece("c", "u".repeat(200)), piece("d", ""), piece("e", maxLengthId));
  const saved = scene.serialize();
  S.workspace.userLayers = [];
  S.items = [];

  assert.equal(await scene.applyData(saved), true);
  assert.deepEqual(userLayers(), [layer]);
  assert.deepEqual(S.items.map((it) => [it.id, it.ulayer]), [
    ["a", layer.id], ["b", undefined], ["c", undefined], ["d", undefined], ["e", maxLengthId],
  ]);
});

test("switching floors restores a piece's user layer", async () => {
  setup();
  const layer = addUserLayer("Kitchen");
  assignUserLayer(S.items, layer.id);
  S.workspace.floors = [
    { id: "ground", elevation: 0 },
    { id: "upper", elevation: 300, scene: { items: [piece("upper-sofa")] } },
  ];
  S.workspace.activeFloor = "ground";

  assert.equal((await switchFloorAndWait("upper"))?.id, "upper");
  assert.deepEqual(S.items.map((it) => it.id), ["upper-sofa"]);
  assert.equal((await switchFloorAndWait("ground"))?.id, "ground");
  assert.deepEqual(S.items.map((it) => [it.id, it.ulayer]), [["a", layer.id]]);
  assert.deepEqual(userLayers(), [layer]);
});

test("a floor waiting for the model builder cannot overwrite any storey's contents", async t => {
  setup();
  let releaseBuilder;
  builder = {
    ready: new Promise(resolve => { releaseBuilder = resolve; }).then(() => {
      builder.modeler = { registerCustomModel: () => false };
    }),
  };
  t.after(() => { builder = undefined; });
  const workspace = S.workspace;
  const slowScene = { items: [piece("slow-sofa")], customModels: [{}] };
  workspace.floors = [
    { id: "ground", elevation: 0 },
    { id: "slow", elevation: 300, scene: slowScene },
    { id: "other", elevation: 600, scene: { items: [piece("other-sofa")] } },
  ];
  workspace.activeFloor = "ground";

  const cancelled = switchFloorAndWait("slow");
  assert.equal(workspace.activeFloor, "ground");
  assert.equal((await switchFloorAndWait("ground"))?.id, "ground");
  const superseded = switchFloorAndWait("slow");
  assert.equal((await switchFloorAndWait("other"))?.id, "other");
  releaseBuilder();
  assert.equal(await cancelled, null);
  assert.equal(await superseded, null);
  assert.equal(S.workspace, workspace);
  assert.equal(workspace.activeFloor, "other");
  assert.deepEqual(S.items.map(item => item.id), ["other-sofa"]);
  assert.equal(workspace.floors[1].scene, slowScene);

  assert.equal((await switchFloorAndWait("slow"))?.id, "slow");
  assert.deepEqual(S.items.map(item => item.id), ["slow-sofa"]);
  assert.equal((await switchFloorAndWait("ground"))?.id, "ground");
  assert.deepEqual(S.items.map(item => item.id), ["a"]);

  const failure = new Error("model builder unavailable");
  builder = { ready: Promise.reject(failure) };
  workspace.floors[1].scene = slowScene;
  const errors = t.mock.method(console, "error", () => {});
  assert.equal(await switchFloorAndWait("slow"), null);
  assert.equal(workspace.activeFloor, "ground");
  assert.deepEqual(S.items.map(item => item.id), ["a"]);
  assert.equal(errors.mock.calls[0].arguments[1], failure);
});

test("one undo removes a new layer and its selected pieces' assignments", async (testContext) => {
  setup();
  const { pushHistory, undo } = await loadHistory();
  globalThis.window = window;
  testContext.after(() => { delete globalThis.window; });
  const newUserLayer = runFunctions("js/ui_layers.js", ["selectedItems", "layerEditBlocked", "assignable", "newUserLayer"], {
    S, t, addUserLayer, assignUserLayer, itemOwnUserLocked, userLayerOf, nextUserLayerName, pushHistory,
    userChanged: noop, flash: noop, rows: {},
  }, "newUserLayer");

  S.sel = { kind: "item", ref: S.items[0] };
  newUserLayer();
  assert.equal(userLayers().length, 1);
  assert.equal(S.items[0].ulayer, userLayers()[0].id);

  assert.equal(undo(), true);
  assert.deepEqual(userLayers(), []);
  assert.equal(S.items[0].ulayer, undefined);

  newUserLayer();
  assert.equal(userLayers().length, 1);
  assert.equal(undo(), true, "creating an empty layer is undoable too");
  assert.deepEqual(userLayers(), []);
});

test("the shared layer chooser presents the current choice and a disabled mixed option", () => {
  const model = runFunctions("js/ui_props.js", ["layerSelectModel"], { layerChoiceOf }, "layerSelectModel");
  const layers = [{ id: "new", name: "Kitchen" }, { id: "b", name: "Rented" }];
  const options = [["none", t("ul_none")], ["layer:new", "Kitchen"], ["layer:b", "Rented"], ["new", t("ul_new_selection")]];
  assert.deepEqual(model([{ ulayer: "new" }], layers, t), { options, value: "layer:new" });
  assert.deepEqual(model([{}], layers, t), { options, value: "none" });
  assert.deepEqual(model([{}, { ulayer: "b" }], layers, t), {
    options: [["mixed", t("ul_mixed"), true], ...options], value: "mixed",
  });
});

for (const storedShape of ["legacy", "spatial"]) {
  test(`deleting a layer survives history and saves across two storeys (${storedShape})`, async (testContext) => {
    setup();
    const { pushHistory, undo, redo } = await loadHistory();
    globalThis.window = window;
    testContext.after(() => { delete globalThis.window; });
    const layerA = addUserLayer("Kitchen");
    const layerB = addUserLayer("Rented");
    S.items = [piece("upper-A", layerA.id), piece("upper-B", layerB.id)];
    const original = storedShape === "legacy" ? { items: S.items } : scene.sceneObject(false);
    const upper = { id: "upper", elevation: 300, scene: original };
    const storedItems = (scene) => scene.spatial?.instances ?? scene.items;
    S.workspace.floors = [{ id: "ground", elevation: 0 }, upper];
    S.workspace.activeFloor = "ground";
    S.workspace.baselines = normalizeBaselines([{ id: "before", floorId: "upper", scene: original }]);
    assert.equal(S.workspace.baselines.length, 1);
    S.items = [piece("ground-A", layerA.id), piece("ground-B", layerB.id)];

    const membership = (items) => items.map(it => it.ulayer);
    const assertMembership = (deleted) => {
      const expected = [deleted ? undefined : layerA.id, layerB.id];
      const inactive = S.workspace.floors.find(floor => floor.id !== S.workspace.activeFloor);
      assert.deepEqual(userLayers().map(layer => layer.id), deleted ? [layerB.id] : [layerA.id, layerB.id]);
      assert.deepEqual(membership(S.items), expected);
      assert.deepEqual(membership(storedItems(inactive.scene)), expected);
      assert.deepEqual(membership(storedItems(S.workspace.baselines[0].scene)), [layerA.id, layerB.id]);
    };

    pushHistory();
    assert.ok(removeUserLayer(layerA.id));
    assert.notEqual(upper.scene, original);
    assert.equal(storedItems(original)[0].ulayer, layerA.id);
    assert.equal(Object.hasOwn(storedItems(upper.scene)[0], "ulayer"), false);
    assert.equal(storedItems(upper.scene)[1], storedItems(original)[1]);
    assertMembership(true);
    const saved = scene.serialize();

    assert.ok(undo());
    assertMembership(false);
    assert.equal(await scene.applyData(scene.serialize()), true);
    assertMembership(false);
    assert.ok(redo());
    assertMembership(true);

    assert.equal(await scene.applyData(saved), true);
    assertMembership(true);
    assert.equal((await switchFloorAndWait("upper"))?.id, "upper");
    assert.deepEqual(S.items.map(it => it.id), ["upper-A", "upper-B"]);
    assertMembership(true);
  });
}

test("layer edits skip pieces their layer locks, and a viewer edits nothing", () => {
  const { assignable, layerEditBlocked } = runFunctions("js/ui_layers.js", ["layerEditBlocked", "assignable"],
    { S, itemOwnUserLocked }, "{ assignable, layerEditBlocked }");
  const locked = addUserLayer("Locked");
  locked.locked = true;
  const [a, b] = [{ id: "a" }, { id: "b", type: "floorLamp" }];
  categoryState("lighting").locked = true;
  assignUserLayer([a], locked.id);
  assert.deepEqual(assignable([a, b]).map(it => it.id), ["b"], "a piece locked by its layer stays on it");
  categoryState("lighting").locked = false;
  const role = S.workspace.role;
  S.workspace.role = "viewer";
  assert.equal(layerEditBlocked(), true);
  S.workspace.role = role;
  assert.equal(layerEditBlocked(), false);
});
