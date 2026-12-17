import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "../vendor/three/three.core.js";
import { planarShadowRegion } from "../js/view3d/planar_shadow.js";

test("directional shadow tiles map world bounds to padded top-origin texels", () => {
  const camera = new THREE.OrthographicCamera(-16, 16, 8, -8, 1, 80);
  camera.position.set(0, 0, 15);
  camera.updateMatrixWorld();
  const box = (x0, y0, x1, y1) => new THREE.Box3(new THREE.Vector3(x0, y0, 0), new THREE.Vector3(x1, y1, 4));

  assert.deepEqual(planarShadowRegion(THREE, camera, box(-2, -2, 2, 4), 1024, 512),
    { x: 445, y: 125, w: 134, h: 198 });
  assert.deepEqual(planarShadowRegion(THREE, camera, box(-30, 6, -14, 12), 1024, 512),
    { x: 0, y: 0, w: 67, h: 67 });
  assert.equal(planarShadowRegion(THREE, camera, box(-30, 6, -20, 12), 1024, 512), null);
  assert.equal(planarShadowRegion(THREE, camera, box(-16, -8, 16, 8), 1024, 512), null);
});

test("spotlight tiles use perspective bounds and fall back at the near plane", () => {
  const camera = new THREE.PerspectiveCamera(90, 1, 1, 80);
  const box = new THREE.Box3(new THREE.Vector3(1, -1, -12), new THREE.Vector3(2, 1, -8));
  camera.updateMatrixWorld();
  assert.deepEqual(planarShadowRegion(THREE, camera, box, 1024, 1024), { x: 551, y: 445, w: 92, h: 134 });
  box.max.z = -camera.near;
  assert.equal(planarShadowRegion(THREE, camera, box, 1024, 1024), null);
  box.min.z = 1;
  box.max.z = 2;
  assert.equal(planarShadowRegion(THREE, camera, box, 1024, 1024), null);
});
