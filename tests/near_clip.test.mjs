import test from "node:test";
import assert from "node:assert/strict";
import { clipPolygonNear, clipSegmentNear } from "../js/core/near_clip.js";

test("a segment crossing the near plane is cut at it, never mirrored", () => {
  const seg = clipSegmentNear({ x: 0, y: 0, z: -10 }, { x: 10, y: 0, z: 10 }, -1);
  assert.deepEqual(seg[0], { x: 0, y: 0, z: -10 });
  assert.equal(seg[1].z, -1);
  assert.ok(Math.abs(seg[1].x - 4.5) < 1e-9);
  assert.equal(clipSegmentNear({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 5 }, -1), null);
  assert.equal(clipSegmentNear({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 5 }, Infinity).length, 2);
});

test("a plane quad reaching behind the eye keeps only its visible part", () => {
  const quad = [{ x: -5, y: -1, z: -20 }, { x: 5, y: -1, z: -20 }, { x: 5, y: -1, z: 20 }, { x: -5, y: -1, z: 20 }];
  const out = clipPolygonNear(quad, -0.1);
  assert.equal(out.length, 4);
  assert.ok(out.every((p) => p.z <= -0.1 + 1e-12));
  assert.deepEqual(clipPolygonNear(quad.map((p) => ({ ...p, z: 5 })), -0.1), []);
});
