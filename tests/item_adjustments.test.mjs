import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { bulbColor, fixtureUsesSharedColor, trackBeamAngle, trackHeadAngles } from "../js/item_adjustments.js";
import { placementFootprint } from "../js/item_embedding.js";

registerHooks({ resolve(name, context, next) {
  if (name !== "three" && !name.startsWith("three/")) return next(name, context);
  const path = name === "three" || name === "three/webgpu" ? "three.webgpu.js"
    : name === "three/tsl" ? "three.tsl.js" : name.slice(6);
  return { url: new URL("../vendor/three/" + path, import.meta.url).href, shortCircuit: true };
} });

test("both sides of a spotlight housing face outward and its cold bounds include swung heads", async () => {
  const three = await import("../js/three_lazy.js");
  await three.loadThree();
  const { THREE } = three, { buildItem } = await import("../js/furniture.js");
  const item = {
    type: "trackLight", w: 40, d: 8, h: 12,
    configuration: { partAngles: { yaw0: 90, tilt0: 80, yaw1: -120, tilt1: 64, yaw2: -90, tilt2: 85 } },
  };
  const g = new THREE.Group();
  buildItem(g, item);
  g.updateMatrixWorld(true);
  const housings = g.children.filter(o => o.geometry.type === "LatheGeometry");
  assert.equal(housings.length, 3);
  for (const housing of housings) {
    for (const side of [-1, 1]) {
      const origin = housing.localToWorld(new THREE.Vector3(side * 10, -4, 0));
      const direction = new THREE.Vector3(-side, 0, 0).applyQuaternion(housing.quaternion);
      const hit = new THREE.Raycaster(origin, direction).intersectObject(housing)[0];
      assert.ok(hit && Math.abs(hit.distance - 7) < 0.01, "ray hits the near outside face");
    }
  }
  const box = new THREE.Box3().setFromObject(g, true);
  const { w, d, offsetX, offsetZ } = placementFootprint(item);
  const epsilon = 1e-5;
  assert.ok(offsetX - w / 2 - epsilon <= box.min.x && offsetX + w / 2 + epsilon >= box.max.x,
    `X footprint ${offsetX - w / 2}..${offsetX + w / 2}, mesh ${box.min.x}..${box.max.x}`);
  assert.ok(offsetZ - d / 2 - epsilon <= box.min.z && offsetZ + d / 2 + epsilon >= box.max.z,
    `Z footprint ${offsetZ - d / 2}..${offsetZ + d / 2}, mesh ${box.min.z}..${box.max.z}`);
});

test("legacy shared track optics remain readable and new heads clamp their own controls", () => {
  const item = { type: "trackLight", spot: true, pitch: 30, cone: 15 };
  assert.deepEqual(trackHeadAngles(item, 1), [Math.PI, Math.PI / 6]);
  assert.equal(trackBeamAngle(item, 1), 30);
  item.configuration = { partAngles: { yaw1: -200, tilt1: 120 }, bulbs: { 1: { beam: 4 } } };
  assert.deepEqual(trackHeadAngles(item, 1), [-Math.PI, Math.PI / 2]);
  assert.equal(trackBeamAngle(item, 1), 5);
  assert.equal(trackBeamAngle(item, 0), 30);
});

test("fixed colors and individual colors stay independent of a shared RGB setting", () => {
  const item = { type: "trackLight", configuration: { bulbs: {
    0: { type: "warm" }, 1: { type: "smartIndividual", color: 0x40ff60 }, 2: { type: "smart" },
  } } };
  assert.deepEqual([0, 1, 2].map(index => bulbColor(item, index, 0x8060ff, 0xffffff)),
    [0xffd3a1, 0x40ff60, 0x8060ff]);
  assert.equal(fixtureUsesSharedColor(item), true);
  item.configuration.bulbs[2] = { type: "fixed", color: 0xff0000 };
  assert.equal(fixtureUsesSharedColor(item), false);
});

test("the photo worker concentrates spot flux along the aimed axis", () => {
  const worker = vm.createContext({});
  for (const file of ["pt-scene.js", "pt-worker.js"])
    vm.runInContext(readFileSync(new URL("../js/" + file, import.meta.url), "utf8"), worker);
  const light = { p: [0, 0, 0], r: 1, color: [1, 1, 1], power: 1 };
  worker.initScene({
    camera: { pos: [0, 0, 0], fwd: [0, 0, -1], up: [0, 1, 0] },
    sky: {},
    lights: [light, { ...light, direction: [1, 0, 0], cone: [0.5, 0.75] }],
  });
  assert.equal(worker.lampBeamWeight(0, -1, 0, 0), 1);
  assert.equal(worker.lampBeamWeight(1, -1, 0, 0), 0);
  assert.ok(Math.abs(worker.lampBeamWeight(1, 1, 0, 0) - 4 / 0.75) < 1e-6);
  assert.ok(Math.abs(worker.lampBeamWeight(1, 0.625, Math.sqrt(1 - 0.625 ** 2), 0) - 2 / 0.75) < 1e-6);
});
