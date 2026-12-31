import test from "node:test";
import assert from "node:assert/strict";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { adoptCopy, layoutSource, sourceAt } from "../js/core/layout_copies.js";
import { mirrorProjectionPart, partBounds, resetClonedPartIdentity } from "../js/modeler_part_geometry.js";

test("switching Keep original off on a mirror removes the drawn original, and on again brings it back", () => {
  const seed = { id: "a", featureId: "f1", kind: "box", name: "Box", x0: 1, x1: 3, y0: 0, y1: 1, z0: 0, z1: 1 };
  const feature = { id: "m", type: "mirror", inputs: ["f1"], params: { scope: "body", keepOriginal: true }, references: { references: ["plane:right"] } };
  const def = { features: [{ id: "f1", type: "box" }, feature], parts: [seed] };
  const noop = () => {}, E = { def, sel: seed };
  const bindings = { E, adoptCopy, layoutSource, sourceAt, clearPatternMerges: () => {}, fuseMirroredCopy: () => {}, mirrorProjectionPart, resetClonedPartIdentity, cloneData: structuredClone,
    cutTargetFeatureId: part => part.derivedFeatureId || part.featureId, transitionExtrudeProjection: () => [],
    markLiveDirtyPart: noop, FINISH_AMOUNT_KEY: {} };
  const sync = new Function(...Object.keys(bindings),
    sourceFunctionText(modelerSource(), "syncProjectionFromFeature") + ";return syncProjectionFromFeature;")(...Object.values(bindings));
  const drawn = () => def.parts.map(part => [partBounds(part).x0, partBounds(part).x1]).sort((a, b) => a[0] - b[0]);

  sync(feature);
  assert.deepEqual(drawn(), [[-3, -1], [1, 3]]);
  const copy = def.parts.find(part => part.derivedFeatureId === "m");

  feature.params.keepOriginal = false;
  sync(feature);
  assert.deepEqual(drawn(), [[-3, -1]]);
  assert.equal(E.sel, copy);

  feature.params.keepOriginal = true;
  sync(feature);
  assert.deepEqual(drawn(), [[-3, -1], [1, 3]]);
  assert.equal(def.parts.find(part => !part.derivedFeatureId).featureId, "f1");
});
