// Move Body arrows in the real editor: dragging the X arrow moves the preview
// mesh by its transform with no CAD worker message during the drag, and the
// release writes one form value.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("Move Body arrows move the preview without a rebuild per pointer move", chrome ? { timeout: 200000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async () => {
      const { createPartDocument, recordSketchInHistory } = await import("/js/core/parametric_document.js");
      const { openModeler, openParametricFeature, E } = await import("/js/modeler.js");
      const g = await import("/js/modeler/guide_ops.js");
      const { setMode } = await import("/js/modeler/library_io.js");
      const { THREE } = await import("/js/three_lazy.js");
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const doc = createPartDocument({ name: "move", metadata: { authoringSystem: "parametric-v1" } });
      const c = [[0, 0], [4, 0], [4, 3], [0, 3]];
      recordSketchInHistory(doc, { id: "profile", plane: "top", points: c.map(([x, y], i) => ({ id: i + 1, x, y })),
        entities: c.map((_, i) => ({ id: 10 + i, type: "line", a: i + 1, b: (i + 1) % 4 + 1 })), constraints: [] });
      doc.activeSketch = "profile";
      openModeler(null, doc, null);
      E.authoring.sketchSelection = ["profile"];
      await g.runFeature("extrude", { depth: "2" });
      await g.waitForModel();
      setMode("3d");
      E.sel = E.def.parts[0];
      openParametricFeature("moveBody");
      let pose = null;
      for (let i = 0; i < 100 && !pose; i++) { await wait(100); E.pv.render(); pose = E._instant3dPose; }
      const r = { pose: pose && pose.type, key: pose && pose.key };
      if (!pose) return r;
      // find the X arrow's screen position
      const view = E.pv, rect = view.rr.domElement.getBoundingClientRect();
      view.cam.updateMatrixWorld();
      const at = (p) => { const v = new THREE.Vector3(p.x, p.y, p.z).project(view.cam); return { x: rect.left + (v.x * .5 + .5) * rect.width, y: rect.top + (-v.y * .5 + .5) * rect.height }; };
      const vi = await import("/js/modeler/viewport_input.js");
      let xPose = null, grab = null;
      for (const t of [0.9, 0.8, 0.7, 0.6, 0.5]) {
        const o = pose.origin, p = at({ x: o.x + (pose.length || 12) * t, y: o.y, z: o.z });
        const hit = vi.hitInstant3d({ clientX: p.x, clientY: p.y }, view);
        if (hit && hit.key === "dx") { xPose = hit; grab = p; break; }
      }
      r.xFound = !!xPose;
      if (!xPose) return r;
      const tip = at({ x: xPose.origin.x + 1, y: xPose.origin.y, z: xPose.origin.z });
      const ux = tip.x - grab.x, uy = tip.y - grab.y, n = Math.hypot(ux, uy) || 1;
      // count CAD worker messages during the drag
      let posted = 0;
      const original = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (...args) { posted++; return original.apply(this, args); };
      const part = E.authoring.previewParts.find(p => p.id === "preview:moveBody");
      const root = view.liveGrp.children.find(ch => ch.userData.cadPartRoot === part.id);
      const before = root ? root.position.x : null;
      const fire = (type, x, y) => (type === "pointerdown" ? view.rr.domElement : window).dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 1, isPrimary: true, pointerType: "mouse" }));
      fire("pointerdown", grab.x, grab.y);
      for (let i = 1; i <= 10; i++) { fire("pointermove", grab.x + ux / n * i * 8, grab.y + uy / n * i * 8); await wait(16); }
      r.postedDuringDrag = posted;
      r.moved = root ? root.position.x - before : null;
      const input = document.querySelector('#mdQuickSettings input[data-parameter="dx"]');
      r.formBeforeRelease = input ? input.value : null;
      Worker.prototype.postMessage = original;
      fire("pointerup", grab.x + ux / n * 80, grab.y + uy / n * 80);
      await wait(200);
      r.formAfterRelease = input ? input.value : null;
      r.paramDx = E.authoring.featurePreviewState && E.authoring.featurePreviewState.params.dx;
      return r;
    });
    console.log(JSON.stringify(out));
    assert.equal(out.pose, "moveBody", JSON.stringify(out));
    assert.equal(out.xFound, true, "the X arrow can be grabbed");
    assert.equal(out.postedDuringDrag, 0, "no CAD worker message while dragging");
    assert.ok(out.moved > 0.1, "the preview mesh moved along X: " + out.moved);
    assert.ok(Number(out.paramDx) > 0.1, "release wrote dx: " + out.paramDx);
  } finally { await page.close(); }
});
