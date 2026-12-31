import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as THREE from "../vendor/three/three.webgpu.js";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const view3dFunctionSources = moduleFunctionTexts("js/view3d.js", ["readPhotoPixels", "visitPhotoObjects", "visitPhotoScene", "windowGain", "photoCamera", "extractPTScene"]);

function loadTracer(worker) {
  for (const file of ["pt-scene.js", "pt-worker.js"])
    vm.runInContext(readFileSync(new URL("../js/" + file, import.meta.url), "utf8"), worker);
}

const pbr = moduleSource("js/pbr_material.js");
function photo(dyn, document, overview = false, shadowRoot = null) {
  const camera = new THREE.PerspectiveCamera();
  const runtime = {
    THREE, document, dyn, scene: dyn, camera, sun: new THREE.DirectionalLight(),
    ready3D: true, ensureBuilt() {}, renderer: { toneMappingExposure: 1 },
    envPT: { zenith: [1, 1, 1], horizon: [1, 1, 1], ground: [1, 1, 1] },
    photoSurfaces, photoLampPower: () => 1, daylightOverviewActive: () => overview, shadowRoot,
    stubRoot: null, svBox: null, S: {}, backdropMode: () => "site",
  };
  return Function(...Object.keys(runtime), [
    sourceFunctionText(pbr, "photoSurface"),
    ...view3dFunctionSources,
    "return extractPTScene();",
  ].join("\n"))(...Object.values(runtime));
}
const photoSurfaces = new WeakMap();

test("the daylight overview sees through a hidden ceiling that still blocks sunlight", () => {
  const root = new THREE.Group(), shadowRoot = new THREE.Group();
  shadowRoot.userData.exportSkip = true;
  const ceiling = mesh(new THREE.MeshStandardMaterial({ transparent: true, opacity: 0 }));
  ceiling.userData.role = "ceilingHidden";
  ceiling.castShadow = true;
  const fixture = mesh(new THREE.MeshStandardMaterial());
  fixture.castShadow = true;
  fixture.layers.set(5);
  fixture.position.x = 8;
  shadowRoot.add(fixture);
  root.add(ceiling, shadowRoot, new THREE.PointLight(0xffffff, 0));
  const snapshot = photo(root, null, true, shadowRoot);
  assert.equal(snapshot.lights.length, 0);
  assert.equal(snapshot.prims.length, 2);
  const worker = vm.createContext({});
  loadTracer(worker);
  worker.initScene(snapshot);
  assert.equal(worker.trace(14, 0, 0, -1, 0, 0, 100, true), false);
  assert.equal(worker.shadowTrace(4, 0, 0, -1, 0, 0, 100), 0);
  assert.equal(worker.shadowTrace(4, 0, 0, 1, 0, 0, 100), 0);
});
function surface(map, repeat, roughness) {
  const build = Function("THREE", "TSL", "photoSurfaces", "pbrTextures", "materialById", "laidPattern", "finishTint",
    [sourceFunctionText(pbr, "finishAdjust"), sourceFunctionText(pbr, "laidSampler"),
      "return " + sourceFunctionText(pbr, "pbrSurfaceMaterial")].join("\n"))(
    THREE, THREE.TSL, photoSurfaces, () => ({ map, normalMap: map, ormMap: map }),
    () => null, () => ({ cells: [0, 0], slide: 0, tone: 0 }), () => [1, 1, 1]);
  return build({ id: "metal", rough: [0.2, 0.4], metal: 0.9 },
    { repeat, roughness, tint: 0x808080, antiTile: false });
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

test("C61 the photo detail map keeps the same normals with a separate fixed gloss", () => {
  const root = new THREE.Group(), map = new THREE.Texture({ width: 1, height: 1 });
  root.add(mesh(surface(map, [2, 3])), mesh(surface(map, [2, 3], 0.2)));
  const { materials, details } = photo(root, { createElement: () => ({ getContext: () => ({
    drawImage() {},
    getImageData: () => ({ width: 1, height: 1, data: Uint8ClampedArray.of(80, 90, 100, 255) }),
  }) }) });
  assert.deepEqual(materials.map(m => [...details[m.detail].data.slice(0, 3)]), [[80,90,90],[80,90,51]]);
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
  loadTracer(worker);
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

test("moved solids and narrowed draw ranges reach the tracer as they are drawn", () => {
  const root = new THREE.Group(), material = new THREE.MeshStandardMaterial();
  const add = g => root.add(new THREE.Mesh(g, material));
  add(new THREE.BoxGeometry(2, 4, 6));
  add(new THREE.BoxGeometry(2, 4, 6).translate(0, 5, 0));
  add(new THREE.CylinderGeometry(3, 3, 6, 24));
  add(new THREE.CylinderGeometry(3, 3, 6, 24).rotateX(Math.PI / 2));
  add(new THREE.SphereGeometry(3, 24, 16));
  add(new THREE.SphereGeometry(3, 24, 16).scale(1, 0.5, 1));
  const part = new THREE.BoxGeometry(2, 4, 6), none = new THREE.BoxGeometry(2, 4, 6);
  part.setDrawRange(6, 12);
  none.setDrawRange(0, 0);
  add(part);
  add(none);
  const { prims } = photo(root, null);
  assert.deepEqual(prims.map(p => p.t), ["b", "m", "c", "m", "s", "m", "m"]);
  assert.equal(Math.max(...prims[1].p.filter((v, i) => i % 3 === 1)), 7);
  assert.equal(prims[6].p.length, 4 * 9);
});
