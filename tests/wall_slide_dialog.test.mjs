import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const text = await readFile(new URL("../js/ui/wall_slide_dialog.js", import.meta.url), "utf8");
const source = sourceFunctionText(text, "offerWallSlide").replace(/^export /, "");

// Everything before the window: which edits it takes, and which end it offers.
// The window waits for the field to end, so it is only queued here.
function offer({ asked = null, degree = [2, 2], blocked = [], moved = [{ id: 1 }], curve = null, held = "", said = [] } = {}) {
  const wall = { id: 1, a: 0, b: 1 }, tried = [];
  const run = new Function("S", "wallById", "canEditPlan", "wallGeom", "nodeDegree", "planWallEdit", "queueMicrotask", "t", "heldWallNames", "flash", "fillProps", source + ";return offerWallSlide(1,450);");
  const plan = (_, { slide }) => {
    tried.push(slide.end ?? "either");
    const ok = slide.end ? !blocked.includes(slide.end) : blocked.length < 2;
    return { ok, moved };
  };
  let windows = 0;
  const took = run({ wallEditEnd: asked }, () => wall, () => true, () => ({ curve }), i => degree[i], plan,
    () => windows++, k => k, () => held, text => said.push(text), () => {});
  assert.equal(windows, took && !said.length ? 1 : 0);
  return { took, tried };
}

test("a wall with a loose end is resized directly; a joined one shows what moves", () => {
  assert.equal(offer({ degree: [1, 2] }).took, false);
  assert.equal(offer({ degree: [1, 2], asked: "b" }).took, true, "the picked end is the joined one");
  assert.equal(offer().took, true);
  for (const plain of [{ asked: "mid" }, { curve: {} }, { moved: [] }]) assert.equal(offer(plain).took, false);
});
test("the picked end is tried first, then the other; when neither can move the plain edit explains", () => {
  assert.deepEqual(offer({ asked: "b" }), { took: true, tried: ["b"] });
  assert.deepEqual(offer({ asked: "b", blocked: ["b"] }), { took: true, tried: ["b", "either"] });
  assert.equal(offer({ blocked: ["a", "b"] }).took, false);
  const said = [];
  assert.equal(offer({ blocked: ["a", "b"], held: "W3", said }).took, true, "a named hold is explained here");
  assert.deepEqual(said, ["wdg_held"]);
});
test("a wall that moves without turning is told apart from one that stretches", async () => {
  const { wallShift } = await import("../js/wall_map.js");
  const before = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }];
  const after = [{ x: -60, z: 0 }, before[1], before[2], { x: -60, z: 300 }];
  assert.deepEqual(wallShift({ a: 3, b: 0 }, before, after), { x: -60, z: 0 });
  for (const [a, b] of [[0, 1], [2, 3], [1, 2]]) assert.equal(wallShift({ a, b }, before, after), null);
});
