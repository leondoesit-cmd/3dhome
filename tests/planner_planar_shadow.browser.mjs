import assert from "node:assert/strict";
import test from "node:test";
import { openPage } from "../tools/browser_harness.mjs";

const cases = ["webgpu", "webgl2"].flatMap(backend =>
  ["directional", "spot"].map(kind => ({ backend, kind })));
for (const { backend, kind } of cases) {
  test(`partial ${kind} shadows match full redraws after a caster moves (${backend})`,
    process.env.MF_BROWSER_GPU === "1" ? { timeout: 120000 } : { skip: "Requires MF_BROWSER_GPU=1 and hardware browser" },
    async () => {
      const page = await openPage({ width: 1200, height: 850, lang: "en" });
      try {
        await page.goto(backend === "webgl2" ? "/?forceWebGL" : "/");
        const result = await page.evalWithTimeout(60000, async kind => {
          const { THREE, TSL, loadThree } = await import("/js/three_lazy.js");
          const { createRenderer, ready } = await import("/js/gpu.js");
          const { installPlannerGpuPatches } = await import("/js/planner_gpu_patches.js");
          const { plannerPlanePCF } = await import("/js/view3d/renderer_setup.js");
          await loadThree();
          const renderer = createRenderer({ antialias: false });
          await ready(renderer);
          installPlannerGpuPatches(THREE, renderer);
          renderer.setSize(480, 360);
          document.body.append(renderer.domElement);
          renderer.shadowMap.enabled = true;
          renderer.shadowMap.type = THREE.PCFShadowMap;
          const scene = new THREE.Scene();
          const camera = new THREE.PerspectiveCamera(42, 4 / 3, 1, 2000);
          camera.position.set(220, 560, 530);
          camera.lookAt(0, 0, 0);
          const light = kind === "spot" ? new THREE.SpotLight(0xffffff, 650000, 1700, 0.95, 0.2) :
            new THREE.DirectionalLight(0xffffff, 2.5);
          light.position.set(-120, 420, 90);
          light.castShadow = true;
          light.shadow.filterNode = plannerPlanePCF(TSL);
          light.shadow.mapSize.set(1024, 1024);
          if (light.isSpotLight) light.shadow.aspect = 1.1;
          else Object.assign(light.shadow.camera, { left: -600, right: 600, top: 600, bottom: -600, far: 1200 });
          light.shadow.camera.updateProjectionMatrix();
          light.shadow.camera.layers.enable(5);
          scene.add(light, light.target, new THREE.AmbientLight(0xffffff, 0.4));
          const receiver = new THREE.Mesh(new THREE.PlaneGeometry(570, 570),
            new THREE.MeshStandardMaterial({ color: 0xc7bfac, roughness: 0.92 }));
          receiver.rotation.x = -Math.PI / 2;
          receiver.receiveShadow = true;
          const caster = new THREE.Mesh(new THREE.BoxGeometry(45, 120, 45), new THREE.MeshStandardMaterial());
          caster.layers.set(5); // Only its shadow can change the visible picture.
          caster.castShadow = true;
          caster.position.set(-80, 60, 70);
          const stationary = caster.clone();
          stationary.position.set(110, 60, -110);
          scene.add(receiver, caster, stationary);

          const render = renderer._renderScene;
          const regions = [];
          let fullPasses = 0, depthQuads = 0;
          const draw = renderer._renderObjectDirect;
          renderer._renderObjectDirect = function (object, ...args) {
            if (object.name === "Planner regional depth clear") depthQuads++;
            return draw.call(this, object, ...args);
          };
          renderer._renderScene = function (object, camera, ...args) {
            if (object === scene && scene.name.startsWith("Shadow Map [")) {
              if (scene.name.endsWith(" region ]")) {
                const target = this.getRenderTarget();
                regions.push(target.viewport.z * target.viewport.w / (target.width * target.height));
              } else fullPasses++;
            }
            return render.call(this, object, camera, ...args);
          };
          const shot = async region => {
            // Three refreshes a shadow at most once per camera and animation frame.
            await new Promise(resolve => requestAnimationFrame(resolve));
            light.shadow.autoUpdate = true;
            light.shadow.needsUpdate = !region;
            light.shadow.plannerRegionRenderer = renderer;
            light.shadow.plannerRegion = region;
            renderer.render(scene, camera);
            return renderer.domElement.toDataURL("image/png");
          };
          await shot(null);
          const original = await shot(null);
          const start = new THREE.Box3().setFromObject(caster);
          caster.position.set(20, 60, 105);
          caster.updateWorldMatrix(true, true);
          const changes = start.union(new THREE.Box3().setFromObject(caster));
          fullPasses = 0;
          const partial = await shot(changes), full = await shot(null);
          const movedRegions = regions.splice(0);
          const movedFullPasses = fullPasses;
          stationary.castShadow = false;
          const withoutStationary = await shot(null);
          stationary.castShadow = true;
          await shot(null);

          light.position.x += 300;
          light.updateMatrixWorld(true);
          fullPasses = 0;
          const redirected = await shot(changes), fullRedirected = await shot(null);
          const redirectedFullPasses = fullPasses, redirectedRegions = regions.splice(0);
          if (light.isSpotLight) {
            light.angle *= 0.85;
            fullPasses = 0;
            await shot(changes);
          }
          return {
            backend: renderer.backend.isWebGPUBackend ? "webgpu" : "webgl2",
            moved: original !== full, equal: partial === full, stationaryVisible: full !== withoutStationary,
            movedRegions, movedFullPasses, depthQuads, redirectedEqual: redirected === fullRedirected,
            redirectedRegions, redirectedFullPasses, projectionFullPasses: fullPasses, projectionRegions: regions,
          };
        }, kind);
        assert.equal(result.backend, backend);
        assert.equal(result.moved, true, "the move changes visible shadow pixels");
        assert.equal(result.stationaryVisible, true, "the stationary caster also has a visible shadow");
        assert.equal(result.equal, true, "partial and full refreshes draw the same pixels");
        assert.equal(result.movedFullPasses, 1);
        assert.equal(result.movedRegions.length, 1);
        assert.equal(result.depthQuads, backend === "webgl2" ? 0 : 1);
        assert.ok(result.movedRegions[0] < 0.2);
        assert.equal(result.redirectedEqual, true);
        assert.deepEqual(result.redirectedRegions, [], "a changed light pose refreshes the full map");
        assert.equal(result.redirectedFullPasses, 2);
        if (kind === "spot") {
          assert.equal(result.projectionFullPasses, 1);
          assert.deepEqual(result.projectionRegions, [], "a changed spotlight angle refreshes the full map");
        }
        assert.deepEqual(page.consoleErrors, []);
      } finally {
        await page.close();
      }
    });
}
