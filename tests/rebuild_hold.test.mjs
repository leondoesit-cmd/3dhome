/* When the 3D loop may run a pending rebuild (js/view3d/rebuild_hold.js). */
import test from "node:test";
import assert from "node:assert/strict";
import { stripComments } from "./source.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText, withSetters } from "./helpers/source_function.mjs";
import { hideGripChipFor } from "./helpers/grip_chip.mjs";
import { createContext, runInContext } from "node:vm";
import { parse } from "../vendor/acorn/acorn.mjs";
import { readFileSync } from "node:fs";
import { S, cancelDraftGestures, canEditPlan } from "../js/state.js";
import { createHistory } from "../js/edit_history.js";
import { cancelPlannerGesture, registerPlannerController } from "../js/planner_input.js";
import { matchesTextureRefresh } from "../js/texture_dependencies.js";
import { allowPlanFrameBeforeFloorRebuild, floorPlanFramePending, holdRebuild, plannerCanvasHidden, queueTextureRefresh, takeTextureRefresh, HIDDEN_QUIET_MS, VISIBLE_EDIT_IDLE_MS, VISIBLE_PLAN_DRAG_REBUILD_MS } from "../js/view3d/rebuild_hold.js";
import { advanceDoorPoses } from "../js/view3d/door_motion.js";
import { stylesSource } from "./helpers/styles_source.mjs";

const base = { pending: true, hidden: false, pressed: false, sinceInput: 1e6, onPlan: false, sinceRebuild: 1e6, gestureRebuildMs: 0 };
const hold = (o) => holdRebuild(Object.assign({}, base, o));

test("each Split floor change gets a Plan frame before the 3D rebuild", () => {
  const frames = [];
  const schedule = callback => frames.push(callback);
  allowPlanFrameBeforeFloorRebuild(schedule);
  assert.equal(floorPlanFramePending(), true);
  frames.shift()();
  allowPlanFrameBeforeFloorRebuild(schedule);
  frames.shift()();
  assert.equal(floorPlanFramePending(), true, "the older floor cannot release the new floor's hold");
  frames.shift()();
  assert.equal(floorPlanFramePending(), true);
  frames.shift()();
  assert.equal(floorPlanFramePending(), false);
});

test("nothing pending: never held", () => {
  assert.equal(hold({ pending: false, hidden: true, pressed: true, sinceInput: 0 }), false);
});

test("material bitmap completions coalesce through an item gesture", () => {
  let invalidations = 0;
  const invalidate = () => { invalidations++; };
  assert.equal(takeTextureRefresh(false), false);
  queueTextureRefresh(invalidate);
  assert.equal(takeTextureRefresh(true), false);
  queueTextureRefresh(invalidate);
  assert.equal(takeTextureRefresh(true), false);
  assert.equal(invalidations, 0);
  assert.equal(takeTextureRefresh(false), true);
  assert.equal(invalidations, 1);
  assert.equal(takeTextureRefresh(false), false);
});

test("the render loop settles the final drag pose and defers background work during the gesture", async t => {
  const window = new EventTarget(), document = new EventTarget();
  globalThis.window = window;
  globalThis.document = document;
  const original = { action: S.action, sel: S.sel, dirty3D: S.dirty3D };
  const documentFields = ["items", "items3D", "nodes", "walls", "openings", "markers", "slabOpenings", "annotations", "roomMeta"];
  for (const key of documentFields) original[key] = S[key];
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    registerPlannerController(null);
    Object.assign(S, original);
  });
  const { itemTransformHeld } = await import("../js/picture_idle.js?rebuild-test");
  let rebuilds = 0, frame, onPlan = false;
  const missed = { missingTextures: new Set(), sig: "untextured" };
  const unrelated = { missingTextures: new Set(["different texture"]), sig: "other" };
  const itemBuilds = [];
  const noop = () => {};
  const context = createContext({
    S, window, document, performance, itemTransformHeld, queueTextureRefresh, takeTextureRefresh, holdRebuild, advanceDoorPoses, floorPlanFramePending,
    plannerCanvasHidden: () => false, pbrLoadsPending: () => false,
    itemCache: new Map([[1, missed]]), structureTexturePending: () => false, refreshSurfaceMaterials: () => false,
    matchesTextureRefresh, completedTextures: new Set(), gameRendererLock: false, isPhysicsEnabled: () => false,
    applyItemOps() { itemBuilds.push([...S.items3D]); S.items3D.clear(); },
    view3dLocals: { el: new EventTarget() },
    upd: noop, applyEnv: noop, createSceneRegistry: () => ({ members: new Set() }),
    dyn: null, scene: null, renderer: { initialized: false }, camera: null,
    ready3D: true, plannerStartup: { failed: false, frameSubmitted: noop },
    buildViewGizmo: noop, pendingNavigationView: null,
    requestAnimationFrame(callback) { frame = callback; }, safeDeltaMilliseconds: n => n,
    prewarmRun: null, currentPicturesPending: () => false, initialPrewarmPending: false,
    gestureRebuildMs: 0, lastRebuildT: 0, firstCompiled: true,
    schedulePrewarm: noop, rebuild3D() { rebuilds++; },
    viewTween: null, tgtTween: null, walk: false, windowLights: null, extTick: null, seeFading: new Set(),
    navTick: noop, syncPhysicsToThree: noop, syncDoorDaylight: noop, fitBounceLights: noop, settlePracticalLights: noop,
    isPhysicsBusy: () => false, watchPlannerPicture: () => ({ shown: noop, hidden: noop, frame: noop }),
  });
  window.closest = () => onPlan;
  const source = moduleSource("js/view3d.js");
  const listener = parse(source, { ecmaVersion: "latest", sourceType: "module" }).body
    .find(node => node.expression?.arguments?.[0]?.value === "customTextureLoaded");
  runInContext(["schedulePlannerTextureRefresh", "refreshPlannerTextures"]
    .map(name => sourceFunctionText(source, name)).join("\n") + "\n" + source.slice(listener.start, listener.end), context);
  S.dirty3D = false;
  S.items3D = new Map();
  runInContext(withSetters(sourceFunctionText(source, "wireRenderLoopAndGestures")) + "\nwireRenderLoopAndGestures();", context);
  const pointer = type => window.dispatchEvent(Object.assign(new Event(type), { pointerId: 1 }));
  const cancel = plannerCancellation(context, document, noop);
  window.dispatchEvent(new Event("customTextureLoaded"));
  frame();
  assert.equal(rebuilds, 0, "an offscreen bitmap completion cannot rebuild a complete scene");
  missed.missingTextures.add("first texture");
  for (const [action, end, view] of [
    ["item", "pointerup", "3D"], ["item", "pointercancel", "plan"],
    ["itemRotate", "pointerup", "plan"], ["itemElev", "pointercancel", "3D"],
    ["itemRotate", "escape", "3D"], ["item", "undo", "plan"], ["itemElev", "mode", "3D"],
  ]) {
    onPlan = view === "plan";
    S.sel = { kind: "item" };
    S.action = action;
    pointer("pointerdown");
    const before = rebuilds;
    missed.sig = "untextured";
    window.dispatchEvent(new Event("customTextureLoaded"));
    window.dispatchEvent(new Event("customTextureLoaded"));
    frame();
    assert.equal(rebuilds, before, action + " held in " + view);
    assert.equal(missed.sig, "untextured");
    if (end.startsWith("pointer")) pointer(end);
    else {
      assert.equal(itemTransformHeld(), true, "the pointer is still down before " + end);
      cancel[end]();
      assert.equal(S.action, null, "the production entry point ended the gesture");
    }
    frame(performance.now() + 1000);
    frame(performance.now() + 1016);
    assert.equal(rebuilds, before + 1, action + " ended by " + end);
    assert.equal(missed.sig, null);
    pointer("pointerup");
  }

  context.itemCache.set(2, unrelated);
  missed.sig = "untextured";
  const beforeKeyed = rebuilds;
  window.dispatchEvent(new CustomEvent("customTextureLoaded", { detail: { textureKey: "first texture" } }));
  frame();
  assert.deepEqual(itemBuilds, [[[1, "build"]]]);
  assert.equal(missed.sig, null);
  assert.equal(unrelated.sig, "other");
  assert.equal(rebuilds, beforeKeyed, "the keyed furniture completion leaves the structure alone");

  const region = { name: "moved sofa" }, shadows = [], fullRefreshPacing = [];
  let renders = 0, shaderChecks = 0;
  Object.assign(context, {
    renderer: { initialized: true }, compileGate: false, needsRender: true, settle: 0,
    usePost: true, SETTLE_FRAMES: 6, plannerFramesInFlight: 0, prewarmDue: 0,
    gameRendererLock: false, shadowDirtyBox: region, regionShadowT: 1000,
    shadowsDirty: false, shadowsFromRebuild: false, retired: [],
    THREE: { RendererUtils: {} }, renderWithoutPost: assert.fail, failPlannerRendering: assert.fail,
    followOpenTop() {},
    renderPlannerFrame(_renderer, _scene, _camera, _utils, _post, draw) { draw(); return true; },
    renderScene() { renders++; }, trackPlannerFrame: noop,
    syncShadowUpdates(all, box, _hold, paced) {
      if (box) shadows.push(box);
      if (all) fullRefreshPacing.push(paced);
    },
    trackPrewarmState() { shaderChecks++; }, syncCameraVelocity: noop, syncOutlineForFrame: noop,
    notePlannerPictureFrame: noop, updateViewGizmo: noop, dec_settle() { context.settle--; },
  });
  S.sel = { kind: "item" };
  S.action = "item";
  pointer("pointerdown");
  frame(1060);
  assert.equal(renders, 1, "the new pose is immediately visible");
  assert.equal(context.shadowDirtyBox, region);
  frame(1075);
  frame(1099);
  assert.equal(renders, 1, "no duplicate draws while waiting");
  assert.equal(shaderChecks, 1, "the skipped frames do not check shader state");
  frame(1100);
  assert.equal(renders, 2);
  assert.deepEqual(shadows, [region], "the due tick wakes even without an input request");
  frame(1116);
  assert.equal(renders, 2, "a stationary hold does not feed the temporal settle loop");
  pointer("pointerup");
  S.action = null;
  for (let i = 1; i <= 7; i++) frame(1116 + i * 16);
  assert.equal(renders, 8, "release runs the original six-frame temporal settle");
  assert.equal(shaderChecks, renders, "each submitted frame checks the shader state once");

  S.action = "item";
  pointer("pointerdown");
  context.shadowsDirty = context.needsRender = true;
  frame(1300);
  context.isPhysicsBusy = () => true;
  frame(1316);
  assert.deepEqual(fullRefreshPacing, [true, false], "a held edit paces a one-off refresh, while live physics redraws immediately");
  pointer("pointerup");
});

function plannerCancellation(context, document, noop) {
  const source = name => readFileSync(new URL("../js/" + name + ".js", import.meta.url), "utf8");
  const fn = (file, name) => sourceFunctionText(file, name).replace(/^export /, "");
  const node = () => Object.assign(new EventTarget(), { append: noop, setAttribute: noop, classList: { remove: noop } });
  document.getElementById = node;
  document.createElement = node;
  document.documentElement = { dataset: {} };
  const plan = node();
  Object.assign(context, {
    cancelPlannerGesture, cancelDraftGestures, CustomEvent, createHistory,
    interactionLocals: { pointers: {}, cancelLongPress: noop, stopAutoPan: noop },
    plan, hideGripChip: hideGripChipFor(plan), throttledPlanMove: { cancel: noop },
    dragId: null, dragGrab: null, activeTransaction: null, sharedHistoryHooks: null, cancelPendingPoint: undefined,
    canEditPlan, planDocumentChanged: noop, texUnpack: (key, value) => value, blueprintUnpack: noop, afterRestore: [], FURN: {},
    ensureMEP: () => ({}), withoutRoomPrompts: call => call(),
    ...Object.fromEntries([
      "cancelTouchPrecisionTrial", "releaseTouchPrecisionTrial", "dropDragProxy", "endSnapSession",
      "rememberWallSolve", "cancelPending", "disarmHistoryGesture", "finishGestureSave", "render2D", "fillProps", "refreshTree", "refreshMEPPanel",
      "syncBlueprintTraceControls", "importParametricProject", "rebuildProject", "loadSmart",
      "cancelVertex", "wallsButton", "initBuild3DUI", "initCameraViews", "onLangChange", "labels", "onAfterRender",
      "setPlannerRenderHook", "paintPlanner3D", "setLegacyTouchEdit", "set3DChrome", "movePlanToolsTo",
      "setPlannerInputView", "requestRender",
    ].map(name => [name, noop])),
    navButton: node,
  });
  const viewport = source("planner_3d"), pointer = source("interaction/pointer_up"), history = source("history");
  const code = [
    "var pane, canvas, hud, modeButton, lookButton, personButton, roofButton;",
    fn(viewport, "initPlanner3D"), fn(viewport, "syncPlannerViewport"),
    fn(pointer, "endAction"), fn(pointer, "cancelAction"),
    fn(history, "apply"), fn(history, "requireNoCommandTransaction"), fn(history, "undo"), fn(history, "navigate"),
    'var lastUndo, skippedStep, navigationApplied, navigationOperation, snapshot = JSON.stringify({ idc: 1 });',
    'function snap() { return snapshot; }',
    'var H = createHistory({get: () => snapshot, set: apply});',
    'H.push("move"); snapshot = JSON.stringify({ idc: 2 });',
    "initPlanner3D();",
  ].join("\n");
  runInContext(code, context);
  registerPlannerController({ cancel: context.cancelAction });
  return {
    escape: () => context.window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" })),
    undo: () => assert.equal(context.undo(), true),
    mode: () => context.syncPlannerViewport("plan"),
  };
}

test("a hidden pane waits for a real pause, not 300 ms", () => {
  assert.equal(hold({ hidden: true, sinceInput: 400 }), true, "the user is still at work");
  assert.equal(hold({ hidden: true, sinceInput: HIDDEN_QUIET_MS - 1 }), true);
  assert.equal(hold({ hidden: true, sinceInput: HIDDEN_QUIET_MS }), false);
  assert.equal(hold({ hidden: true, pressed: true, sinceInput: 1e6 }), true, "a held button is a gesture in progress");
});

test("a pane that is shown builds what is pending at once (never stale on open)", () => {
  // the click that opened 3D was input a moment ago: a visible pane does not wait for quiet
  assert.equal(hold({ hidden: false, sinceInput: 5 }), false);
  assert.equal(hold({ hidden: false, sinceInput: 5, pressed: true, onPlan: false }), false, "a gesture in 3D itself");
});

test("dragging in maximised Plan skips the 3D canvas layout read on every frame", () => {
  let reads = 0, inMaximisedPlan = true, visible = false;
  const canvas = {
    closest(selector) {
      assert.equal(selector, "#center-canvas.max-view-2d #view-3d");
      return inMaximisedPlan ? {} : null;
    },
    getClientRects() { reads++; return visible ? [{}] : []; },
  };
  assert.match(stylesSource(), /#center-canvas\.max-view-2d #view-3d,[^{]*\{\s*display: none !important;/);
  for (let i = 0; i < 30; i++) assert.equal(plannerCanvasHidden(canvas), true);
  assert.equal(reads, 0);
  inMaximisedPlan = false;
  visible = true;
  assert.equal(plannerCanvasHidden(canvas), false, "Split, 3D, or the pane reparented to the inspector");
  visible = false;
  assert.equal(plannerCanvasHidden(canvas), true, "some other ancestor hides the canvas");
  assert.equal(reads, 2);
  visible = true;
  for (let i = 0; i < 30; i++) assert.equal(plannerCanvasHidden(canvas, true), false);
  inMaximisedPlan = true;
  assert.equal(plannerCanvasHidden(canvas, true), true, "Plan hides the pane before the observer runs");
  assert.equal(reads, 2, "settled visible layout comes from the observer");
});

test("a hidden pane rebuilds once for four completed materials in one load burst", () => {
  let rebuilds = 0, last = 0;
  for (const time of [25, 45, 80, 110]) {
    if (!hold({ hidden: true, sinceRebuild: time - last, waitingTextures: time < 110 })) {
      rebuilds++;
      last = time;
    }
  }
  assert.equal(rebuilds, 1);
  assert.equal(hold({ hidden: false, waitingTextures: true, sinceRebuild: 25 }), false);
  assert.equal(hold({ hidden: true, waitingTextures: true, sinceRebuild: HIDDEN_QUIET_MS }), false,
    "a slow load cannot strand another pending scene edit");
});

test("cold picture demand defers a hidden rebuild and opening 3D releases it immediately", () => {
  assert.equal(hold({ hidden: true, waitingPictures: true }), true);
  assert.equal(hold({ hidden: true, waitingPictures: false }), false);
  assert.equal(hold({ hidden: false, waitingPictures: true }), false);
});

test("a visible pane follows a 2D drag at ~8 Hz, slower for slow rebuilds (unchanged)", () => {
  const drag = { pressed: true, onPlan: true, sinceInput: 0 };
  assert.equal(hold({ ...drag, sinceRebuild: VISIBLE_PLAN_DRAG_REBUILD_MS - 1 }), true);
  assert.equal(hold({ ...drag, sinceRebuild: VISIBLE_PLAN_DRAG_REBUILD_MS }), false);
  assert.equal(hold({ ...drag, sinceRebuild: 500, gestureRebuildMs: 200 }), true, "3 x a 200 ms rebuild");
  assert.equal(hold({ ...drag, sinceRebuild: 600, gestureRebuildMs: 200 }), false);
  assert.equal(hold({ sinceInput: VISIBLE_EDIT_IDLE_MS }), false);
});

test("the render loop asks holdRebuild with the canvas's real visibility and every input", () => {
  const src = stripComments(moduleSource("js/view3d.js"));
  assert.match(src, /const canvasHidden = \(\) => plannerCanvasHidden\(renderer\.domElement, canvasVisible\);/);
  assert.match(src, /hidden: canvasHidden\(\),/);
  assert.match(src, /drewOnce && canvasHidden\(\)/);
  assert.match(src, /canvasVisible = box\.width > 0 && box\.height > 0;/);
  assert.match(src, /sinceInput: time - editInputT,/);
  assert.match(src, /window\.addEventListener\("wheel", noteEditInput,/);
  assert.match(src, /var heldNow = holdHiddenRebuild\(time\);/);
});
