import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("hidden ceilings remain in the Planner's shadow pass and return to the main pass when shown",
  process.env.MF_BROWSER_GPU === "1" ? { timeout: 90000 } : { skip: "Requires MF_BROWSER_GPU=1 and hardware browser" },
  async () => {
    const page = await openPage({ width: 1200, height: 850, lang: "en" });
    try {
      await page.goto("/");
      await page.evalWithTimeout(60000, async () => {
        const { S } = await import("/js/state.js"), ui = await import("/js/ui.js"), view = await import("/js/view3d.js");
        const nodes = [{ x: 0, z: 0 }, { x: 450, z: 0 }, { x: 450, z: 350 }, { x: 0, z: 350 }];
        const walls = nodes.map((_, a) => ({ id: a + 1, a, b: (a + 1) % 4, height: 270, thickness: 12 }));
        await ui.applyData({ idc: 50, nodes, walls, showCeiling: false, cutaway: { on: false } });
        document.querySelector("#start-screen").hidden = true;
        window.__setViewMode("3d");
        await view.init3D();
        await (await import("/js/gpu.js")).ready(view.getRenderer());
        view.setQualityPreset("balanced");
        S.hour = 13;
        view.applyEnv();
        view.setOrbitCamera({ target: { x: 225, y: 70, z: 175 }, radius: 1000, theta: 0, phi: 0.65 });

        const renderer = view.getRenderer(), world = view.getMainScene(), submit = renderer._renderObjectDirect;
        const counts = window.ceilingDraws = { hidden: 0, cast: 0, shown: 0 };
        renderer._renderObjectDirect = function (object, material, scene, ...args) {
          if (scene === world) {
            const inShadow = scene.overrideMaterial?.isShadowPassMaterial || /Shadow/.test(scene.name);
            const role = object.userData.role;
            if (role === "ceilingHidden") {
              if (inShadow) counts.cast++;
              else counts.hidden++;
            } else if (role === "ceiling" && !inShadow) counts.shown++;
          }
          return submit.call(this, object, material, scene, ...args);
        };
        view.requestShadowUpdate();
      });
      await page.waitUntil(() => window.ceilingDraws.cast > 0, { ms: 20000 });
      assert.equal(await page.eval(() => window.ceilingDraws.hidden), 0);

      await page.eval(() => {
        const box = document.getElementById("cb_ceil");
        box.checked = true;
        box.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.waitUntil(() => window.ceilingDraws.shown > 0, { ms: 12000 });
      assert.deepEqual(page.consoleErrors, []);
    } finally {
      await page.close();
    }
  });
