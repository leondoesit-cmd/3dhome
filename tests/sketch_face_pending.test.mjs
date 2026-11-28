import test from "node:test";
import assert from "node:assert/strict";
import { createTopologyReference } from "../js/core/topology.js";
import { createFeatureDefinition, createPartDocument, recordSketchInHistory } from "../js/core/parametric_document.js";
import { compileKernelFeatureTree } from "../js/core/kernel_feature_adapter.js";
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { shapeMassProperties } from "../js/cad_kernel.js";
import { topologyReferenceFromEntry } from "../js/modeler_pick_geometry.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { sketchFacePendingFixture } from "./helpers/sketch_face_pending_fixture.mjs";

test("the pending-pick fixture cuts a blind pocket into the front cap", async () => {
  const { bossSketch, bossDepth, pocketSketch, pocketParams } = structuredClone(sketchFacePendingFixture);
  const document = createPartDocument({ metadata: { authoringSystem: "parametric-v1" } });
  recordSketchInHistory(document, bossSketch);
  const boss = createFeatureDefinition(document, "extrude", { id: "boss", references: { sketches: [bossSketch.id] },
    params: { sketchId: bossSketch.id, profileEntityIds: bossSketch.entities.map(entity => entity.id), depth: bossDepth } });
  recordSketchInHistory(document, pocketSketch);
  const cut = createFeatureDefinition(document, "extrudeCut", { id: "pocket", inputs: [boss.id],
    references: { sketches: [pocketSketch.id], features: [boss.id] }, params: pocketParams });
  const compiled = compileKernelFeatureTree(document);
  assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
  const tool = compiled.features.find(feature => feature.id === cut.id + ":tool");
  assert.deepEqual([tool.params.axis, tool.params.from, tool.params.to], ["z", 2, 1]);
  const run = await regenerateFeatures({ ...compiled.document, features: compiled.features });
  try {
    assert.equal(run.ok, true, JSON.stringify(run.issues));
    assert.ok(Math.abs((await shapeMassProperties(run.results.get(boss.id))).volume - 24) < 1e-7);
    assert.ok(Math.abs((await shapeMassProperties(run.results.get(cut.id))).volume - 23.64) < 1e-7);
  } finally {
    releaseRegeneration(run);
  }
});

test("both raw and typed pending face picks attach to the displayed body head", () => {
  const oldPart = { id: "other", featureId: "box" };
  const part = { id: "body", featureId: "box" };
  const E = { def: { parts: [oldPart, part] }, brepRun: { results: new Map() } };
  const deps = {
    E, isCanonicalAuthoring: () => true, cutTargetFeatureId: p => p === part ? "pocket" : "other-stage",
    cloneData: structuredClone, topologyReferenceFromEntry, faceFrameOrigin: d => d.origin,
    frameFromPlane: (origin, normal) => ({ origin, normal }),
  };
  const attach = new Function(...Object.keys(deps), `${sourceFunctionText(modelerSource(), "faceSketchAttachment")}\nreturn faceSketchAttachment;`)(...Object.values(deps));
  const descriptor = { surface: "plane", origin: { x: 0, y: 0, z: 2 }, normal: { x: 0, y: 0, z: 1 } };
  const typed = { ...createTopologyReference("box", "face", "box:face:front", descriptor), partId: part.id };
  const raw = { ...typed };
  delete raw.type;
  for (const reference of [typed, raw]) {
    const { support } = attach(reference, false);
    assert.equal(support.ownerFeatureId, "pocket");
    assert.equal(support.type, "topology-reference");
    assert.equal(support.persistentId, reference.persistentId);
    assert.equal(reference.ownerFeatureId, "box");
  }
});
