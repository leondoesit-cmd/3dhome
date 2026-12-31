import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "../tools/browser_harness.mjs";

const hardware = process.env.MF_BROWSER_GPU === "1" ? { timeout: 180000 } : { skip: "Requires a hardware browser" };

async function checkTrackLens(url) {
  const page = await openPage({ width: 1500, height: 950, lang: "he" });
  try {
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "localStorage.setItem('home3d_start_done','1')" });
    await page.goto(url);
    const { lensDifference, wallDifference, orbitDifference, wallGrain } = await page.evalWithTimeout(160000, async () => {
      const view = await import("/js/view3d.js"), { S } = await import("/js/state.js");
      const { applyData } = await import("/js/ui.js"), { mkItem } = await import("/js/furniture.js");
      const { THREE } = await import("/js/three_lazy.js");
      window.__setViewMode("3d");
      await view.init3D();
      const nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 350 }, { x: 0, z: 350 }];
      const walls = nodes.map((_, a) => ({ id: a + 1, a, b: (a + 1) % 4, height: 280, thickness: 12 }));
      const track = Object.assign(mkItem("trackLight", 337, 21, 0), { id: 36, elev: 251, lightOn: true });
      await applyData({ idc: 50, nodes, walls, items: [track], showCeiling: false, cutaway: { on: false }, hour: 21 });
      S.hour = 21;
      S.workspace.daylightOverview = false;
      view.ensureBuilt();
      view.applyEnv();
      view.setQualityPreset("quality");
      view.setOrbitCamera({ target: { x: 342, y: 234, z: 6 }, radius: 198, theta: 1.93, phi: 1.36 });
      const source = view.getRenderer().domElement, copy = document.createElement("canvas");
      const ctx = copy.getContext("2d", { willReadFrequently: true });
      const { surfaceBounceReady } = await import("/js/view3d/surface_bounce.js");
      async function capture(glowing) {
        const deadline = performance.now() + 20000;
        for (let settledFrames = 0; settledFrames < 16;) {
          await new Promise(requestAnimationFrame);
          const fixture = view.itemsRoot.children.find(o => o.userData.item?.type === "trackLight").fixture;
          if (!glowing) for (const lens of fixture.surfaces) lens.material.emissiveIntensity = 0;
          view.post.render();
          settledFrames = surfaceBounceReady(view.getMainScene()) ? settledFrames + 1 : 0;
          if (performance.now() > deadline) throw new Error("Reflected lighting did not settle");
        }
        copy.width = source.width;
        copy.height = source.height;
        ctx.drawImage(source, 0, 0);
        return ctx.getImageData(0, 0, copy.width, copy.height).data;
      }
      const lit = await capture(true);
      // Project the same plaster samples into both images. Comparing a fixed
      // screen rectangle after an orbit would compare different surfaces.
      function wallSamples(image) {
        const values = [], grain = [];
        for (let y = 231; y <= 252; y += 3) for (let z = 17; z <= 62; z += 3) {
          const p = new THREE.Vector3(394, y, z).project(view.getMainCamera());
          const u = Math.round((1 + p.x) * copy.width / 2), v = Math.round((1 - p.y) * copy.height / 2);
          if (u < 2 || v < 2 || u >= copy.width - 2 || v >= copy.height - 2) { values.push(null); continue; }
          const green = (x, y) => image[(y * copy.width + x) * 4 + 1];
          const neighbors = (green(u-2,v) + green(u+2,v) + green(u,v-2) + green(u,v+2)) / 4;
          grain.push(Math.abs(green(u,v) - neighbors));
          values.push(neighbors);
        }
        return { values, grain };
      }
      const first = wallSamples(lit);
      view.setOrbitCamera({ theta: 2.45, phi: .63 });
      const second = wallSamples(await capture(true));
      const orbit = first.values.flatMap((v, i) => v == null || second.values[i] == null ? [] : [Math.abs(v - second.values[i])]);
      if (orbit.length < 20) throw new Error("Too little of the same wall is visible in both views");
      const percentile = list => list.sort((a,b) => a-b)[Math.floor(list.length * .95)];
      view.setOrbitCamera({ theta: 1.93, phi: 1.36 });
      const dark = await capture(false);
      const delta = (x, y) => {
        const i = 4 * (y * copy.width + x) + 1;
        return Math.abs(lit[i] - dark[i]);
      };
      let lensDifference = 0;
      for (let y = Math.floor(copy.height * .37); y < copy.height * .42; y++) {
        for (let x = Math.floor(copy.width * .46); x < copy.width * .54; x++) {
          lensDifference = Math.max(lensDifference, delta(x, y));
        }
      }
      const wall = [];
      for (let y = Math.floor(copy.height * .23); y < copy.height * .39; y += 2) {
        for (let x = Math.floor(copy.width * .79); x < copy.width * .95; x += 2) wall.push(delta(x, y));
      }
      wall.sort((a, b) => a - b);
      return { lensDifference, wallDifference: wall[Math.floor(wall.length * .95)],
        orbitDifference: percentile(orbit), wallGrain: percentile(first.grain.concat(second.grain)) };
    });
    assert.ok(lensDifference > 35, `the lens visibly changed by ${lensDifference}`);
    assert.ok(wallDifference < 6, `wall pixels changed by ${wallDifference} with the same beams`);
    assert.ok(orbitDifference < 7, `same wall points changed by ${orbitDifference} after orbiting`);
    assert.ok(wallGrain < 3, `high-frequency wall noise was ${wallGrain}`);
    assert.deepEqual(page.consoleErrors, []);
  } finally { await page.close(); }
}

test("a glowing track lens does not scatter bright flecks on the neighbouring wall", hardware,
  () => checkTrackLens("/"));
test("WebGL2 keeps the neighbouring wall stable around a glowing track lens", hardware,
  () => checkTrackLens("/?forceWebGL"));

test("high quality casts a cabinet shadow and reflects its colour onto the adjacent floor",
  hardware,
  async () => {
    const page = await openPage({ width: 1250, height: 850 });
    try {
      await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: "localStorage.setItem('home3d_start_done','1')",
      });
      await page.goto("/");
      const { red, blue, unblocked, offscreen, raysDuringDrag } = await page.evalWithTimeout(160000, async () => {
        const view = await import("/js/view3d.js");
        window.__setViewMode("3d");
        await view.init3D();
        view.setQualityPreset("quality");
        view.ensureBuilt();
        const { THREE } = await import("/js/three_lazy.js");
        const renderer = view.getRenderer(), scene = view.getMainScene(), camera = view.getMainCamera();
        for (const child of scene.children) child.visible = false;
        scene.environment = null;
        scene.fog = null;
        renderer.toneMappingExposure = 1;
        const rig = new THREE.Group();
        rig.position.x = -1500;
        scene.add(rig);
        const panel = new THREE.Mesh(new THREE.BoxGeometry(12, 95, 96), new THREE.MeshStandardMaterial());
        panel.position.y = 47.5;
        panel.receiveShadow = true;
        const floor = new THREE.Mesh(new THREE.BoxGeometry(450, 4, 450),
          new THREE.MeshStandardMaterial({ color: 0xbbbbbb, roughness: 1 }));
        floor.position.y = -2;
        floor.receiveShadow = true;
        const light = new THREE.PointLight(0xffffff, 65000);
        light.position.set(100, 155, -20);
        light.castShadow = true;
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.camera.near = 4;
        light.shadow.bias = -0.000025;
        rig.add(panel, floor, light, new THREE.AmbientLight(0xffffff, 0.1));
        view.setOrbitCamera({ target: { x: -1500, y: 18, z: 0 }, radius: 350, theta: 1.08, phi: 0.74 });
        const source = renderer.domElement, capture = document.createElement("canvas");
        capture.width = source.width;
        capture.height = source.height;
        const ctx = capture.getContext("2d", { willReadFrequently: true });
        function sampleFloor(x, z) {
          const p = rig.localToWorld(new THREE.Vector3(x, 0, z)).project(camera);
          const u = Math.round((p.x + 1) * capture.width / 2), v = Math.round((1 - p.y) * capture.height / 2);
          const data = ctx.getImageData(u - 2, v - 2, 5, 5).data, rgb = [0, 0, 0];
          for (let i = 0; i < data.length; i += 4) {
            for (let c = 0; c < 3; c++) rgb[c] += data[i + c] / 25;
          }
          return rgb;
        }
        async function sampleAfterFrames() {
          for (let i = 0; i < 14; i++) {
            view.post.render();
            await new Promise(requestAnimationFrame);
          }
          view.post.render();
          ctx.drawImage(source, 0, 0);
          return { shadow: sampleFloor(-75, 25), bounce: sampleFloor(18, 15), control: sampleFloor(130, 80) };
        }
        function measure(tint, cast) {
          panel.material.color.setHex(tint);
          panel.castShadow = cast;
          view.requestShadowUpdate();
          return sampleAfterFrames();
        }
        const red = await measure(0xff4020, true);
        const { S } = await import("/js/state.js");
        const prevSel = S.sel, prevAction = S.action;
        let rays = 0;
        const raycast = panel.raycast;
        panel.raycast = function(...args) { rays++; return raycast.apply(this, args); };
        document.body.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 72, buttons: 1, bubbles: true }));
        S.action = "item";
        S.sel = { kind: "item", ref: {} };
        await measure(0x2055ff, true);
        const raysDuringDrag = rays;
        document.body.dispatchEvent(new PointerEvent("pointerup", { pointerId: 72, bubbles: true }));
        S.action = prevAction;
        S.sel = prevSel;
        // No extra invalidation at release. The final pose must get its bounce.
        const blue = await sampleAfterFrames();
        panel.raycast = raycast;
        const unblocked = await measure(0xff4020, false);
        // Frame only the floor sample. The red source of diffuse light must
        // continue to contribute when its entire geometry is outside the view.
        view.setOrbitCamera({ target: { x: -1482, y: 0, z: 15 }, radius: 350, theta: 0, phi: .35 });
        camera.fov = 2;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        const frustum = new THREE.Frustum().setFromProjectionMatrix(
          new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
        if (frustum.intersectsBox(new THREE.Box3().setFromObject(panel))) throw new Error("Reflector is still visible");
        const offscreen = await measure(0xff4020, true);
        return { red, blue, unblocked, offscreen, raysDuringDrag };
      });
      assert.ok(unblocked.shadow[0] - red.shadow[0] > 20, "visible panel casts a shadow away from its footprint");
      assert.ok(red.bounce[0] - red.bounce[2] > 3 && blue.bounce[2] - blue.bounce[0] > 3,
        "a neutral floor picks up the neighbouring material's hue");
      assert.ok(red.control.every((channel, i) => Math.abs(channel - blue.control[i]) < 6));
      assert.ok(offscreen.bounce[0] - offscreen.bounce[2] > 3, "off-screen red panel still lights the floor");
      assert.equal(raysDuringDrag, 0, "a held transform must never trace the scene for reflected light");
      assert.deepEqual(page.consoleErrors, []);
    } finally { await page.close(); }
  });

test("the catalogue pendant projects the dining table onto the apartment floor", hardware, async () => {
  const page = await openPage({ width: 1250, height: 850 });
  try {
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "localStorage.setItem('home3d_start_done','1')" });
    await page.goto("/");
    const [blocked, open] = await page.evalWithTimeout(160000, async () => {
      const { S } = await import("/js/state.js"), view = await import("/js/view3d.js");
      const { apartmentGenerateCommand } = await import("/js/generator.js");
      const { executeCommand } = await import("/js/commands/executor.js");
      window.__setViewMode("3d");
      await view.init3D();
      executeCommand(apartmentGenerateCommand, { size: "large", replace: true, replaceInfrastructure: true,
        infrastructure: false, seed: 3 }, { domain: "planner", state: S }, { history: false });
      (await import("/js/smarthome.js")).ensureSmartHome().automations.forEach(a => { a.enabled = false; });
      S.items.forEach(it => { it.lightOn = it.type === "pendant"; });
      S.hour = 21;
      S.showCeiling = false;
      S.cutaway.on = false;
      S.workspace.daylightOverview = false;
      S.dirty3D = true;
      view.ensureBuilt();
      view.applyEnv();
      view.setQualityPreset("quality");
      for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
      view.ensureBuilt();
      const getTable = () => view.itemsRoot.children.find(o => o.userData.item?.type === "table");
      const table = getTable();
      const p = table.position;
      view.setOrbitCamera({ target: { x: p.x, y: 15, z: p.z }, radius: 400, theta: -2.34, phi: 0.2 });
      // The camera can see the floor directly below the top while the real
      // catalogue geometry and its materials still participate in shadow maps.
      const canvas = view.getRenderer().domElement, copy = document.createElement("canvas");
      const ctx = copy.getContext("2d", { willReadFrequently: true }), values = [];
      for (const cast of [true, false]) {
        for (let i = 0; i < 8; i++) {
          await new Promise(requestAnimationFrame);
          getTable().traverse(o => {
            if (o.isMesh) { o.layers.set(view.SHADOW_ONLY_LAYER); o.castShadow = cast; }
          });
          // Use the current emitter even if an asset finished loading and the
          // planner rebuilt its group. Advance both the shadow map and TRAA.
          const lamp = view.itemsRoot.children.find(o => o.userData.item?.type === "pendant").fixture.lights[0];
          if (!(lamp.castShadow && lamp.intensity > 0)) throw new Error("Dining pendant is not active");
          lamp.shadow.needsUpdate = true;
          view.post.render();
        }
        copy.width = canvas.width;
        copy.height = canvas.height;
        ctx.drawImage(canvas, 0, 0);
        values.push(ctx.getImageData(Math.floor(copy.width / 2), Math.floor(copy.height / 2), 1, 1).data[0]);
      }
      return values;
    });
    assert.ok(open - blocked > 35, `floor under pendant: blocked ${blocked}, open ${open}`);
    assert.deepEqual(page.consoleErrors, []);
  } finally { await page.close(); }
});
