import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("cutaway batches follow orbit, the wall display style and structure ghosting",
  process.env.MF_BROWSER_GPU === "1" ? { timeout: 90000 } : { skip: "Requires MF_BROWSER_GPU=1 and hardware browser" },
  async () => {
    const page = await openPage({ width: 1280, height: 900, lang: "en" });
    try {
      await page.goto("/");
      await page.evalWithTimeout(60000, async () => {
        const { S } = await import("/js/state.js");
        const ui = await import("/js/ui.js"), view = await import("/js/view3d.js");
        const { setCutStyle, setNearCut } = await import("/js/wall_view.js");
        const nodes = [], walls = [];
        for (let row = 0; row < 5; row++) for (let column = 0; column < 5; column++) {
          const a = nodes.length;
          nodes.push({ x: column * 350, z: row * 350 });
          if (column) walls.push({ id: walls.length + 1, a: a - 1, b: a, height: 270, thickness: 12 });
          if (row) walls.push({ id: walls.length + 1, a: a - 5, b: a, height: 270, thickness: 12 });
        }
        await ui.applyData({ idc: 100, nodes, walls, cutaway: { on: false } });
        document.querySelector("#start-screen").hidden = true;
        window.__setViewMode("3d");
        await view.init3D();
        await (await import("/js/gpu.js")).ready(view.getRenderer());
        view.setQualityPreset("balanced");
        setNearCut(true);
        setCutStyle("stub");
        view.toggleEdit3D(true);
        view.setOrbitCamera({ theta: 0.35, phi: 0.85, radius: 2300, target: { x: 600, y: 70, z: 680 } });

        const renderer = view.getRenderer(), world = view.getMainScene();
        const frame = renderer._renderScene, submit = renderer._renderObjectDirect;
        const probe = window.cutawayProbe = { rows: [] };
        let row;
        renderer._renderScene = function (scene, ...args) {
          if (scene !== world || scene.overrideMaterial?.isShadowPassMaterial || /Shadow/.test(scene.name))
            return frame.call(this, scene, ...args);
          row = [];
          try { return frame.call(this, scene, ...args); }
          finally { probe.rows.push(row.sort().join(",")); row = null; }
        };
        renderer._renderObjectDirect = function (object, material, scene, ...args) {
          if (row && scene === world && !scene.overrideMaterial?.isShadowPassMaterial &&
              !/Shadow/.test(scene.name) && object.name === "Cutaway display batch")
            row.push(object.geometry.id + ":" + object.geometry.drawRange.count);
          return submit.call(this, object, material, scene, ...args);
        };
        probe.orbit = () => {
          probe.rows.length = 0;
          view.setOrbitCamera({ theta: -1.6, target: { x: 740, y: 70, z: 970 } });
        };
        probe.style = style => {
          probe.rows.length = 0;
          setCutStyle(style);
          view.requestRender();
        };
        probe.ghost = () => {
          probe.rows.length = 0;
          S.layers.structure.vis = "ghost";
          window.dispatchEvent(new Event("layers:changed"));
        };
        probe.detached = () => !world.children.some(object => object.name === "Cutaway display batch");
        view.requestRender();
      });
      await page.waitUntil(() => window.cutawayProbe.rows.some(Boolean), { ms: 20000, what: "short walls to batch" });
      await page.eval(() => {
        const probe = window.cutawayProbe;
        probe.previous = probe.rows.findLast(Boolean);
        probe.orbit();
      });
      await page.waitUntil(() => window.cutawayProbe.rows.some(row => row && row !== window.cutawayProbe.previous),
        { ms: 15000, what: "visible short walls to change with the orbit" });

      await page.eval(() => window.cutawayProbe.style("hide"));
      await page.waitUntil(() => window.cutawayProbe.rows.includes(""), { ms: 10000 });
      await page.eval(() => window.cutawayProbe.style("stub"));
      await page.waitUntil(() => window.cutawayProbe.rows.some(Boolean), { ms: 12000 });
      await page.eval(() => window.cutawayProbe.ghost());
      await page.waitUntil(() => window.cutawayProbe.rows.includes(""), { ms: 10000 });
      assert.equal(await page.eval(() => window.cutawayProbe.detached()), true);
      assert.deepEqual(page.consoleErrors, []);
    } finally {
      await page.close();
    }
  });
