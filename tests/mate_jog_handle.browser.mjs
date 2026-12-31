import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, openPage } from "../tools/browser_harness.mjs";

test("dragging the viewport arrow respects the slider mate and Cancel restores its pose",
  await findChrome() ? { timeout: 150000 } : { skip: "Chrome unavailable" }, async () => {
    const page = await openPage({ width: 1440, height: 960, lang: "en" });
    try {
      await page.waitForBoot();
      await page.eval(async () => {
        const { E, openModeler, refreshAll } = await import("/js/modeler.js");
        const { setDocumentType } = await import("/js/modeler/document_save.js");
        const { fitPreview } = await import("/js/modeler/view_modes.js");
        const { topologyReference } = await import("/js/cad_mates.js");
        openModeler();
        document.querySelector('[data-welcome-start="continue"]')?.click();
        setDocumentType("assembly");
        const component = (id, x, grounded) => ({ id, name: id, visible: true, grounded, transform: { x, y: 0, z: 0 },
          def: { name: id, parts: [{ id: "block", kind: "box", x0: -1, x1: 1, y0: 0, y1: 2, z0: -1, z1: 1 }] } });
        E.assembly.components = [component("rail", 0, true), component("carriage", 4, false)];
        E.assembly.topologyMates = ["x", "y", "z"].map(axis => {
          const frame = { surface: "plane", origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0, [axis]: 1 } };
          return { id: axis, type: axis === "x" ? "limit" : "coincident", aligned: true, min: 2, max: 6,
            a: topologyReference("rail", "face", "rail-" + axis, frame),
            b: topologyReference("carriage", "face", "carriage-" + axis, frame) };
        });
        E.componentSel = [E.assembly.components[1]];
        E.sel = E.componentSel[0];
        refreshAll();
        fitPreview();
      });
      await page.waitUntil(async () => !!(await import("/js/modeler.js")).E.pv?.rr, { what: "the assembly viewport" });
      await page.eval(() => window.__modelerRunCommand("matejog"));
      await page.waitUntil(() => document.querySelector("[data-mate-jog-handle]")?.getTotalLength() > 15,
        { what: "the projected mate handle" });
      const drag = await page.eval(() => {
        const path = document.querySelector("[data-mate-jog-handle]");
        const at = n => path.getPointAtLength(n).matrixTransform(path.getScreenCTM());
        const a = at(1), b = at(10);
        return { x: b.x, y: b.y, dx: (b.x - a.x) * 30, dy: (b.y - a.y) * 30,
          hit: document.elementFromPoint(b.x, b.y) === path };
      });
      assert.equal(drag.hit, true, "the arrow should be reachable above the 3D canvas");
      const send = (type, x, y, buttons) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
      await send("mousePressed", drag.x, drag.y, 1);
      await send("mouseMoved", drag.x + drag.dx, drag.y + drag.dy, 1);
      await send("mouseReleased", drag.x + drag.dx, drag.y + drag.dy, 0);
      const position = () => page.eval(async () => {
        const { E } = await import("/js/modeler.js");
        return { document: E.assembly.components[1].transform.x,
          displayed: E.pv.grp.children.find(mesh => mesh.userData.cadComponent === "carriage")?.position.x };
      });
      const preview = await position();
      assert.ok(Math.abs(preview.displayed - 6) < 1e-5, "a drag beyond the stop must clamp at 6 cm");
      assert.equal(preview.document, 4, "autosave and export must still see the accepted pose");
      await page.eval(() => document.querySelector("#mdQuickSettings .md-quick-cancel").click());
      assert.deepEqual(await position(), { document: 4, displayed: 4 });
      assert.equal(await page.eval(() => !!document.querySelector("[data-mate-jog-handle]")), false);
      await page.eval(() => {
        window.__modelerRunCommand("matejog");
        const slider = document.querySelector("[data-mate-jog]");
        slider.value = "1.5";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector("#mdQuickSettings .md-quick-apply").click();
      });
      assert.deepEqual(await position(), { document: 5.5, displayed: 5.5 });
      await page.eval(() => document.querySelector("#mdUndo").click());
      assert.deepEqual(await position(), { document: 4, displayed: 4 });
    } finally {
      await page.close();
    }
  });

test("rotating a mate handle follows pointer angle across the full arc",
  await findChrome() ? { timeout: 90000 } : { skip: "Chrome unavailable" }, async () => {
    const page = await openPage({ width: 1200, height: 860, lang: "en" });
    try {
      await page.waitForBoot();
      const frame = await page.eval(async () => {
        const three = await import("/js/three_lazy.js");
        await three.loadThree();
        const { attachMateJogHandle } = await import("/js/modeler/mate_jog_handle.js");
        const wrap = document.createElement("div");
        wrap.style.cssText = "position:fixed;left:100px;top:100px;width:300px;height:300px;z-index:100000";
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 300;
        const settings = document.createElement("div");
        settings.id = "mdQuickSettings";
        const slider = document.createElement("input");
        slider.id = "angular-value"; slider.type = "range"; slider.min = "-180"; slider.max = "180";
        slider.step = "any"; slider.value = "0";
        settings.append(slider); wrap.append(canvas, settings); document.body.append(wrap);
        const camera = new three.THREE.OrthographicCamera(-150, 150, 150, -150, .1, 1000);
        camera.position.z = 100; camera.updateMatrixWorld();
        attachMateJogHandle({ cam: camera, rr: {domElement: canvas}, worldPerPixel: () => 1 }, slider,
          () => ({ kind: "rotary", axis: {x:0,y:0,z:1}, pivot: {x:0,y:0,z:0} }));
        const svg = wrap.querySelector("svg");
        svg.style.cssText = "position:absolute;inset:0;width:300px;height:300px;fill:none";
        const hit = svg.querySelector("[data-mate-jog-handle]");
        hit.style.cssText = "stroke:transparent;stroke-width:22;pointer-events:stroke";
        const rect = canvas.getBoundingClientRect();
        return {x:rect.left + 150,y:rect.top + 150};
      });
      const send = (type, degrees, buttons) => page.send("Input.dispatchMouseEvent", { type,
        x: frame.x + 42 * Math.cos(degrees * Math.PI / 180), y: frame.y - 42 * Math.sin(degrees * Math.PI / 180),
        button: "left", buttons, clickCount: 1 });
      await send("mousePressed", -45, 1);
      for (const angle of [-15, 15, 45, 75, 105]) await send("mouseMoved", angle, 1);
      await send("mouseReleased", 105, 0);
      const degrees = await page.eval(() => document.querySelector("#angular-value").valueAsNumber);
      assert.ok(Math.abs(degrees - 150) < 2, "expected 150 degrees around the hinge, got " + degrees);
    } finally {
      await page.close();
    }
  });
