import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as THREE from "../vendor/three/three.webgpu.js";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const view3dFunctionSources = moduleFunctionTexts("js/view3d.js", ["readPhotoPixels", "visitPhotoObjects", "extractPTScene"]);

const pbr = moduleSource("js/pbr_material.js");
function photo(dyn, document) {
  const camera = new THREE.PerspectiveCamera();
  const runtime = {
    THREE, document, dyn, scene: dyn, camera, sun: new THREE.DirectionalLight(),
    ready3D: true, ensureBuilt() {}, renderer: { toneMappingExposure: 1 },
    envPT: { zenith: [1, 1, 1], horizon: [1, 1, 1], ground: [1, 1, 1] },
    photoSurfaces, photoLampPower: () => 1,
  };
  return Function(...Object.keys(runtime), [
    sourceFunctionText(pbr, "photoSurface"),
    ...view3dFunctionSources,
    "return extractPTScene();",
  ].join("\n"))(...Object.values(runtime));
}
const photoSurfaces = new WeakMap();
function surface(map, repeat) {
  const build = Function("THREE", "TSL", "photoSurfaces", "pbrTextures",
    "return " + sourceFunctionText(pbr, "pbrSurfaceMaterial"))(
    THREE, THREE.TSL, photoSurfaces, () => ({ map, normalMap: map, ormMap: map }));
  return build({ id: "metal", rough: [0.2, 0.4], metal: 0.9 },
    { repeat, tint: 0x808080, antiTile: false });
}
function mesh(mat) {
  return new THREE.Mesh(new THREE.SphereGeometry(1), mat);
}

test("photo extraction prunes invisible and export-skipped branches including lights", () => {
  const root = new THREE.Group();
  for (const kind of ["visible", "hidden", "skipped"]) {
    const group = new THREE.Group();
    group.visible = kind !== "hidden";
    group.userData.exportSkip = kind === "skipped";
    group.add(mesh(new THREE.MeshStandardMaterial()), new THREE.PointLight());
    root.add(group);
  }
  const { prims, lights } = photo(root);
  assert.equal(prims.length, 1);
  assert.equal(lights.length, 1);
});

test("node surfaces and their clones retain photo finish, tint and per-surface repeats", () => {
  const root = new THREE.Group(), map = new THREE.Texture({ width: 1, height: 1 });
  root.add(mesh(surface(map, [2, 3]).clone()), mesh(surface(map, [4, 5])));
  let draws = 0;
  const document = { createElement: () => ({ getContext: () => ({
    drawImage() { draws++; },
    getImageData: () => ({ width: 1, height: 1, data: Uint8ClampedArray.of(80, 90, 100, 255) }),
  }) }) };
  const { materials, textures } = photo(root, document);
  assert.equal(draws, 1);
  assert.deepEqual(textures.map(t => [t.rx, t.ry]), [[2, 3], [4, 5]]);
  assert.deepEqual(materials.map(m => m.tex), [0, 1]);
  for (const m of materials) {
    assert.deepEqual(m.color, new THREE.Color(0x808080).toArray());
    assert.ok(Math.abs(m.rough - 0.3) < 1e-8);
    assert.equal(m.metal, 0.9);
  }
});

test("pending, broken and unreadable maps use the base finish and retry on a later extraction", () => {
  const root = new THREE.Group(), map = new THREE.Texture();
  root.add(mesh(new THREE.MeshStandardMaterial({ map, color: 0x123456 })));
  for (const img of [null, { width: 0, height: 0 }, { width: 1, height: 1, complete: false },
    { width: 1, height: 1 }]) {
    map.image = img;
    const { materials, textures } = photo(root, { createElement() { throw new Error("unreadable"); } });
    assert.equal(textures.length, 0);
    assert.equal(materials[0].tex, -1);
    assert.deepEqual(materials[0].color, new THREE.Color(0x123456).toArray());
  }
  const { materials } = photo(root, { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }),
  }) }) });
  assert.equal(materials[0].tex, 0);
});

test("worker intersections respect world scale and produce unit normals", () => {
  const worker = vm.createContext({});
  vm.runInContext(readFileSync(new URL("../js/pt-worker.js", import.meta.url), "utf8"), worker);
  for (const geometry of [new THREE.SphereGeometry(1), new THREE.CylinderGeometry(1, 1, 2), new THREE.BoxGeometry(2, 2, 2)]) {
    const root = new THREE.Group(), part = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
    root.scale.set(2, 3, 4);
    root.position.set(7, 0, 0);
    root.add(part);
    worker.initScene(photo(root));
    worker.trace(14, 0, 0, -1, 0, 0, 100);
    assert.ok(Math.abs(worker.hT - 5) < 1e-6, geometry.type);
    assert.deepEqual([worker.hNx, worker.hNy, worker.hNz], [1, 0, 0]);
    if (geometry.type === "SphereGeometry") {
      worker.trace(14, 1.5, 0, -1, 0, 0, 100);
      assert.ok(Math.abs(worker.hT - (7 - Math.sqrt(3))) < 1e-6);
      assert.ok(Math.abs(worker.hNy / worker.hNx - 2 / (3 * Math.sqrt(3))) < 1e-6);
    }
  }
});
