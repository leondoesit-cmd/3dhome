/* A distance by a selected piece slides just past the rotate handle and stays
   near what it measures (js/plan2d/constraints.js placePlanLabel). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const source = readFileSync(new URL("../js/plan2d/constraints.js", import.meta.url), "utf8");
const place = new Function("planLabelBoxes", "planLabelFree", sourceFunctionText(source, "placePlanLabel") + "\nreturn placePlanLabel;")([], () => true);
const piece = { x: 224, y: 349, w: 30, h: 14 }, handle = { x: 224, y: 316, w: 18, h: 18 };

test("the number leaves the handle by the shortest way", () => {
  const before = place(241, 318, 52, 20, [], piece), after = place(241, 318, 52, 20, [], { ...piece, handle });
  assert.ok(Math.abs(before.x - handle.x) < 35, "it did cover the handle");
  assert.ok(Math.abs(after.x - handle.x) >= 35);
  assert.ok(Math.abs(after.x - before.x) < 40 && after.y === before.y, "and stays close");
});

test("a number elsewhere does not move", () => {
  const far = place(120, 349, 52, 20, [], piece);
  assert.deepEqual(place(120, 349, 52, 20, [], { ...piece, handle }), far);
});
