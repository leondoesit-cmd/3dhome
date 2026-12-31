import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { S, uid, startReplacementIds, usePlanIds, canEditPlan, validateDraftTargets, cancelDraftGestures } from "../js/state.js";
import { convertCadToWalls } from "../js/cad_to_walls.js";
import { protectedOpening } from "../js/wall_protection.js";
import { READ_ONLY_ACTIONS } from "../js/ui/action_metadata.js";

const noop = () => {};
function load(path, name, scope) {
  const source = readFileSync(new URL("../js/" + path + ".js", import.meta.url), "utf8");
  const fn = sourceFunctionText(source, name);
  return Function(...Object.keys(scope), "return (" + fn + ")")(...Object.values(scope));
}

test("room scan uses the guest's own ids even after another guest reserves a block", () => {
  const convert = load("ui_room_scan", "convertPreview", { S, convertCadToWalls, uid });
  S.idc = 16777258;
  usePlanIds(42, "scan");
  try {
    const cad = { lines: [{ a: { x: 0, z: 0 }, b: { x: 300, z: 0 } }] };
    const graph = convert({ cad }, uid);
    assert.equal(graph.walls[0].id, 42);
    startReplacementIds();
    assert.equal(uid(), 43);
    assert.equal(S.idc, 16777258);
  } finally {
    usePlanIds(null);
  }
});

test("a pending wall follows its corner through a remote reorder and loses a deleted corner", () => {
  S.nodes = [{ vid: "v100", x: 120 }, { vid: "v200", x: 230 }];
  S.drawing = true;
  S.drawStart = S.drawFrom = 0;
  S.nodes = [{ vid: "v500", x: 500 }, S.nodes[1], { ...S.nodes[0] }];
  assert.equal(S.nodes[S.drawFrom].x, 120);
  assert.equal(S.drawStart, 2);
  S.nodes.pop();
  assert.equal(S.drawFrom, null);
  let message = false;
  assert.equal(validateDraftTargets(() => { message = true; }), false);
  assert.ok(message);
  assert.equal(S.drawing, false);
  cancelDraftGestures();
});

test("pending corner pairs and arcs follow replaced nodes and cancel on removal", () => {
  S.nodes = [{ vid: "v1" }, { vid: "v2" }];
  S.sel = { kind: "nodes", refs: [1, 0] };
  S.conPick = { kind: "symmetric", nodes: [1, 0] };
  S.nodes = [{ ...S.nodes[1] }, { ...S.nodes[0] }];
  assert.deepEqual(S.sel.refs, [0, 1]);
  assert.deepEqual(S.conPick.nodes, [0, 1]);
  S.nodes.pop();
  assert.equal(validateDraftTargets(noop), false);
  assert.equal(S.sel, null);
  assert.equal(S.conPick, null);
  S.arcDraft = { startNode: 0, through: null };
  S.nodes.unshift({ vid: "v3" });
  assert.equal(S.arcDraft.startNode, 1);
  S.nodes.pop();
  assert.equal(validateDraftTargets(noop), false);
  assert.equal(S.arcDraft, null);
});

test("3D inspection is idle and an opening drag blocks remote edits until release", () => {
  const scope = { S, canEditPlan, protectedOpening, canDrag: () => true, wallById: () => ({}),
    select: noop, render2D: noop, beginHistory: noop, cancelPending: noop, fillProps: noop };
  const edit = name => load("interaction/view3d_edit", name, scope);
  const opening = { id: 8, wall: 2 };
  edit("select3DTarget")({ kind: "opening", ref: opening });
  const idle = S.action;
  edit("begin3DOpeningDrag")(opening);
  const dragging = S.action;
  edit("end3DOpeningDrag")();
  assert.deepEqual([idle, dragging, S.action], [null, "opening", null]);
});

test("remote refresh batches visible panels and defers the focused inspector", async () => {
  const schedulePanelRefresh = load("ui/remote_refresh", "schedulePanelRefresh", {});
  const calls = [], frames = [];
  const field = new EventTarget();
  const doc = { activeElement: field, getElementById: id => ({
    getClientRects: () => id === "mepPanel" ? [] : [{}],
    contains: el => id === "right-inspector" && el === field,
  }) };
  const panels = Object.fromEntries(["tree", "right-inspector", "floor-tabs", "mepPanel", "costTotal"]
    .map(id => [id, () => calls.push(id)]));
  const refresh = schedulePanelRefresh(doc, cb => frames.push(cb), panels);
  refresh([{ kind: "floor" }]);
  refresh([{ kind: "item" }]);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(calls, ["tree", "floor-tabs", "costTotal"]);
  doc.activeElement = null;
  field.dispatchEvent(new Event("blur"));
  frames.shift()();
  assert.equal(calls.at(-1), "right-inspector");
  assert.equal(calls.length, 4);
});

test("a joining visitor can pan even with a wall draft armed", () => {
  const plan = { classList: { add: noop } };
  const down = load("interaction/pointer_down", "pointerDown", {
    S, plan, canEditPlan, startPlanPress: () => ({ ox: 12, oy: 23 }), interactionLocals: {},
  });
  S.joiningPlan = true;
  S.tool = "wall";
  try {
    down({ button: 1, preventDefault: noop });
    assert.equal(S.navigation, "pan");
    assert.equal(S.action, null);
    assert.equal(S.panStart.px, 12);
    assert.equal(S.panStart.py, 23);
  } finally {
    S.joiningPlan = false;
    S.tool = "select";
    cancelDraftGestures();
  }
});

test("joining and view-only visitors can change language but cannot add a storey", () => {
  const add = load("planner_chrome", "addFloorFromUI", { canEditPlan, S,
    ensureFloors: () => assert.fail("visitor reached floor creation") });
  for (const key of ["joiningPlan", "sharedViewOnly"]) {
    S[key] = true;
    try { add(); } finally { S[key] = false; }
  }
  assert.ok(READ_ONLY_ACTIONS.includes("lang"));
  assert.ok(!READ_ONLY_ACTIONS.includes("addFloor"));
});
