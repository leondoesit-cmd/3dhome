// check_parameters in the real editor: a 4 x 3 rectangle extruded 2 measures
// 24 cm³; trying depth 5 on a copy reports 60 cm³ and a 5 cm tall box, checks
// the caller's expectations, and leaves the open document exactly as it was.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("check_parameters measures a change on a copy and leaves the document alone", chrome ? { timeout: 200000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.evalWithTimeout(150000, async () => { // two exact rebuilds
      const { createPartDocument, recordSketchInHistory } = await import("/js/core/parametric_document.js");
      const { openModeler, E } = await import("/js/modeler.js");
      const g = await import("/js/modeler/guide_ops.js");
      const { checkFeatureParameters } = await import("/js/modeler/agent_check_parameters.js");
      const doc = createPartDocument({ name: "dry", metadata: { authoringSystem: "parametric-v1" } });
      const c = [[0, 0], [4, 0], [4, 3], [0, 3]];
      recordSketchInHistory(doc, { id: "profile", plane: "top", points: c.map(([x, y], i) => ({ id: i + 1, x, y })),
        entities: c.map((_, i) => ({ id: 10 + i, type: "line", a: i + 1, b: (i + 1) % 4 + 1 })), constraints: [] });
      doc.activeSketch = "profile";
      openModeler(null, doc, null);
      E.authoring.sketchSelection = ["profile"];
      await g.runFeature("extrude", { depth: "2" });
      await g.waitForModel();
      const extrude = E.def.features.find(f => f.type === "extrude");
      const snapshot = JSON.stringify(E.def.features), historyLength = (E.def.history || []).length;
      const ok = await checkFeatureParameters({ feature: extrude.name || extrude.id, params: { depth: 5 }, expect: { volume: 60, bodies: 1, size: { y: { min: 4.9, max: 5.1 } } } });
      const bad = await checkFeatureParameters({ feature: extrude.id, params: { depht: 5 } });
      const missing = await checkFeatureParameters({ feature: "nope", params: { depth: 5 } });
      return { ok, bad: bad.reason, issues: bad.issues, missing: missing.reason, listed: (missing.features || []).length,
        unchanged: JSON.stringify(E.def.features) === snapshot, historySame: (E.def.history || []).length === historyLength,
        depthNow: E.def.features.find(f => f.type === "extrude").params.depth };
    });
    console.log(JSON.stringify(out));
    assert.equal(out.ok.ok, true, JSON.stringify(out.ok));
    assert.ok(Math.abs(out.ok.before.volume - 24) < 1e-6, "before: " + out.ok.before.volume);
    assert.ok(Math.abs(out.ok.after.volume - 60) < 1e-6, "after: " + out.ok.after.volume);
    assert.equal(out.ok.allExpectationsHold, true, JSON.stringify(out.ok.checks));
    assert.equal(out.bad, "INVALID_PARAMS");
    assert.equal(out.missing, "FEATURE_NOT_FOUND");
    assert.ok(out.listed >= 1, "and the features it can try are listed");
    assert.equal(out.unchanged, true, "the open document is untouched");
    assert.equal(out.historySame, true);
    assert.equal(out.depthNow, 2);
  } finally { await page.close(); }
});
