import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { normalizeBlueprintReference } from "../js/blueprint_trace.js";
import { ensureParametricProject, importParametricProject } from "../js/core/project.js";
import { historyPoolRoots, retainHistoryPool } from "../js/core/history_pool_roots.js";
import { createHistoryValuePool } from "../js/core/history_value_pool.js";
import { exportSpatialProject, importSpatialProject } from "../js/core/spatial_project.js";
import { defineCapability, unregisterCapability } from "../js/core/tool_registry.js";
import { createHistory } from "../js/edit_history.js";
import { reportActionFailure, withActionCheckpoint } from "../js/ui/action_rollback.js";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const historySource = read("../js/history.js")
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*/gm, "")
  .replace(/export /g, "");
import { canEditPlan } from "../js/state.js";
const noop = () => {};

function historyRig(S = {
  nodes: [{ x: 0, z: 0 }, { x: 100, z: 0 }],
  walls: [{ id: 1, a: 0, b: 1 }],
  idc: 2,
  roof: null,
  blueprintTrace: null,
}, render2D = noop) {
  S.mep ??= { nodes: [], runs: [] };
  return vm.runInNewContext(historySource + `
    ({
      S, H, snap, beginHistory, commitPending, pushHistory, armHistoryGesture,
      beginHistoryTransaction, captureHistorySession, restoreHistorySession, hasActiveHistoryOwner
    })
  `, {
    S, canEditPlan: () => canEditPlan(S), planDocumentChanged: noop, createHistory, createHistoryValuePool, historyPoolRoots, retainHistoryPool,
    exportSpatialProject, importSpatialProject, ensureParametricProject, importParametricProject,
    normalizeBlueprintReference, structuredClone, setTimeout: noop, clearTimeout: noop,
    snapshotSmart: () => null, loadSmart: noop, rebuildProject: noop, FURN: {},
    rememberWallSolve: noop, cancelDraftGestures: noop, captureFloor: noop, syncBlueprintTraceControls: noop,
    ensureMEP: () => S.mep, render2D, fillProps: noop, refreshTree: noop,
    withoutRoomPrompts: fn => fn(), refreshMEPPanel: noop, markDirty: noop, recoveryLineage: () => 0, restoreRecoveryLineage: noop,
    t: key => key, flabel: key => key, window: {},
  });
}

function checkpointDeps(r, flash = noop) {
  return {
    capture: r.captureHistorySession,
    restore: r.restoreHistorySession,
    hasActiveHistoryOwner: r.hasActiveHistoryOwner,
    flash,
  };
}

const actionError = new Error("mutated before failing");
function fail() {
  throw actionError;
}

function wallModifierDispatcher(r, scope) {
  const actions = read("../js/ui/wall_actions.js");
  const dispatcher = read("../js/ui/run_action.js");
  return vm.runInNewContext(`
    ${sourceFunctionText(actions, "withWallActionCheckpoint")}
    ${sourceFunctionText(actions, "runWallModifierAction")}
    ${sourceFunctionText(dispatcher, "dispatchAction")}
    ${sourceFunctionText(dispatcher, "runAction")}
    runAction
  `, {
    ...r, guardedWallTool: edit=>edit(), afterWallEdit: (_,notify)=>notify(),
    canEditPlan: () => canEditPlan(r.S), withActionCheckpoint, reportActionFailure, cancelRoomPick: noop,
    RUN_SELECTION_ACTIONS: new Set(), RUN_HISTORY_ACTIONS: new Set(),
    RUN_WALL_MODIFIER_ACTIONS: new Set(["wmParallel", "copyWallStyle", "straightenWall"]),
    ...scope,
  });
}

test("a wall relation that throws after committing renders the restored plan before the failure toast", async t => {
  const log = t.mock.method(console, "error", noop);
  const events = [];
  const render2D = () => events.push(["render", r.S.nodes[0].x, r.S.wallCons.length]);
  const r = historyRig(undefined, render2D);
  r.S.nodes.push({ x: 100, z: 100 });
  r.S.walls.push({ id: 2, a: 1, b: 2 });
  r.S.idc = 3;
  r.S.sel = { kind: "walls", refs: r.S.walls.slice() };
  r.H.seed();
  const before = r.captureHistorySession();
  defineCapability({ id: "plan.wmParallel", capability: "ui-action", label: { en: "Make parallel" } });
  t.after(() => unregisterCapability("plan.wmParallel"));

  const runAction = wallModifierDispatcher(r, {
    addWallRelation(type, wall, ref) {
      const relation = { id: r.S.idc++, type, wall, ref };
      r.S.wallCons.push(relation);
      return relation;
    },
    settleRelation() {
      events.push(["solve", r.H.canUndo()]);
      r.S.nodes[0].x = 99;
      fail();
    },
    fillProps: noop, render2D, refreshTree: noop,
    flash: (...args) => events.push(args),
  });

  assert.equal(await runAction("wmParallel"), undefined);
  assert.deepEqual(events, [["solve", true], ["render", 0, 0], ["Make parallel failed", "error"]]);
  assert.deepEqual(r.captureHistorySession(), before);
  assert.equal(r.S.sel.refs[0], r.S.walls[0]);
  assert.equal(r.S.sel.refs[1], r.S.walls[1]);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[1], actionError);
});

test("copying wall style rolls back drawing defaults and wall normalization on a throw", async t => {
  t.mock.method(console, "error", noop);
  const defaults = { typeId: "original" };
  const r = historyRig();
  r.S.wallDrawDefaults = defaults;
  r.S.sel = { kind: "wall", ref: r.S.walls[0] };
  const before = r.captureHistorySession();
  const dispatchEvent = t.mock.fn();
  const flash = t.mock.fn((message, kind) => {
    if (kind === "success") fail();
  });
  const runAction = wallModifierDispatcher(r, {
    normalizeWall(wall) {
      wall.wallTypeId = "copied";
      return wall;
    },
    normalizeWallKind: () => "straight", document: { documentElement: { lang: "en" } },
    window: { dispatchEvent }, flash,
  });

  await runAction("copyWallStyle");
  assert.deepEqual(r.captureHistorySession(), before);
  assert.equal(r.S.wallDrawDefaults, defaults);
  assert.equal(dispatchEvent.mock.callCount(), 0);
  assert.deepEqual(flash.mock.calls.at(-1).arguments, ["copyWallStyle failed", "error"]);
});

test("a repaint that also fails during rollback leaves the model and undo tree restored", async t => {
  const log = t.mock.method(console, "error", noop);
  const repaintError = new Error("repaint failed");
  const bulges = [];
  const render2D = () => {
    bulges.push(r.S.walls[0].bulge);
    throw repaintError;
  };
  const r = historyRig(undefined, render2D);
  r.S.walls[0].bulge = 0.5;
  r.S.sel = { kind: "wall", ref: r.S.walls[0] };
  r.H.seed();
  const before = r.captureHistorySession();
  const flash = t.mock.fn();
  const runAction = wallModifierDispatcher(r, { fillProps: noop, render2D, flash });

  await runAction("straightenWall");
  assert.deepEqual(bulges, [undefined, 0.5]);
  assert.deepEqual(r.captureHistorySession(), before);
  assert.equal(log.mock.callCount(), 1);
  assert.deepEqual(log.mock.calls[0].arguments[1].errors, [repaintError, repaintError]);
  assert.deepEqual(flash.mock.calls[0].arguments, ["straightenWall failed", "error"]);
});

test("a pushed failure restores the model and preserves the existing redo branch", t => {
  const log = t.mock.method(console, "error", noop);
  const flash = t.mock.fn();
  const r = historyRig();
  r.H.seed();
  r.pushHistory("previous edit");
  r.S.nodes[0].x = 12;
  assert.equal(r.H.undo(), true);
  r.S.sel = { kind: "wall", ref: r.S.walls[0] };
  const before = r.captureHistorySession();

  const result = withActionCheckpoint("split", () => {
    r.pushHistory("broken edit");
    r.S.nodes[0].x = 99;
    r.S.sel = null;
    fail();
  }, checkpointDeps(r, flash));

  assert.deepEqual(result, { failed: true, restored: true });
  assert.deepEqual(r.captureHistorySession(), before);
  assert.equal(r.S.sel.ref, r.S.walls[0]);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[1], actionError);
  assert.deepEqual(flash.mock.calls.map(call => call.arguments), [["split failed", "error"]]);
  assert.equal(r.H.redo(), true);
  assert.equal(r.S.nodes[0].x, 12);
  assert.equal(r.H.redo(), false);
});

test("a provisional mutation is rolled back, including the pending step", t => {
  t.mock.method(console, "error", noop);
  const r = historyRig();
  r.H.seed();
  const before = r.captureHistorySession();

  const result = withActionCheckpoint("wmParallel", () => {
    r.beginHistory();
    r.S.nodes[0].x = 99;
    assert.equal(r.H.isPending(), true);
    fail();
  }, checkpointDeps(r));

  assert.deepEqual(result, { failed: true, restored: true });
  assert.equal(r.H.isPending(), false);
  assert.deepEqual(r.captureHistorySession(), before);
  assert.equal(r.H.canRedo(), false);
});

test("a failed first edit restores an empty history tree", t => {
  t.mock.method(console, "error", noop);
  const r = historyRig();
  const before = r.captureHistorySession();
  assert.equal(before.history.nodes.size, 0);

  const result = withActionCheckpoint("ndPin", () => {
    r.pushHistory("first edit");
    r.S.nodes[0].x = 99;
    fail();
  }, checkpointDeps(r));

  assert.deepEqual(result, { failed: true, restored: true });
  assert.deepEqual(r.captureHistorySession(), before);
  assert.equal(r.H.canUndo(), false);
  assert.equal(r.H.canRedo(), false);
});

test("an apply failure leaves the current history tree in place", t => {
  const log = t.mock.method(console, "error", noop);
  const r = historyRig();
  const load = t.mock.method(r.H, "loadSession");
  const result = withActionCheckpoint("conVertical", () => {
    r.pushHistory("failed edit");
    r.S.nodes[0].x = 99;
    fail();
  }, {
    ...checkpointDeps(r),
    capture: () => ({ ...r.captureHistorySession(), model: "{" }),
  });

  assert.deepEqual(result, { failed: true, restored: false });
  assert.equal(load.mock.callCount(), 0);
  assert.equal(r.H.canUndo(), true);
  assert.equal(r.S.nodes[0].x, 99);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[1], actionError);
});

test("a returned thenable is refused and its synchronous mutation is restored", t => {
  const log = t.mock.method(console, "error", noop);
  const r = historyRig();
  const before = r.captureHistorySession();
  const then = t.mock.fn();
  for (const makeResult of [() => ({ then }), () => Promise.reject(actionError)]) {
    const result = withActionCheckpoint("conHorizontal", () => {
      r.pushHistory("failed edit");
      r.S.nodes[0].x = 99;
      return makeResult();
    }, checkpointDeps(r));

    assert.deepEqual(result, { failed: true, restored: true });
    assert.deepEqual(r.captureHistorySession(), before);
  }
  assert.equal(then.mock.callCount(), 0);
  assert.equal(log.mock.callCount(), 2);
  for (const call of log.mock.calls) {
    assert.match(call.arguments[1].message, /require a synchronous mutation/);
  }
});

for (const [owner, start] of [
  ["command transaction", r => r.beginHistoryTransaction("command")],
  ["provisional step", r => r.beginHistory()],
  ["armed gesture", r => r.armHistoryGesture(noop)],
]) {
  test(`an active ${owner} keeps ownership of the mutation`, t => {
    const r = historyRig();
    start(r);
    const capture = t.mock.fn();
    const restore = t.mock.fn();
    const deps = { ...checkpointDeps(r), capture, restore };
    const mutate = t.mock.fn(() => {
      r.S.nodes[0].x = 53;
      fail();
    });

    assert.throws(() => withActionCheckpoint("ndPin", mutate, deps), error => error === actionError);
    assert.equal(mutate.mock.callCount(), 1);
    assert.equal(capture.mock.callCount(), 0);
    assert.equal(restore.mock.callCount(), 0);
    assert.equal(r.S.nodes[0].x, 53);
    assert.equal(r.hasActiveHistoryOwner(), true);
  });
}

test("the dispatcher catches a rejected handler once even if the toast throws", async t => {
  const r = historyRig();
  r.H.seed();
  const before = r.captureHistorySession();
  const undo = t.mock.method(r.H, "undo");
  const redo = t.mock.method(r.H, "redo");
  const load = t.mock.method(r.H, "loadSession");
  const log = t.mock.method(console, "error", noop);
  const flash = t.mock.fn(() => { throw new Error("toast failed"); });
  const runSelectionAction = t.mock.fn(async () => {
    await Promise.resolve();
    fail();
  });
  const source = read("../js/ui/run_action.js");
  const runAction = vm.runInNewContext(`
    ${sourceFunctionText(source, "dispatchAction")}
    ${sourceFunctionText(source, "runAction")}
    runAction
  `, { S: r.S, canEditPlan: () => canEditPlan(r.S), cancelRoomPick: noop, RUN_SELECTION_ACTIONS: new Set(["split"]), runSelectionAction, reportActionFailure, flash });
  const event = {};

  assert.equal(await runAction("split", event), undefined);
  assert.equal(runSelectionAction.mock.callCount(), 1);
  assert.equal(runSelectionAction.mock.calls[0].arguments[0], "split");
  assert.equal(runSelectionAction.mock.calls[0].arguments[1], event);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[1], actionError);
  assert.deepEqual(flash.mock.calls.map(call => call.arguments), [["split failed", "error"]]);
  assert.equal(undo.mock.callCount() + redo.mock.callCount() + load.mock.callCount(), 0);
  assert.deepEqual(r.captureHistorySession(), before);
});
