import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { catalogEmbedding, embedDepth, placementFootprint } from "../js/item_embedding.js";

registerHooks({ resolve(name, context, next) {
  if (name !== "three" && !name.startsWith("three/")) return next(name, context);
  const path = name === "three" || name === "three/webgpu" ? "three.webgpu.js"
    : name === "three/tsl" ? "three.tsl.js" : name.slice(6);
  return { url: new URL("../vendor/three/" + path, import.meta.url).href, shortCircuit: true };
} });

test("catalogue and old saved instances agree about installation surfaces", async () => {
  const { FURN, mkItem } = await import("../js/furniture.js");
  assert.deepEqual(FURN.trackLight.embed, { wall: "none", ceiling: "none", floor: "none" });
  assert.equal(FURN.acCassette.embed, catalogEmbedding("acCassette"));
  assert.equal(embedDepth({ type: "trackLight" }, "wall", 8), 0);
  assert.equal(embedDepth({ type: "acDucted" }, "ceiling", 26), 26);
  const diffuser = mkItem("acDiffuser", 0, 0, 0);
  assert.equal(embedDepth(diffuser, "ceiling", 8), 6);
  diffuser.variant = "wall";
  assert.equal(embedDepth(diffuser, "ceiling", 8), 0);
  assert.equal(embedDepth(diffuser, "wall", 8), 6);
  assert.equal(embedDepth(diffuser, "floor", 8), 0);
});

test("per-item rules are surface-specific and bounded by depth and extent", () => {
  const item = { type: "acCassette", embed: { wall: "full", floor: { mode: "partial", depth: 4 } } };
  assert.equal(embedDepth(item, "wall", 20), 20);
  assert.equal(embedDepth(item, "ceiling", 24), 20);
  assert.equal(embedDepth(item, "floor", 2), 2);
  assert.equal(embedDepth(item, "floor", 9), 4);
  for (const depth of [-1, NaN, Infinity, "5"]) {
    assert.equal(embedDepth({ embed: { floor: { mode: "partial", depth } } }, "floor", 9), 0);
  }
  assert.deepEqual(placementFootprint({ w: 60, d: 40 }), { w: 60, d: 40, offsetX: 0, offsetZ: 0 });
});

test("the track footprint contains the actual tilted mesh on both faces, including after resizing", async () => {
  const { loadThree, THREE } = await import("../js/three_lazy.js");
  await loadThree();
  const { FURN, buildItem } = await import("../js/furniture.js");
  for (const dimensions of [[90, 8], [40, 2], [160, 24]]) {
    const item = { type: "trackLight", w: dimensions[0], d: dimensions[1], h: FURN.trackLight.h };
    const g = new THREE.Group();
    buildItem(g, item);
    const box = new THREE.Box3().setFromObject(g, true);
    const { w, d, offsetX, offsetZ } = placementFootprint(item);
    assert.ok(box.min.z < -6, "tilted head extends behind the rail");
    assert.ok(offsetZ - d / 2 <= box.min.z + 0.0001 && offsetZ + d / 2 >= box.max.z - 0.0001);
    assert.ok(offsetX - w / 2 <= box.min.x + 0.0001 && offsetX + w / 2 >= box.max.x - 0.0001);
  }
});

test("local mesh bounds survive a camera-independent placement and are refreshed after a custom rebuild", async t => {
  const { THREE, loadThree } = await import("../js/three_lazy.js");
  const { FURN } = await import("../js/furniture.js");
  const { itemMeshBox, rememberVSpan, itemVSpan, clearVSpanCache, seedVSpan, spanOfBox, vSpanKeyOf } =
    await import("../js/furniture_api.js");
  await loadThree();
  const item = { type: "test-offset-fit", w: 20, d: 10, h: 30 };
  let builds = 0;
  FURN[item.type] = { build(group) {
    builds++;
    const body = new THREE.Mesh(new THREE.BoxGeometry(20, 30, 10));
    body.position.set(7, 15, -4);
    group.add(body, new THREE.AxesHelper(200));
  } };
  t.after(() => { delete FURN[item.type]; clearVSpanCache(item.type); });
  assert.deepEqual(itemVSpan(item), { lo: 0, hi: 30 });
  const expected = { w: 20, d: 10, offsetX: 7, offsetZ: -4 };
  assert.deepEqual(placementFootprint({ ...item, x: 100, z: 200, rot: 87 }), expected);
  assert.equal(builds, 1);

  const g = new THREE.Group();
  FURN[item.type].build(g);
  g.position.set(120, -30, 300);
  g.rotation.y = Math.PI / 2;
  g.children[0].position.x += 3;
  const measured = itemMeshBox(g);
  rememberVSpan(item, measured);
  assert.equal(placementFootprint(item).offsetX, 10);
  assert.equal(placementFootprint(item).offsetZ, -4);
  const persisted = spanOfBox(measured, item);
  clearVSpanCache(item.type);
  assert.equal(placementFootprint(item).offsetX, 0);
  seedVSpan(vSpanKeyOf(item), { lo: 0, hi: 30 });
  seedVSpan(vSpanKeyOf(item), persisted);
  assert.equal(placementFootprint(item).offsetX, 10);
  assert.equal(placementFootprint({ ...item, w: 25 }).offsetX, 0);
});

test("cold modular kitchen footprints match their countertop edges and handles", async () => {
  const { THREE, loadThree } = await import("../js/three_lazy.js");
  const { FURN, buildItem } = await import("../js/furniture.js");
  const { clearVSpanCache, itemMeshBox, rememberVSpan } = await import("../js/furniture_api.js");
  await loadThree();
  for (const [type, variant] of [["base"], ["oven"], ["cooktop"], ["dishwasher"], ["sink"], ["sink", "farmhouse"]]) {
    clearVSpanCache(type);
    const { w, h, d } = FURN[type];
    for (const fittedKitchen of [false, true]) {
      const item = { type, variant, w, h, d, configuration: { fittedKitchen } };
      const cold = placementFootprint(item), group = new THREE.Group();
      assert.equal(cold.w, w + (fittedKitchen ? 0 : type === "sink" ? 3 : 1));
      buildItem(group, item);
      rememberVSpan(item, itemMeshBox(group));
      const measured = placementFootprint(item);
      for (const field of ["w", "d", "offsetX", "offsetZ"])
        assert.ok(Math.abs(cold[field] - measured[field]) < 0.0001, `${type} ${field}: ${cold[field]} vs ${measured[field]}`);
    }
    clearVSpanCache(type);
  }
});
