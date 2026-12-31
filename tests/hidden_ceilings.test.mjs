import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "../vendor/three/three.core.js";
import { ceilingDrawn, renderWithHiddenCeilingShadows } from "../js/view3d/hidden_ceilings.js";

function ceiling(role, opacity) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(200, 1, 200),
    new THREE.MeshStandardMaterial({ transparent: opacity < 1, opacity, depthWrite: opacity === 1 }));
  mesh.userData.role = role;
  mesh.position.y = 270;
  return mesh;
}

test("hidden ceilings draw only into shadows and retain their pick layers outside rendering", () => {
  const root = new THREE.Group(), hidden = ceiling("ceilingHidden", 0);
  const visible = ceiling("ceiling", 1), xray = ceiling("ceiling", 0.18);
  hidden.layers.enable(2); // Keep the caller's original mask, including additional layers.
  root.add(hidden, visible, xray);
  root.updateMatrixWorld(true);
  const original = hidden.layers.mask;
  const color = new THREE.Layers(), shadows = new THREE.Layers();
  shadows.enable(5);

  assert.throws(() => renderWithHiddenCeilingShadows(root, 5, () => {
    assert.equal(hidden.layers.test(color), false);
    assert.equal(hidden.layers.test(shadows), true);
    assert.equal(visible.layers.test(color), true);
    assert.equal(xray.layers.test(color), true);
    throw new Error("render failed");
  }), /render failed/);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 300, 0), new THREE.Vector3(0, -1, 0));
  assert.equal(hidden.layers.mask, original);
  assert.equal(ray.intersectObject(hidden).length > 0, true);

  hidden.material.opacity = 0.15;
  renderWithHiddenCeilingShadows(root, 5, () => assert.equal(hidden.layers.mask, original));
});

test("ceilings are drawn for somebody walking under them, unless the roof is made invisible", () => {
  const off = { showCeiling: false, invisibleRoof: false };
  assert.equal(ceilingDrawn(off, false), false, "orbit looks into open rooms");
  assert.equal(ceilingDrawn(off, true), true, "walking");
  assert.equal(ceilingDrawn({ ...off, invisibleRoof: true }, true), false, "asked for the sky");
  assert.equal(ceilingDrawn({ showCeiling: true, invisibleRoof: true }, false), true, "the switch wins");
});
