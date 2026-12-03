import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

test("Split retains nearby furniture batches when a batched chair is dragged out of place",
  process.env.MF_BROWSER_GPU === "1" ? { timeout: 90000 } : { skip: "Requires MF_BROWSER_GPU=1 and hardware browser" },
  async () => {
    const page = await openPage({ width: 1460, height: 940, lang: "en" });
    try {
      await page.goto("/");
      const point = await page.evalWithTimeout(60000, async () => {
        const { S } = await import("/js/state.js");
        const view = await import("/js/view3d.js"), ui = await import("/js/ui.js");
        const plan = await import("/js/plan2d.js"), pv = await import("/js/plan_view.js");
        const nodes = [{ x: 0, z: 0 }, { x: 1500, z: 0 }, { x: 1500, z: 800 }, { x: 0, z: 800 }];
        const walls = nodes.map((_, a) => ({ id: a + 1, a, b: (a + 1) % 4, thickness: 12, height: 270 }));
        const items = Array.from({ length: 24 }, (_, index) => ({
          id: 100 + index, type: "chair", x: index < 12 ? 150 + index % 4 * 120 : 930 + index % 4 * 120,
          z: 140 + Math.floor(index % 12 / 4) * 100, w: 48, d: 48, h: 80, rot: 0,
        }));
        await ui.applyData({ idc: 200, nodes, walls, items });
        document.querySelector("#start-screen").hidden = true;
        window.__setViewMode("split");
        await view.init3D();
        view.setQualityPreset("balanced");
        await (await import("/js/gpu.js")).ready(view.getRenderer());
        view.setOrbitCamera({ target: { x: 750, y: 60, z: 380 }, radius: 2400, theta: 0, phi: 0.75 });
        S.workSet = "furniture";
        S.layers.furniture.locked = false;
        S.snapObj = false;
        (await import("/js/interaction.js")).setTool("select");
        S.SC = 1;
        S.OX = S.CW / 2 - 150;
        S.OY = S.CH / 2 - 140;
        ui.select(null);
        plan.render2DNow();
        const target = pv.rotatePx(pv.sx(150), pv.sz(140));
        const rect = document.querySelector("#plan").getBoundingClientRect();
        const renderer = view.getRenderer(), draw = renderer._renderObjectDirect, world = view.getMainScene();
        const bench = window.furnitureBatchBench = { rows: [], S };
        const frame = renderer._renderScene;
        let row;
        renderer._renderScene = function (scene, ...args) {
          if (scene !== world || scene.overrideMaterial?.isShadowPassMaterial || /Shadow/.test(scene.name)) {
            return frame.call(this, scene, ...args);
          }
          row = { leftBatches: 0, rightBatches: 0, movedChair: null };
          try { return frame.call(this, scene, ...args); }
          finally { bench.rows.push(row); row = null; }
        };
        renderer._renderObjectDirect = function (object, material, scene, ...args) {
          if (row && scene === world && !scene.overrideMaterial?.isShadowPassMaterial && !/Shadow/.test(scene.name)) {
            if (object.parent?.name === "Furniture display batch") {
              if (object.geometry.boundingBox.min.x < 840) row.leftBatches++;
              else row.rightBatches++;
            }
            if (object.parent?.userData.item?.id === 100) row.movedChair = object.parent.position.x;
          }
          return draw.call(this, object, material, scene, ...args);
        };
        bench.restored = () => {
          const root = view.getDynGroup().children.find(group => group.children.some(item => item.userData.item?.id === 100));
          const chair = root.children.find(item => item.userData.item?.id === 100);
          return chair.children.every(mesh => mesh.visible) && !world.children.some(group => group.name === "Furniture display batch");
        };
        view.requestRender();
        return { x: Math.round(rect.left + target.x), y: Math.round(rect.top + target.y) };
      });
      await page.waitUntil(() => window.furnitureBatchBench.rows.some(row =>
        row.leftBatches > 0 && row.rightBatches > 0 && row.movedChair === null),
        { ms: 20000 });
      const send = (type, dx, buttons) => page.send("Input.dispatchMouseEvent", {
        type, x: point.x + dx, y: point.y, buttons,
        ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }),
      });
      await send("mouseMoved", 0, 0);
      await send("mousePressed", 0, 1);
      assert.deepEqual(await page.eval(() => {
        const { S } = window.furnitureBatchBench;
        return { action: S.action, item: S.sel?.ref?.id };
      }), { action: "item", item: 100 });
      await page.eval(() => { window.furnitureBatchBench.rows.length = 0; });
      await send("mouseMoved", 66, 1);
      try {
        await page.waitUntil(() => window.furnitureBatchBench.rows.some(row =>
          row.leftBatches === 0 && row.rightBatches > 0 && row.movedChair > 150),
          { ms: 15000 });
      } catch (error) {
        const state = await page.eval(() => {
          const { S, rows } = window.furnitureBatchBench;
          return { x: S.sel?.ref?.x, rows: rows.slice(-5) };
        });
        throw new Error(JSON.stringify(state), { cause: error });
      }
      const during = await page.eval(() => {
        const { S, restored } = window.furnitureBatchBench;
        return { item: S.sel.ref.id, x: S.sel.ref.x, restored: restored() };
      });
      assert.equal(during.item, 100);
      assert.ok(during.x > 150);
      assert.equal(during.restored, true);
      await send("mouseReleased", 66, 0);
      await page.waitUntil(() => !window.furnitureBatchBench.S.action, { ms: 8000 });
      assert.equal(await page.eval(() => window.furnitureBatchBench.S.items.find(item => item.id === 100).x), during.x);
      assert.deepEqual(page.consoleErrors, []);
    } finally {
      await page.close();
    }
  });
