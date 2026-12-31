import { fitItemToSurfaces, surfaceTurnPosition } from "../js/item_surface_limits.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeBlueprintReference } from "../js/blueprint_trace.js";
import { executeCommand } from "../js/commands/executor.js";
import { itemMoveCommand } from "../js/commands/item_move.js";
import { createHistoryValuePool } from "../js/core/history_value_pool.js";
import { ensureParametricProject, exportParametricProject, importParametricProject } from "../js/core/project.js";
import { exportSpatialProject, importSpatialProject } from "../js/core/spatial_project.js";
import { createHistory } from "../js/edit_history.js";
import { markManualRot, rotStep } from "../js/item_orient.js";
import { releaseLockedRiders, rotateWith } from "../js/stack.js";
import { S, canEditPlan } from "../js/state.js";
import { refLocked } from "../js/user_layers.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const asScript = source => source.replace(/^import .*?;$/gm, "").replace(/^export \{[^}]*\};$/gm, "").replace(/^export /gm, "");
const historySource = readFileSync(new URL("../js/history.js", import.meta.url), "utf8")
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*/gm, "").replace(/export /g, "");
const actionsSource = asScript(moduleSource("js/ui/selection_actions.js"));
const uiSource = moduleSource("js/ui.js");
const noop = () => {};

function load(source, bindings, result) {
  return new Function(...Object.keys(bindings), source + "\nreturn " + result)(...Object.values(bindings));
}

function setup(rot = 0) {
  const stand = { id: 1, type: "table", x: 50, z: 100, w: 160, d: 140, h: 60, rot: 0 };
  const item = { id: 2, type: "box", x: 50, z: 100, w: 40, d: 40, h: 20, rot, on: 1, elev: 60 };
  const rider = { id: 3, type: "box", x: 60, z: 100, w: 10, d: 10, h: 10, rot: 0, on: 2, elev: 80 };
  const selection = { kind: "item", ref: item };
  Object.assign(S, {
    idc: 5, items: [stand, item, rider], nodes: [], walls: [], openings: [],
    markers: [{ id: 4, itemId: item.id, x: item.x, z: item.z }],
    slabOpenings: [], annotations: [], roomMeta: {}, sel: selection, workspace: { userLayers: [] },
    parametric: null, roof: null, mep: null, blueprintTrace: null, dirty3D: false, rotStep: 45,
  });
  const h = load(historySource, {
    S, canEditPlan, planDocumentChanged: noop, createHistory, createHistoryValuePool,
    exportSpatialProject, importSpatialProject, ensureParametricProject, exportParametricProject, importParametricProject,
    mergeBaselineArchives: (_a, b) => b, snapshotSmart: () => null, loadSmart: noop,
    rebuildProject: noop, FURN: {}, rememberWallSolve: noop, cancelDraftGestures: noop, captureFloor: noop,
    normalizeBlueprintReference, syncBlueprintTraceControls: noop, ensureMEP: () => S.mep ||= {},
    render2D: noop, fillProps: noop, refreshTree: noop, withoutRoomPrompts: fn => fn(), refreshMEPPanel: noop,
    markDirty: noop, recoveryLineage: () => 0, restoreRecoveryLineage: noop, t: key => key, flabel: key => key, window: {}, setTimeout: noop, clearTimeout: noop,
  }, `{
    H, pushHistory, currentHistoryId, beginHistory, cancelPending,
    captureHistorySession, commitPending, restoreHistorySession,
    UI_COMMAND_HISTORY: { current: currentHistoryId, begin: beginHistoryTransaction,
      commit: commitHistoryTransaction, abort: abortHistoryTransaction }
  }`);
  const effects = [], commands = [];
  const touchItem3D = (target, mode) => effects.push(["touch", target.id, mode]);
  const turnItem = load(sourceFunctionText(uiSource, "turnItem"), {
    fitItemToSurfaces, surfaceTurnPosition, refLocked, releaseLockedRiders, markManualRot, syncStairVoids: noop, rotateWith, touchItem3D,
  }, "turnItem");
  const bindings = {
    ...h, S, canEditPlan, rotStep, turnItem, refLocked, uiLocals: { AL_ACTS: {} }, itemMoveCommand,
    executeCommand(command, params, env) {
      const result = executeCommand(command, params, env);
      commands.push([command.id, params, result.ok]);
      return result;
    },
    fillProps: () => effects.push(["inspect", S.sel.ref?.rot, S.dirty3D]),
    render2D: () => effects.push(["paint", S.dirty3D]),
    flash: (...args) => effects.push(["flash", ...args]),
  };
  const run = load(actionsSource, bindings, "runSelectionAction");
  h.H.seed();
  return { item, rider, selection, run, history: h.H, effects, commands, bindings, touchItem3D };
}

function pose() {
  return S.items.map(({ id, x, z, rot, rotUser, on, elev }) => [id, x, z, rot, rotUser, on, elev]);
}

for (const [action, initial, expected, delta] of [
  ["rotR", 350, 35, 45],
  ["rotL", 10, 325, -45],
]) {
  test(`${action} wraps in place through item.move with one undo step`, async () => {
    const f = setup(initial), before = pose(), markers = structuredClone(S.markers);
    await f.run(action);
    const after = pose();

    assert.deepEqual(f.commands, [["item.move", { itemId: f.item.id, rot: expected }, true]]);
    assert.deepEqual(after[1], [2, 50, 100, expected, 1, 1, 60]);
    assert.equal(f.rider.on, f.item.id);
    assert.equal(f.rider.elev, 80);
    assert.equal(f.rider.rot, (delta + 360) % 360);
    assert.ok(Math.abs(f.rider.x - (50 + 10 * Math.cos(delta * Math.PI / 180))) < 1e-9);
    assert.ok(Math.abs(f.rider.z - (100 + 10 * Math.sin(delta * Math.PI / 180))) < 1e-9);
    assert.deepEqual(S.markers, markers);
    assert.equal(S.sel, f.selection);
    assert.deepEqual(f.effects, [["touch", 3, "move"], ["inspect", expected, true], ["paint", true]]);
    assert.equal(f.history.undo(), true);
    assert.deepEqual(pose(), before);
    assert.equal(f.history.undo(), false);
    assert.equal(f.history.redo(), true);
    assert.deepEqual(pose(), after);
    assert.deepEqual(S.markers, markers);
    assert.equal(f.history.redo(), false);
  });
}

test("both step buttons refuse item and layer locks without spending an undo step", async () => {
  const f = setup(350), before = pose();
  f.item.locked = true;
  await f.run("rotL");
  await f.run("rotR");
  f.item.locked = false;
  f.item.ulayer = "locked";
  S.workspace.userLayers.push({ id: "locked", locked: true });
  await f.run("rotL");
  await f.run("rotR");

  assert.deepEqual(pose(), before);
  assert.deepEqual(f.effects, []);
  assert.equal(S.dirty3D, false);
  assert.equal(f.history.canUndo(), false);
});

test("a multi-selection still turns only through the quarter-turn action", async () => {
  const f = setup(10);
  S.sel = { kind: "items", refs: [f.item, f.rider] };
  const before = pose();
  await f.run("rotL");
  await f.run("rotR");
  assert.deepEqual(pose(), before);
  assert.equal(f.history.canUndo(), false);
  await f.run("rotSel90");
  assert.equal(f.item.rot, 100);
  assert.deepEqual(f.commands, []);
  assert.equal(f.history.undo(), true);
  assert.deepEqual(pose(), before);
  assert.equal(f.history.undo(), false);
});

test("several focused inspector inputs and a rotate click each undo as one edit", async () => {
  const f = setup(), before = pose();
  let onInput;
  const input = { value: "0", addEventListener(_event, listener) { onInput = listener; } };
  const numberField = { value: "0" };
  const bindRotation = load(sourceFunctionText(uiSource, "bindInspectorRotation"), {
    ...f.bindings, document: { getElementById: id => id === "i_rot_range" ? input : numberField },
    settleKept: noop, touchItem3D: f.touchItem3D,
  }, "bindInspectorRotation");
  bindRotation("i_rot_range", "i_rot");
  f.bindings.beginHistory();
  for (const value of ["30", "60", "90"]) {
    input.value = value;
    onInput.call(input);
  }
  f.bindings.cancelPending();
  const afterInspector = pose();
  assert.equal(f.item.rot, 90);
  assert.equal(numberField.value, 90);
  await f.run("rotR");
  assert.equal(f.item.rot, 135);
  assert.deepEqual(f.commands.map(([id, params, ok]) => [id, params.rot, ok]), [
    ["item.move", 30, true], ["item.move", 60, true], ["item.move", 90, true], ["item.move", 135, true],
  ]);
  assert.equal(f.history.undo(), true);
  assert.deepEqual(pose(), afterInspector);
  assert.equal(f.history.undo(), true);
  assert.deepEqual(pose(), before);
  assert.equal(f.history.undo(), false);
});
