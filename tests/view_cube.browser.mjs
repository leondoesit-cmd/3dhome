// The CAD editor's view cube end to end: it appears over the 3D view, follows
// the camera, and a face click turns the camera to that view.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage, findChrome } from "../tools/browser_harness.mjs";
const chrome = await findChrome();
test("the view cube follows the camera and a face click looks at that side", chrome ? { timeout: 180000 } : { skip: "Chrome unavailable" }, async () => {
  const page = await openPage({ width: 1440, height: 1000, lang: "en" });
  try {
    const out = await page.eval(async () => {
      const { openModeler, E } = await import("/js/modeler.js");
      const { setMode } = await import("/js/modeler/library_io.js");
      openModeler(null, { key: "cube_fixture", name: "Cube fixture", parts: [{ id: "p", kind: "box", x0: 0, x1: 4, y0: 0, y1: 3, z0: 0, z1: 2 }] }, null);
      const wait = ms => new Promise(r => setTimeout(r, ms));
      setMode("3d");
      for (let i = 0; i < 100 && !(E.pv && document.querySelector("#modeler .md-view-cube:not([hidden])")); i++) await wait(100);
      const cube = document.querySelector("#modeler .md-view-cube");
      const r = { exists: !!cube, hidden: cube ? cube.hidden : null };
      if (!cube) return r;
      r.faces = [...cube.querySelectorAll('[data-view-face][tabindex="0"]')].map(g => g.getAttribute("data-view-face")).sort();
      const box = cube.getBoundingClientRect(), canvas = E.pv.rr.domElement.getBoundingClientRect();
      r.inside = box.left >= canvas.left && box.right <= canvas.right + 1 && box.top >= canvas.top && box.bottom <= canvas.bottom + 1;
      r.topRight = box.right > canvas.left + canvas.width * 0.8 && box.top < canvas.top + canvas.height * 0.2;
      // it must not cover another control (the right panel toggle owns the corner)
      r.covers = [...document.querySelectorAll("#modeler button, #modeler [role=button]")].filter(el => !cube.contains(el)).filter(el => {
        const b = el.getBoundingClientRect(), style = getComputedStyle(el);
        return b.width && b.height && style.display !== "none" && style.visibility !== "hidden" && b.left < box.right && b.right > box.left && b.top < box.bottom && b.bottom > box.top;
      }).map(el => el.id || el.className);
      const frontFace = cube.querySelector('[data-view-face="front"]');
      frontFace.focus();
      r.frontFocused = document.activeElement === frontFace;
      frontFace.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      for (let i = 0; i < 30; i++) { await wait(50); if (Math.abs(E.pv.az) < 1e-6) break; }
      r.az = E.pv.az; r.el = E.pv.el;
      await wait(200);
      r.frontStable = cube.querySelector('[data-view-face="front"]') === frontFace;
      r.frontStillFocused = document.activeElement === frontFace;
      const bar = document.querySelector("#modeler .md-scale-bar");
      r.bar = bar && !bar.hidden ? { text: bar.textContent, px: bar.querySelector(".md-scale-bar-line").getBoundingClientRect().width, cmPerPx: E.pv.worldPerPixel() } : null;
      if (bar) {
        const b = bar.getBoundingClientRect();
        r.barCovers = [...document.querySelectorAll("#modeler button, #modeler [role=button]")].filter(el => !bar.contains(el)).filter(el => {
          const c = el.getBoundingClientRect(), style = getComputedStyle(el);
          return c.width && c.height && style.display !== "none" && style.visibility !== "hidden" && c.left < b.right && c.right > b.left && c.top < b.bottom && c.bottom > b.top;
        }).map(el => el.id || el.className);
      }
      // a section cut shows its pill; the pill's off switch turns the section off
      const views = await import("/js/modeler/view_modes.js");
      views.toggleSectionView();
      await wait(200); E.pv.render(); await wait(100);
      const pills = document.querySelector("#modeler .md-effect-pills");
      r.pillShown = !!pills && !pills.hidden && [...pills.querySelectorAll("[data-effect]")].map(p => p.dataset.effect).join(",");
      const pb = pills && pills.getBoundingClientRect();
      r.pillCovers = pills ? [...document.querySelectorAll("#modeler button, #modeler [role=button]")].filter(el => !pills.contains(el)).filter(el => {
        const c = el.getBoundingClientRect(), style = getComputedStyle(el);
        return c.width && c.height && style.display !== "none" && style.visibility !== "hidden" && c.left < pb.right && c.right > pb.left && c.top < pb.bottom && c.bottom > pb.top;
      }).map(el => el.id || el.className) : null;
      pills?.querySelector('[data-clear-effect="section"]')?.click();
      await wait(200); E.pv.render(); await wait(100);
      r.sectionAfter = E.section.enabled; r.pillAfter = !pills || pills.hidden;
      setMode("2d");
      await wait(300);
      r.hiddenIn2d = cube.hidden;
      r.barHiddenIn2d = !bar || bar.hidden;
      return r;
    });
    assert.equal(out.exists, true, JSON.stringify(out));
    assert.equal(out.hidden, false);
    assert.deepEqual(out.faces, ["front", "right", "top"], "the isometric start shows three faces");
    assert.equal(out.inside, true, "drawn over the 3D view");
    assert.equal(out.topRight, true, "in its top-right corner");
    assert.deepEqual(out.covers, [], "covers no other control");
    assert.ok(Math.abs(out.az) < 1e-6 && Math.abs(out.el - 0.05) < 1e-6, "front view: " + out.az + ", " + out.el);
    assert.equal(out.frontFocused, true);
    assert.equal(out.frontStable, true, "the cube follows the camera without replacing the face");
    assert.equal(out.frontStillFocused, true);
    assert.equal(out.hiddenIn2d, true, "hidden outside the 3D view");
    assert.ok(out.bar, "the scale bar shows in 3D");
    const [value, unit] = out.bar.text.replace(/[⁦⁩]/g, "").split(" ");
    const cm = Number(value) * ({ mm: 0.1, cm: 1, m: 100, in: 2.54, ft: 30.48 })[unit];
    assert.ok(Math.abs(out.bar.px * out.bar.cmPerPx - cm) / cm < 0.02, `the bar is ${cm} cm at the view centre: ${JSON.stringify(out.bar)}`);
    assert.deepEqual(out.barCovers, [], "the scale bar covers no control");
    assert.equal(out.barHiddenIn2d, true);
    assert.equal(out.pillShown, "section", "the section cut shows a pill");
    assert.deepEqual(out.pillCovers, [], "the pill covers no control");
    assert.equal(out.sectionAfter, false, "its off switch turns the section off");
    assert.equal(out.pillAfter, true, "and the pill goes");
  } finally { await page.close(); }
});
