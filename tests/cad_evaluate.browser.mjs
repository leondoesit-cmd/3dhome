import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";
import { createFeatureDefinition, createPartDocument } from "../js/core/parametric_document.js";

test("Evaluate cards run in the worker, cancel, go stale, import a mesh and undo it",
  await findChrome() ? { timeout: 240000 } : { skip: "Chrome unavailable" }, async () => {
    const doc = createPartDocument({ name: "Plate", units: { length: "mm" }, metadata: { authoringSystem: "parametric-v1" } });
    createFeatureDefinition(doc, "box", { id: "base", name: "Base", params: { x: 0, y: 0, z: 0, w: 6, h: 0.5, d: 4 } });
    doc.parts = [{ id: "p", featureId: "base", name: "Base", kind: "box", x0: 0, x1: 6, y0: 0, y1: 0.5, z0: 0, z1: 4 }];
    const page = await openPage({ width: 1400, height: 960, lang: "en" });
    const card = () => page.eval(() => document.querySelector("#mdEvalBody").textContent);
    const run = (id, label = "Run") => page.eval((id, label) => { if (id) window.__modelerRunCommand(id); [...document.querySelectorAll("#mdEvalActions button")].find((button) => button.textContent.includes(label)).click(); }, id, label);
    try {
      await page.waitForBoot();
      await page.eval(async (part) => (await import("/js/modeler.js")).openModeler(null, part, null), doc);
      await run("thickness");
      await page.waitUntil(() => !!document.querySelector(".md-evaluate-ramp"), { what: "the thickness legend", ms: 90000 });
      assert.match(await card(), /Thinnest5 mm/);
      await run(null); await page.eval(() => document.querySelector(".md-evaluate-status button").click());
      await page.waitUntil(() => document.querySelector(".md-evaluate-status").textContent === "Cancelled", { what: "the cancel" });
      await run("sectionprops");
      await page.waitUntil(() => /Area2400 mm²/.test(document.querySelector("#mdEvalBody").textContent), { what: "the section area", ms: 90000 });
      const stale = await page.eval(async () => {
        const { E, refreshAll } = await import("/js/modeler.js"), { pushUndo } = await import("/js/modeler/document_history.js");
        pushUndo("edit"); E.def.name = "Changed"; refreshAll();
        return [document.querySelector(".md-evaluate-status").textContent, document.querySelector(".md-evaluate-result").childElementCount];
      });
      assert.match(stale[0], /model changed/); assert.equal(stale[1], 0);
      await run(null);
      await page.waitUntil(() => /Area2400 mm²/.test(document.querySelector("#mdEvalBody").textContent), { what: "the second section", ms: 90000 });
      const tracked = await page.eval(async () => {
        const { E, refreshAll } = await import("/js/modeler.js"), result = document.querySelector(".md-evaluate-result");
        refreshAll(); const kept = result.childElementCount > 0;
        E.trackedRevision = (E.trackedRevision || 0) + 1; refreshAll();
        return [kept, result.childElementCount];
      });
      assert.deepEqual(tracked, [true, 0], "a refresh keeps the result, a linked part update from another tab removes it");
      await page.eval(async () => {
        const facet = (points) => "facet normal 0 0 0\nouter loop\n" + points.map((p) => "vertex " + p + "\n").join("") + "endloop\nendfacet\n", p = ["0 0 0", "30 0 0", "0 30 0", "0 0 30"];
        const text = "solid t\n" + [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]].map((t) => facet(t.map((i) => p[i]))).join("") + "endsolid t\n";
        await (await import("/js/modeler/reference_mesh_ui.js")).openMeshImport(new File([text], "Corner.stl"));
      });
      await page.waitUntil(() => /30 mm × 30 mm × 30 mm/.test(document.querySelector("#mdEvalBody").textContent), { what: "the import card" });
      await run(null, "Add to model");
      const meshes = () => page.eval(async () => ((await import("/js/modeler.js")).E.def.referenceMeshes || []).map((mesh) => [mesh.name, mesh.triangleCount, mesh.closed, mesh.meshPayload.data.storage]));
      await page.waitUntil(() => document.querySelector("#mdEvalTitle").textContent === "Reference meshes", { what: "the mesh list" });
      assert.deepEqual(await meshes(), [["Corner", 4, true, "indexeddb"]]);
      await page.eval(async () => (await import("/js/modeler/document_history.js")).doUndo());
      assert.deepEqual(await meshes(), []);
      assert.equal(await page.eval(async () => document.querySelector("#mdEvalCard").hidden && (await import("/js/modeler.js")).E.evaluateTool), null);
      const left = await page.eval(async () => {
        window.__modelerRunCommand("sectionprops");
        const open = !document.querySelector("#mdEvalCard").hidden;
        (await import("/js/modeler/library_io.js")).setMode("drawing");
        return [open, document.querySelector("#mdEvalCard").hidden, (await import("/js/modeler.js")).E.evaluateTool];
      });
      assert.deepEqual(left, [true, true, null], "a card that reads the 3D model closes when the sheet takes the screen");
      const prompt = await page.eval(async () => {
        const { setMode } = await import("/js/modeler/library_io.js");
        setMode("3d"); window.__modelerRunCommand("newsketch"); // a part with a solid asks for a face
        const asked = !document.querySelector("#mdFacePrompt").hidden;
        setMode("drawing");
        return [asked, document.querySelector("#mdFacePrompt").hidden];
      });
      assert.deepEqual(prompt, [true, true], "the face prompt does not follow onto the drawing sheet");
    } finally { await page.close(); }
  });
