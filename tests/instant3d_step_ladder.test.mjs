import test from "node:test";
import assert from "node:assert/strict";
import { applyHandleDrag, dragStepFor, dragStepText, instant3dDisplayValue, sidewaysPixels, snapDragValue, snapInstant3dParameter } from "../js/modeler_instant3d.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

test("sideways offset is signed to the arrow's right-hand side", () => {
  // An arrow pointing up the screen: right of it is +x.
  assert.equal(sidewaysPixels({ x: 0, y: -1 }, 50, 0), 50);
  assert.equal(sidewaysPixels({ x: 0, y: -1 }, -40, 10), -40);
  // Travel along the arrow is not sideways.
  assert.equal(sidewaysPixels({ x: 1, y: 0 }, 80, 0), 0);
  assert.equal(sidewaysPixels({ x: 0, y: 0 }, 80, 30), 0);
});

test("the band near the arrow stays free, as the drag always was", () => {
  assert.equal(dragStepFor(0, "depth", "mm"), null);
  assert.equal(dragStepFor(31, "depth", "mm"), null);
  assert.equal(dragStepFor(-31, "depth", "mm"), null);
});

test("right steps coarser, left finer, and both ends clamp", () => {
  assert.deepEqual([40, 80, 120, 160, 900].map((px) => dragStepFor(px, "depth", "mm")), [1, 2, 5, 10, 10]);
  assert.deepEqual([-40, -80, -120, -900].map((px) => dragStepFor(px, "depth", "mm")), [0.5, 0.2, 0.1, 0.1]);
  assert.deepEqual([40, 160].map((px) => dragStepFor(px, "angle", "mm")), [1, 45]);
  assert.equal(dragStepFor(40, "depth", "m"), 0.01);
});

test("snapping lands on multiples and never on zero for a positive value", () => {
  assert.equal(snapDragValue(12.7, 5), 15);
  assert.equal(snapDragValue(12.34, 0.1), 12.3);
  assert.equal(snapDragValue(0.3, 2), 2);
  assert.equal(snapDragValue(7.3, null), 7.3);
  assert.equal(snapDragValue(-3.2, 1), -3);
});

test("step text names the unit", () => {
  assert.equal(dragStepText(2, "depth", "mm"), "2 mm");
  assert.equal(dragStepText(15, "angle", "mm"), "15°");
  assert.equal(dragStepText(null, "depth", "mm"), "");
});

test("the ladder keeps draft in range, treats signed angles symmetrically, and keeps depths positive", () => {
  assert.equal(snapInstant3dParameter("draft", "angle", 89, 45, "cm"), 45);
  assert.equal(snapInstant3dParameter("draft", "angle", -89, 45, "cm"), -45);
  for (const value of [-0.2, 0.2]) assert.equal(snapInstant3dParameter("draft", "angle", value, 1, "cm"), 0);
  assert.equal(snapInstant3dParameter("extrude", "depth", 0.02, 1, "mm"), 0.1);
});

test("dragging through zero publishes depth and direction in one form update", () => {
  const fields = { depth: { value: "2" }, direction: { value: "forward" } }, updates = [];
  fields.depth.dispatchEvent = () => updates.push({ depth: Number(fields.depth.value), direction: fields.direction.value });
  const deps = {
    instant3dFormControl: key => fields[key], instant3dAuthoringState: () => ({ params: {} }),
    instant3dDisplayValue, modelLengthUnit: () => "cm",
  };
  const sync = new Function(...Object.keys(deps), `${sourceFunctionText(modelerSource(), "syncFeatureFormValue")}\nreturn syncFeatureFormValue;`)(...Object.values(deps));
  const next = applyHandleDrag("extrude", { depth: 2, direction: "forward" }, { x: 0, y: -3, z: 0 });
  sync("depth", next.depth, next.direction);
  assert.deepEqual(updates, [{ depth: 1, direction: "reverse" }]);
});
