import test from "node:test";
import assert from "node:assert/strict";
import { openingGhost } from "../js/build3d_ghost.js";
import { snapOpeningStation } from "../js/opening_snap.js";

// a 450 cm wall between two 20 cm ones: 430 cm clear, faces at 10 and 440
function state(extra = {}) {
  const nodes = [{ x: 0, z: 0 }, { x: 450, z: 0 }, { x: 450, z: 300 }, { x: 0, z: 300 }];
  return {
    nodes, openings: [], osnap: true, gsnap: true,
    walls: [{ id: 1, a: 0, b: 1, thickness: 10, height: 270 }, { id: 2, a: 1, b: 2, thickness: 20 },
      { id: 3, a: 2, b: 3, thickness: 10 }, { id: 4, a: 3, b: 0, thickness: 20 }],
    ...extra,
  };
}
const at = (st, s, width = 90) => snapOpeningStation(st.walls[0], s, width, st);

test("the gap to the nearer corner's face lands on the 5 cm grid", () => {
  const st = state();
  assert.equal(at(st, 142.7) - 45 - 10, 90, "left gap");
  assert.equal(440 - (at(st, 353.5) + 45), 40, "right gap, from the right corner");
  assert.equal(at(st, 5), 55, "never past the corner: flush with it");
});

test("the middle of the clear wall wins when close, and each snap has its own switch", () => {
  assert.equal(at(state(), 221), 225);
  assert.equal(at(state({ osnap: false }), 221), 220);
  assert.equal(at(state({ gsnap: false }), 142.7), 142.7, "free placement");
  assert.equal(at(state({ gsnap: false }), 221), 225);
  assert.equal(at(state({ gsnap: false, osnap: false }), 221), 221);
});

test("a wall that carries straight on is not a corner", () => {
  const st = state();
  st.nodes.push({ x: 900, z: 0 });
  st.walls[1] = { id: 2, a: 1, b: 4, thickness: 60 };
  assert.equal(450 - (at(st, 353.5) + 45), 50);
});

test("an opening wider than the clear wall, and a curved wall, keep the asked-for station", () => {
  assert.equal(at(state(), 200, 440), 200);
  const st = state();
  st.walls[0].bulge = 0.4;
  assert.equal(at(st, 142.7), 142.7);
});

test("the ghost stands where the click will settle the opening", () => {
  const st = state({ tool: "door", previewPt: { x: 142.7, z: 3 } });
  st.wallProbe = { wall: st.walls[0], x: 142.7, z: 0 };
  const ghost = openingGhost(st, { openingStation: (wall, s, width) => snapOpeningStation(wall, s, width, st) });
  assert.equal(ghost.ok, true);
  assert.equal(ghost.box.cx, 145);
});
