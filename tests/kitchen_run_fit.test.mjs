import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { detectRooms } from "../js/geometry.js";
import { freeStretches, proposeRun, runFits, wallSides } from "../js/kitchen_run_fit.js";

/* Two rooms, 400 x 300 and 200 x 300 on the axes, sharing wall 2. */
function flat() {
  S.nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 300 }, { x: 0, z: 300 }, { x: 600, z: 0 }, { x: 600, z: 300 }];
  S.walls = [[0, 1], [1, 2], [2, 3], [3, 0], [1, 4], [4, 5], [5, 2]].map(([a, b], i) => ({
    id: i + 1, a, b, thickness: 10, height: 270, wallTypeId: "generic", kind: "normal" }));
  S.openings = []; S.items = []; S.slabOpenings = []; S.roomMeta = {};
  return detectRooms();
}
const wall = (id) => S.walls.find((w) => w.id === id);

test("an outer wall faces one room, and the run fills its clear length", () => {
  flat();
  const sides = wallSides(S, wall(1));
  assert.equal(sides.length, 1);
  assert.deepEqual([sides[0].side, sides[0].from, sides[0].to], [1, 5, 395]);
  assert.deepEqual(proposeRun(S, wall(1), sides[0]), { count: 6, start: 10 });
});

test("a wall drawn the other way still finds its room", () => {
  flat();
  Object.assign(wall(1), { a: 1, b: 0 });
  assert.equal(wallSides(S, wall(1))[0].side, -1);
});

test("a wall between two rooms offers both, the larger first", () => {
  const rooms = flat();
  const sides = wallSides(S, wall(2));
  assert.deepEqual(sides.map((s) => s.side), [1, -1]);
  assert.equal(sides[0].room.key, rooms.find((r) => r.area === 120000).key);
});

test("a run keeps clear of a door and of a low window, not of a high one", () => {
  flat();
  S.openings = [{ id: 20, type: "door", wall: 1, s: 100, width: 80, height: 205 }];
  const [side] = wallSides(S, wall(1));
  assert.deepEqual(freeStretches(S, wall(1), side), [{ from: 5, to: 60 }, { from: 140, to: 395 }]);
  assert.deepEqual(proposeRun(S, wall(1), side), { count: 4, start: 145 });
  assert.equal(runFits(S, wall(1), side, 5, 300), false);
  assert.equal(runFits(S, wall(1), side, 145, 240), true);
  S.openings = [{ id: 21, type: "window", wall: 1, s: 200, width: 120, sill: 105 }];
  assert.equal(proposeRun(S, wall(1), side).count, 6);
  S.openings[0].sill = 40;
  assert.equal(proposeRun(S, wall(1), side).count, 2);
});

test("a wall with no room for one unit proposes nothing", () => {
  flat();
  assert.equal(proposeRun(S, wall(1), { from: 0, to: 50 }), null);
});

test("a run never fills a wall corner to corner", () => {
  flat();
  assert.deepEqual(proposeRun(S, wall(1), { from: 0, to: 420 }), { count: 6, start: 5 });
  assert.deepEqual(proposeRun(S, wall(1), { from: 0, to: 366 }), { count: 6, start: 3 });
});
