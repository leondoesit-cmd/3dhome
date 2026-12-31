import test from "node:test";
import assert from "node:assert/strict";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
const angleMark = new Function(sourceFunctionText(moduleSource("js/plan2d.js"), "angleMark").replace(/^export /, "") + ";return angleMark;")();
test("a number stays on a long wall, and on a short one only when it is needed", () => {
  assert.deepEqual(angleMark(26, 200, false), { radius: 26, labelled: true });
  assert.deepEqual(angleMark(26, 30, true), { radius: 26, labelled: true });
  const quiet = angleMark(26, 30, false);
  assert.equal(quiet.labelled, false);
  assert.ok(quiet.radius <= 15, "the arc stays within the short wall");
});
