import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "../vendor/three/three.core.js";
import { createCutawayBatches, invalidateCutawayStubMaterial, setCutawayStubVisible } from "../js/view3d/cutaway_batches.js";

function makeStubs({ positions = Array.from({ length: 8 }, (_, i) => 20 + i * 80), warm = true } = {}) {
  const scene = new THREE.Scene(), root = new THREE.Group(), pending = [];
  scene.add(root);
  const sources = positions.map((x, index) => {
    const stub = new THREE.Group(), wall = new THREE.Group();
    stub.userData.cutawayOrigin = { x, z: 120 };
    wall.position.set(x, 0, 120);
    wall.rotation.y = index * 0.08;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(70, 40, 12), new THREE.MeshStandardMaterial());
    mesh.position.y = 20;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    wall.add(mesh);
    stub.add(wall);
    root.add(stub);
    return { stub, mesh };
  });
  const batches = createCutawayBatches(THREE, run => pending.push(run), () => {});
  const render = (draw, canPrepare = () => true) => batches.draw(scene, root, draw, canPrepare);
  const flush = () => { while (pending.length) pending.shift()({ timeRemaining: () => 0 }); };
  if (warm) {
    render(() => {});
    flush();
  }
  return { scene, root, sources, render, flush, pending };
}

test("a short wall changes which batch triangles draw without reallocating vertices", () => {
  const { scene, root, sources, render } = makeStubs();
  const getBatch = () => scene.children.find(node => node.name === "Cutaway display batch");
  const [, second] = sources;
  const kept = sources[0].mesh.geometry.index.count, vertices = sources[0].mesh.geometry.attributes.position.count;
  const bounds = new THREE.Box3().setFromObject(root, true);
  let geometry;
  render(() => {
    const batch = getBatch();
    geometry = batch.geometry;
    assert.equal(batch.geometry.drawRange.count, 8 * kept);
    assert.ok(batch.castShadow && batch.receiveShadow);
    assert.ok(sources.every(({ mesh }) => !mesh.visible));
    const merged = new THREE.Box3().setFromObject(batch, true);
    assert.ok(bounds.min.distanceTo(merged.min) < 0.0001);
    assert.ok(bounds.max.distanceTo(merged.max) < 0.0001);
  });
  assert.deepEqual(scene.children, [root]);

  const version = geometry.index.version, position = geometry.attributes.position;
  setCutawayStubVisible(second.stub, false);
  render(() => {
    assert.equal(getBatch().geometry, geometry);
    assert.equal(geometry.attributes.position, position);
    assert.equal(geometry.drawRange.count, 7 * kept);
    assert.ok(geometry.index.array[kept] >= vertices * 2);
    assert.equal(second.mesh.visible, true);
  });
  assert.ok(geometry.index.version > version);
  const stable = geometry.index.version;
  render(() => assert.equal(geometry.index.version, stable));
  setCutawayStubVisible(second.stub, true);
  assert.throws(() => render(() => {
    assert.equal(getBatch().geometry.drawRange.count, 8 * kept);
    throw new Error("render failed");
  }), /render failed/);
  assert.deepEqual(scene.children, [root]);
  assert.ok(sources.every(({ mesh }) => mesh.visible));
});

test("a stub added during orbit joins the next idle bake without replacing the current batch during a render", () => {
  const { scene, root, sources, render, flush } = makeStubs();
  const added = sources[0].stub.clone();
  root.add(added);
  let first = null;
  render(() => {
    first = scene.children.find(node => node.name === "Cutaway display batch");
    assert.equal(added.children[0].children[0].visible, true);
  });
  let disposed = false;
  first.geometry.addEventListener("dispose", () => { disposed = true; });
  flush();
  render(() => assert.equal(added.children[0].children[0].visible, false));
  assert.ok(disposed);
  root.remove(added);
  render(() => assert.deepEqual(scene.children, [root]));
  flush();
  render(() => assert.ok(sources.every(({ mesh }) => !mesh.visible)));
});

test("cutaway tiles remain batched across interrupted preparation and changes in another tile", () => {
  const { scene, root, sources, render, flush, pending } = makeStubs({
    positions: [20, 100, 180, 260, 940, 1020, 1100, 1180], warm: false,
  });
  const batches = () => scene.children.filter(node => node.name === "Cutaway display batch");
  let idle = true, retained;
  render(() => {}, () => idle);
  pending.shift()({ timeRemaining: () => 0 });
  idle = false;
  flush();
  render(() => {
    const [first] = batches();
    assert.equal(batches().length, 1, "the first tile is usable while the second waits for idle time");
    assert.ok(sources.slice(4).every(({ mesh }) => mesh.visible));
    retained = first.geometry;
  }, () => idle);

  idle = true;
  flush();
  assert.equal(pending.length, 0);
  render(() => {}, () => idle);
  flush();
  render(() => {
    assert.equal(batches().length, 2);
    assert.equal(batches()[0].geometry, retained);
  });
  const indexVersion = retained.index.version;
  setCutawayStubVisible(sources[4].stub, false);
  render(() => assert.equal(batches()[0].geometry.index.version, indexVersion));

  const newStub = sources[5].stub.clone();
  root.add(newStub);
  render(() => {});
  flush();
  render(() => {
    assert.equal(batches()[0].geometry, retained);
    assert.equal(newStub.children[0].children[0].visible, false);
  });
});

test("changing a short wall finish restores that tile's originals until the next idle bake", () => {
  const { scene, root, sources, render, flush } = makeStubs({
    positions: [20, 100, 180, 260, 940, 1020, 1100, 1180],
  });
  const batches = () => scene.children.filter(node => node.name === "Cutaway display batch");
  let retained;
  render(() => {
    assert.equal(batches().length, 2);
    retained = batches()[1];
  });
  const finish = new THREE.MeshStandardMaterial({ color: 0xcc624d });
  sources[0].mesh.material = finish;
  invalidateCutawayStubMaterial(root, sources[0].mesh);
  render(() => {
    assert.deepEqual(batches(), [retained]);
    assert.equal(sources[0].mesh.visible, true);
    assert.equal(sources[0].mesh.material, finish);
  });
  flush();
  render(() => assert.deepEqual(batches(), [retained]));

  for (const { mesh } of sources.slice(1, 4)) {
    mesh.material = finish;
    invalidateCutawayStubMaterial(root, mesh);
  }
  render(() => assert.deepEqual(batches(), [retained]));
  flush();
  render(() => {
    assert.equal(batches()[0].material, finish);
    assert.equal(batches()[1], retained);
  });
});
