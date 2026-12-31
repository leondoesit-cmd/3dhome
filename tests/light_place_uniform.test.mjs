import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../vendor/three/three.core.js";
import { createPlaceInput } from "../js/room_bounce.js";

/* three types an untyped uniform by its value each time a shader is built, and
   Object3D.clone() copies userData through JSON: the selection copy in the
   inspector preview handed over { x, y, z, w }, which has no type
   ("Uniform "null" not implemented"). */
function fakeTSL() {
  return { uniform: (value, type) => ({ value, type, onObjectUpdate(fn) { this.fn = fn; return this; },
    draw(object) { const v = this.fn({ object }, this); if (v !== undefined) this.value = v; return this.value; } }) };
}

test("a cloned object's storey place reaches the shader as a vector", () => {
  const active = new THREE.Vector4(0, 0, 0, 1), place = createPlaceInput(THREE, fakeTSL(), active);
  const mesh = new THREE.Object3D();
  mesh.userData.lightPlace = new THREE.Vector4(2, 280, 5, 1);
  const copy = mesh.clone();
  assert.equal(copy.userData.lightPlace.isVector4, undefined, "clone() really drops the class");
  const seen = place.draw(copy);
  assert.equal(seen.isVector4, true);
  assert.deepEqual(seen.toArray(), [2, 280, 5, 1]);
  assert.equal(place.type, "vec4", "the type does not depend on the value");
});

test("an untagged object uses the active storey, which drawing never changes", () => {
  const active = new THREE.Vector4(0, 0, 0, 1), place = createPlaceInput(THREE, fakeTSL(), active);
  const tagged = new THREE.Object3D();
  tagged.userData.lightPlace = new THREE.Vector4(1, 2, 3, 0);
  place.draw(tagged);
  assert.deepEqual(active.toArray(), [0, 0, 0, 1]);
  active.set(4, 0, 0, 1); // the active storey moved
  assert.deepEqual(place.draw(new THREE.Object3D()).toArray(), [4, 0, 0, 1]);
});
