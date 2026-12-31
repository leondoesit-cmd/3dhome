import test from "node:test";
import assert from "node:assert/strict";
import { doorsReach, offsetPast, reachBeyond } from "../js/plan2d/overall_offset.js";
import { doorSwingPolys } from "../js/swing_clearance.js";

const nodes = { 1: { x: 0, z: 0 }, 2: { x: 400, z: 0 } }, walls = [{ id: 5, a: 1, b: 2, thickness: 20 }];
const bounds = { minx: 0, minz: -10, maxx: 400, maxz: 300 };
const reach = swingDir => reachBeyond(bounds, doorSwingPolys({ type: "door", wall: 5, s: 200, width: 90, swingDir }, walls, nodes)).top;

test("the overall size stands past a door that swings out, and stays put for one that swings in", () => {
  const sides = [reach("L_IN"), reach("L_OUT")].sort((a, b) => a - b);
  assert.equal(sides[0], 0);
  assert.ok(Math.abs(sides[1] - 80) < 0.01, String(sides[1]));
  assert.equal(offsetPast(sides[0], 1, 46), 46);
  assert.ok(offsetPast(sides[1], 1, 46) > 80);
  assert.equal(offsetPast(sides[1], 0.2, 46), 46, "zoomed out, the usual distance is already enough");
});

test("only doors that are drawn count, near the outside or not", () => {
  const door = (id, wall, swingDir) => ({ id, type: "door", wall, s: 200, width: 90, swingDir });
  const plan = { nodes: { ...nodes, 3: { x: 0, z: 250 }, 4: { x: 400, z: 250 } }, walls: [...walls, { id: 6, a: 3, b: 4, thickness: 10 }],
    openings: [door(1, 5, "L_IN"), door(2, 5, "L_OUT"), door(3, 6, "L_IN"), door(4, 99, "L_IN")] };
  assert.ok(Math.abs(doorsReach(bounds, {}, plan).top - 80) < 0.01);
  assert.equal(doorsReach(bounds, { 5: true }, plan).top, 0);
});
