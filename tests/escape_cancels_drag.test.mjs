import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const src = sourceFunctionText(moduleSource("js/interaction.js"), "escapePlanDraft");

function sandbox(S, gestureSession) {
  const events = [], calls = [];
  const noop = () => {};
  const ctx = {
    S, interactionLocals: { gestureSession },
    window: { dispatchEvent: e => events.push(e.type) },
    CustomEvent: class { constructor(type) { this.type = type; } },
    dropDragProxy: () => calls.push("dropDragProxy"),
    select: s => calls.push(["select", s]),
    setTool: t => calls.push(["setTool", t]),
    render2D: noop, endConPick: noop, finishDraw: noop, disarmRoomStamp: noop,
    ensureMEP: () => ({}), cancelRoute: noop,
  };
  const fn = runInNewContext("(" + src + ")", ctx);
  return { fn, events, calls };
}

test("Escape during a drag that changed the plan rolls the gesture back", () => {
  const S = { action: "move", tool: "select", sel: { kind: "item", ref: { id: 1 } } };
  const { fn, events, calls } = sandbox(S, { snapshot: true });
  fn();
  assert.deepEqual(events, ["planner-cancel-gesture"]);
  // the rollback owns the selection; Escape does not also deselect
  assert.deepEqual(calls, []);
});

test("Escape with no live edit keeps its old meaning (deselect, back to select)", () => {
  const S = { action: null, tool: "wall", sel: { kind: "item", ref: { id: 1 } } };
  const { fn, events, calls } = sandbox(S, null);
  fn();
  assert.deepEqual(events, []);
  assert.deepEqual(calls[0], "dropDragProxy");
  assert.ok(calls.some(c => Array.isArray(c) && c[0] === "select" && c[1] === null));
});

test("Escape while panning does not cancel anything", () => {
  const S = { action: "pan", tool: "select", sel: null };
  const { fn, events } = sandbox(S, { snapshot: true });
  fn();
  assert.deepEqual(events, []);
});
