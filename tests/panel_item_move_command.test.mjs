import { fitItemToSurfaces, surfaceTurnPosition } from "../js/item_surface_limits.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeBlueprintReference } from "../js/blueprint_trace.js";
import { executeCommand } from "../js/commands/executor.js";
import { itemMoveCommand } from "../js/commands/item_move.js";
import { historyPoolRoots, retainHistoryPool } from "../js/core/history_pool_roots.js";
import { createHistoryValuePool } from "../js/core/history_value_pool.js";
import { ensureParametricProject, exportParametricProject, importParametricProject } from "../js/core/project.js";
import { exportSpatialProject, importSpatialProject } from "../js/core/spatial_project.js";
import { createHistory } from "../js/edit_history.js";
import { markManualRot } from "../js/item_orient.js";
import { releaseLockedRiders, rotateWith } from "../js/stack.js";
import { S, canEditPlan } from "../js/state.js";
import { refLocked } from "../js/user_layers.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const source = name => readFileSync(new URL("../js/" + name, import.meta.url), "utf8");
const historySource = source("history.js").replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*/gm, "").replace(/export /g, "");
const uiSource = moduleSource("js/ui.js");
const noop = () => {};

function load(code, bindings, result) {
  return new Function(...Object.keys(bindings), code + "\nreturn " + result)(...Object.values(bindings));
}

function setup({ failSettlement = false } = {}) {
  const base = { id: 1, type: "table", x: 50, z: 100, w: 120, d: 100, h: 80, rot: 0 };
  const rider = { id: 2, type: "box", x: 60, z: 100, w: 10, d: 10, h: 10, rot: 0, on: 1, elev: 80 };
  const selection = { kind: "item", ref: base };
  Object.assign(S, {
    idc: 4, items: [base, rider], nodes: [], walls: [], openings: [], markers: [{ id: 3, itemId: 1, x: 50, z: 100 }],
    slabOpenings: [], annotations: [], roomMeta: {}, sel: selection, workspace: { userLayers: [] },
    parametric: null, roof: null, mep: null, blueprintTrace: null,
  });
  const history = load(historySource, {
    S, canEditPlan, planDocumentChanged: noop, createHistory, createHistoryValuePool, historyPoolRoots, retainHistoryPool,
    exportSpatialProject, importSpatialProject, ensureParametricProject, exportParametricProject, importParametricProject,
    mergeBaselineArchives: (_a, b) => b, snapshotSmart: () => null, loadSmart: noop,
    rebuildProject: noop, FURN: {}, rememberWallSolve: noop, cancelDraftGestures: noop, captureFloor: noop,
    normalizeBlueprintReference, syncBlueprintTraceControls: noop, ensureMEP: () => S.mep ||= {}, render2D: noop,
    fillProps: noop, refreshTree: noop, withoutRoomPrompts: fn => fn(), refreshMEPPanel: noop,
    markDirty: noop, recoveryLineage: () => 0, restoreRecoveryLineage: noop, t: key => key, flabel: key => key, window: {}, setTimeout: () => 1, clearTimeout: noop,
  }, "{ H, beginHistory, cancelPending, captureHistorySession, commitPending, currentHistoryId, restoreHistorySession }");
  const turnItem = load(sourceFunctionText(uiSource, "turnItem"), {
    fitItemToSurfaces, surfaceTurnPosition, refLocked, releaseLockedRiders, markManualRot, syncStairVoids: noop, rotateWith, touchItem3D: noop,
  }, "turnItem");
  const inputs = new Map(), flashes = [], moves = [], settles = [], commands = [];
  const document = {
    getElementById(id) {
      if (!inputs.has(id)) {
        const handlers = {};
        inputs.set(id, {
          value: "0",
          addEventListener(event, handler) { handlers[event] = handler; },
          fire(event) { handlers[event]?.call(this); },
        });
      }
      return inputs.get(id);
    },
  };
  const wire = load(["bindInspectorRotation", "wireItemAndRoomInputs"].map(name => sourceFunctionText(uiSource, name)).join("\n"), {
    S, canEditPlan, document, itemMoveCommand, turnItem, refLocked, ...history,
    executeCommand(command, ...args) {
      commands.push(command.id);
      return executeCommand(command, ...args);
    },
    settleKept(item) {
      if (failSettlement) throw new Error("settlement failed");
      settles.push(item.id);
    },
    t: key => key, flash: (...args) => flashes.push(args),
    touchItem3D: (_item, mode) => moves.push(mode), render2D: noop, bindNum: noop, bindLength: noop, wireOpeningGaps: noop,
  }, "wireItemAndRoomInputs");
  wire(noop);
  for (const id of ["i_rot", "i_rot_range"]) {
    const input = document.getElementById(id);
    input.addEventListener("focus", history.beginHistory);
    input.addEventListener("blur", history.cancelPending);
  }
  history.H.seed();
  return { base, selection, history: history.H, document, flashes, moves, settles, commands };
}

function pose() {
  return S.items.map(({ id, x, z, rot, rotUser, on, elev }) => [id, x, z, rot, rotUser, on, elev]);
}

for (const [field, other, values] of [
  ["i_rot", "i_rot_range", ["-270"]],
  ["i_rot_range", "i_rot", ["30", "60", "90"]],
]) {
  test(`${field} uses item.move for the original in-place rotation and one undo step`, () => {
    const f = setup(), before = pose(), markersBefore = structuredClone(S.markers);
    const input = f.document.getElementById(field);
    input.fire("focus");
    for (const value of values) {
      input.value = value;
      input.fire("input");
    }
    input.fire("blur");

    const after = pose();
    assert.deepEqual(after[0], [1, 50, 100, 90, 1, undefined, undefined]);
    const [id, x, z, ...rider] = after[1];
    assert.ok(Math.abs(x - 50) < 1e-9 && Math.abs(z - 110) < 1e-9);
    assert.deepEqual([id, ...rider], [2, 90, undefined, 1, 80]);
    assert.deepEqual(S.markers, markersBefore);
    assert.equal(S.sel, f.selection);
    assert.equal(f.document.getElementById(other).value, 90);
    assert.deepEqual(f.flashes, []);
    assert.deepEqual(f.moves, values.map(() => "move"));
    assert.deepEqual(f.settles, values.map(() => 1));
    assert.deepEqual(f.commands, values.map(() => "item.move"));
    assert.equal(f.history.undo(), true);
    assert.deepEqual(pose(), before);
    assert.equal(f.history.undo(), false);
    assert.equal(f.history.redo(), true);
    assert.deepEqual(pose(), after);
  });
}

test("rotation reports a command refusal and creates no undo step", () => {
  const f = setup(), input = f.document.getElementById("i_rot");
  f.base.locked = true;
  const before = pose();
  input.fire("focus");
  input.value = "90";
  input.fire("input");
  input.fire("blur");
  assert.deepEqual(pose(), before);
  assert.equal(S.sel, f.selection);
  assert.equal(input.value, 0);
  assert.deepEqual(f.flashes, [["f_placeFail", "error"]]);
  assert.equal(f.history.undo(), false);
});

test("a failure after rotation restores the pre-input pose and selection", () => {
  const f = setup({ failSettlement: true }), input = f.document.getElementById("i_rot_range");
  const before = pose();
  input.fire("focus");
  input.value = "90";
  input.fire("input");
  input.fire("blur");
  assert.deepEqual(pose(), before);
  assert.equal(S.sel.kind, "item");
  assert.equal(S.sel.ref, S.items[0]);
  assert.equal(input.value, 0);
  assert.deepEqual(f.flashes, [["f_placeFail", "error"]]);
  assert.equal(f.history.undo(), false);
});
