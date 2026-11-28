// A face picked while the exact rebuild is still running (right after OK):
// the sketch on it must store a canonical topology-reference, or the next
// OK fails with missing-sketch-reference (core rebuild ignores a raw pick).
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
import { sketchFacePendingFixture } from "./helpers/sketch_face_pending_fixture.mjs";
const chrome = await findChrome();
test("a sketch on a face picked mid-rebuild extrudes without rebuild errors", chrome ? { timeout: 200000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async ({ bossSketch, bossDepth, pocketSketch, pocketParams }) => {
      const { createFeatureDefinition, createPartDocument, recordSketchInHistory } = await import("/js/core/parametric_document.js");
      const { openModeler, E } = await import("/js/modeler.js");
      const g = await import("/js/modeler/guide_ops.js");
      const se = await import("/js/modeler/sketch_entities.js");
      const { resolveTopologyPick } = await import("/js/modeler/topology_pick.js");
      const { setMode } = await import("/js/modeler/library_io.js");
      const { setView } = await import("/js/modeler/sketch_workflow.js");
      const { THREE } = await import("/js/three_lazy.js");
      const { chooseSketchReference } = await import("/js/modeler/sketch_workflow.js");
      const doc = createPartDocument({ name: "pending", metadata: { authoringSystem: "parametric-v1" } });
      recordSketchInHistory(doc, bossSketch);
      doc.activeSketch = bossSketch.id;
      openModeler(null, doc, null);
      E.authoring.sketchSelection = [bossSketch.id];
      await g.runFeature("extrude", { depth: bossDepth + "cm" });
      await g.waitForModel();
      setMode("3d");
      setView("front");
      await new Promise(r => setTimeout(r, 350));
      const boss = E.def.features.find(f => f.type === "extrude");
      recordSketchInHistory(E.def, pocketSketch);
      const cut = createFeatureDefinition(E.def, "extrudeCut", { id: "pocket", inputs: [boss.id],
        references: { sketches: [pocketSketch.id], features: [boss.id] }, params: pocketParams });
      // Hold the viewport at the previous geometry while the newer history head is pending.
      E.kernelBusy = true;
      const view = E.pv, canvas = view.rr.domElement, rect = canvas.getBoundingClientRect();
      view.cam.updateMatrixWorld();
      const screen = new THREE.Vector3(2, 1.5, 2).project(view.cam);
      const event = { currentTarget: canvas, pointerType: "mouse",
        clientX: rect.left + (screen.x + 1) * rect.width / 2, clientY: rect.top + (1 - screen.y) * rect.height / 2 };
      const { reference: face } = resolveTopologyPick(event, view, { prefer: "face" });
      const pendingAtPick = se.modelRebuildPending(), pickedOwner = face?.ownerFeatureId, pickedType = face?.type;
      if (!face) throw new Error("Expected a viewport face pick");
      E.topologySelection = [face];
      chooseSketchReference(face, "select");
      const sketch = E.def.sketches.find(s => s.id === E.authoring.sketchId);
      const supportType = sketch.support && sketch.support.type;
      const supportOwner = sketch.support?.ownerFeatureId;
      E.kernelBusy = false;
      g.drawPolyline([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]);
      await g.finishSketch();
      await g.runFeature("extrude", { depth: "1" });
      await g.waitForModel();
      return { pendingAtPick, pickedType, pickedOwner, boss: boss.id, pocket: cut.id, supportType, supportOwner,
        extrudes: E.def.features.filter(f => f.type === "extrude").length, errs: g.rebuildErrors().map(i => i.code) };
    }, sketchFacePendingFixture);
    assert.equal(out.pendingAtPick, true, "the face was picked while the rebuild ran: " + JSON.stringify(out));
    assert.equal(out.pickedType, "topology-reference");
    assert.equal(out.pickedOwner, out.boss);
    assert.equal(out.supportType, "topology-reference");
    assert.equal(out.supportOwner, out.pocket);
    assert.equal(out.extrudes, 2);
    assert.deepEqual(out.errs, []);
  } finally { await page.close(); }
});
