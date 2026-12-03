// Wall recall on sales sheets (gold set, 2026-11-29): walls filled in a pale
// tone (js/plan_recog/wall_tones.js) and outer walls the plan reaches only
// across doorways (js/plan_recog/wall_network.js), and paving patterns read as
// walls (youvalim-b9536611: a brick grid exploded into 1,560 planner walls).
import test from "node:test";
import assert from "node:assert/strict";
import { bandThickness, lightWallFills } from "../js/plan_recog/wall_tones.js";
import { acrossOpening, dropLattices, keepMainNetwork } from "../js/plan_recog/wall_network.js";

const rect = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const path = (fill, ...rings) => ({ fill, subpaths: rings.map((points) => ({ points, closed: true })) });
const BEIGE = [233, 230, 223];

test("band thickness: a long band reads as its width, a blob as much more, a wall ring keeps its holes", () => {
  assert.ok(Math.abs(bandThickness(path(BEIGE, rect(0, 0, 400, 10))) - 10) < 0.5);
  assert.ok(bandThickness(path(BEIGE, rect(0, 0, 200, 150))) > 80);
  const ring = { ...path(BEIGE, rect(0, 0, 300, 200), rect(10, 10, 290, 190)), evenOdd: true };
  assert.ok(Math.abs(bandThickness(ring) - 10) < 1, String(bandThickness(ring)));
});

test("pale wall fills: a beige tone drawn in bands is a wall tone; blobs, blue fixtures and mesh triangles are not", () => {
  const extent = 1000;
  // a flat's walls in beige, 12 units thick, plus a beige rug and a blue bathtub band
  const walls = [rect(100, 100, 700, 112), rect(100, 488, 700, 500), rect(100, 100, 112, 500), rect(688, 100, 700, 500), rect(400, 112, 412, 488)].map((r) => path(BEIGE, r));
  const rug = path(BEIGE, rect(200, 200, 320, 300));
  const tub = path([201, 227, 240], rect(500, 300, 670, 312));
  const tri = path([206, 204, 202], [{ x: 0, y: 0 }, { x: 140, y: 0 }, { x: 140, y: 6 }]);
  const isWall = lightWallFills([...walls, rug, tub, tri], extent);
  assert.ok(walls.every(isWall));
  assert.equal(isWall(rug), false);
  assert.equal(isWall(tub), false);
  assert.equal(isWall(tri), false);
  // a single pale counter block is not a wall tone
  assert.equal(lightWallFills([path([224, 225, 226], rect(0, 0, 70, 20))], extent)(path([224, 225, 226], rect(0, 0, 70, 20))), false);
});

const W = (ax, ay, bx, by, thickness, filled = true) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness, filled });

test("across an opening: the same wall on both sides of a door joins; a thin frame or an offset line does not", () => {
  const k = 2; // cm per unit: a 90 cm door is 45 units
  assert.ok(acrossOpening(W(0, 0, 200, 0, 10), W(245, 0, 500, 0, 10), k));
  assert.equal(acrossOpening(W(0, 0, 200, 0, 10), W(400, 0, 600, 0, 10), k), false); // 400 cm gap
  assert.equal(acrossOpening(W(0, 0, 200, 0, 10), W(245, 30, 500, 30, 10), k), false); // another line
  assert.equal(acrossOpening(W(0, 0, 200, 0, 10), W(245, 0, 262, 0, 4), k), false); // a door frame
});

test("wall network: an outer wall reached only across doorways stays; a detached sofa does not", () => {
  const k = 2;
  // interior partitions joined into one network
  const inside = [W(0, 0, 300, 0, 10), W(0, 0, 0, 200, 10), W(300, 0, 300, 200, 10), W(0, 200, 300, 200, 10), W(150, 0, 150, 200, 10)];
  // an outer wall on the line y = 0 beyond a 90 cm door, too short alone to pass the 35% bar
  const outer = W(345, 0, 600, 0, 10);
  const sofa = W(60, 120, 120, 120, 8, false);
  const kept = keepMainNetwork([...inside, outer, sofa], k);
  assert.ok(kept.includes(outer));
  assert.equal(kept.includes(sofa), false);
});

test("lattices: a paving grid read as walls goes; a building with a partition crossing two walls stays", () => {
  // 1 unit = 1 cm; walls 20 cm thick
  const W = (ax, ay, bx, by, thickness = 20) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness });
  const building = [W(0, 0, 1000, 0), W(1000, 0, 1000, 600), W(1000, 600, 0, 600), W(0, 600, 0, 0),
    // a corridor wall running through two partitions: two real crossings
    W(0, 300, 1000, 300), W(400, 0, 400, 600), W(700, 0, 700, 600)];
  // a yard paved in a 6 x 8 grid of strokes beside it, each crossing many
  const grid = [];
  for (let i = 0; i < 6; i++) grid.push(W(1200, 50 + i * 100, 1900, 50 + i * 100, 6));
  for (let j = 0; j < 8; j++) grid.push(W(1250 + j * 90, 0, 1250 + j * 90, 600, 6));
  const kept = dropLattices([...building, ...grid], 1);
  assert.deepEqual(kept, building, "the whole building stays, the corridor wall's two crossings included");
  assert.ok(grid.every((w) => !kept.includes(w)), "every paving stroke goes");
  // with no ordinary building beside it, a grid of through-running walls is
  // the plan itself and stays
  assert.equal(dropLattices(grid, 1).length, grid.length);
});
