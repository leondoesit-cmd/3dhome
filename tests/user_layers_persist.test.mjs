import { beginPointerEdit, pointerEdit, settleBeforeRead } from "../js/wall_protection.js";
import { floorList } from "../js/floor_scene.js";
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { S, fin, hexStr, uid, canEditPlan } from "../js/state.js";
import { planDocumentChanged } from "../js/plan_sync.js";
import { FURN } from "../js/furniture.js";
import { t } from "../js/i18n.js";
import { addUserLayer, assignUserLayer, itemOwnUserLocked, layerChoiceOf, nextUserLayerName, removeUserLayer, userLayerOf, userLayers } from "../js/user_layers.js";
import { categoryState } from "../js/item_categories.js";
import { configureFloorIO, switchFloorAndWait } from "../js/floors.js";
import { exportSpatialProject, sceneDefaults } from "../js/core/spatial_project.js";
import { projectIdStart, repairDuplicateIds, normalizeProjectScenes } from "../js/core/project_store.js";
import { rememberWallSolve } from "../js/wall_constraints.js";
import { wallCurveGeom, wallHeights } from "../js/wall_curves.js";
import { exportParametricProject, importParametricProject, rebuildProject } from "../js/core/project.js";
import { ensureWallTypes, flipWall } from "../js/wall_types.js";
import { wallClearLength, wallGeom, wallOffset } from "../js/geometry.js";
import { applyWallDrawDefaults, setWallDrawFrom, setWallDrawPreset } from "../js/wall_draw.js";
import { setWallReference } from "../js/constraint_engine.js";
import { splitWallAtNode } from "../js/room_graph.js";
import { loadClears, CLEAR_RULE } from "../js/constraint_engine.js";
import { normalizeMarkers } from "../js/markers.js";
import { normalizeSlabOpenings } from "../js/slab_openings.js";
import { normalizeStacks } from "../js/stack.js";
import { keptOnLoad } from "../js/item_keep_plan.js";
import { savedItemFinish, savedWallFinish } from "../js/item_finishes.js";
import { savedProduct } from "../js/catalog/placing.js";
import { loadMEP } from "../js/mep.js";
import { ensureSmartHome, loadSmart, snapshotSmart } from "../js/smarthome.js";
import { usedCustomModels } from "../js/model_catalog.js";
import { loadProjectBoards, projectBoards } from "../js/cabinet/custom_boards.js";
import { attachMeshModels, registerProjectMeshModels } from "../js/mesh_models.js";
import { normalizePlanStyle } from "../js/plan_style.js";
import { normalizeCutaway } from "../js/wall_cut.js";
import { packSheet, unpackSheet } from "../js/blueprint_trace.js";
import { normalizeSurvey, normalizeSurveyFeatures } from "../js/survey.js";
import { normalizeNavigationProfile } from "../js/navigation_profile.js";
import { normalizePlanningGuide } from "../js/planning_guide.js";
import { mergeBaselineArchives, newDocumentKey, normalizeBaselines, normalizeRedesign } from "../js/redesign.js";

const plannerSources = moduleFunctionTexts("js/ui.js", ["sceneObject", "serialize", "applyData", "applyDataRequest", "loadPlanCatalogue", "savedRelations", "loadPlanNodes", "finishSceneApply", "syncDocumentControls"]);

const noop = () => {};
const document = { body: { dataset: {} }, getElementById: () => null };
const window = new EventTarget();
const withoutRoomPrompts = (fn) => fn();

// Load the planner's real history codec and stack with its browser UI effects stubbed.
async function loadHistory() {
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
  pointerEdit, settleBeforeRead, floorList, projectIdStart, repairDuplicateIds, normalizeProjectScenes, rememberWallSolve, wallCurveGeom, wallHeights,
  S, planDocumentChanged, FURN, fin, hexStr, uid, document, window, CLEAR_RULE, loadClears, ensureWallTypes, keptOnLoad, savedItemFinish, savedWallFinish, savedProduct,
  exportSpatialProject, sceneDefaults, exportParametricProject, importParametricProject, rebuildProject,
  normalizeMarkers, normalizeSlabOpenings, normalizeStacks, normalizeSurvey, normalizeSurveyFeatures,
  normalizeNavigationProfile, normalizePlanningGuide, mergeBaselineArchives, newDocumentKey,
  normalizeBaselines, normalizeRedesign, normalizePlanStyle, normalizeCutaway, packSheet, unpackSheet,
  loadMEP, ensureSmartHome, loadSmart, snapshotSmart, usedCustomModels, projectBoards, loadProjectBoards, attachMeshModels, registerProjectMeshModels, BLANK_SITE: { ...S.site }, withoutRoomPrompts,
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

test("saved main-face walls retain full-thickness offsets and corner lengths until re-located", async () => {
  setup();
  const nodes = [{ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 300, z: 200 }];
  const spec = { wallTypeId: "exterior", thickness: 29, height: 270, loc: "face" };
  const walls = [
    { ...spec, id: 1, a: 0, b: 1, datum: "main-interior", dimSide: 1 },
    { ...spec, id: 2, a: 1, b: 2, datum: "main-exterior", dimSide: -1 },
  ];
  await scene.applyData(JSON.stringify({ nodes, walls }));
  // The old tape ran along the outside faces. At this corner one run
  // stopped 29 cm short and the other extended 29 cm past the node.
  assert.deepEqual(S.walls.map(wallOffset), [-14.5, 14.5]);
  assert.deepEqual(S.walls.map(wallClearLength), [271, 229]);
  assert.equal(wallGeom(S.walls[0]).a.z, -14.5);
  assert.equal(wallGeom(S.walls[1]).a.x, 285.5);
  assert.ok(S.walls.every(w => !Object.hasOwn(w, "coreFace")));
  await scene.applyData(scene.serialize());
  assert.deepEqual(S.walls.map(wallClearLength), [271, 229]);
  setWallReference(S.walls[0], { loc: "face" });
  assert.deepEqual(S.walls.map(wallOffset), [-12.5, 14.5]);
  assert.equal(S.walls[0].coreFace, true);
  assert.equal(S.walls[1].coreFace, undefined);
});

test("20.8 opening and saving a home preserves all three structural states", async () => {
  setup();
  const nodes = [0,100,200,300].map(x=>({x,z:0}));
  const walls = [true,false,undefined].map((structural,a)=>({
    id:a+1, a, b:a+1, thickness:10, wallTypeId:"concrete",
    layers:[{id:"vision-core",material:"reinforced-concrete",main:true,thickness:10,structural}],
  }));
  const check = () => {
    assert.deepEqual(S.walls.map(w=>w.layers[0].structural),[true,false,undefined]);
    assert.deepEqual(S.walls.map(w=>wallGeom(w).L),[100,100,100]);
  };
  assert.ok(await scene.applyData(JSON.stringify({nodes,walls})));
  check();
  const saved = scene.serialize();
  assert.equal(Object.hasOwn(JSON.parse(saved).spatial.walls[2].layers[0],"structural"),false);
  assert.ok(await scene.applyData(saved));
  check();
});

test("a drawn core face survives splitting, flipping and a project JSON round trip", async () => {
  setup();
  await scene.applyData({ nodes: [{ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 120, z: 0 }], walls: [] });
  setWallDrawPreset("exterior");
  setWallDrawFrom("main-exterior");
  const wall = applyWallDrawDefaults({ id: uid(), a: 0, b: 1 });
  S.walls.push(wall);
  assert.equal(wallOffset(wall), 7.5);
  const half = splitWallAtNode(S, wall, 2);
  assert.equal(half.coreFace, true);
  flipWall(half);
  assert.deepEqual(S.walls.map(wallOffset), [7.5, -7.5]);
  const saved = scene.serialize();
  assert.deepEqual(JSON.parse(saved).spatial.walls.map(w => w.coreFace), [true, true]);
  await scene.applyData(saved);
  assert.deepEqual(S.walls.map(w => w.coreFace), [true, true]);
  assert.deepEqual(S.walls.map(wallOffset), [7.5, -7.5]);
  assert.deepEqual(S.walls.map(wallClearLength), [120, 180]);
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

test("a delayed scene waits for a press that began during model loading", async t=>{
  setup();
  const ready = Promise.withResolvers();
  builder = {ready:ready.promise.then(()=>{ builder.modeler = {registerCustomModel:()=>false}; })};
  t.after(()=>{ builder = undefined; });
  const loading = scene.applyData({items:[piece("new")],customModels:[{}]});
  const press = beginPointerEdit(S,{});
  ready.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  const held = S.items.map(it=>it.id);
  press.finish(false);
  assert.deepEqual(held,["a"]);
  assert.equal(await loading,true);
  assert.deepEqual(S.items.map(it=>it.id),["new"]);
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
    S, canEditPlan, t, addUserLayer, assignUserLayer, itemOwnUserLocked, userLayerOf, nextUserLayerName, pushHistory,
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
    { S, canEditPlan, itemOwnUserLocked }, "{ assignable, layerEditBlocked }");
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

test("closing during a presentation saves the original floor and real edits on the photographed floor", async () => {
  setup();
  S.hour = 10;
  S.workspace.activeFloor = "a";
  S.workspace.floors = [{id:"a"},{id:"b",scene:{...scene.sceneObject(false),hour:12}}];
  const views = [{id:1,floor:"b",hour:19}];
  const dirty = [], saved = [];
  let recovery;
  const writeAuto = runFunctions("js/persist.js",["homeKey","recoveryId","writeAuto","storeAuto"],{
    api:scene, timer:null, sessionId:"test", latestAutoWrite:0, lineage:0, dirtyRevision:0,
    committedSequence:new Map(), retiredThrough:new Map(), promoted:new Set(),
    retireRestored:async()=>{}, retireCopies:async()=>{},
    retireEquivalent:async()=>{},
    parkedHome:null, dirty:true, writes:new Map(), durable:new Map(),
    writeAutoDB: snap => { recovery = JSON.parse(snap.json); return Promise.resolve(); },
    quotaWarned:false
  },"writeAuto");
  const services = {
    S, document:{body:{classList:{contains:() => true}}}, window:{dispatchEvent:noop},
    Event, CustomEvent, cameraViews:() => views, floorById:() => true, switchFloorAndWait,
    applyLens:noop, restoreNavigationView:noop, has3D:() => true, getNavigationView:noop,
    currentLens:noop, heldSelection:() => noop, pauseStructureSync:() => noop, render2D:noop,
    syncEnvUI:noop, applyEnv:noop, syncSunControls:noop, markDirty:() => dirty.push(S.hour),
    async picture3D() {
      if (S.workspace.activeFloor === "b") {
        S.items[0].x = 280;
        saved.push(JSON.parse(scene.serialize()));
        S.hour = 16;
        writeAuto();
        saved.push(recovery);
      }
    }
  };
  for (const [file,name] of [["ui/sun_controls","setHour"],["camera_views_ui","recallView"],["client_views","clientViews"]])
    services[name] = runFunctions("js/"+file+".js",[name],services,name);
  await services.clientViews({views},{pictures:[]},() => false);
  assert.equal(saved.length,2);
  for (const [i,record] of saved.entries()) {
    assert.equal(record.workspace.activeFloor,"a");
    assert.equal(record.hour,10);
    const b = record.workspace.floors[1].scene;
    assert.equal(b.hour,[12,16][i]);
    assert.equal(b.spatial.instances[0].x,280);
  }
  assert.deepEqual(dirty,[]);
  assert.equal(S.workspace.activeFloor,"a");
  assert.equal(S.workspace.floors[1].scene.hour,16);
  assert.equal(S.workspace.floors[1].scene.spatial.instances[0].x,280);
});
