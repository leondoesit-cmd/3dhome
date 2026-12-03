import test from "node:test";
import assert from "node:assert/strict";
import { regenerateFeatures } from "../js/cad_feature_tree.js";
import { disposeBrep, extractBrepTopology, loadCadKernel, makeBrepPrimitive } from "../js/cad_kernel.js";

test("an aborted rebuild deletes its new native bodies and leaves borrowed bodies intact", async () => {
  const oc = await loadCadKernel();
  const borrowed = await makeBrepPrimitive({ type: "box", w: 4, h: 4, d: 4 });
  extractBrepTopology(borrowed, { ownerFeatureId: "a" });
  const makers = oc.BRepPrimAPI_MakeBox_3.prototype;
  const makeShape = makers.Shape;
  const nativeBodies = [];
  makers.Shape = function () {
    const shape = makeShape.call(this);
    nativeBodies.push(shape);
    return shape;
  };
  try {
    for (const useCache of [false, true]) {
      nativeBodies.length = 0;
      const controller = new AbortController(), visited = [];
      const features = ["a", "b", "c"].map((id) => ({ id, type: "box", inputs: [], params: { w: 4, h: 4, d: 4 } }));
      await assert.rejects(regenerateFeatures({ features }, {
        cachedResults: useCache ? new Map([["a", borrowed]]) : undefined,
        signal: controller.signal,
        onProgress({ featureId }) {
          visited.push(featureId);
          if (featureId === "b") controller.abort();
        },
      }), { name: "AbortError" });
      assert.deepEqual(visited, ["a", "b"]);
      assert.equal(nativeBodies.length, useCache ? 1 : 2);
      assert.ok(nativeBodies.every((shape) => shape.isDeleted()), "no newly built native handle survives");
      assert.equal(borrowed.shape.isDeleted(), false, "the cached solid remains usable");
      assert.ok(borrowed.subshapes.size > 0 && [...borrowed.subshapes.values()].every(({ shape }) => !shape.isDeleted()));
    }
  } finally {
    delete makers.Shape;
    nativeBodies.forEach((shape) => { if (!shape.isDeleted()) shape.delete(); });
    disposeBrep(borrowed);
  }
});
