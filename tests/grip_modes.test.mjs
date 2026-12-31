import test from "node:test";
import assert from "node:assert/strict";
import { captureWallLocks, wallLocksIntact } from "../js/wall_protection.js";
import { readFileSync } from "node:fs";
import { settleWallGesture } from "../js/wall_edit_proposal.js";
import { captureClear, captureLock, enforceLocks, setLocked, snapshotNodes } from "../js/constraint_engine.js";
import { GRIP_MODES, gripMove, gripRotate, gripText, nextGripMode } from "../js/core/grip_math.js";
import { S, canEditPlan } from "../js/state.js";
import { addFixed, nodeAnchor, pinnedNodes, solveWallCons } from "../js/wall_constraints.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { functionSizes } from "../tools/size_check.mjs";

test("Tab cycles stretch, rotate, move and back", () => {
  assert.deepEqual(GRIP_MODES, ["stretch", "rotate", "move"]);
  assert.equal(nextGripMode("stretch"), "rotate");
  assert.equal(nextGripMode("rotate"), "move");
  assert.equal(nextGripMode("move"), "stretch");
  assert.equal(nextGripMode(undefined), "stretch");
});

test("rotate keeps the wall's length and turns it about the far end", () => {
  const pivot = { x: 0, z: 0 }, end = { x: 300, z: 0 };
  const p = gripRotate(pivot, end, { x: 100, z: 173 });   // about 60°
  assert.ok(Math.abs(Math.hypot(p.x, p.z) - 300) < 1e-9);
  assert.ok(Math.abs(Math.atan2(p.z, p.x) * 180 / Math.PI - 60) < 1e-9, "snapped onto the 60° step");
  const free = gripRotate(pivot, end, { x: 100, z: 100 * Math.tan(52 * Math.PI / 180) });
  assert.ok(Math.abs(Math.atan2(free.z, free.x) * 180 / Math.PI - 52) < 1e-9, "away from a step it follows the pointer");
  assert.deepEqual(gripRotate(pivot, end, pivot), end, "a pointer on the pivot changes nothing");
});

test("move slides both ends by the pointer travel on the grid", () => {
  const out = gripMove({ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 300, z: 0 }, { x: 347, z: 22 }, 10);
  assert.deepEqual(out, { a: { x: 50, z: 20 }, b: { x: 350, z: 20 } });
});

test("the corner drag, the planner keys and the drag end call the grip hooks", () => {
  const move = moduleSource("js/interaction.js");
  assert.match(move, /if \(gripModeMove\(e, px, pz\)\) return;/);
  assert.match(move, /if \(gripModeKey\(e\)\) return;/);
  assert.match(sourceFunctionText(move, "finishCornerDrag"), /finishGripDrag\(\);/);
  assert.match(sourceFunctionText(move, "endAction"), /finishCornerDrag\(\);/);
});

const source = moduleSource("js/interaction.js");
const noOp = () => {};

function runFunctions(names, bindings) {
  const body = names.map((name) => sourceFunctionText(source, name)).join("\n");
  return new Function(...Object.keys(bindings), body + "\nreturn {" + names.join(",") + "};")(...Object.values(bindings));
}

function gripFixture(connected = false) {
  const wall = { id: "selected", a: 0, b: 1, t: 10, lock: false };
  const adjacent = { id: "adjacent", a: 0, b: 2, t: 10, lock: false };
  Object.assign(S, {
    action: "node", nodeDrag: { wall: wall.id, node: 1 }, jointsReleased: 0,
    nodes: [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: -100, z: 0 }],
    walls: connected ? [wall, adjacent] : [wall],
    openings: [], wallCons: [],
  });
  const ops = [], chip = { style: {}, setAttribute: noOp, hidden: true };
  const plan = { classList: { remove: noOp }, parentElement: { querySelector: () => chip } };
  const names = ["gripWall", "snapshotGrip", "syncGripChip", "gripModeKey", "gripModeMove", "finishGripDrag", "hideGripChip"];
  const grip = runFunctions(names, {
    S, plan, snapshotNodes, enforceLocks, captureClear, captureLock, pinnedNodes,
    gripMove, gripRotate, gripText, nextGripMode, SNAP_GRID: 10,
    dragSolve: (nodes) => solveWallCons({ nodes }), auditDragProxy: noOp, fillProps: noOp, render2D: noOp,
    broadcastPlanOp: (op) => ops.push(op),
  });
  return {
    wall, adjacent, chip, ops, plan, grip,
    move: (x, z) => grip.gripModeMove({ clientX: 100, clientY: 100 }, x, z),
    tab: () => assert.equal(grip.gripModeKey({ key: "Tab", preventDefault: noOp }), true),
  };
}

test("Move respects a pin on either endpoint before releasing locked joints", () => {
  for (const pin of [0, 1]) {
    const { wall, adjacent, move, tab } = gripFixture(true);
    setLocked(adjacent, true);
    addFixed(nodeAnchor(pin, wall, pin ? "b" : "a"));
    move(100, 0);
    tab();
    tab();
    assert.equal(move(130, 0), true);
    assert.deepEqual(S.nodes.map(({ x, z }) => [x, z]), [[0, 0], [100, 0], [-100, 0]]);
    assert.equal(adjacent.a, wall.a);
    assert.equal(S.jointsReleased, 0);
  }
});

test("Rotate entered after Move pivots about the translated endpoint", () => {
  const { move, tab } = gripFixture();
  move(100, 0);
  tab();
  tab();
  move(130, 0);
  tab();
  tab();
  move(30, 100);
  assert.ok(Math.abs(S.nodes[0].x - 30) < 1e-9);
  assert.ok(Math.abs(S.nodes[1].x - 30) < 1e-9);
  assert.ok(Math.abs(S.nodes[1].z - 100) < 1e-9);
});

test("Move followed by Tab captures far locks and publishes the settled corners or structure", () => {
  for (const locked of [false, true]) {
    const { adjacent, grip, move, tab, ops, plan } = gripFixture(true);
    setLocked(adjacent, locked);
    captureLock(adjacent);
    assert.equal(adjacent.lockL, 100);
    const model = JSON.stringify({ spatial: { nodes: S.nodes } });
    move(100, 0);
    tab();
    tab();
    move(130, 0);
    tab();
    const snapshots = [];
    const { endAction } = runFunctions(["finishCornerDrag", "endAction"], {
      S, canEditPlan, plan, captureClear, captureLock, solveWallCons, t: (key) => key,
      finishGripDrag: grip.finishGripDrag, hideGripChip: grip.hideGripChip,
      settleWallGesture, refreshWallEdit: noOp, wallCardOpen: () => false,
      gestureSpatial: saved=>JSON.parse(saved.model).spatial,
      captureWallLocks, wallLocksIntact,
      interactionLocals: { gestureSession: { model }, cancelLongPress: noOp, stopAutoPan: noOp }, dropDragProxy: noOp, endSnapSession: noOp,
      fillProps: noOp, render2D: noOp, refreshTree: noOp, flash: noOp, cancelPending: noOp, disarmHistoryGesture: noOp,
      finishGestureSave: noOp,
      touchPrecisionTrialOwns: () => false, reseatHeldItems: () => 0, reseatKeptItems: () => [],
      syncStructureIfChanged() {
        snapshots.push({ action: S.action, joint: adjacent.a, xs: S.nodes.map(({ x }) => x) });
      },
    });
    endAction({ type: "pointerup" });
    if (locked) {
      assert.deepEqual(ops, []);
      assert.deepEqual(snapshots, [{ action: null, joint: 3, xs: [30, 130, -100, 0] }]);
      assert.equal(adjacent.lockL, 100);
    } else {
      assert.deepEqual(ops, []);
      assert.deepEqual(snapshots, [{ action: null, joint: 0, xs: [30, 130, -100] }]);
      assert.equal(adjacent.lockL, 130);
    }
  }
});

test("pointer cancellation and Escape hide the chip, including before the first move", () => {
  for (const escape of [false, true]) {
    const { chip, grip, plan, tab } = gripFixture();
    const interactionLocals = { cancelLongPress: noOp, stopAutoPan: noOp, gestureSession: null };
    const bindings = {
      S, canEditPlan, plan, interactionLocals, hideGripChip: grip.hideGripChip, dropDragProxy: noOp,
      cancelPending: noOp, endSnapSession: noOp, disarmHistoryGesture: noOp, finishGestureSave: noOp, render2D: noOp,
      throttledPlanMove: { cancel: noOp }, cancelTouchPrecisionTrial: noOp,
    };
    const window = { dispatchEvent: () => cancelAction({ type: "pointercancel" }) };
    const { escapePlanDraft, cancelAction } = runFunctions(["escapePlanDraft", "finishWallGesture", "endWallAction", "endAction", "cancelAction"], { ...bindings, window });
    tab();
    assert.equal(chip.hidden, false);
    if (escape) escapePlanDraft();
    else cancelAction({ type: "pointercancel" });
    assert.equal(chip.hidden, true);
    assert.equal(S.action, null);
  }
});

test("grip hooks fit within the pre-grip size of the frozen functions", () => {
  for (const [file, name, cap] of [["plan_move", "planMove", 601], ["pointer_up", "endAction", 335]]) {
    const text = readFileSync(new URL(`../js/interaction/${file}.js`, import.meta.url), "utf8");
    const size = functionSizes(text).get(name);
    assert.ok(size <= cap, `${name} uses ${size} lines, exceeding ${cap}`);
  }
});

test("grip labels follow the selected language and fall back to the key", async (t) => {
  const { getLang, setLang } = await import("../js/i18n.js");
  const previous = getLang();
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { documentElement: {}, querySelectorAll: () => [] },
  });
  t.after(async () => {
    try {
      await setLang(previous);
    } finally {
      if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
      else delete globalThis.document;
    }
  });
  await setLang("en");
  assert.equal(gripText("rotate"), "Rotate");
  await setLang("he");
  assert.equal(gripText("rotate"), "סיבוב");
  assert.equal(gripText("unlisted"), "unlisted");
});

test("rotate uses relative z coordinates and keeps the endpoint when the pointer is at the pivot", () => {
  const pivot = { x: 2, z: 3 }, end = { x: 2, z: 7 };
  const rotated = gripRotate(pivot, end, { x: 2, z: -1 });
  assert.ok(Math.abs(rotated.x - 2) < 1e-9);
  assert.ok(Math.abs(rotated.z + 1) < 1e-9);
  assert.deepEqual(gripRotate(pivot, end, pivot), end);
});

test("rotate handles a collapsed wall and turns for a pointer exactly at the distance threshold", () => {
  const collapsed = { x: -0, z: -0 };
  assert.deepEqual(gripRotate(collapsed, collapsed, { x: 1, z: 1 }), collapsed);
  const rotated = gripRotate({ x: 0, z: 0 }, { x: 0.5, z: 0 }, { x: 0, z: 1e-9 });
  assert.ok(Math.abs(rotated.x) < 1e-9);
  assert.equal(rotated.z, 0.5);
});

test("rotate snaps at four degrees and follows the pointer just outside that window", () => {
  const pivot = { x: 0, z: 0 }, end = { x: 1, z: 0 };
  const pointer = (degrees) => ({ x: 1, z: Math.tan(degrees * Math.PI / 180) });
  assert.deepEqual(gripRotate(pivot, end, pointer(4)), end);
  const free = pointer(4.5), rotated = gripRotate(pivot, end, free);
  assert.ok(Math.abs(rotated.z / rotated.x - free.z) < 1e-9);
});

test("move preserves a fractional grid and uses unit increments when the grid is zero", () => {
  const a = { x: 0, z: 3 }, b = { x: 2, z: 3 }, grab = { x: 0, z: 3 };
  assert.deepEqual(gripMove(a, b, grab, { x: 0.7, z: 4.2 }, 0.5), {
    a: { x: 0.5, z: 4 }, b: { x: 2.5, z: 4 },
  });
  assert.deepEqual(gripMove(a, b, grab, { x: 1.4, z: 3 }, 0), {
    a: { x: 1, z: 3 }, b: { x: 3, z: 3 },
  });
});
