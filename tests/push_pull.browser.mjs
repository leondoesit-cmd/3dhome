// Push/Pull end to end: one flat face picked, the command sketches on it,
// copies its outline, finishes the sketch and opens Extrude with the arrow
// live; a sideways drag off the arrow snaps the depth to the step shown.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("Push/Pull opens Extrude on a face's outline, and the arrow drag snaps by the step ladder", chrome ? { timeout: 240000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async () => {
      const { openModeler, E } = await import("/js/modeler.js");
      const { setMode } = await import("/js/modeler/library_io.js");
      const { topologyEntriesForPart } = await import("/js/modeler/library_store.js");
      const { showContextMenu } = await import("/js/modeler/command_manager.js");
      const wait = ms => new Promise(r => setTimeout(r, ms));
      // a history-built body, as a real document has: a 4 x 3 rectangle extruded 2
      const { createPartDocument, recordSketchInHistory } = await import("/js/core/parametric_document.js");
      const doc = createPartDocument({ name: "Push pull", metadata: { authoringSystem: "parametric-v1" } });
      const corners = [[0, 0], [4, 0], [4, 3], [0, 3]];
      recordSketchInHistory(doc, { id: "profile", plane: "front", points: corners.map(([x, y], i) => ({ id: i + 1, x, y })),
        entities: corners.map((_, i) => ({ id: 10 + i, type: "line", a: i + 1, b: (i + 1) % 4 + 1 })), constraints: [] });
      doc.activeSketch = "profile";
      openModeler(null, doc, null);
      E.authoring.sketchSelection = ["profile"];
      document.querySelector('#modeler [data-command="extrude"]').click();
      document.getElementById("mdAcceptCommand").click();
      setMode("3d");
      let top = null;
      const caps = part => topologyEntriesForPart(part).filter(e => e.kind === "face" && e.descriptor && e.descriptor.surface === "plane" && e.descriptor.normal);
      for (let i = 0; i < 300 && !top; i++) {
        await wait(100);
        const part = E.def && E.def.parts && E.def.parts[0];
        const faces = part && !part.exactPending ? caps(part) : [];
        // the far cap: the face whose normal is the sketch plane's, pointing away from it
        top = faces.find(e => e.descriptor.normal.z > 0.9) || faces.find(e => e.descriptor.normal.y > 0.9) || null;
      }
      const r = { top: !!top, errBefore: ((E.coreRun && E.coreRun.issues) || []).filter(i => i.severity === "error").map(i => i.code) };
      if (!top) return r;
      E.topologySelection = [top];
      E.sel = E.def.parts[0];
      showContextMenu(200, 300, E.pv);
      const menu = document.getElementById("mdContextMenu");
      const pushPull = [...menu.querySelectorAll("button")].find(button => button.textContent.trim() === "Push/Pull");
      r.contextMenu = !menu.hidden && !!pushPull;
      pushPull?.click();
      for (let i = 0; i < 200 && !(E.authoring && E.authoring.featureType === "extrude" && E._instant3dPose); i++) await wait(100);
      r.featureType = E.authoring && E.authoring.featureType;
      r.phase = E.authoring && E.authoring.phase;
      const sketch = E.def.sketches.find(s => s.id === E.authoring.sketchId);
      r.lines = sketch ? sketch.entities.filter(e => e.type === "line").length : 0;
      r.copies = sketch && sketch.boundaryCopies ? sketch.boundaryCopies.length : 0;
      const pose = E._instant3dPose;
      r.pose = pose && pose.key;
      if (!pose) return r;
      // drag the arrow: start on it, travel along it and 50 px to its right
      const view = E.pv, cam = view.cam, rect = view.rr.domElement.getBoundingClientRect();
      const { THREE } = await import("/js/three_lazy.js");
      cam.updateMatrixWorld();
      const len = (pose.hitLength || pose.length || 8) * 0.6;
      const a = new THREE.Vector3(pose.origin.x, pose.origin.y, pose.origin.z);
      const tip = a.clone().add(new THREE.Vector3(pose.direction.x, pose.direction.y, pose.direction.z).normalize().multiplyScalar(len));
      const toScreen = v => { const p = v.clone().project(cam); return { x: rect.left + (p.x * 0.5 + 0.5) * rect.width, y: rect.top + (-p.y * 0.5 + 0.5) * rect.height }; };
      const s0 = toScreen(a), s1 = toScreen(tip);
      const along = { x: s1.x - s0.x, y: s1.y - s0.y }, n = Math.hypot(along.x, along.y) || 1;
      const ux = along.x / n, uy = along.y / n, rx = -uy, ry = ux;
      const fire = (type, x, y) => (type === "pointerdown" ? view.rr.domElement : window).dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 1, isPrimary: true, pointerType: "mouse" }));
      const sx = s1.x, sy = s1.y;
      const vi = await import("/js/modeler/viewport_input.js");
      r.hit = !!vi.hitInstant3d({ clientX: sx, clientY: sy }, view);
      fire("pointerdown", sx, sy);
      fire("pointermove", sx + ux * 157 + rx * 50, sy + uy * 157 + ry * 50);
      await wait(50);
      const label = document.querySelector("#modeler .md-instant3d-step");
      r.label = label && !label.hidden ? label.textContent : null;
      r.unit = (await import("/js/modeler/sketch_workflow.js")).modelLengthUnit();
      r.startDepth = 1;
      r.depth = E.authoring.featurePreviewState.params.depth;
      const input = document.querySelector('#mdQuickSettings input[data-parameter="depth"]');
      r.formDepth = input ? input.value : null;
      fire("pointermove", sx + ux * 37, sy + uy * 37);
      await wait(50);
      r.labelFree = !label || label.hidden;
      fire("pointerup", sx + ux * 37, sy + uy * 37);
      await wait(50);
      r.labelAfter = !label || label.hidden;
      const guide = await import("/js/modeler/guide_ops.js");
      await guide.waitForModel();
      document.getElementById("mdAcceptCommand").click();
      await guide.waitForModel();
      r.extrudes = E.def.features.filter(f => f.type === "extrude").length;
      r.errAfter = ((E.coreRun && E.coreRun.issues) || []).filter(i => i.severity === "error").map(i => i.code);
      return r;
    });
    console.log(JSON.stringify(out));
    assert.equal(out.top, true, "the box has a top face");
    assert.equal(out.contextMenu, true, "the desktop selection context menu opens Push/Pull");
    assert.equal(out.featureType, "extrude", JSON.stringify(out));
    assert.equal(out.phase, "model", "the sketch was finished");
    assert.equal(out.lines, 4, "the face's outline is in the sketch");
    assert.equal(out.copies, 1, "and kept associative");
    assert.equal(out.pose, "depth", "the depth arrow is live");
    assert.equal(out.hit, true, "Push/Pull starts at a depth that keeps the arrow on screen");
    assert.equal(out.formDepth !== null, true);
    assert.ok(out.depth > out.startDepth, "dragging out grew the depth: " + out.depth);
    assert.match(out.label || "", /^1 /, "50 px right of the arrow picks the 1-unit step");
    const toCm = { mm: 0.1, cm: 1, m: 100, in: 2.54, ft: 30.48 }[out.unit];
    const shown = out.depth / toCm;
    assert.ok(Math.abs(shown - Math.round(shown)) < 1e-9, "the depth snapped to a whole " + out.unit + ": " + out.depth);
    assert.equal(out.labelFree, true, "back on the arrow the drag is free again");
    assert.equal(out.labelAfter, true);
    assert.equal(out.extrudes, 2, "OK adds the Push/Pull extrude to the history");
    assert.deepEqual(out.errBefore, []);
    assert.deepEqual(out.errAfter, [], "and the model rebuilds without errors");
  } finally { await page.close(); }
});

test("Push/Pull Cut previews and commits the same shallow blind cut", chrome ? { timeout: 180000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const result = await page.eval(async () => {
      const { openModeler, E } = await import("/js/modeler.js");
      const { createPartDocument, recordSketchInHistory } = await import("/js/core/parametric_document.js");
      const { topologyEntriesForPart } = await import("/js/modeler/library_store.js");
      const { cutTargetFeatureId, extrudePreviewParts } = await import("/js/modeler/feature_create.js");
      const { openPushPull } = await import("/js/modeler/push_pull.js");
      const { checkFeatureParameters } = await import("/js/modeler/agent_check_parameters.js");
      const guide = await import("/js/modeler/guide_ops.js");
      const doc = createPartDocument({ name: "Push Pull Cut", metadata: { authoringSystem: "parametric-v1" } });
      const corners = [[0, 0], [4, 0], [4, 3], [0, 3]];
      recordSketchInHistory(doc, { id: "profile", plane: "front", points: corners.map(([x, y], i) => ({ id: i + 1, x, y })),
        entities: corners.map((_, i) => ({ id: 10 + i, type: "line", a: i + 1, b: (i + 1) % 4 + 1 })), constraints: [] });
      doc.activeSketch = "profile";
      openModeler(null, doc, null);
      E.authoring.sketchSelection = ["profile"];
      await guide.runFeature("extrude", { depth: "2cm" });
      await guide.waitForModel();
      const part = E.def.parts[0], boss = cutTargetFeatureId(part);
      const face = topologyEntriesForPart(part).find(entry => entry.kind === "face" && entry.descriptor?.normal?.z > 0.9);
      if (!face) throw new Error("The body has no front cap");
      E.sel = part;
      E.topologySelection = [face];
      if (!await openPushPull("pushpullcut")) throw new Error("Push/Pull Cut did not open");
      const { type, params } = E.authoring.featurePreviewState;
      const extent = extrudePreviewParts(type, params)[0];
      const preview = { endCondition: params.endCondition, depth: params.depth, span: Math.abs(extent.to - extent.from) };
      document.getElementById("mdAcceptCommand").click();
      await guide.waitForModel();
      const cut = E.def.features.find(feature => feature.type === "extrudeCut");
      if (!cut) throw new Error("The cut did not commit");
      const measured = await checkFeatureParameters({ feature: cut.id, params: {} });
      return { preview, endCondition: cut.params.endCondition, depth: cut.params.depth,
        direction: cut.params.direction, target: cut.inputs[0], boss, volume: measured.after?.volume,
        errors: guide.rebuildErrors().map(issue => issue.code) };
    });
    assert.deepEqual(result.preview, { endCondition: "blind", depth: 1, span: 1 });
    assert.equal(result.endCondition, "blind");
    assert.equal(result.depth, 1);
    assert.equal(result.direction, "reverse");
    assert.equal(result.target, result.boss);
    assert.equal(result.volume, 12);
    assert.deepEqual(result.errors, []);
  } finally { await page.close(); }
});
