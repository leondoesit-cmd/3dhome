import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../vendor/three/three.core.js";
import { createFurnitureBatches } from "../js/view3d/item_batches.js";

function furnishedTile(root, offset) {
  return Array.from({ length: 8 }, (_, index) => {
    const group = new THREE.Group();
    group.userData = { item: { id: offset + index }, partsMerged: true };
    group.position.set(offset + index * 26, 0, 40);
    group.rotation.y = index * 0.1;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 10),
      new THREE.MeshStandardMaterial({ color: 0x927449 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.y = 10;
    group.add(mesh);
    root.add(group);
    return mesh;
  });
}

test("nearby furniture batches only during rendering and retains the same bounds and ray hits", () => {
  const scene = new THREE.Scene(), root = new THREE.Group(), pending = [];
  scene.add(root);
  const originals = furnishedTile(root, 10);
  const batches = createFurnitureBatches(THREE, run => pending.push(run), () => {});
  const boundsBefore = new THREE.Box3().setFromObject(root, true);
  const ray = new THREE.Raycaster(new THREE.Vector3(10, 80, 40), new THREE.Vector3(0, -1, 0));
  batches.draw(scene, root, () => {}, () => true);
  while (pending.length) pending.shift()();
  const render = () => {
    const batch = scene.children.find(group => group !== root);
    assert.ok(originals.every(mesh => !mesh.visible));
    assert.equal(batch.children.length, 1);
    assert.equal(batch.children[0].castShadow, true);
    assert.equal(batch.children[0].receiveShadow, true);
    const boundsAfter = new THREE.Box3().setFromObject(batch, true);
    assert.ok(boundsBefore.min.distanceTo(boundsAfter.min) < 0.0001);
    assert.ok(boundsBefore.max.distanceTo(boundsAfter.max) < 0.0001);
    throw new Error("renderer failed");
  };
  assert.throws(() => batches.draw(scene, root, render, () => true), /renderer failed/);
  assert.deepEqual(scene.children, [root]);
  assert.ok(originals.every(mesh => mesh.visible));
  assert.equal(ray.intersectObject(root)[0].object, originals[0]);
});

test("moving or ghosting furniture falls back for the changed tile and keeps other tiles batched", () => {
  const scene = new THREE.Scene(), root = new THREE.Group(), pending = [];
  scene.add(root);
  const first = furnishedTile(root, 10), second = furnishedTile(root, 850);
  const batches = createFurnitureBatches(THREE, run => pending.push(run), () => {});
  const flush = () => { while (pending.length) pending.shift()({ timeRemaining: () => 0 }); };
  const draw = (render, prepare = true) => batches.draw(scene, root, render, () => prepare);
  draw(() => {});
  flush();
  const sourcesVisible = () => [...first, ...second].every(mesh => mesh.visible);
  let disposed = false;
  draw(() => scene.children[1].children[0].geometry.addEventListener("dispose", () => { disposed = true; }));

  first[0].parent.position.x += 16;
  draw(() => {
    assert.ok(first.every(mesh => mesh.visible));
    assert.ok(second.every(mesh => !mesh.visible));
  }, false);
  assert.ok(disposed);
  assert.ok(sourcesVisible());
  draw(() => {});
  flush();
  draw(() => assert.ok([...first, ...second].every(mesh => !mesh.visible)));

  first[0].material = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.3 });
  draw(() => assert.equal(first[0].visible, true), false);
  root.userData.ghostHeld = true;
  draw(() => assert.ok(sourcesVisible()));
  root.userData.ghostHeld = false;
  disposed = false;
  draw(() => scene.children[1].children[0].geometry.addEventListener("dispose", () => { disposed = true; }));
  root.clear();
  draw(() => assert.deepEqual(scene.children, [root]));
  assert.ok(disposed);
});
