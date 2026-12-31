import test from "node:test";
import assert from "node:assert/strict";
import { pickWalkSpawn } from "../js/view3d/walk_spawn.js";

const rect = (x0, z0, x1, z1) => ({
  pts: [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }],
  cx: (x0 + x1) / 2, cz: (z0 + z1) / 2,
});

test("no rooms gives null", () => assert.equal(pickWalkSpawn([], null), null));

test("spawns back from walls, inside the largest room, facing the long axis", () => {
  const small = rect(0, 0, 200, 200), big = rect(300, 0, 1100, 400);
  const s = pickWalkSpawn([small, big], null);
  assert.ok(s.x > 300 + 35 && s.x < 1100 - 35 && s.z > 35 && s.z < 365);
  assert.ok(Math.abs(Math.sin(s.yaw)) > 0.7, "faces along the long x axis");
});

test("uses the room holding the target and honours the clear test", () => {
  const a = rect(0, 0, 500, 500), b = rect(600, 0, 1200, 500);
  const s = pickWalkSpawn([a, b], { x: 100, z: 100 }, (x) => x > 250);
  assert.ok(s.x > 250 && s.x < 500);
});
