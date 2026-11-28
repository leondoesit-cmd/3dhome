// Hover-woken snap points in the real editor: hovering a rectangle's corner
// wakes it; a pointer later held near its column snaps onto it (k "wake")
// with a dotted guide, and a horizontal line keeps its H lock while its end
// lines up with the woken corner.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
import { startDatumSketch } from "./helpers/browser_sketch_workflow.mjs";
const chrome = await findChrome();
test("a hovered corner guides the pointer level or plumb with it", chrome ? { timeout: 180000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    await page.eval(async () => {
      const { openModeler } = await import("/js/modeler.js");
      openModeler(null, null, null);
    });
    await startDatumSketch(page, "plane:top");
    const out = await page.eval(async () => {
      const { E } = await import("/js/modeler.js");
      const g = await import("/js/modeler/guide_ops.js");
      const { snapPt } = await import("/js/modeler/prefs_snap.js");
      g.drawPolyline([[0, 0], [10, 0], [10, 6], [0, 6]]);
      E.osnap = true; E.tool = "wall"; E._suppressInference = false;
      const tol = 4 / E.scl; // half the 8 px capture
      const r = {};
      snapPt({ u: 10 + tol / 3, v: 6 - tol / 3 });            // hover the corner (10, 6)
      r.woken = (E.wokenLive || []).map(p => [p.u, p.v]);
      const far = snapPt({ u: 10 + tol, v: 20 });                // straight above it, off any geometry
      r.far = { u: far.u, v: far.v, k: E._osnap && E._osnap.k, guides: E._osnap && E._osnap.guides && E._osnap.guides.length };
      // a horizontal line from (-5, 20): its end lines up above the corner and stays level
      const level = snapPt({ u: 10 - tol, v: 20 + tol / 4 }, null, { u: -5, v: 20 });
      r.level = { u: level.u, v: level.v, k: E._osnap && E._osnap.k };
      E.pv && E.pv.render && E.pv.render();
      return r;
    });
    console.log(JSON.stringify(out));
    assert.ok(out.woken.some(([u, v]) => u === 10 && v === 6), "hovering the corner woke it: " + JSON.stringify(out.woken));
    assert.equal(out.far.k, "wake");
    assert.equal(out.far.u, 10, "plumb with the woken corner");
    assert.equal(out.far.guides, 1, "with one dotted guide");
    assert.equal(out.level.k, "h", "the horizontal lock is kept");
    assert.equal(out.level.u, 10, "and its end lines up with the corner");
    assert.equal(out.level.v, 20);
  } finally { await page.close(); }
});
